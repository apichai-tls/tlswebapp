import crypto from 'crypto'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { assertSessionSecretConfigured } from '@/lib/server-auth'
import { hashPassword, verifyPassword } from '@/lib/external-api-auth'

export { hashPassword, verifyPassword }

export const HOTEL_COOKIE_NAME = 'tls_hotel_token'
export const HOTEL_SESSION_TTL_SEC = 7 * 24 * 60 * 60 // 7 days

export type HotelRole = 'front_desk' | 'accounts'

export interface HotelTokenPayload {
  accountId: string
  hotelId: string
  hotelSlug: string
  email: string
  name: string
  role: HotelRole
}

export interface VerifiedHotelSession {
  accountId: string
  hotelId: string
  hotelName: string
  hotelSlug: string
  email: string
  name: string
  role: HotelRole
}

function getHotelJwtSecret(): string {
  const base = assertSessionSecretConfigured()
  return crypto.createHash('sha256').update(`hotel-portal-v1:${base}`).digest('hex')
}

export function generateHotelToken(payload: HotelTokenPayload): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const nowSec = Math.floor(Date.now() / 1000)
  const body = Buffer.from(
    JSON.stringify({
      ...payload,
      scope: 'hotel_portal',
      iat: nowSec,
      exp: nowSec + HOTEL_SESSION_TTL_SEC,
    })
  ).toString('base64url')

  const signature = crypto
    .createHmac('sha256', getHotelJwtSecret())
    .update(`${header}.${body}`)
    .digest('base64url')

  return `${header}.${body}.${signature}`
}

export function verifyHotelToken(tokenString: string): HotelTokenPayload | null {
  try {
    const parts = tokenString.replace(/^Bearer\s+/i, '').trim().split('.')
    if (parts.length !== 3) return null
    const [header, body, signature] = parts

    const expectedSig = crypto
      .createHmac('sha256', getHotelJwtSecret())
      .update(`${header}.${body}`)
      .digest('base64url')

    if (expectedSig.length !== signature.length) return null
    if (!crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(signature))) return null

    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8'))
    const nowSec = Math.floor(Date.now() / 1000)

    if (
      !payload ||
      payload.scope !== 'hotel_portal' ||
      !payload.accountId ||
      !payload.hotelId ||
      (payload.role !== 'front_desk' && payload.role !== 'accounts') ||
      typeof payload.iat !== 'number' ||
      !Number.isFinite(payload.iat) ||
      payload.iat <= 0 ||
      payload.iat > nowSec + 60 ||
      typeof payload.exp !== 'number' ||
      !Number.isFinite(payload.exp) ||
      payload.exp <= payload.iat ||
      payload.exp - payload.iat > HOTEL_SESSION_TTL_SEC ||
      payload.exp < nowSec
    ) {
      return null
    }

    return {
      accountId: String(payload.accountId),
      hotelId: String(payload.hotelId),
      hotelSlug: String(payload.hotelSlug || ''),
      email: String(payload.email || ''),
      name: String(payload.name || ''),
      role: payload.role,
    }
  } catch {
    return null
  }
}

function extractRawToken(req: Request): string | null {
  const authHeader = req.headers.get('authorization')
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim()
  }

  const cookieHeader = req.headers.get('cookie')
  if (cookieHeader) {
    const match = cookieHeader
      .split(';')
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${HOTEL_COOKIE_NAME}=`))
    if (match) {
      return decodeURIComponent(match.slice(HOTEL_COOKIE_NAME.length + 1).trim())
    }
  }

  return null
}

/**
 * Resolves and authoritatively verifies a Hotel Portal session against the database.
 * Ensures disabled accounts or deactivated hotels immediately lose access.
 */
export async function resolveHotelSession(req: Request): Promise<VerifiedHotelSession | null> {
  const raw = extractRawToken(req)
  if (!raw) return null
  const decoded = verifyHotelToken(raw)
  if (!decoded) return null

  const account = await prisma.hotelAccount.findUnique({
    where: { id: decoded.accountId },
    include: {
      hotel: {
        select: { id: true, name: true, slug: true, isActive: true },
      },
    },
  })

  if (!account || !account.isActive || !account.hotel || !account.hotel.isActive) {
    return null
  }

  if (account.role !== 'front_desk' && account.role !== 'accounts') {
    return null
  }

  return {
    accountId: account.id,
    hotelId: account.hotel.id,
    hotelName: account.hotel.name,
    hotelSlug: account.hotel.slug,
    email: account.email,
    name: account.name,
    role: account.role,
  }
}

/**
 * Requires any valid Hotel Portal session (`front_desk` or `accounts`).
 */
export async function requireHotelSession(
  req: Request
): Promise<VerifiedHotelSession | NextResponse> {
  const session = await resolveHotelSession(req)
  if (!session) {
    return NextResponse.json(
      { error: 'Unauthorized: Please sign in to the Hotel Portal.' },
      { status: 401 }
    )
  }
  return session
}

/**
 * STRICT exclusive gate for Hotel Accounts commission reports.
 * Front desk staff and non-hotel users are denied with 403 Forbidden.
 */
export async function requireHotelAccountsSession(
  req: Request
): Promise<VerifiedHotelSession | NextResponse> {
  const session = await resolveHotelSession(req)
  if (!session) {
    return NextResponse.json(
      { error: 'Unauthorized: Hotel Accounts sign-in required.' },
      { status: 401 }
    )
  }
  if (session.role !== 'accounts') {
    return NextResponse.json(
      {
        error:
          'Forbidden: Commission & pricing reports are strictly exclusive to Hotel Accounts users.',
      },
      { status: 403 }
    )
  }
  return session
}

export function attachHotelSessionCookie(res: NextResponse, token: string): void {
  res.cookies.set({
    name: HOTEL_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: HOTEL_SESSION_TTL_SEC,
  })
}

export function clearHotelSessionCookie(res: NextResponse): void {
  res.cookies.set({
    name: HOTEL_COOKIE_NAME,
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  })
}
