import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isAdminOrSuperadmin, resolveRequestUser } from '@/lib/server-auth'
import {
  calculateHotelCommission,
  resolveHotelOrderStage,
  resolveOrderFullPrice,
} from '@/lib/hotel-utils'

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

    const where: Record<string, any> = {}
    if (hotelId && hotelId !== 'ALL') where.hotelId = hotelId
    if (['PENDING', 'APPROVED', 'PAID'].includes(statusFilter)) {
      where.commissionStatus = statusFilter
    }

    const hotelOrders = await prisma.hotelOrder.findMany({
      where,
      include: {
        hotel: { select: { id: true, name: true, code: true, slug: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    })

    const jobIds = hotelOrders.map((o) => o.jobId)
    const jobs =
      jobIds.length > 0
        ? await prisma.job.findMany({
            where: { id: { in: jobIds } },
            select: {
              id: true,
              billNo: true,
              status: true,
              subStatus: true,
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
        order.memberTotalSnapshot
      )

      return {
        id: order.id,
        orderCode: order.orderCode,
        jobId: order.jobId,
        billNo: job?.billNo || null,
        hotelId: order.hotelId,
        hotelName: order.hotel.name,
        hotelCode: order.hotel.code,
        roomNumber: order.roomNumber,
        guestName: order.guestName,
        paymentPreference: order.paymentPreference,
        serviceSummary: order.serviceSummary,
        fullPrice: price.amount,
        isPriceFinalized: price.isFinalized,
        isPaid: Boolean(job?.isPaid),
        stage,
        commissionType: order.commissionTypeSnapshot,
        commissionValue: order.commissionValueSnapshot,
        commissionAmount,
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
