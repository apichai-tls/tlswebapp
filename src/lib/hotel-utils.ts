import crypto from 'crypto'

export type HotelCommissionType = 'percentage' | 'fixed' | 'price_diff'
export type HotelPaymentMode = 'both' | 'charge_to_room' | 'guest_direct'

export interface HotelOrderStageInfo {
  key:
    | 'pending_pickup'
    | 'picked_up'
    | 'washing'
    | 'ready'
    | 'out_for_delivery'
    | 'delivered'
    | 'cancelled'
  labelEn: string
  labelTh: string
  step: number // 1..6 (0 for cancelled)
  color: string
  badgeClass: string
}

/**
 * Generates a URL-safe slug from a hotel name.
 */
export function slugifyHotelName(name: string): string {
  const cleaned = String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || `hotel-${crypto.randomBytes(3).toString('hex')}`
}

/**
 * Generates a unique, human-readable hotel order reference code.
 * Example: HTL-20261225-A4F9
 */
export function generateHotelOrderCode(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase()
  return `HTL-${y}${m}${d}-${suffix}`
}

/**
 * Checks whether a TLS Job status is eligible for hotel referral commission.
 * Cancelled or refunded orders earn 0 commission.
 */
export function isCommissionEligibleStatus(jobStatus?: string | null): boolean {
  const normalized = String(jobStatus || '').trim().toLowerCase()
  if (!normalized) return true
  return !['cancel', 'cancelled', 'canceled', 'void', 'refunded'].includes(normalized)
}

/**
 * Computes the server-authoritative hotel referral commission with strict bounds checking.
 * IMPORTANT BUSINESS RULE: Pickup & delivery fees (`deliveryFeeRaw`) are 100% payable to That Laundry Shop;
 * hotels NEVER earn referral commission on pickup/delivery fees.
 * - Percentage: applies strictly to `(fullPrice - deliveryFee)`, clamped to [0, 100].
 * - Fixed: clamped to >= 0 and capped at `(fullPrice - deliveryFee)`.
 * - Price Diff (Standard - Member): both `fullPrice` and `memberTotalSnapshot` include `deliveryFee`,
 *   so `(itemsStd + fee) - (itemsMem + fee) = itemsStd - itemsMem` (fee cancels out to ฿0 commission).
 * - Cancelled or zero-value orders always return 0.
 */
export function calculateHotelCommission(
  fullPriceRaw: number,
  commissionTypeRaw: string,
  commissionValueRaw: number,
  jobStatus?: string | null,
  memberTotalSnapshot?: number | null,
  deliveryFeeRaw?: number | null
): number {
  if (!isCommissionEligibleStatus(jobStatus)) return 0

  const fullPrice = Math.max(0, Number.isFinite(Number(fullPriceRaw)) ? Number(fullPriceRaw) : 0)
  if (fullPrice <= 0) return 0

  const deliveryFee = Math.max(
    0,
    Number.isFinite(Number(deliveryFeeRaw)) ? Number(deliveryFeeRaw) : 0
  )
  const commissionableLaundryAmount = Math.max(0, Math.round((fullPrice - deliveryFee) * 100) / 100)
  if (commissionableLaundryAmount <= 0) return 0

  if (commissionTypeRaw === 'price_diff') {
    const memberTotal = Number(memberTotalSnapshot)
    // Guard: memberTotal must be strictly greater than deliveryFee (i.e. positive member laundry price)
    // so unitemized legacy jobs (where memberLaundry = 0) never award 100% of laundry as hotel commission.
    if (!Number.isFinite(memberTotal) || memberTotal <= deliveryFee) return 0
    return Math.min(
      commissionableLaundryAmount,
      Math.max(0, Math.round((fullPrice - memberTotal) * 100) / 100)
    )
  }

  const rawRate = Math.max(
    0,
    Number.isFinite(Number(commissionValueRaw)) ? Number(commissionValueRaw) : 0
  )

  const commissionType = commissionTypeRaw === 'fixed' ? 'fixed' : 'percentage'

  if (commissionType === 'fixed') {
    return Math.min(commissionableLaundryAmount, Math.round(rawRate * 100) / 100)
  }

  const clampedPct = Math.min(100, rawRate)
  return Math.round(commissionableLaundryAmount * (clampedPct / 100) * 100) / 100
}

/**
 * Computes the hotel's net Member total from ordered line items against the hotel's Member Price List.
 * Safety rule: if an item has no configured Member price (<= 0), its member price defaults to its Standard price
 * so referral commission on unconfigured items is 0 instead of 100%.
 */
