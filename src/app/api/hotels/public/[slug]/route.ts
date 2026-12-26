import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { EXPRESS_OPTIONS, resolveHotelCatalog } from '@/lib/hotel-utils'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params
    const normalizedSlug = String(slug || '').trim().toLowerCase()

    if (!normalizedSlug) {
      return NextResponse.json({ error: 'Hotel slug is required' }, { status: 400 })
    }

    const hotel = await prisma.hotelPartner.findUnique({
      where: { slug: normalizedSlug },
      select: {
        id: true,
        name: true,
        slug: true,
        code: true,
        address: true,
        logoUrl: true,
        welcomeNote: true,
        paymentMode: true,
        defaultDeliveryFee: true,
        priceListId: true,
        isActive: true,
        // Intentionally NEVER expose commissionType or commissionValue to public guests
      },
    })

    if (!hotel || !hotel.isActive) {
      return NextResponse.json(
        { error: 'Hotel laundry portal not found or currently inactive.' },
        { status: 404 }
      )
    }

    const serviceItems = await prisma.serviceItem.findMany({
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    })

    // Resolve optional corporate/custom price list live from DB
    let rawPriceListJson: string | null = null
    if (hotel.priceListId) {
      const priceList = await prisma.priceList.findUnique({
        where: { id: hotel.priceListId },
        select: { servicePrices: true },
      })
      rawPriceListJson = priceList?.servicePrices || null
    }

    const catalog = resolveHotelCatalog(serviceItems, rawPriceListJson)

    return NextResponse.json({
      success: true,
      hotel: {
        name: hotel.name,
        slug: hotel.slug,
        code: hotel.code,
        address: hotel.address,
        logoUrl: hotel.logoUrl,
        welcomeNote: hotel.welcomeNote,
        paymentMode: hotel.paymentMode,
        defaultDeliveryFee: Math.max(0, Number(hotel.defaultDeliveryFee) || 0),
      },
      expressOptions: EXPRESS_OPTIONS,
      catalog,
    })
  } catch (err: any) {
    console.error('Public hotel GET error:', err)
    return NextResponse.json(
      { error: 'Unable to load hotel laundry menu right now.' },
      { status: 500 }
    )
  }
}
