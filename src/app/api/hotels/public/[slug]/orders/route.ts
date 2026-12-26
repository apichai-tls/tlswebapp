import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { invalidateDbCache } from '@/lib/db-cache'
import {
  calculateMemberNetTotal,
  getExpressMultiplier,
  resolveHotelCatalog,
  resolveHotelOrderStage,
} from '@/lib/hotel-utils'
import { generateNextSequentialJobId } from '@/lib/hotel-order-id'

export const dynamic = 'force-dynamic'

interface RequestedItem {
  serviceItemId: string
  quantity: number
}

export async function POST(
  req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params
    const normalizedSlug = String(slug || '').trim().toLowerCase()

    const hotel = await prisma.hotelPartner.findUnique({
      where: { slug: normalizedSlug },
    })

    if (!hotel || !hotel.isActive) {
      return NextResponse.json(
        { error: 'Hotel laundry portal not found or currently inactive.' },
        { status: 404 }
      )
    }

    const body = await req.json()
    const roomNumber = String(body.roomNumber || '')
      .replace(/^Room\s*/i, '')
      .trim()
      .slice(0, 32)
    const guestName = String(body.guestName || '').trim().toUpperCase().slice(0, 120)
    const guestPhone = body.guestPhone ? String(body.guestPhone).trim().slice(0, 40) : null
    const guestNote = body.guestNote ? String(body.guestNote).trim().slice(0, 500) : null
    const expressOption =
      body.expressOption === 'express_50' || body.expressOption === 'express_100'
        ? body.expressOption
        : 'standard'

    if (!roomNumber) {
      return NextResponse.json({ error: 'Room number is required.' }, { status: 400 })
    }
    if (!guestName) {
      return NextResponse.json({ error: 'Guest name is required.' }, { status: 400 })
    }

    // Validate payment preference against hotel contract mode
    let paymentPreference: 'charge_to_room' | 'guest_direct' = 'charge_to_room'
    if (hotel.paymentMode === 'guest_direct') {
      paymentPreference = 'guest_direct'
    } else if (hotel.paymentMode === 'charge_to_room') {
      paymentPreference = 'charge_to_room'
    } else {
      paymentPreference =
        body.paymentPreference === 'guest_direct' ? 'guest_direct' : 'charge_to_room'
    }

    // Validate & re-price requested items STRICTLY server-side
    const requestedItemsRaw: RequestedItem[] = Array.isArray(body.items) ? body.items : []
    const requestedMap = new Map<string, number>()
    for (const entry of requestedItemsRaw) {
      const id = String(entry?.serviceItemId || '').trim()
      const rawQty = Number(entry?.quantity)
      if (id && Number.isFinite(rawQty) && rawQty > 0 && rawQty <= 500) {
        const rounded = Math.round(rawQty * 100) / 100
        requestedMap.set(id, (requestedMap.get(id) || 0) + rounded)
      }
    }

    const serviceTypes: string[] = Array.isArray(body.serviceTypes)
      ? body.serviceTypes.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 10)
      : []

    if (requestedMap.size === 0 && serviceTypes.length === 0) {
      return NextResponse.json(
        { error: 'Please select at least one laundry service or item.' },
        { status: 400 }
      )
    }

    const dbItems =
      requestedMap.size > 0
        ? await prisma.serviceItem.findMany({
            orderBy: [{ category: 'asc' }, { name: 'asc' }],
          })
        : []

    let rawPriceListJson: string | null = null
    if (hotel.priceListId) {
      const priceList = await prisma.priceList.findUnique({
        where: { id: hotel.priceListId },
        select: { servicePrices: true },
      })
      rawPriceListJson = priceList?.servicePrices || null
    }

    const resolvedCatalog = resolveHotelCatalog(dbItems, rawPriceListJson)
    const catalogMap = new Map(resolvedCatalog.map((ci) => [ci.id, ci]))

    let memberTotalSnapshot: number | null = null
    let rawMemberPriceListJson: string | null = null
    if (hotel.commissionType === 'price_diff' && hotel.memberPriceListId) {
      const memList = await prisma.priceList.findUnique({
        where: { id: hotel.memberPriceListId },
        select: { servicePrices: true },
      })
      rawMemberPriceListJson = memList?.servicePrices || null
    }

    const jobItems: Array<{
      id: string
      name: string
      category: string
      unit: string
      price: number
      qty: number
      total: number
    }> = []

    let subtotal = 0
    for (const [reqId, rawQty] of requestedMap.entries()) {
      const item = catalogMap.get(reqId)
      if (!item || rawQty <= 0) continue
      const isKilo = (item.category || '').toUpperCase() === 'KILO'
      // KILO services support decimals and enforce a strict 2 kg minimum charge.
      // Non-KILO items must be whole piece counts.
      const enteredQty = isKilo
        ? Math.round(rawQty * 100) / 100
        : Math.max(1, Math.floor(rawQty))
      const billableQty = isKilo ? Math.max(2, enteredQty) : enteredQty
      const unitPrice = Math.max(0, Number(item.price) || 0)
      const lineTotal = Math.round(unitPrice * billableQty * 100) / 100
      subtotal += lineTotal
      jobItems.push({
        id: item.id,
        name:
          isKilo && enteredQty < 2
            ? `${item.nameEn || item.name} (${enteredQty} kg, min 2 kg)`
            : item.nameEn || item.name,
        category: item.category || 'Laundry',
        unit: item.unit || (isKilo ? 'kg' : 'pc'),
        price: unitPrice,
        qty: billableQty,
        total: lineTotal,
      })
    }

    // Apply express surcharge with ceiling rounding per shop rule
    const multiplier = getExpressMultiplier(expressOption)
    const surchargeAmount =
      multiplier > 1 ? Math.ceil(subtotal * (multiplier - 1)) : 0
    const deliveryFee = Math.max(
      0,
      Math.round((Number(hotel.defaultDeliveryFee) || 0) * 100) / 100
    )
    const estimatedTotal = Math.max(
      0,
      Math.round((subtotal + surchargeAmount + deliveryFee) * 100) / 100
    )

    if (hotel.commissionType === 'price_diff' && rawMemberPriceListJson && jobItems.length > 0) {
      const memberCatalog = resolveHotelCatalog(dbItems, rawMemberPriceListJson)
      const memberMap = new Map(memberCatalog.map((m) => [m.id, { price: m.price }]))
      memberTotalSnapshot = calculateMemberNetTotal(
        jobItems,
        memberMap,
        multiplier,
        deliveryFee
      )
    }

    const summaryParts: string[] = []
    if (serviceTypes.length > 0) summaryParts.push(serviceTypes.join(', '))
    if (jobItems.length > 0) {
      summaryParts.push(jobItems.map((i) => `${i.qty}x ${i.name}`).join(', '))
    }
    const serviceSummary = summaryParts.join(' | ').slice(0, 1000)

    const cleanRoomNo = roomNumber.replace(/^Room\s*/i, '').trim()
    // Match TLS Admin Job modal format: "<Address> (Room <No.>)" so Pickup & Delivery Room boxes auto-populate
    const pickupLabel = `${hotel.name} (Room ${cleanRoomNo})`
    const payLabel =
      paymentPreference === 'charge_to_room'
        ? 'Charge to Hotel Room'
        : 'Guest Pays TLS Directly'

    // Pick branch coordinates if available
    const branch = hotel.branchId
      ? await prisma.shopLocation.findUnique({ where: { id: hotel.branchId } })
      : null

    const lat = hotel.lat ?? branch?.lat ?? 13.736717
    const lng = hotel.lng ?? branch?.lng ?? 100.523186

    const created = await prisma.$transaction(async (tx) => {
      const seqJobId = await generateNextSequentialJobId(tx)
      const jobRemarkLines = [
        `[HOTEL QR ORDER #${seqJobId}]`,
        `Hotel: ${hotel.name}${hotel.code ? ` (${hotel.code})` : ''}`,
        `Room: ${cleanRoomNo} | Guest: ${guestName}${guestPhone ? ` (${guestPhone})` : ''}`,
        `Payment: ${payLabel}`,
        `Pickup & Delivery Fee: ฿${deliveryFee.toLocaleString('en-US')}`,
        expressOption !== 'standard'
          ? `Speed: ${expressOption === 'express_100' ? 'Super Express (+100%)' : 'Express (+50%)'}`
          : 'Speed: Standard',
        guestNote ? `Guest Note: ${guestNote}` : null,
      ].filter(Boolean)

      const job = await tx.job.create({
        data: {
          id: seqJobId,
          type: 'pickup',
          customerName: guestName,
          customerPhone: guestPhone || hotel.contactPhone || '',
          pickupLocation: pickupLabel,
          dropoffLocation: pickupLabel,
          pickupLat: lat,
          pickupLng: lng,
          dropoffLat: lat,
          dropoffLng: lng,
          distance: 0,
          fee: deliveryFee,
          status: 'pending',
          subStatus: 'pending_pickup',
          source: 'hotel_qr',
          serviceType: expressOption === 'standard' ? 'Standard' : expressOption,
          laundryTypes: serviceTypes.join(', ') || null,
          totalAmount: estimatedTotal > 0 ? estimatedTotal : null,
          paymentMethod: paymentPreference === 'charge_to_room' ? 'hotel_room' : null,
          isPaid: false,
          itemsJson: jobItems.length > 0 ? JSON.stringify(jobItems) : null,
          remark: jobRemarkLines.join('\n'),
          branchId: hotel.branchId || null,
          scheduledAt: new Date(),
          createdBy: `hotel_qr:${hotel.slug}`,
        },
      })

      const hotelOrder = await tx.hotelOrder.create({
        data: {
          orderCode: seqJobId,
          hotelId: hotel.id,
          jobId: job.id,
          roomNumber,
          guestName,
          guestPhone,
          guestNote,
          paymentPreference,
          expressOption,
          serviceSummary,
          estimatedTotal,
          memberTotalSnapshot,
          // Snapshot hotel commission contract at the time the order is placed
          commissionTypeSnapshot:
            hotel.commissionType === 'fixed' || hotel.commissionType === 'price_diff'
              ? hotel.commissionType
              : 'percentage',
          commissionValueSnapshot:
            hotel.commissionType === 'price_diff'
              ? 0
              : Math.max(0, Number(hotel.commissionValue) || 0),
          commissionStatus: 'PENDING',
        },
      })

      return { job, hotelOrder }
    })

    invalidateDbCache()

    return NextResponse.json(
      {
        success: true,
        order: {
          orderCode: created.hotelOrder.orderCode,
          hotelName: hotel.name,
          roomNumber: created.hotelOrder.roomNumber,
          guestName: created.hotelOrder.guestName,
          paymentPreference: created.hotelOrder.paymentPreference,
          expressOption: created.hotelOrder.expressOption,
          serviceSummary: created.hotelOrder.serviceSummary,
          estimatedTotal: created.hotelOrder.estimatedTotal,
          deliveryFee,
          surchargeAmount,
          items: jobItems,
          stage: resolveHotelOrderStage(created.job.status, created.job.subStatus),
          createdAt: created.hotelOrder.createdAt,
        },
      },
      { status: 201 }
    )
  } catch (err: any) {
    console.error('Public hotel order POST error:', err)
    return NextResponse.json(
      { error: 'Unable to submit laundry order right now. Please try again.' },
      { status: 500 }
    )
  }
}
