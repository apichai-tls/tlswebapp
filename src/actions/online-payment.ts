'use server';

import os from 'os';
import { prisma } from '@/lib/prisma';
import { invalidateDbCache } from '@/lib/db-cache';
import { publishOrderEvent } from '@/lib/realtime-bus';
import { assertServerActionAuthorized, canUserAccessJob } from '@/lib/server-auth';
import { processTopUpAction, evaluateAndIssuePromotionCouponsAction, lockJobRowForUpdate } from '@/actions/db';
import { generateProformaBaseNumber } from '@/lib/utils';
import {
  createBeamPaymentLink,
  getBeamPaymentLink,
  getBeamChargesByReference,
  disableBeamPaymentLink, resolveBeamSettlementDate,
  toEnglishBeamUrl,
} from '@/lib/beam';
import {
  createKBankQrPaymentSession,
  inquireKBankQrStatus,
  inquireKBankCardCharge,
  getKBankConfig,
} from '@/lib/kbank';

export type OnlinePaymentProvider = 'beam' | 'kbank';

export interface CreateOnlinePaymentResult {
  success: boolean;
  provider?: OnlinePaymentProvider;
  paymentLinkId?: string;
  paymentUrl?: string;
  qrCodeUrl?: string;
  kbankOrderId?: string;
  kbankQrId?: string;
  accountName?: string;
  expireTimeSeconds?: number;
  amount?: number;
  isAlreadyPaid?: boolean;
  error?: string;
}

export interface CheckPaymentStatusResult {
  success: boolean;
  isPaid: boolean;
  paidAmount?: number;
  paymentChannel?: string;
  paidAt?: string;
  error?: string;
}

/**
 * Helper to record a Beam payment in DB and mark job as paid once full totalAmount is covered
 */
async function markJobAsPaidInDb(params: {
  job: any;
  paidAmount: number;
  paymentMethodCode?: string;
  channelName?: string;
  chargeId?: string;
}) {
  const { job: initialJob, paidAmount, paymentMethodCode = 'card', channelName = 'Beam Checkout', chargeId } = params;
  const { effectiveDate: now, actualDate, isRolledOver } = resolveBeamSettlementDate(new Date(), channelName);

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

    const effectiveChargeId = chargeId || 'BEAM-' + Date.now();
    const alreadyRecorded = existingPayments.some(
      (p: any) => p && p.chargeId && (p.chargeId === effectiveChargeId || p.chargeId === adminNotesObj.lastBeamPaymentLink?.id)
    );

    const updatedPayments = alreadyRecorded
      ? existingPayments
      : [
          ...existingPayments,
          {
            amount: paidAmount,
            method: paymentMethodCode === 'card' ? 'card' : 'transfer',
            channel: channelName,
            timestamp: now.toISOString(), ...(isRolledOver ? { actualPaidAt: actualDate.toISOString() } : {}),
            chargeId: effectiveChargeId,
          },
        ];

    adminNotesObj.payments = updatedPayments;

    const totalPaidAfter = updatedPayments.reduce((sum: number, p: any) => sum + (Number(p?.amount) || 0), 0);
    const currentJobTotal = Number(job.totalAmount) || 0;
    const effectiveTotalAmount = Math.max(currentJobTotal, totalPaidAfter);
    const isFullyPaidNow = effectiveTotalAmount > 0 && totalPaidAfter >= effectiveTotalAmount - 0.01;

    if (!isFullyPaidNow) {
      delete adminNotesObj.lastBeamPaymentLink;
    }

    let hasLaundryItems = false;
    try {
      if (job.itemsJson) {
        const parsedItems = JSON.parse(job.itemsJson);
        if (Array.isArray(parsedItems)) {
          hasLaundryItems = parsedItems.some(
            (item: any) => item.category !== "PACKAGE" && !String(item.name || "").toLowerCase().includes("package")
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
        paymentMethod: paymentMethodCode === 'card' ? 'card' : 'transfer',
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
              totalAmount: savedJob.totalAmount, ...(isRolledOver ? { actualPaidAt: actualDate.toISOString(), effectivePaidAt: now.toISOString(), cutoffRolledOver: true } : {}),
              ...(savedJob.subStatus !== job.subStatus ? { subStatus: savedJob.subStatus } : {}),
            }),
            userId: 'system',
            userName: 'Beam Online Payment',
            createdAt: savedJob.updatedAt,
          },
        });
      } catch (logErr: any) {
        console.warn('[markJobAsPaidInDb] Failed to write ActivityLog:', logErr?.message || logErr);
      }
    }

    return { updated: savedJob, transitionedToShopPaid: didTransition };
  });

  try {
    invalidateDbCache('jobs');
    await publishOrderEvent({
      type: 'job.updated',
      job: updated,
      action: 'online_payment_paid',
      changedFields: ['isPaid', 'isShopPaid', 'paymentMethod', 'paymentChannel', 'adminNotesJson'],
      actorName: 'Beam Online Payment',
    });
  } catch (err) {
    console.warn('[Online Payment] Failed to publish order event:', err);
  }

  if (transitionedToShopPaid && updated.customerId) {
    try {
      await evaluateAndIssuePromotionCouponsAction({
        jobId: updated.id,
        customerId: updated.customerId,
        actor: { name: 'System (Online Payment)' },
      });
    } catch (e) {
      console.warn('[recordOnlinePaymentSuccess] Promo evaluation failed:', e);
    }
  }

  return updated;
}