export function calculateMemberNetTotal(
  items: Array<{
    id?: string
    serviceId?: string
    name?: string
    nameEn?: string
    category?: string
    qty?: number
    quantity?: number
    price?: number
    total?: number
  }>,
  memberCatalogMap: Map<string, { price: number; name?: string; category?: string }>,
  expressMultiplier = 1,
  deliveryFee = 0
): number {
  // Secondary lookup by normalized "CATEGORY|NAME" so jobs edited in TLS Admin
  // (where Admin may generate a random serviceId) still match the Member Price List accurately.
  const memberByName = new Map<string, number>()
  for (const [, val] of memberCatalogMap.entries()) {
    if (val.name && Number.isFinite(val.price) && val.price > 0) {
      const cat = String(val.category || '').toUpperCase().trim()
      const nm = String(val.name).toLowerCase().trim()
      memberByName.set(`${cat}|${nm}`, val.price)
      memberByName.set(nm, val.price)
    }
  }

  let memberSubtotal = 0
  for (const item of items) {
    const qty = Math.max(0, Number(item.qty ?? item.quantity) || 0)
    if (qty <= 0) continue
    const stdUnit = Math.max(0, Number(item.price) || 0)

    let memberUnit: number | undefined
    const directKey = item.id || item.serviceId
    if (directKey) {
      const entry = memberCatalogMap.get(directKey)
      if (entry && Number.isFinite(entry.price) && entry.price > 0) {
        memberUnit = entry.price
      }
    }
    if (memberUnit === undefined) {
      const cat = String(item.category || '').toUpperCase().trim()
      const nm = String(item.nameEn || item.name || '').toLowerCase().trim()
      memberUnit = memberByName.get(`${cat}|${nm}`) ?? memberByName.get(nm)
    }

    const effectiveMemberUnit =
      memberUnit !== undefined && Number.isFinite(memberUnit) && memberUnit > 0
        ? memberUnit
        : stdUnit
    memberSubtotal += effectiveMemberUnit * qty
  }
  const surcharge =
    expressMultiplier > 1 ? Math.ceil(memberSubtotal * (expressMultiplier - 1)) : 0
  const fee = Math.max(0, Number(deliveryFee) || 0)
  return Math.max(0, Math.round((memberSubtotal + surcharge + fee) * 100) / 100)
}

/**
 * Computes the effective full price of a hotel order:
 * Uses confirmed Job.totalAmount when populated (> 0); otherwise falls back to estimatedTotal.
 */
export function resolveOrderFullPrice(
  jobTotalAmount?: number | null,
  estimatedTotal?: number | null,
  jobStatus?: string | null
): { amount: number; isFinalized: boolean } {
  if (!isCommissionEligibleStatus(jobStatus)) {
    return { amount: 0, isFinalized: true }
  }
  const confirmed = Number(jobTotalAmount)
  if (Number.isFinite(confirmed) && confirmed > 0) {
    return { amount: Math.round(confirmed * 100) / 100, isFinalized: true }
  }
  const estimated = Math.max(0, Number.isFinite(Number(estimatedTotal)) ? Number(estimatedTotal) : 0)
  return { amount: Math.round(estimated * 100) / 100, isFinalized: false }
}

/**
 * Maps internal TLS Job status/subStatus to a clean hotel-staff & guest-facing laundry status stage.
 */
export function resolveHotelOrderStage(
  jobStatus?: string | null,
  jobSubStatus?: string | null
): HotelOrderStageInfo {
  const status = String(jobStatus || 'pending').trim().toLowerCase()
  const sub = String(jobSubStatus || '').trim().toLowerCase()

  if (['cancel', 'cancelled', 'canceled', 'void', 'refunded'].includes(status)) {
    return {
      key: 'cancelled',
      labelEn: 'Cancelled',
      labelTh: 'ยกเลิกแล้ว',
      step: 0,
      color: 'rose',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    }
  }

  if (['completed', 'delivered', 'done'].includes(status)) {
    return {
      key: 'delivered',
      labelEn: 'Delivered to Room / Desk',
      labelTh: 'ส่งคืนเรียบร้อยแล้ว',
      step: 6,
      color: 'emerald',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    }
  }

  if (
    sub.includes('out_for_delivery') ||
    sub.includes('delivering') ||
    status === 'delivering' ||
    status === 'out_for_delivery'
  ) {
    return {
      key: 'out_for_delivery',
      labelEn: 'Out for Delivery',
      labelTh: 'กำลังจัดส่งคืนโรงแรม',
      step: 5,
      color: 'indigo',
      badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    }
  }

  if (
    sub.includes('ready') ||
    sub.includes('packed') ||
    sub.includes('qc_done') ||
    sub.includes('waiting_delivery') ||
    status === 'ready'
  ) {
    return {
      key: 'ready',
      labelEn: 'Ready for Delivery',
      labelTh: 'ซักเสร็จพร้อมจัดส่ง',
      step: 4,
      color: 'teal',
      badgeClass: 'bg-teal-50 text-teal-700 border-teal-200',
    }
  }

  if (
    sub.includes('wash') ||
    sub.includes('dry') ||
    sub.includes('iron') ||
    sub.includes('process') ||
    sub.includes('at_shop') ||
    sub.includes('checking') ||
    status === 'washing' ||
    status === 'processing' ||
    status === 'in_progress'
  ) {
    return {
      key: 'washing',
      labelEn: 'In Laundry Process',
      labelTh: 'กำลังดำเนินการซักรีด',
      step: 3,
      color: 'sky',
      badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
    }
  }

  if (
    sub.includes('picked_up') ||
    sub.includes('picked') ||
    sub.includes('collected') ||
    status === 'picked_up' ||
    status === 'in_transit'
  ) {
    return {
      key: 'picked_up',
      labelEn: 'Picked Up',
      labelTh: 'รับผ้าจากโรงแรมแล้ว',
      step: 2,
      color: 'blue',
      badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    }
  }

  return {
    key: 'pending_pickup',
    labelEn: 'Pending Pickup',
    labelTh: 'รอเข้ารับผ้า',
    step: 1,
    color: 'amber',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
  }
}

