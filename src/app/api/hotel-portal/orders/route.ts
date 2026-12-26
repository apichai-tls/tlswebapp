import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireHotelSession } from '@/lib/hotel-auth'
import { invalidateDbCache } from '@/lib/db-cache'
import {
  calculateMemberNetTotal,
  getExpressMultiplier,
  resolveHotelCatalog,
  resolveHotelOrderStage,
  resolveOrderFullPrice,
} from '@/lib/hotel-utils'
import { generateNextSequentialJobId } from '@/lib/hotel-order-id'

export const dynamic = 'force-dynamic'

/**
 * Hotel Staff Room Laundry Board endpoint.
 * Accessible to BOTH `front_desk` and `accounts` roles, strictly scoped to `session.hotelId`.
 * IMPORTANT: Intentionally strips ALL commission rates, commission amounts, and net payout fields.
 */
export async function GET(req: Request) {
  try {
    const sessionOrRes = await requireHotelSession(req)
    if (sessionOrRes instanceof NextResponse) return sessionOrRes
    const session = sessionOrRes
    if (session.role !== 'front_desk') {
      return NextResponse.json(
        {
          error:
            'Forbidden: Reception room board is exclusive to Reception / Front Desk accounts.',
        },
        { status: 403 }
      )
    }

    const { searchParams } = new URL(req.url)
    const roomQuery = String(searchParams.get('room') || '').trim().toLowerCase()
    const stageFilter = String(searchParams.get('stage') || 'ALL').trim().toLowerCase()
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')

    const where: Record<string, any> = {
      hotelId: session.hotelId,
    }

    if (fromParam || toParam) {
      const createdAt: Record<string, Date> = {}
      if (fromParam) {
        const fromDate = new Date(`${fromParam}T00:00:00+07:00`)
        if (!Number.isNaN(fromDate.getTime())) createdAt.gte = fromDate
      }
      if (toParam) {
        const toDate = new Date(`${toParam}T23:59:59.999+07:00`)
        if (!Number.isNaN(toDate.getTime())) createdAt.lte = toDate
      }
      if (Object.keys(createdAt).length > 0) where.createdAt = createdAt
    }

    const hotelOrders = await prisma.hotelOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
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
              discount: true,
              totalAmount: true,
              isPaid: true,
              bagImageUrl: true,
              billImageUrl: true,
              proformaNumber: true,
              proformaRevision: true,
              deliveryScheduledAt: true,
              branch: {
                select: {
                  name: true,
                  address: true,
                  addressFull: true,
                  phone: true,
                  taxId: true,
                },
              },
              itemsJson: true,
              updatedAt: true,
              completedAt: true,
            },
          })
        : []

    const jobMap = new Map(jobs.map((j) => [j.id, j]))

    // Batch-load TLS Checker / QC garment count checklists (`job_checklist:<jobId>`)
    const checklistRows =
      jobIds.length > 0
        ? await prisma.setting.findMany({
            where: { key: { in: jobIds.map((jid) => `job_checklist:${jid}`) } },
            select: { key: true, value: true },
          })
        : []
    const checklistMap = new Map(
      checklistRows.map((row) => [row.key.replace(/^job_checklist:/, ''), row.value])
    )

    let activeOrdersCount = 0
    let readyOrDeliveringCount = 0
    let deliveredCount = 0
    let totalGuestCharges = 0
    let chargeToRoomTotal = 0

    const formatted = hotelOrders
      .map((order) => {
        const job = jobMap.get(order.jobId)
        const stage = resolveHotelOrderStage(job?.status, job?.subStatus)
        const price = resolveOrderFullPrice(
          job?.totalAmount,
          order.estimatedTotal,
          job?.status
        )

        let items: Array<{ name: string; category?: string; qty: number; price: number; total: number; unit?: string }> = []
        if (job?.itemsJson) {
          try {
            const parsed = JSON.parse(job.itemsJson)
            if (Array.isArray(parsed)) {
              items = parsed.map((i: any) => ({
                name: String(i?.name || 'Item'),
                category: i?.category ? String(i.category) : 'LAUNDRY',
                qty: Number(i?.qty || i?.quantity || 1),
                price: Number(i?.price || 0),
                total: Number(i?.total || (Number(i?.price || 0) * Number(i?.qty || i?.quantity || 1))),
                unit: i?.unit ? String(i.unit) : undefined,
              }))
            }
          } catch {
            items = []
          }
        }

        if (stage.key !== 'delivered' && stage.key !== 'cancelled') {
          activeOrdersCount += 1
        }
        if (stage.key === 'ready' || stage.key === 'out_for_delivery') {
          readyOrDeliveringCount += 1
        }
        if (stage.key === 'delivered') {
          deliveredCount += 1
        }
        if (stage.key !== 'cancelled') {
          totalGuestCharges += price.amount
          if (order.paymentPreference === 'charge_to_room') {
            chargeToRoomTotal += price.amount
          }
        }

        let billImageUrls: string[] = []
        if (job?.billImageUrl) {
          const raw = String(job.billImageUrl).trim()
          if (raw.startsWith('[')) {
            try {
              const parsed = JSON.parse(raw)
              if (Array.isArray(parsed)) {
                billImageUrls = parsed
                  .map((u: any) => String(u || '').trim())
                  .filter(Boolean)
              }
            } catch {
              billImageUrls = []
            }
          } else if (raw) {
            billImageUrls = [raw]
          }
        }
        const latestBillImageUrl =
          billImageUrls.length > 0 ? billImageUrls[billImageUrls.length - 1] : null

        let countedItems: {
          totalPieces: number
          stage: string | null
          lines: Array<{ label: string; labelTh?: string; count: number; serviceMode?: string }>
        } | null = null
        const rawChecklist = checklistMap.get(order.jobId)
        if (rawChecklist) {
          try {
            const parsed = JSON.parse(rawChecklist)
            const rawItems = Array.isArray(parsed?.items) ? parsed.items : []
            const lines = rawItems
              .map((line: any) => ({
                label: String(line?.label || line?.name || line?.garmentName || 'Item'),
                labelTh: line?.labelTh ? String(line.labelTh) : undefined,
                count: Number(line?.expectedQty ?? line?.count ?? line?.qty ?? 0),
                serviceMode: line?.serviceMode ? String(line.serviceMode) : undefined,
              }))
              .filter((l: any) => l.count > 0)
            const totalPieces = lines.reduce((sum: number, l: any) => sum + l.count, 0)
            countedItems = {
              totalPieces,
              stage: parsed?.stage ? String(parsed.stage) : null,
              lines,
            }
          } catch {
            countedItems = null
          }
        }

        return {
          id: order.id,
          orderCode: order.orderCode,
          billNo: job?.billNo || null,
          roomNumber: order.roomNumber,
          guestName: order.guestName,
          guestPhone: order.guestPhone,
          guestNote: order.guestNote,
          paymentPreference: order.paymentPreference,
          expressOption: order.expressOption,
          serviceSummary: order.serviceSummary,
          items,
          countedItems,
          estimatedTotal: Math.round((Number(order.estimatedTotal) || 0) * 100) / 100,
          deliveryFee: Math.round((Number(job?.fee) || 0) * 100) / 100,
          discount: Math.round((Number(job?.discount) || 0) * 100) / 100,
          totalCharge: price.amount,
          isPriceFinalized: price.isFinalized,
          isPaid: Boolean(job?.isPaid),
          bagImageUrl: job?.bagImageUrl || null,
          billImageUrl: latestBillImageUrl,
          billImageUrls,
          proformaNumber: job?.proformaNumber || null,
          proformaRevision: job?.proformaRevision ?? null,
          deliveryScheduledAt: job?.deliveryScheduledAt || null,
          branchInfo: job?.branch
            ? {
                name: job.branch.name,
                address: job.branch.addressFull || job.branch.address || '',
                phone: job.branch.phone || '',
                taxId: job.branch.taxId || '',
              }
            : null,
          stage,
          createdAt: order.createdAt,
          updatedAt: job?.updatedAt || order.updatedAt,
          completedAt: job?.completedAt || null,
        }
      })
      .filter((row) => {
        if (
          roomQuery &&
          !row.roomNumber.toLowerCase().includes(roomQuery) &&
          !row.guestName.toLowerCase().includes(roomQuery) &&
          !row.orderCode.toLowerCase().includes(roomQuery)
        ) {
          return false
        }
        if (stageFilter && stageFilter !== 'all' && row.stage.key !== stageFilter) {
          return false
        }
        return true
      })

    return NextResponse.json({
      success: true,
      hotel: {
        id: session.hotelId,
        name: session.hotelName,
        slug: session.hotelSlug,
      },
      summary: {
        totalOrders: hotelOrders.length,
        activeOrdersCount,
        readyOrDeliveringCount,
        deliveredCount,
        totalGuestCharges: Math.round(totalGuestCharges * 100) / 100,
        chargeToRoomTotal: Math.round(chargeToRoomTotal * 100) / 100,
      },
      orders: formatted,
    })
  } catch (err: any) {
    console.error('Hotel portal orders GET error:', err)
    return NextResponse.json({ error: 'Unable to load hotel orders.' }, { status: 500 })
  }
}

