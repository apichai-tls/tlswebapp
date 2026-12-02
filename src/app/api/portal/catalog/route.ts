import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { resolvePortalCustomer, checkPortalPublicAccess } from '@/lib/portal-auth'

export const dynamic = 'force-dynamic'

export interface LaundryCarePreferences {
  detergent: 'standard' | 'hypoallergenic' | 'organic' | 'customer_supplied'
  softener: 'fresh_breeze' | 'lavender' | 'unscented' | 'no_softener'
  waterTemp: 'cold' | 'warm' | 'hot_whites'
  finishing: 'fold' | 'hang_shirts' | 'hang_all'
  starch: 'none' | 'light' | 'medium' | 'heavy'
  colorSeparation: boolean
  delicateMeshBag: boolean
  customNote: string
}

export const DEFAULT_CARE_PREFERENCES: LaundryCarePreferences = {
  detergent: 'standard',
  softener: 'fresh_breeze',
  waterTemp: 'cold',
  finishing: 'fold',
  starch: 'none',
  colorSeparation: true,
  delicateMeshBag: true,
  customNote: ''
}

export function parseCarePreferencesFromRemark(remark: string | null | undefined): {
  carePreferences: LaundryCarePreferences
  cleanRemark: string
} {
  if (!remark) {
    return { carePreferences: { ...DEFAULT_CARE_PREFERENCES }, cleanRemark: '' }
  }
  const match = remark.match(/\[CARE_PREFS:(\{[\s\S]*?\})\]/)
  if (!match) {
    return { carePreferences: { ...DEFAULT_CARE_PREFERENCES }, cleanRemark: remark.trim() }
  }
  let parsed: Partial<LaundryCarePreferences> = {}
  try {
    parsed = JSON.parse(match[1])
  } catch {}
  const cleanRemark = remark.replace(/\s*\[CARE_PREFS:\{[\s\S]*?\}\]\s*/g, ' ').trim()
  return {
    carePreferences: {
      ...DEFAULT_CARE_PREFERENCES,
      ...parsed
    },
    cleanRemark
  }
}

export function serializeCarePreferencesToRemark(
  existingRemark: string | null | undefined,
  carePreferences: Partial<LaundryCarePreferences>
): string {
  const { cleanRemark } = parseCarePreferencesFromRemark(existingRemark)
  const merged: LaundryCarePreferences = {
    ...DEFAULT_CARE_PREFERENCES,
    ...carePreferences
  }
  const tag = `[CARE_PREFS:${JSON.stringify(merged)}]`
  return cleanRemark ? `${cleanRemark} ${tag}` : tag
}

export function formatCarePreferencesSummary(prefs: Partial<LaundryCarePreferences> | null | undefined): string {
  if (!prefs) return ''
  const parts: string[] = []
  if (prefs.detergent && prefs.detergent !== 'standard') {
    const map: Record<string, string> = {
      hypoallergenic: 'Hypoallergenic/Baby Detergent',
      organic: 'Organic Gentle Detergent',
      customer_supplied: 'Use Customer Detergent in Bag'
    }
    if (map[prefs.detergent]) parts.push(map[prefs.detergent])
  }
  if (prefs.softener) {
    const map: Record<string, string> = {
      fresh_breeze: 'Softener: Fresh Breeze',
      lavender: 'Softener: Lavender',
      unscented: 'Softener: Unscented',
      no_softener: 'NO Softener'
    }
    if (map[prefs.softener]) parts.push(map[prefs.softener])
  }
  if (prefs.waterTemp && prefs.waterTemp !== 'cold') {
    parts.push(`Water: ${prefs.waterTemp === 'warm' ? 'Warm 40°C' : 'Hot for Whites'}`)
  }
  if (prefs.finishing) {
    const map: Record<string, string> = {
      fold: 'Finish: Folded',
      hang_shirts: 'Finish: Hang Shirts / Fold Rest',
      hang_all: 'Finish: Hang on Hangers'
    }
    if (map[prefs.finishing]) parts.push(map[prefs.finishing])
  }
  if (prefs.starch && prefs.starch !== 'none') {
    parts.push(`Starch: ${prefs.starch.toUpperCase()}`)
  }
  if (prefs.customNote && prefs.customNote.trim()) {
    parts.push(`Care Note: ${prefs.customNote.trim()}`)
  }
  return parts.join(', ')
}

