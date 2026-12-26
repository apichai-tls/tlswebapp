import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import {
  attachHotelSessionCookie,
  generateHotelToken,
  verifyPassword,
} from '@/lib/hotel-auth'
import { checkRateLimit, getRequestClientIp } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    const ip = getRequestClientIp(req)
    const rl = checkRateLimit({
      namespace: 'hotel-login',
      key: ip,
      maxRequests: 15,
      windowMs: 15 * 60 * 1000,
      blockDurationMs: 15 * 60 * 1000,
    })

    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many sign-in attempts. Please wait ${rl.retryAfterSeconds}s.` },
        { status: 429 }
      )
    }

    const body = await req.json()
    const email = String(body.email || '').trim().toLowerCase()
    const password = String(body.password || '')

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Please enter both email and password.' },
        { status: 400 }
      )
    }

    const account = await prisma.hotelAccount.findUnique({
      where: { email },
      include: {
        hotel: {
          select: { id: true, name: true, slug: true, isActive: true },
        },
      },
    })

    if (
      !account ||
      !account.isActive ||
      !account.hotel ||
      !account.hotel.isActive ||
      !verifyPassword(password, account.passwordHash)
    ) {
      return NextResponse.json(
        { error: 'Invalid email or password, or account is inactive.' },
        { status: 401 }
      )
    }

    const role = account.role === 'accounts' ? 'accounts' : 'front_desk'

    await prisma.hotelAccount.update({
      where: { id: account.id },
      data: { lastLoginAt: new Date() },
    })

    const token = generateHotelToken({
      accountId: account.id,
      hotelId: account.hotel.id,
      hotelSlug: account.hotel.slug,
      email: account.email,
      name: account.name,
      role,
    })

    const res = NextResponse.json({
      success: true,
      user: {
        id: account.id,
        name: account.name,
        email: account.email,
        role,
        hotelId: account.hotel.id,
        hotelName: account.hotel.name,
        hotelSlug: account.hotel.slug,
      },
    })

    attachHotelSessionCookie(res, token)
    return res
  } catch (err: any) {
    console.error('Hotel portal login error:', err)
    return NextResponse.json({ error: 'Unable to sign in right now.' }, { status: 500 })
  }
}
