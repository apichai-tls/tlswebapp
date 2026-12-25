import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isAdminOrSuperadmin, resolveRequestUser } from '@/lib/server-auth'
import { slugifyHotelName } from '@/lib/hotel-utils'

export const dynamic = 'force-dynamic'

function isAuthorizedAdmin(user: any): boolean {
  if (!user) return false
  if (isAdminOrSuperadmin(user)) return true
  if (user.department === 'management' || user.department === 'accounting_cso') return true
  const perms: string[] = Array.isArray(user.permissions) ? user.permissions : []
  return perms.includes('settings') || perms.includes('hotels') || perms.includes('customers')
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await resolveRequestUser(req)
    if (!auth.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isAuthorizedAdmin(auth.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const { id } = await context.params
    const existing = await prisma.hotelPartner.findUnique({ where: { id } })
    if (!existing) {
      return NextResponse.json({ error: 'Hotel partner not found.' }, { status: 404 })
    }

    const body = await req.json()
    const updates: Record<string, any> = {}
    const auditNotes: string[] = []

    if (typeof body.name === 'string' && body.name.trim()) {
      updates.name = body.name.trim()
    }
    if (typeof body.slug === 'string' && body.slug.trim()) {
      const nextSlug = slugifyHotelName(body.slug)
      if (nextSlug !== existing.slug) {
        const dup = await prisma.hotelPartner.findUnique({ where: { slug: nextSlug } })
        if (dup) {
          return NextResponse.json(
            { error: 'That QR slug is already used by another hotel.' },
            { status: 409 }
          )
        }
        updates.slug = nextSlug
        auditNotes.push(`slug: ${existing.slug} -> ${nextSlug}`)
      }
    }
    if (body.code !== undefined) updates.code = body.code ? String(body.code).trim().toUpperCase().slice(0, 12) : null
    if (body.address !== undefined) updates.address = body.address ? String(body.address).trim() : null
    if (body.lat !== undefined) {
      updates.lat = body.lat === null || body.lat === '' ? null : Number.isFinite(Number(body.lat)) ? Number(body.lat) : existing.lat
    }
    if (body.lng !== undefined) {
      updates.lng = body.lng === null || body.lng === '' ? null : Number.isFinite(Number(body.lng)) ? Number(body.lng) : existing.lng
    }
    if (body.branchId !== undefined) updates.branchId = body.branchId || null
    if (body.contactName !== undefined) updates.contactName = body.contactName ? String(body.contactName).trim() : null
    if (body.contactPhone !== undefined) updates.contactPhone = body.contactPhone ? String(body.contactPhone).trim() : null
    if (body.contactEmail !== undefined) updates.contactEmail = body.contactEmail ? String(body.contactEmail).trim() : null
    if (body.totalRooms !== undefined) {
      updates.totalRooms =
        body.totalRooms === '' || body.totalRooms === null
          ? null
          : Math.max(0, Math.floor(Number(body.totalRooms) || 0)) || null
    }
    if (body.taxId !== undefined) updates.taxId = body.taxId ? String(body.taxId).trim() : null
    if (body.billingCompanyName !== undefined) {
      updates.billingCompanyName = body.billingCompanyName ? String(body.billingCompanyName).trim() : null
    }
    if (body.contractStartDate !== undefined) {
      updates.contractStartDate = body.contractStartDate ? String(body.contractStartDate).trim() : null
    }
    if (body.contractEndDate !== undefined) {
      updates.contractEndDate = body.contractEndDate ? String(body.contractEndDate).trim() : null
    }
    if (body.internalNote !== undefined) {
      updates.internalNote = body.internalNote ? String(body.internalNote).trim() : null
    }
    if (body.logoUrl !== undefined) {
      updates.logoUrl = body.logoUrl ? String(body.logoUrl).trim() : null
    }
    if (body.welcomeNote !== undefined) updates.welcomeNote = body.welcomeNote ? String(body.welcomeNote).trim() : null
    if (body.priceListId !== undefined) updates.priceListId = body.priceListId || null
    if (body.memberPriceListId !== undefined) {
      updates.memberPriceListId = body.memberPriceListId || null
    }
    if (typeof body.isActive === 'boolean') {
      updates.isActive = body.isActive
      if (body.isActive !== existing.isActive) {
        auditNotes.push(`isActive: ${existing.isActive} -> ${body.isActive}`)
      }
    }

    if (body.paymentMode === 'both' || body.paymentMode === 'charge_to_room' || body.paymentMode === 'guest_direct') {
      updates.paymentMode = body.paymentMode
      if (body.paymentMode !== existing.paymentMode) {
        auditNotes.push(`paymentMode: ${existing.paymentMode} -> ${body.paymentMode}`)
      }
    }

    // Strict financial validation + audit trail on commission changes
    const nextType =
      body.commissionType === 'fixed' ||
      body.commissionType === 'percentage' ||
      body.commissionType === 'price_diff'
        ? body.commissionType
        : existing.commissionType
    const nextValueRaw =
      nextType === 'price_diff'
        ? 0
        : body.commissionValue !== undefined
        ? Math.max(0, Number(body.commissionValue) || 0)
        : existing.commissionValue
    const nextValue =
      nextType === 'percentage' ? Math.min(100, nextValueRaw) : nextValueRaw

    if (nextType !== existing.commissionType || nextValue !== existing.commissionValue) {
      updates.commissionType = nextType
      updates.commissionValue = nextValue
      auditNotes.push(
        `commission: ${existing.commissionType}=${existing.commissionValue} -> ${nextType}=${nextValue}`
      )
    }

    if (body.defaultDeliveryFee !== undefined) {
      const nextFee = Math.max(0, Math.round((Number(body.defaultDeliveryFee) || 0) * 100) / 100)
      if (nextFee !== (Number(existing.defaultDeliveryFee) || 0)) {
        updates.defaultDeliveryFee = nextFee
        auditNotes.push(
          `defaultDeliveryFee: ${existing.defaultDeliveryFee ?? 0} -> ${nextFee}`
        )
      }
    }

    const updated = await prisma.hotelPartner.update({
      where: { id },
      data: updates,
    })

    await prisma.activityLog.create({
      data: {
        entityId: id,
        entityType: 'hotel_partner',
        action: 'UPDATE_HOTEL',
        details:
          auditNotes.length > 0
            ? `Updated hotel "${updated.name}": ${auditNotes.join('; ')}`
            : `Updated hotel "${updated.name}" details`,
        userId: auth.user.id,
        userName: auth.user.name || auth.user.email,
      },
    })

    return NextResponse.json({ success: true, hotel: updated })
  } catch (err: any) {
    console.error('Admin hotel PATCH error:', err)
    return NextResponse.json({ error: 'Unable to update hotel partner.' }, { status: 500 })
  }
}
