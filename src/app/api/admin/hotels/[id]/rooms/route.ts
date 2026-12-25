import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isAdminOrSuperadmin, resolveRequestUser } from '@/lib/server-auth'

export const dynamic = 'force-dynamic'

function isAuthorizedAdmin(user: any): boolean {
  if (!user) return false
  if (isAdminOrSuperadmin(user)) return true
  if (user.department === 'management' || user.department === 'accounting_cso') return true
  const perms: string[] = Array.isArray(user.permissions) ? user.permissions : []
  return perms.includes('settings') || perms.includes('hotels') || perms.includes('customers')
}

/**
 * Parses single room numbers, comma/newline lists, and numeric ranges.
 * Examples:
 * - "402" -> ["402"]
 * - "401, 402, 403" -> ["401", "402", "403"]
 * - "101-110, 201-205" -> ["101", ..., "110", "201", ..., "205"]
 */
function parseRoomNumbers(raw: string): string[] {
  const tokens = String(raw || '')
    .split(/[\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean)

  const set = new Set<string>()
  for (const token of tokens) {
    const rangeMatch = token.match(/^([A-Za-z]*)(\d+)\s*[-–—]\s*\1?(\d+)$/)
    if (rangeMatch) {
      const prefix = rangeMatch[1] || ''
      const startStr = rangeMatch[2]
      const endStr = rangeMatch[3]
      const start = parseInt(startStr, 10)
      const end = parseInt(endStr, 10)
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 500) {
        const padLen = startStr.length
        for (let n = start; n <= end; n++) {
          const numStr = String(n).padStart(padLen, '0')
          set.add(`${prefix}${numStr}`)
        }
        continue
      }
    }
    const clean = token.replace(/^Room\s*/i, '').trim().slice(0, 24)
    if (clean) set.add(clean)
  }

  return Array.from(set).slice(0, 1000)
}

function naturalSortRooms<T extends { roomNumber: string }>(rooms: T[]): T[] {
  return [...rooms].sort((a, b) =>
    a.roomNumber.localeCompare(b.roomNumber, undefined, {
      numeric: true,
      sensitivity: 'base',
    })
  )
}

export async function GET(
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
    const hotel = await prisma.hotelPartner.findUnique({
      where: { id: hotelId },
      select: { id: true, name: true, slug: true, totalRooms: true },
    })
    if (!hotel) {
      return NextResponse.json({ error: 'Hotel partner not found.' }, { status: 404 })
    }

    const rooms = await prisma.hotelRoom.findMany({
      where: { hotelId },
    })

    return NextResponse.json({
      success: true,
      hotel,
      rooms: naturalSortRooms(rooms),
    })
  } catch (err: any) {
    console.error('Admin hotel rooms GET error:', err)
    return NextResponse.json({ error: 'Unable to load hotel rooms.' }, { status: 500 })
  }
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
    const hotel = await prisma.hotelPartner.findUnique({
      where: { id: hotelId },
      select: { id: true, name: true, slug: true },
    })
    if (!hotel) {
      return NextResponse.json({ error: 'Hotel partner not found.' }, { status: 404 })
    }

    const body = await req.json()
    const roomNumbers = parseRoomNumbers(String(body.roomsInput || body.roomNumber || ''))
    if (roomNumbers.length === 0) {
      return NextResponse.json(
        { error: 'Please enter at least one room number (e.g. 101-110 or 401, 402).' },
        { status: 400 }
      )
    }

    const data = roomNumbers.map((roomNumber) => {
      const floorMatch = roomNumber.match(/(\d+)/)
      let floor: string | null = null
      if (floorMatch && floorMatch[1].length >= 3) {
        floor = floorMatch[1].slice(0, -2)
      }
      return {
        hotelId,
        roomNumber,
        floor,
        defaultAddress: `${hotel.name}, Room ${roomNumber}`,
        isActive: true,
      }
    })

    const result = await prisma.hotelRoom.createMany({
      data,
      skipDuplicates: true,
    })

    await prisma.activityLog.create({
      data: {
        entityId: hotelId,
        entityType: 'hotel_room',
        action: 'ADD_HOTEL_ROOMS',
        details: `Added ${result.count} room(s) for "${hotel.name}" (input count: ${roomNumbers.length})`,
        userId: auth.user.id,
        userName: auth.user.name || auth.user.email,
      },
    })

    const rooms = await prisma.hotelRoom.findMany({ where: { hotelId } })
    return NextResponse.json(
      {
        success: true,
        addedCount: result.count,
        rooms: naturalSortRooms(rooms),
      },
      { status: 201 }
    )
  } catch (err: any) {
    console.error('Admin hotel rooms POST error:', err)
    return NextResponse.json({ error: 'Unable to add hotel rooms.' }, { status: 500 })
  }
}

export async function DELETE(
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
    const { searchParams } = new URL(req.url)
    const roomId = String(searchParams.get('roomId') || '').trim()

    if (!roomId) {
      return NextResponse.json({ error: 'roomId is required.' }, { status: 400 })
    }

    const existing = await prisma.hotelRoom.findUnique({ where: { id: roomId } })
    if (!existing || existing.hotelId !== hotelId) {
      return NextResponse.json({ error: 'Room not found.' }, { status: 404 })
    }

    await prisma.hotelRoom.delete({ where: { id: roomId } })

    const rooms = await prisma.hotelRoom.findMany({ where: { hotelId } })
    return NextResponse.json({
      success: true,
      rooms: naturalSortRooms(rooms),
    })
  } catch (err: any) {
    console.error('Admin hotel rooms DELETE error:', err)
    return NextResponse.json({ error: 'Unable to delete hotel room.' }, { status: 500 })
  }
}
