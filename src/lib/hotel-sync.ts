import { prisma } from '@/lib/prisma'
import { calculateMemberNetTotal, resolveHotelCatalog } from '@/lib/hotel-utils'

/**
 * Hotel Partner reporting & auto-capture cutoff date (Bangkok UTC+7).
 * All 2026 orders are excluded from hotel accounting reports;
 * from 1 Jan 2027 onwards, all hotel orders are actively captured and reported.
 */
export const HOTEL_REPORT_DEFAULT_START_YMD = '2027-01-01'
export const HOTEL_REPORT_DEFAULT_START_DATE = new Date('2027-01-01T00:00:00+07:00')

/**
 * Resolves the effective report/capture start Date for a hotel.
 * Never returns a date earlier than 2027-01-01T00:00:00+07:00.
 */
export function getHotelReportCutoffDate(contractStartDate?: string | null): Date {
  if (contractStartDate) {
    const trimmed = String(contractStartDate).trim()
    const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/)
    if (match) {
      const parsed = new Date(`${match[1]}T00:00:00+07:00`)
      if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > HOTEL_REPORT_DEFAULT_START_DATE.getTime()) {
        return parsed
      }
    }
  }
  return HOTEL_REPORT_DEFAULT_START_DATE
}

function extractRoomNumberFromLocations(
  pickupLocation?: string | null,
  dropoffLocation?: string | null,
  customerName?: string | null
): string {
  const combined = [pickupLocation, dropoffLocation, customerName]
    .filter(Boolean)
    .join(' | ')
  const patterns = [
    /\(\s*(?:room|rm\.?)\s*#?\s*([A-Za-z0-9-]+)\s*\)/i,
    /\b(?:room|rm\.?)\s*#?\s*([A-Za-z0-9-]+)\b/i,
    /#\s*(\d{2,5}[A-Za-z]?)\b/,
  ]
  for (const rx of patterns) {
    const m = combined.match(rx)
    if (m && m[1]) return m[1].trim().toUpperCase()
  }
  return 'TBD'
}

function parseJobItems(itemsJson?: string | null): Array<{
  serviceId?: string
  name?: string
  nameEn?: string
  category?: string
  quantity: number
  price: number
}> {
  if (!itemsJson) return []
  try {
    const parsed = JSON.parse(itemsJson)
    if (!Array.isArray(parsed)) return []
    return parsed.map((it: any) => ({
      serviceId: it?.serviceId || it?.id || undefined,
      name: String(it?.name || ''),
      nameEn: String(it?.nameEn || it?.name || ''),
      category: String(it?.category || ''),
      quantity: Math.max(0, Number(it?.quantity) || 0),
      price: Math.max(0, Number(it?.price) || 0),
    }))
  } catch {
    return []
  }
}

function buildServiceSummary(
  items: Array<{ name?: string; nameEn?: string; quantity: number }>,
  fallback?: string | null
): string {
  if (items.length === 0) return String(fallback || 'Laundry Service').slice(0, 200)
  return items
    .map((it) => `${it.nameEn || it.name || 'Item'} x${it.quantity}`)
    .join(', ')
    .slice(0, 200)
}

function doesJobMatchHotelText(
  hotel: { name: string; address?: string | null; code?: string | null },
  job: { pickupLocation?: string | null; dropoffLocation?: string | null; customerName?: string | null }
): boolean {
  const haystack = `${job.pickupLocation || ''} ${job.dropoffLocation || ''} ${job.customerName || ''}`.toLowerCase()
  if (!haystack.trim()) return false

  const hotelNameLower = hotel.name.toLowerCase().trim()
  if (hotelNameLower.length >= 6 && haystack.includes(hotelNameLower)) return true

  // Match distinctive hotel keywords (e.g. "novotel living", "legacy suites", "sukhumvit legacy")
  if (hotelNameLower.includes('novotel living')) {
    if (
      haystack.includes('novotel living') ||
      haystack.includes('legacy suites') ||
      haystack.includes('sukhumvit legacy') ||
      (haystack.includes('legacy') && haystack.includes('29'))
    ) {
      return true
    }
  }

  return false
}

/**
 * Safely syncs a TLS Job to `HotelOrder`:
 * 1. If a `HotelOrder` already exists for `jobId`, updates `memberTotalSnapshot`, `serviceSummary`,
 *    and `estimatedTotal` whenever items/fees are updated in TLS Admin.
 * 2. If no `HotelOrder` exists yet and `job.createdAt >= getHotelReportCutoffDate(hotel.contractStartDate)`
 *    (1 Jan 2027 onwards), automatically captures the order into `HotelOrder` when the job belongs
 *    to an active HotelPartner (via customer priceListId or hotel address/name).
 */
export async function syncJobToHotelOrder(jobId: string): Promise<void> {
  if (!jobId) return
  try {
    const job = await prisma.job.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        customerId: true,
        customerName: true,
        customerPhone: true,
        pickupLocation: true,
        dropoffLocation: true,
        itemsJson: true,
        totalAmount: true,
        fee: true,
        createdAt: true,
        status: true,
      },
    })
    if (!job) return

    const items = parseJobItems(job.itemsJson)
    const fee = Math.max(0, Number(job.fee) || 0)
    const totalAmount = Math.max(0, Number(job.totalAmount) || 0)

    const existing = await prisma.hotelOrder.findUnique({
      where: { jobId: job.id },
      include: {
        hotel: {
          select: {
            id: true,
            memberPriceListId: true,
            commissionType: true,
            commissionValue: true,
          },
        },
      },
    })

    // Helper to compute memberTotalSnapshot from current items + fee
    const computeMemberSnapshot = async (memberPriceListId?: string | null): Promise<number | null> => {
      if (!memberPriceListId || items.length === 0) return null
      const [memberPl, dbItems] = await Promise.all([
        prisma.priceList.findUnique({
          where: { id: memberPriceListId },
          select: { servicePrices: true },
        }),
        prisma.serviceItem.findMany({
          orderBy: [{ category: 'asc' }, { name: 'asc' }],
        }),
      ])
      if (!memberPl?.servicePrices) return null
      const resolvedMemberCatalog = resolveHotelCatalog(dbItems, memberPl.servicePrices)
      const memberCatalogMap = new Map(
        resolvedMemberCatalog.map((ci) => [
          ci.id,
          { price: ci.price, name: ci.nameEn || ci.name, category: ci.category },
        ])
      )
      const memberNet = calculateMemberNetTotal(items, memberCatalogMap, 1, fee)
      return memberNet > fee ? memberNet : null
    }

    if (existing) {
      const nextMemberSnapshot =
        existing.commissionTypeSnapshot === 'price_diff'
          ? await computeMemberSnapshot(existing.hotel.memberPriceListId)
          : existing.memberTotalSnapshot

      const nextSummary = items.length > 0 ? buildServiceSummary(items, existing.serviceSummary) : existing.serviceSummary
      const nextGuestName = String(job.customerName || existing.guestName || 'HOTEL GUEST').trim().toUpperCase()

      await prisma.hotelOrder.update({
        where: { id: existing.id },
        data: {
          memberTotalSnapshot: nextMemberSnapshot,
          serviceSummary: nextSummary,
          guestName: nextGuestName,
        },
      })
      return
    }

    // Only auto-capture new orders from 1 Jan 2027 onwards (or hotel's later contractStartDate)
    if (job.createdAt.getTime() < HOTEL_REPORT_DEFAULT_START_DATE.getTime()) {
      return
    }

    const activeHotels = await prisma.hotelPartner.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        code: true,
        address: true,
        priceListId: true,
        memberPriceListId: true,
        commissionType: true,
        commissionValue: true,
        paymentMode: true,
        contractStartDate: true,
      },
    })
    if (activeHotels.length === 0) return

    let customerPriceListId: string | null = null
    if (job.customerId) {
      const cust = await prisma.customer.findUnique({
        where: { id: job.customerId },
        select: { priceListId: true },
      })
      customerPriceListId = cust?.priceListId || null
    }

    const matchedHotel = activeHotels.find((h) => {
      const cutoff = getHotelReportCutoffDate(h.contractStartDate)
      if (job.createdAt.getTime() < cutoff.getTime()) return false
      if (customerPriceListId && (customerPriceListId === h.priceListId || customerPriceListId === h.memberPriceListId)) {
        return true
      }
      return doesJobMatchHotelText(h, job)
    })

    if (!matchedHotel) return

    const memberTotalSnapshot =
      matchedHotel.commissionType === 'price_diff'
        ? await computeMemberSnapshot(matchedHotel.memberPriceListId)
        : null

    const roomNumber = extractRoomNumberFromLocations(
      job.pickupLocation,
      job.dropoffLocation,
      job.customerName
    )
    const guestName = String(job.customerName || 'HOTEL GUEST').trim().toUpperCase()
    const serviceSummary = buildServiceSummary(items)

    await prisma.hotelOrder.upsert({
      where: { jobId: job.id },
      update: {
        memberTotalSnapshot,
        serviceSummary,
      },
      create: {
        orderCode: job.id,
        hotelId: matchedHotel.id,
        jobId: job.id,
        roomNumber,
        guestName,
        guestPhone: job.customerPhone || null,
        paymentPreference: matchedHotel.paymentMode === 'guest_direct' ? 'guest_direct' : 'charge_to_room',
        serviceSummary,
        estimatedTotal: totalAmount,
        memberTotalSnapshot,
        commissionTypeSnapshot: matchedHotel.commissionType,
        commissionValueSnapshot: matchedHotel.commissionValue,
        commissionStatus: 'PENDING',
        createdAt: job.createdAt,
      },
    })
  } catch (err: any) {
    console.warn('[syncJobToHotelOrder] Non-fatal sync warning:', err?.message || err)
  }
}