/**
 * Reception Manual Order Creation endpoint.
 * Strictly exclusive to `front_desk` accounts (`accounts` -> 403).
 * Never returns commission rates or commission amounts in the response.
 */
export async function POST(req: Request) {
  try {
    const sessionOrRes = await requireHotelSession(req)
    if (sessionOrRes instanceof NextResponse) return sessionOrRes
    const session = sessionOrRes
    if (session.role !== 'front_desk') {
      return NextResponse.json(
        { error: 'Forbidden: Only Reception / Front Desk accounts can create orders.' },
        { status: 403 }
      )
    }

    const hotel = await prisma.hotelPartner.findUnique({
      where: { id: session.hotelId },
    })
    if (!hotel || !hotel.isActive) {
      return NextResponse.json({ error: 'Hotel partner is inactive.' }, { status: 404 })
    }

    const body = await req.json()
    const cleanRoomNo = String(body.roomNumber || '')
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

    if (!cleanRoomNo) {
      return NextResponse.json({ error: 'Room number is required.' }, { status: 400 })
    }
    if (!guestName) {
      return NextResponse.json({ error: 'Guest name is required.' }, { status: 400 })
    }

    let paymentPreference: 'charge_to_room' | 'guest_direct' = 'charge_to_room'
    if (hotel.paymentMode === 'guest_direct') {
      paymentPreference = 'guest_direct'
    } else if (hotel.paymentMode === 'charge_to_room') {
      paymentPreference = 'charge_to_room'
    } else {
      paymentPreference =
        body.paymentPreference === 'guest_direct' ? 'guest_direct' : 'charge_to_room'
    }

    const requestedItemsRaw: Array<{ serviceItemId: string; quantity: number }> =
      Array.isArray(body.items) ? body.items : []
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

    const pickupLabel = `${hotel.name} (Room ${cleanRoomNo})`
    const payLabel =
      paymentPreference === 'charge_to_room'
        ? 'Charge to Hotel Room'
        : 'Guest Pays TLS Directly'

    const branch = hotel.branchId
      ? await prisma.shopLocation.findUnique({ where: { id: hotel.branchId } })
      : null
    const lat = hotel.lat ?? branch?.lat ?? 13.736717
    const lng = hotel.lng ?? branch?.lng ?? 100.523186

    const created = await prisma.$transaction(async (tx) => {
      const seqJobId = await generateNextSequentialJobId(tx)
      const jobRemarkLines = [
        `[HOTEL RECEPTION ORDER #${seqJobId}]`,
        `Created by Reception: ${session.name} (${session.email})`,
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
          source: 'hotel_reception',
          serviceType: expressOption === 'standard' ? 'Standard' : expressOption,
          laundryTypes: serviceTypes.join(', ') || null,
          totalAmount: estimatedTotal > 0 ? estimatedTotal : null,
          paymentMethod: paymentPreference === 'charge_to_room' ? 'hotel_room' : null,
          isPaid: false,
          itemsJson: jobItems.length > 0 ? JSON.stringify(jobItems) : null,
          remark: jobRemarkLines.join('\n'),
          branchId: hotel.branchId || null,
          scheduledAt: new Date(),
          createdBy: `hotel_reception:${session.email}`,
        },
      })

      const hotelOrder = await tx.hotelOrder.create({
        data: {
          orderCode: seqJobId,
          hotelId: hotel.id,
          jobId: job.id,
          roomNumber: cleanRoomNo,
          guestName,
          guestPhone,
          guestNote,
          paymentPreference,
          expressOption,
          serviceSummary,
          estimatedTotal,
          memberTotalSnapshot,
          // Commission snapshotted silently on server — never returned to Reception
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
          id: created.hotelOrder.id,
          orderCode: created.hotelOrder.orderCode,
          roomNumber: created.hotelOrder.roomNumber,
          guestName: created.hotelOrder.guestName,
          totalCharge: created.hotelOrder.estimatedTotal,
          stage: resolveHotelOrderStage(created.job.status, created.job.subStatus),
        },
      },
      { status: 201 }
    )
  } catch (err: any) {
    console.error('Hotel portal manual order POST error:', err)
    return NextResponse.json(
      { error: 'Unable to create order right now.' },
      { status: 500 }
    )
  }
}
