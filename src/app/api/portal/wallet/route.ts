import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { resolvePortalCustomer, checkPortalPublicAccess } from '@/lib/portal-auth'
import { invalidateDbCache } from '@/lib/db-cache'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const access = await checkPortalPublicAccess(req)
    if (!access.allowed) {
      return NextResponse.json({ error: 'Customer Portal is currently closed / Coming Soon', portalClosed: true }, { status: 503 })
    }
    const session = resolvePortalCustomer(req)
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const [customer, walletTxs, vouchers, packageServices, shops] = await Promise.all([
      prisma.customer.findUnique({
        where: { id: session.customerId }
      }),
      prisma.walletTransaction.findMany({
        where: {
          customerId: session.customerId,
          approvalStatus: { in: ['APPROVED', 'PENDING'] }
        },
        orderBy: { createdAt: 'desc' },
        take: 100
      }),
      prisma.customerVoucher.findMany({
        where: { customerId: session.customerId },
        orderBy: { issuedAt: 'desc' }
      }),
      prisma.serviceItem.findMany({
        where: {
          category: 'PACKAGE',
          price: { gt: 0 }
        },
        orderBy: { price: 'asc' }
      }),
      prisma.shopLocation.findMany({
        orderBy: { id: 'asc' }
      })
    ])

    if (!customer) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
    }

    const primaryShop =
      (customer.branchId && shops.find(s => s.id === customer.branchId)) ||
      shops[0] ||
      null

    const packages = packageServices.map(pkg => ({
      id: pkg.id,
      name: pkg.name,
      nameEn: pkg.nameEn || pkg.name,
      paidAmount: Number(pkg.price),
      totalCredit: Number(pkg.memberPrice || pkg.price),
      bonusAmount: Math.max(0, Number(pkg.memberPrice || pkg.price) - Number(pkg.price))
    }))

    return NextResponse.json({
      success: true,
      wallet: {
        creditBalance: customer.creditBalance || 0,
        tier: customer.tier || 'Regular',
        isMember: customer.isMember,
        memberId: customer.memberId,
        memberStartDate: customer.memberStartDate,
        memberExpiryDate: customer.memberExpiryDate,
        isVIP: customer.isVIP,
        proformaQrUrl: primaryShop?.proformaQrUrl || null
      },
      packages,
      transactions: walletTxs.map(tx => ({
        id: tx.id,
        type: tx.type,
        direction: tx.direction,
        amount: tx.amount,
        bonusAmount: tx.bonusAmount || 0,
        packageName: tx.packageName || null,
        balanceBefore: tx.balanceBefore,
        balanceAfter: tx.balanceAfter,
        referenceId: tx.referenceId,
        referenceType: tx.referenceType,
        reason: tx.reason,
        slipImageUrl: tx.slipImageUrl || null,
        paymentChannel: tx.paymentChannel,
        approvalStatus: tx.approvalStatus,
        createdAt: tx.createdAt
      })),
      vouchers: vouchers.map(v => ({
        id: v.id,
        code: v.code,
        name: v.name,
        description: v.description,
        discountType: v.discountType,
        discountValue: v.discountValue,
        minOrderAmount: v.minOrderAmount,
        maxDiscount: v.maxDiscount,
        status: v.status,
        issuedAt: v.issuedAt,
        expiryDate: v.expiryDate,
        usedAt: v.usedAt
      }))
    })
  } catch (err: any) {
    console.error('Portal wallet GET error:', err)
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  try {
    const access = await checkPortalPublicAccess(req)
    if (!access.allowed) {
      return NextResponse.json({ error: 'Customer Portal is currently closed / Coming Soon', portalClosed: true }, { status: 503 })
    }
    const session = resolvePortalCustomer(req)
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const customer = await prisma.customer.findUnique({
      where: { id: session.customerId }
    })

    if (!customer) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
    }

    const body = await req.json()
    const {
      packageId,
      packageName,
      paidAmount,
      bonusAmount = 0,
      slipImageUrl,
      note = ''
    } = body

    const numericPaid = Number(paidAmount || 0)
    const numericBonus = Math.max(0, Number(bonusAmount || 0))
    const totalCredit = numericPaid + numericBonus

    if (numericPaid <= 0) {
      return NextResponse.json({ error: 'Please select a valid top-up package or amount' }, { status: 400 })
    }

    if (!slipImageUrl || typeof slipImageUrl !== 'string') {
      return NextResponse.json({ error: 'Please attach your payment transfer slip' }, { status: 400 })
    }

    const balanceBefore = Number(customer.creditBalance || 0)
    const balanceAfter = balanceBefore + totalCredit
    const refId = `APP-TU-${Date.now().toString(36).toUpperCase()}`

    const createdTx = await prisma.walletTransaction.create({
      data: {
        customerId: customer.id,
        customerName: customer.name,
        type: 'TOPUP',
        amount: totalCredit,
        direction: 'CREDIT',
        balanceBefore,
        balanceAfter,
        referenceId: refId,
        referenceType: 'topup_receipt',
        reason: note
          ? `Mobile App Top-Up Request (Paid ฿${numericPaid.toLocaleString()}${numericBonus > 0 ? ` + Bonus ฿${numericBonus.toLocaleString()}` : ''}) • ${String(note).trim()}`
          : `Mobile App Top-Up Request (Paid ฿${numericPaid.toLocaleString()}${numericBonus > 0 ? ` + Bonus ฿${numericBonus.toLocaleString()}` : ''})`,
        slipImageUrl,
        packageName: packageName || (packageId ? `Package ${packageId}` : `Top-Up ฿${numericPaid.toLocaleString()}`),
        bonusAmount: numericBonus,
        paymentChannel: 'QR PromptPay / Bank Transfer',
        createdById: customer.id,
        createdByName: `${customer.name} (Customer App)`,
        branchId: customer.branchId || null,
        approvalStatus: 'PENDING'
      }
    })

    try {
      invalidateDbCache('customers')
    } catch {}

    return NextResponse.json({
      success: true,
      message: 'Top-up request submitted! Our accounting team will verify your transfer slip and credit your wallet.',
      transaction: {
        id: createdTx.id,
        type: createdTx.type,
        direction: createdTx.direction,
        amount: createdTx.amount,
        bonusAmount: createdTx.bonusAmount || 0,
        packageName: createdTx.packageName,
        balanceBefore: createdTx.balanceBefore,
        balanceAfter: createdTx.balanceAfter,
        referenceId: createdTx.referenceId,
        reason: createdTx.reason,
        slipImageUrl: createdTx.slipImageUrl,
        paymentChannel: createdTx.paymentChannel,
        approvalStatus: createdTx.approvalStatus,
        createdAt: createdTx.createdAt
      }
    })
  } catch (err: any) {
    console.error('Portal wallet POST top-up request error:', err)
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 })
  }
}