export function formatCommissionLabel(type: string, value: number): string {
  if (type === 'price_diff') {
    return 'Std − Member'
  }
  const num = Math.max(0, Number(value) || 0)
  if (type === 'fixed') {
    return `฿${num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} / order`
  }
  return `${num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}%`
}

export const EXPRESS_OPTIONS = [
  {
    id: 'standard',
    labelEn: 'Standard (Next Day before 18:00)',
    labelTh: 'ปกติ (ส่งคืนวันถัดไป ก่อน 18:00 น.)',
    multiplier: 1,
  },
  {
    id: 'express_50',
    labelEn: 'Express +50% (Same Day before 18:00)',
    labelTh: 'ด่วน +50% (ส่งคืนภายในวันเดียวกัน ก่อน 18:00 น.)',
    multiplier: 1.5,
  },
  {
    id: 'express_100',
    labelEn: 'Super Express +100% (Same Day Priority)',
    labelTh: 'ด่วนพิเศษ +100% (คิวพิเศษภายในวันเดียวกัน)',
    multiplier: 2,
  },
] as const

export function getExpressMultiplier(expressOption?: string | null): number {
  if (expressOption === 'express_50') return 1.5
  if (expressOption === 'express_100') return 2
  return 1
}

/**
 * Computes CSV cell value safely (prevents CSV formula injection).
 */
export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '')
  const trimmedStart = str.replace(/^[ \t]+/, '')
  const safe = /^[=+\-@\r\n]/.test(trimmedStart) ? `'${str}` : str
  return `"${safe.replace(/"/g, '""')}"`
}

export interface ResolvedHotelCatalogItem {
  id: string
  name: string
  nameEn: string
  category: string
  unit: string
  price: number
}

/**
 * Resolves a hotel's live catalog from PostgreSQL `ServiceItem` rows + optional `PriceList.servicePrices`.
 * Supports BOTH TLS Corporate Catalog format (`{ isCorporateCatalog: true, customItems: [...] }`)
 * AND flat override maps (`{ [serviceItemId]: price }` or `{ servicePrices: { [id]: price } }`).
 */
export function resolveHotelCatalog(
  serviceItems: Array<{
    id: string
    name: string
    nameEn?: string | null
    category?: string | null
    unit?: string | null
    price: number
  }>,
  rawPriceListJson?: string | null
): ResolvedHotelCatalogItem[] {
  if (rawPriceListJson) {
    try {
      const parsed = JSON.parse(rawPriceListJson)
      if (parsed && typeof parsed === 'object') {
        // 1. TLS Corporate Catalog format (used by Corporate Pricing in Admin)
        if (parsed.isCorporateCatalog && Array.isArray(parsed.customItems) && parsed.customItems.length > 0) {
          return parsed.customItems
            .map((ci: any) => {
              const id = String(ci?.serviceId || ci?.id || '').trim()
              const price = Number(ci?.price)
              if (!id) return null
              return {
                id,
                name: String(ci?.name || ci?.nameEn || 'Item'),
                nameEn: String(ci?.nameEn || ci?.name || 'Item'),
                category: String(ci?.category || 'Laundry'),
                unit: String(ci?.unit || 'pc'),
                price: Number.isFinite(price) && price >= 0 ? Math.round(price * 100) / 100 : 0,
              }
            })
            .filter(Boolean) as ResolvedHotelCatalogItem[]
        }

        // 2. Flat override map format (`{ [id]: price }` or `{ servicePrices: { [id]: price } }`)
        const overrideMap: Record<string, any> =
          parsed.servicePrices && typeof parsed.servicePrices === 'object'
            ? parsed.servicePrices
            : parsed

        return serviceItems.map((item) => {
          const overrideVal = overrideMap[item.id]
          const price =
            typeof overrideVal === 'number' && Number.isFinite(overrideVal) && overrideVal >= 0
              ? overrideVal
              : Math.max(0, Number(item.price) || 0)
          return {
            id: item.id,
            name: item.name,
            nameEn: item.nameEn || item.name,
            category: item.category || 'Laundry',
            unit: item.unit || 'pc',
            price: Math.round(price * 100) / 100,
          }
        })
      }
    } catch {
      // Fallback to standard retail prices below
    }
  }

  return serviceItems.map((item) => ({
    id: item.id,
    name: item.name,
    nameEn: item.nameEn || item.name,
    category: item.category || 'Laundry',
    unit: item.unit || 'pc',
    price: Math.round(Math.max(0, Number(item.price) || 0) * 100) / 100,
  }))
}