export async function GET(req: Request) {
  try {
    const access = await checkPortalPublicAccess(req)
    if (!access.allowed) {
      return NextResponse.json({ error: 'Customer Portal is currently closed / Coming Soon', portalClosed: true }, { status: 503 })
    }
    const session = resolvePortalCustomer(req)
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const url = new URL(req.url)
    const searchPoisQuery = url.searchParams.get('q')?.trim() || ''

    const [customer, serviceItems, pois, shops, settingsRows] = await Promise.all([
      prisma.customer.findUnique({
        where: { id: session.customerId }
      }),
      prisma.serviceItem.findMany({
        orderBy: [{ category: 'asc' }, { price: 'asc' }]
      }),
      prisma.pOI.findMany({
        where: searchPoisQuery
          ? {
              OR: [
                { name: { contains: searchPoisQuery, mode: 'insensitive' } },
                { address: { contains: searchPoisQuery, mode: 'insensitive' } }
              ]
            }
          : undefined,
        orderBy: { name: 'asc' },
        take: searchPoisQuery ? 30 : 300
      }),
      prisma.shopLocation.findMany({
        orderBy: { id: 'asc' }
      }),
      prisma.setting.findMany({
        where: {
          key: {
            in: ['promptPayId', 'promptPayName', 'bankAccountInfo', 'proformaQrUrl']
          }
        }
      })
    ])

    // Resolve price overrides if customer has a custom priceListId
    let customPricesMap: Record<string, number> = {}
    if (customer?.priceListId) {
      const priceList = await prisma.priceList.findUnique({
        where: { id: customer.priceListId }
      })
      if (priceList?.servicePrices) {
        try {
          customPricesMap = JSON.parse(priceList.servicePrices)
        } catch {}
      }
    }

    const isMemberPricing = Boolean(customer?.isMember || customer?.isVIP)

    const catalog = serviceItems.map(item => {
      const customOverride = customPricesMap[item.id]
      const standardPrice = Number(item.price || 0)
      const memberPrice = Number(item.memberPrice || item.price || 0)
      const effectivePrice =
        customOverride !== undefined
          ? Number(customOverride)
          : isMemberPricing
          ? memberPrice
          : standardPrice

      return {
        id: item.id,
        name: item.name,
        nameEn: item.nameEn || item.name,
        category: item.category || 'GENERAL',
        unit: item.unit || 'pc',
        standardPrice,
        memberPrice,
        effectivePrice
      }
    })

    const packages = serviceItems
      .filter(s => s.category === 'PACKAGE' && s.price > 0)
      .sort((a, b) => a.price - b.price)
      .map(pkg => ({
        id: pkg.id,
        name: pkg.name,
        nameEn: pkg.nameEn || pkg.name,
        paidAmount: Number(pkg.price),
        totalCredit: Number(pkg.memberPrice || pkg.price),
        bonusAmount: Math.max(0, Number(pkg.memberPrice || pkg.price) - Number(pkg.price))
      }))

    const primaryShop =
      (customer?.branchId && shops.find(s => s.id === customer.branchId)) ||
      shops[0] ||
      null

    const settingsMap: Record<string, string> = {}
    for (const s of settingsRows) {
      settingsMap[s.key] = s.value
    }

    return NextResponse.json({
      success: true,
      isMemberPricing,
      catalog,
      packages,
      pois: pois.map(p => ({
        id: p.id,
        name: p.name,
        address: p.address,
        lat: p.lat,
        lng: p.lng
      })),
      hub: primaryShop
        ? {
            id: primaryShop.id,
            name: primaryShop.name,
            address: primaryShop.addressFull || primaryShop.address,
            phone: primaryShop.phone,
            lat: primaryShop.lat,
            lng: primaryShop.lng,
            proformaQrUrl: primaryShop.proformaQrUrl || settingsMap.proformaQrUrl || null
          }
        : {
            id: 'main',
            name: 'That Laundry Shop Hub',
            address: 'Sukhumvit, Bangkok',
            phone: '+66 61 412 2245',
            lat: 13.736717,
            lng: 100.563186,
            proformaQrUrl: settingsMap.proformaQrUrl || null
          },
      paymentInfo: {
        promptPayQrUrl: primaryShop?.proformaQrUrl || settingsMap.proformaQrUrl || null,
        promptPayId: settingsMap.promptPayId || '061-412-2245',
        accountName: settingsMap.promptPayName || 'That Laundry Shop Co., Ltd.',
        bankInfo: settingsMap.bankAccountInfo || 'Kasikornbank (KBank) / Thai QR PromptPay'
      }
    })
  } catch (err: any) {
    console.error('Portal catalog GET error:', err)
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 })
  }
}
