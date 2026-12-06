import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { invalidateDbCache } from '@/lib/db-cache';
import { publishOrderEvent } from '@/lib/realtime-bus';
import { evaluateAndIssuePromotionCouponsAction, lockJobRowForUpdate } from '@/actions/db';
import { generateProformaBaseNumber } from '@/lib/utils';
import {
  verifyKBankWebhookChecksum,
  createKBankCardCharge,
  inquireKBankQrStatus,
  inquireKBankCardCharge,
} from '@/lib/kbank';

export const dynamic = 'force-dynamic';

async function fulfillKBankJobPaymentInDb(params: {
  job: any;
  paidAmount: number;
  paymentMethodCode: 'card' | 'transfer';
  channelName: string;
  chargeId: string;
}) {
  const { job: initialJob, paidAmount, paymentMethodCode, channelName, chargeId } = params;
  const now = new Date();

  const { updated, transitionedToShopPaid } = await prisma.$transaction(async (tx) => {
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

    const effectiveChargeId = chargeId || `KBANK-${Date.now()}`;
    const alreadyRecorded = existingPayments.some(
      (p: any) =>
        p &&
        p.chargeId &&
        (p.chargeId === effectiveChargeId ||
          p.chargeId === adminNotesObj.lastKbankPaymentSession?.orderId)
    );

    const updatedPayments = alreadyRecorded
      ? existingPayments
      : [
          ...existingPayments,
          {
            amount: paidAmount,
            method: paymentMethodCode,
            channel: channelName,
            timestamp: now.toISOString(),
            chargeId: effectiveChargeId,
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
        paymentMethod: paymentMethodCode,
        paymentChannel: channelName,
        totalAmount: effectiveTotalAmount,
        ...(isFullyPaidNow && !job.shopPaidAt ? { csoPaidAt: now, shopPaidAt: now } : {}),
        subStatus: isFullyPaidNow && job.subStatus === 'billing' ? 'wash' : job.subStatus,
        adminNotesJson: JSON.stringify(adminNotesObj),
        ...autoProformaFields,
      },
    });

    if (!alreadyRecorded || didTransition) {
      try {
        await tx.activityLog.create({
          data: {
            entityId: job.id,
            entityType: 'job',
            action: 'update',
            details: JSON.stringify({
              isPaid: savedJob.isPaid,
              isShopPaid: savedJob.isShopPaid,
              paymentMethod: savedJob.paymentMethod,
              paymentChannel: savedJob.paymentChannel,
              totalAmount: savedJob.totalAmount,
              chargeId: effectiveChargeId,
              ...(savedJob.subStatus !== job.subStatus ? { subStatus: savedJob.subStatus } : {}),
            }),
            userId: 'system',
            userName: 'KBank Payment Gateway',
            createdAt: savedJob.updatedAt,
          },
        });
      } catch {}
    }

    return { updated: savedJob, transitionedToShopPaid: didTransition };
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

  if (transitionedToShopPaid && updated.customerId) {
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

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const chargeId = (
      url.searchParams.get('objectId') ||
      url.searchParams.get('chargeId') ||
      url.searchParams.get('id') ||
      ''
    ).trim();
    const queryJobId = (url.searchParams.get('jobId') || '').trim();

    if (!chargeId) {
      if (queryJobId) {
        return NextResponse.redirect(new URL(`/pay/kbank/${encodeURIComponent(queryJobId)}`, req.url), 303);
      }
      return NextResponse.json({ ok: true, service: 'kbank-webhook' });
    }

    const cardStatus = await inquireKBankCardCharge(chargeId);
    let job = queryJobId ? await prisma.job.findUnique({ where: { id: queryJobId } }) : null;
    if (!job) {
      job = await prisma.job.findFirst({
        where: { adminNotesJson: { contains: chargeId } },
      });
    }

    if (job && cardStatus.success && cardStatus.isPaid) {
      await fulfillKBankJobPaymentInDb({
        job,
        paidAmount: cardStatus.amount || Number(job.totalAmount) || 0,
        paymentMethodCode: 'card',
        channelName: 'KBank Gateway',
        chargeId: cardStatus.chargeId || chargeId,
      });
      return NextResponse.redirect(
        new URL(`/pay/kbank/${encodeURIComponent(job.id)}?status=paid`, req.url),
        303
      );
    }

    if (job) {
      const errMsg = encodeURIComponent(cardStatus.failureMessage || cardStatus.error || 'Card authorization was not completed');
      return NextResponse.redirect(
        new URL(`/pay/kbank/${encodeURIComponent(job.id)}?error=${errMsg}`, req.url),
        303
      );
    }

    return NextResponse.json({
      received: true,
      isPaid: Boolean(cardStatus.isPaid),
      chargeId,
      transactionState: cardStatus.transactionState,
    });
  } catch (err: any) {
    console.error('[KBank 3DS Return GET] Error:', err);
    return NextResponse.json({ error: err?.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const contentType = (req.headers.get('content-type') || '').toLowerCase();
    const url = new URL(req.url);
    const queryJobId = url.searchParams.get('jobId')?.trim() || '';

    // ─────────────────────────────────────────────────────────────────────────
    // CASE 1: Form POST from Customer Hosted Checkout Page (`kpayment.min.js`)
    // Submits `token` (for 3D Secure Card) or `chargeId` (for QR completion)
    // ─────────────────────────────────────────────────────────────────────────
    if (
      contentType.includes('application/x-www-form-urlencoded') ||
      contentType.includes('multipart/form-data')
    ) {
      const formData = await req.formData();
      const token = String(formData.get('token') || '').trim();
      const qrChargeId = String(formData.get('chargeId') || '').trim();
      const returnObjectId = String(formData.get('objectId') || '').trim();
      const jobId = String(formData.get('jobId') || queryJobId || '').trim();

      // 1-RETURN: KBank 3DS Browser Return POST (`objectId=chrg_...`)
      if (returnObjectId && !token && !qrChargeId) {
        const cardStatus = await inquireKBankCardCharge(returnObjectId);
        let targetJob = jobId ? await prisma.job.findUnique({ where: { id: jobId } }) : null;
        if (!targetJob) {
          targetJob = await prisma.job.findFirst({
            where: { adminNotesJson: { contains: returnObjectId } },
          });
        }
        if (targetJob && cardStatus.success && cardStatus.isPaid) {
          await fulfillKBankJobPaymentInDb({
            job: targetJob,
            paidAmount: cardStatus.amount || Number(targetJob.totalAmount) || 0,
            paymentMethodCode: 'card',
            channelName: 'KBank Gateway',
            chargeId: cardStatus.chargeId || returnObjectId,
          });
          return NextResponse.redirect(
            new URL(`/pay/kbank/${encodeURIComponent(targetJob.id)}?status=paid`, req.url),
            303
          );
        }
        if (targetJob) {
          const errMsg = encodeURIComponent(cardStatus.failureMessage || cardStatus.error || 'Card authorization failed');
          return NextResponse.redirect(
            new URL(`/pay/kbank/${encodeURIComponent(targetJob.id)}?error=${errMsg}`, req.url),
            303
          );
        }
        return NextResponse.json({ received: true, objectId: returnObjectId, isPaid: Boolean(cardStatus.isPaid) });
      }

      if (!jobId) {
        return NextResponse.json({ error: 'Missing jobId' }, { status: 400 });
      }

      const job = await prisma.job.findUnique({ where: { id: jobId } });
      if (!job) {
        return NextResponse.redirect(new URL(`/pay/kbank/${encodeURIComponent(jobId)}?error=Order+not+found`, req.url));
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
      const amountToPay = Math.max(
        0,
        Math.round(((Number(job.totalAmount) || 0) - alreadyPaid) * 100) / 100
      );

      // 1A: QR Completed Callback from KPayment Embedded UI
      if (qrChargeId) {
        const orderIdToVerify = adminNotesObj?.lastKbankPaymentSession?.orderId || qrChargeId;
        const qrVerify = await inquireKBankQrStatus(orderIdToVerify);
        if (qrVerify.success && qrVerify.isPaid) {
          await fulfillKBankJobPaymentInDb({
            job,
            paidAmount: qrVerify.amount || amountToPay || Number(job.totalAmount) || 0,
            paymentMethodCode: 'transfer',
            channelName: 'KBank Gateway',
            chargeId: qrVerify.chargeId || qrChargeId,
          });
          return NextResponse.redirect(
            new URL(`/pay/kbank/${encodeURIComponent(jobId)}?status=paid`, req.url),
            303
          );
        }
        return NextResponse.redirect(
          new URL(`/pay/kbank/${encodeURIComponent(jobId)}?status=checking`, req.url),
          303
        );
      }

      // 1B: 3D Secure Card Token submitted from KPayment Embedded UI
      if (token) {
        if (amountToPay <= 0) {
          return NextResponse.redirect(
            new URL(`/pay/kbank/${encodeURIComponent(jobId)}?status=paid`, req.url),
            303
          );
        }

        const chargeRes = await createKBankCardCharge({
          token,
          amount: amountToPay,
          referenceId: job.id,
          description: `TLS Order #${job.billNo || job.id} (${job.customerName || 'Customer'})`,
        });

        if (!chargeRes.success) {
          const errMsg = encodeURIComponent(chargeRes.error || 'Card charge declined');
          return NextResponse.redirect(
            new URL(`/pay/kbank/${encodeURIComponent(jobId)}?error=${errMsg}`, req.url),
            303
          );
        }

        // Save pendingCardChargeId so polling & return from 3DS OTP page can verify it
        if (chargeRes.chargeId) {
          adminNotesObj.lastKbankPaymentSession = {
            ...(adminNotesObj.lastKbankPaymentSession || {}),
            pendingCardChargeId: chargeRes.chargeId,
            amount: amountToPay,
            updatedAt: new Date().toISOString(),
          };
          await prisma.job.update({
            where: { id: job.id },
            data: { adminNotesJson: JSON.stringify(adminNotesObj) },
          });
        }

        // If 3D Secure OTP redirect URL is returned, redirect customer's browser to issuing bank OTP page
        if (chargeRes.redirectUrl) {
          return NextResponse.redirect(chargeRes.redirectUrl, 303);
        }

        if (chargeRes.isPaid && chargeRes.chargeId) {
          await fulfillKBankJobPaymentInDb({
            job,
            paidAmount: chargeRes.amount || amountToPay,
            paymentMethodCode: 'card',
            channelName: 'KBank Gateway',
            chargeId: chargeRes.chargeId,
          });
          return NextResponse.redirect(
            new URL(`/pay/kbank/${encodeURIComponent(jobId)}?status=paid`, req.url),
            303
          );
        }

        return NextResponse.redirect(
          new URL(`/pay/kbank/${encodeURIComponent(jobId)}?error=Card+authorization+failed`, req.url),
          303
        );
      }

      return NextResponse.redirect(
        new URL(`/pay/kbank/${encodeURIComponent(jobId)}`, req.url),
        303
      );
    }

    // ─────────────────────────────────────────────────────────────────────────
    // CASE 2: Server-to-Server JSON Webhook Notify from K-Payment Gateway
    // ─────────────────────────────────────────────────────────────────────────
    const rawBody = await req.text();
    let payload: any = {};
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    if (!verifyKBankWebhookChecksum(payload)) {
      console.warn('[KBank Webhook] Invalid SHA-256 checksum received:', payload?.id);
      return NextResponse.json({ error: 'Invalid KBank checksum' }, { status: 401 });
    }

    const txState = String(payload.transaction_state || '').trim();
    const isAuthorized =
      (txState === 'Authorized' || txState === 'Captured' || txState === 'Settled') &&
      payload.status === 'success';

    if (!isAuthorized) {
      return NextResponse.json({
        received: true,
        status: 'acknowledged_non_authorized',
        transaction_state: txState,
      });
    }

    const refOrder = String(payload.reference_order || '').trim();
    const orderId = String(payload.order_id || '').trim();
    const chargeId = String(payload.id || '').trim();
    const paidAmount = Number(payload.amount) || 0;
    const sourceObj = String(payload.source?.object || '').toLowerCase();
    const isCard = sourceObj === 'card';

    let job = null;
    if (refOrder) {
      job = await prisma.job.findUnique({ where: { id: refOrder } });
      if (!job) {
        job = await prisma.job.findFirst({ where: { billNo: refOrder } });
      }
    }
    if (!job && orderId) {
      job = await prisma.job.findFirst({
        where: { adminNotesJson: { contains: orderId } },
      });
    }
    if (!job && chargeId) {
      job = await prisma.job.findFirst({
        where: { adminNotesJson: { contains: chargeId } },
      });
    }

    if (!job) {
      console.warn('[KBank Webhook] Job not found for reference_order:', refOrder, 'order_id:', orderId);
      return NextResponse.json({ received: true, warning: 'Job not found' });
    }

    await fulfillKBankJobPaymentInDb({
      job,
      paidAmount: paidAmount || Number(job.totalAmount) || 0,
      paymentMethodCode: isCard ? 'card' : 'transfer',
      channelName: 'KBank Gateway',
      chargeId: chargeId || orderId || `KBANK-${Date.now()}`,
    });

    return NextResponse.json({
      received: true,
      success: true,
      jobId: job.id,
      chargeId,
    });
  } catch (err: any) {
    console.error('[KBank Webhook] Error:', err);
    return NextResponse.json({ error: err?.message || 'Internal Server Error' }, { status: 500 });
  }
}
