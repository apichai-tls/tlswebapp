import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isAdminOrSuperadmin, resolveRequestUser } from '@/lib/server-auth'
import { hashPassword } from '@/lib/hotel-auth'

export const dynamic = 'force-dynamic'

function isAuthorizedAdmin(user: any): boolean {
  if (!user) return false
  if (isAdminOrSuperadmin(user)) return true
  if (user.department === 'management' || user.department === 'accounting_cso') return true
  const perms: string[] = Array.isArray(user.permissions) ? user.permissions : []
  return perms.includes('settings') || perms.includes('hotels') || perms.includes('customers')
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await resolveRequestUser(req)
    if (!auth.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isAuthorizedAdmin(auth.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const { id: hotelId } = await context.params
    const hotel = await prisma.hotelPartner.findUnique({ where: { id: hotelId } })
    if (!hotel) {
      return NextResponse.json({ error: 'Hotel partner not found.' }, { status: 404 })
    }

    const body = await req.json()
    const name = String(body.name || '').trim()
    const email = String(body.email || '').trim().toLowerCase()
    const password = String(body.password || '')
    const role = body.role === 'accounts' ? 'accounts' : 'front_desk'

    if (!name || !email || password.length < 6) {
      return NextResponse.json(
        { error: 'Name, valid email, and password (min 6 characters) are required.' },
        { status: 400 }
      )
    }

    const duplicate = await prisma.hotelAccount.findUnique({ where: { email } })
    if (duplicate) {
      return NextResponse.json(
        { error: 'An account with this email already exists.' },
        { status: 409 }
      )
    }

    const account = await prisma.hotelAccount.create({
      data: {
        hotelId,
        name,
        email,
        passwordHash: hashPassword(password),
        role,
        isActive: true,
      },
      select: {
        id: true,
        hotelId: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    })

    await prisma.activityLog.create({
      data: {
        entityId: hotelId,
        entityType: 'hotel_account',
        action: 'CREATE_HOTEL_ACCOUNT',
        details: `Created hotel ${role} account "${email}" for "${hotel.name}"`,
        userId: auth.user.id,
        userName: auth.user.name || auth.user.email,
      },
    })

    return NextResponse.json({ success: true, account }, { status: 201 })
  } catch (err: any) {
    console.error('Admin hotel account POST error:', err)
    return NextResponse.json({ error: 'Unable to create hotel account.' }, { status: 500 })
  }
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

    const { id: hotelId } = await context.params
    const body = await req.json()
    const accountId = String(body.accountId || '').trim()
    if (!accountId) {
      return NextResponse.json({ error: 'accountId is required.' }, { status: 400 })
    }

    const existing = await prisma.hotelAccount.findUnique({ where: { id: accountId } })
    if (!existing || existing.hotelId !== hotelId) {
      return NextResponse.json({ error: 'Hotel account not found.' }, { status: 404 })
    }

    const updates: Record<string, any> = {}
    const auditNotes: string[] = []

    if (body.role === 'accounts' || body.role === 'front_desk') {
      if (body.role !== existing.role) {
        updates.role = body.role
        auditNotes.push(`role: ${existing.role} -> ${body.role}`)
      }
    }
    if (typeof body.isActive === 'boolean' && body.isActive !== existing.isActive) {
      updates.isActive = body.isActive
      auditNotes.push(`isActive: ${existing.isActive} -> ${body.isActive}`)
    }
    if (typeof body.password === 'string' && body.password.length >= 6) {
      updates.passwordHash = hashPassword(body.password)
      auditNotes.push('password reset')
    }

    const account = await prisma.hotelAccount.update({
      where: { id: accountId },
      data: updates,
      select: {
        id: true,
        hotelId: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
      },
    })

    await prisma.activityLog.create({
      data: {
        entityId: hotelId,
        entityType: 'hotel_account',
        action: 'UPDATE_HOTEL_ACCOUNT',
        details: `Updated hotel account "${account.email}": ${auditNotes.join('; ') || 'no change'}`,
        userId: auth.user.id,
        userName: auth.user.name || auth.user.email,
      },
    })

    return NextResponse.json({ success: true, account })
  } catch (err: any) {
    console.error('Admin hotel account PATCH error:', err)
    return NextResponse.json({ error: 'Unable to update hotel account.' }, { status: 500 })
  }
}
