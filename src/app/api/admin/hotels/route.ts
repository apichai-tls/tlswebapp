import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isAdminOrSuperadmin, resolveRequestUser } from '@/lib/server-auth'
import {
  calculateHotelCommission,
  resolveOrderFullPrice,
  slugifyHotelName,
} from '@/lib/hotel-utils'
import { getHotelReportCutoffDate, HOTEL_REPORT_DEFAULT_START_DATE } from '@/lib/hotel-sync'

export const dynamic = 'force-dynamic'

function isAuthorizedAdmin(user: any): boolean {
  if (!user) return false
  if (isAdminOrSuperadmin(user)) return true
  if (user.department === 'management' || user.department === 'accounting_cso') return true
  const perms: string[] = Array.isArray(user.permissions) ? user.permissions : []
  return perms.includes('settings') || perms.includes('hotels') || perms.includes('customers')
}

export async function GET(req: Request) {
  try {
    const auth = await resolveRequestUser(req)
    if (!auth.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!isAuthorizedAdmin(auth.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const hotels = await prisma.hotelPartner.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        branch: { select: { id: true, name: true } },
        _count: { select: { rooms: true } },
        accounts: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            isActive: true,
            lastLoginAt: true,
            createdAt: true,
          },
        },
        orders: {
          where: {
            createdAt: { gte: HOTEL_REPORT_DEFAULT_START_DATE },
          },
          select: {
            id: true,
            jobId: true,
            estimatedTotal: true,
            memberTotalSnapshot: true,
            commissionTypeSnapshot: true,
            commissionValueSnapshot: true,
            commissionStatus: true,
            createdAt: true,
          },
        },
      },
    })

    const allJobIds = hotels.flatMap((h) => h.orders.map((o) => o.jobId))
    const jobs =
      allJobIds.length > 0
        ? await prisma.job.findMany({
            where: { id: { in: allJobIds } },
            select: { id: true, status: true, fee: true, totalAmount: true },
          })
        : []
    const jobMap = new Map(jobs.map((j) => [j.id, j]))

    const [branches, priceLists] = await Promise.all([
      prisma.shopLocation.findMany({ select: { id: true, name: true, lat: true, lng: true } }),
      prisma.priceList.findMany({ select: { id: true, name: true, isDefault: true } }),
    ])

    const enriched = hotels.map((h) => {
      const cutoffDate = getHotelReportCutoffDate(h.contractStartDate)
      const activeOrders = h.orders.filter(
        (order) => order.createdAt.getTime() >= cutoffDate.getTime()
      )
      let totalRevenue = 0
      let totalCommission = 0
      let pendingCommission = 0

      for (const order of activeOrders) {
        const job = jobMap.get(order.jobId)
        const price = resolveOrderFullPrice(
          job?.totalAmount,
          order.estimatedTotal,
          job?.status
        )
        const comm = calculateHotelCommission(
          price.amount,
          order.commissionTypeSnapshot,
          order.commissionValueSnapshot,
          job?.status,
          order.memberTotalSnapshot,
          job?.fee
        )
        totalRevenue += price.amount
        totalCommission += comm
        if (order.commissionStatus !== 'PAID') {
          pendingCommission += comm
        }
      }

      return {
        id: h.id,
        name: h.name,
        slug: h.slug,
        code: h.code,
        address: h.address,
        lat: h.lat,
        lng: h.lng,
        branchId: h.branchId,
        branchName: h.branch?.name || null,
        contactName: h.contactName,
        contactPhone: h.contactPhone,
        contactEmail: h.contactEmail,
        totalRooms: h.totalRooms ?? null,
        taxId: h.taxId || null,
        billingCompanyName: h.billingCompanyName || null,
        contractStartDate: h.contractStartDate || null,
        contractEndDate: h.contractEndDate || null,
        internalNote: h.internalNote || null,
        logoUrl: h.logoUrl,
        welcomeNote: h.welcomeNote,
        commissionType: h.commissionType,
        commissionValue: h.commissionValue,
        defaultDeliveryFee: Math.max(0, Number(h.defaultDeliveryFee) || 0),
        paymentMode: h.paymentMode,
        priceListId: h.priceListId,
        memberPriceListId: h.memberPriceListId,
        isActive: h.isActive,
        createdAt: h.createdAt,
        updatedAt: h.updatedAt,
        accounts: h.accounts,
        roomCount: h._count?.rooms ?? 0,
        stats: {
          orderCount: activeOrders.length,
          totalRevenue: Math.round(totalRevenue * 100) / 100,
          totalCommission: Math.round(totalCommission * 100) / 100,
          pendingCommission: Math.round(pendingCommission * 100) / 100,
        },
      }
    })

    return NextResponse.json({
      success: true,
      hotels: enriched,
      branches,
      priceLists,
    })
  } catch (err: any) {
    console.error('Admin hotels GET error:', err)
    return NextResponse.json({ error: 'Unable to load hotel partners.' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  try {
    const auth = await resolveRequestUser(req)
    if (!auth.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (!isAuthorizedAdmin(auth.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const body = await req.json()
    const name = String(body.name || '').trim()
    if (!name) {
      return NextResponse.json({ error: 'Hotel name is required.' }, { status: 400 })
    }

    const baseSlug = slugifyHotelName(body.slug || name)
    let slug = baseSlug
    const existing = await prisma.hotelPartner.findUnique({ where: { slug } })
    if (existing) {
      slug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`
    }

    const commissionType =
      body.commissionType === 'fixed' || body.commissionType === 'price_diff'
        ? body.commissionType
        : 'percentage'
    const rawCommissionValue =
      commissionType === 'price_diff' ? 0 : Math.max(0, Number(body.commissionValue) || 0)
    const commissionValue =
      commissionType === 'percentage' ? Math.min(100, rawCommissionValue) : rawCommissionValue

    const paymentMode =
      body.paymentMode === 'charge_to_room' || body.paymentMode === 'guest_direct'
        ? body.paymentMode
        : 'both'

    const hotel = await prisma.hotelPartner.create({
      data: {
        name,
        slug,
        code: body.code ? String(body.code).trim().toUpperCase().slice(0, 12) : null,
        address: body.address ? String(body.address).trim() : null,
        lat: Number.isFinite(Number(body.lat)) ? Number(body.lat) : null,
        lng: Number.isFinite(Number(body.lng)) ? Number(body.lng) : null,
        branchId: body.branchId || null,
        contactName: body.contactName ? String(body.contactName).trim() : null,
        contactPhone: body.contactPhone ? String(body.contactPhone).trim() : null,
        contactEmail: body.contactEmail ? String(body.contactEmail).trim() : null,
        totalRooms:
          body.totalRooms !== undefined && body.totalRooms !== '' && body.totalRooms !== null
            ? Math.max(0, Math.floor(Number(body.totalRooms) || 0)) || null
            : null,
        taxId: body.taxId ? String(body.taxId).trim() : null,
        billingCompanyName: body.billingCompanyName ? String(body.billingCompanyName).trim() : null,
        contractStartDate: body.contractStartDate ? String(body.contractStartDate).trim() : null,
        contractEndDate: body.contractEndDate ? String(body.contractEndDate).trim() : null,
        internalNote: body.internalNote ? String(body.internalNote).trim() : null,
        logoUrl: body.logoUrl ? String(body.logoUrl).trim() : null,
        welcomeNote: body.welcomeNote ? String(body.welcomeNote).trim() : null,
        commissionType,
        commissionValue,
        defaultDeliveryFee: Math.max(0, Number(body.defaultDeliveryFee) || 0),
        paymentMode,
        priceListId: body.priceListId || null,
        memberPriceListId: body.memberPriceListId || null,
        isActive: body.isActive !== false,
      },
    })

    await prisma.activityLog.create({
      data: {
        entityId: hotel.id,
        entityType: 'hotel_partner',
        action: 'CREATE_HOTEL',
        details: `Created hotel "${hotel.name}" (slug: ${hotel.slug}, commission: ${commissionType}=${commissionValue}, paymentMode: ${paymentMode})`,
        userId: auth.user.id,
        userName: auth.user.name || auth.user.email,
      },
    })

    return NextResponse.json({ success: true, hotel }, { status: 201 })
  } catch (err: any) {
    console.error('Admin hotels POST error:', err)
    return NextResponse.json({ error: 'Unable to create hotel partner.' }, { status: 500 })
  }
}
