import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireHotelAccountsSession } from '@/lib/hotel-auth'
import {
  calculateHotelCommission,
  resolveHotelOrderStage,
  resolveOrderFullPrice,
} from '@/lib/hotel-utils'
import { getHotelReportCutoffDate } from '@/lib/hotel-sync'

export const dynamic = 'force-dynamic'

/**
 * EXCLUSIVE Hotel Accounts Commission Report Backend.
 * Strictly protected by `requireHotelAccountsSession`:
 * - Unauthenticated / TLS staff / Customers -> 401
 * - Hotel Front Desk staff -> 403 Forbidden
 * - Hotel Accounts (`role === 'accounts'`) -> Allowed, strictly scoped to own `hotelId`
 */
export async function GET(req: Request) {
  try {
    const sessionOrRes = await requireHotelAccountsSession(req)
    if (sessionOrRes instanceof NextResponse) return sessionOrRes
    const session = sessionOrRes

    const { searchParams } = new URL(req.url)
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    const statusFilter = String(searchParams.get('status') || 'ALL').trim().toUpperCase()
    const roomQuery = String(searchParams.get('room') || '').trim().toLowerCase()

    const hotel = await prisma.hotelPartner.findUnique({
      where: { id: session.hotelId },
      select: {
        id: true,
        name: true,
        code: true,
        commissionType: true,
        commissionValue: true,
        paymentMode: true,
        contractStartDate: true,
      },
    })

    const cutoffDate = getHotelReportCutoffDate(hotel?.contractStartDate)
    const where: Record<string, any> = {
      hotelId: session.hotelId,
    }

    const createdAt: Record<string, Date> = {
      gte: cutoffDate,
    }
    if (fromParam) {
      const fromDate = new Date(`${fromParam}T00:00:00+07:00`)
      if (!Number.isNaN(fromDate.getTime()) && fromDate.getTime() > cutoffDate.getTime()) {
        createdAt.gte = fromDate
      }
    }
    if (toParam) {
      const toDate = new Date(`${toParam}T23:59:59.999+07:00`)
      if (!Number.isNaN(toDate.getTime())) createdAt.lte = toDate
    }
    where.createdAt = createdAt

    if (['PENDING', 'APPROVED', 'PAID'].includes(statusFilter)) {
      where.commissionStatus = statusFilter
    }

    const hotelOrders = await prisma.hotelOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 2500,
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
              fee: true,
              totalAmount: true,
              isPaid: true,
              completedAt: true,
            },
          })
        : []

    const jobMap = new Map(jobs.map((j) => [j.id, j]))

    let grossFullPrice = 0
    let totalCommission = 0
    let pendingCommission = 0
    let approvedCommission = 0
    let paidCommission = 0
    let chargeToRoomGross = 0
    let chargeToRoomCommission = 0
    let directPayGross = 0
    let directPayCommission = 0

    const rows = hotelOrders
      .filter((o) => {
        if (!roomQuery) return true
        return (
          o.roomNumber.toLowerCase().includes(roomQuery) ||
          o.guestName.toLowerCase().includes(roomQuery) ||
          o.orderCode.toLowerCase().includes(roomQuery)
        )
      })
      .map((order) => {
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

        const netToTls =
          order.paymentPreference === 'charge_to_room'
            ? Math.max(0, Math.round((price.amount - commissionAmount) * 100) / 100)
            : 0

        if (stage.key !== 'cancelled') {
          grossFullPrice += price.amount
          totalCommission += commissionAmount
          if (order.commissionStatus === 'PAID') {
            paidCommission += commissionAmount
          } else if (order.commissionStatus === 'APPROVED') {
            approvedCommission += commissionAmount
          } else {
            pendingCommission += commissionAmount
          }

          if (order.paymentPreference === 'charge_to_room') {
            chargeToRoomGross += price.amount
            chargeToRoomCommission += commissionAmount
          } else {
            directPayGross += price.amount
            directPayCommission += commissionAmount
          }
        }

        return {
          id: order.id,
          orderCode: order.orderCode,
          billNo: job?.billNo || null,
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
          netToTls,
          createdAt: order.createdAt,
          completedAt: job?.completedAt || null,
        }
      })

    return NextResponse.json({
      success: true,
      hotel,
      summary: {
        orderCount: rows.length,
        grossFullPrice: Math.round(grossFullPrice * 100) / 100,
        totalCommission: Math.round(totalCommission * 100) / 100,
        pendingCommission: Math.round(pendingCommission * 100) / 100,
        approvedCommission: Math.round(approvedCommission * 100) / 100,
        paidCommission: Math.round(paidCommission * 100) / 100,
        chargeToRoomGross: Math.round(chargeToRoomGross * 100) / 100,
        chargeToRoomNetPayableToTls:
          Math.round(Math.max(0, chargeToRoomGross - chargeToRoomCommission) * 100) / 100,
        directPayGross: Math.round(directPayGross * 100) / 100,
        directPayCommissionReceivable: Math.round(directPayCommission * 100) / 100,
      },
      rows,
    })
  } catch (err: any) {
    console.error('Hotel accounts commission report error:', err)
    return NextResponse.json(
      { error: 'Unable to load commission report.' },
      { status: 500 }
    )
  }
}
