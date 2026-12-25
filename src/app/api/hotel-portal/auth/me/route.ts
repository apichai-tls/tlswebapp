import { NextResponse } from 'next/server'
import { resolveHotelSession } from '@/lib/hotel-auth'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const session = await resolveHotelSession(req)
    if (!session) {
      return NextResponse.json({ authenticated: false }, { status: 401 })
    }
    return NextResponse.json({
      authenticated: true,
      user: {
        id: session.accountId,
        name: session.name,
        email: session.email,
        role: session.role,
        hotelId: session.hotelId,
        hotelName: session.hotelName,
        hotelSlug: session.hotelSlug,
      },
    })
  } catch (err: any) {
    console.error('Hotel portal /me error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
