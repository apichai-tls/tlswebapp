import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { invalidateDbCache } from '@/lib/db-cache';
import { publishOrderEvent } from '@/lib/realtime-bus';
import { evaluateAndIssuePromotionCouponsAction, lockJobRowForUpdate } from '@/actions/db';
import { generateProformaBaseNumber } from '@/lib/utils';
import {
  getKBankConfig,
  createKBankQrPaymentSession,
  inquireKBankQrStatus,
  inquireKBankCardCharge,
} from '@/lib/kbank';

export const dynamic = 'force-dynamic';

async function markPaidFromPublicPoll(params: {
  job: any;
  paidAmount: number;
  method: 'card' | 'transfer';
  chargeId: string;
}) {
  const { job: initialJob, paidAmount, method, chargeId } = params;
  const now = new Date();

  const { updated, transitioned } = await prisma.$transaction(async (tx) => {
    await lockJobRowForUpdate(tx, initialJob.id);
    const job = (await tx.job.findUnique({ where: { id: initialJob.id } })) || initialJob;

    let adminNotesObj: any = {};
    let existingPayments: any[] = [];
    try {
      if (job.adminNotesJson) {
        adminNotesObj = JSON.parse(job.adminNotesJson);
        if (Array.isArray(adminNotesObj.payments)) {
          existingPayments = adminNotesObj.payments;
        }
      }
    } catch {}

    const alreadyRecorded = existingPayments.some(
      (p: any) => p && p.chargeId && p.chargeId === chargeId
    );

    const updatedPayments = alreadyRecorded
      ? existingPayments
      : [
          ...existingPayments,
          {
            amount: paidAmount,
            method,
            channel: 'KBank Gateway',
            timestamp: now.toISOString(),
            chargeId,
          },
        ];

    adminNotesObj.payments = updatedPayments;
    const totalPaidAfter = updatedPayments.reduce(
      (sum: number, p: any) => sum + (Number(p?.amount) || 0),
      0
    );
    const currentJobTotal = Number(job.totalAmount) || 0;
    const effectiveTotalAmount = Math.max(currentJobTotal, totalPaidAfter);
    const isFullyPaidNow =
      effectiveTotalAmount > 0 && totalPaidAfter >= effectiveTotalAmount - 0.01;

    let hasLaundryItems = false;
    try {
      if (job.itemsJson) {
        const parsedItems = JSON.parse(job.itemsJson);
        if (Array.isArray(parsedItems)) {
          hasLaundryItems = parsedItems.some(
            (item: any) =>
              item.category !== 'PACKAGE' &&
              !String(item.name || '').toLowerCase().includes('package')
          );
        }
      }
    } catch {}

    const autoProformaFields =
      hasLaundryItems && !job.proformaNumber
        ? {
            proformaNumber: generateProformaBaseNumber(job.id),
            proformaRevision: job.proformaRevision ?? (job.id.startsWith('RF-') ? 1 : 0),
          }
        : {};

    const didTransition = Boolean(isFullyPaidNow && !job.isShopPaid);
    const savedJob = await tx.job.update({
      where: { id: job.id },
      data: {
        isPaid: isFullyPaidNow ? true : job.isPaid,
        isShopPaid: isFullyPaidNow ? true : job.isShopPaid,
        paymentMethod: method,
        paymentChannel: 'KBank Gateway',
        totalAmount: effectiveTotalAmount,
        ...(isFullyPaidNow && !job.shopPaidAt ? { csoPaidAt: now, shopPaidAt: now } : {}),
        subStatus: isFullyPaidNow && job.subStatus === 'billing' ? 'wash' : job.subStatus,
        adminNotesJson: JSON.stringify(adminNotesObj),
        ...autoProformaFields,
      },
    });

    return { updated: savedJob, transitioned: didTransition };
  });

  try {
    invalidateDbCache('jobs');
    await publishOrderEvent({
      type: 'job.updated',
      job: updated,
      action: 'kbank_online_payment_paid',
      changedFields: ['isPaid', 'isShopPaid', 'paymentMethod', 'paymentChannel', 'adminNotesJson'],
      actorName: 'KBank Payment Gateway',
    });
  } catch {}

  if (transitioned && updated.customerId) {
    try {
      await evaluateAndIssuePromotionCouponsAction({
        jobId: updated.id,
        customerId: updated.customerId,
        actor: { name: 'System (KBank Payment)' },
      });
    } catch {}
  }

  return updated;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    const { jobId } = await context.params;
    const url = new URL(req.url);
    const forceNewQr = url.searchParams.get('refreshQr') === '1';
    const isInitialLoad = url.searchParams.get('initial') === '1';

    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (!job) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }

    let adminNotesObj: any = {};
    let existingPayments: any[] = [];
    try {
      if (job.adminNotesJson) {
        adminNotesObj = JSON.parse(job.adminNotesJson);
        if (Array.isArray(adminNotesObj.payments)) {
          existingPayments = adminNotesObj.payments;
        }
      }
    } catch {}

    const alreadyPaid = existingPayments.reduce(
      (sum: number, p: any) => sum + (Number(p?.amount) || 0),
      0
    );
    const jobTotal = Number(job.totalAmount) || 0;
    const amountToPay = Math.max(0, Math.round((jobTotal - alreadyPaid) * 100) / 100);

    if (job.isPaid && job.isShopPaid) {
      return NextResponse.json({
        success: true,
        isPaid: true,
        jobId: job.id,
        billNo: job.billNo || job.id,
        customerName: job.customerName || 'Customer',
        amount: jobTotal,
        paymentChannel: job.paymentChannel || 'KBank Gateway',
      });
    }

    const kbankCfg = getKBankConfig();
    let session = adminNotesObj.lastKbankPaymentSession;

    const ageSec = session?.createdAt
      ? (Date.now() - new Date(session.createdAt).getTime()) / 1000
      : 9999;

    const hasReusableQr = Boolean(
      !forceNewQr &&
      session?.orderId &&
      session?.qrCodeDataUri &&
      ageSec < 540 &&
      Math.abs((Number(session?.amount) || 0) - amountToPay) <= 0.01
    );

    // 1. Check if an existing QR or Card charge has completed (skip blocking inquiry on initial load when QR is already fresh)
    if (!isInitialLoad || !hasReusableQr) {
      const [qrStatus, cardStatus] = await Promise.all([
        session?.orderId && !forceNewQr ? inquireKBankQrStatus(session.orderId) : Promise.resolve(null),
        session?.pendingCardChargeId ? inquireKBankCardCharge(session.pendingCardChargeId) : Promise.resolve(null),
      ]);

      if (qrStatus?.success && qrStatus.isPaid) {
        await markPaidFromPublicPoll({
          job,
          paidAmount: qrStatus.amount || amountToPay || jobTotal,
          method: 'transfer',
          chargeId: qrStatus.chargeId || session.orderId,
        });
        return NextResponse.json({
          success: true,
          isPaid: true,
          jobId: job.id,
          billNo: job.billNo || job.id,
          customerName: job.customerName || 'Customer',
          amount: qrStatus.amount || amountToPay || jobTotal,
          paymentChannel: 'KBank Gateway (Thai QR)',
        });
      }

      if (cardStatus?.success && cardStatus.isPaid) {
        await markPaidFromPublicPoll({
          job,
          paidAmount: cardStatus.amount || amountToPay || jobTotal,
          method: 'card',
          chargeId: cardStatus.chargeId || session.pendingCardChargeId,
        });
        return NextResponse.json({
          success: true,
          isPaid: true,
          jobId: job.id,
          billNo: job.billNo || job.id,
          customerName: job.customerName || 'Customer',
          amount: cardStatus.amount || amountToPay || jobTotal,
          paymentChannel: 'KBank Gateway (Card)',
        });
      }
    }

    // 2. Ensure a fresh KBank QR session exists if missing, expired, or refresh requested
    if (!hasReusableQr) {
      if (amountToPay > 0) {
        const created = await createKBankQrPaymentSession({
          referenceId: job.id,
          amount: amountToPay,
          description: `TLS Order #${job.billNo || job.id}`,
        });
        if (created.success && created.orderId && created.qrCodeDataUri) {
          session = {
            ...(session || {}),
            orderId: created.orderId,
            qrId: created.qrId,
            qrCodeDataUri: created.qrCodeDataUri,
            accountName: created.accountName,
            amount: amountToPay,
            createdAt: new Date().toISOString(),
          };
          adminNotesObj.lastKbankPaymentSession = session;
          await prisma.job.update({
            where: { id: job.id },
            data: { adminNotesJson: JSON.stringify(adminNotesObj) },
          });
        }
      }
    }

    return NextResponse.json({
      success: true,
      isPaid: false,
      jobId: job.id,
      billNo: job.billNo || job.id,
      proformaNumber: job.proformaNumber || null,
      customerName: job.customerName || 'Customer',
      amount: amountToPay,
      qrCodeUrl: session?.qrCodeDataUri || null,
      orderId: session?.orderId || null,
      accountName: session?.accountName || 'บจก. แดท ลอนดรี้ ช็อป',
      publicKey: kbankCfg.publicKey,
      uiScriptUrl: kbankCfg.uiScriptUrl,
      cardMid: kbankCfg.cardMid,
      thaiQrMid: kbankCfg.thaiQrMid,
      merchantName: kbankCfg.merchantName,
    });
  } catch (err: any) {
    console.error('[Public KBank Checkout API] Error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load checkout' },
      { status: 500 }
    );
  }
}
