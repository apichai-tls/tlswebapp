import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { resolveHotelOrderStage, resolveOrderFullPrice } from '@/lib/hotel-utils'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string; orderCode: string }> }
) {
  try {
    const { slug, orderCode } = await context.params
    const normalizedSlug = String(slug || '').trim().toLowerCase()
    const normalizedCode = String(orderCode || '').trim().toUpperCase()

    const hotelOrder = await prisma.hotelOrder.findUnique({
      where: { orderCode: normalizedCode },
      include: {
        hotel: { select: { name: true, slug: true, isActive: true } },
      },
    })

    if (!hotelOrder || hotelOrder.hotel.slug !== normalizedSlug || !hotelOrder.hotel.isActive) {
      return NextResponse.json({ error: 'Order not found.' }, { status: 404 })
    }

    const job = await prisma.job.findUnique({
      where: { id: hotelOrder.jobId },
      select: {
        status: true,
        subStatus: true,
        totalAmount: true,
        isPaid: true,
        updatedAt: true,
      },
    })

    const price = resolveOrderFullPrice(
      job?.totalAmount,
      hotelOrder.estimatedTotal,
      job?.status
    )

    // Intentionally NEVER expose commission data to guests
    return NextResponse.json({
      success: true,
      order: {
        orderCode: hotelOrder.orderCode,
        hotelName: hotelOrder.hotel.name,
        roomNumber: hotelOrder.roomNumber,
        guestName: hotelOrder.guestName,
        paymentPreference: hotelOrder.paymentPreference,
        serviceSummary: hotelOrder.serviceSummary,
        totalCharge: price.amount,
        isPriceFinalized: price.isFinalized,
        isPaid: Boolean(job?.isPaid),
        stage: resolveHotelOrderStage(job?.status, job?.subStatus),
        createdAt: hotelOrder.createdAt,
        updatedAt: job?.updatedAt || hotelOrder.updatedAt,
      },
    })
  } catch (err: any) {
    console.error('Public hotel order status GET error:', err)
    return NextResponse.json({ error: 'Unable to fetch order status.' }, { status: 500 })
  }
}
