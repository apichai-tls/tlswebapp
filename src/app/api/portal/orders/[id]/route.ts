import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { resolvePortalCustomer, checkPortalPublicAccess } from '@/lib/portal-auth'
import { formatPortalOrder, parseImageArray } from '@/lib/portal-utils'
import { invalidateDbCache } from '@/lib/db-cache'

export const dynamic = 'force-dynamic'

function parseBangkokTimestamp(dateStr: string, hour: number, minute = 0): Date {
  const [y, m, d] = String(dateStr).split('-').map(Number)
  if (y && m && d) {
    const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000
    return new Date(Date.UTC(y, m - 1, d, hour, minute, 0, 0) - BANGKOK_OFFSET_MS)
  }
  return new Date()
}

function parseSlotHours(timeSlot: string): { startHour: number; endHour: number } {
  const matches = Array.from(String(timeSlot).matchAll(/(\d{1,2}):(\d{2})/g))
  if (matches.length >= 2) {
    const startHour = Math.min(23, Math.max(0, parseInt(matches[0][1], 10)))
    const endHour = Math.min(23, Math.max(startHour + 1, parseInt(matches[1][1], 10)))
    return { startHour, endHour }
  }
  return { startHour: 9, endHour: 12 }
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const access = await checkPortalPublicAccess(req)
    if (!access.allowed) {
      return NextResponse.json({ error: 'Customer Portal is currently closed / Coming Soon', portalClosed: true }, { status: 503 })
    }
    const { id } = await context.params
    const session = resolvePortalCustomer(req)
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const job = await prisma.job.findUnique({
      where: { id },
      include: {
        branch: true
      }
    })

    if (!job) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }

    if (job.customerId !== session.customerId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const order = formatPortalOrder(job)

    // Lookup assigned rider if any
    const activeRiderId =
      order.tracking.currentStep >= 5
        ? job.deliveryRiderId || job.riderId || job.pickupRiderId
        : job.pickupRiderId || job.riderId || job.deliveryRiderId

    let assignedRider: any = null
    if (activeRiderId) {
      const riderRow = await prisma.rider.findUnique({
        where: { id: activeRiderId }
      })
      if (riderRow) {
        assignedRider = {
          id: riderRow.id,
          name: riderRow.nickname || riderRow.name,
          phone: riderRow.phone,
          vehicleType: riderRow.vehicleType || 'Motorcycle',
          vehiclePlate: riderRow.vehiclePlate || null,
          currentLat: riderRow.currentLat || job.branch?.lat || 13.736717,
          currentLng: riderRow.currentLng || job.branch?.lng || 100.563186,
          rating: riderRow.rating || 5.0
        }
      }
    }

    return NextResponse.json({
      success: true,
      order: {
        ...order,
        branchName: job.branch?.name || 'Main Hub',
        branchLat: job.branch?.lat || 13.736717,
        branchLng: job.branch?.lng || 100.563186,
        proformaQrUrl: job.branch?.proformaQrUrl || null,
        assignedRider
      }
    })
  } catch (err: any) {
    console.error('Portal order detail GET error:', err)
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const access = await checkPortalPublicAccess(req)
    if (!access.allowed) {
      return NextResponse.json({ error: 'Customer Portal is currently closed / Coming Soon', portalClosed: true }, { status: 503 })
    }
    const { id } = await context.params
    const session = resolvePortalCustomer(req)
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const job = await prisma.job.findUnique({
      where: { id },
      include: { branch: true }
    })

    if (!job) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }

    if (job.customerId !== session.customerId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const body = await req.json()
    const { action } = body
    const formatted = formatPortalOrder(job)

    // ACTION 1: RESCHEDULE PICKUP
    if (action === 'reschedule') {
      if (formatted.tracking.currentStep > 1) {
        return NextResponse.json(
          { error: 'Only orders awaiting pickup (Step 1) can be rescheduled directly. Please contact concierge on WhatsApp.' },
          { status: 400 }
        )
      }

      const { scheduledDate, timeSlot = '09:00 - 12:00', note } = body
      if (!scheduledDate) {
        return NextResponse.json({ error: 'New pickup date is required' }, { status: 400 })
      }

      const { startHour, endHour } = parseSlotHours(timeSlot)
      const pickupStart = parseBangkokTimestamp(scheduledDate, startHour, 0)
      const pickupEnd = parseBangkokTimestamp(scheduledDate, endHour, 0)

      let updatedRemark = job.remark || ''
      if (updatedRemark.includes('Pickup Slot:')) {
        updatedRemark = updatedRemark.replace(/Pickup Slot:\s*[^|]+/, `Pickup Slot: ${timeSlot}`)
      } else {
        updatedRemark = `${updatedRemark} | Pickup Slot: ${timeSlot}`.trim()
      }
      if (note && String(note).trim()) {
        updatedRemark = `${updatedRemark} | Reschedule Note: ${String(note).trim()}`
      }

      const updatedJob = await prisma.job.update({
        where: { id: job.id },
        data: {
          scheduledAt: pickupStart,
          pickupScheduledAt: pickupStart,
          pickupScheduledEndAt: pickupEnd,
          remark: updatedRemark
        }
      })

      try {
        invalidateDbCache('jobs')
        const { publishOrderEvent } = await import('@/lib/realtime-bus')
        await publishOrderEvent({
          type: 'job.updated',
          job: updatedJob,
          action: 'reschedule',
          actorId: session.customerId,
          actorName: `${job.customerName || 'Customer'} (Portal)`
        })
      } catch {}

      return NextResponse.json({
        success: true,
        message: 'Pickup rescheduled successfully',
        order: formatPortalOrder(updatedJob)
      })
    }

    // ACTION 2: CANCEL PICKUP
    if (action === 'cancel') {
      if (formatted.tracking.currentStep > 1) {
        return NextResponse.json(
          { error: 'Orders already picked up cannot be cancelled online. Please contact our concierge.' },
          { status: 400 }
        )
      }

      const { reason = 'Cancelled by customer via mobile app' } = body
      const updatedRemark = [
        job.remark,
        `[Cancelled by Customer: ${String(reason).trim()}]`
      ]
        .filter(Boolean)
        .join(' | ')

      const updatedJob = await prisma.job.update({
        where: { id: job.id },
        data: {
          status: 'cancelled',
          subStatus: 'cancelled',
          remark: updatedRemark
        }
      })

      try {
        invalidateDbCache('jobs')
        const { publishOrderEvent } = await import('@/lib/realtime-bus')
        await publishOrderEvent({
          type: 'job.updated',
          job: updatedJob,
          action: 'cancel',
          actorId: session.customerId,
          actorName: `${job.customerName || 'Customer'} (Portal)`
        })
      } catch {}

      return NextResponse.json({
        success: true,
        message: 'Pickup order cancelled',
        order: formatPortalOrder(updatedJob)
      })
    }

    // ACTION 3: SUBMIT PAYMENT TRANSFER SLIP
    if (action === 'submit_payment_slip') {
      const { slipImageUrl } = body
      if (!slipImageUrl || typeof slipImageUrl !== 'string') {
        return NextResponse.json({ error: 'Payment slip image URL is required' }, { status: 400 })
      }

      const existingUrls = parseImageArray(job.billImageUrl)
      if (!existingUrls.includes(slipImageUrl)) {
        existingUrls.push(slipImageUrl)
      }

      const updatedRemark = [
        job.remark,
        `[Customer Uploaded Payment Slip via App]`
      ]
        .filter(Boolean)
        .join(' | ')

      const updatedJob = await prisma.job.update({
        where: { id: job.id },
        data: {
          billImageUrl: JSON.stringify(existingUrls),
          paymentChannel: job.paymentChannel || 'QR PromptPay / Transfer (Slip Uploaded)',
          remark: updatedRemark
        }
      })

      try {
        invalidateDbCache('jobs')
        const { publishOrderEvent } = await import('@/lib/realtime-bus')
        await publishOrderEvent({
          type: 'job.updated',
          job: updatedJob,
          action: 'payment_slip_uploaded',
          actorId: session.customerId,
          actorName: `${job.customerName || 'Customer'} (Portal)`
        })
      } catch {}

      return NextResponse.json({
        success: true,
        message: 'Payment slip submitted! Our cashier will verify and issue your official receipt.',
        order: formatPortalOrder(updatedJob)
      })
    }

    // ACTION 4: PAY USING WALLET CREDIT
    if (action === 'pay_with_wallet') {
      if (job.isPaid || job.isShopPaid) {
        return NextResponse.json({ error: 'This order is already paid' }, { status: 400 })
      }
      const amountToPay = Number(job.totalAmount || 0)
      if (amountToPay <= 0) {
        return NextResponse.json({ error: 'Bill total has not been finalized yet' }, { status: 400 })
      }

      const result = await prisma.$transaction(async tx => {
        const cust = await tx.customer.findUnique({
          where: { id: session.customerId }
        })
        if (!cust) {
          throw new Error('Customer not found')
        }
        const currentBal = Number(cust.creditBalance || 0)
        if (currentBal < amountToPay) {
          throw new Error(`Insufficient wallet credit (Available: ฿${currentBal.toLocaleString()}, Required: ฿${amountToPay.toLocaleString()})`)
        }

        const nextBal = Math.round((currentBal - amountToPay) * 100) / 100
        await tx.customer.update({
          where: { id: cust.id },
          data: { creditBalance: nextBal }
        })

        const now = new Date()
        await tx.walletTransaction.create({
          data: {
            customerId: cust.id,
            customerName: cust.name,
            type: 'DEDUCT',
            amount: amountToPay,
            direction: 'DEBIT',
            balanceBefore: currentBal,
            balanceAfter: nextBal,
            referenceId: job.id,
            referenceType: 'job',
            reason: `Paid order ${job.billNo || job.id} via Customer Mobile App`,
            paymentChannel: 'Wallet Credit',
            createdById: cust.id,
            createdByName: `${cust.name} (Mobile App)`,
            branchId: job.branchId,
            approvalStatus: 'APPROVED',
            approvedById: cust.id,
            approvedByName: 'Auto Wallet Deduction',
            approvedAt: now
          }
        })

        const paidJob = await tx.job.update({
          where: { id: job.id },
          data: {
            isPaid: true,
            isShopPaid: true,
            shopPaidAt: now,
            csoPaidAt: now,
            paymentMethod: 'credit',
            paymentChannel: 'Wallet Credit',
            walletBalanceAfter: nextBal
          }
        })

        return { paidJob, nextBal }
      })

      try {
        invalidateDbCache('jobs')
        invalidateDbCache('customers')
        const { publishOrderEvent } = await import('@/lib/realtime-bus')
        await publishOrderEvent({
          type: 'job.updated',
          job: result.paidJob,
          action: 'wallet_payment',
          actorId: session.customerId,
          actorName: `${job.customerName || 'Customer'} (Portal)`
        })
      } catch {}

      return NextResponse.json({
        success: true,
        message: 'Paid successfully with Wallet Credit!',
        newWalletBalance: result.nextBal,
        order: formatPortalOrder(result.paidJob)
      })
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 })
  } catch (err: any) {
    console.error('Portal order detail PATCH error:', err)
    return NextResponse.json({ error: err.message || 'Could not update order' }, { status: 400 })
  }
}