/**
 * Create or retrieve an online payment link and QR code for a given Job
 */
export async function createJobOnlinePaymentAction(
  jobId: string,
  customAmount?: number
): Promise<CreateOnlinePaymentResult> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });

    const job = await prisma.job.findUnique({
      where: { id: jobId },
    });

    if (!job) {
      return { success: false, error: 'Job not found' };
    }

    if (!canUserAccessJob(authUser, job)) {
      return { success: false, error: 'Forbidden: You do not have access to this job' };
    }

    if (job.status === 'cancel') {
      return { success: false, error: 'งานที่อยู่ในสถานะ Cancel ไม่สามารถสร้างลิงก์ชำระเงินได้' };
    }

    if (job.isPaid || job.isShopPaid) {
      return { success: false, isAlreadyPaid: true, error: 'ออเดอร์นี้ชำระเงินเรียบร้อยแล้ว' };
    }

    let jobItems: any[] = [];
    try {
      if (job.itemsJson) {
        const parsed = JSON.parse(job.itemsJson);
        if (Array.isArray(parsed)) jobItems = parsed;
      }
    } catch {}
    if (jobItems.length === 0) {
      return {
        success: false,
        error: 'กรุณาเพิ่มและบันทึกรายการผ้าก่อนสร้างลิงก์ชำระเงิน Beam (ป้องกันการคิดเฉพาะค่ารถ)',
      };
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

    const alreadyPaid = existingPayments.reduce((sum: number, p: any) => sum + (Number(p?.amount) || 0), 0);
    const jobTotal = Number(job.totalAmount) || 0;
    const remainingBalance = Math.max(0, Math.round((jobTotal - alreadyPaid) * 100) / 100);

    const amount = Number(
      alreadyPaid > 0 && remainingBalance > 0
        ? remainingBalance
        : customAmount !== undefined
          ? customAmount
          : remainingBalance || jobTotal
    );
    if (amount <= 0) {
      return { success: false, error: 'ยอดชำระต้องมากกว่า 0 บาท' };
    }

    const clearedIds: string[] = Array.isArray(adminNotesObj.clearedChargeIds) ? adminNotesObj.clearedChargeIds : [];
    const recordedIds = new Set<string>([
      ...clearedIds,
      ...existingPayments.map((p: any) => p?.chargeId).filter(Boolean),
    ]);

    const existingLink = adminNotesObj.lastBeamPaymentLink;
    if (
      existingLink?.id &&
      existingLink?.url &&
      !recordedIds.has(existingLink.id) &&
      Math.abs((existingLink.amount || 0) - amount) < 0.01
    ) {
      const linkCheck = await getBeamPaymentLink(existingLink.id);
      if (linkCheck.success && linkCheck.data) {
        if (linkCheck.data.status === 'PAID') {
          const updated = await markJobAsPaidInDb({
            job,
            paidAmount: amount,
            channelName: 'Beam Checkout (PAID)',
            chargeId: existingLink.id,
          });
          if (updated.isShopPaid) {
            return {
              success: false,
              isAlreadyPaid: true,
              error: 'ออเดอร์นี้ลูกค้าชำระเงินเรียบร้อยแล้ว',
            };
          }
        }

        if (linkCheck.data.status === 'ACTIVE') {
          const existingEnUrl = toEnglishBeamUrl(existingLink.url);
          const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=${encodeURIComponent(existingEnUrl)}`;
          return {
            success: true,
            paymentLinkId: existingLink.id,
            paymentUrl: existingEnUrl,
            qrCodeUrl,
            amount,
          };
        }
      }
    }

    const description = alreadyPaid > 0
      ? `TLS Order #${job.billNo || job.id} (${job.customerName || 'Customer'}) - Remaining Balance`
      : `TLS Order #${job.billNo || job.id} (${job.customerName || 'Customer'})`;
    const res = await createBeamPaymentLink({
      referenceId: job.id,
      amount,
      description,
      customerPhone: job.customerPhone || undefined,
    });

    if (!res.success || !res.data) {
      return { success: false, error: res.error || 'Failed to create payment link with Beam' };
    }

    const { id: paymentLinkId, url: paymentUrl } = res.data;
    const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=${encodeURIComponent(paymentUrl)}`;

    try {
      adminNotesObj.lastBeamPaymentLink = {
        id: paymentLinkId,
        url: paymentUrl,
        amount,
        createdAt: new Date().toISOString(),
      };

      const hasLaundryItems = jobItems.some(
        (item: any) => item.category !== "PACKAGE" && !String(item.name || "").toLowerCase().includes("package")
      );
      const autoProformaFields =
        hasLaundryItems && !job.proformaNumber
          ? {
              proformaNumber: generateProformaBaseNumber(job.id),
              proformaRevision: job.proformaRevision ?? (job.id.startsWith('RF-') ? 1 : 0),
            }
          : {};

      const updatedWithLink = await prisma.job.update({
        where: { id: job.id },
        data: {
          adminNotesJson: JSON.stringify(adminNotesObj),
          ...(alreadyPaid === 0 && amount > (job.totalAmount || 0) ? { totalAmount: amount } : {}),
          ...autoProformaFields,
        },
      });
      await publishOrderEvent({
        type: 'job.updated',
        job: updatedWithLink,
        action: 'payment_link_created',
        changedFields: ['adminNotesJson'],
        actorName: authUser.name || authUser.email || 'Beam Payment Link',
      });
    } catch (dbErr) {
      console.warn('[Beam Action] Failed to save payment link meta to job:', dbErr);
    }

    return {
      success: true,
      paymentLinkId,
      paymentUrl,
      qrCodeUrl,
      amount,
    };
  } catch (err: any) {
    console.error('[Beam Action] createJobOnlinePaymentAction error:', err);
    return { success: false, error: err.message || 'Server error' };
  }
}

/**
 * Check if the Job has been marked as paid (either by webhook, payment link check, or charge poll)
 */
export async function checkJobOnlinePaymentStatusAction(
  jobId: string,
  options?: { background?: boolean }
): Promise<CheckPaymentStatusResult> {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });

    const job = await prisma.job.findUnique({
      where: { id: jobId },
    });

    if (!job) {
      return { success: false, isPaid: false, error: 'Job not found' };
    }

    if (!canUserAccessJob(authUser, job)) {
      return { success: false, isPaid: false, error: 'Forbidden: You do not have access to this job' };
    }

    if (job.isPaid && job.isShopPaid) {
      return {
        success: true,
        isPaid: true,
        paidAmount: job.totalAmount || 0,
        paymentChannel: job.paymentChannel || 'Beam Checkout',
        paidAt: (job.shopPaidAt || job.csoPaidAt || new Date()).toISOString(),
      };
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

    const clearedIds: string[] = Array.isArray(adminNotesObj.clearedChargeIds) ? adminNotesObj.clearedChargeIds : [];
    const ignoredIds = new Set<string>([
      ...clearedIds,
      ...existingPayments.map((p: any) => p?.chargeId).filter(Boolean),
    ]);

    if (adminNotesObj.lastBeamPaymentLink?.id && !ignoredIds.has(adminNotesObj.lastBeamPaymentLink.id)) {
      const linkRes = await getBeamPaymentLink(adminNotesObj.lastBeamPaymentLink.id);
      if (linkRes.success && linkRes.data?.status === 'PAID') {
        const paidAmount = adminNotesObj.lastBeamPaymentLink.amount || job.totalAmount || 0;
        const updated = await markJobAsPaidInDb({
          job,
          paidAmount,
          channelName: 'Beam Checkout (Online)',
          chargeId: adminNotesObj.lastBeamPaymentLink.id,
        });

        return {
          success: true,
          isPaid: Boolean(updated.isShopPaid),
          paidAmount,
          paymentChannel: updated.paymentChannel || 'Beam Checkout',
          paidAt: new Date().toISOString(),
        };
      }
    }

    // Only scan full /api/v1/charges list when there is no specific Beam payment link or KBank session (and not in background poll)
    if (!options?.background && !adminNotesObj.lastBeamPaymentLink?.id && !adminNotesObj.lastKbankPaymentSession?.orderId) {
      const chargesRes = await getBeamChargesByReference(job.id);
      if (chargesRes.success && chargesRes.data && chargesRes.data.length > 0) {
        const successfulCharge = chargesRes.data.find((c: any) => {
          const isSuccess = c.status === 'SUCCEEDED' || c.status === 'SUCCESS' || c.status === 'CAPTURED';
          if (!isSuccess) return false;
          const cId = c.chargeId || c.id;
          const sId = c.sourceId;
          if (cId && ignoredIds.has(cId)) return false;
          if (sId && ignoredIds.has(sId)) return false;
          return true;
        });

        if (successfulCharge) {
          const paidAmount = successfulCharge.amount ? successfulCharge.amount / 100 : (job.totalAmount || 0);
          const methodType = successfulCharge.paymentMethod?.paymentMethodType || 'BEAM';
          const updated = await markJobAsPaidInDb({
            job,
            paidAmount,
            paymentMethodCode: methodType === 'CARD' ? 'card' : 'transfer',
            channelName: `Beam (${methodType})`,
            chargeId: successfulCharge.chargeId || successfulCharge.id,
          });

          return {
            success: true,
            isPaid: Boolean(updated.isShopPaid),
            paidAmount,
            paymentChannel: updated.paymentChannel || 'Beam Checkout',
            paidAt: new Date().toISOString(),
          };
        }
      }
    }

    // Also check Kasikorn Bank (K-Payment Gateway) QR / Card session if present
    const kbankSession = adminNotesObj.lastKbankPaymentSession;
    if (kbankSession?.orderId && !ignoredIds.has(kbankSession.orderId)) {
      const qrCheck = await inquireKBankQrStatus(kbankSession.orderId);
      if (qrCheck.success && qrCheck.isPaid) {
        const paidAmount = qrCheck.amount || kbankSession.amount || job.totalAmount || 0;
        const updated = await markJobAsPaidInDb({
          job,
          paidAmount,
          paymentMethodCode: 'transfer',
          channelName: 'KBank Gateway',
          chargeId: qrCheck.chargeId || kbankSession.orderId,
        });

        return {
          success: true,
          isPaid: Boolean(updated.isShopPaid),
          paidAmount,
          paymentChannel: updated.paymentChannel || 'KBank Gateway',
          paidAt: new Date().toISOString(),
        };
      }
    }

    if (kbankSession?.pendingCardChargeId && !ignoredIds.has(kbankSession.pendingCardChargeId)) {
      const cardCheck = await inquireKBankCardCharge(kbankSession.pendingCardChargeId);
      if (cardCheck.success && cardCheck.isPaid) {
        const paidAmount = cardCheck.amount || kbankSession.amount || job.totalAmount || 0;
        const updated = await markJobAsPaidInDb({
          job,
          paidAmount,
          paymentMethodCode: 'card',
          channelName: 'KBank Gateway',
          chargeId: cardCheck.chargeId || kbankSession.pendingCardChargeId,
        });

        return {
          success: true,
          isPaid: Boolean(updated.isShopPaid),
          paidAmount,
          paymentChannel: updated.paymentChannel || 'KBank Gateway',
          paidAt: new Date().toISOString(),
        };
      }
    }

    return {
      success: true,
      isPaid: false,
    };
  } catch (err: any) {
    console.error('[Beam Action] checkJobOnlinePaymentStatusAction error:', err);
    return { success: false, isPaid: false, error: err.message };
  }
}

/**
 * Create or retrieve a Kasikorn Bank (K-Payment Gateway) Thai QR & Hosted Card Checkout link for a Job
 */
export async function createJobKBankPaymentAction(
  jobId: string,
  customAmount?: number,
  originUrl?: string
): Promise<CreateOnlinePaymentResult> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });

    const job = await prisma.job.findUnique({
      where: { id: jobId },
    });

    if (!job) {
      return { success: false, provider: 'kbank', error: 'Job not found' };
    }

    if (!canUserAccessJob(authUser, job)) {
      return { success: false, provider: 'kbank', error: 'Forbidden: You do not have access to this job' };
    }

    if (job.status === 'cancel') {
      return { success: false, provider: 'kbank', error: 'งานที่อยู่ในสถานะ Cancel ไม่สามารถสร้างลิงก์ชำระเงินได้' };
    }

    if (job.isPaid || job.isShopPaid) {
      return { success: false, provider: 'kbank', isAlreadyPaid: true, error: 'ออเดอร์นี้ชำระเงินเรียบร้อยแล้ว' };
    }

    let jobItems: any[] = [];
    try {
      if (job.itemsJson) {
        const parsed = JSON.parse(job.itemsJson);
        if (Array.isArray(parsed)) jobItems = parsed;
      }
    } catch {}
    if (jobItems.length === 0) {
      return {
        success: false,
        provider: 'kbank',
        error: 'กรุณาเพิ่มและบันทึกรายการผ้าก่อนสร้างลิงก์ชำระเงิน KBank (ป้องกันการคิดเฉพาะค่ารถ)',
      };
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

    const alreadyPaid = existingPayments.reduce((sum: number, p: any) => sum + (Number(p?.amount) || 0), 0);
    const jobTotal = Number(job.totalAmount) || 0;
    const remainingBalance = Math.max(0, Math.round((jobTotal - alreadyPaid) * 100) / 100);

    const amount = Number(
      alreadyPaid > 0 && remainingBalance > 0
        ? remainingBalance
        : customAmount !== undefined
          ? customAmount
          : remainingBalance || jobTotal
    );
    if (amount <= 0) {
      return { success: false, provider: 'kbank', error: 'ยอดชำระต้องมากกว่า 0 บาท' };
    }

    let baseOrigin = (
      originUrl ||
      process.env.NEXT_PUBLIC_APP_URL ||
      'https://thatlaundryshop.com'
    ).replace(/\/$/, '');

    // When testing on localhost / 127.0.0.1, automatically replace the hostname with the Mac's live LAN Wi-Fi IPv4
    // so any copied/shared KBank payment link works immediately on mobile phones (iPhone/Android) on the same Wi-Fi!
    try {
      const parsedOrigin = new URL(baseOrigin);
      if (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1') {
        const nets = os.networkInterfaces();
        let lanIp = '';
        for (const name of Object.keys(nets)) {
          for (const net of nets[name] || []) {
            if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) {
              lanIp = net.address;
              break;
            }
          }
          if (lanIp) break;
        }
        if (lanIp) {
          parsedOrigin.hostname = lanIp;
          baseOrigin = parsedOrigin.origin.replace(/\/$/, '');
        }
      }
    } catch {}

    const hostedCheckoutUrl = `${baseOrigin}/pay/kbank/${encodeURIComponent(job.id)}`;

    // Reuse existing active KBank QR session if created within the last 8 minutes for the exact same amount
    const existingSession = adminNotesObj.lastKbankPaymentSession;
    if (
      existingSession?.orderId &&
      existingSession?.qrCodeDataUri &&
      Math.abs((Number(existingSession.amount) || 0) - amount) < 0.01 &&
      existingSession.createdAt
    ) {
      const ageSec = (Date.now() - new Date(existingSession.createdAt).getTime()) / 1000;
      if (ageSec >= 0 && ageSec < 480) {
        const statusCheck = await inquireKBankQrStatus(existingSession.orderId);
        if (statusCheck.success && statusCheck.isPaid) {
          const updated = await markJobAsPaidInDb({
            job,
            paidAmount: amount,
            paymentMethodCode: 'transfer',
            channelName: 'KBank Gateway',
            chargeId: statusCheck.chargeId || existingSession.orderId,
          });
          if (updated.isShopPaid) {
            return {
              success: false,
              provider: 'kbank',
              isAlreadyPaid: true,
              error: 'ออเดอร์นี้ลูกค้าชำระเงินผ่าน KBank เรียบร้อยแล้ว',
            };
          }
        }
        if (existingSession.pendingCardChargeId) {
          const cardCheck = await inquireKBankCardCharge(existingSession.pendingCardChargeId);
          if (cardCheck.success && cardCheck.isPaid) {
            const updated = await markJobAsPaidInDb({
              job,
              paidAmount: cardCheck.amount || amount,
              paymentMethodCode: 'card',
              channelName: 'KBank Gateway',
              chargeId: cardCheck.chargeId || existingSession.pendingCardChargeId,
            });
            if (updated.isShopPaid) {
              return {
                success: false,
                provider: 'kbank',
                isAlreadyPaid: true,
                error: 'ออเดอร์นี้ลูกค้าชำระเงินผ่านบัตร KBank เรียบร้อยแล้ว',
              };
            }
          }
        }
        if (statusCheck.success && statusCheck.transactionState !== 'transaction_cancelled') {
          return {
            success: true,
            provider: 'kbank',
            paymentLinkId: existingSession.orderId,
            paymentUrl: hostedCheckoutUrl,
            qrCodeUrl: existingSession.qrCodeDataUri,
            kbankOrderId: existingSession.orderId,
            kbankQrId: existingSession.qrId,
            accountName: existingSession.accountName || 'บจก. แดท ลอนดรี้ ช็อป',
            expireTimeSeconds: Math.max(60, Math.round(600 - ageSec)),
            amount,
          };
        }
      }
    }

    const description = alreadyPaid > 0
      ? `TLS Order #${job.billNo || job.id} (${job.customerName || 'Customer'}) - Balance`
      : `TLS Order #${job.billNo || job.id} (${job.customerName || 'Customer'})`;

    const qrSession = await createKBankQrPaymentSession({
      referenceId: job.id,
      amount,
      description,
    });

    if (!qrSession.success || !qrSession.orderId || !qrSession.qrCodeDataUri) {
      return {
        success: false,
        provider: 'kbank',
        error: qrSession.error || 'ไม่สามารถสร้าง QR / ลิงก์ชำระเงินกับ Kasikorn Bank ได้',
      };
    }

    try {
      adminNotesObj.lastKbankPaymentSession = {
        orderId: qrSession.orderId,
        qrId: qrSession.qrId,
        qrCodeDataUri: qrSession.qrCodeDataUri,
        accountName: qrSession.accountName,
        amount,
        paymentUrl: hostedCheckoutUrl,
        createdAt: new Date().toISOString(),
      };

      const hasLaundryItems = jobItems.some(
        (item: any) => item.category !== 'PACKAGE' && !String(item.name || '').toLowerCase().includes('package')
      );
      const autoProformaFields =
        hasLaundryItems && !job.proformaNumber
          ? {
              proformaNumber: generateProformaBaseNumber(job.id),
              proformaRevision: job.proformaRevision ?? (job.id.startsWith('RF-') ? 1 : 0),
            }
          : {};

      const updatedWithSession = await prisma.job.update({
        where: { id: job.id },
        data: {
          adminNotesJson: JSON.stringify(adminNotesObj),
          ...(alreadyPaid === 0 && amount > (job.totalAmount || 0) ? { totalAmount: amount } : {}),
          ...autoProformaFields,
        },
      });

      await publishOrderEvent({
        type: 'job.updated',
        job: updatedWithSession,
        action: 'kbank_payment_link_created',
        changedFields: ['adminNotesJson'],
        actorName: authUser.name || authUser.email || 'KBank Payment Gateway',
      });
    } catch (dbErr) {
      console.warn('[KBank Action] Failed to save KBank session meta to job:', dbErr);
    }

    return {
      success: true,
      provider: 'kbank',
      paymentLinkId: qrSession.orderId,
      paymentUrl: hostedCheckoutUrl,
      qrCodeUrl: qrSession.qrCodeDataUri,
      kbankOrderId: qrSession.orderId,
      kbankQrId: qrSession.qrId,
      accountName: qrSession.accountName,
      expireTimeSeconds: qrSession.expireTimeSeconds,
      amount,
    };
  } catch (err: any) {
    console.error('[KBank Action] createJobKBankPaymentAction error:', err);
    return { success: false, provider: 'kbank', error: err?.message || 'Server error' };
  }
}

/**
 * On-demand action to check and synchronize payment status with user-friendly feedback
 */
export async function syncJobBeamPaymentStatusAction(jobId: string): Promise<{
  success: boolean;
  isPaid: boolean;
  message: string;
  paidAmount?: number;
}> {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  } catch (err: any) {
    return {
      success: false,
      isPaid: false,
      message: err?.message || 'Unauthorized',
    };
  }

  const result = await checkJobOnlinePaymentStatusAction(jobId);
  if (!result.success) {
    return {
      success: false,
      isPaid: false,
      message: result.error || 'ไม่สามารถตรวจสอบสถานะกับ Beam ได้',
    };
  }

  if (result.isPaid) {
    return {
      success: true,
      isPaid: true,
      paidAmount: result.paidAmount,
      message: `🎉 ได้รับยอดชำระเงิน ฿${result.paidAmount?.toLocaleString()} เรียบร้อยแล้ว`,
    };
  }

  return {
    success: true,
    isPaid: false,
    message: 'ยังไม่พบรายการชำระเงิน หรือลูกค้ารอดำเนินการ',
  };
}

export interface CreateTopUpOnlinePaymentParams {
  amount: number;
  customerId: string;
  customerName?: string;
  bonusAmount?: number;
  totalCredit?: number;
  packageName?: string;
  branchId?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  priceListId?: string | null;
}

/**
 * Create a Beam Payment Link and QR Code for a Member Top-Up
 */
export async function createTopUpOnlinePaymentAction(
  params: CreateTopUpOnlinePaymentParams
): Promise<CreateOnlinePaymentResult> {
  try {
    const authUser = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ['rider'],
    });

    const amount = Number(params.amount);
    if (!amount || amount <= 0) {
      return { success: false, error: 'ยอด Top-Up ต้องมากกว่า 0 บาท' };
    }

    const referenceId = `TU-${params.customerId.slice(-4)}-${Date.now().toString(36).toUpperCase()}`;
    const description = `Top-Up (${params.packageName || 'Member Wallet'}) - ${params.customerName || params.customerId}`;

    const result = await createBeamPaymentLink({
      referenceId,
      amount,
      description,
    });

    if (!result.success || !result.data) {
      return {
        success: false,
        error: result.error || 'Failed to create Beam Payment Link',
      };
    }

    const paymentLinkId = result.data.id;
    const paymentUrl = result.data.url;
    const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=${encodeURIComponent(paymentUrl)}`;

    const metaPayload = {
      paymentLinkId,
      paymentUrl,
      paidAmount: amount,
      bonusAmount: params.bonusAmount || 0,
      totalCredit: params.totalCredit || amount,
      packageName: params.packageName || 'TOPUP',
      branchId: params.branchId || authUser.branchId || null,
      actorId: authUser.id,
      actorName: authUser.name || authUser.email || 'Staff',
      priceListId: params.priceListId || null,
    };

    try {
      await prisma.transaction.create({
        data: {
          id: referenceId,
          memberId: params.customerId,
          amount,
          type: 'BEAM_TOPUP_PENDING',
          description: JSON.stringify(metaPayload),
          status: 'PENDING',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      await publishOrderEvent({
        type: 'customer.updated',
        customerId: params.customerId,
        updatedAt: new Date(),
        action: 'topup_pending',
        actorName: authUser.name || authUser.email || 'Staff',
      }).catch(() => {});
    } catch (dbErr) {
      console.error('[Beam TopUp] Failed to save pending transaction intent:', dbErr);
    }

    return {
      success: true,
      paymentLinkId,
      paymentUrl,
      qrCodeUrl,
      amount,
    };
  } catch (err: any) {
    console.error('[Beam TopUp] createTopUpOnlinePaymentAction error:', err);
    return {
      success: false,
      error: err.message || 'Failed to connect to Beam Payment Gateway',
    };
  }
}

/**
 * Check payment status of a Top-up Payment Link
 */
export async function checkTopUpPaymentStatusAction(
  paymentLinkId: string
): Promise<CheckPaymentStatusResult> {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });

    const completedIntent = await prisma.transaction.findFirst({
      where: {
        type: 'BEAM_TOPUP_PENDING',
        status: 'COMPLETED',
        description: { contains: paymentLinkId },
      },
    });

    if (completedIntent) {
      return {
        success: true,
        isPaid: true,
        paidAmount: completedIntent.amount,
        paymentChannel: 'BEAM Gateway',
      };
    }

    const linkCheck = await getBeamPaymentLink(paymentLinkId);
    if (!linkCheck.success || !linkCheck.data) {
      return { success: false, isPaid: false, error: linkCheck.error };
    }

    const isPaid = linkCheck.data.status === 'PAID';
    if (!isPaid) {
      return {
        success: true,
        isPaid: false,
      };
    }

    const paidAmount = linkCheck.data.amount ? linkCheck.data.amount / 100 : undefined;

    const pendingIntent = await prisma.transaction.findFirst({
      where: {
        type: 'BEAM_TOPUP_PENDING',
        status: 'PENDING',
        description: { contains: paymentLinkId },
      },
    });

    if (pendingIntent) {
      let meta: any = {};
      try {
        meta = JSON.parse(pendingIntent.description);
      } catch {}

      const receiptNumber = `TOP-${Date.now().toString().slice(-6)}`;
      const finalPaidAmount = meta.paidAmount || paidAmount || pendingIntent.amount;
      const finalBonus = meta.bonusAmount || 0;
      const finalTotalCredit = meta.totalCredit || (finalPaidAmount + finalBonus);

      await processTopUpAction({
        receiptNumber,
        customerId: pendingIntent.memberId,
        paidAmount: finalPaidAmount,
        bonusAmount: finalBonus,
        totalCredit: finalTotalCredit,
        paymentChannel: 'BEAM Gateway',
        packageName: meta.packageName || 'TOPUP',
        actorId: meta.actorId || null,
        actorName: meta.actorName || 'Beam Poller',
        branchId: meta.branchId || null,
        priceListId: meta.priceListId || null,
        paymentLinkId,
      });

      await prisma.transaction.update({
        where: { id: pendingIntent.id },
        data: {
          status: 'COMPLETED',
          updatedAt: new Date(),
        },
      });

      try {
        invalidateDbCache();
        await publishOrderEvent({
          type: 'customer.updated',
          customerId: pendingIntent.memberId,
          updatedAt: new Date(),
          action: 'beam_topup_poller',
          actorName: 'Beam Poller',
        });
      } catch {}
    }

    return {
      success: true,
      isPaid: true,
      paidAmount,
      paymentChannel: 'BEAM Gateway',
    };
  } catch (err: any) {
    console.error('[Beam TopUp] checkTopUpPaymentStatusAction error:', err);
    return { success: false, isPaid: false, error: err.message };
  }
}

export interface AllJobsTopUpItem {
  id: string;
  receiptNo: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerMemberId: string;
  currentWalletBalance: number;
  paidAmount: number;
  bonusAmount: number;
  totalCredit: number;
  packageName: string;
  paymentChannel: string;
  isBeam: boolean;
  isWise: boolean;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED';
  paymentLinkId: string | null;
  paymentUrl: string | null;
  slipImageUrl: string | null;
  branchId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Fetch all Top-Up records (both pending/cancelled Beam Payment Links and completed Top-Ups across all channels)
 * for the All Jobs Top-Up tab.
 */
export async function getAllJobsTopUpListAction(params?: { limit?: number }): Promise<{
  success: boolean;
  items: AllJobsTopUpItem[];
  pendingBeamCount: number;
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const limit = Math.min(Math.max(Number(params?.limit) || 300, 1), 1000);

    const rows = await prisma.transaction.findMany({
      where: {
        type: { in: ['TOPUP', 'BEAM_TOPUP_PENDING'] },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        Customer: {
          select: {
            id: true,
            name: true,
            phone: true,
            memberId: true,
            creditBalance: true,
            branchId: true,
          },
        },
      },
    });

    const allowedSet =
      authUser.allowedBranchIds === 'ALL'
        ? null
        : new Set(authUser.allowedBranchIds);

    const items: AllJobsTopUpItem[] = [];
    let pendingBeamCount = 0;

    for (const row of rows) {
      // Skip BEAM_TOPUP_PENDING intent once COMPLETED because processTopUpAction already created a TOPUP row
      if (row.type === 'BEAM_TOPUP_PENDING' && row.status === 'COMPLETED') {
        continue;
      }

      let meta: Record<string, any> = {};
      if (row.description) {
        try {
          const parsed = JSON.parse(row.description);
          if (parsed && typeof parsed === 'object') meta = parsed;
        } catch {}
      }

      const effectiveBranchId: string | null =
        meta.branchId || row.Customer?.branchId || null;

      if (allowedSet && effectiveBranchId && !allowedSet.has(effectiveBranchId)) {
        continue;
      }

      const rawChannel =
        row.type === 'BEAM_TOPUP_PENDING'
          ? 'BEAM Gateway'
          : String(meta.paymentChannel || 'Transfer');
      const isBeam =
        row.type === 'BEAM_TOPUP_PENDING' || /beam/i.test(rawChannel);
      const isWise = /wise/i.test(rawChannel);

      const normalizedStatus: 'PENDING' | 'COMPLETED' | 'CANCELLED' =
        row.status === 'PENDING'
          ? 'PENDING'
          : row.status === 'CANCELLED'
            ? 'CANCELLED'
            : 'COMPLETED';

      if (normalizedStatus === 'PENDING') {
        pendingBeamCount += 1;
      }

      const paidAmount = Number(meta.paidAmount ?? row.amount) || 0;
      const bonusAmount = Number(meta.bonusAmount) || 0;
      const totalCredit =
        Number(meta.totalCredit) || Math.round((paidAmount + bonusAmount) * 100) / 100;

      items.push({
        id: row.id,
        receiptNo: row.id,
        customerId: row.memberId,
        customerName: row.Customer?.name || 'Customer',
        customerPhone: row.Customer?.phone || '',
        customerMemberId: row.Customer?.memberId || '',
        currentWalletBalance: Number(row.Customer?.creditBalance) || 0,
        paidAmount,
        bonusAmount,
        totalCredit,
        packageName: String(meta.packageName || 'TOPUP'),
        paymentChannel: rawChannel,
        isBeam,
        isWise,
        status: normalizedStatus,
        paymentLinkId: meta.paymentLinkId ? String(meta.paymentLinkId) : null,
        paymentUrl: meta.paymentUrl ? toEnglishBeamUrl(String(meta.paymentUrl)) : null,
        slipImageUrl: meta.slipImageUrl ? String(meta.slipImageUrl) : null,
        branchId: effectiveBranchId,
        createdBy: String(meta.createdBy || meta.actorName || 'Staff'),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      });
    }

    return {
      success: true,
      items,
      pendingBeamCount,
    };
  } catch (err: any) {
    console.error('[AllJobs TopUp] getAllJobsTopUpListAction error:', err);
    return {
      success: false,
      items: [],
      pendingBeamCount: 0,
      error: err?.message || 'Failed to load top-up transactions',
    };
  }
}

/**
 * Cancel a pending Beam Top-Up payment link so it stops appearing as awaiting payment.
 */
export async function cancelPendingBeamTopUpAction(transactionId: string): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ['rider'],
    });

    const tx = await prisma.transaction.findUnique({
      where: { id: transactionId },
    });

    if (!tx || tx.type !== 'BEAM_TOPUP_PENDING') {
      return { success: false, error: 'ไม่พบรายการ Beam Top-Up ที่รอชำระ' };
    }
    if (tx.status !== 'PENDING') {
      return { success: false, error: `รายการนี้อยู่ในสถานะ ${tx.status} แล้ว` };
    }

    let meta: Record<string, any> = {};
    try {
      meta = JSON.parse(tx.description || '{}');
    } catch {}

    if (meta.paymentLinkId) {
      await disableBeamPaymentLink(String(meta.paymentLinkId)).catch(() => {});
    }

    await prisma.transaction.update({
      where: { id: tx.id },
      data: {
        status: 'CANCELLED',
        updatedAt: new Date(),
      },
    });

    await publishOrderEvent({
      type: 'customer.updated',
      customerId: tx.memberId,
      updatedAt: new Date(),
      action: 'topup_cancelled',
      actorName: 'Staff',
    }).catch(() => {});

    return { success: true };
  } catch (err: any) {
    console.error('[AllJobs TopUp] cancelPendingBeamTopUpAction error:', err);
    return {
      success: false,
      error: err?.message || 'Failed to cancel pending Beam top-up',
    };
  }
}

/**
 * Lightweight COUNT(*) query for the All Jobs Top-Up tab Pending badge.
 */
export async function getPendingTopUpCountAction(): Promise<{
  success: boolean;
  count: number;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });

    if (authUser.allowedBranchIds === 'ALL') {
      const count = await prisma.transaction.count({
        where: {
          type: { in: ['TOPUP', 'BEAM_TOPUP_PENDING'] },
          status: 'PENDING',
        },
      });
      return { success: true, count };
    }

    const allowedSet = new Set(authUser.allowedBranchIds);
    const pendingRows = await prisma.transaction.findMany({
      where: {
        type: { in: ['TOPUP', 'BEAM_TOPUP_PENDING'] },
        status: 'PENDING',
      },
      select: {
        description: true,
        Customer: { select: { branchId: true } },
      },
    });

    let count = 0;
    for (const row of pendingRows) {
      let branchId: string | null = row.Customer?.branchId || null;
      if (row.description) {
        try {
          const parsed = JSON.parse(row.description);
          if (parsed?.branchId) branchId = parsed.branchId;
        } catch {}
      }
      if (!branchId || allowedSet.has(branchId)) {
        count += 1;
      }
    }

    return { success: true, count };
  } catch {
    return { success: false, count: 0 };
  }
}
