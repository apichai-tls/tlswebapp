import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isAdminOrSuperadmin, resolveRequestUser } from '@/lib/server-auth'
import {
  calculateHotelCommission,
  resolveHotelOrderStage,
  resolveOrderFullPrice,
} from '@/lib/hotel-utils'
import { getHotelReportCutoffDate, HOTEL_REPORT_DEFAULT_START_DATE } from '@/lib/hotel-sync'

export const dynamic = 'force-dynamic'

function isAuthorizedAdmin(user: any): boolean {
  if (!user) return false
  if (isAdminOrSuperadmin(user)) return true
  if (user.department === 'management' || user.department === 'accounting_cso') return true
  const perms: string[] = Array.isArray(user.permissions) ? user.permissions : []
  return perms.includes('settings') || perms.includes('hotels') || perms.includes('reports')
}

export async function GET(req: Request) {
  try {
    const auth = await resolveRequestUser(req)
    if (!auth.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isAuthorizedAdmin(auth.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const hotelId = searchParams.get('hotelId')
    const statusFilter = String(searchParams.get('commissionStatus') || 'ALL').toUpperCase()
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')

    const where: Record<string, any> = {}
    if (hotelId && hotelId !== 'ALL') where.hotelId = hotelId
    if (['PENDING', 'APPROVED', 'PAID'].includes(statusFilter)) {
      where.commissionStatus = statusFilter
    }
    const createdAt: Record<string, Date> = {
      gte: HOTEL_REPORT_DEFAULT_START_DATE,
    }
    if (fromParam) {
      const d = new Date(`${fromParam}T00:00:00+07:00`)
      if (!Number.isNaN(d.getTime()) && d.getTime() > HOTEL_REPORT_DEFAULT_START_DATE.getTime()) {
        createdAt.gte = d
      }
    }
    if (toParam) {
      const d = new Date(`${toParam}T23:59:59.999+07:00`)
      if (!Number.isNaN(d.getTime())) createdAt.lte = d
    }
    where.createdAt = createdAt

    const rawHotelOrders = await prisma.hotelOrder.findMany({
      where,
      include: {
        hotel: { select: { id: true, name: true, code: true, slug: true, contractStartDate: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 2500,
    })

    const hotelOrders = rawHotelOrders.filter(
      (order) => order.createdAt.getTime() >= getHotelReportCutoffDate(order.hotel.contractStartDate).getTime()
    )

    const jobIds = hotelOrders.map((o) => o.jobId)
    const jobs =
      jobIds.length > 0
        ? await prisma.job.findMany({
            where: { id: { in: jobIds } },
            select: {
              id: true,
              billNo: true,
              proformaNumber: true,
              proformaRevision: true,
              status: true,
              subStatus: true,
              fee: true,
              totalAmount: true,
              isPaid: true,
            },
          })
        : []
    const jobMap = new Map(jobs.map((j) => [j.id, j]))

    const rows = hotelOrders.map((order) => {
      const job = jobMap.get(order.jobId)
      const stage = resolveHotelOrderStage(job?.status, job?.subStatus)
      const price = resolveOrderFullPrice(
        job?.totalAmount,
        order.estimatedTotal,
        job?.status
      )
      const commissionAmount = calculateHotelCommission(
        price.amount,
        order.commissionTypeSnapshot,
        order.commissionValueSnapshot,
        job?.status,
        order.memberTotalSnapshot,
        job?.fee
      )

      const deliveryFee = Math.max(0, Math.round((Number(job?.fee) || 0) * 100) / 100)
      const laundrySubtotal = Math.max(0, Math.round((price.amount - deliveryFee) * 100) / 100)
      const nettTls = Math.max(0, Math.round((price.amount - commissionAmount) * 100) / 100)

      return {
        id: order.id,
        orderCode: order.orderCode,
        jobId: order.jobId,
        billNo: job?.billNo || null,
        proformaNumber: job?.proformaNumber || null,
        proformaRevision: job?.proformaRevision ?? null,
        hotelId: order.hotelId,
        hotelName: order.hotel.name,
        hotelCode: order.hotel.code,
        roomNumber: order.roomNumber,
        guestName: order.guestName,
        paymentPreference: order.paymentPreference,
        serviceSummary: order.serviceSummary,
        laundrySubtotal,
        deliveryFee,
        fullPrice: price.amount,
        isPriceFinalized: price.isFinalized,
        isPaid: Boolean(job?.isPaid),
        stage,
        commissionType: order.commissionTypeSnapshot,
        commissionValue: order.commissionValueSnapshot,
        commissionAmount,
        nettTls,
        commissionStatus: order.commissionStatus,
        commissionPaidAt: order.commissionPaidAt,
        commissionNote: order.commissionNote,
        createdAt: order.createdAt,
      }
    })

    return NextResponse.json({ success: true, orders: rows })
  } catch (err: any) {
    console.error('Admin hotel orders GET error:', err)
    return NextResponse.json({ error: 'Unable to load hotel orders.' }, { status: 500 })
  }
}
