import { NextResponse } from 'next/server'
import { clearHotelSessionCookie } from '@/lib/hotel-auth'

export const dynamic = 'force-dynamic'

export async function POST() {
  const res = NextResponse.json({ success: true })
  clearHotelSessionCookie(res)
  return res
}
