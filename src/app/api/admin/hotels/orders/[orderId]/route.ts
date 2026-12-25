import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isAdminOrSuperadmin, resolveRequestUser } from '@/lib/server-auth'

export const dynamic = 'force-dynamic'

function isAuthorizedAdmin(user: any): boolean {
  if (!user) return false
  if (isAdminOrSuperadmin(user)) return true
  if (user.department === 'management' || user.department === 'accounting_cso') return true
  const perms: string[] = Array.isArray(user.permissions) ? user.permissions : []
  return perms.includes('settings') || perms.includes('hotels') || perms.includes('reports')
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ orderId: string }> }
) {
  try {
    const auth = await resolveRequestUser(req)
    if (!auth.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isAuthorizedAdmin(auth.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const { orderId } = await context.params
    const existing = await prisma.hotelOrder.findUnique({ where: { id: orderId } })
    if (!existing) {
      return NextResponse.json({ error: 'Hotel order not found.' }, { status: 404 })
    }

    const body = await req.json()
    const nextStatus = String(body.commissionStatus || existing.commissionStatus).toUpperCase()
    if (!['PENDING', 'APPROVED', 'PAID'].includes(nextStatus)) {
      return NextResponse.json({ error: 'Invalid commission status.' }, { status: 400 })
    }

    const updated = await prisma.hotelOrder.update({
      where: { id: orderId },
      data: {
        commissionStatus: nextStatus,
        commissionPaidAt:
          nextStatus === 'PAID' ? existing.commissionPaidAt || new Date() : null,
        commissionNote:
          body.commissionNote !== undefined
            ? String(body.commissionNote || '').trim() || null
            : existing.commissionNote,
      },
    })

    await prisma.activityLog.create({
      data: {
        entityId: existing.hotelId,
        entityType: 'hotel_commission',
        action: 'UPDATE_COMMISSION_STATUS',
        details: `Order ${existing.orderCode} (Rm ${existing.roomNumber}) commission status: ${existing.commissionStatus} -> ${nextStatus}${body.commissionNote ? ` (${body.commissionNote})` : ''}`,
        userId: auth.user.id,
        userName: auth.user.name || auth.user.email,
      },
    })

    return NextResponse.json({ success: true, order: updated })
  } catch (err: any) {
    console.error('Admin hotel order PATCH error:', err)
    return NextResponse.json({ error: 'Unable to update commission status.' }, { status: 500 })
  }
}
