import { NextResponse } from 'next/server'
import path from 'path'
import fs from 'fs/promises'
import { prisma } from '@/lib/prisma'
import { requireHotelSession } from '@/lib/hotel-auth'
import { invalidateDbCache } from '@/lib/db-cache'

export const dynamic = 'force-dynamic'

const MAX_BYTES = 10 * 1024 * 1024 // 10 MB
const ALLOWED_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const sessionOrRes = await requireHotelSession(req)
    if (sessionOrRes instanceof NextResponse) return sessionOrRes
    const session = sessionOrRes
    if (session.role !== 'front_desk') {
      return NextResponse.json(
        { error: 'Forbidden: Only Reception / Concierge accounts can upload bag photos.' },
        { status: 403 }
      )
    }

    const { id: orderId } = await context.params
    const hotelOrder = await prisma.hotelOrder.findUnique({
      where: { id: orderId },
    })

    if (!hotelOrder || hotelOrder.hotelId !== session.hotelId) {
      return NextResponse.json({ error: 'Order not found.' }, { status: 404 })
    }

    const contentType = (req.headers.get('content-type') || '').toLowerCase()
    let buffer: Buffer | null = null
    let ext = 'jpg'

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData()
      const file = formData.get('photo') || formData.get('file')
      if (!file || !(file instanceof File)) {
        return NextResponse.json({ error: 'No photo file provided.' }, { status: 400 })
      }
      const mappedExt = ALLOWED_MIME[file.type.toLowerCase()]
      if (!mappedExt) {
        return NextResponse.json(
          { error: 'Please upload a JPEG, PNG, or WebP photo.' },
          { status: 400 }
        )
      }
      if (file.size <= 0 || file.size > MAX_BYTES) {
        return NextResponse.json(
          { error: 'Photo size must be between 1 byte and 10 MB.' },
          { status: 400 }
        )
      }
      ext = mappedExt
      buffer = Buffer.from(await file.arrayBuffer())
    } else {
      const body = await req.json()
      const dataUrl = String(body.imageDataUrl || '')
      const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i)
      if (!match) {
        return NextResponse.json(
          { error: 'Invalid image format. Use JPEG, PNG, or WebP.' },
          { status: 400 }
        )
      }
      ext = ALLOWED_MIME[match[1].toLowerCase()] || 'jpg'
      buffer = Buffer.from(match[2], 'base64')
      if (buffer.length <= 0 || buffer.length > MAX_BYTES) {
        return NextResponse.json(
          { error: 'Photo size must be under 10 MB.' },
          { status: 400 }
        )
      }
    }

    const safeCode = hotelOrder.orderCode.replace(/[^A-Za-z0-9_-]/g, '')
    const filename = `${safeCode}-${Date.now()}.${ext}`
    const dir = path.join(process.cwd(), 'public', 'uploads', 'hotel-bags')
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, filename), buffer)

    const bagImageUrl = `/uploads/hotel-bags/${filename}`

    await prisma.job.update({
      where: { id: hotelOrder.jobId },
      data: {
        bagImageUrl,
        updatedAt: new Date(),
      },
    })

    await prisma.activityLog.create({
      data: {
        entityId: hotelOrder.jobId,
        entityType: 'job',
        action: 'HOTEL_BAG_PHOTO_UPLOADED',
        details: `Hotel staff (${session.name}, ${session.hotelName}) uploaded laundry bag photo for Room ${hotelOrder.roomNumber} (${hotelOrder.orderCode})`,
        userId: session.accountId,
        userName: `${session.name} (${session.hotelName})`,
      },
    })

    invalidateDbCache()

    return NextResponse.json({
      success: true,
      bagImageUrl,
      orderCode: hotelOrder.orderCode,
      roomNumber: hotelOrder.roomNumber,
    })
  } catch (err: any) {
    console.error('Hotel bag photo upload error:', err)
    return NextResponse.json(
      { error: 'Unable to upload bag photo right now.' },
      { status: 500 }
    )
  }
}
