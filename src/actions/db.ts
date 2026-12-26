'use server';

import { after } from 'next/server';
import { prisma } from '@/lib/prisma';
import { listFilesForJob } from '@/lib/gcs';
import { calculateWalletExpiryDate, CREDIT_NOTE_SEQ_KEY, generateCreditNoteNumber, TOPUP_SEQ_KEY, generateTopUpReceiptNumber, generateProformaBaseNumber, computeCartHash, formatJobDisplayId, isPaidTodayOrYesterday, getJobPaymentDate, normalizePhone, findDuplicateCustomerByPhone, computeMembershipExpiryDate, isExpressIncludedInItemPrice, isExpressExcludedItem, safeCeil, getCommissionRate, resolveFirstProformaIssuedAt } from '@/lib/utils';
import { createTask, addTaskNote } from '@/actions/tasks';
import { type CouponTemplate } from '@/lib/store';
import { type PromotionCampaign, DEFAULT_PROMOTION_CAMPAIGNS, generateCouponCode, isItemMatchingCategory, getCategoryLabel, isItemMatchingInstantCampaign, cartHasWinterBeddingPromo, isWinterBeddingPromoItem, WINTER_BEDDING_PROMO_SERVICE_ID } from '@/lib/promotions';
import { invalidateDbCache, sanitizeCustomerRecord, primeCustomerCache, removeCustomerFromCache, patchSettingsInCache, primeJobCache, isSafeUiPollSettingKey } from '@/lib/db-cache';
import { publishOrderEvent } from '@/lib/realtime-bus';
import { assertServerActionAuthorized, resolveServerActionUser, buildJobAuthWhereClause, canUserAccessJob, canAccessCustomerRecords, canAccessCustomerOrLinkedJob, canAccessFinancialData, isAdminOrSuperadmin, hasAutoAssignLiveAccess } from '@/lib/server-auth';
import { ensureDailyRiderOfflineReset, recordRiderGpsTimestamp, markRiderForceOffline, clearRiderForceOffline } from '@/lib/rider-presence'; import { resolveBeamSettlementDate, isBeamPaymentChannel } from '@/lib/beam';
import { isThirdPartyRiderId, getThirdPartyDisplayName, parseJobThirdPartyInfo } from '@/lib/third-party-vendor';

function schedulePostCommitTask(task: () => Promise<void>) {
  try {
    after(() => {
      task().catch((err) => {
        console.warn('[schedulePostCommitTask] Background task warning:', err?.message || err);
      });
    });
  } catch {
    // Fallback when invoked outside a Next.js Server Action / Route Handler request scope
    Promise.resolve()
      .then(task)
      .catch((err) => {
        console.warn('[schedulePostCommitTask] Fallback task warning:', err?.message || err);
      });
  }
}

// CUSTOMERS
function resolveBranchPrefixAndBase(branchId?: string | null): { prefix: string; baseStartingNum: number } {
  if (!branchId) {
    return { prefix: 'OF', baseStartingNum: 2399 }; // Default Online (OF2400)
  }
  const b = branchId.toLowerCase().trim();
  // 1. Online -> OF (Starts at OF2400)
  if (b === 'online' || b.includes('online') || b.includes('of')) {
    return { prefix: 'OF', baseStartingNum: 2399 };
  }
  // 2. Pattaya -> PTY (Starts at PTY2443)
  if (b === 'shop-molcj2x8' || b.includes('pty') || b.includes('pattaya')) {
    return { prefix: 'PTY', baseStartingNum: 2442 };
  }
  // 3. 15 Sukhumvit Residences -> SR (Starts at SR2177)
  if (b === 'shop-head' || b.includes('sr') || b.includes('sukhumvit') || b.includes('15')) {
    return { prefix: 'SR', baseStartingNum: 2176 };
  }
  // 4. Pattanakarn -> PK (Starts at PK2600)
  if (b === 'shop-mogwz0x0' || b.includes('pk') || b.includes('phattanakarn') || b.includes('pattanakarn')) {
    return { prefix: 'PK', baseStartingNum: 2599 };
  }
  return { prefix: 'OF', baseStartingNum: 2399 };
}

export async function getNextMemberIdAction(branchId?: string | null): Promise<string> {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  if (!canAccessCustomerRecords(authUser, branchId || null)) {
    throw new Error('Forbidden: You do not have access to customer records in this branch');
  }
  const { prefix, baseStartingNum } = resolveBranchPrefixAndBase(branchId);
  const regex = new RegExp(`^${prefix}-?(\\d+)$`, 'i');

  const members = await prisma.customer.findMany({
    where: {
      memberId: {
        startsWith: prefix,
        mode: 'insensitive'
      }
    },
    select: { memberId: true }
  });

  let maxNum = baseStartingNum;
  for (const m of members) {
    if (!m.memberId) continue;
    const match = m.memberId.match(regex);
    if (!match) continue;
    const num = parseInt(match[1], 10);
    // Exclude anomalous entries (e.g. SR20080 which is >= 10000)
    if (!isNaN(num) && num < 10000 && num > maxNum) {
      maxNum = num;
    }
  }

  return `${prefix}${maxNum + 1}`;
}

export async function lookupCustomerByPhoneAction(
  rawPhone: string
): Promise<{ success: boolean; customer: any | null; error?: string }> {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const cleanedRaw = String(rawPhone || '').trim();
    const digits = cleanedRaw.replace(/\D/g, '');
    if (digits.length < 6) {
      return { success: true, customer: null };
    }

    const tailConditions: any[] = [];
    if (digits.length >= 7) {
      const tail = digits.slice(-7);
      tailConditions.push({ phone: { contains: tail } });
      tailConditions.push({ secondaryPhone: { contains: tail } });
    } else {
      tailConditions.push({ phone: { contains: digits } });
      tailConditions.push({ secondaryPhone: { contains: digits } });
    }

    const candidates = await prisma.customer.findMany({
      where: { OR: tailConditions },
      take: 15,
      select: {
        id: true,
        name: true,
        phone: true,
        secondaryPhone: true,
        defaultAddress: true,
        defaultLat: true,
        defaultLng: true,
        roomNo: true,
        secondaryAddress: true,
        branchId: true,
        priceListId: true,
        creditBalance: true,
        tier: true,
        isMember: true,
        memberId: true,
        isVIP: true,
        isCorporate: true,
        isFreeDelivery: true,
        corporateDeliveryFee: true,
        isWhatsapp: true,
        whatsappId: true,
        lineId: true,
        email: true,
        remark: true,
        isNew: true,
        brand: true,
        sourceSystem: true,
      },
    });

    const duplicate = findDuplicateCustomerByPhone({
      phone: cleanedRaw,
      customers: candidates,
    });
    if (!duplicate?.customer) {
      return { success: true, customer: null };
    }

    const matched: any = duplicate.customer;
    if (!canAccessCustomerRecords(authUser, matched.branchId || null)) {
      return { success: true, customer: null };
    }

    return {
      success: true,
      customer: {
        ...matched,
        defaultAddress: matched.defaultAddress || '',
        defaultCoords: {
          lat: Number(matched.defaultLat) || 0,
          lng: Number(matched.defaultLng) || 0,
        },
      },
    };
  } catch (err: any) {
    return {
      success: false,
      customer: null,
      error: err?.message || 'Failed to look up customer',
    };
  }
}

export async function addCustomerAction(data: any): Promise<{ success: boolean; customer?: any; error?: string }> {
  try {
    const authUser = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ['rider'],
    });
    if (!canAccessCustomerRecords(authUser, data?.branchId || null)) {
      return { success: false, error: '403 Forbidden: You do not have access to customer records in this branch' };
    }
    data.actorId = authUser.id;
    data.actorName = authUser.name || authUser.email;
    let memberId = null;
    const isMember = Boolean(data.isMember || data.tier === "member" || data.tier === "vip");
    if (isMember) {
      if (data.memberId && data.memberId.trim()) {
        const memberIdUpper = data.memberId.trim().toUpperCase();
        const existing = await prisma.customer.findUnique({
          where: { memberId: memberIdUpper }
        });
        if (existing) {
          return { success: false, error: `เลขสมาชิก "${memberIdUpper}" มีผู้ใช้งานแล้วในระบบ กรุณาใช้เลขอื่น` };
        }
        memberId = memberIdUpper;
      } else {
        // [AUTO_MEMBER_ID_DISABLED]: ระบบ Auto Member ID ถูกปิดชั่วคราวตามคำขอ (Hidden ไว้ ไม่ลบทิ้ง)
        // เพื่อให้ User สามารถใส่เลขสมาชิกเองได้ หากไม่ได้ระบุจะบันทึกเป็น null
        // memberId = await getNextMemberIdAction(data.branchId);
        memberId = null;
      }
    }

    // Check duplicate phone (both Thai and international) using targeted tail-digit filter
    if (data.phone || data.secondaryPhone) {
      const tailConditions: any[] = [];
      for (const rawP of [data.phone, data.secondaryPhone]) {
        const digits = String(rawP || '').replace(/\D/g, '');
        if (digits.length >= 7) {
          const tail = digits.slice(-7);
          tailConditions.push({ phone: { contains: tail } });
          tailConditions.push({ secondaryPhone: { contains: tail } });
        } else if (rawP && String(rawP).trim() && String(rawP).trim() !== '-') {
          const clean = String(rawP).trim();
          tailConditions.push({ phone: clean });
          tailConditions.push({ secondaryPhone: clean });
        }
      }
      if (tailConditions.length > 0) {
        const existingCustomers = await prisma.customer.findMany({
          where: { OR: tailConditions },
          take: 10,
          select: {
            id: true,
            name: true,
            phone: true,
            secondaryPhone: true,
            memberId: true,
          },
        });
        const duplicate = findDuplicateCustomerByPhone({
          phone: data.phone,
          secondaryPhone: data.secondaryPhone,
          customers: existingCustomers,
        });
        if (duplicate) {
          return { success: false, error: `เบอร์โทรศัพท์ ${duplicate.matchedPhone} มีอยู่ในระบบแล้ว (ลูกค้า: ${duplicate.customer.name || "ไม่ระบุชื่อ"}${duplicate.customer.memberId ? ` - รหัส ${duplicate.customer.memberId}` : ""})` };
        }
      }
    }

    const nameUpper = data.name ? data.name.toUpperCase() : data.name;

    let c;
    let attempts = 0;
    const maxAttempts = 5;

    while (attempts < maxAttempts) {
      attempts++;
      let currentMemberId = memberId;
      /* [AUTO_MEMBER_ID_DISABLED]: Hidden ไว้ ไม่ลบทิ้ง
      if (isMember && !currentMemberId) {
        currentMemberId = await getNextMemberIdAction(data.branchId);
      }
      */

      const resolvedStartDate = data.memberStartDate ? new Date(data.memberStartDate) : (data.isMember ? new Date() : null);
      let resolvedExpiryDate = data.memberExpiryDate ? new Date(data.memberExpiryDate) : null;
      if (data.isMember && !resolvedExpiryDate && resolvedStartDate) {
        const expStr = computeMembershipExpiryDate(resolvedStartDate);
        if (expStr) {
          resolvedExpiryDate = new Date(`${expStr}T23:59:59.999Z`);
        }
      }

      const normalizedCreateRoomNo = (
        data.roomNo ||
        (data.secondaryAddress ? String(data.secondaryAddress).replace(/^Room\s+/i, '') : '') ||
        ''
      ).trim() || null;
      const normalizedCreateSecAddr =
        (data.secondaryAddress ? String(data.secondaryAddress).trim() : '') ||
        (normalizedCreateRoomNo ? `Room ${normalizedCreateRoomNo}` : null);

      try {
        c = await prisma.customer.create({
          data: {
            name: nameUpper,
            phone: data.phone,
            defaultAddress: data.defaultAddress,
            defaultLat: data.defaultCoords?.lat || 0,
            defaultLng: data.defaultCoords?.lng || 0,
            priceListId: data.priceListId,
            creditBalance: data.creditBalance || 0,
            tier: data.tier,
            isMember: data.isMember || false,
            memberId: currentMemberId,
            isVIP: data.isVIP || false,
            isCorporate: data.isCorporate || false,
            isWhatsapp: data.isWhatsapp || false,
            email: data.email,
            lineId: data.lineId,
            whatsappId: data.whatsappId || null,
            language: data.language,
            remark: data.remark,
            secondaryAddress: normalizedCreateSecAddr,
            dob: data.dob,
            taxId: data.taxId,
            companyName: data.companyName,
            vatType: data.vatType || 'default',
            isFreeDelivery: Boolean(data.isCorporate && data.isFreeDelivery),
            corporateDeliveryFee:
              data.isCorporate &&
              !data.isFreeDelivery &&
              data.corporateDeliveryFee !== undefined &&
              data.corporateDeliveryFee !== null &&
              data.corporateDeliveryFee !== "" &&
              !Number.isNaN(Number(data.corporateDeliveryFee))
                ? Math.max(0, Number(data.corporateDeliveryFee))
                : null,
            corporateCommissionType: data.corporateCommissionType || 'default',
            corporatePickupCommission: data.corporatePickupCommission != null ? Number(data.corporatePickupCommission) : 0,
            corporateDeliveryCommission: data.corporateDeliveryCommission != null ? Number(data.corporateDeliveryCommission) : 0,
            corporateCommissionRatePerKm: data.corporateCommissionRatePerKm != null ? Number(data.corporateCommissionRatePerKm) : 0,
            brand: data.brand || 'that_laundry_shop',
            nickName: data.nickName || null,
            gender: data.gender || 'Rather not say',
            secondaryPhone: data.secondaryPhone || null,
            isSecondaryWhatsapp: Boolean(data.isSecondaryWhatsapp),
            isVerified: Boolean(data.isVerified),
            verifiedVia: data.verifiedVia || null,
            sourceSystem: data.sourceSystem || 'web_booking',
            roomNo: normalizedCreateRoomNo,
            branchId: data.branchId || null,
            memberStartDate: resolvedStartDate,
            memberExpiryDate: resolvedExpiryDate,
          }
        });
        break;
      } catch (err: any) {
        // If unique constraint violation on memberId and user didn't specify manual ID, retry with next number
        if (err.code === 'P2002' && (!data.memberId || !data.memberId.trim())) {
          continue;
        }
        throw err;
      }
    }

    if (!c) {
      return { success: false, error: "ไม่สามารถสร้างลูกค้าใหม่ได้ กรุณาลองใหม่อีกครั้ง" };
    }

    const sanitizedCreated = primeCustomerCache(c) || sanitizeCustomerRecord(c);
    const createdSnapshot = c;
    const actorIdSnap = data.actorId || null;
    const actorNameSnap = data.actorName || null;

    // Offload ActivityLog and realtime broadcast to post-response execution so Save returns immediately
    schedulePostCommitTask(async () => {
      try {
        await prisma.activityLog.create({
          data: {
            entityId: createdSnapshot.id,
            entityType: 'customer',
            action: 'create',
            details: JSON.stringify({
              name: createdSnapshot.name,
              phone: createdSnapshot.phone,
              memberId: createdSnapshot.memberId,
              tier: createdSnapshot.tier,
              creditBalance: createdSnapshot.creditBalance,
              brand: createdSnapshot.brand,
              sourceSystem: createdSnapshot.sourceSystem,
            }),
            userId: actorIdSnap,
            userName: actorNameSnap,
          },
        });
        console.log(`[ActivityLog] Created customer ${createdSnapshot.id} (${createdSnapshot.name}) by ${actorNameSnap || 'Unknown'}`);
      } catch (err: any) {
        console.error("Failed to write ActivityLog on customer create:", err?.message);
      }

      try {
        await publishOrderEvent({
          type: 'customer.updated',
          customerId: createdSnapshot.id,
          customer: createdSnapshot,
          updatedAt: createdSnapshot.updatedAt || new Date(),
          action: 'customer_create',
          actorId: actorIdSnap || undefined,
          actorName: actorNameSnap || undefined,
        });
      } catch (pubErr: any) {
        console.warn("Failed to publish customer.updated event:", pubErr?.message);
      }
    });
    return { success: true, customer: sanitizedCreated };
  } catch (err: any) {
    console.error("[addCustomerAction Error]:", err);
    if (err?.code === 'P2002') {
      const target = err?.meta?.target;
      if (Array.isArray(target) && target.includes('memberId')) {
        return { success: false, error: "เลขสมาชิกนี้มีผู้ใช้งานแล้วในระบบ กรุณาใช้เลขอื่น" };
      }
      return { success: false, error: "ข้อมูลซ้ำกับรายการอื่นในระบบ (Unique constraint failed)" };
    }
    return { success: false, error: err?.message || "เกิดข้อผิดพลาดในการสร้างลูกค้าใหม่" };
  }
}

async function lockCustomerRowForWallet(tx: any, customerId: string) {
  await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${customerId} FOR UPDATE`;
}

export async function lockJobRowForUpdate(tx: any, jobId: string) {
  if (!tx || typeof tx.$queryRaw !== 'function') {
    await assertServerActionAuthorized({ requireWrite: true });
    throw new Error('Invalid transaction context for lockJobRowForUpdate');
  }
  await tx.$queryRaw`SELECT id FROM "Job" WHERE id = ${jobId} FOR UPDATE`;
}

function parseStructuredAdminNotes(raw: string | null | undefined): {
  obj: Record<string, any>;
  notes: any[];
  payments: any[];
  isStructured: boolean;
} {
  if (!raw) return { obj: {}, notes: [], payments: [], isStructured: false };
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return { obj: { notes: parsed }, notes: [...parsed], payments: [], isStructured: false };
    }
    if (parsed && typeof parsed === 'object') {
      const notes = Array.isArray(parsed.notes) ? [...parsed.notes] : [];
      const payments = Array.isArray(parsed.payments) ? [...parsed.payments] : [];
      return { obj: { ...parsed }, notes, payments, isStructured: true };
    }
  } catch {}
  return { obj: {}, notes: [], payments: [], isStructured: false };
}

function mergeAdminNotesJson(
  existingRaw: string | null | undefined,
  incomingRaw: string | null | undefined,
  options?: { isUnlockingPayment?: boolean; isExplicitAdminNotesOnlyEdit?: boolean }
): string | null {
  if (incomingRaw === null || incomingRaw === undefined) return incomingRaw as any;
  if (!existingRaw) return incomingRaw;

  const existing = parseStructuredAdminNotes(existingRaw);
  const incoming = parseStructuredAdminNotes(incomingRaw);
  if (!existing.isStructured && existing.notes.length === 0 && existing.payments.length === 0) {
    return incomingRaw;
  }

  // 1. Merge payments: unless explicitly unlocking payment, preserve all existing DB payments and append any new incoming payments
  let mergedPayments: any[] = [];
  if (options?.isUnlockingPayment) {
    mergedPayments = incoming.payments;
  } else {
    const seenPaymentKeys = new Set<string>();
    const seenPaymentContentSigs: Array<{ sig: string; ts: number }> = [];
    const getPayKey = (p: any, idx: number) => {
      if (!p || typeof p !== 'object') return `idx-${idx}`;
      if (p.id) return `id:${p.id}`;
      if (p.chargeId) return `charge:${p.chargeId}`;
      return `sig:${Number(p.amount) || 0}|${p.method || ''}|${p.channel || ''}|${p.timestamp || ''}`;
    };
    const isDuplicatePaymentContent = (p: any) => {
      if (!p || typeof p !== 'object') return false;
      const contentSig = `${Number(p.amount) || 0}|${String(p.method || '').toLowerCase()}|${String(p.channel || '').toLowerCase()}|${String(p.note || '').trim()}`;
      const ts = p.timestamp ? new Date(p.timestamp).getTime() : 0;
      for (const prev of seenPaymentContentSigs) {
        if (prev.sig === contentSig && ts > 0 && prev.ts > 0 && Math.abs(ts - prev.ts) < 15000) {
          return true;
        }
      }
      seenPaymentContentSigs.push({ sig: contentSig, ts });
      return false;
    };
    for (let i = 0; i < existing.payments.length; i++) {
      const p = existing.payments[i];
      const k = getPayKey(p, i);
      if (!seenPaymentKeys.has(k) && !isDuplicatePaymentContent(p)) {
        seenPaymentKeys.add(k);
        mergedPayments.push(p);
      }
    }
    for (let i = 0; i < incoming.payments.length; i++) {
      const p = incoming.payments[i];
      const k = getPayKey(p, i + existing.payments.length);
      if (!seenPaymentKeys.has(k) && !isDuplicatePaymentContent(p)) {
        seenPaymentKeys.add(k);
        mergedPayments.push(p);
      }
    }
  }

  // 2. Merge notes: if the caller is explicitly editing/deleting only adminNotesJson and reduced notes count, respect deletion;
  // otherwise merge existing + incoming notes by id/signature so concurrent saves never lose notes or duplicate notes
  let mergedNotes: any[] = [];
  if (options?.isExplicitAdminNotesOnlyEdit && incoming.notes.length < existing.notes.length) {
    mergedNotes = incoming.notes;
  } else {
    const seenNoteKeys = new Set<string>();
    const seenNoteContentSigs: Array<{ sig: string; ts: number }> = [];
    const getNoteKey = (n: any, idx: number) => {
      if (!n || typeof n !== 'object') return `raw:${String(n)}:${idx}`;
      if (n.id) return `id:${n.id}`;
      return `sig:${n.timestamp || n.date || ''}|${n.text || n.note || ''}|${n.user || n.userName || ''}`;
    };
    const isDuplicateNoteContent = (n: any) => {
      if (!n || typeof n !== 'object') return false;
      const textStr = String(n.text || n.note || '').trim();
      const imgsStr = Array.isArray(n.imageUrls) ? n.imageUrls.join(',') : '';
      const authorStr = String(n.userId || n.userName || n.user || '').trim().toLowerCase();
      const contentSig = `${textStr}|${imgsStr}|${authorStr}`;
      const rawTs = n.timestamp || n.date;
      const ts = rawTs ? new Date(rawTs).getTime() : 0;
      for (const prev of seenNoteContentSigs) {
        if (prev.sig === contentSig && ts > 0 && prev.ts > 0 && Math.abs(ts - prev.ts) < 20000) {
          return true;
        }
      }
      seenNoteContentSigs.push({ sig: contentSig, ts });
      return false;
    };
    for (let i = 0; i < existing.notes.length; i++) {
      const n = existing.notes[i];
      const k = getNoteKey(n, i);
      if (!seenNoteKeys.has(k) && !isDuplicateNoteContent(n)) {
        seenNoteKeys.add(k);
        mergedNotes.push(n);
      }
    }
    for (let i = 0; i < incoming.notes.length; i++) {
      const n = incoming.notes[i];
      const k = getNoteKey(n, i + existing.notes.length);
      if (!seenNoteKeys.has(k) && !isDuplicateNoteContent(n)) {
        seenNoteKeys.add(k);
        mergedNotes.push(n);
      }
    }
  }

  const mergedObj: Record<string, any> = {
    ...existing.obj,
    ...incoming.obj,
    notes: mergedNotes,
  };
  if (
    Array.isArray(existing.obj.deliveryLoadedImageUrls) &&
    existing.obj.deliveryLoadedImageUrls.length > 0 &&
    incoming.obj.deliveryLoadedImageUrls !== null
  ) {
    const incLoaded = Array.isArray(incoming.obj.deliveryLoadedImageUrls)
      ? incoming.obj.deliveryLoadedImageUrls
      : [];
    if (incLoaded.length > 0 || incoming.obj.deliveryLoadedOnVehicleAt !== null) {
      mergedObj.deliveryLoadedImageUrls = Array.from(
        new Set([...existing.obj.deliveryLoadedImageUrls, ...incLoaded])
      );
    }
  }
  if (mergedPayments.length > 0 || Array.isArray(existing.obj.payments) || Array.isArray(incoming.obj.payments)) {
    mergedObj.payments = mergedPayments;
  }
  return JSON.stringify(mergedObj);
}

const customerUpdateLocks = new Map<string, Promise<any>>();

async function withCustomerUpdateLock<T>(customerId: string, fn: () => Promise<T>): Promise<T> {
  const prev = customerUpdateLocks.get(customerId) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current, () => current);
  customerUpdateLocks.set(customerId, chained);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (customerUpdateLocks.get(customerId) === chained) {
      customerUpdateLocks.delete(customerId);
    }
  }
}

function areCustomerFieldValuesEqual(field: string, oldVal: any, newVal: any): boolean {
  if (oldVal === newVal) return true;
  if (
    (oldVal === null || oldVal === undefined || oldVal === '') &&
    (newVal === null || newVal === undefined || newVal === '')
  ) {
    return true;
  }
  if (
    oldVal instanceof Date ||
    newVal instanceof Date ||
    field === 'memberStartDate' ||
    field === 'memberExpiryDate' ||
    field.endsWith('At')
  ) {
    const oldTime = oldVal instanceof Date ? oldVal.getTime() : oldVal ? new Date(oldVal).getTime() : NaN;
    const newTime = newVal instanceof Date ? newVal.getTime() : newVal ? new Date(newVal).getTime() : NaN;
    if (!isNaN(oldTime) && !isNaN(newTime)) {
      return oldTime === newTime;
    }
  }
  if (
    [
      'creditBalance',
      'defaultLat',
      'defaultLng',
      'corporatePickupCommission',
      'corporateDeliveryCommission',
      'corporateCommissionRatePerKm',
    ].includes(field)
  ) {
    const oNum = oldVal === null || oldVal === undefined || oldVal === '' ? 0 : Number(oldVal);
    const nNum = newVal === null || newVal === undefined || newVal === '' ? 0 : Number(newVal);
    if (!isNaN(oNum) && !isNaN(nNum) && Math.abs(oNum - nNum) < 0.0001) {
      return true;
    }
  }
  if (
    [
      'isMember',
      'isVIP',
      'isCorporate',
      'isWhatsapp',
      'isNew',
      'isSecondaryWhatsapp',
      'isVerified',
    ].includes(field)
  ) {
    return Boolean(oldVal) === Boolean(newVal);
  }
  return String(oldVal) === String(newVal);
}

const CUSTOMER_FIELD_LABELS: Record<string, string> = {
  name: 'ชื่อลูกค้า (Name)',
  nickName: 'ชื่อเล่น (Nickname)',
  phone: 'เบอร์โทรศัพท์หลัก (Phone)',
  secondaryPhone: 'เบอร์โทรศัพท์สำรอง (Secondary Phone)',
  email: 'อีเมล (Email)',
  lineId: 'Line ID',
  whatsappId: 'WhatsApp ID',
  isWhatsapp: 'สถานะ WhatsApp เบอร์หลัก',
  isSecondaryWhatsapp: 'สถานะ WhatsApp เบอร์สำรอง',
  gender: 'เพศ (Gender)',
  dob: 'วันเกิด (Date of Birth)',
  language: 'ภาษา (Language)',
  brand: 'แบรนด์ (Brand)',
  sourceSystem: 'ช่องทางที่มา (Source System)',
  branchId: 'สาขา (Branch)',
  defaultAddress: 'ที่อยู่หลัก (Primary Address)',
  defaultLat: 'พิกัดที่อยู่ (Latitude)',
  defaultLng: 'พิกัดที่อยู่ (Longitude)',
  roomNo: 'เลขห้อง (Room No.)',
  secondaryAddress: 'ที่อยู่สำรอง / เลขห้อง',
  remark: 'หมายเหตุลูกค้า (Customer Note)',
  tier: 'ระดับลูกค้า (Customer Tier)',
  priceListId: 'เรทราคา (Price List)',
  isMember: 'สถานะสมาชิก (Membership)',
  memberId: 'รหัสสมาชิก (Member ID)',
  memberStartDate: 'วันเริ่มสมาชิก (Member Start Date)',
  memberExpiryDate: 'วันหมดอายุสมาชิก (Member Expiry Date)',
  isVIP: 'สถานะ VIP (Free Delivery)',
  isCorporate: 'สถานะลูกค้าองค์กร (Corporate)',
  companyName: 'ชื่อบริษัท (Company Name)',
  taxId: 'เลขประจำตัวผู้เสียภาษี (Tax ID)',
  vatType: 'รูปแบบภาษี (VAT Type)',
  isFreeDelivery: 'ส่งฟรีอัตโนมัติ (Free Delivery)',
  corporateDeliveryFee: 'ค่ารับ-ส่งแบบ Fix (Corporate Delivery Fee)',
  corporateCommissionType: 'รูปแบบค่าคอมฯ องค์กร',
  corporatePickupCommission: 'ค่าคอมฯ รับผ้าองค์กร',
  corporateDeliveryCommission: 'ค่าคอมฯ ส่งผ้าองค์กร',
  corporateCommissionRatePerKm: 'เรทค่าคอมฯ ต่อกม. องค์กร',
  creditBalance: 'ยอดเงิน Wallet (Credit Balance)',
  isVerified: 'สถานะยืนยันตัวตน (Verified)',
  verifiedVia: 'ช่องทางยืนยันตัวตน',
};

export async function updateCustomerAction(
  id: string,
  updates: any
): Promise<{
  success: boolean;
  customer?: any;
  error?: string;
  isConflict?: boolean;
  conflictFields?: string[];
  latestCustomer?: any;
}> {
  try {
    const authUser = await assertServerActionAuthorized({
      requireWrite: true,
    });
    if (authUser?.role === 'rider') {
      return { success: false, error: "403 Forbidden: Riders are not permitted to modify customer records." };
    }
    if (authUser) {
      updates.actorId = authUser.id;
      updates.actorName = authUser.name || authUser.email;
    }
    // Never permit direct passwordHash injection through generic customer updates
    delete updates.passwordHash;
    delete updates.forcePasswordReset;

    if (updates.creditBalanceDelta !== undefined) {
      const delta = Number(updates.creditBalanceDelta);
      if (!Number.isFinite(delta)) {
        return { success: false, error: "จำนวนเงินที่ต้องการปรับปรุงไม่ถูกต้อง (Invalid amount)" };
      }
    } else if (updates.creditBalance !== undefined) {
      const explicitBal = Number(updates.creditBalance);
      if (!Number.isFinite(explicitBal)) {
        return { success: false, error: "ยอดเงินคงเหลือไม่ถูกต้อง (Invalid creditBalance)" };
      }
    }

    return await withCustomerUpdateLock(id, async () => {
      let currentCustomer: any = null;
      let updatedCustomer: any = null;
      let data: any = {};
      let changes: Record<string, { from: any; to: any } | any> = {};

      try {
        const txResult = await prisma.$transaction(async (tx) => {
          // 1. Acquire PostgreSQL row-level lock on this Customer record
          await lockCustomerRowForWallet(tx, id);
          const lockedCustomer = await tx.customer.findUnique({
            where: { id },
            include: {
              addresses: {
                orderBy: { isPrimary: 'desc' },
              },
            },
          });
          if (!lockedCustomer) {
            return {
              earlyReturn: {
                success: false,
                error: "ไม่พบข้อมูลลูกค้าในระบบ (Customer not found)",
              },
            };
          }
          if (!(await canAccessCustomerOrLinkedJob(authUser, lockedCustomer.id, lockedCustomer.branchId, tx))) {
            return {
              earlyReturn: {
                success: false,
                error: "403 Forbidden: You do not have access to customer records in this branch",
              },
            };
          }

          currentCustomer = lockedCustomer;
          data = {};

          // 2. Build update payload against the fresh lockedCustomer row (with overwrite guards)
          if (updates.name !== undefined) {
            const normalizedName = updates.name ? String(updates.name).toUpperCase() : updates.name;
            if (shouldPreserveExisting(normalizedName, lockedCustomer.name)) {
              console.log(`[Prevent Overwrite] Preserved existing customer name '${lockedCustomer.name}' on Customer ${id}`);
            } else {
              data.name = normalizedName;
            }
          }
          if (updates.phone !== undefined) {
            if (shouldPreserveExisting(updates.phone, lockedCustomer.phone)) {
              console.log(`[Prevent Overwrite] Preserved existing customer phone '${lockedCustomer.phone}' on Customer ${id}`);
            } else {
              data.phone = updates.phone;
            }
          }
          if (updates.defaultAddress !== undefined) data.defaultAddress = updates.defaultAddress;
          if (updates.defaultCoords) {
            data.defaultLat = updates.defaultCoords.lat;
            data.defaultLng = updates.defaultCoords.lng;
          }
          if (updates.priceListId !== undefined) data.priceListId = updates.priceListId;

          const isWalletDeltaUpdate = updates.creditBalanceDelta !== undefined;
          const isWalletUpdate = isWalletDeltaUpdate || updates.creditBalance !== undefined;
          const balBefore = Number(lockedCustomer.creditBalance || 0);
          let balAfter = balBefore;

          if (isWalletDeltaUpdate) {
            const delta = Number(updates.creditBalanceDelta);
            balAfter = Math.round((balBefore + delta) * 100) / 100;
            if (delta < 0 && (updates.walletTxType === 'DEDUCT' || updates.disallowNegativeBalance) && balAfter < 0) {
              throw new Error(`ยอดเงินในกระเป๋า Wallet ไม่เพียงพอ (มี ฿${balBefore.toLocaleString()}, ต้องการหัก ฿${Math.abs(delta).toLocaleString()})`);
            }
            data.creditBalance = balAfter;
          } else if (updates.creditBalance !== undefined) {
            balAfter = Math.round(Number(updates.creditBalance) * 100) / 100;
            data.creditBalance = balAfter;
          }

          if (updates.tier !== undefined) data.tier = updates.tier;

          if (updates.isMember !== undefined) {
            data.isMember = updates.isMember;
          } else if (updates.tier === "member" || updates.tier === "vip") {
            data.isMember = true;
          } else if (updates.tier === "standard" || updates.tier === "corporate") {
            data.isMember = false;
          }

          // When a customer is changed to standard tier (not member/vip/corporate), ensure they are not stuck on Member Special Pricing
          const effectiveIsMember = data.isMember !== undefined ? data.isMember : lockedCustomer.isMember;
          const effectiveTier = data.tier !== undefined ? data.tier : lockedCustomer.tier;
          const effectiveIsCorp = updates.isCorporate !== undefined ? updates.isCorporate : lockedCustomer.isCorporate;
          if (!effectiveIsMember && effectiveTier === "standard" && !effectiveIsCorp) {
            const currentPl = data.priceListId !== undefined ? data.priceListId : lockedCustomer.priceListId;
            if (currentPl === "PL-MP56NWKW") {
              data.priceListId = "regular";
            }
          }

          // Preserve or update memberId even when customer is changed to standard tier
          if (updates.memberId !== undefined) {
            if (updates.memberId && updates.memberId.trim()) {
              const memberIdUpper = updates.memberId.trim().toUpperCase();
              const existing = await tx.customer.findFirst({
                where: {
                  memberId: memberIdUpper,
                  id: { not: id },
                },
              });
              if (existing) {
                return {
                  earlyReturn: {
                    success: false,
                    error: `เลขสมาชิก "${memberIdUpper}" มีผู้ใช้งานแล้วในระบบ กรุณาใช้เลขอื่น`,
                  },
                };
              }
              data.memberId = memberIdUpper;
            } else if (updates.memberId === "") {
              data.memberId = null;
            } else {
              data.memberId = lockedCustomer.memberId;
            }
          } else {
            data.memberId = lockedCustomer.memberId;
          }

          if (updates.branchId !== undefined) data.branchId = updates.branchId || null;
          if (updates.isVIP !== undefined) data.isVIP = updates.isVIP;
          if (updates.isCorporate !== undefined) data.isCorporate = updates.isCorporate;
          if (updates.isWhatsapp !== undefined) data.isWhatsapp = updates.isWhatsapp;
          if (updates.isNew !== undefined) data.isNew = updates.isNew;
          if (updates.email !== undefined) data.email = updates.email;
          if (updates.lineId !== undefined) data.lineId = updates.lineId;
          if (updates.whatsappId !== undefined) data.whatsappId = updates.whatsappId;
          if (updates.language !== undefined) data.language = updates.language;
          if (updates.remark !== undefined) data.remark = updates.remark;
          if (updates.secondaryAddress !== undefined || updates.roomNo !== undefined) {
            if (
              updates.secondaryAddress === null &&
              updates.roomNo === undefined &&
              lockedCustomer.secondaryAddress &&
              !lockedCustomer.roomNo
            ) {
              // Guard against legacy UI bug where empty roomNo caused secondaryAddress to be overwritten with null
              const recoveredRoom = String(lockedCustomer.secondaryAddress).replace(/^Room\s+/i, '').trim() || null;
              data.roomNo = recoveredRoom;
            } else {
              if (updates.roomNo !== undefined) {
                data.roomNo = updates.roomNo ? String(updates.roomNo).trim() : null;
              }
              if (updates.secondaryAddress !== undefined) {
                data.secondaryAddress = updates.secondaryAddress ? String(updates.secondaryAddress).trim() : null;
              }
              if (updates.roomNo !== undefined && updates.secondaryAddress === undefined) {
                data.secondaryAddress = data.roomNo ? `Room ${data.roomNo}` : null;
              } else if (updates.secondaryAddress !== undefined && updates.roomNo === undefined) {
                data.roomNo = data.secondaryAddress ? String(data.secondaryAddress).replace(/^Room\s+/i, '').trim() || null : null;
              }
            }
          }
          if (updates.dob !== undefined) data.dob = updates.dob;
          if (updates.taxId !== undefined) data.taxId = updates.taxId;
          if (updates.companyName !== undefined) data.companyName = updates.companyName;
          if (updates.vatType !== undefined) data.vatType = updates.vatType;
          if (updates.isFreeDelivery !== undefined) data.isFreeDelivery = Boolean(updates.isFreeDelivery);
          if (updates.corporateDeliveryFee !== undefined) {
            data.corporateDeliveryFee =
              updates.corporateDeliveryFee !== null &&
              updates.corporateDeliveryFee !== "" &&
              !Number.isNaN(Number(updates.corporateDeliveryFee))
                ? Math.max(0, Number(updates.corporateDeliveryFee))
                : null;
          }
          if (data.isCorporate === false) {
            data.isFreeDelivery = false;
            data.corporateDeliveryFee = null;
          }
          if (data.isFreeDelivery === true) {
            data.corporateDeliveryFee = null;
          }
          if (updates.corporateCommissionType !== undefined) data.corporateCommissionType = updates.corporateCommissionType;
          if (updates.corporatePickupCommission !== undefined) {
            data.corporatePickupCommission = updates.corporatePickupCommission != null ? Number(updates.corporatePickupCommission) : 0;
          }
          if (updates.corporateDeliveryCommission !== undefined) {
            data.corporateDeliveryCommission = updates.corporateDeliveryCommission != null ? Number(updates.corporateDeliveryCommission) : 0;
          }
          if (updates.corporateCommissionRatePerKm !== undefined) {
            data.corporateCommissionRatePerKm = updates.corporateCommissionRatePerKm != null ? Number(updates.corporateCommissionRatePerKm) : 0;
          }
          if (updates.brand !== undefined) data.brand = updates.brand;
          if (updates.nickName !== undefined) data.nickName = updates.nickName;
          if (updates.gender !== undefined) data.gender = updates.gender;
          if (updates.secondaryPhone !== undefined) data.secondaryPhone = updates.secondaryPhone;
          if (updates.isSecondaryWhatsapp !== undefined) data.isSecondaryWhatsapp = updates.isSecondaryWhatsapp;
          if (updates.isVerified !== undefined) data.isVerified = updates.isVerified;
          if (updates.verifiedVia !== undefined) data.verifiedVia = updates.verifiedVia;
          if (updates.sourceSystem !== undefined) data.sourceSystem = updates.sourceSystem;
          if (updates.passwordHash !== undefined) data.passwordHash = updates.passwordHash;
          if (updates.memberStartDate !== undefined) {
            data.memberStartDate = updates.memberStartDate ? new Date(updates.memberStartDate) : null;
          } else if (data.isMember && !lockedCustomer.memberStartDate && !lockedCustomer.isMember) {
            data.memberStartDate = new Date();
          }
          if (updates.memberExpiryDate !== undefined) {
            data.memberExpiryDate = updates.memberExpiryDate ? new Date(updates.memberExpiryDate) : null;
          } else if (data.isMember && !lockedCustomer.memberExpiryDate && data.memberStartDate) {
            const expStr = computeMembershipExpiryDate(data.memberStartDate);
            if (expStr) {
              data.memberExpiryDate = new Date(`${expStr}T23:59:59.999Z`);
            }
          }

          // 3. Compute effective field-level changes against lockedCustomer
          changes = {};
          for (const key of Object.keys(data)) {
            if (key === 'passwordHash' || key === 'forcePasswordReset' || key === 'updatedAt') continue;
            const oldVal = (lockedCustomer as any)[key];
            const newVal = data[key];
            if (!areCustomerFieldValuesEqual(key, oldVal, newVal)) {
              changes[key] = {
                from: oldVal,
                to: newVal,
              };
            }
          }

          // 4. Field-Level Optimistic Concurrency Control (OCC)
          // Atomic delta updates (creditBalanceDelta) always apply on top of the locked balance;
          // profile updates and explicit field edits check field-level conflicts against intervening ActivityLog entries.
          const checkTime = updates.expectedUpdatedAt || updates.updatedAt;
          if (checkTime && !isWalletDeltaUpdate) {
            const incomingTime = new Date(checkTime).getTime();
            const dbTime = new Date(lockedCustomer.updatedAt!).getTime();
            if (!isNaN(incomingTime) && dbTime > incomingTime + 1) {
              const incomingConflictFields = new Set<string>(Object.keys(changes));
              if (incomingConflictFields.size > 0) {
                const recentLogs = await tx.activityLog.findMany({
                  where: {
                    entityId: id,
                    entityType: 'customer',
                    action: { in: ['update', 'ADJUST', 'TOPUP'] },
                    createdAt: { gt: new Date(incomingTime) },
                  },
                  orderBy: { createdAt: 'asc' },
                });

                const interveningFields = new Set<string>();
                for (const log of recentLogs) {
                  if (log.action === 'ADJUST' || log.action === 'TOPUP') {
                    interveningFields.add('creditBalance');
                    continue;
                  }
                  if (!log.details) continue;
                  try {
                    const parsed = JSON.parse(log.details);
                    for (const k of Object.keys(parsed)) {
                      if (k !== 'customerName') {
                        interveningFields.add(k);
                      }
                    }
                  } catch {}
                }

                // Group related membership/tier fields and corporate commission fields
                const tierGroup = ['tier', 'isMember', 'isVIP', 'isCorporate', 'isFreeDelivery', 'corporateDeliveryFee', 'memberId', 'priceListId'];
                if (tierGroup.some((f) => interveningFields.has(f))) {
                  tierGroup.forEach((f) => interveningFields.add(f));
                }
                const commissionGroup = [
                  'corporateCommissionType',
                  'corporatePickupCommission',
                  'corporateDeliveryCommission',
                  'corporateCommissionRatePerKm',
                ];
                if (commissionGroup.some((f) => interveningFields.has(f))) {
                  commissionGroup.forEach((f) => interveningFields.add(f));
                }
                const addressCoordsGroup = ['defaultAddress', 'defaultLat', 'defaultLng'];
                if (addressCoordsGroup.some((f) => interveningFields.has(f))) {
                  addressCoordsGroup.forEach((f) => interveningFields.add(f));
                }

                let conflictingFields: string[] = [];
                if (recentLogs.length === 0) {
                  // Fallback when no ActivityLog exists (e.g. direct DB mutation in synthetic test):
                  // only flag conflict if caller passed checkConflict or if dbTime is >1s newer and no log explained it
                  if (updates.checkConflict || !updates.expectedUpdatedAt) {
                    conflictingFields = Array.from(incomingConflictFields);
                  }
                } else {
                  conflictingFields = Array.from(incomingConflictFields).filter((f) => interveningFields.has(f));
                }

                if (conflictingFields.length > 0) {
                  const readable = conflictingFields
                    .map((f) => CUSTOMER_FIELD_LABELS[f] || f)
                    .join(', ');
                  return {
                    earlyReturn: {
                      success: false,
                      isConflict: true,
                      conflictFields: conflictingFields,
                      latestCustomer: sanitizeCustomerRecord(lockedCustomer),
                      error: `409 Conflict: ข้อมูลลูกค้าช่อง [${readable}] ถูกอัปเดตโดยผู้ใช้อื่นไปแล้ว ระบบได้โหลดข้อมูลล่าสุดให้แล้ว กรุณาตรวจสอบแล้วกดบันทึกอีกครั้ง`,
                    },
                  };
                }
              }
            }
          }

          // 5. Smart Wallet Idempotency Guard (when updating wallet)
          if (isWalletUpdate) {
            const jobRefId = String(updates.walletRefId || updates.idempotencyKey || '').trim();
            if (jobRefId) {
              if (updates.walletRefType === 'job' || updates.walletTxType === 'DEDUCT') {
                // Smart Net-Deduction Idempotency Guard for Job payments:
                // Allows re-payment after Unlock Paid / Refund (when netDeducted <= 0 or latest tx is REFUND),
                // while still blocking rapid accidental double-clicks of the exact same deduction.
                const jobWalletTxs = await tx.walletTransaction.findMany({
                  where: {
                    customerId: id,
                    referenceId: jobRefId,
                    type: { in: ['DEDUCT', 'REFUND'] },
                    approvalStatus: { not: 'REJECTED' },
                  },
                  orderBy: { createdAt: 'desc' },
                });
                const totalDeducted = jobWalletTxs
                  .filter((t: any) => t.type === 'DEDUCT')
                  .reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0);
                const totalRefunded = jobWalletTxs
                  .filter((t: any) => t.type === 'REFUND')
                  .reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0);
                const netDeducted = Math.round((totalDeducted - totalRefunded) * 100) / 100;
                const latestTx = jobWalletTxs[0];
                const incomingAbsAmt = Math.abs(
                  updates.creditBalanceDelta !== undefined
                    ? Number(updates.creditBalanceDelta)
                    : Math.round(((data.creditBalance ?? lockedCustomer.creditBalance) - (lockedCustomer.creditBalance || 0)) * 100) / 100
                );
                const isRecentSameDeduct = Boolean(
                  latestTx &&
                  latestTx.type === 'DEDUCT' &&
                  Math.abs((Number(latestTx.amount) || 0) - incomingAbsAmt) < 0.01 &&
                  Date.now() - new Date(latestTx.createdAt).getTime() < 30000
                );
                const isSameIdempKey = Boolean(
                  updates.idempotencyKey &&
                  updates.idempotencyKey !== updates.walletRefId &&
                  jobWalletTxs.some((t: any) => t.type === 'DEDUCT' && t.reason?.includes(`[Key:${updates.idempotencyKey}]`))
                );
                if (netDeducted > 0 && (isRecentSameDeduct || isSameIdempKey)) {
                  console.warn(`[WalletIdempotency] Duplicate job wallet deduction ignored for job: ${jobRefId}`);
                  return { savedCust: lockedCustomer, skippedDuplicateWallet: true };
                }
              } else {
                const existingWalletTx = await tx.walletTransaction.findFirst({
                  where: {
                    customerId: id,
                    referenceId: jobRefId,
                    approvalStatus: { not: 'REJECTED' },
                  },
                });
                if (existingWalletTx) {
                  console.warn(`[WalletIdempotency] Duplicate wallet adjustment ignored for reference: ${jobRefId}`);
                  return { savedCust: lockedCustomer, skippedDuplicateWallet: true };
                }
              }
            }
          }

          // Ensure updatedAt strictly advances so concurrent OCC checks have distinct timestamps
          if (Object.keys(data).length > 0) {
            data.updatedAt = new Date(Math.max(Date.now(), new Date(lockedCustomer.updatedAt).getTime() + 2));
          }

          const savedCust = Object.keys(data).length > 0
            ? await tx.customer.update({
                where: { id },
                data,
                include: {
                  addresses: {
                    orderBy: { isPrimary: 'desc' },
                  },
                },
              })
            : lockedCustomer;

          // 6. Write ActivityLog & WalletTransaction atomically inside the same transaction
          if (Object.keys(changes).length > 0) {
            const logTimestamp = savedCust.updatedAt || new Date();
            if (changes.creditBalance && !updates.skipAdjustLog && updates.actionSource !== 'topup') {
              const diff = updates.creditBalanceDelta !== undefined
                ? Number(updates.creditBalanceDelta)
                : Math.round((balAfter - balBefore) * 100) / 100;
              if (Math.abs(diff) > 0.0001) {
                const isAdd = diff >= 0;
                await tx.activityLog.create({
                  data: {
                    entityId: id,
                    entityType: 'customer',
                    action: 'ADJUST',
                    details: JSON.stringify({
                      customerName: lockedCustomer.name,
                      adjustMode: isAdd ? 'add' : 'deduct',
                      adjustAmount: Math.abs(diff),
                      balanceBefore: balBefore,
                      balanceAfter: balAfter,
                      reason: updates.adjustReason || updates.reason || null,
                    }),
                    userId: updates.actorId || null,
                    userName: updates.actorName || null,
                    createdAt: logTimestamp,
                  },
                });
                console.log(`[ActivityLog] Adjusted wallet for customer ${id} (${lockedCustomer.name}): ฿${balBefore} → ฿${balAfter}`);

                if (!updates.skipWalletTx) {
                  const txType = updates.walletTxType || (isAdd ? 'ADJUST_ADD' : 'ADJUST_DEDUCT');
                  const refType = updates.walletRefType || (txType === 'DEDUCT' ? 'job' : 'manual');
                  await tx.walletTransaction.create({
                    data: {
                      customerId: id,
                      customerName: lockedCustomer.name,
                      type: txType,
                      amount: Math.abs(diff),
                      direction: isAdd ? 'CREDIT' : 'DEBIT',
                      balanceBefore: balBefore,
                      balanceAfter: balAfter,
                      reason: updates.adjustReason || updates.reason || null,
                      referenceId: updates.walletRefId || updates.idempotencyKey || null,
                      referenceType: refType,
                      createdById: updates.actorId || null,
                      createdByName: updates.actorName || (txType === 'DEDUCT' ? 'POS' : 'Admin'),
                      branchId: updates.branchId || null,
                      approvalStatus: 'PENDING',
                    },
                  });
                }
              }
            }

            const otherKeys = Object.keys(changes).filter((k) => k !== 'creditBalance' && k !== 'customerName');
            if (otherKeys.length > 0) {
              const profileChangesPayload = {
                ...changes,
                customerName: lockedCustomer.name,
              };
              await tx.activityLog.create({
                data: {
                  entityId: id,
                  entityType: 'customer',
                  action: 'update',
                  details: JSON.stringify(profileChangesPayload),
                  userId: updates.actorId || null,
                  userName: updates.actorName || null,
                  createdAt: logTimestamp,
                },
              });
              console.log(`[ActivityLog] Updated customer ${id} (${lockedCustomer.name}):`, JSON.stringify(profileChangesPayload));
            }
          }

          return { savedCust };
        });

        if (txResult.earlyReturn) {
          return txResult.earlyReturn;
        }
        updatedCustomer = txResult.savedCust;
      } catch (dbErr: any) {
        if (dbErr?.code === 'P2002') {
          const target = dbErr?.meta?.target;
          if (Array.isArray(target) && target.includes('memberId')) {
            return { success: false, error: "เลขสมาชิกนี้มีผู้ใช้งานแล้วในระบบ กรุณาใช้เลขอื่น" };
          }
          return { success: false, error: "ข้อมูลซ้ำกับรายการอื่นในระบบ (Unique constraint failed)" };
        }
        throw dbErr;
      }

      const cleanNewRoom = (data.roomNo || (data.secondaryAddress ? data.secondaryAddress.replace(/^Room\s*/i, '') : '') || '').trim();
      const sanitizedUpdated = primeCustomerCache(updatedCustomer) || sanitizeCustomerRecord(updatedCustomer);
      if (changes.lineId) {
        const nextLineIdVal = updatedCustomer.lineId || null;
        const custMeta = { name: updatedCustomer.name, phone: updatedCustomer.phone || null };
        schedulePostCommitTask(async () => {
          const { syncLineContactsForCustomerLineIdChange } = await import('@/lib/line-internal');
          await syncLineContactsForCustomerLineIdChange(id, nextLineIdVal, custMeta);
        });
      }
      await publishOrderEvent({
        type: 'customer.updated',
        customerId: id,
        customer: updatedCustomer,
        updatedAt: updatedCustomer.updatedAt || new Date(),
        action: 'customer_update',
        actorId: updates.actorId,
        actorName: updates.actorName,
      });

      // Run active-job room & CRM remark propagation asynchronously after returning saved customer
      if (
        (cleanNewRoom && (changes.roomNo !== undefined || changes.secondaryAddress !== undefined)) ||
        changes.remark !== undefined
      ) {
        const actorIdCopy = updates.actorId;
        const actorNameCopy = updates.actorName;
        const remarkCopy = updates.remark;
        const hasRoomChange = Boolean(cleanNewRoom && (changes.roomNo !== undefined || changes.secondaryAddress !== undefined));
        const hasRemarkChange = changes.remark !== undefined;

        schedulePostCommitTask(async () => {
          if (hasRoomChange) {
            try {
              const [activeJobs, shops] = await Promise.all([
                prisma.job.findMany({
                  where: {
                    customerId: id,
                    status: { in: ['tba', 'pending', 'pickup', 'billing', 'delivery'] },
                  },
                  select: { id: true, pickupLocation: true, dropoffLocation: true },
                }),
                prisma.shopLocation.findMany({ select: { name: true, address: true } }),
              ]);

              await Promise.all(
                activeJobs.map(async (aj) => {
                  const jobDataUpdate: { pickupLocation?: string; dropoffLocation?: string } = {};
                  const isShopDropoff =
                    shops.some((s) => s.address === aj.dropoffLocation || s.name === aj.dropoffLocation) ||
                    Boolean(aj.dropoffLocation && aj.dropoffLocation.includes('POS Counter'));
                  if (
                    !isShopDropoff &&
                    aj.dropoffLocation &&
                    !/\b(room|ห้อง|#)\s*\w+/i.test(aj.dropoffLocation) &&
                    !/\(Room\s*.*?\)/i.test(aj.dropoffLocation)
                  ) {
                    jobDataUpdate.dropoffLocation = `${aj.dropoffLocation} (Room ${cleanNewRoom})`;
                  }

                  const isShopPickup =
                    shops.some((s) => s.address === aj.pickupLocation || s.name === aj.pickupLocation) ||
                    Boolean(aj.pickupLocation && aj.pickupLocation.includes('POS Counter'));
                  if (
                    !isShopPickup &&
                    aj.pickupLocation &&
                    !/\b(room|ห้อง|#)\s*\w+/i.test(aj.pickupLocation) &&
                    !/\(Room\s*.*?\)/i.test(aj.pickupLocation)
                  ) {
                    jobDataUpdate.pickupLocation = `${aj.pickupLocation} (Room ${cleanNewRoom})`;
                  }

                  if (Object.keys(jobDataUpdate).length > 0) {
                    const syncedJob = await prisma.job.update({
                      where: { id: aj.id },
                      data: jobDataUpdate,
                    });
                    await publishOrderEvent({
                      type: 'job.updated',
                      job: syncedJob,
                      action: 'customer_room_sync',
                      changedFields: Object.keys(jobDataUpdate),
                      actorId: actorIdCopy,
                      actorName: actorNameCopy,
                    });
                  }
                })
              );
            } catch (jobSyncErr) {
              console.error('[Customer Room Update] Failed to sync room to active jobs:', jobSyncErr);
            }
          }

          if (hasRemarkChange) {
            try {
              const activeJobs = await prisma.job.findMany({
                where: {
                  customerId: id,
                  status: { in: ['pending', 'accepted', 'pickup', 'active', 'delivery', 'picked_up'] },
                },
              });

              await Promise.all(
                activeJobs.map(async (job) => {
                  let notes: any[] = [];
                  let payments: any[] = [];
                  let isStructured = false;

                  if (job.adminNotesJson) {
                    try {
                      const parsed = JSON.parse(job.adminNotesJson);
                      if (parsed && typeof parsed === 'object') {
                        if (Array.isArray(parsed.notes) || Array.isArray(parsed.payments)) {
                          isStructured = true;
                          notes = Array.isArray(parsed.notes) ? [...parsed.notes] : [];
                          payments = Array.isArray(parsed.payments) ? [...parsed.payments] : [];
                        } else if (Array.isArray(parsed)) {
                          notes = [...parsed];
                        }
                      }
                    } catch {
                      notes = [];
                    }
                  }

                  notes.push({
                    userId: 'system',
                    userName: 'System (CRM)',
                    text: `CRM Remark: ${remarkCopy ? remarkCopy : '(Cleared)'}`,
                    timestamp: new Date().toISOString(),
                  });

                  const updatedJson =
                    isStructured || payments.length > 0
                      ? JSON.stringify({ payments, notes })
                      : JSON.stringify(notes);

                  const syncedJob = await prisma.job.update({
                    where: { id: job.id },
                    data: { adminNotesJson: updatedJson },
                  });
                  await publishOrderEvent({
                    type: 'job.updated',
                    job: syncedJob,
                    action: 'customer_remark_sync',
                    changedFields: ['adminNotesJson'],
                    actorId: actorIdCopy,
                    actorName: actorNameCopy,
                  });
                })
              );
            } catch (remErr) {
              console.error('[Customer Remark Update] Failed to sync remark to active jobs:', remErr);
            }
          }
        });
      }

      return { success: true, customer: sanitizedUpdated };
    });
  } catch (err: any) {
    console.error("[updateCustomerAction Error]:", err);
    if (err?.code === 'P2002') {
      const target = err?.meta?.target;
      if (Array.isArray(target) && target.includes('memberId')) {
        return { success: false, error: "เลขสมาชิกนี้มีผู้ใช้งานแล้วในระบบ กรุณาใช้เลขอื่น" };
      }
      return { success: false, error: "ข้อมูลซ้ำกับรายการอื่นในระบบ (Unique constraint failed)" };
    }
    return { success: false, error: err?.message || "เกิดข้อผิดพลาดในการบันทึกข้อมูลลูกค้า" };
  }
}

export async function deleteCustomerAction(id: string, actorId?: string, actorName?: string) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
  actorId = authUser.id;
  actorName = authUser.name || authUser.email;
  const targetCustomer = await prisma.customer.findUnique({ where: { id }, select: { id: true, branchId: true } });
  if (!targetCustomer) {
    throw new Error("Customer not found");
  }
  if (!(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
    throw new Error("Forbidden: You do not have access to customer records in this branch");
  }
  const jobsCount = await prisma.job.count({ where: { customerId: id } });
  if (jobsCount > 0) {
    throw new Error(`Cannot delete customer: they have ${jobsCount} historical job(s).`);
  }
  const deleted = await prisma.customer.delete({ where: { id } });
  try {
    await prisma.activityLog.create({
      data: {
        entityId: id,
        entityType: 'customer',
        action: 'delete',
        details: JSON.stringify({
          name: deleted.name,
          phone: deleted.phone,
          memberId: deleted.memberId,
        }),
        userId: actorId || null,
        userName: actorName || null,
      }
    });
    console.log(`[ActivityLog] Deleted customer ${id} (${deleted.name}) by ${actorName || 'Unknown'}`);
  } catch (err: any) {
    console.error("Failed to write ActivityLog on customer delete:", err.message);
  }
  removeCustomerFromCache(id);
  return deleted;
}

export async function mergeCustomerAction(data: {
  primaryCustomerId: string;
  duplicateCustomerId: string;
  actorId?: string;
  actorName?: string;
  actorRole?: string;
}): Promise<{
  success: boolean;
  error?: string;
  transferredJobsCount?: number;
  transferredWalletAmount?: number;
  transferredAddressesCount?: number;
  updatedCustomer?: any;
}> {
  try {
    // 1. Permission check: strictly admin / superadmin only via server-verified session
    const authUser = await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
    data.actorId = authUser.id;
    data.actorName = authUser.name || authUser.email;
    data.actorRole = authUser.role;

    if (!data.primaryCustomerId || !data.duplicateCustomerId) {
      throw new Error("ต้องระบุบัญชีหลักและบัญชีที่จะรวม");
    }

    if (data.primaryCustomerId === data.duplicateCustomerId) {
      throw new Error("ไม่สามารถรวมบัญชีตัวเองได้");
    }

    const mergeResult = await prisma.$transaction(async (tx) => {
      const sortedMergeIds = [data.primaryCustomerId, data.duplicateCustomerId].sort();
      for (const cid of sortedMergeIds) {
        await lockCustomerRowForWallet(tx, cid);
      }
      const [primary, duplicate] = await Promise.all([
        tx.customer.findUnique({
          where: { id: data.primaryCustomerId },
          include: { addresses: true }
        }),
        tx.customer.findUnique({
          where: { id: data.duplicateCustomerId },
          include: { addresses: true }
        })
      ]);

      if (!primary) throw new Error("ไม่พบบัญชีหลักในระบบ");
      if (!duplicate) throw new Error("ไม่พบบัญชีที่จะรวมในระบบ");

      // 2. Transfer Jobs
      const jobUpdateRes = await tx.job.updateMany({
        where: { customerId: duplicate.id },
        data: { customerId: primary.id }
      });
      const transferredJobsCount = jobUpdateRes.count;

      // 3. Transfer Wallet Balance
      let transferredWalletAmount = 0;
      let newPrimaryBalance = primary.creditBalance || 0;
      const dupBalance = duplicate.creditBalance || 0;

      if (dupBalance > 0) {
        transferredWalletAmount = Math.round(dupBalance * 100) / 100;
        newPrimaryBalance = Math.round((newPrimaryBalance + transferredWalletAmount) * 100) / 100;

        // Record on Primary
        await tx.walletTransaction.create({
          data: {
            customerId: primary.id,
            customerName: primary.name,
            type: "ADJUST_ADD",
            amount: transferredWalletAmount,
            direction: "CREDIT",
            balanceBefore: primary.creditBalance || 0,
            balanceAfter: newPrimaryBalance,
            referenceId: duplicate.id,
            referenceType: "merge",
            reason: `โอนย้ายยอดเงินคงเหลือจากการรวมบัญชีลูกค้า ${duplicate.name} (${duplicate.phone || duplicate.id})`,
            approvalStatus: "APPROVED",
            approvedById: data.actorId || undefined,
            approvedByName: data.actorName || "Admin",
            approvedAt: new Date(),
            createdById: data.actorId || undefined,
            createdByName: data.actorName || "Admin",
          }
        });

        // Record on Duplicate
        await tx.walletTransaction.create({
          data: {
            customerId: duplicate.id,
            customerName: duplicate.name,
            type: "ADJUST_DEDUCT",
            amount: transferredWalletAmount,
            direction: "DEBIT",
            balanceBefore: dupBalance,
            balanceAfter: 0,
            referenceId: primary.id,
            referenceType: "merge",
            reason: `โอนยอดเงินไปยังบัญชีหลัก ${primary.name} (${primary.phone || primary.id})`,
            approvalStatus: "APPROVED",
            approvedById: data.actorId || undefined,
            approvedByName: data.actorName || "Admin",
            approvedAt: new Date(),
            createdById: data.actorId || undefined,
            createdByName: data.actorName || "Admin",
          }
        });
      }

      // Update any previous wallet transactions of duplicate to point to primary
      await tx.walletTransaction.updateMany({
        where: { customerId: duplicate.id },
        data: { customerId: primary.id }
      });

      // 4. Transfer Customer Addresses
      let transferredAddressesCount = 0;
      const primaryAddressesNormalized = new Set(
        (primary.addresses || []).map(a => (a.address || "").trim().toLowerCase())
      );

      const addressOps: Promise<any>[] = [];
      for (const dupAddr of (duplicate.addresses || [])) {
        const norm = (dupAddr.address || "").trim().toLowerCase();
        if (norm && primaryAddressesNormalized.has(norm)) {
          // If address already exists in primary, delete the duplicate address
          addressOps.push(tx.customerAddress.delete({ where: { id: dupAddr.id } }));
        } else {
          // Transfer to primary as secondary address
          addressOps.push(tx.customerAddress.update({
            where: { id: dupAddr.id },
            data: { customerId: primary.id, isPrimary: false }
          }));
          if (norm) primaryAddressesNormalized.add(norm);
          transferredAddressesCount++;
        }
      }
      if (addressOps.length > 0) {
        await Promise.all(addressOps);
      }

      // 5. Transfer Bookings & Transactions (external web) concurrently
      await Promise.all([
        tx.booking.updateMany({
          where: { memberId: duplicate.id },
          data: { memberId: primary.id }
        }),
        tx.transaction.updateMany({
          where: { memberId: duplicate.id },
          data: { memberId: primary.id }
        })
      ]);

      // 6. Merge profile fields into Primary
      const updateData: any = {};
      if (newPrimaryBalance !== (primary.creditBalance || 0)) {
        updateData.creditBalance = newPrimaryBalance;
      }

      // Keep foreign or secondary phone if primary doesn't have one
      if (!primary.secondaryPhone && duplicate.secondaryPhone) {
        updateData.secondaryPhone = duplicate.secondaryPhone;
        updateData.isSecondaryWhatsapp = duplicate.isSecondaryWhatsapp;
      } else if (!primary.secondaryPhone && duplicate.phone && duplicate.phone !== primary.phone && duplicate.phone !== "-") {
        updateData.secondaryPhone = duplicate.phone;
        updateData.isSecondaryWhatsapp = duplicate.isWhatsapp;
      }

      // If primary phone is dummy/empty and duplicate has a valid phone
      if ((!primary.phone || primary.phone === "-" || primary.phone === "0000000000") && duplicate.phone && duplicate.phone !== "-") {
        updateData.phone = duplicate.phone;
      }
      if (!primary.whatsappId && duplicate.whatsappId) {
        updateData.whatsappId = duplicate.whatsappId;
      }
      if (!primary.lineId && duplicate.lineId) {
        updateData.lineId = duplicate.lineId;
      }

      // Upgrade member status if duplicate has higher tier
      if (duplicate.isVIP && !primary.isVIP) {
        updateData.isVIP = true;
        updateData.tier = "vip";
      } else if (duplicate.isMember && !primary.isMember) {
        updateData.isMember = true;
        updateData.tier = "member";
        if (duplicate.memberId && !primary.memberId) updateData.memberId = duplicate.memberId;
        if (duplicate.memberStartDate && !primary.memberStartDate) updateData.memberStartDate = duplicate.memberStartDate;
        if (duplicate.memberExpiryDate && !primary.memberExpiryDate) updateData.memberExpiryDate = duplicate.memberExpiryDate;
      }

      // Merge remarks
      if (duplicate.remark && duplicate.remark.trim()) {
        const existing = primary.remark ? primary.remark.trim() : "";
        updateData.remark = existing
          ? `${existing}\n[Merged from ${duplicate.name}]: ${duplicate.remark.trim()}`
          : `[Merged from ${duplicate.name}]: ${duplicate.remark.trim()}`;
      }

      let updatedCustomer = primary;
      if (Object.keys(updateData).length > 0) {
        updatedCustomer = await tx.customer.update({
          where: { id: primary.id },
          data: updateData,
          include: { addresses: true }
        });
      }

      // 7. Delete the duplicate customer record safely
      await tx.customer.delete({ where: { id: duplicate.id } });

      // 8. Log activity
      await tx.activityLog.create({
        data: {
          entityId: primary.id,
          entityType: "Customer",
          action: "MERGE_CUSTOMER",
          details: `Merged duplicate customer "${duplicate.name}" (${duplicate.phone || "-"}, ID: ${duplicate.id}) into "${primary.name}" (${primary.phone || "-"}, ID: ${primary.id}). Transferred ${transferredJobsCount} jobs, ฿${transferredWalletAmount} wallet balance, ${transferredAddressesCount} addresses.`,
          userId: data.actorId || "system",
          userName: data.actorName || "Admin",
        }
      });

      return {
        success: true,
        transferredJobsCount,
        transferredWalletAmount,
        transferredAddressesCount,
        updatedCustomer,
      };
    }, {
      maxWait: 15000,
      timeout: 60000,
    });
    invalidateDbCache('all');
    await publishOrderEvent({
      type: 'customer.updated',
      customerId: data.primaryCustomerId,
      updatedAt: new Date(),
      action: 'customer_merged',
      actorId: data.actorId,
      actorName: data.actorName,
    });
    return mergeResult;
  } catch (err: any) {
    console.error("[mergeCustomerAction] Error:", err);
    return {
      success: false,
      error: err?.message || "เกิดข้อผิดพลาดในการรวมบัญชีลูกค้า",
    };
  }
}

export async function batchMergeObviousDuplicatesAction(data: {
  actorId?: string;
  actorName?: string;
  actorRole?: string;
}): Promise<{
  success: boolean;
  mergedCount: number;
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
    data.actorId = authUser.id;
    data.actorName = authUser.name || authUser.email;
    data.actorRole = authUser.role;

    const allCustomers = await prisma.customer.findMany({
      orderBy: { createdAt: "asc" }
    });

    // Group by normalized phone
    const phoneMap = new Map<string, typeof allCustomers>();
    for (const c of allCustomers) {
      const norm = normalizePhone(c.phone);
      if (norm && norm.length >= 8 && norm !== "0000000000") {
        const list = phoneMap.get(norm) || [];
        list.push(c);
        phoneMap.set(norm, list);
      }
    }

    let mergedCount = 0;
    for (const [_, list] of phoneMap.entries()) {
      if (list.length === 2) {
        const [c1, c2] = list;
        const normName1 = (c1.name || "").trim().toUpperCase();
        const normName2 = (c2.name || "").trim().toUpperCase();
        const tDiff = Math.abs(new Date(c1.createdAt).getTime() - new Date(c2.createdAt).getTime());

        // Identical name and created within 60s
        if (normName1 === normName2 && tDiff <= 60000) {
          // Check jobs for both
          const [j1Count, j2Count] = await Promise.all([
            prisma.job.count({ where: { customerId: c1.id } }),
            prisma.job.count({ where: { customerId: c2.id } })
          ]);

          // Pick primary: one with jobs or wallet or older
          let primaryId = c1.id;
          let dupId = c2.id;
          if (j2Count > 0 && j1Count === 0) {
            primaryId = c2.id;
            dupId = c1.id;
          } else if ((c2.creditBalance || 0) > 0 && (c1.creditBalance || 0) === 0) {
            primaryId = c2.id;
            dupId = c1.id;
          }

          const res = await mergeCustomerAction({
            primaryCustomerId: primaryId,
            duplicateCustomerId: dupId,
            actorId: data.actorId,
            actorName: data.actorName,
            actorRole: "admin",
          });

          if (res.success) {
            mergedCount++;
          }
        }
      }
    }

    return {
      success: true,
      mergedCount,
    };
  } catch (err: any) {
    console.error("[batchMergeObviousDuplicatesAction] Error:", err);
    return {
      success: false,
      mergedCount: 0,
      error: err?.message || "เกิดข้อผิดพลาดในการรวมบัญชีอัตโนมัติ",
    };
  }
}


export async function addCustomerAddressAction(customerId: string, addressData: {
  label: string;
  placeName?: string;
  address: string;
  roomNumber?: string;
  district?: string;
  province?: string;
  postalCode?: string;
  googleMapsUrl?: string;
  leaveWithJuristic?: boolean;
  deliveryNote?: string;
  isPrimary?: boolean;
}) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  if (!customerId) {
    throw new Error("Customer ID is required");
  }
  const targetCustomer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { id: true, branchId: true },
  });
  if (!targetCustomer) {
    throw new Error("Customer not found");
  }
  if (!(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
    throw new Error("Forbidden: You do not have access to customer records in this branch");
  }
  const created = await prisma.$transaction(async (tx) => {
    if (addressData.isPrimary) {
      await tx.customerAddress.updateMany({
        where: { customerId, isPrimary: true },
        data: { isPrimary: false }
      });
    }
    const addr = await tx.customerAddress.create({
      data: {
        customerId,
        label: addressData.label || 'Home Condo',
        placeName: addressData.placeName || null,
        address: addressData.address || addressData.placeName || '',
        roomNumber: addressData.roomNumber || null,
        district: addressData.district || 'Bangkok',
        province: addressData.province || 'Bangkok',
        postalCode: addressData.postalCode || null,
        googleMapsUrl: addressData.googleMapsUrl || null,
        leaveWithJuristic: addressData.leaveWithJuristic ?? true,
        deliveryNote: addressData.deliveryNote || null,
        isPrimary: Boolean(addressData.isPrimary)
      }
    });

    if (addressData.isPrimary) {
      const updatedCust = await tx.customer.update({
        where: { id: customerId },
        data: { defaultAddress: addressData.address }
      });
      await tx.activityLog.create({
        data: {
          entityId: customerId,
          entityType: 'customer',
          action: 'update',
          details: JSON.stringify({ defaultAddress: { to: addressData.address } }),
          userId: authUser?.id || null,
          userName: authUser?.name || authUser?.email || null,
          createdAt: updatedCust.updatedAt,
        }
      });
    }

    return addr;
  });

  const freshCustAfterCreate = await prisma.customer.findUnique({
    where: { id: customerId },
    include: { addresses: { orderBy: { isPrimary: 'desc' } } },
  });
  if (freshCustAfterCreate) primeCustomerCache(freshCustAfterCreate);
  return created;
}

export async function deleteCustomerAddressAction(addressId: string, customerId: string) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  if (!addressId) {
    throw new Error("Address ID is required");
  }
  const address = await prisma.customerAddress.findUnique({
    where: { id: addressId },
    include: {
      customer: {
        select: { id: true, branchId: true },
      },
    },
  });
  if (!address || !address.customer) {
    throw new Error("Address not found");
  }
  if (customerId && address.customerId !== customerId) {
    throw new Error("Forbidden: Address does not belong to the specified customer");
  }
  if (!(await canAccessCustomerOrLinkedJob(authUser, address.customer.id, address.customer.branchId))) {
    throw new Error("Forbidden: You do not have access to customer records in this branch");
  }
  await prisma.customerAddress.delete({
    where: { id: addressId }
  });
  const freshCustAfterDelete = await prisma.customer.findUnique({
    where: { id: address.customerId },
    include: { addresses: { orderBy: { isPrimary: 'desc' } } },
  });
  if (freshCustAfterDelete) primeCustomerCache(freshCustAfterDelete);
  return { success: true };
}

export async function setPrimaryCustomerAddressAction(customerId: string, addressId: string) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  if (!customerId || !addressId) {
    throw new Error("Customer ID and Address ID are required");
  }
  const address = await prisma.customerAddress.findUnique({
    where: { id: addressId },
    include: {
      customer: {
        select: { id: true, branchId: true },
      },
    },
  });
  if (!address || !address.customer) {
    throw new Error("Address not found");
  }
  if (address.customerId !== customerId) {
    throw new Error("Forbidden: Address does not belong to the specified customer");
  }
  if (!(await canAccessCustomerOrLinkedJob(authUser, address.customer.id, address.customer.branchId))) {
    throw new Error("Forbidden: You do not have access to customer records in this branch");
  }
  const updated = await prisma.$transaction(async (tx) => {
    await tx.customerAddress.updateMany({
      where: { customerId, isPrimary: true },
      data: { isPrimary: false }
    });
    const addr = await tx.customerAddress.update({
      where: { id: addressId },
      data: { isPrimary: true }
    });
    const updatedCust = await tx.customer.update({
      where: { id: customerId },
      data: { defaultAddress: addr.address }
    });
    await tx.activityLog.create({
      data: {
        entityId: customerId,
        entityType: 'customer',
        action: 'update',
        details: JSON.stringify({ defaultAddress: { to: addr.address } }),
        userId: authUser?.id || null,
        userName: authUser?.name || authUser?.email || null,
        createdAt: updatedCust.updatedAt,
      }
    });
    return addr;
  });
  const freshCustAfterPrimary = await prisma.customer.findUnique({
    where: { id: customerId },
    include: { addresses: { orderBy: { isPrimary: 'desc' } } },
  });
  if (freshCustAfterPrimary) primeCustomerCache(freshCustAfterPrimary);
  return updated;
}

const recentJobCreationsByRequestId = new Map<string, { promise: Promise<any>; createdAt: number }>();

async function validateWinterBeddingPromoForJob(
  tx: any,
  params: {
    items?: any[] | null;
    customerId?: string | null;
    customerPhone?: string | null;
    customerName?: string | null;
    paymentChannel?: string | null;
    isPaid?: boolean;
    isShopPaid?: boolean;
    excludeJobId?: string | null;
  }
) {
  if (!Array.isArray(params.items) || !cartHasWinterBeddingPromo(params.items)) return;

  const promoItems = params.items.filter(isWinterBeddingPromoItem);
  const totalQty = promoItems.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);
  if (totalQty > 1) {
    throw new Error("โปรโมชั่น Winter Bedding Set ฿899 จำกัด 1 สิทธิ์ (1 เซ็ต) ต่อลูกค้าตลอดรายการ");
  }

  if (
    (params.isPaid || params.isShopPaid) &&
    params.paymentChannel &&
    params.paymentChannel.toLowerCase().includes("deduct member")
  ) {
    throw new Error("โปรโมชั่น Winter Bedding Set ฿899 ชำระได้เฉพาะเงินสด / โอนเงิน / บัตรเครดิต เท่านั้น (ห้ามหักเครดิต Member)");
  }

  const orConditions: any[] = [];
  if (params.customerId) {
    orConditions.push({ customerId: params.customerId });
  }
  const cleanPhone = String(params.customerPhone || "").replace(/\D/g, "");
  if (cleanPhone.length >= 8) {
    orConditions.push({ customerPhone: { contains: cleanPhone.slice(-8) } });
  }
  if (orConditions.length === 0 && params.customerName?.trim()) {
    orConditions.push({ customerName: { equals: params.customerName.trim(), mode: "insensitive" } });
  }

  if (orConditions.length > 0) {
    const priorPromoJob = await tx.job.findFirst({
      where: {
        status: { not: "cancel" },
        ...(params.excludeJobId ? { id: { not: params.excludeJobId } } : {}),
        itemsJson: { contains: WINTER_BEDDING_PROMO_SERVICE_ID },
        OR: orConditions,
      },
      select: { id: true },
    });
    if (priorPromoJob) {
      throw new Error(`ลูกค้าท่านนี้ใช้สิทธิ์ Winter Bedding Set ฿899 ครบ 1 ครั้งแล้ว (ออเดอร์ #${priorPromoJob.id})`);
    }
  }
}

export async function addJobAction(data: any) {
  const returnErrorObject = Boolean(data && data.__returnErrorObject);
  if (data && '__returnErrorObject' in data) {
    delete data.__returnErrorObject;
  }
  try {
    return await addJobActionInternal(data);
  } catch (err: any) {
    if (returnErrorObject) {
      return {
        __actionError: true,
        error: err?.message || 'เกิดข้อผิดพลาดในการสร้างงานใหม่',
      } as any;
    }
    throw err;
  }
}

async function addJobActionInternal(data: any) {
  const authUser = await assertServerActionAuthorized({
    requireWrite: true,
    forbidRoles: ['rider'],
    targetBranchId: data?.branchId || null,
  });
  data.actorId = authUser.id;
  data.actorName = authUser.name || authUser.email;

  const clientRequestId = typeof data?.clientRequestId === 'string' && data.clientRequestId.trim()
    ? `${authUser.id}:${data.clientRequestId.trim()}`
    : null;

  if (clientRequestId) {
    const now = Date.now();
    for (const [k, v] of recentJobCreationsByRequestId.entries()) {
      if (now - v.createdAt > 60000) recentJobCreationsByRequestId.delete(k);
    }
    const existingCreation = recentJobCreationsByRequestId.get(clientRequestId);
    if (existingCreation) {
      console.log(`[addJobAction] Idempotent replay for clientRequestId=${clientRequestId}`);
      return existingCreation.promise;
    }
  }

  const toValidDateOrUndefined = (v: any): Date | undefined => {
    if (!v) return undefined;
    const d = v instanceof Date ? v : new Date(v);
    return isNaN(d.getTime()) ? undefined : d;
  };

  const runCreate = async () => {
    const year = new Date().getFullYear().toString(); // 4-digit year, auto-changes each year
    const isTestDb = Boolean(
      process.env.DATABASE_URL?.includes('/tls_test') ||
        process.env.DIRECT_URL?.includes('/tls_test') ||
        process.env.APP_ENV === 'test'
    );
    const prefix = isTestDb ? `T${year}` : year;
    const needsSequentialId = !data.id || String(data.id).startsWith('JOB-');

    let autoLinkedCustomer: any = null;
    let autoCreatedCustomer = false;
    let parsedContactMeta: {
      contactChannel: string | null;
      customerLineId: string | null;
      customerWhatsappId: string | null;
    } = {
      contactChannel: null,
      customerLineId: null,
      customerWhatsappId: null,
    };

    const createdJob = await prisma.$transaction(async (tx) => {
      let jobId = data.id;
      if (needsSequentialId) {
        const seqLockKey = `job_seq:${prefix}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${seqLockKey}))`;

        // DB-level 90-second duplicate-order guard (survives multi-instance Cloud Run & client timeout retries):
        // If the exact same staff member already created a non-cancelled order for the exact same customer,
        // exact same pickupLocation (including Room #), and same totalAmount within the last 90s,
        // return the existing order instead of creating a double entry!
        const dedupeCustomerName = typeof data.customerName === 'string' ? data.customerName.trim() : '';
        const dedupePickupLoc = typeof data.pickupLocation === 'string' ? data.pickupLocation.trim() : '';
        const dedupeCreatedBy = (data.createdBy || data.actorName || '').trim();
        const dedupeAmount = Number(data.totalAmount ?? 0);
        if (dedupeCustomerName && dedupePickupLoc && dedupeCreatedBy) {
          const ninetySecAgo = new Date(Date.now() - 90_000);
          const recentDup = await tx.job.findFirst({
            where: {
              createdAt: { gte: ninetySecAgo },
              status: { not: 'cancel' },
              ...(data.customerId ? { customerId: data.customerId } : { customerName: dedupeCustomerName }),
              pickupLocation: dedupePickupLoc,
              createdBy: dedupeCreatedBy,
            },
            orderBy: { createdAt: 'desc' },
          });
          if (recentDup && Math.abs(Number(recentDup.totalAmount ?? 0) - dedupeAmount) < 0.01) {
            console.warn(
              `[addJobAction] Prevented duplicate order for ${dedupeCustomerName} (${dedupePickupLoc}) by ${dedupeCreatedBy}; returning existing #${recentDup.id}`
            );
            return recentDup;
          }
        }

        const latestJob = await tx.job.findFirst({
          where: { id: { startsWith: prefix } },
          orderBy: { id: 'desc' },
        });

        if (latestJob) {
          const numericPart = latestJob.id.replace(/^T/, '').substring(4);
          const lastNum = parseInt(numericPart, 10);
          if (!isNaN(lastNum)) {
            jobId = `${prefix}${(lastNum + 1).toString().padStart(6, '0')}`;
          } else {
            jobId = `${prefix}000001`;
          }
        } else {
          jobId = `${prefix}000001`;
        }
      }

      const shouldAutoProforma = Boolean(
        (data as any).autoAssignProforma ||
        (data.isShopPaid && Array.isArray(data.items) && data.items.length > 0)
      );
      const resolvedProformaNumber =
        (data.proformaNumber && data.proformaNumber !== 'DRAFT' ? data.proformaNumber : null) ||
        ((data as any).proformaReceiptNumber && (data as any).proformaReceiptNumber !== 'DRAFT' ? (data as any).proformaReceiptNumber : null) ||
        (shouldAutoProforma ? generateProformaBaseNumber(jobId) : null);
      const resolvedProformaRevision =
        data.proformaRevision !== undefined && data.proformaRevision !== null
          ? data.proformaRevision
          : (resolvedProformaNumber ? 0 : null);
      const resolvedProformaCartHash =
        data.proformaCartHash ||
        (resolvedProformaNumber && Array.isArray(data.items) ? computeCartHash({ items: data.items }) : null);
      let resolvedRemark = data.remark;
      if ((data as any).autoAssignProforma && resolvedProformaNumber) {
        const proformaRemark = `Proforma: ${resolvedProformaNumber}`;
        resolvedRemark = resolvedRemark
          ? (String(resolvedRemark).includes('Proforma:') ? resolvedRemark : `${proformaRemark} | ${resolvedRemark}`)
          : proformaRemark;
      }

      const createBeamSettlement = (data.isPaid || data.isShopPaid)
        ? resolveBeamSettlementDate(new Date(), data.paymentChannel)
        : null;
      let resolvedCreateAdminNotesJson = data.adminNotesJson;
      if (createBeamSettlement?.isRolledOver) {
        let baseAdminObj: Record<string, any> = {};
        if (resolvedCreateAdminNotesJson) {
          try {
            const parsed = JSON.parse(resolvedCreateAdminNotesJson);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              baseAdminObj = parsed;
            } else if (Array.isArray(parsed)) {
              baseAdminObj = { notes: parsed };
            }
          } catch {}
        }
        resolvedCreateAdminNotesJson = JSON.stringify({
          ...baseAdminObj,
          beamCutoffActualPaidAt: createBeamSettlement.actualDate.toISOString(),
          beamCutoffEffectivePaidAt: createBeamSettlement.effectiveDate.toISOString(),
        });
      }
      if (resolvedProformaNumber) {
        const pfParsed = parseStructuredAdminNotes(resolvedCreateAdminNotesJson);
        if (!pfParsed.obj.proformaIssuedAt) {
          resolvedCreateAdminNotesJson = JSON.stringify({
            ...pfParsed.obj,
            notes: pfParsed.notes,
            ...(pfParsed.payments.length > 0 || Array.isArray(pfParsed.obj.payments) ? { payments: pfParsed.payments } : {}),
            proformaIssuedAt: (toValidDateOrUndefined(data.createdAt) || new Date()).toISOString(),
          });
        }
      }

      let resolvedBranchId = data.branchId || null;
      const isOnlineBranch = Boolean(resolvedBranchId && String(resolvedBranchId).trim().toUpperCase() === 'ONLINE');
      const targetLat = Number(data.pickupCoords?.lat || data.dropoffCoords?.lat || 0);
      const targetLng = Number(data.pickupCoords?.lng || data.dropoffCoords?.lng || 0);
      const hasValidCoords = Number.isFinite(targetLat) && Number.isFinite(targetLng) && Math.abs(targetLat) > 1 && Math.abs(targetLng) > 1;
      const isWalkInPosCreate = data.source === 'pos' || (data.type as string) === 'in_store';

      if (hasValidCoords && !isWalkInPosCreate) {
        const allShops = await tx.shopLocation.findMany({
          select: { id: true, lat: true, lng: true },
        });
        const calcKm = (lat1: number, lng1: number, lat2: number, lng2: number) => {
          const R = 6371;
          const dLat = ((lat2 - lat1) * Math.PI) / 180;
          const dLng = ((lng2 - lng1) * Math.PI) / 180;
          const a =
            Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos((lat1 * Math.PI) / 180) *
              Math.cos((lat2 * Math.PI) / 180) *
              Math.sin(dLng / 2) *
              Math.sin(dLng / 2);
          return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        };
        let nearestShop: { id: string; distKm: number } | null = null;
        let selectedShopDistKm: number | null = null;
        for (const s of allShops) {
          if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng) || (s.lat === 0 && s.lng === 0)) continue;
          const dKm = calcKm(targetLat, targetLng, s.lat, s.lng);
          if (resolvedBranchId && s.id === resolvedBranchId) {
            selectedShopDistKm = dKm;
          }
          if (!nearestShop || dKm < nearestShop.distKm) {
            nearestShop = { id: s.id, distKm: dKm };
          }
        }
        // Auto-resolve branch to nearest shop if missing, ONLINE, or selected branch is >50 km away (cross-region mismatch e.g. BKK vs PTY)
        if (
          nearestShop &&
          (!resolvedBranchId ||
            isOnlineBranch ||
            (selectedShopDistKm !== null && selectedShopDistKm > 50 && nearestShop.distKm < selectedShopDistKm))
        ) {
          resolvedBranchId = nearestShop.id;
        }
      }

      if (!resolvedBranchId || String(resolvedBranchId).trim().toUpperCase() === 'ONLINE') {
        const hqShop =
          (await tx.shopLocation.findUnique({ where: { id: 'shop-head' }, select: { id: true } })) ||
          (await tx.shopLocation.findFirst({ select: { id: true } }));
        resolvedBranchId = hqShop?.id || null;
      }
      const fallbackLocation =
        typeof data.pickupLocation === 'string'
          ? data.pickupLocation
          : typeof data.address === 'string'
            ? data.address
            : '';
      const fallbackDropoffLocation =
        typeof data.dropoffLocation === 'string'
          ? data.dropoffLocation
          : fallbackLocation;
      const fallbackScheduledAt =
        toValidDateOrUndefined(data.scheduledAt) ||
        toValidDateOrUndefined(data.pickupScheduledAt) ||
        toValidDateOrUndefined(data.deliveryScheduledAt) ||
        new Date();

      if (resolvedCreateAdminNotesJson) {
        try {
          const parsedNotesMeta =
            typeof resolvedCreateAdminNotesJson === 'string'
              ? JSON.parse(resolvedCreateAdminNotesJson)
              : resolvedCreateAdminNotesJson;
          if (parsedNotesMeta && typeof parsedNotesMeta === 'object' && !Array.isArray(parsedNotesMeta)) {
            parsedContactMeta = {
              contactChannel: parsedNotesMeta.contactChannel ? String(parsedNotesMeta.contactChannel).trim() : null,
              customerLineId: parsedNotesMeta.customerLineId ? String(parsedNotesMeta.customerLineId).trim() : null,
              customerWhatsappId: parsedNotesMeta.customerWhatsappId
                ? String(parsedNotesMeta.customerWhatsappId).trim()
                : null,
            };
          }
        } catch {}
      }

      let resolvedCustomerId: string | null =
        typeof data.customerId === 'string' && data.customerId.trim() ? data.customerId.trim() : null;

      if (!resolvedCustomerId) {
        const rawName = typeof data.customerName === 'string' ? data.customerName.trim() : '';
        const rawPhone = typeof data.customerPhone === 'string' ? data.customerPhone.trim() : '';
        const phoneDigits = rawPhone.replace(/\D/g, '');
        const waDigits = String(parsedContactMeta.customerWhatsappId || '').replace(/\D/g, '');
        const cleanLineId = String(parsedContactMeta.customerLineId || '').trim();

        const hasRealPhone = phoneDigits.length >= 7;
        const hasRealWa = waDigits.length >= 7;
        const hasRealLine = cleanLineId.length >= 5 && !/^-+$/.test(cleanLineId);
        const isGenericName =
          !rawName || /^(walk[\s-]*in|guest|customer|general|cash|test|-+|n\/a)$/i.test(rawName);

        if (hasRealPhone || hasRealWa || hasRealLine) {
          const orConds: any[] = [];
          if (hasRealPhone) {
            const tail = phoneDigits.slice(-7);
            orConds.push({ phone: { contains: tail } });
            orConds.push({ secondaryPhone: { contains: tail } });
            orConds.push({ whatsappId: { contains: tail } });
          }
          if (hasRealWa) {
            const waTail = waDigits.slice(-7);
            orConds.push({ whatsappId: { contains: waTail } });
            orConds.push({ phone: { contains: waTail } });
            orConds.push({ secondaryPhone: { contains: waTail } });
          }
          if (hasRealLine) {
            orConds.push({ lineId: cleanLineId });
          }

          if (orConds.length > 0) {
            const candidates = await tx.customer.findMany({
              where: { OR: orConds },
              take: 30,
              select: {
                id: true,
                name: true,
                phone: true,
                secondaryPhone: true,
                memberId: true,
                creditBalance: true,
                lineId: true,
                whatsappId: true,
                isWhatsapp: true,
                branchId: true,
              },
            });

            let matched = hasRealLine
              ? candidates.find((c) => c.lineId && c.lineId.trim() === cleanLineId) || null
              : null;

            if (!matched && (hasRealPhone || hasRealWa)) {
              const dupMatch = findDuplicateCustomerByPhone({
                phone: hasRealPhone ? rawPhone : `+${waDigits}`,
                customers: candidates,
              });
              if (dupMatch) {
                matched = candidates.find((c) => c.id === dupMatch.customer.id) || null;
              }
            }

            if (!matched && hasRealWa) {
              matched =
                candidates.find((c) => {
                  const candWaDigits = String(c.whatsappId || '').replace(/\D/g, '');
                  if (!candWaDigits) return false;
                  if (candWaDigits === waDigits) return true;
                  return (
                    candWaDigits.length >= 9 &&
                    waDigits.length >= 9 &&
                    candWaDigits.slice(-9) === waDigits.slice(-9)
                  );
                }) || null;
            }

            if (matched) {
              resolvedCustomerId = matched.id;
              autoLinkedCustomer = matched;
            }
          }

          if (!resolvedCustomerId && !isGenericName) {
            const roomMatch = fallbackLocation.match(/\s*\(Room\s+([^)]+)\)\s*$/i);
            const extractedRoomNo = roomMatch ? roomMatch[1].trim() : null;
            const baseAddress = fallbackLocation.replace(/\s*\(Room\s+[^)]+\)\s*$/i, '').trim();
            const defaultAddress = !isWalkInPosCreate && baseAddress ? baseAddress : null;
            const secondaryAddress = extractedRoomNo ? `Room ${extractedRoomNo}` : null;
            const resolvedWhatsappId = hasRealWa
              ? waDigits
              : parsedContactMeta.contactChannel === 'whatsapp' && hasRealPhone
                ? phoneDigits
                : null;

            const createdCust = await tx.customer.create({
              data: {
                name: rawName.toUpperCase(),
                phone: hasRealPhone ? rawPhone : hasRealWa ? `+${waDigits}` : '--',
                defaultAddress,
                defaultLat: hasValidCoords && !isWalkInPosCreate ? targetLat : 0,
                defaultLng: hasValidCoords && !isWalkInPosCreate ? targetLng : 0,
                roomNo: extractedRoomNo,
                secondaryAddress,
                priceListId: 'regular',
                tier: 'standard',
                creditBalance: 0,
                isMember: false,
                isVIP: false,
                isCorporate: false,
                isNew: true,
                isWhatsapp: Boolean(parsedContactMeta.contactChannel === 'whatsapp' || hasRealWa),
                whatsappId: resolvedWhatsappId,
                lineId: hasRealLine ? cleanLineId : null,
                brand: data.brand || 'that_laundry_shop',
                branchId: resolvedBranchId || null,
                gender: 'Rather not say',
                vatType: 'default',
                sourceSystem: 'web_booking',
              },
            });

            resolvedCustomerId = createdCust.id;
            autoLinkedCustomer = createdCust;
            autoCreatedCustomer = true;

            try {
              await tx.activityLog.create({
                data: {
                  entityId: createdCust.id,
                  entityType: 'customer',
                  action: 'create',
                  details: JSON.stringify({
                    name: createdCust.name,
                    phone: createdCust.phone,
                    brand: createdCust.brand,
                    branchId: createdCust.branchId,
                    sourceSystem: createdCust.sourceSystem,
                    autoCreatedFromJobId: jobId,
                  }),
                  userId: data.actorId || null,
                  userName: data.actorName || null,
                },
              });
            } catch (logErr: any) {
              console.error('Failed to write ActivityLog on auto customer create:', logErr?.message);
            }
          }
        }
      }

      await validateWinterBeddingPromoForJob(tx, {
        items: Array.isArray(data.items) ? data.items : null,
        customerId: resolvedCustomerId,
        customerPhone: data.customerPhone,
        customerName: data.customerName,
        paymentChannel: data.paymentChannel,
        isPaid: Boolean(data.isPaid),
        isShopPaid: Boolean(data.isShopPaid),
      });

      const isCreateNoCharge = Boolean(
        data.paymentChannel === 'Rewash / No Charge' ||
        data.paymentChannel === 'Pre-paid / Split Delivery' ||
        (typeof data.remark === 'string' && (/\bRewash\b/i.test(data.remark) || /Split Delivery\s*\(Part\s*2\)/i.test(data.remark)))
      );
      if (data.isShopPaid === true && !isCreateNoCharge && data.actorId !== 'system' && resolvedBranchId) {
        const targetShop = await tx.shopLocation.findUnique({
          where: { id: resolvedBranchId },
          select: { name: true, isPosEnabled: true }
        });
        if (targetShop?.isPosEnabled) {
          const openShift = await tx.cashierShift.findFirst({
            where: { branchId: resolvedBranchId, status: 'open' },
            orderBy: { openedAt: 'desc' }
          });
          if (!openShift) {
            throw new Error(`สาขา "${targetShop.name}" ยังไม่ได้เปิดกะลิ้นชักเงินสดของวันนี้ กรุณาเปิดกะก่อนกด Pay รับชำระเงิน`);
          }
          const openedDateStr = new Date(openShift.openedAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
          const todayDateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
          if (openedDateStr !== todayDateStr) {
            throw new Error(`สาขา "${targetShop.name}" มีกะค้างจากวันก่อนหน้า กรุณาปิดกะเก่าและเปิดกะของวันนี้ก่อนรับชำระเงิน`);
          }
          if (!data.shiftId) {
            data.shiftId = openShift.id;
          }
        }
      }

      const jobRow = await tx.job.create({
        data: {
          id: jobId,
          type: data.type === 'both' ? 'full_service' : (data.type || 'full_service'),
          customerId: resolvedCustomerId,
          customerName: data.customerName,
          customerPhone: data.customerPhone,
          pickupLocation: fallbackLocation,
          dropoffLocation: fallbackDropoffLocation,
          pickupLat: data.pickupCoords?.lat || 0,
          pickupLng: data.pickupCoords?.lng || 0,
          dropoffLat: data.dropoffCoords?.lat || 0,
          dropoffLng: data.dropoffCoords?.lng || 0,
          distance: Math.max(0, Number.isFinite(Number(data.distance ?? data.deliveryDistance ?? data.pickupDistance)) ? Number(data.distance ?? data.deliveryDistance ?? data.pickupDistance) : 0),
          fee: Math.max(0, Number.isFinite(Number(data.fee)) ? Number(data.fee) : 0),
          status: data.status || 'pending',
          createdAt: toValidDateOrUndefined(data.createdAt),
          scheduledAt: fallbackScheduledAt,
          completedAt: toValidDateOrUndefined(data.completedAt),
          proofImageUrl: data.proofImageUrl,
          pickupProofImageUrl: data.pickupProofImageUrl ?? undefined,
          deliveryProofImageUrl: data.deliveryProofImageUrl ?? undefined,
          riderId: data.riderId,
          bagImageUrl: data.bagImageUrl,
          billImageUrl: data.billImageUrl,
          billNo: data.billNo ? String(data.billNo).trim() : null,
          serviceType: data.serviceType,
          laundryTypes: data.laundryTypes ? data.laundryTypes.join(',') : null,
          source: data.source,
          totalAmount: data.totalAmount !== undefined && data.totalAmount !== null ? Math.max(0, Number.isFinite(Number(data.totalAmount)) ? Number(data.totalAmount) : 0) : null,
          paymentMethod: data.paymentMethod,
          paymentChannel: data.paymentChannel,
          isPaid: data.isPaid || false,
          isShopPaid: data.isShopPaid || false,
          csoPaidAt: data.isPaid && createBeamSettlement ? createBeamSettlement.effectiveDate : null,
          shopPaidAt: data.isShopPaid && createBeamSettlement ? createBeamSettlement.effectiveDate : null,
          discount: Math.max(0, Number.isFinite(Number(data.discount)) ? Number(data.discount) : 0),
          discountPercent: Math.min(100, Math.max(0, Number.isFinite(Number(data.discountPercent)) ? Number(data.discountPercent) : 0)),
          pickupDistance: data.pickupDistance !== undefined && data.pickupDistance !== null ? Math.max(0, Number.isFinite(Number(data.pickupDistance)) ? Number(data.pickupDistance) : 0) : null,
          deliveryDistance: data.deliveryDistance !== undefined && data.deliveryDistance !== null ? Math.max(0, Number.isFinite(Number(data.deliveryDistance)) ? Number(data.deliveryDistance) : 0) : null,
          pickupCommission: isThirdPartyRiderId(data.pickupRiderId) ? 0 : (data.pickupCommission !== undefined && data.pickupCommission !== null ? Math.max(0, Number.isFinite(Number(data.pickupCommission)) ? Number(data.pickupCommission) : 0) : null),
          deliveryCommission: isThirdPartyRiderId(data.deliveryRiderId) ? 0 : (data.deliveryCommission !== undefined && data.deliveryCommission !== null ? Math.max(0, Number.isFinite(Number(data.deliveryCommission)) ? Number(data.deliveryCommission) : 0) : null),
          pickupScheduledAt: toValidDateOrUndefined(data.pickupScheduledAt),
          pickupScheduledEndAt: toValidDateOrUndefined(data.pickupScheduledEndAt),
          deliveryScheduledAt: toValidDateOrUndefined(data.deliveryScheduledAt),
          deliveryScheduledEndAt: toValidDateOrUndefined(data.deliveryScheduledEndAt),
          pickupRiderId: data.pickupRiderId,
          deliveryRiderId: data.deliveryRiderId,
          itemsJson: data.items ? JSON.stringify(data.items) : null,
          legsJson: data.legs ? JSON.stringify(data.legs) : null,
          remark: resolvedRemark !== undefined ? resolvedRemark : data.notes,
          adminNotesJson: resolvedCreateAdminNotesJson,
          branchId: resolvedBranchId,
          brand: data.brand || 'that_laundry_shop',
          createdBy: data.createdBy,
          cashPlaced: data.cashPlaced || false,
          isStuck: data.isStuck || false,
          shiftId: data.shiftId || null,
          walletBalanceAfter: data.walletBalanceAfter !== undefined ? data.walletBalanceAfter : null,
          proformaNumber: resolvedProformaNumber,
          proformaRevision: resolvedProformaRevision,
          proformaCartHash: resolvedProformaCartHash,
        },
      });

      try {
        await tx.activityLog.create({
          data: {
            entityId: jobRow.id,
            entityType: 'job',
            action: 'create',
            details: JSON.stringify(jobRow),
            userId: data.actorId || null,
            userName: data.actorName || null,
          },
        });
      } catch (err: any) {
        console.error("Failed to write ActivityLog on create:", err.message);
      }

      return jobRow;
    }, { maxWait: 10000, timeout: 15000 });

    if ((createdJob.pickupRiderId || createdJob.deliveryRiderId) && (createdJob.isPaid || createdJob.isShopPaid)) {
      await syncRiderCommissionsForJob(createdJob.id, createdJob, true);
    }

    // Evaluate promotion coupon issuance only when job is created with shop-paid status
    let issuedCoupons: any[] = [];
    if (createdJob.isShopPaid && createdJob.customerId) {
      try {
        const promoRes = await evaluateAndIssuePromotionCouponsAction({
          jobId: createdJob.id,
          customerId: createdJob.customerId,
          actor: { id: data.actorId, name: data.actorName },
        });
        if (promoRes.success && promoRes.couponsIssued) {
          issuedCoupons = promoRes.couponsIssued;
        }
      } catch (err: any) {
        console.warn("[addJobAction] Promo coupon evaluation failed:", err);
      }
    }

    // Auto-redeem applied CustomerVoucher on backend
    if (data.remark && String(data.remark).includes('Promo:')) {
      try {
        const promoMatch = data.remark.match(/Promo:\s*([^\s(|]+)(?:\s*\((?:ALL|DELIVERY|[A-Z_ ]+):([\d.]+)\)|\s*\(-\u0E3F?([\d.]+)\))?/i);
        const promoCode = promoMatch ? promoMatch[1].trim().toUpperCase() : null;
        const parsedPromoDiscount = promoMatch ? parseFloat(promoMatch[2] || promoMatch[3] || "0") : 0;
        if (promoCode) {
          const localCoupon = await prisma.customerVoucher.findFirst({
            where: { code: { equals: promoCode, mode: "insensitive" }, status: "ACTIVE" },
          });
          if (localCoupon) {
            const usedDiscount = parsedPromoDiscount > 0
              ? parsedPromoDiscount
              : (data.discount ? Math.max(0, Number(data.discount)) : localCoupon.discountValue);
            await prisma.customerVoucher.update({
              where: { id: localCoupon.id },
              data: {
                status: "USED",
                usedAt: new Date(),
                usedJobId: createdJob.id,
                discountAmountUsed: usedDiscount,
              },
            });
            await prisma.activityLog.create({
              data: {
                entityId: localCoupon.customerId,
                entityType: "customer",
                action: "COUPON_USED",
                details: JSON.stringify({
                  couponId: localCoupon.id,
                  code: localCoupon.code,
                  usedJobId: createdJob.id,
                  discountAmountUsed: usedDiscount,
                }),
                userId: data.actorId || null,
                userName: data.actorName || null,
              },
            });
            console.log(`[CustomerVoucher] Auto-marked ${promoCode} as USED for job ${createdJob.id}`);
          }
        }
      } catch (err) {
        console.warn("[addJobAction] Promo auto-redeem failed:", err);
      }
    }

    if (autoCreatedCustomer && autoLinkedCustomer) {
      try {
        primeCustomerCache(autoLinkedCustomer);
        invalidateDbCache('customers');
      } catch {}
      await publishOrderEvent({
        type: 'customer.updated',
        customerId: autoLinkedCustomer.id,
        customer: autoLinkedCustomer,
        action: 'create',
        actorId: data.actorId,
        actorName: data.actorName,
      });
    }

    if (createdJob.customerId) {
      try {
        const waDigits = String(parsedContactMeta.customerWhatsappId || '').replace(/\D/g, '');
        const phoneDigits = String(createdJob.customerPhone || '').replace(/\D/g, '');
        const cleanLineId = String(parsedContactMeta.customerLineId || '').trim();
        const hasValidWa = waDigits.length >= 7;
        const hasValidPhone = phoneDigits.length >= 7;
        const hasValidLine = cleanLineId.length >= 5 && !/^-+$/.test(cleanLineId);

        if (hasValidWa || hasValidPhone || hasValidLine) {
          const extIdSet = new Set<string>();
          const addDigitVariants = (digits: string) => {
            if (digits.length < 7) return;
            extIdSet.add(digits);
            if (digits.startsWith('0') && digits.length >= 9) {
              extIdSet.add(`66${digits.slice(1)}`);
            } else if (digits.startsWith('66') && digits.length >= 10) {
              extIdSet.add(`0${digits.slice(2)}`);
            }
          };
          if (hasValidLine) extIdSet.add(cleanLineId);
          if (hasValidWa) addDigitVariants(waDigits);
          if (hasValidPhone) addDigitVariants(phoneDigits);

          const convOrConds: any[] = [];
          if (extIdSet.size > 0) {
            convOrConds.push({ externalContactId: { in: Array.from(extIdSet) } });
          }
          if (hasValidPhone) {
            convOrConds.push({ contactPhone: { contains: phoneDigits.slice(-7) } });
          }
          if (hasValidWa) {
            convOrConds.push({ contactPhone: { contains: waDigits.slice(-7) } });
          }

          const unlinkedConvs =
            convOrConds.length > 0
              ? await prisma.socialConversation.findMany({
                  where: { customerId: null, OR: convOrConds },
                  take: 10,
                  select: {
                    id: true,
                    externalContactId: true,
                    contactPhone: true,
                    branchId: true,
                  },
                })
              : [];

          const targetNormPhone = hasValidPhone
            ? normalizePhone(createdJob.customerPhone)
            : hasValidWa
              ? normalizePhone(waDigits)
              : '';

          const matchedConvs = unlinkedConvs.filter((conv) => {
            const convExt = String(conv.externalContactId || '').trim();
            if (convExt && (extIdSet.has(convExt) || extIdSet.has(convExt.replace(/\D/g, '')))) {
              return true;
            }
            const convPhoneNorm = normalizePhone(conv.contactPhone);
            if (targetNormPhone && convPhoneNorm && convPhoneNorm === targetNormPhone) {
              return true;
            }
            const convPhoneDigits = String(conv.contactPhone || '').replace(/\D/g, '');
            if (convPhoneDigits.length >= 9) {
              if (hasValidPhone && phoneDigits.length >= 9 && convPhoneDigits.slice(-9) === phoneDigits.slice(-9)) {
                return true;
              }
              if (hasValidWa && waDigits.length >= 9 && convPhoneDigits.slice(-9) === waDigits.slice(-9)) {
                return true;
              }
            }
            return false;
          });

          if (matchedConvs.length > 0) {
            const linkCust =
              autoLinkedCustomer ||
              (await prisma.customer.findUnique({
                where: { id: createdJob.customerId },
                select: { id: true, name: true, memberId: true, creditBalance: true },
              }));

            if (linkCust?.id) {
              let linkedCount = 0;
              for (const conv of matchedConvs) {
                await prisma.socialConversation.update({
                  where: { id: conv.id },
                  data: {
                    customerId: linkCust.id,
                    customerName: linkCust.name,
                    customerMemberId: linkCust.memberId || null,
                    customerWalletBalance: Number(linkCust.creditBalance) || 0,
                    branchId: conv.branchId || createdJob.branchId || null,
                  },
                });
                linkedCount++;
              }
              if (linkedCount > 0) {
                const { invalidateSocialStoreCache, bumpSocialStoreVersion } = await import(
                  '@/lib/social-inbox-internal'
                );
                invalidateSocialStoreCache();
                await bumpSocialStoreVersion();
              }
            }
          }
        }
      } catch (convErr: any) {
        console.warn('[addJobAction] Auto-link SocialConversation skipped:', convErr?.message);
      }
    }

    await publishOrderEvent({
      type: 'job.created',
      job: createdJob,
      action: 'create',
      actorId: data.actorId,
      actorName: data.actorName,
    });
    schedulePostCommitTask(() =>
      import("@/lib/auto-assign-live-runner").then(({ triggerAutoAssignLiveBackground }) =>
        triggerAutoAssignLiveBackground()
      )
    );
    schedulePostCommitTask(() =>
      import("@/lib/hotel-sync").then(({ syncJobToHotelOrder }) =>
        syncJobToHotelOrder(createdJob.id)
      )
    );
    return {
      ...createdJob,
      issuedCoupons,
      ...(autoCreatedCustomer && autoLinkedCustomer
        ? { autoCreatedCustomer: sanitizeCustomerRecord(autoLinkedCustomer) }
        : {}),
    };
  };

  if (clientRequestId) {
    const promise = runCreate().catch((err) => {
      recentJobCreationsByRequestId.delete(clientRequestId);
      throw err;
    });
    recentJobCreationsByRequestId.set(clientRequestId, { promise, createdAt: Date.now() });
    return promise;
  }

  return runCreate();
}

export async function splitJobDeliveryAction(data: {
  originalJobId: string;
  itemsToSplit: Array<{
    id: string;
    name: string;
    quantity: number;
    price?: number;
    unit?: string;
    category?: string;
    serviceId?: string;
  }>;
  deliveryScheduledAt: string;
  deliveryRiderId?: string | null;
  noRiderCommission?: boolean;
  notes?: string | null;
  actorId?: string;
  actorName?: string;
  actorRole?: string;
  expectedUpdatedAt?: string;
}) {
  const authUser = await assertServerActionAuthorized({
    requireWrite: true,
    forbidRoles: ['rider'],
  });
  data.actorId = authUser.id;
  data.actorName = authUser.name || authUser.email;

  if (!data.originalJobId) {
    throw new Error("Missing originalJobId");
  }
  if (!Array.isArray(data.itemsToSplit) || data.itemsToSplit.length === 0) {
    throw new Error("Please select at least one item to split for 2nd delivery.");
  }
  const totalSplitQty = data.itemsToSplit.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);
  if (totalSplitQty <= 0) {
    throw new Error("Split quantity must be greater than zero.");
  }

  const year = new Date().getFullYear().toString();
  const isTestDb = Boolean(
    process.env.DATABASE_URL?.includes('/tls_test') ||
      process.env.DIRECT_URL?.includes('/tls_test') ||
      process.env.APP_ENV === 'test'
  );
  const prefix = isTestDb ? `T${year}` : year;

  return await withJobUpdateLock(data.originalJobId, async () => {
    return await prisma.$transaction(async (tx) => {
      await lockJobRowForUpdate(tx, data.originalJobId);
      const freshOriginal = await tx.job.findUnique({ where: { id: data.originalJobId } });
      if (!freshOriginal) {
        throw new Error(`Order #${data.originalJobId} not found.`);
      }

      // OCC concurrency check
      if (data.expectedUpdatedAt) {
        const incTime = new Date(data.expectedUpdatedAt).getTime();
        const dbTime = new Date(freshOriginal.updatedAt).getTime();
        if (!isNaN(incTime) && dbTime > incTime + 1000) {
          throw new Error("409 Conflict: Order was modified concurrently. Please refresh and try again.");
        }
      }

      // Branch authorization
      if (!isAdminOrSuperadmin(authUser) && authUser.branchId && authUser.branchId !== 'all') {
        if (freshOriginal.branchId && freshOriginal.branchId !== authUser.branchId) {
          throw new Error("403 Forbidden: Cross-branch access denied");
        }
      }

      // Calculate remaining items
      let currentItems: any[] = [];
      if (freshOriginal.itemsJson) {
        try {
          const parsed = JSON.parse(freshOriginal.itemsJson);
          if (Array.isArray(parsed)) currentItems = parsed;
        } catch {}
      }

      const splitMap = new Map<string, number>();
      data.itemsToSplit.forEach(it => {
        const k = String(it.id || it.serviceId || it.name).trim().toLowerCase();
        splitMap.set(k, (splitMap.get(k) || 0) + (Number(it.quantity) || 0));
      });

      const remainingItems: any[] = [];
      for (const it of currentItems) {
        const k = String(it.id || it.serviceId || it.name).trim().toLowerCase();
        const toSplitQty = splitMap.get(k) || 0;
        const currentQty = Number(it.quantity) || 1;
        if (toSplitQty >= currentQty) {
          // Entire quantity moved to Part 2
          splitMap.set(k, toSplitQty - currentQty);
        } else if (toSplitQty > 0) {
          // Partial quantity moved to Part 2
          remainingItems.push({
            ...it,
            quantity: currentQty - toSplitQty
          });
          splitMap.set(k, 0);
        } else {
          // Unchanged
          remainingItems.push(it);
        }
      }

      // Sequential ID for Part 2 job
      const seqLockKey = `job_seq:${prefix}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${seqLockKey}))`;

      const latestJob = await tx.job.findFirst({
        where: { id: { startsWith: prefix } },
        orderBy: { id: 'desc' },
      });

      let newJobId = `${prefix}000001`;
      if (latestJob) {
        const numericPart = latestJob.id.replace(/^T/, '').substring(4);
        const lastNum = parseInt(numericPart, 10);
        if (!isNaN(lastNum)) {
          newJobId = `${prefix}${(lastNum + 1).toString().padStart(6, '0')}`;
        }
      }

      // Commission for Part 2 (zone-aware rate based on job branch)
      let deliveryCommission = 0;
      if (!data.noRiderCommission) {
        const dist = Math.max(0, Number(freshOriginal.deliveryDistance || freshOriginal.distance) || 0);
        const [branchRow, commSettingRows] = await Promise.all([
          freshOriginal.branchId
            ? tx.shopLocation.findUnique({
                where: { id: freshOriginal.branchId },
                select: { id: true, area: true, name: true },
              })
            : Promise.resolve(null),
          tx.setting.findMany({
            where: {
              key: { in: ['riderCommissionPerKm', 'riderCommissionPerKm_BKK', 'riderCommissionPerKm_PTY'] },
            },
          }),
        ]);
        const settingMap = Object.fromEntries(commSettingRows.map((s) => [s.key, s.value]));
        const rate = getCommissionRate(settingMap, {
          branchId: freshOriginal.branchId,
          area: branchRow?.area,
          branchName: branchRow?.name,
        });
        deliveryCommission = Math.max(0, Math.floor(dist) * rate);
      }

      const splitSummary = data.itemsToSplit.map(it => `${it.name} x${it.quantity}`).join(', ');

      // Update original job
      const origAdmin = parseStructuredAdminNotes(freshOriginal.adminNotesJson);
      origAdmin.notes.push({
        id: `split-${Date.now()}`,
        text: `[Split Delivery] Created 2nd Delivery #${newJobId} for [${splitSummary}], scheduled on ${data.deliveryScheduledAt ? new Date(data.deliveryScheduledAt).toLocaleString('th-TH') : 'TBA'}.`,
        author: data.actorName || "Staff",
        timestamp: new Date().toISOString(),
        imageUrls: []
      });

      const updatedOrigRemark = freshOriginal.remark
        ? (freshOriginal.remark.includes("Split Deliv") ? freshOriginal.remark : `${freshOriginal.remark} | Split Deliv Part 2: #${newJobId}`)
        : `Split Deliv Part 2: #${newJobId}`;

      const updatedOriginal = await tx.job.update({
        where: { id: freshOriginal.id },
        data: {
          remark: updatedOrigRemark,
          adminNotesJson: JSON.stringify({
            ...origAdmin.obj,
            splitToJobId: newJobId,
            notes: origAdmin.notes,
          }),
          updatedAt: new Date(),
        }
      });

      // Create 2nd Delivery Job
      const newJobNotes = [{
        id: `split-created-${Date.now()}`,
        text: `Created via Split Delivery from Order #${freshOriginal.id}. Items: [${splitSummary}]. Pre-paid (฿0).`,
        author: data.actorName || "Staff",
        timestamp: new Date().toISOString(),
        imageUrls: []
      }];

      const schedDate = data.deliveryScheduledAt ? new Date(data.deliveryScheduledAt) : new Date(Date.now() + 2 * 86400000);
      const schedEnd = new Date(schedDate.getTime() + 60 * 60 * 1000);

      const createdNewJob = await tx.job.create({
        data: {
          id: newJobId,
          type: freshOriginal.type || 'full_service',
          customerId: freshOriginal.customerId,
          customerName: freshOriginal.customerName,
          customerPhone: freshOriginal.customerPhone,
          pickupLocation: freshOriginal.pickupLocation || "",
          dropoffLocation: freshOriginal.dropoffLocation,
          pickupLat: 0,
          pickupLng: 0,
          dropoffLat: freshOriginal.dropoffLat || 0,
          dropoffLng: freshOriginal.dropoffLng || 0,
          distance: Math.max(0, Number(freshOriginal.deliveryDistance || freshOriginal.distance) || 0),
          pickupDistance: 0,
          deliveryDistance: Math.max(0, Number(freshOriginal.deliveryDistance || freshOriginal.distance) || 0),
          pickupCommission: 0,
          deliveryCommission: deliveryCommission,
          fee: 0,
          totalAmount: 0,
          discount: 0,
          discountPercent: 0,
          paymentMethod: 'paid',
          paymentChannel: 'Pre-paid / Split Delivery',
          isPaid: true,
          isShopPaid: true,
          csoPaidAt: new Date(),
          shopPaidAt: new Date(),
          status: 'billing',
          subStatus: 'wash',
          createdAt: new Date(),
          scheduledAt: schedDate,
          deliveryScheduledAt: schedDate,
          deliveryScheduledEndAt: schedEnd,
          deliveryRiderId: data.deliveryRiderId || null,
          serviceType: freshOriginal.serviceType,
          laundryTypes: freshOriginal.laundryTypes,
          source: freshOriginal.source || 'admin',
          branchId: freshOriginal.branchId,
          itemsJson: JSON.stringify(data.itemsToSplit.map(it => ({ ...it, price: 0, basePrice: it.price || 0 }))),
          remark: `Split Delivery (Part 2) from #${freshOriginal.id} | Pre-paid${data.notes ? ` | ${data.notes}` : ''}`,
          adminNotesJson: JSON.stringify({
            isSplitDelivery: true,
            splitFromJobId: freshOriginal.id,
            noRiderCommission: Boolean(data.noRiderCommission),
            isBillSent: true,
            kanbanStage: 'process',
            notes: newJobNotes,
          })
        }
      });

      // ActivityLog
      try {
        await tx.activityLog.create({
          data: {
            entityId: freshOriginal.id,
            entityType: 'job',
            action: 'SPLIT_DELIVERY',
            details: JSON.stringify({
              originalJobId: freshOriginal.id,
              newJobId: createdNewJob.id,
              splitItems: data.itemsToSplit,
              remainingItems,
              deliveryScheduledAt: data.deliveryScheduledAt,
              deliveryRiderId: data.deliveryRiderId || null,
              deliveryCommission,
            }),
            userId: authUser.id,
            userName: authUser.name || authUser.email,
          }
        });
      } catch (err: any) {
        console.error("Failed to write ActivityLog on splitJobDeliveryAction:", err.message);
      }

      invalidateDbCache('jobs');
      await publishOrderEvent({
        type: 'job.updated',
        job: updatedOriginal,
        action: 'update',
        actorId: data.actorId,
        actorName: data.actorName,
      });
      await publishOrderEvent({
        type: 'job.created',
        job: createdNewJob,
        action: 'create',
        actorId: data.actorId,
        actorName: data.actorName,
      });

      return {
        success: true,
        originalJob: updatedOriginal,
        newJob: createdNewJob,
      };
    });
  });
}

export async function getJobsByIdsAction(ids: string[]) {
  const authUser = await assertServerActionAuthorized();
  const jobs = await prisma.job.findMany({
    where: { id: { in: ids } }
  });
  return jobs.filter(j => canUserAccessJob(authUser, j));
}

export async function getCustomerJobsAction(
  customerId: string,
  customerPhone?: string | null,
  options?: { dateFrom?: string; dateTo?: string; limit?: number }
) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  if (customerId) {
    const targetCustomer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, branchId: true },
    });
    if (targetCustomer && !(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
      throw new Error("Forbidden: Customer branch restriction");
    }
  }
  try {
    if (!customerId && !customerPhone) return [];

    const normPhone = (p?: string | null) => (p || "").replace(/\D/g, "");
    const rawDigits = normPhone(customerPhone);
    const last9 = rawDigits.length >= 9 ? rawDigits.slice(-9) : rawDigits;

    const orConditions: any[] = [];
    if (customerId) {
      orConditions.push({ customerId });
    }
    // Only search by customerPhone if it contains valid phone digits (at least 8 digits).
    // Placeholders like "--", "-", "N/A" must NEVER match other jobs!
    // When customerId is known, only match unlinked/legacy jobs (customerId null/empty) by phone
    // so shared contact numbers (e.g. corporate subsidiaries) never cross-contaminate another customer's jobs.
    if (rawDigits.length >= 8) {
      const phoneOr: any[] = [];
      if (customerPhone && customerPhone.trim()) {
        phoneOr.push({ customerPhone: customerPhone.trim() });
      }
      if (last9 && last9.length >= 8) {
        phoneOr.push({ customerPhone: { contains: last9 } });
      }
      if (phoneOr.length > 0) {
        if (customerId) {
          orConditions.push({
            AND: [
              { OR: [{ customerId: null }, { customerId: '' }] },
              { OR: phoneOr },
            ],
          });
        } else {
          orConditions.push(...phoneOr);
        }
      }
    }

    const whereClause: any = { OR: orConditions };
    if (options?.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(options.dateFrom)) {
      const fromDate = new Date(`${options.dateFrom}T00:00:00+07:00`);
      if (!isNaN(fromDate.getTime())) {
        whereClause.createdAt = { gte: fromDate };
      }
    }
    if (!isAdminOrSuperadmin(authUser) && !canAccessCustomerRecords(authUser, '__cross_branch__') && authUser.branchId && authUser.branchId !== 'all') {
      whereClause.branchId = authUser.branchId;
    }
    const takeLimit = Math.min(500, Math.max(40, Number(options?.limit) || (options?.dateFrom ? 500 : 300)));
    const [jobsRaw, adjustLogs] = await Promise.all([
      prisma.job.findMany({
        where: whereClause,
        orderBy: { createdAt: 'desc' },
        take: takeLimit,
      }),
      customerId
        ? prisma.activityLog.findMany({
            where: {
              entityId: customerId,
              action: 'ADJUST',
            },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
    ]);

    const parsedAdjustDeductions = adjustLogs
      .map(al => {
        try {
          const d = JSON.parse(al.details || '{}');
          const adjAmount = Number(d.adjustAmount || d.amount || 0);
          const isAdd = (d.adjustMode || '').toLowerCase() === 'add' || (!d.adjustMode && Number(d.balanceAfter) >= Number(d.balanceBefore));
          return {
            id: al.id,
            createdAt: al.createdAt,
            amount: adjAmount,
            isAdd,
            balanceBefore: d.balanceBefore != null ? Number(d.balanceBefore) : null,
            balanceAfter: d.balanceAfter != null ? Number(d.balanceAfter) : null,
            used: false,
          };
        } catch {
          return null;
        }
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x && !x.isAdd && x.amount > 0));

    return jobsRaw.map(j => {
      let walletBalanceAfter = j.walletBalanceAfter;
      let walletBalanceBefore: number | null = null;
      let walletDeductedAt: string | undefined = undefined;

      const ch = (j.paymentChannel || '').toLowerCase();
      const jobTotal = Number(j.totalAmount) || Number(j.fee) || 0;
      if (jobTotal > 0 && (ch.includes('deduct') || ch.includes('member') || ch.includes('credit') || ch.includes('wallet'))) {
        const jobTimes = [j.createdAt, j.updatedAt, j.completedAt, j.csoPaidAt, j.shopPaidAt]
          .filter(Boolean)
          .map((t: any) => new Date(t).getTime());
        const matchedLog = parsedAdjustDeductions.find(
          l =>
            !l.used &&
            Math.abs(l.amount - jobTotal) < 0.01 &&
            ((j.walletBalanceAfter != null &&
              l.balanceAfter != null &&
              Math.abs(Number(j.walletBalanceAfter) - l.balanceAfter) < 0.01) ||
              jobTimes.some(t => Math.abs(l.createdAt.getTime() - t) < 14 * 24 * 3600 * 1000))
        );
        if (matchedLog) {
          matchedLog.used = true;
          walletDeductedAt = matchedLog.createdAt.toISOString();
          if (matchedLog.balanceBefore != null) {
            walletBalanceBefore = matchedLog.balanceBefore;
          }
          if (matchedLog.balanceAfter != null) {
            // Reconcile historical double-deducted job.walletBalanceAfter (where job saved balanceAfter - jobTotal)
            if (
              walletBalanceAfter == null ||
              Math.abs(Number(walletBalanceAfter) - (matchedLog.balanceAfter - jobTotal)) < 1
            ) {
              walletBalanceAfter = matchedLog.balanceAfter;
            }
          }
        }
      }

      return {
        ...j,
        walletBalanceAfter,
        walletBalanceBefore,
        walletDeductedAt,
        laundryTypes: j.laundryTypes ? j.laundryTypes.split(',') : [],
        items: j.itemsJson ? (() => { try { return JSON.parse(j.itemsJson!); } catch { return []; } })() : [],
        legs: j.legsJson ? (() => { try { return JSON.parse(j.legsJson!); } catch { return undefined; } })() : undefined,
        pickupCoords: { lat: j.pickupLat, lng: j.pickupLng },
        dropoffCoords: { lat: j.dropoffLat, lng: j.dropoffLng },
        createdAt: j.createdAt.toISOString(),
        updatedAt: j.updatedAt.toISOString(),
        scheduledAt: j.scheduledAt ? j.scheduledAt.toISOString() : undefined,
        completedAt: j.completedAt ? j.completedAt.toISOString() : undefined,
        csoPaidAt: j.csoPaidAt ? j.csoPaidAt.toISOString() : undefined,
        shopPaidAt: j.shopPaidAt ? j.shopPaidAt.toISOString() : undefined,
      };
    });
  } catch (error: any) {
    console.error("[getCustomerJobsAction] Error:", error);
    return [];
  }
}

export async function getCustomerWalletAdjustmentsAction(customerId: string) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  if (!customerId) return [];
  const targetCustomer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { id: true, branchId: true },
  });
  if (!targetCustomer) return [];
  if (!(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
    throw new Error("Forbidden: Customer branch restriction");
  }
  try {

    // 1. Fetch from WalletTransaction, ActivityLog, Jobs, and Topups in parallel
    const [wtList, actLogs, customerJobs, customerTopups] = await Promise.all([
      prisma.walletTransaction.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.activityLog.findMany({
        where: {
          entityId: customerId,
          action: { in: ['ADJUST', 'update'] }
        },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.job.findMany({
        where: { customerId },
        select: {
          id: true,
          billNo: true,
          totalAmount: true,
          fee: true,
          createdAt: true,
          updatedAt: true,
          completedAt: true,
          csoPaidAt: true,
          shopPaidAt: true,
          paymentChannel: true,
          walletBalanceAfter: true,
        }
      }),
      prisma.transaction.findMany({
        where: { memberId: customerId },
        select: { id: true, amount: true, createdAt: true }
      })
    ]);

    const results: any[] = [];

    // Map true manual adjustments from WalletTransactions (excluding TOPUP and DEDUCT order payments)
    for (const wt of wtList) {
      if (wt.type === 'TOPUP' || wt.type === 'DEDUCT' || wt.referenceType === 'job') continue;
      const isCredit = wt.direction === 'CREDIT' || wt.type === 'ADJUST_ADD';
      const adjMode = isCredit ? 'add' : 'deduct';
      results.push({
        id: wt.id,
        createdAt: wt.createdAt.toISOString(),
        status: 'adjust',
        isPaid: true,
        isTopup: false,
        isAdjust: true,
        adjustMode: adjMode,
        type: wt.type || (isCredit ? 'ADJUST_ADD' : 'ADJUST_DEDUCT'),
        totalAmount: Number(wt.amount) || 0,
        amount: Number(wt.amount) || 0,
        paidAmount: Number(wt.amount) || 0,
        direction: wt.direction || (isCredit ? 'CREDIT' : 'DEBIT'),
        walletBalanceBefore: wt.balanceBefore != null ? Number(wt.balanceBefore) : null,
        walletBalanceAfter: wt.balanceAfter != null ? Number(wt.balanceAfter) : null,
        balanceBefore: wt.balanceBefore != null ? Number(wt.balanceBefore) : null,
        balanceAfter: wt.balanceAfter != null ? Number(wt.balanceAfter) : null,
        paymentChannel: wt.paymentChannel || `Adjust (${wt.createdByName || 'Manual'})`,
        reason: wt.reason || 'Manual Adjustment',
        actorName: wt.createdByName || 'Admin',
        branchId: wt.branchId || null,
        referenceId: wt.referenceId || null,
        approvalStatus: wt.approvalStatus || 'APPROVED',
        items: [{ name: `ADJUST: ${wt.reason || 'ปรับยอดเงิน Wallet'}`, quantity: 1 }],
        rawTx: wt,
        source: 'wallet_tx'
      });
    }

    // Map ActivityLogs (deduplicating against WalletTransactions & filtering out order payments and topups)
    for (const al of actLogs) {
      try {
        const d = JSON.parse(al.details || '{}');
        const alTime = al.createdAt.getTime();

        // Handle initial creditBalance setup recorded via action === 'update' (e.g. { creditBalance: { from: 0, to: 2446 } })
        if (al.action === 'update') {
          if (d.creditBalance && typeof d.creditBalance === 'object' && 'to' in d.creditBalance) {
            const fromVal = Number(d.creditBalance.from ?? 0);
            const toVal = Number(d.creditBalance.to ?? 0);
            if (fromVal === 0 && toVal > 0) {
              // Skip if this update coincides with a Top-up transaction (within 1 hour)
              if (customerTopups.some(t => Math.abs(t.createdAt.getTime() - alTime) < 3600000)) {
                continue;
              }
              // Skip if already captured by a WalletTransaction or ADJUST ActivityLog
              const isDupUpdate =
                wtList.some(wt => Math.abs(Number(wt.amount || wt.balanceAfter || 0) - toVal) < 0.01) ||
                actLogs.some(other => other.id !== al.id && other.action === 'ADJUST' && Math.abs(other.createdAt.getTime() - alTime) < 3600000) ||
                results.some(r => Math.abs(r.totalAmount - toVal) < 0.01);

              if (!isDupUpdate) {
                const actorLabel = al.userName || 'System';
                const initReason = 'Initial Balance / ยอดยกมาจากระบบเดิม';
                results.push({
                  id: `ADJ-${al.id.slice(0, 8).toUpperCase()}`,
                  createdAt: al.createdAt.toISOString(),
                  status: 'adjust',
                  isPaid: true,
                  isTopup: false,
                  isAdjust: true,
                  adjustMode: 'add',
                  type: 'ADJUST_ADD',
                  totalAmount: toVal,
                  amount: toVal,
                  paidAmount: toVal,
                  direction: 'CREDIT',
                  walletBalanceBefore: 0,
                  walletBalanceAfter: toVal,
                  balanceBefore: 0,
                  balanceAfter: toVal,
                  paymentChannel: `Adjust (${actorLabel})`,
                  reason: initReason,
                  actorName: actorLabel,
                  branchId: null,
                  referenceId: null,
                  approvalStatus: 'APPROVED',
                  items: [{ name: `ADJUST: ${initReason}`, quantity: 1 }],
                  rawLog: al,
                  source: 'activity_log_initial'
                });
              }
            }
          }
          continue;
        }

        const reason = (d.reason || '').trim();
        const adjAmount = Number(d.adjustAmount || d.amount || 0);
        const isAdd = (d.adjustMode || '').toLowerCase() === 'add' || (!d.adjustMode && Number(d.balanceAfter) >= Number(d.balanceBefore));

        // 1. Skip if reason explicitly indicates an order payment
        if (/^Order Payment/i.test(reason) || /^DEDUCT PACKAGE/i.test(reason) || /#PK\d+/i.test(reason) || /#RE\d+/i.test(reason)) {
          continue;
        }

        // 2. Skip if it coincides with a Top-up transaction (within 5 minutes)
        if (isAdd && customerTopups.some(t => Math.abs(t.createdAt.getTime() - alTime) < 300000)) {
          continue;
        }

        // 3. Skip if it is a deduction matching an existing Job with Deduct Member (by balanceAfter snapshot or within 14 days of job lifecycle timestamps)
        if (
          !isAdd &&
          customerJobs.some(j => {
            const ch = (j.paymentChannel || '').toLowerCase();
            if (!ch.includes('deduct') && !ch.includes('member') && !ch.includes('credit') && !ch.includes('wallet')) {
              return false;
            }
            const jobAmt = Number(j.totalAmount) || Number(j.fee) || 0;
            if (Math.abs(jobAmt - adjAmount) >= 0.01) return false;
            if (
              d.balanceAfter != null &&
              j.walletBalanceAfter != null &&
              Math.abs(Number(d.balanceAfter) - Number(j.walletBalanceAfter)) < 0.01
            ) {
              return true;
            }
            const windowMs = 14 * 24 * 3600 * 1000;
            const jobTimes = [j.createdAt, j.updatedAt, j.completedAt, j.csoPaidAt, j.shopPaidAt]
              .filter(Boolean)
              .map((t: any) => new Date(t).getTime());
            return jobTimes.some(t => Math.abs(t - alTime) < windowMs);
          })
        ) {
          continue;
        }

        // 4. Skip if it matches a WalletTransaction DEDUCT (POS Payment) within 14 days
        if (!isAdd && wtList.some(wt => 
          (wt.type === 'DEDUCT' || wt.referenceType === 'job') &&
          Math.abs(Number(wt.amount) - adjAmount) < 0.01 &&
          Math.abs(wt.createdAt.getTime() - alTime) < 14 * 24 * 3600 * 1000
        )) {
          continue;
        }

        // 5. Check if already captured by WalletTransaction or earlier ActivityLog in results
        const isDuplicate = results.some(r => 
          (Math.abs(new Date(r.createdAt).getTime() - alTime) < 60000 && Math.abs(r.totalAmount - adjAmount) < 0.01) ||
          (d.balanceAfter != null && r.balanceAfter != null && Math.abs(Number(d.balanceAfter) - Number(r.balanceAfter)) < 0.01 && Math.abs(r.totalAmount - adjAmount) < 0.01)
        );

        if (!isDuplicate) {
          results.push({
            id: `ADJ-${al.id.slice(0, 8).toUpperCase()}`,
            createdAt: al.createdAt.toISOString(),
            status: 'adjust',
            isPaid: true,
            isTopup: false,
            isAdjust: true,
            adjustMode: isAdd ? 'add' : 'deduct',
            type: isAdd ? 'ADJUST_ADD' : 'ADJUST_DEDUCT',
            totalAmount: adjAmount,
            amount: adjAmount,
            paidAmount: adjAmount,
            direction: isAdd ? 'CREDIT' : 'DEBIT',
            walletBalanceBefore: d.balanceBefore != null ? Number(d.balanceBefore) : null,
            walletBalanceAfter: d.balanceAfter != null ? Number(d.balanceAfter) : null,
            balanceBefore: d.balanceBefore != null ? Number(d.balanceBefore) : null,
            balanceAfter: d.balanceAfter != null ? Number(d.balanceAfter) : null,
            paymentChannel: `Adjust (${al.userName || 'Manual'})`,
            reason: d.reason || (isAdd ? 'เพิ่มยอดเงิน Wallet' : 'หักยอดเงิน Wallet'),
            actorName: al.userName || 'Admin',
            branchId: null,
            referenceId: null,
            approvalStatus: 'APPROVED',
            items: [{ name: `ADJUST: ${d.reason || (isAdd ? 'เพิ่มยอดเงิน Wallet' : 'หักยอดเงิน Wallet')}`, quantity: 1 }],
            rawLog: al,
            source: 'activity_log'
          });
        }
      } catch (e) {
        console.error("Error parsing ActivityLog details in getCustomerWalletAdjustmentsAction:", e);
      }
    }

    return results;
  } catch (error: any) {
    console.error("[getCustomerWalletAdjustmentsAction] Error:", error);
    return [];
  }
}

export async function getCustomerJobCountsAction(customerIds: string[]) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  try {
    const validIds = customerIds.filter(Boolean);
    if (!validIds.length) return {};
    const targetCustomers = await prisma.customer.findMany({
      where: { id: { in: validIds } },
      select: { id: true, branchId: true },
    });
    const allowedCustomerIds = targetCustomers
      .filter(c => canAccessCustomerRecords(authUser, c.branchId))
      .map(c => c.id);
    if (!allowedCustomerIds.length) return {};
    const jobWhere: any = { customerId: { in: allowedCustomerIds } };
    if (!isAdminOrSuperadmin(authUser) && !canAccessCustomerRecords(authUser, '__cross_branch__') && authUser.branchId && authUser.branchId !== 'all') {
      jobWhere.branchId = authUser.branchId;
    }
    const counts = await prisma.job.groupBy({
      by: ['customerId'],
      where: jobWhere,
      _count: { id: true },
      _sum: { totalAmount: true }
    });
    const map: Record<string, { count: number; totalAmount: number }> = {};
    for (const item of counts) {
      if (item.customerId) {
        map[item.customerId] = {
          count: item._count.id,
          totalAmount: Number(item._sum.totalAmount) || 0
        };
      }
    }
    return map;
  } catch (err: any) {
    console.error("[getCustomerJobCountsAction] Error:", err);
    return {};
  }
}

const jobUpdateLocks = new Map<string, Promise<any>>();

async function withJobUpdateLock<T>(jobId: string, fn: () => Promise<T>): Promise<T> {
  const prev = jobUpdateLocks.get(jobId) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current, () => current);
  jobUpdateLocks.set(jobId, chained);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (jobUpdateLocks.get(jobId) === chained) {
      jobUpdateLocks.delete(jobId);
    }
  }
}

function areJobFieldValuesEqual(field: string, oldVal: any, newVal: any): boolean {
  if (oldVal === newVal) return true;
  if ((oldVal === null || oldVal === undefined || oldVal === '') && (newVal === null || newVal === undefined || newVal === '')) {
    return true;
  }
  if (oldVal instanceof Date || newVal instanceof Date || field.endsWith('At')) {
    const oldTime = oldVal instanceof Date ? oldVal.getTime() : (oldVal ? new Date(oldVal).getTime() : NaN);
    const newTime = newVal instanceof Date ? newVal.getTime() : (newVal ? new Date(newVal).getTime() : NaN);
    if (!isNaN(oldTime) && !isNaN(newTime)) {
      return oldTime === newTime;
    }
  }
  if (
    [
      'fee', 'discount', 'discountPercent', 'totalAmount',
      'pickupDistance', 'deliveryDistance', 'distance',
      'pickupCommission', 'deliveryCommission', 'walletBalanceAfter',
    ].includes(field)
  ) {
    const oNum = oldVal === null || oldVal === undefined || oldVal === '' ? 0 : Number(oldVal);
    const nNum = newVal === null || newVal === undefined || newVal === '' ? 0 : Number(newVal);
    if (!isNaN(oNum) && !isNaN(nNum) && Math.abs(oNum - nNum) < 0.001) {
      return true;
    }
  }
  return String(oldVal) === String(newVal);
}

const autoReceiptGenerationLocks = new Map<string, number>();

export async function claimAutoReceiptGenerationAction(
  jobId: string,
  filename: string
): Promise<{ claimed: boolean }> {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  if (!jobId || !filename) return { claimed: false };

  const lockKey = `${jobId}:${filename}`;
  const now = Date.now();
  for (const [k, ts] of autoReceiptGenerationLocks.entries()) {
    if (now - ts > 45000) {
      autoReceiptGenerationLocks.delete(k);
    }
  }

  const existingLockTs = autoReceiptGenerationLocks.get(lockKey);
  if (existingLockTs && now - existingLockTs < 30000) {
    return { claimed: false };
  }

  // Reserve lock immediately in memory before DB check
  autoReceiptGenerationLocks.set(lockKey, now);

  try {
    const job = await prisma.job.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        branchId: true,
        riderId: true,
        pickupRiderId: true,
        deliveryRiderId: true,
        status: true,
        billImageUrl: true,
      },
    });
    if (!job) {
      autoReceiptGenerationLocks.delete(lockKey);
      return { claimed: false };
    }
    if (authUser && !isAdminOrSuperadmin(authUser) && !canUserAccessJob(authUser, job)) {
      autoReceiptGenerationLocks.delete(lockKey);
      return { claimed: false };
    }
    if (job.billImageUrl) {
      const isReceipt = filename.startsWith('receipt-');
      if (isReceipt && (job.billImageUrl.includes(`receipt-${jobId}`) || job.billImageUrl.includes('/receipt-'))) {
        return { claimed: false };
      }
      if (!isReceipt && job.billImageUrl.includes(filename)) {
        return { claimed: false };
      }
    }
    return { claimed: true };
  } catch {
    autoReceiptGenerationLocks.delete(lockKey);
    return { claimed: false };
  }
}

export async function updateJobAction(id: string, updates: any) {
  const returnErrorObject = Boolean(updates && updates.__returnErrorObject);
  if (updates && '__returnErrorObject' in updates) {
    delete updates.__returnErrorObject;
  }
  return withJobUpdateLock(id, async () => {
    try {
      return await updateJobActionInternal(id, updates);
    } catch (err: any) {
      if (returnErrorObject) {
        const msg = err?.message || 'เกิดข้อผิดพลาดในการบันทึกข้อมูล';
        const isConflict = Boolean(
          err?.isConflict ||
          String(msg).includes('409') ||
          String(msg).toLowerCase().includes('conflict')
        );
        return { __actionError: true, error: msg, isConflict } as any;
      }
      throw err;
    }
  });
}

async function updateJobActionInternal(id: string, updates: any) {
  console.log(`[updateJobAction] id: ${id}`, updates);

  const isAutoReceiptWorker = Boolean(updates?.isAutoReceiptWorker);
  const requestedSystemActorName =
    typeof updates?.systemActorName === 'string' && updates.systemActorName.trim()
      ? updates.systemActorName.trim()
      : null;
  if (updates && 'isAutoReceiptWorker' in updates) delete updates.isAutoReceiptWorker;
  if (updates && 'systemActorName' in updates) delete updates.systemActorName;

  const authUser = await assertServerActionAuthorized({
    requireWrite: true,
    targetBranchId: updates?.branchId || null,
  });
  if (authUser) {
    updates.actorId = authUser.id;
    updates.actorName = authUser.name || authUser.email;
    updates.actorRole = authUser.role;
  }
  
  const isMediaOrProformaOnlyUpdate = Object.keys(updates).every(k => 
    ['billImageUrl', 'bagImageUrl', 'pickupProofImageUrl', 'deliveryProofImageUrl', 'proofImageUrl', 'proformaNumber', 'proformaRevision', 'proformaCartHash', 'adminNotesJson', 'actorId', 'actorName', 'actorRole', 'updatedAt', 'expectedUpdatedAt', 'checkConflict', 'isExplicitImageDelete'].includes(k)
  );
  const isExplicitImageDelete = Boolean((updates as any)?.isExplicitImageDelete);
  if (updates && 'isExplicitImageDelete' in updates) delete (updates as any).isExplicitImageDelete;

  const parseStringUrlsArray = (raw: string | null | undefined): string[] => {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((u): u is string => typeof u === 'string' && Boolean(u.trim()));
      }
      if (typeof parsed === 'string' && parsed.trim()) {
        return [parsed.trim()];
      }
    } catch {
      if (typeof raw === 'string' && raw.trim()) {
        return [raw.trim()];
      }
    }
    return [];
  };

  const mergePhotoUrlsPreservingExisting = (
    existingRaw: string | null | undefined,
    incomingRaw: string | null | undefined,
    allowDeletion: boolean
  ): string | null => {
    if (allowDeletion) {
      if (!incomingRaw) return null;
      const inc = parseStringUrlsArray(incomingRaw);
      return inc.length > 0 ? JSON.stringify(Array.from(new Set(inc))) : null;
    }
    const existingList = parseStringUrlsArray(existingRaw);
    const incomingList = parseStringUrlsArray(incomingRaw);
    if (existingList.length === 0) {
      return incomingList.length > 0 ? JSON.stringify(Array.from(new Set(incomingList))) : null;
    }
    const seenBase = new Set<string>();
    const merged: string[] = [];
    for (const u of [...existingList, ...incomingList]) {
      const base = u.split('?')[0];
      if (!seenBase.has(base)) {
        seenBase.add(base);
        merged.push(u);
      }
    }
    return merged.length > 0 ? JSON.stringify(merged) : null;
  };

  // 1. ATOMIC TRANSACTION: Acquire PostgreSQL row-level lock FIRST, then read freshJob,
  // perform all merges (adminNotesJson, legsJson, billImageUrl, proformaRevision, etc.) against freshJob,
  // check field-level OCC conflicts, and persist update atomically.
  let shouldVoidRewardVouchersPostCommit = false;
  const serverActionStartedAt = Date.now();
  const { updatedJob, effectiveChanges, previousJob } = await prisma.$transaction(async (tx) => {
    await lockJobRowForUpdate(tx, id);
    const freshJob = await tx.job.findUnique({ where: { id } });
    if (!freshJob) {
      throw new Error(`404 Not Found: Job ${id} does not exist`);
    }
    const existingJob = freshJob;

    // When triggered by AutoReceiptWorker (background receipt/proforma generation):
    // 1. Override actorName to the online payment channel ('Beam Online Payment', 'Wise Online Payment', or 'System (Auto-Receipt)')
    //    so idle staff browsers never pollute ActivityLog with staff names.
    // 2. If another client already attached the receipt/proforma while this one was rendering, skip silently as a no-op!
    if (isAutoReceiptWorker && isMediaOrProformaOnlyUpdate) {
      const chLower = String(freshJob.paymentChannel || '').toLowerCase();
      if (chLower.includes('beam') || chLower.includes('gateway')) {
        updates.actorId = 'system';
        updates.actorName = 'Beam Online Payment';
      } else if (chLower.includes('wise')) {
        updates.actorId = 'system';
        updates.actorName = 'Wise Online Payment';
      } else {
        updates.actorId = 'system';
        updates.actorName = requestedSystemActorName || 'System (Auto-Receipt)';
      }

      if (updates.billImageUrl && freshJob.billImageUrl) {
        try {
          const incomingUrls: string[] = JSON.parse(updates.billImageUrl);
          const existingUrls: string[] = JSON.parse(freshJob.billImageUrl);
          if (Array.isArray(incomingUrls) && Array.isArray(existingUrls)) {
            const getBaseUrl = (u: string) => u.split('?')[0];
            const existingBaseUrls = new Set(
              existingUrls
                .filter((u): u is string => typeof u === 'string')
                .map(getBaseUrl)
            );
            const isReceiptUrl = (u: string) =>
              typeof u === 'string' && (u.includes(`receipt-${id}`) || u.includes('/receipt-'));
            const existingAlreadyHasReceipt = existingUrls.some(isReceiptUrl);
            const incomingHasReceipt = incomingUrls.some(isReceiptUrl);
            const incomingOnlyAddsReceipt = incomingUrls.every(
              (u) =>
                isReceiptUrl(u) ||
                (typeof u === 'string' && existingBaseUrls.has(getBaseUrl(u)))
            );
            if (existingAlreadyHasReceipt && incomingHasReceipt && incomingOnlyAddsReceipt) {
              return { updatedJob: freshJob, effectiveChanges: {}, previousJob: freshJob };
            }

            const isAddingNewReceipt = incomingHasReceipt && !existingAlreadyHasReceipt;
            const incomingProforma = incomingUrls.find(
              (u) => typeof u === 'string' && u.includes('proforma-')
            );
            const incomingOnlyAddsProforma = incomingUrls.every(
              (u) =>
                typeof u === 'string' &&
                (u.includes('proforma-') || existingBaseUrls.has(getBaseUrl(u)))
            );
            if (!isAddingNewReceipt && incomingProforma && incomingOnlyAddsProforma) {
              const match = incomingProforma.match(/(proforma-[a-zA-Z0-9_-]+?-rev\d+\.png)/i);
              if (match && existingUrls.some((u) => typeof u === 'string' && u.includes(match[1]))) {
                return { updatedJob: freshJob, effectiveChanges: {}, previousJob: freshJob };
              }
            }
          }
        } catch {}
      }
    }

    // Re-validate branch & rider permissions against the locked freshJob row
    if (!isAdminOrSuperadmin(authUser) && authUser?.role !== 'rider') {
      if (!canUserAccessJob(authUser, existingJob)) {
        throw new Error('403 Forbidden: Cross-branch access denied');
      }
      if (
        updates.branchId &&
        updates.branchId !== existingJob.branchId &&
        authUser.allowedBranchIds !== 'ALL' &&
        Array.isArray(authUser.allowedBranchIds) &&
        !authUser.allowedBranchIds.includes(updates.branchId)
      ) {
        throw new Error('403 Forbidden: Cannot reassign job to another branch');
      }
    }

    if (authUser?.role === 'rider') {
      const isAssigned = existingJob.pickupRiderId === authUser.id ||
                         existingJob.deliveryRiderId === authUser.id ||
                         existingJob.riderId === authUser.id;
      if (!isAssigned) {
        if (hasAutoAssignLiveAccess(authUser) && canUserAccessJob(authUser, existingJob)) {
          const allowedDispatchFields = new Set([
            'pickupRiderId', 'deliveryRiderId', 'pickupScheduledAt', 'deliveryScheduledAt',
            'legs', 'legsJson', 'adminNotesJson',
            'actorId', 'actorName', 'actorRole', 'expectedUpdatedAt', 'clientUpdatedAt', '_riderMetrics',
            '__returnErrorObject', 'checkConflict', 'throwOnError',
          ]);
          const modifiedOtherKeys = Object.keys(updates).filter(
            (k) => updates[k] !== undefined && !allowedDispatchFields.has(k)
          );
          if (modifiedOtherKeys.length > 0) {
            throw new Error(`403 Forbidden: Auto-Assign Live riders cannot modify fields (${modifiedOtherKeys.join(', ')})`);
          }
        } else {
          throw new Error("403 Forbidden: Riders can only update their assigned orders.");
        }
      }
      const forbiddenRiderKeys = [
        'fee', 'discount', 'discountPercent', 'totalAmount', 'isPaid', 'isShopPaid',
        'customerId', 'customerName', 'customerPhone', 'branchId', 'vatType', 'paymentChannel'
      ];
      for (const k of forbiddenRiderKeys) {
        if (updates[k] !== undefined && updates[k] !== (existingJob as any)[k]) {
          throw new Error(`403 Forbidden: Riders are not permitted to modify order field "${k}".`);
        }
      }
    }

  const data: any = {};
  const isPosJob = existingJob ? (existingJob.source === 'pos' || existingJob.type === 'in_store') : false;
  // Shop Paid (isShopPaid) is the primary source of truth for payment settlement:
  // A job is only financial-locked if it has been settled by the Shop (isShopPaid), or if it's a Walk-In POS job marked paid.
  // CSO Paid (isPaid) alone on a delivery job does not lock financial pricing before Shop confirmation.
  const isExistingRewash = Boolean(
    existingJob && (
      existingJob.paymentChannel === 'Rewash / No Charge' ||
      existingJob.paymentChannel === 'Pre-paid / Split Delivery' ||
      (typeof existingJob.remark === 'string' && (/\bRewash\b/i.test(existingJob.remark) || /Split Delivery\s*\(Part\s*2\)/i.test(existingJob.remark)))
    )
  );
  const isAlreadyShopSettled = Boolean(existingJob && !isExistingRewash && (isPosJob ? (existingJob.isPaid || existingJob.isShopPaid) : existingJob.isShopPaid));
  const isUnlockingPayment = updates.isShopPaid === false || (isPosJob && updates.isPaid === false);
  const isSettlingShopPaymentNow = Boolean(updates.isShopPaid === true && existingJob && !existingJob.isShopPaid);

  if (isSettlingShopPaymentNow && !isExistingRewash && updates.actorId !== 'system') {
    const targetBranchId = updates.branchId || existingJob?.branchId;
    if (targetBranchId) {
      const targetShop = await tx.shopLocation.findUnique({
        where: { id: targetBranchId },
        select: { name: true, isPosEnabled: true }
      });
      if (targetShop?.isPosEnabled) {
        const openShift = await tx.cashierShift.findFirst({
          where: { branchId: targetBranchId, status: 'open' },
          orderBy: { openedAt: 'desc' }
        });
        if (!openShift) {
          throw new Error(`สาขา "${targetShop.name}" ยังไม่ได้เปิดกะลิ้นชักเงินสดของวันนี้ กรุณาเปิดกะก่อนกด Pay รับชำระเงิน`);
        }
        const openedDateStr = new Date(openShift.openedAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
        const todayDateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
        if (openedDateStr !== todayDateStr) {
          throw new Error(`สาขา "${targetShop.name}" มีกะค้างจากวันก่อนหน้า กรุณาปิดกะเก่าและเปิดกะของวันนี้ก่อนรับชำระเงิน`);
        }
        if (!updates.shiftId) {
          updates.shiftId = openShift.id;
        }
      }
    }
  }

  const isPaidLockedJob = isAlreadyShopSettled && !isUnlockingPayment && !isSettlingShopPaymentNow;

  if (updates.type !== undefined) {
    if (isPaidLockedJob && existingJob?.type && updates.type !== existingJob.type) {
      console.warn(`[Financial Guard] Blocked attempt to change type from '${existingJob.type}' to '${updates.type}' on paid job ${id} without unlocking.`);
      data.type = existingJob.type;
    } else {
      data.type = updates.type;
    }
  }
  if (updates.status !== undefined) {
    let resolvedStatus = updates.status;
    if (existingJob) {
      if (existingJob.status === 'completed' && ['pending', 'tba', 'pickup', 'billing'].includes(updates.status)) {
        const nonMetaKeys = Object.keys(updates).filter(k =>
          !['status', 'subStatus', 'actorId', 'actorName', 'actorRole', 'updatedAt', 'expectedUpdatedAt', 'checkConflict'].includes(k)
        );
        if (nonMetaKeys.length === 0) {
          throw new Error("Cannot revert a completed job to an active state (except Delivery for rework/failed delivery).");
        } else {
          resolvedStatus = existingJob.status;
        }
      }
      if (existingJob.status === 'cancel' && updates.status !== 'cancel') {
        throw new Error("Cannot change the status of a cancelled job.");
      }
    }
    data.status = resolvedStatus;
    if (resolvedStatus === 'completed' && !existingJob?.completedAt && updates.completedAt === undefined) {
      data.completedAt = new Date();
    }
  } else if (existingJob && existingJob.status === 'tba' && (updates.pickupRiderId || updates.deliveryRiderId)) {
    data.status = 'pending';
  }
  if (updates.subStatus !== undefined) data.subStatus = updates.subStatus;
  if (updates.completedAt !== undefined) data.completedAt = updates.completedAt;
  if (updates.pickupProofImageUrl !== undefined) {
    data.pickupProofImageUrl = mergePhotoUrlsPreservingExisting(
      existingJob?.pickupProofImageUrl,
      updates.pickupProofImageUrl,
      isExplicitImageDelete
    );
  }
  if (updates.deliveryProofImageUrl !== undefined) {
    const mergedDeliv = mergePhotoUrlsPreservingExisting(
      existingJob?.deliveryProofImageUrl || existingJob?.proofImageUrl,
      updates.deliveryProofImageUrl,
      isExplicitImageDelete
    );
    data.deliveryProofImageUrl = mergedDeliv;
    data.proofImageUrl = mergedDeliv;
  } else if (updates.proofImageUrl !== undefined) {
    data.proofImageUrl = mergePhotoUrlsPreservingExisting(
      existingJob?.proofImageUrl,
      updates.proofImageUrl,
      isExplicitImageDelete
    );
  }
  if (updates.riderId !== undefined) data.riderId = updates.riderId;
  const isRiderLegStatusUpdate = Boolean(
    updates.legs &&
      (updates.pickupProofImageUrl !== undefined ||
        updates.deliveryProofImageUrl !== undefined ||
        updates.proofImageUrl !== undefined ||
        updates.legs?.deliveryOutbound?.status === 'in_transit' ||
        updates.legs?.deliveryOutbound?.status === 'completed' ||
        updates.legs?.pickupOutbound?.status === 'completed')
  );
  if (updates.legs) {
    if (
      existingJob?.legsJson &&
      (updates.pickupRiderId !== undefined ||
        updates.deliveryRiderId !== undefined ||
        updates.pickupScheduledAt !== undefined ||
        updates.deliveryScheduledAt !== undefined)
    ) {
      try {
        const mergedLegs = JSON.parse(existingJob.legsJson);
        if (updates.pickupRiderId !== undefined) {
          if (mergedLegs.pickupOutbound) {
            mergedLegs.pickupOutbound.riderId = updates.pickupRiderId || "";
            if (!updates.pickupRiderId && updates.legs?.pickupOutbound?.status) {
              mergedLegs.pickupOutbound.status = updates.legs.pickupOutbound.status;
            }
          }
          if (mergedLegs.pickupInbound) {
            mergedLegs.pickupInbound.riderId = updates.pickupRiderId || "";
            if (!updates.pickupRiderId && updates.legs?.pickupInbound?.status) {
              mergedLegs.pickupInbound.status = updates.legs.pickupInbound.status;
            }
          }
        }
        if (updates.deliveryRiderId !== undefined) {
          if (mergedLegs.deliveryOutbound) {
            mergedLegs.deliveryOutbound.riderId = updates.deliveryRiderId || "";
            if (!updates.deliveryRiderId && updates.legs?.deliveryOutbound?.status) {
              mergedLegs.deliveryOutbound.status = updates.legs.deliveryOutbound.status;
            }
          }
          if (mergedLegs.deliveryInbound) {
            mergedLegs.deliveryInbound.riderId = updates.deliveryRiderId || "";
            if (!updates.deliveryRiderId && updates.legs?.deliveryInbound?.status) {
              mergedLegs.deliveryInbound.status = updates.legs.deliveryInbound.status;
            }
          }
        }
        if (updates.pickupScheduledAt !== undefined && updates.pickupScheduledAt) {
          if (mergedLegs.pickupOutbound) mergedLegs.pickupOutbound.scheduledAt = updates.pickupScheduledAt;
          if (mergedLegs.pickupInbound) mergedLegs.pickupInbound.scheduledAt = updates.pickupScheduledAt;
        }
        if (updates.deliveryScheduledAt !== undefined && updates.deliveryScheduledAt) {
          if (mergedLegs.deliveryOutbound) mergedLegs.deliveryOutbound.scheduledAt = updates.deliveryScheduledAt;
          if (mergedLegs.deliveryInbound) mergedLegs.deliveryInbound.scheduledAt = updates.deliveryScheduledAt;
        }
        data.legsJson = JSON.stringify(mergedLegs);
      } catch {
        data.legsJson = JSON.stringify(updates.legs);
      }
    } else if (existingJob?.legsJson && isRiderLegStatusUpdate) {
      try {
        const mergedLegs = JSON.parse(existingJob.legsJson);
        const legKeys = ['pickupOutbound', 'pickupInbound', 'deliveryOutbound', 'deliveryInbound'] as const;
        for (const k of legKeys) {
          const incomingLeg = (updates.legs as any)?.[k];
          if (!incomingLeg) continue;
          if (mergedLegs[k]) {
            if (incomingLeg.status) mergedLegs[k].status = incomingLeg.status;
            if (incomingLeg.completedAt) mergedLegs[k].completedAt = incomingLeg.completedAt;
          } else {
            mergedLegs[k] = incomingLeg;
          }
        }
        data.legsJson = JSON.stringify(mergedLegs);
      } catch {
        data.legsJson = JSON.stringify(updates.legs);
      }
    } else {
      data.legsJson = JSON.stringify(updates.legs);
    }
  } else if (updates.status === 'completed' && existingJob?.legsJson) {
    try {
      const parsedLegs = JSON.parse(existingJob.legsJson);
      let didChangeLeg = false;
      const nowIso = new Date().toISOString();
      if (parsedLegs.deliveryOutbound && parsedLegs.deliveryOutbound.status !== 'completed') {
        parsedLegs.deliveryOutbound.status = 'completed';
        parsedLegs.deliveryOutbound.completedAt = parsedLegs.deliveryOutbound.completedAt || nowIso;
        didChangeLeg = true;
      }
      if (parsedLegs.deliveryInbound && parsedLegs.deliveryInbound.status !== 'completed') {
        parsedLegs.deliveryInbound.status = 'completed';
        parsedLegs.deliveryInbound.completedAt = parsedLegs.deliveryInbound.completedAt || nowIso;
        didChangeLeg = true;
      }
      if (didChangeLeg) {
        data.legsJson = JSON.stringify(parsedLegs);
      }
    } catch {}
  }
  if (updates.pickupRiderId !== undefined) data.pickupRiderId = updates.pickupRiderId;
  if (updates.pickupScheduledAt !== undefined) data.pickupScheduledAt = updates.pickupScheduledAt;
  if (updates.deliveryRiderId !== undefined) data.deliveryRiderId = updates.deliveryRiderId;
  if (updates.deliveryScheduledAt !== undefined) data.deliveryScheduledAt = updates.deliveryScheduledAt;
  if (updates.customerId !== undefined) data.customerId = updates.customerId;
  if (updates.distance !== undefined) data.distance = updates.distance;
  if (updates.isShopPaid !== undefined) {
    data.isShopPaid = updates.isShopPaid;
    if (updates.isShopPaid === true && existingJob?.isShopPaid !== true) {
      data.shopPaidAt = resolveBeamSettlementDate(new Date(), updates.paymentChannel !== undefined ? updates.paymentChannel : existingJob?.paymentChannel).effectiveDate;
    } else if (updates.isShopPaid === false) {
      data.shopPaidAt = null;
    }
  }
  if (updates.billNo !== undefined) {
    if (shouldPreserveExisting(updates.billNo, existingJob?.billNo)) {
      console.log(`[Prevent Overwrite] Preserved existing billNo '${existingJob?.billNo}' on Job ${id} from being erased by empty string.`);
    } else {
      data.billNo = updates.billNo;
    }
  }
  if (updates.items !== undefined) {
    if (Array.isArray(updates.items) && cartHasWinterBeddingPromo(updates.items)) {
      await validateWinterBeddingPromoForJob(tx, {
        items: updates.items,
        customerId: updates.customerId !== undefined ? updates.customerId : existingJob?.customerId,
        customerPhone: updates.customerPhone !== undefined ? updates.customerPhone : existingJob?.customerPhone,
        customerName: updates.customerName !== undefined ? updates.customerName : existingJob?.customerName,
        paymentChannel: updates.paymentChannel !== undefined ? updates.paymentChannel : existingJob?.paymentChannel,
        isPaid: updates.isPaid !== undefined ? Boolean(updates.isPaid) : Boolean(existingJob?.isPaid),
        isShopPaid: updates.isShopPaid !== undefined ? Boolean(updates.isShopPaid) : Boolean(existingJob?.isShopPaid),
        excludeJobId: id,
      });
    }
    data.itemsJson = updates.items ? JSON.stringify(updates.items) : null;
  }

  // Additional fields for full job edits
  if (updates.customerName !== undefined) {
    if (shouldPreserveExisting(updates.customerName, existingJob?.customerName)) {
      console.log(`[Prevent Overwrite] Preserved existing customerName '${existingJob?.customerName}' on Job ${id} from being erased by empty string.`);
    } else {
      data.customerName = updates.customerName;
    }
  }
  if (updates.customerPhone !== undefined) {
    if (shouldPreserveExisting(updates.customerPhone, existingJob?.customerPhone)) {
      console.log(`[Prevent Overwrite] Preserved existing customerPhone '${existingJob?.customerPhone}' on Job ${id} from being erased by empty string.`);
    } else {
      data.customerPhone = updates.customerPhone;
    }
  }
  if (updates.pickupLocation !== undefined) {
    if (shouldPreserveExisting(updates.pickupLocation, existingJob?.pickupLocation)) {
      console.log(`[Prevent Overwrite] Preserved existing pickupLocation '${existingJob?.pickupLocation}' on Job ${id} from being erased by empty string.`);
    } else {
      data.pickupLocation = updates.pickupLocation;
    }
  }
  if (updates.dropoffLocation !== undefined) {
    if (shouldPreserveExisting(updates.dropoffLocation, existingJob?.dropoffLocation)) {
      console.log(`[Prevent Overwrite] Preserved existing dropoffLocation '${existingJob?.dropoffLocation}' on Job ${id} from being erased by empty string.`);
    } else {
      data.dropoffLocation = updates.dropoffLocation;
    }
  }
  if (updates.pickupCoords) {
    data.pickupLat = updates.pickupCoords.lat;
    data.pickupLng = updates.pickupCoords.lng;
  }
  if (updates.dropoffCoords) {
    data.dropoffLat = updates.dropoffCoords.lat;
    data.dropoffLng = updates.dropoffCoords.lng;
  }
  if (updates.bagImageUrl !== undefined) {
    data.bagImageUrl = mergePhotoUrlsPreservingExisting(
      existingJob?.bagImageUrl,
      updates.bagImageUrl,
      isExplicitImageDelete
    );
  }
  if (updates.billImageUrl !== undefined) {
    const getBillUrlCanonicalKey = (u: string): string => {
      if (u.includes("proforma-")) return "pf:latest";
      const rcMatch = u.match(/(receipt-[a-zA-Z0-9_-]+\.png)/i);
      if (rcMatch) return `rc:${rcMatch[1].toLowerCase()}`;
      return u.split("?")[0];
    };
    const getProformaRevNum = (u: string): number => {
      const revMatch = u.match(/-rev(\d+)\.png/i);
      return revMatch ? parseInt(revMatch[1], 10) : 0;
    };
    const getBillUrlVersionTs = (u: string): number => {
      const vMatch = u.match(/[?&]v=(\d+)/);
      return vMatch ? parseInt(vMatch[1], 10) : 0;
    };
    const deduplicateAndSortBillUrls = (urls: string[]): string[] => {
      const byKey = new Map<string, string>();
      for (const u of urls) {
        if (typeof u !== "string" || !u.trim()) continue;
        const key = getBillUrlCanonicalKey(u);
        const prev = byKey.get(key);
        if (!prev) {
          byKey.set(key, u);
        } else if (key === "pf:latest") {
          const prevRev = getProformaRevNum(prev);
          const nextRev = getProformaRevNum(u);
          if (nextRev > prevRev || (nextRev === prevRev && getBillUrlVersionTs(u) >= getBillUrlVersionTs(prev))) {
            byKey.set(key, u);
          }
        } else {
          const prevTs = getBillUrlVersionTs(prev);
          const nextTs = getBillUrlVersionTs(u);
          if (nextTs >= prevTs) {
            byKey.set(key, u);
          }
        }
      }
      const merged = Array.from(byKey.values());
      merged.sort((a, b) => {
        const aIsPf = a.includes("proforma-");
        const bIsPf = b.includes("proforma-");
        if (aIsPf && !bIsPf) return -1;
        if (!aIsPf && bIsPf) return 1;
        if (aIsPf && bIsPf) {
          const aRev = parseInt((a.match(/-rev(\d+)\.png/i) || [])[1] || "0", 10);
          const bRev = parseInt((b.match(/-rev(\d+)\.png/i) || [])[1] || "0", 10);
          return bRev - aRev;
        }
        const aIsRc = a.includes("receipt-");
        const bIsRc = b.includes("receipt-");
        if (aIsRc && !bIsRc) return 1;
        if (!aIsRc && bIsRc) return -1;
        return 0;
      });
      return merged;
    };

    if (updates.billImageUrl && existingJob?.billImageUrl) {
      try {
        const incomingUrls = JSON.parse(updates.billImageUrl);
        const existingUrls = JSON.parse(existingJob.billImageUrl);
        if (Array.isArray(incomingUrls) && Array.isArray(existingUrls)) {
          // If incoming has a receipt, replace older receipt from existing
          const incomingHasReceipt = incomingUrls.some(u => typeof u === "string" && (u.includes("/receipt-") || u.includes("receipt-"))) || Boolean(updates.isShopPaid !== undefined || updates.isPaid !== undefined || updates.items !== undefined || updates.totalAmount !== undefined || updates.walletBalanceAfter !== undefined);
          let baseExisting = incomingHasReceipt
            ? existingUrls.filter(u => typeof u === "string" && !u.includes("/receipt-") && !u.includes("receipt-"))
            : existingUrls;

          // Merge unique URLs so concurrent background uploads (e.g. proforma, receipt, and bill photos) never clobber each other
          const filteredBaseExisting = isExplicitImageDelete
            ? baseExisting.filter(u => typeof u === "string" && (u.includes("proforma-") || u.includes("receipt-")))
            : baseExisting;
          const merged = deduplicateAndSortBillUrls([...filteredBaseExisting, ...incomingUrls]);
          data.billImageUrl = JSON.stringify(merged);
        } else {
          data.billImageUrl = updates.billImageUrl;
        }
      } catch {
        data.billImageUrl = updates.billImageUrl;
      }
    } else if (updates.billImageUrl) {
      try {
        const incomingUrls = JSON.parse(updates.billImageUrl);
        if (Array.isArray(incomingUrls)) {
          data.billImageUrl = JSON.stringify(deduplicateAndSortBillUrls(incomingUrls));
        } else {
          data.billImageUrl = updates.billImageUrl;
        }
      } catch {
        data.billImageUrl = updates.billImageUrl;
      }
    } else {
      data.billImageUrl = updates.billImageUrl;
    }
  }
  if ((updates as any).proformaNumber !== undefined) (data as any).proformaNumber = (updates as any).proformaNumber;
  if ((updates as any).proformaRevision !== undefined) (data as any).proformaRevision = (updates as any).proformaRevision;
  if ((updates as any).proformaCartHash !== undefined) (data as any).proformaCartHash = (updates as any).proformaCartHash;
  if (updates.paymentMethod !== undefined) data.paymentMethod = updates.paymentMethod;
  if (updates.paymentChannel !== undefined) data.paymentChannel = updates.paymentChannel;
  if (updates.isPaid !== undefined) {
    if (updates.isPaid === true && existingJob?.isPaid !== true && (existingJob?.status === 'cancel' || updates.status === 'cancel')) {
      throw new Error("งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้");
    }
    data.isPaid = updates.isPaid;
    if (updates.isPaid === true && existingJob?.isPaid !== true) {
      data.csoPaidAt = resolveBeamSettlementDate(new Date(), updates.paymentChannel !== undefined ? updates.paymentChannel : existingJob?.paymentChannel).effectiveDate;
    } else if (updates.isPaid === false) {
      data.csoPaidAt = null;
    }
  }
  if (updates.isShopPaid !== undefined) {
    if (updates.isShopPaid === true && existingJob?.isShopPaid !== true && (existingJob?.status === 'cancel' || updates.status === 'cancel')) {
      throw new Error("งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้");
    }
    data.isShopPaid = updates.isShopPaid;
    if (updates.isShopPaid === true && existingJob?.isShopPaid !== true) {
      data.shopPaidAt = resolveBeamSettlementDate(new Date(), updates.paymentChannel !== undefined ? updates.paymentChannel : existingJob?.paymentChannel).effectiveDate;
    } else if (updates.isShopPaid === false) {
      data.shopPaidAt = null;
      if (existingJob?.isShopPaid === true) {
        try {
          prisma.customerVoucher.updateMany({
            where: {
              sourceJobId: id,
              status: "ACTIVE",
            },
            data: {
              status: "VOID",
            },
          }).then((res) => {
            if (res.count > 0) {
              console.log(`[CustomerVoucher] Voided ${res.count} active reward voucher(s) because job ${id} was unmarked as shop paid`);
            }
          }).catch((err) => {
            console.warn("[CustomerVoucher] Void on unmark shop paid failed:", err);
          });
        } catch (vErr) {
          console.warn("[CustomerVoucher] Void on unmark shop paid failed:", vErr);
        }
      }
    }
  }
  if (updates.fee !== undefined) {
    const parsedFee = Number(updates.fee);
    const newFee = Math.max(0, Number.isFinite(parsedFee) ? parsedFee : 0);
    if (isPaidLockedJob && existingJob && (existingJob.fee ?? 0) !== newFee) {
      console.warn(`[Financial Guard] Blocked attempt to change fee from ${existingJob.fee} to ${newFee} on paid job ${id} without unlocking.`);
      data.fee = existingJob.fee ?? 0;
    } else {
      data.fee = newFee;
    }
  }
  if (updates.discount !== undefined) {
    const parsedDiscount = Number(updates.discount);
    const newDiscount = Math.max(0, Number.isFinite(parsedDiscount) ? parsedDiscount : 0);
    if (isPaidLockedJob && existingJob && (existingJob.discount ?? 0) !== newDiscount) {
      data.discount = existingJob.discount ?? 0;
    } else {
      data.discount = newDiscount;
    }
  }
  if (updates.discountPercent !== undefined) {
    const parsedPct = Number(updates.discountPercent);
    const newPct = Math.min(100, Math.max(0, Number.isFinite(parsedPct) ? parsedPct : 0));
    if (isPaidLockedJob && existingJob && (existingJob.discountPercent ?? 0) !== newPct) {
      data.discountPercent = existingJob.discountPercent ?? 0;
    } else {
      data.discountPercent = newPct;
    }
  }
  if (updates.totalAmount !== undefined) {
    const parsedTotal = Number(updates.totalAmount);
    const newTotal = updates.totalAmount !== null ? Math.max(0, Number.isFinite(parsedTotal) ? parsedTotal : 0) : null;
    if (isPaidLockedJob && existingJob && (Number(existingJob.totalAmount) || 0) !== (newTotal || 0)) {
      console.warn(`[Financial Guard] Blocked attempt to change totalAmount from ${existingJob.totalAmount} to ${newTotal} on paid job ${id} without unlocking.`);
      data.totalAmount = existingJob.totalAmount;
    } else {
      data.totalAmount = newTotal;
    }
  }

  // Note: Proforma Revision bumping on item/price changes is now explicitly confirmed
  // by the staff in the frontend (via the Proforma Receipt button or Save Changes confirmation modal).
  // Silent backend auto-bumping when proformaRevision is undefined has been removed.

  if (updates.serviceType !== undefined) data.serviceType = updates.serviceType;
  if (updates.laundryTypes !== undefined) {
    data.laundryTypes = Array.isArray(updates.laundryTypes)
      ? updates.laundryTypes.join(',')
      : (updates.laundryTypes || null);
  }
  if (updates.remark !== undefined) {
    if (shouldPreserveExisting(updates.remark, existingJob?.remark)) {
      console.log(`[Prevent Overwrite] Preserved existing remark '${existingJob?.remark}' on Job ${id} from being erased by empty string.`);
    } else {
      if (isPaidLockedJob && existingJob) {
        const oldPromoMatch = existingJob.remark?.match(/Promo:\s*([^\s(|]+)/i);
        const newPromoMatch = updates.remark?.match(/Promo:\s*([^\s(|]+)/i);
        const oldPromoCode = oldPromoMatch ? oldPromoMatch[1].trim().toUpperCase() : null;
        const newPromoCode = newPromoMatch ? newPromoMatch[1].trim().toUpperCase() : null;
        if (newPromoCode && newPromoCode !== oldPromoCode) {
          console.warn(`[Financial Guard] Blocked retroactive Promo '${newPromoCode}' on already-paid job ${id}`);
          const hadDiscountOn = Boolean(existingJob.remark?.includes("Discount: on"));
          const cleanedParts = String(updates.remark)
            .split("|")
            .map((p: string) => p.trim())
            .filter((p: string) => {
              if (/^Promo:/i.test(p)) return false;
              if (!hadDiscountOn && /^Discount:\s*on$/i.test(p)) return false;
              return Boolean(p);
            });
          if (oldPromoMatch && existingJob.remark) {
            const origPromoPart = existingJob.remark.split("|").map((p: string) => p.trim()).find((p: string) => /^Promo:/i.test(p));
            if (origPromoPart) cleanedParts.push(origPromoPart);
          }
          data.remark = cleanedParts.join(" | ") || null;
        } else {
          data.remark = updates.remark;
        }
      } else {
        data.remark = updates.remark;
      }
    }
  }
  if (updates.adminNotesJson !== undefined) {
    const isExplicitAdminNotesOnlyEdit = Object.keys(updates).every((k) =>
      ['adminNotesJson', 'actorId', 'actorName', 'actorRole', 'updatedAt', 'expectedUpdatedAt', 'checkConflict'].includes(k)
    );
    data.adminNotesJson = mergeAdminNotesJson(existingJob?.adminNotesJson, updates.adminNotesJson, {
      isUnlockingPayment,
      isExplicitAdminNotesOnlyEdit,
    });
  }
  {
    const effectivePaymentChannel = updates.paymentChannel !== undefined ? updates.paymentChannel : existingJob?.paymentChannel;
    const newlyPaidTransition =
      (updates.isPaid === true && existingJob?.isPaid !== true) ||
      (updates.isShopPaid === true && existingJob?.isShopPaid !== true);
    const nextIsPaidState = data.isPaid !== undefined ? data.isPaid : Boolean(existingJob?.isPaid);
    const nextIsShopPaidState = data.isShopPaid !== undefined ? data.isShopPaid : Boolean(existingJob?.isShopPaid);
    const beamUpdateSettlement = newlyPaidTransition
      ? resolveBeamSettlementDate(new Date(), effectivePaymentChannel)
      : null;
    if (beamUpdateSettlement?.isRolledOver) {
      const currentNotesRaw = data.adminNotesJson !== undefined ? data.adminNotesJson : existingJob?.adminNotesJson;
      const parsed = parseStructuredAdminNotes(currentNotesRaw);
      data.adminNotesJson = JSON.stringify({
        ...parsed.obj,
        notes: parsed.notes,
        ...(parsed.payments.length > 0 || Array.isArray(parsed.obj.payments) ? { payments: parsed.payments } : {}),
        beamCutoffActualPaidAt: beamUpdateSettlement.actualDate.toISOString(),
        beamCutoffEffectivePaidAt: beamUpdateSettlement.effectiveDate.toISOString(),
      });
    } else if (
      (!nextIsPaidState && !nextIsShopPaidState) ||
      (updates.paymentChannel !== undefined && !isBeamPaymentChannel(updates.paymentChannel) && updates.paymentChannel !== 'Split Payment')
    ) {
      const currentNotesRaw = data.adminNotesJson !== undefined ? data.adminNotesJson : existingJob?.adminNotesJson;
      if (currentNotesRaw && currentNotesRaw.includes('beamCutoffActualPaidAt')) {
        const parsed = parseStructuredAdminNotes(currentNotesRaw);
        const cleanedObj = { ...parsed.obj };
        delete cleanedObj.beamCutoffActualPaidAt;
        delete cleanedObj.beamCutoffEffectivePaidAt;
        data.adminNotesJson = JSON.stringify({
          ...cleanedObj,
          notes: parsed.notes,
          ...(parsed.payments.length > 0 || Array.isArray(parsed.obj.payments) ? { payments: parsed.payments } : {}),
        });
      }
    }
  }
  {
    const hasIncomingProformaUrl = Boolean(updates.billImageUrl && String(updates.billImageUrl).includes('proforma-'));
    const hasProformaNumberNow = Boolean(
      (data as any).proformaNumber || existingJob?.proformaNumber || hasIncomingProformaUrl
    );
    if (hasProformaNumberNow && ((updates as any).proformaNumber !== undefined || hasIncomingProformaUrl)) {
      const currentNotesRaw = data.adminNotesJson !== undefined ? data.adminNotesJson : existingJob?.adminNotesJson;
      const parsedPfNotes = parseStructuredAdminNotes(currentNotesRaw);
      if (!parsedPfNotes.obj.proformaIssuedAt) {
        const recoveredFirstDate =
          resolveFirstProformaIssuedAt(existingJob) ||
          (existingJob?.proformaNumber && existingJob?.createdAt ? new Date(existingJob.createdAt) : new Date());
        data.adminNotesJson = JSON.stringify({
          ...parsedPfNotes.obj,
          notes: parsedPfNotes.notes,
          ...(parsedPfNotes.payments.length > 0 || Array.isArray(parsedPfNotes.obj.payments) ? { payments: parsedPfNotes.payments } : {}),
          proformaIssuedAt: recoveredFirstDate.toISOString(),
        });
      }
    }
  }
  if (updates.shiftId !== undefined) data.shiftId = updates.shiftId;
  if (updates.scheduledAt !== undefined) data.scheduledAt = updates.scheduledAt;
  if (updates.branchId !== undefined) data.branchId = updates.branchId;
  if (updates.source !== undefined) data.source = updates.source;
  if (updates.pickupScheduledEndAt !== undefined) data.pickupScheduledEndAt = updates.pickupScheduledEndAt;
  if (updates.deliveryScheduledEndAt !== undefined) data.deliveryScheduledEndAt = updates.deliveryScheduledEndAt;

  if (updates.pickupDistance !== undefined) data.pickupDistance = updates.pickupDistance;
  if (updates.deliveryDistance !== undefined) data.deliveryDistance = updates.deliveryDistance;
  if (updates.distance === undefined && (updates.deliveryDistance !== undefined || updates.pickupDistance !== undefined)) {
    data.distance = updates.deliveryDistance || updates.pickupDistance || 0;
  }
  if (updates.pickupCommission !== undefined) data.pickupCommission = updates.pickupCommission !== null ? Math.max(0, Number(updates.pickupCommission) || 0) : null;
  if (updates.deliveryCommission !== undefined) data.deliveryCommission = updates.deliveryCommission !== null ? Math.max(0, Number(updates.deliveryCommission) || 0) : null;
  if (isThirdPartyRiderId(updates.pickupRiderId !== undefined ? updates.pickupRiderId : existingJob?.pickupRiderId)) {
    data.pickupCommission = 0;
  }
  if (isThirdPartyRiderId(updates.deliveryRiderId !== undefined ? updates.deliveryRiderId : existingJob?.deliveryRiderId)) {
    data.deliveryCommission = 0;
  }
  if (updates.createdBy !== undefined) data.createdBy = updates.createdBy;
  if (updates.cashPlaced !== undefined) data.cashPlaced = updates.cashPlaced;
  if (updates.isStuck !== undefined) data.isStuck = updates.isStuck;
  if (updates.walletBalanceAfter !== undefined) data.walletBalanceAfter = updates.walletBalanceAfter;
  if (updates.isShopPaid === false && existingJob?.isShopPaid === true) {
    shouldVoidRewardVouchersPostCommit = true;
  }

    // Compare changes against freshJob
  const changes: any = {};
    const logFields = [
      'status', 'subStatus', 'isPaid', 'paymentMethod', 'paymentChannel', 'riderId', 
      'pickupRiderId', 'deliveryRiderId', 'pickupScheduledAt', 'pickupScheduledEndAt',
      'deliveryScheduledAt', 'deliveryScheduledEndAt', 'scheduledAt', 'fee', 'discount', 'discountPercent',
      'totalAmount', 'remark', 'isStuck', 'cashPlaced', 'shiftId',
      'bagImageUrl', 'billImageUrl', 'pickupProofImageUrl', 'deliveryProofImageUrl', 'proofImageUrl',
      'adminNotesJson', 'billNo', 'isShopPaid', 'customerId', 'customerName', 'customerPhone',
      'pickupLocation', 'dropoffLocation', 'pickupCoords', 'dropoffCoords', 'serviceType', 'type',
      'pickupDistance', 'deliveryDistance', 'distance', 'pickupCommission', 
      'deliveryCommission', 'laundryTypes', 'itemsJson', 'legsJson', 'branchId', 'walletBalanceAfter'
    ];
    logFields.forEach(field => {
      const oldVal = (freshJob as any)[field];
      const newVal = data[field];
      if (newVal !== undefined && !areJobFieldValuesEqual(field, oldVal, newVal)) {
        changes[field] = newVal;
      }
    });

  // Field-level Optimistic Concurrency Control (OCC):
  if (
    (updates.expectedUpdatedAt || (updates.checkConflict && updates.updatedAt)) &&
    !isMediaOrProformaOnlyUpdate &&
      !(updates.isShopPaid === true && !freshJob.isShopPaid)
  ) {
    const checkTime = updates.expectedUpdatedAt || updates.updatedAt;
    const incomingTime = new Date(checkTime).getTime();
      const dbTime = new Date(freshJob.updatedAt).getTime();
    if (!isNaN(incomingTime) && dbTime > incomingTime + 1) {
      const incomingConflictFields = new Set<string>(Object.keys(changes));
      if (
        incomingConflictFields.has('legsJson') &&
        (isRiderLegStatusUpdate ||
          updates.pickupRiderId !== undefined ||
          updates.deliveryRiderId !== undefined ||
          updates.pickupScheduledAt !== undefined ||
          updates.deliveryScheduledAt !== undefined)
      ) {
        incomingConflictFields.delete('legsJson');
      }
      incomingConflictFields.delete('proformaRevision');
      incomingConflictFields.delete('proformaNumber');
      incomingConflictFields.delete('proformaCartHash');
      if (!isUnlockingPayment && !updates.checkConflict) {
        incomingConflictFields.delete('adminNotesJson');
        incomingConflictFields.delete('billImageUrl');
      }

      if (incomingConflictFields.size > 0) {
          const recentLogs = await tx.activityLog.findMany({
          where: {
            entityId: id,
            entityType: 'job',
            action: 'update',
            createdAt: { gt: new Date(incomingTime) },
          },
          orderBy: { createdAt: 'asc' },
        });

        if (recentLogs.length === 0) {
          if (updates.checkConflict) {
            throw new Error("409 Conflict: This record was modified by another user. Please refresh and try again.");
          }
        } else {
          const interveningFields = new Set<string>();
          for (const log of recentLogs) {
            if (!updates.checkConflict && updates.actorId && log.userId && String(log.userId) === String(updates.actorId)) {
              continue;
            }
            if (!log.details) continue;
            try {
              const parsed = JSON.parse(log.details);
              for (const k of Object.keys(parsed)) {
                if (!['pickupRiderName', 'deliveryRiderName', 'riderName'].includes(k)) {
                  interveningFields.add(k);
                }
              }
            } catch {}
          }

          const financialGroup = ['itemsJson', 'fee', 'discount', 'discountPercent', 'totalAmount'];
          if (financialGroup.some((f) => interveningFields.has(f))) {
            financialGroup.forEach((f) => interveningFields.add(f));
          }

          const conflictingFields = Array.from(incomingConflictFields).filter((f) => interveningFields.has(f));
          if (conflictingFields.length > 0) {
            const fieldLabels: Record<string, string> = {
              status: 'สถานะงาน (Status)',
              subStatus: 'ขั้นตอนซัก (Process Stage)',
              pickupRiderId: 'ไรเดอร์รับผ้า (Pickup Rider)',
              deliveryRiderId: 'ไรเดอร์ส่งผ้า (Delivery Rider)',
              pickupScheduledAt: 'เวลานัดรับ (Pickup Time)',
              deliveryScheduledAt: 'เวลานัดส่ง (Delivery Time)',
              itemsJson: 'รายการสินค้า (Order Items)',
              totalAmount: 'ยอดรวม (Total Amount)',
              fee: 'ค่าส่ง (Delivery Fee)',
              discount: 'ส่วนลด (Discount)',
              billNo: 'เลขที่บิล (Bill No.)',
              isPaid: 'สถานะชำระเงิน CSO',
              isShopPaid: 'สถานะชำระเงินหน้าร้าน',
              paymentChannel: 'ช่องทางชำระเงิน',
              customerName: 'ชื่อลูกค้า',
              customerPhone: 'เบอร์โทรลูกค้า',
              pickupLocation: 'สถานที่รับผ้า',
              dropoffLocation: 'สถานที่ส่งผ้า',
              remark: 'หมายเหตุ',
            };
            const readable = conflictingFields.map((f) => fieldLabels[f] || f).join(', ');
            throw new Error(
              `409 Conflict: ข้อมูลช่อง [${readable}] ถูกอัปเดตโดยผู้ใช้อื่นไปแล้ว ระบบได้โหลดข้อมูลล่าสุดให้แล้ว กรุณาตรวจสอบแล้วกดบันทึกอีกครั้ง`
            );
          }
        }
      }
    }
  }

    data.updatedAt = new Date(Math.max(Date.now(), new Date(freshJob.updatedAt).getTime() + 2));

    const saved = await tx.job.update({
    where: { id },
    data,
  });

  if (Object.keys(changes).length > 0 || (updates._riderMetrics && typeof updates._riderMetrics === 'object')) {
    try {
      const riderKeys = ['pickupRiderId', 'deliveryRiderId', 'riderId'];
      const rawRiderIds = riderKeys.map(k => changes[k]).filter(Boolean);
      if (rawRiderIds.length > 0) {
        try {
            const foundRiders = await tx.rider.findMany({
            where: { id: { in: rawRiderIds } },
            select: { id: true, name: true, nickname: true }
          });
          const rMap = new Map(foundRiders.map(r => [r.id, r.nickname ? `${r.name} (${r.nickname})` : r.name]));
          const savedTp = parseJobThirdPartyInfo(saved.adminNotesJson);
          if (changes.pickupRiderId) {
            changes.pickupRiderName = isThirdPartyRiderId(changes.pickupRiderId)
              ? `${getThirdPartyDisplayName(changes.pickupRiderId, savedTp.pickup)} (3rd Party)`
              : (rMap.get(changes.pickupRiderId) || changes.pickupRiderId);
          }
          if (changes.deliveryRiderId) {
            changes.deliveryRiderName = isThirdPartyRiderId(changes.deliveryRiderId)
              ? `${getThirdPartyDisplayName(changes.deliveryRiderId, savedTp.delivery)} (3rd Party)`
              : (rMap.get(changes.deliveryRiderId) || changes.deliveryRiderId);
          }
          if (changes.riderId) {
            changes.riderName = isThirdPartyRiderId(changes.riderId)
              ? `${getThirdPartyDisplayName(changes.riderId)} (3rd Party)`
              : (rMap.get(changes.riderId) || changes.riderId);
          }
          } catch {}
      }

      const logDetailsObj: Record<string, any> = { ...changes };
      if (updates._riderMetrics && typeof updates._riderMetrics === 'object') {
        const serverTxMs = Date.now() - serverActionStartedAt;
        logDetailsObj._riderMetrics = {
          ...updates._riderMetrics,
          serverTxMs,
        };
        console.info('[RiderTiming]', JSON.stringify({
          jobId: id,
          actorName: updates.actorName || null,
          ...logDetailsObj._riderMetrics,
        }));
      }

      await tx.activityLog.create({
        data: {
          entityId: id,
          entityType: 'job',
          action: 'update',
          details: JSON.stringify(logDetailsObj),
          userId: updates.actorId || null,
          userName: updates.actorName || null,
          createdAt: saved.updatedAt,
        }
      });
    } catch (logErr: any) {
      console.warn("[updateJobActionInternal] Failed to create activityLog in tx:", logErr?.message || logErr);
    }
  }

    return { updatedJob: saved, effectiveChanges: changes, previousJob: freshJob };
  }, { maxWait: 15000, timeout: 30000 });
  const existingJob = previousJob;

  // 2. SAFE POST-COMMIT FOLLOW-UP TASKS:
  // These tasks execute after PostgreSQL transaction has safely committed.
  // Any errors here are logged as follow-up warnings and do NOT report "Save Failed" to staff.
  const followUpWarnings: string[] = [];

  const commissionRelevantFields = [
    'status', 'isPaid', 'isShopPaid', 'pickupRiderId', 'deliveryRiderId', 'riderId',
    'pickupCommission', 'deliveryCommission', 'remark', 'adminNotesJson', 'legsJson', 'deliveryProofImageUrl', 'proofImageUrl', 'paymentChannel', 'source', 'type'
  ];
  const hasCommissionChange = commissionRelevantFields.some((k) => k in effectiveChanges);
  const hasAnyRiderOrPayment = Boolean(
    updatedJob.pickupRiderId || updatedJob.deliveryRiderId ||
    existingJob?.pickupRiderId || existingJob?.deliveryRiderId ||
    updatedJob.isShopPaid || existingJob?.isShopPaid
  );
  // Prime local cache immediately in 0ms
  primeJobCache(updatedJob);

  // Offload non-blocking commission ledger & voucher sync to post-response background execution
  if ((hasCommissionChange && hasAnyRiderOrPayment) || updates.status === 'cancel' || updates.remark !== undefined) {
    const jobSnapshot = updatedJob;
    const existingSnapshot = existingJob;
    const updatesSnapshot = { ...updates };
    const effectiveChangesSnapshot = { ...effectiveChanges };

    schedulePostCommitTask(async () => {
      if (hasCommissionChange && hasAnyRiderOrPayment) {
        try {
          await syncRiderCommissionsForJob(id, jobSnapshot, true);
        } catch (commErr: any) {
          console.warn(`[updateJobAction] syncRiderCommissionsForJob failed for ${id}:`, commErr?.message || commErr);
        }
      }

      if (updatesSnapshot.status === 'cancel') {
        try {
          const promoMatch = existingSnapshot?.remark?.match(/Promo:\s*([^\s(|]+)/i);
          const pCode = promoMatch ? promoMatch[1].trim().toUpperCase() : null;
          await prisma.customerVoucher.updateMany({
            where: {
              OR: [
                { usedJobId: id, status: "USED" },
                ...(pCode ? [{ code: { equals: pCode, mode: "insensitive" as const }, status: "USED", OR: [{ usedJobId: id }, { usedJobId: null }] }] : []),
              ],
            },
            data: { status: "ACTIVE", usedAt: null, usedJobId: null, discountAmountUsed: null },
          });

          const voidedRewardVouchers = await prisma.customerVoucher.updateMany({
            where: {
              sourceJobId: id,
              status: "ACTIVE",
            },
            data: {
              status: "VOID",
            },
          });
          if (voidedRewardVouchers.count > 0) {
            await prisma.activityLog.create({
              data: {
                entityId: existingSnapshot?.customerId || id,
                entityType: "customer",
                action: "COUPON_VOID_ON_CANCEL",
                details: JSON.stringify({
                  sourceJobId: id,
                  voidedCount: voidedRewardVouchers.count,
                  reason: `Job ${id} was cancelled`,
                }),
                userId: updatesSnapshot.actorId || null,
                userName: updatesSnapshot.actorName || null,
              },
            });
          }
        } catch (err) {
          console.warn("[CustomerVoucher] Void/restore on cancel failed:", err);
        }
      } else if (updatesSnapshot.remark !== undefined) {
        try {
          const oldMatch = existingSnapshot?.remark?.match(/Promo:\s*([^\s(|]+)/i);
          const oldCode = oldMatch ? oldMatch[1].trim().toUpperCase() : null;
          const newMatch = jobSnapshot.remark?.match(/Promo:\s*([^\s(|]+)(?:\s*\((?:ALL|DELIVERY|[A-Z_ ]+):([\d.]+)\)|\s*\(-\u0E3F?([\d.]+)\))?/i);
          const newCode = newMatch ? newMatch[1].trim().toUpperCase() : null;
          const parsedPromoDiscount = newMatch ? parseFloat(newMatch[2] || newMatch[3] || "0") : 0;

          if (oldCode && oldCode !== newCode) {
            await prisma.customerVoucher.updateMany({
              where: {
                OR: [
                  { usedJobId: id, status: "USED" },
                  { code: { equals: oldCode, mode: "insensitive" }, usedJobId: id, status: "USED" },
                ],
              },
              data: { status: "ACTIVE", usedAt: null, usedJobId: null, discountAmountUsed: null },
            });
          }

          const justBecameShopPaidForPromo = jobSnapshot.isShopPaid === true && existingSnapshot?.isShopPaid !== true;
          if (newCode && (newCode !== oldCode || effectiveChangesSnapshot.remark !== undefined || justBecameShopPaidForPromo)) {
            const localCoupon = await prisma.customerVoucher.findFirst({
              where: { code: { equals: newCode, mode: "insensitive" } },
            });
            const wasPaidLocked = Boolean(existingSnapshot && ((existingSnapshot.source === 'pos' || existingSnapshot.type === 'in_store') ? (existingSnapshot.isPaid || existingSnapshot.isShopPaid) : existingSnapshot.isShopPaid) && updatesSnapshot.isShopPaid !== false && !(updatesSnapshot.isShopPaid === true && !existingSnapshot.isShopPaid));
            if (localCoupon && (!wasPaidLocked || newCode === oldCode) && localCoupon.sourceJobId !== id && (localCoupon.status === "ACTIVE" || (localCoupon.status === "USED" && localCoupon.usedJobId === id))) {
              const usedDiscount = parsedPromoDiscount > 0 ? parsedPromoDiscount : localCoupon.discountValue;
              const wasActive = localCoupon.status === "ACTIVE";
              const claimRes = await prisma.customerVoucher.updateMany({
                where: {
                  id: localCoupon.id,
                  OR: [{ status: "ACTIVE" }, { status: "USED", usedJobId: id }],
                },
                data: {
                  status: "USED",
                  usedAt: localCoupon.usedAt || new Date(),
                  usedJobId: id,
                  discountAmountUsed: usedDiscount,
                },
              });
              if (wasActive && claimRes.count > 0) {
                await prisma.activityLog.create({
                  data: {
                    entityId: localCoupon.customerId,
                    entityType: "customer",
                    action: "COUPON_USED",
                    details: JSON.stringify({
                      couponId: localCoupon.id,
                      code: localCoupon.code,
                      usedJobId: id,
                      discountAmountUsed: usedDiscount,
                    }),
                    userId: updatesSnapshot.actorId || null,
                    userName: updatesSnapshot.actorName || null,
                  },
                });
              }
            }
          }
        } catch (err) {
          console.warn("[updateJobAction] Promo voucher sync failed:", err);
        }
      }
    });
  }

  let issuedCoupons: any[] = [];
  try {
  // Evaluate promotion coupon issuance when job is confirmed shop paid:
  // 1) Job just transitioned to isShopPaid === true, OR
  // 2) Job is shop paid and items were updated/added
  const justBecameShopPaid = updatedJob.isShopPaid === true && existingJob?.isShopPaid !== true;
  const alreadyShopPaid = updatedJob.isShopPaid === true && existingJob?.isShopPaid === true;
  if ((justBecameShopPaid || (alreadyShopPaid && updates.items !== undefined)) && updatedJob.customerId) {
    try {
      const promoEval = await evaluateAndIssuePromotionCouponsAction({
        jobId: id,
        customerId: updatedJob.customerId,
        actor: { id: updates.actorId, name: updates.actorName },
      });
      if (promoEval.couponsIssued?.length) {
        issuedCoupons = promoEval.couponsIssued;
      }
    } catch (err) {
      console.warn("[updateJobAction] Promo coupon evaluation failed:", err);
    }
  }
  } catch (pErr: any) {
    console.warn("[updateJobAction] Promo coupon evaluation failed:", pErr?.message || pErr);
    followUpWarnings.push("promoEvaluation");
  }

  if (isAutoReceiptWorker && Object.keys(effectiveChanges).length === 0) {
    return { ...updatedJob, issuedCoupons, followUpWarnings };
  }

  try {
    const previousRiderIds = Array.from(
      new Set(
        [existingJob?.riderId, existingJob?.pickupRiderId, existingJob?.deliveryRiderId].filter(
          (rid): rid is string => Boolean(rid && typeof rid === 'string')
        )
      )
    );
    await publishOrderEvent({
      type: 'job.updated',
      job: updatedJob,
      action: 'update',
      changedFields: Object.keys(effectiveChanges),
      previousRiderIds: previousRiderIds.length > 0 ? previousRiderIds : undefined,
      actorId: updates.actorId,
      actorName: updates.actorName,
    });
  } catch (rtErr: any) {
    console.warn("[updateJobAction] publishOrderEvent failed:", rtErr?.message || rtErr);
    followUpWarnings.push("realtimePublish");
  }

  // Auto-send Delivery Proof Photo sequentially (LINE OA first, then WhatsApp if still unsent & strictly verified)
  if (
    effectiveChanges.deliveryProofImageUrl &&
    updatedJob.deliveryProofImageUrl &&
    updatedJob.deliveryProofImageUrl !== existingJob?.deliveryProofImageUrl
  ) {
    schedulePostCommitTask(async () => {
      const { tryAutoSendLineDeliveryProofOnUpload } = await import("@/lib/line-internal");
      await tryAutoSendLineDeliveryProofOnUpload(updatedJob.id);
      const { tryAutoSendWhatsAppDeliveryProofOnUpload } = await import("@/lib/whatsapp-delivery-proof");
      await tryAutoSendWhatsAppDeliveryProofOnUpload(updatedJob.id);
    });
  }

  if (
    effectiveChanges.status ||
    effectiveChanges.subStatus ||
    effectiveChanges.isPaid ||
    effectiveChanges.isShopPaid ||
    effectiveChanges.paymentChannel ||
    effectiveChanges.paymentMethod ||
    effectiveChanges.pickupScheduledAt ||
    effectiveChanges.deliveryScheduledAt ||
    effectiveChanges.pickupRiderId ||
    effectiveChanges.deliveryRiderId ||
    effectiveChanges.deliveryProofImageUrl
  ) {
    schedulePostCommitTask(() =>
      import("@/lib/auto-assign-live-runner").then(({ triggerAutoAssignLiveBackground }) =>
        triggerAutoAssignLiveBackground()
      )
    );
  }

  if (
    effectiveChanges.itemsJson ||
    effectiveChanges.totalAmount ||
    effectiveChanges.fee ||
    effectiveChanges.pickupLocation ||
    effectiveChanges.dropoffLocation ||
    effectiveChanges.customerName ||
    effectiveChanges.status
  ) {
    schedulePostCommitTask(() =>
      import("@/lib/hotel-sync").then(({ syncJobToHotelOrder }) =>
        syncJobToHotelOrder(updatedJob.id)
      )
    );
  }

  return { ...updatedJob, issuedCoupons, followUpWarnings };
}

// SERVICES
export async function addServiceAction(data: any) {
  await assertServerActionAuthorized({ requireWrite: true, requiredAnyPermission: ['services'] });
  return prisma.serviceItem.create({ data });
}

export async function updateServiceAction(id: string, data: any) {
  await assertServerActionAuthorized({ requireWrite: true, requiredAnyPermission: ['services'] });
  return prisma.serviceItem.update({ where: { id }, data });
}

export async function deleteServiceAction(id: string) {
  await assertServerActionAuthorized({ requireWrite: true, requiredAnyPermission: ['services'] });
  return prisma.serviceItem.delete({ where: { id } });
}

// RIDERS
export async function addRiderAction(data: any) {
  await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  const rData = { ...data };
  if (data.currentLocation) {
    rData.currentLat = data.currentLocation.lat;
    rData.currentLng = data.currentLocation.lng;
    delete rData.currentLocation;
  }
  const created = await prisma.rider.create({ data: rData });
  invalidateDbCache('riders');
  return created;
}

export async function updateRiderAction(id: string, updates: any) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true });
  if (authUser.role === 'rider' && authUser.id !== id) {
    throw new Error('403 Forbidden: Riders can only update their own profile');
  }
  await ensureDailyRiderOfflineReset();
  const data: any = { ...updates };
  let hasGpsUpdate = false;
  if (updates.currentLocation) {
    data.currentLat = updates.currentLocation.lat;
    data.currentLng = updates.currentLocation.lng;
    delete data.currentLocation;
    hasGpsUpdate = true;
  } else if (typeof updates.currentLat === 'number' && typeof updates.currentLng === 'number') {
    hasGpsUpdate = true;
  }
  delete data.gpsUpdatedAt;
  if (data.isActive === false) data.status = 'offline';
  const updatedRider = await prisma.rider.update({ where: { id }, data });
  let gpsUpdatedAt: string | undefined;
  if (data.status === 'offline' && (authUser.role || '').toLowerCase() !== 'rider') {
    await markRiderForceOffline(id);
  } else if (data.status === 'online' || data.status === 'busy') {
    await clearRiderForceOffline(id);
  }
  if (hasGpsUpdate || data.status === 'online' || data.status === 'busy') {
    gpsUpdatedAt = await recordRiderGpsTimestamp(id);
  }
  invalidateDbCache('riders');
  if (data.status !== undefined) {
    schedulePostCommitTask(() =>
      import("@/lib/auto-assign-live-runner").then(({ triggerAutoAssignLiveBackground }) =>
        triggerAutoAssignLiveBackground()
      )
    );
  }
  if (data.isActive !== undefined) {
    try {
      await prisma.adminUser.update({
        where: { id },
        data: { isActive: data.isActive }
      });
    } catch (e) {
      // Ignore if no linked AdminUser
    }
  }
  return gpsUpdatedAt ? { ...updatedRider, gpsUpdatedAt } : updatedRider;
}

export async function deleteRiderAction(id: string) {
  await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  const deleted = await prisma.rider.delete({ where: { id } });
  invalidateDbCache('riders');
  return deleted;
}

export async function getRiderTransactionsAction(riderId: string) {
  const authUser = await assertServerActionAuthorized();
  if (authUser.role === 'rider' && authUser.id !== riderId) {
    throw new Error('403 Forbidden: Riders can only view their own transactions');
  }
  return prisma.riderTransaction.findMany({
    where: { riderId },
    orderBy: { createdAt: 'desc' }
  });
}

// PRICE LISTS
const priceListUpdateLocks = new Map<string, Promise<any>>();

async function withPriceListUpdateLock<T>(priceListId: string, fn: () => Promise<T>): Promise<T> {
  const prev = priceListUpdateLocks.get(priceListId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((r) => {
    release = r;
  });
  const chained = prev.then(() => current);
  priceListUpdateLocks.set(priceListId, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (priceListUpdateLocks.get(priceListId) === chained) {
      priceListUpdateLocks.delete(priceListId);
    }
  }
}

function parsePriceListJson(raw: string | null | undefined): {
  isCorporate: boolean;
  customItems: any[];
  servicePrices: Record<string, number>;
} {
  let parsedJson: any = {};
  if (typeof raw === "string" && raw.trim()) {
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      parsedJson = {};
    }
  } else if (raw && typeof raw === "object") {
    parsedJson = raw;
  }

  const isCorporate = Boolean(
    parsedJson?.isCorporateCatalog ||
      (Array.isArray(parsedJson?.customItems) && parsedJson.customItems.length > 0)
  );
  const customItems = Array.isArray(parsedJson?.customItems) ? parsedJson.customItems : [];
  const rawServicePrices =
    parsedJson?.servicePrices && typeof parsedJson.servicePrices === "object" && !Array.isArray(parsedJson.servicePrices)
      ? parsedJson.servicePrices
      : Array.isArray(parsedJson?.customItems) || parsedJson?.isCorporateCatalog
        ? {}
        : parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)
          ? parsedJson
          : {};

  const servicePrices: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawServicePrices)) {
    if (k === "isCorporateCatalog" || k === "customItems" || k === "servicePrices") continue;
    const num = Number(v);
    if (Number.isFinite(num)) {
      servicePrices[k] = num;
    }
  }

  return { isCorporate, customItems, servicePrices };
}

function formatPriceListRecord(pl: any) {
  if (!pl) return null;
  const { isCorporate, customItems, servicePrices } = parsePriceListJson(pl.servicePrices);
  return {
    ...pl,
    isCorporate,
    customItems: isCorporate ? customItems : undefined,
    servicePrices,
  };
}

function areCustomItemsEqual(a: any, b: any): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    String(a.name ?? "").trim() === String(b.name ?? "").trim() &&
    String(a.nameEn ?? "").trim() === String(b.nameEn ?? "").trim() &&
    String(a.category ?? "GENERAL") === String(b.category ?? "GENERAL") &&
    String(a.unit ?? "ชิ้น") === String(b.unit ?? "ชิ้น") &&
    Number(a.price ?? 0) === Number(b.price ?? 0) &&
    String(a.serviceId ?? "") === String(b.serviceId ?? "")
  );
}

export async function addPriceListAction(data: any) {
  await assertServerActionAuthorized({ requireWrite: true, requiredAnyPermission: ['services', 'settings'] });
  let sPrices = "{}";
  if (typeof data.servicePrices === "string") {
    sPrices = data.servicePrices;
  } else if (data.isCorporate || data.customItems) {
    sPrices = JSON.stringify({
      isCorporateCatalog: true,
      customItems: data.customItems || [],
      servicePrices: data.servicePrices || {}
    });
  } else {
    sPrices = JSON.stringify(data.servicePrices || {});
  }

  const pData = {
    name: data.name,
    isDefault: Boolean(data.isDefault),
    servicePrices: sPrices
  };
  const created = await prisma.priceList.create({ data: pData });
  invalidateDbCache('master');
  return formatPriceListRecord(created);
}

export async function updatePriceListAction(id: string, updates: any) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, requiredAnyPermission: ['services', 'settings'] });
  return withPriceListUpdateLock(id, async () => {
    const txResult = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PriceList" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.priceList.findUnique({ where: { id } });
      if (!existing) {
        throw new Error("Price list not found");
      }

      const existingParsed = parsePriceListJson(existing.servicePrices);
      const conflictFields: string[] = [];
      const data: any = {};
      const changedDetails: Record<string, any> = {};

      // 1. Name field diff & OCC
      if (updates.name !== undefined) {
        const incomingName = String(updates.name).trim();
        if (updates.baseName !== undefined) {
          const baseName = String(updates.baseName).trim();
          const callerChangedName = incomingName !== baseName;
          if (callerChangedName) {
            if (existing.name !== baseName && existing.name !== incomingName) {
              conflictFields.push("name");
            } else if (incomingName !== existing.name) {
              data.name = incomingName;
              changedDetails.name = incomingName;
            }
          }
        } else if (incomingName !== existing.name) {
          data.name = incomingName;
          changedDetails.name = incomingName;
        }
      }

      // 2. isDefault field diff
      if (updates.isDefault !== undefined && Boolean(updates.isDefault) !== Boolean(existing.isDefault)) {
        data.isDefault = Boolean(updates.isDefault);
        changedDetails.isDefault = data.isDefault;
      }

      // 3. servicePrices & customItems Smart Key-Level Merge + OCC
      const hasPriceOrCatalogUpdate =
        updates.servicePrices !== undefined ||
        updates.customItems !== undefined ||
        updates.isCorporate !== undefined;

      if (hasPriceOrCatalogUpdate) {
        let incomingParsed: {
          isCorporate: boolean;
          customItems: any[];
          servicePrices: Record<string, number>;
        };

        if (typeof updates.servicePrices === "string") {
          incomingParsed = parsePriceListJson(updates.servicePrices);
        } else {
          const isCorp =
            updates.isCorporate !== undefined
              ? Boolean(updates.isCorporate)
              : updates.customItems !== undefined
                ? true
                : existingParsed.isCorporate;
          incomingParsed = {
            isCorporate: isCorp,
            customItems: Array.isArray(updates.customItems)
              ? updates.customItems
              : existingParsed.customItems,
            servicePrices:
              updates.servicePrices && typeof updates.servicePrices === "object"
                ? updates.servicePrices
                : existingParsed.servicePrices,
          };
        }

        // Merge servicePrices map key-by-key
        let mergedPrices: Record<string, number> = { ...existingParsed.servicePrices };
        if (updates.baseServicePrices && typeof updates.baseServicePrices === "object") {
          const basePrices: Record<string, number> = updates.baseServicePrices;
          const allKeys = new Set([
            ...Object.keys(basePrices),
            ...Object.keys(incomingParsed.servicePrices),
          ]);
          for (const svcId of allKeys) {
            const baseVal = basePrices[svcId];
            const incVal = incomingParsed.servicePrices[svcId];
            const currVal = existingParsed.servicePrices[svcId];
            const callerModified = baseVal !== incVal;
            if (!callerModified) {
              // Caller did not touch this service price -> keep whatever is in DB (currVal)
              continue;
            }
            // Caller modified or removed this serviceId -> check if DB also changed it since baseSnapshot
            const dbModifiedSinceBase = currVal !== baseVal;
            const dbDiffersFromIncoming = currVal !== incVal;
            if (dbModifiedSinceBase && dbDiffersFromIncoming) {
              conflictFields.push(`servicePrices.${svcId}`);
            } else {
              if (incVal === undefined || incVal === null) {
                delete mergedPrices[svcId];
              } else {
                mergedPrices[svcId] = Number(incVal);
              }
            }
          }
        } else if (updates.replaceServicePrices === true) {
          mergedPrices = { ...incomingParsed.servicePrices };
        } else {
          // Partial/key-level merge onto existing DB servicePrices
          for (const [svcId, priceVal] of Object.entries(incomingParsed.servicePrices)) {
            if (priceVal === undefined || priceVal === null) {
              delete mergedPrices[svcId];
            } else {
              mergedPrices[svcId] = Number(priceVal);
            }
          }
        }

        // Merge corporate customItems by item.id
        let mergedCustomItems: any[] = [...existingParsed.customItems];
        if (incomingParsed.isCorporate) {
          if (Array.isArray(updates.baseCustomItems)) {
            const baseItems: any[] = updates.baseCustomItems;
            const baseMap = new Map<string, any>(baseItems.map((it) => [String(it.id), it]));
            const currMap = new Map<string, any>(existingParsed.customItems.map((it) => [String(it.id), it]));
            const incMap = new Map<string, any>(incomingParsed.customItems.map((it) => [String(it.id), it]));

            // Check deletions & edits on items that existed in baseSnapshot
            for (const [itemId, baseItem] of baseMap.entries()) {
              const incItem = incMap.get(itemId);
              const currItem = currMap.get(itemId);
              const callerDeleted = !incItem;
              const callerEdited = Boolean(incItem && !areCustomItemsEqual(baseItem, incItem));
              if (!callerDeleted && !callerEdited) continue;

              const dbDeleted = !currItem;
              const dbEdited = Boolean(currItem && !areCustomItemsEqual(baseItem, currItem));
              if (callerDeleted && dbEdited) {
                conflictFields.push(`customItems.${itemId}`);
              } else if (callerEdited && (dbDeleted || (dbEdited && !areCustomItemsEqual(currItem, incItem)))) {
                conflictFields.push(`customItems.${itemId}`);
              }
            }

            const nextItems: any[] = [];
            const includedIds = new Set<string>();

            for (const incItem of incomingParsed.customItems) {
              const itemId = String(incItem.id);
              const baseItem = baseMap.get(itemId);
              const currItem = currMap.get(itemId);
              if (baseItem && !areCustomItemsEqual(baseItem, incItem)) {
                // Caller edited this item
                nextItems.push(incItem);
                includedIds.add(itemId);
              } else if (baseItem && areCustomItemsEqual(baseItem, incItem)) {
                // Caller did not edit this item -> keep DB's latest version if it still exists in DB
                if (currItem) {
                  nextItems.push(currItem);
                  includedIds.add(itemId);
                }
              } else {
                // Newly added by caller
                nextItems.push(incItem);
                includedIds.add(itemId);
              }
            }

            // Also preserve any new items added concurrently in DB that weren't in baseSnapshot
            for (const currItem of existingParsed.customItems) {
              const itemId = String(currItem.id);
              if (!baseMap.has(itemId) && !includedIds.has(itemId)) {
                nextItems.push(currItem);
                includedIds.add(itemId);
              }
            }

            mergedCustomItems = nextItems;
          } else if (Array.isArray(updates.customItems)) {
            mergedCustomItems = incomingParsed.customItems;
          }
        }

        if (conflictFields.length > 0) {
          return {
            isConflict: true as const,
            conflictFields,
            latestPriceList: formatPriceListRecord(existing),
          };
        }

        const nextServicePricesJson = incomingParsed.isCorporate
          ? JSON.stringify({
              isCorporateCatalog: true,
              customItems: mergedCustomItems,
              servicePrices: mergedPrices,
            })
          : JSON.stringify(mergedPrices);

        if (nextServicePricesJson !== existing.servicePrices) {
          data.servicePrices = nextServicePricesJson;
          changedDetails.servicePricesUpdated = true;
        }
      }

      if (conflictFields.length > 0) {
        return {
          isConflict: true as const,
          conflictFields,
          latestPriceList: formatPriceListRecord(existing),
        };
      }

      if (Object.keys(data).length === 0) {
        return {
          ...formatPriceListRecord(existing),
          isConflict: false as const,
        };
      }

      const updated = await tx.priceList.update({ where: { id }, data });

      try {
        await tx.activityLog.create({
          data: {
            entityId: id,
            entityType: "price_list",
            action: "update",
            details: JSON.stringify(changedDetails),
            userId: authUser.id,
            userName: authUser.name || authUser.email,
          },
        });
      } catch (e: any) {
        console.error("Failed to write ActivityLog for PriceList update:", e?.message);
      }

      return {
        ...formatPriceListRecord(updated),
        isConflict: false as const,
      };
    });

    invalidateDbCache('master');
    return txResult;
  });
}

export async function deletePriceListAction(id: string) {
  await assertServerActionAuthorized({ requireWrite: true, requiredAnyPermission: ['services', 'settings'] });
  await prisma.priceList.delete({ where: { id } });
  // Also update customers to default
  await prisma.customer.updateMany({
    where: { priceListId: id },
    data: { priceListId: 'regular' }
  });
  invalidateDbCache('master');
  invalidateDbCache('customers');
}

// SHOP LOCATIONS
export async function addShopLocationAction(data: any) {
  await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
  const created = await prisma.shopLocation.create({
    data: {
      id: data.id,
      name: data.name,
      address: data.address,
      addressFull: data.addressFull || null,
      proformaQrUrl: data.proformaQrUrl || null,
      lat: data.coords.lat,
      lng: data.coords.lng,
      noCommission: data.noCommission || false,
      isPosEnabled: data.isPosEnabled ?? false,
      area: data.area || "BKK",
      logoUrl: data.logoUrl || null,
      phone: data.phone || null,
      taxId: data.taxId || null,
    }
  });
  invalidateDbCache('master');
  return created;
}

export async function updateShopLocationAction(id: string, updates: any) {
  await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ShopLocation" WHERE id = ${id} FOR UPDATE`;
    const data: any = {};
    if (updates.name !== undefined) data.name = updates.name;
    if (updates.address !== undefined) data.address = updates.address;
    if (updates.addressFull !== undefined) data.addressFull = updates.addressFull;
    if (updates.proformaQrUrl !== undefined) data.proformaQrUrl = updates.proformaQrUrl;
    if (updates.coords) {
      data.lat = updates.coords.lat;
      data.lng = updates.coords.lng;
    }
    if (typeof updates.noCommission !== 'undefined') {
      data.noCommission = updates.noCommission;
    }
    if (typeof updates.isPosEnabled !== 'undefined') {
      data.isPosEnabled = updates.isPosEnabled;
    }
    if (updates.area !== undefined) data.area = updates.area;
    if (updates.logoUrl !== undefined) data.logoUrl = updates.logoUrl;
    if (updates.phone !== undefined) data.phone = updates.phone;
    if (updates.taxId !== undefined) data.taxId = updates.taxId;
    if (Object.keys(data).length === 0) {
      return tx.shopLocation.findUnique({ where: { id } });
    }
    return tx.shopLocation.update({ where: { id }, data });
  });
  invalidateDbCache('master');
  return updated;
}

export async function deleteShopLocationAction(id: string) {
  await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
  const deleted = await prisma.shopLocation.delete({ where: { id } });
  invalidateDbCache('master');
  return deleted;
}

// POIS
export async function addPOIAction(data: any) {
  await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  return prisma.pOI.create({
    data: {
      id: data.id,
      name: data.name,
      address: data.address,
      lat: data.coords.lat,
      lng: data.coords.lng,
      placeId: data.placeId,
    }
  });
}

export async function updatePOIAction(id: string, updates: any) {
  await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  const data: any = {};
  if (updates.name) data.name = updates.name;
  if (updates.address) data.address = updates.address;
  if (updates.placeId !== undefined) data.placeId = updates.placeId;
  if (updates.coords) {
    data.lat = updates.coords.lat;
    data.lng = updates.coords.lng;
  }
  return prisma.pOI.update({ where: { id }, data });
}

export async function deletePOIAction(id: string) {
  await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  return prisma.pOI.delete({ where: { id } });
}

export interface DuplicatePoiGroup {
  groupId: string;
  groupTitle: string;
  matchType: 'coords' | 'name' | 'coords_and_name' | 'url';
  matchReason: string;
  recommendedKeepId: string;
  items: {
    id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    placeId: string | null;
    distanceKm: number | null;
    closestShopId: string | null;
  }[];
}

export async function getDuplicatePOIsAction(): Promise<{
  groups: DuplicatePoiGroup[];
  totalPoisCount: number;
  totalDuplicateGroups: number;
  totalRedundantCount: number;
}> {
  await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  const pois = await prisma.pOI.findMany({
    orderBy: { name: 'asc' }
  });

  const groupedIds = new Set<string>();
  const duplicateGroups: DuplicatePoiGroup[] = [];

  // Phase 1: Group by Coordinates (rounded to 4 decimals, approx 11m radius)
  const coordMap = new Map<string, typeof pois>();
  for (const p of pois) {
    const key = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
    if (!coordMap.has(key)) coordMap.set(key, []);
    coordMap.get(key)!.push(p);
  }

  for (const [key, items] of coordMap.entries()) {
    if (items.length > 1) {
      items.forEach(it => groupedIds.add(it.id));
      
      const distinctNames = new Set(items.map(it => it.name.trim().toLowerCase()));
      const isBoth = distinctNames.size === 1;

      // Determine recommended keeper: prefer item with placeId or longest address
      const sortedByQuality = [...items].sort((a, b) => {
        if (a.placeId && !b.placeId) return -1;
        if (!a.placeId && b.placeId) return 1;
        return (b.address?.length || 0) - (a.address?.length || 0);
      });
      const recommended = sortedByQuality[0]?.id || items[0].id;

      duplicateGroups.push({
        groupId: `coord-${key.replace(',', '_')}`,
        groupTitle: items[0].name || `Coordinates ${key}`,
        matchType: isBoth ? 'coords_and_name' : 'coords',
        matchReason: isBoth 
          ? `Same coordinates & name (${items.length} locations)` 
          : `Same coordinates (${items.length} locations - e.g. TH/EN names or duplicate pins)`,
        recommendedKeepId: recommended,
        items: items.map(it => ({
          id: it.id,
          name: it.name,
          address: it.address,
          lat: it.lat,
          lng: it.lng,
          placeId: it.placeId || null,
          distanceKm: it.distanceKm || null,
          closestShopId: it.closestShopId || null,
        })),
      });
    }
  }

  // Phase 2: Group by Exact Google Maps URL (for remaining items)
  const urlMap = new Map<string, typeof pois>();
  for (const p of pois) {
    if (groupedIds.has(p.id)) continue;
    const url = (p.address || '').trim().toLowerCase();
    if (url.startsWith('http')) {
      if (!urlMap.has(url)) urlMap.set(url, []);
      urlMap.get(url)!.push(p);
    }
  }

  for (const [, items] of urlMap.entries()) {
    if (items.length > 1) {
      items.forEach(it => groupedIds.add(it.id));
      duplicateGroups.push({
        groupId: `url-${items[0].id}`,
        groupTitle: items[0].name,
        matchType: 'url',
        matchReason: `Same Google Maps URL (${items.length} locations)`,
        recommendedKeepId: items[0].id,
        items: items.map(it => ({
          id: it.id,
          name: it.name,
          address: it.address,
          lat: it.lat,
          lng: it.lng,
          placeId: it.placeId || null,
          distanceKm: it.distanceKm || null,
          closestShopId: it.closestShopId || null,
        })),
      });
    }
  }

  // Phase 3: Group by Exact Name (for remaining items not grouped by coords)
  const nameMap = new Map<string, typeof pois>();
  for (const p of pois) {
    if (groupedIds.has(p.id)) continue;
    const normName = p.name.trim().toLowerCase();
    if (normName.length >= 3) {
      if (!nameMap.has(normName)) nameMap.set(normName, []);
      nameMap.get(normName)!.push(p);
    }
  }

  for (const [, items] of nameMap.entries()) {
    if (items.length > 1) {
      items.forEach(it => groupedIds.add(it.id));
      duplicateGroups.push({
        groupId: `name-${items[0].id}`,
        groupTitle: items[0].name,
        matchType: 'name',
        matchReason: `Exact same location name (${items.length} locations)`,
        recommendedKeepId: items[0].id,
        items: items.map(it => ({
          id: it.id,
          name: it.name,
          address: it.address,
          lat: it.lat,
          lng: it.lng,
          placeId: it.placeId || null,
          distanceKm: it.distanceKm || null,
          closestShopId: it.closestShopId || null,
        })),
      });
    }
  }

  // Sort groups: largest duplicate group first, then by matchType priority
  duplicateGroups.sort((a, b) => {
    if (b.items.length !== a.items.length) {
      return b.items.length - a.items.length;
    }
    const priority = { coords_and_name: 1, coords: 2, url: 3, name: 4 };
    return priority[a.matchType] - priority[b.matchType];
  });

  const totalRedundantCount = duplicateGroups.reduce((acc, g) => acc + (g.items.length - 1), 0);

  return {
    groups: duplicateGroups,
    totalPoisCount: pois.length,
    totalDuplicateGroups: duplicateGroups.length,
    totalRedundantCount,
  };
}

export async function deletePOIsAction(ids: string[], actorId?: string, actorName?: string) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
  actorId = authUser.id;
  actorName = authUser.name || authUser.email;
  if (!ids || ids.length === 0) return { success: true, count: 0 };
  const res = await prisma.pOI.deleteMany({
    where: { id: { in: ids } }
  });

  try {
    await prisma.activityLog.create({
      data: {
        entityId: ids.slice(0, 3).join(','),
        entityType: 'poi',
        action: 'bulk_delete',
        details: JSON.stringify({ count: res.count, deletedIds: ids }),
        userId: actorId || null,
        userName: actorName || 'Admin User',
      }
    });
  } catch (e: any) {
    console.error("Failed to write activity log for POI delete:", e.message);
  }

  return { success: true, count: res.count };
}
// SETTINGS
const settingUpdateLocks = new Map<string, Promise<any>>();

async function withSettingUpdateLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = settingUpdateLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((r) => {
    release = r;
  });
  const chained = prev.then(() => current);
  settingUpdateLocks.set(key, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (settingUpdateLocks.get(key) === chained) {
      settingUpdateLocks.delete(key);
    }
  }
}

function mergeIdKeyedJsonArray(
  baseJson: string | undefined,
  existingJson: string | null | undefined,
  incomingJson: string
): string {
  if (!baseJson || !existingJson) return incomingJson;
  try {
    const baseArr = JSON.parse(baseJson);
    const currArr = JSON.parse(existingJson);
    const incArr = JSON.parse(incomingJson);
    if (!Array.isArray(baseArr) || !Array.isArray(currArr) || !Array.isArray(incArr)) {
      return incomingJson;
    }
    const baseMap = new Map<string, any>(baseArr.filter((x) => x && x.id).map((x) => [String(x.id), x]));
    const currMap = new Map<string, any>(currArr.filter((x) => x && x.id).map((x) => [String(x.id), x]));
    const merged: any[] = [];
    const includedIds = new Set<string>();

    for (const incItem of incArr) {
      if (!incItem || !incItem.id) {
        merged.push(incItem);
        continue;
      }
      const id = String(incItem.id);
      const baseItem = baseMap.get(id);
      const currItem = currMap.get(id);
      if (baseItem && JSON.stringify(baseItem) === JSON.stringify(incItem)) {
        // Caller did not modify this item -> preserve latest DB version if it wasn't deleted in DB
        if (currItem) {
          merged.push(currItem);
          includedIds.add(id);
        }
      } else {
        // Caller modified or added this item
        merged.push(currItem ? { ...currItem, ...incItem } : incItem);
        includedIds.add(id);
      }
    }

    // Preserve items added concurrently in DB that weren't in baseArr
    for (const currItem of currArr) {
      if (!currItem || !currItem.id) continue;
      const id = String(currItem.id);
      if (!baseMap.has(id) && !includedIds.has(id)) {
        merged.push(currItem);
        includedIds.add(id);
      }
    }

    return JSON.stringify(merged);
  } catch {
    return incomingJson;
  }
}

const BLOCKED_CLIENT_SETTING_KEYS = new Set([
  'auth_session_revocations',
  'rider_daily_reset_date',
  'whatsapp_baileys_auth_backup',
  'whatsapp_qr_recent_sent_msgs',
  'whatsapp_qr_socket_lease',
  'whatsapp_qr_pending_qr',
]);

function isBlockedInternalSettingKey(key: string): boolean {
  return (
    BLOCKED_CLIENT_SETTING_KEYS.has(key) ||
    key.startsWith('rider_gps_at:') ||
    key.startsWith('wa_qr_relay_') ||
    key.startsWith('TLS_LINE_REPLY_TOKEN:')
  );
}

function isAdminOnlySettingKey(key: string): boolean {
  if (!key) return true;
  if (
    key === 'googleMapsApiKey' ||
    key === 'enableGoogleApi' ||
    key === 'enableCustomerPortal' ||
    key === 'walkinCustomerPopupBranchIds' ||
    key === 'sessionTimeoutMinutes' ||
    key === 'riderCommissionPerKm' ||
    key === 'riderCommissionPerKm_BKK' ||
    key === 'riderCommissionPerKm_PTY' ||
    key === 'vatType' ||
    key === 'vatRate' ||
    key === 'paymentChannels' ||
    key === 'TLS_SOCIAL_CHANNEL_CONFIG_V1' ||
    key === 'TLS_SOCIAL_CONFIG_V1' ||
    key === 'TLS_SUPPLY_PERMISSIONS_V1' ||
    key.startsWith('wise') ||
    key.startsWith('line') ||
    key.startsWith('promptpay')
  ) {
    return true;
  }
  return false;
}

function sanitizeChecklistBlobUrls(obj: any): any {
  if (!obj || typeof obj !== 'object') return obj;
  if (!Array.isArray(obj.items)) return obj;
  return {
    ...obj,
    items: obj.items.map((it: any) => {
      if (!it || typeof it !== 'object') return it;
      const cleanPhotos = Array.isArray(it.photos)
        ? it.photos.filter((u: unknown) => typeof u === 'string' && !u.startsWith('blob:'))
        : it.photos;
      const cleanPieceDetails = Array.isArray(it.pieceDetails)
        ? it.pieceDetails.map((p: any) =>
            p && typeof p === 'object' && Array.isArray(p.photos)
              ? { ...p, photos: p.photos.filter((u: unknown) => typeof u === 'string' && !u.startsWith('blob:')) }
              : p
          )
        : it.pieceDetails;
      return {
        ...it,
        ...(cleanPhotos !== undefined ? { photos: cleanPhotos } : {}),
        ...(cleanPieceDetails !== undefined ? { pieceDetails: cleanPieceDetails } : {}),
      };
    }),
  };
}

export async function getJobChecklistSettingAction(jobId: string): Promise<string | null> {
  await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  const trimmedId = String(jobId || '').trim();
  if (!trimmedId) return null;
  const row = await prisma.setting.findUnique({
    where: { key: `job_checklist:${trimmedId}` },
    select: { value: true },
  });
  return row?.value ?? null;
}

export async function updateSettingAction(key: string, value: string, options?: { baseValue?: string }) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  if (isBlockedInternalSettingKey(key)) {
    throw new Error('Forbidden: Protected internal system setting cannot be modified directly');
  }
  if (isAdminOnlySettingKey(key) && !isAdminOrSuperadmin(authUser)) {
    throw new Error('Forbidden: Administrator privileges required to modify this setting');
  }

  // Ignore masked placeholder values so admins never overwrite stored secrets with mask characters
  if ((key === 'googleMapsApiKey' || key === 'wiseApiToken' || key === 'lineChannelAccessToken' || key === 'lineChannelSecret') && /^•+$/.test(value.trim())) {
    const existing = await prisma.setting.findUnique({ where: { key } });
    return existing || { key, value: '' };
  }

  const isCommissionKey =
    key === 'riderCommissionPerKm' ||
    key === 'riderCommissionPerKm_BKK' ||
    key === 'riderCommissionPerKm_PTY';
  const prevSettingRow = isCommissionKey
    ? await prisma.setting.findUnique({ where: { key }, select: { value: true } })
    : null;

  const isJobChecklistKey = key.startsWith('job_checklist:');
  let checklistAuditMeta: {
    jobId: string;
    prevStage: string | null;
    nextStage: string | null;
    totalPieces: number;
    prevTotalPieces: number;
    prevLineCount: number;
    nextLineCount: number;
    removedItems: Array<{ id: string; name: string; qty: number }>;
    hadBaseValue: boolean;
    wasConcurrentEdit: boolean;
    latestAction: string | null;
  } | null = null;

  const result = await withSettingUpdateLock(key, async () => {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`setting:${key}`}))`;
      let finalValue = value;

      if (isJobChecklistKey) {
        const existing = await tx.setting.findUnique({ where: { key } });
        let existingObj: any = null;
        let incomingObj: any = null;
        let baseObj: any = null;
        try { existingObj = existing?.value ? JSON.parse(existing.value) : null; } catch {}
        try { incomingObj = value ? JSON.parse(value) : null; } catch {}
        try { baseObj = options?.baseValue ? JSON.parse(options.baseValue) : null; } catch {}

        if (incomingObj && typeof incomingObj === 'object') {
          incomingObj = sanitizeChecklistBlobUrls(incomingObj);

          const isNonCheckerStage = (s: unknown) =>
            typeof s === 'string' && s !== 'checking' && s !== 'recheck_required';

          // Guard: prevent accidental empty wipe of an already-counted active department checklist,
          // and preserve any missing garment lines in non-checker stages (no delete-row UI exists there).
          if (
            existingObj &&
            Array.isArray(existingObj.items) &&
            existingObj.items.length > 0 &&
            Array.isArray(incomingObj.items)
          ) {
            if (
              incomingObj.items.length === 0 &&
              incomingObj.stage !== 'checking' &&
              incomingObj.stage !== 'recheck_required'
            ) {
              incomingObj.items = existingObj.items;
            } else if (
              isNonCheckerStage(existingObj.stage) &&
              isNonCheckerStage(incomingObj.stage)
            ) {
              const incomingIds = new Set(
                incomingObj.items.map((it: any) => (it?.id ? String(it.id) : ''))
              );
              const missingInIncoming = existingObj.items.filter(
                (it: any) => it?.id && !incomingIds.has(String(it.id))
              );
              if (missingInIncoming.length > 0) {
                incomingObj.items = [...incomingObj.items, ...missingInIncoming];
              }
            }
          }

          // OCC: check if another staff member modified this checklist concurrently (including when baseValue is missing/empty)
          const existingHasData = Boolean(
            existingObj &&
              ((Array.isArray(existingObj.items) && existingObj.items.length > 0) ||
                (existingObj.stage && existingObj.stage !== 'checking') ||
                (Array.isArray(existingObj.history) && existingObj.history.length > 0))
          );
          const isConcurrentEdit = Boolean(
            existingObj &&
              ((existingObj.updatedAt && existingObj.updatedAt !== baseObj?.updatedAt) ||
                (!baseObj && existingHasData))
          );

          if (isConcurrentEdit) {
            if (existingObj.stage !== incomingObj.stage) {
              const actor = existingObj.history?.[0]?.actorName || 'another staff member';
              throw new Error(
                `CONFLICT: Checklist was already updated to "${existingObj.stage}" by ${actor}. Please refresh.`
              );
            }

            // Same stage concurrent edit: 3-way merge garment lines & deduplicate history
            const mergedItemsJson = mergeIdKeyedJsonArray(
              JSON.stringify(Array.isArray(baseObj?.items) ? baseObj.items : []),
              JSON.stringify(Array.isArray(existingObj.items) ? existingObj.items : []),
              JSON.stringify(Array.isArray(incomingObj.items) ? incomingObj.items : [])
            );
            try {
              const mergedItems = JSON.parse(mergedItemsJson);
              if (Array.isArray(mergedItems)) {
                incomingObj.items = mergedItems;
              }
            } catch {}

            const histMap = new Map<string, any>();
            for (const h of [
              ...(Array.isArray(incomingObj.history) ? incomingObj.history : []),
              ...(Array.isArray(existingObj.history) ? existingObj.history : []),
            ]) {
              if (h && h.id && !histMap.has(String(h.id))) {
                histMap.set(String(h.id), h);
              }
            }
            incomingObj.history = Array.from(histMap.values()).sort((a, b) =>
              String(b?.timestamp || '').localeCompare(String(a?.timestamp || ''))
            );

            if (existingObj.departmentAssignees || incomingObj.departmentAssignees) {
              incomingObj.departmentAssignees = {
                ...(existingObj.departmentAssignees || {}),
                ...(incomingObj.departmentAssignees || {}),
              };
            }
            if (!incomingObj.activeAssignee && existingObj.activeAssignee) {
              incomingObj.activeAssignee = existingObj.activeAssignee;
            }
          }

          // Stamp updatedAt with server clock monotonically so client clock skew
          // can never cause another device to reject newer DB checklist updates
          const existingUpdatedMs = existingObj?.updatedAt ? Date.parse(existingObj.updatedAt) : 0;
          const monotonicUpdatedMs = Math.max(
            Date.now(),
            !isNaN(existingUpdatedMs) && existingUpdatedMs > 0 ? existingUpdatedMs + 1 : 0
          );
          incomingObj.updatedAt = new Date(monotonicUpdatedMs).toISOString();

          finalValue = JSON.stringify(incomingObj);
          const prevItems = Array.isArray(existingObj?.items) ? existingObj.items : [];
          const nextItems = Array.isArray(incomingObj.items) ? incomingObj.items : [];
          const prevTotalPieces = prevItems.reduce(
            (s: number, it: any) => s + (Number(it?.checkerQty) || 0),
            0
          );
          const totalPieces = nextItems.reduce(
            (s: number, it: any) => s + (Number(it?.checkerQty) || 0),
            0
          );
          const nextItemIds = new Set(nextItems.map((it: any) => (it?.id ? String(it.id) : '')));
          const removedItems = prevItems
            .filter((it: any) => it?.id && !nextItemIds.has(String(it.id)))
            .map((it: any) => ({
              id: String(it.id),
              name: String(it.name || ''),
              qty: Number(it?.checkerQty) || 0,
            }));
          checklistAuditMeta = {
            jobId: key.slice('job_checklist:'.length),
            prevStage: existingObj?.stage || null,
            nextStage: incomingObj.stage || null,
            totalPieces,
            prevTotalPieces,
            prevLineCount: prevItems.length,
            nextLineCount: nextItems.length,
            removedItems,
            hadBaseValue: Boolean(baseObj),
            wasConcurrentEdit: isConcurrentEdit,
            latestAction: incomingObj.history?.[0]?.action || null,
          };
        }
      } else if (options?.baseValue !== undefined) {
        const existing = await tx.setting.findUnique({ where: { key } });
        if (existing?.value) {
          finalValue = mergeIdKeyedJsonArray(options.baseValue, existing.value, value);
        }
      }

      return tx.setting.upsert({
        where: { key },
        update: { value: finalValue },
        create: { key, value: finalValue },
      });
    });
  });

  patchSettingsInCache({ [key]: result.value });

  if (isSafeUiPollSettingKey(key)) {
    publishOrderEvent({
      type: 'setting.updated',
      settingKey: key,
      jobId: isJobChecklistKey ? key.slice('job_checklist:'.length) : undefined,
      updatedAt: new Date(),
      action: isJobChecklistKey ? 'checklist_update' : 'setting_update',
      actorId: authUser.id,
      actorName: authUser.name || authUser.email,
    }).catch(() => {});
  }

  if (
    isJobChecklistKey &&
    checklistAuditMeta &&
    (checklistAuditMeta as any).nextStage &&
    (checklistAuditMeta as any).prevStage !== (checklistAuditMeta as any).nextStage
  ) {
    const meta = checklistAuditMeta as {
      jobId: string;
      prevStage: string | null;
      nextStage: string | null;
      totalPieces: number;
      latestAction: string | null;
    };
    await prisma.activityLog
      .create({
        data: {
          entityType: 'job',
          entityId: meta.jobId,
          action: 'checklist_stage',
          userId: authUser.id,
          userName: authUser.name || authUser.email,
          details: JSON.stringify({
            fromStage: meta.prevStage,
            toStage: meta.nextStage,
            totalPieces: meta.totalPieces,
            latestAction: meta.latestAction,
          }),
        },
      })
      .catch(() => {});
  }

  if (
    isJobChecklistKey &&
    checklistAuditMeta &&
    (checklistAuditMeta as any).prevLineCount > 0 &&
    ((checklistAuditMeta as any).nextLineCount < (checklistAuditMeta as any).prevLineCount ||
      (checklistAuditMeta as any).totalPieces < (checklistAuditMeta as any).prevTotalPieces)
  ) {
    const meta = checklistAuditMeta as {
      jobId: string;
      prevStage: string | null;
      nextStage: string | null;
      totalPieces: number;
      prevTotalPieces: number;
      prevLineCount: number;
      nextLineCount: number;
      removedItems: Array<{ id: string; name: string; qty: number }>;
      hadBaseValue: boolean;
      wasConcurrentEdit: boolean;
      latestAction: string | null;
    };
    await prisma.activityLog
      .create({
        data: {
          entityType: 'job',
          entityId: meta.jobId,
          action: 'checklist_items_reduced',
          userId: authUser.id,
          userName: authUser.name || authUser.email,
          details: JSON.stringify({
            stage: meta.nextStage,
            prevStage: meta.prevStage,
            prevLineCount: meta.prevLineCount,
            nextLineCount: meta.nextLineCount,
            prevTotalPieces: meta.prevTotalPieces,
            nextTotalPieces: meta.totalPieces,
            removedItems: meta.removedItems,
            hadBaseValue: meta.hadBaseValue,
            wasConcurrentEdit: meta.wasConcurrentEdit,
          }),
        },
      })
      .catch(() => {});
  }

  if (isCommissionKey) {
    const rate = parseFloat(value);
    await prisma.activityLog
      .create({
        data: {
          entityType: 'setting',
          entityId: key,
          action: 'update',
          userId: authUser.id,
          userName: authUser.name || authUser.email,
          details: JSON.stringify({
            key,
            from: prevSettingRow?.value ?? null,
            to: result.value,
          }),
        },
      })
      .catch(() => {});

    if (!isNaN(rate) && rate >= 0) {
      const clampedRate = Math.max(0, rate);
      schedulePostCommitTask(async () => {
        if (key === 'riderCommissionPerKm_BKK') {
          await recalculateActiveJobCommissionsByZone({ BKK: clampedRate });
        } else if (key === 'riderCommissionPerKm_PTY') {
          await recalculateActiveJobCommissionsByZone({ PTY: clampedRate });
        } else {
          const overrideRows = await prisma.setting.findMany({
            where: { key: { in: ['riderCommissionPerKm_BKK', 'riderCommissionPerKm_PTY'] } },
          });
          const hasBkk = overrideRows.some((r) => r.key === 'riderCommissionPerKm_BKK' && r.value !== '');
          const hasPty = overrideRows.some((r) => r.key === 'riderCommissionPerKm_PTY' && r.value !== '');
          await recalculateActiveJobCommissionsByZone({
            ...(hasBkk ? {} : { BKK: clampedRate }),
            ...(hasPty ? {} : { PTY: clampedRate }),
          });
        }
      });
    }
  }

  return result;
}

const COMMISSION_SETTING_KEYS = [
  'riderCommissionPerKm',
  'riderCommissionPerKm_BKK',
  'riderCommissionPerKm_PTY',
] as const;

async function recalculateActiveJobCommissionsByZone(zoneRates: { BKK?: number; PTY?: number }) {
  try {
    const shops = await prisma.shopLocation.findMany({
      select: { id: true, area: true, name: true },
    });
    const ptySet = new Set<string>(['SHOP-MOLCJ2X8']);
    for (const s of shops) {
      const areaUpper = String(s.area || '').trim().toUpperCase();
      const nameLower = String(s.name || '').trim().toLowerCase();
      if (areaUpper === 'PTY' || areaUpper === 'PATTAYA' || nameLower.includes('pattaya')) {
        ptySet.add(s.id);
      }
    }
    const ptyBranchIds = Array.from(ptySet);

    const runZoneSql = async (zone: 'BKK' | 'PTY', rate: number) => {
      const safeRate = Math.max(0, rate);
      if (zone === 'PTY') {
        await prisma.$executeRaw`
          UPDATE "Job"
          SET "pickupCommission" = GREATEST(0, FLOOR("pickupDistance") * ${safeRate})
          WHERE "pickupDistance" > 0
            AND "branchId" = ANY(${ptyBranchIds}::text[])
            AND ("remark" IS NULL OR ("remark" NOT LIKE '%Rewash%' AND "remark" NOT LIKE '%No Rider Comm%'))
            AND (
              ("remark" IS NULL OR "remark" NOT LIKE '%Free Delivery%')
              OR "customerId" IN (SELECT "id" FROM "Customer" WHERE "isCorporate" = true AND ("corporateCommissionType" = 'default' OR "corporateCommissionType" IS NULL))
            )
            AND ("customerId" IS NULL OR "customerId" NOT IN (SELECT "id" FROM "Customer" WHERE "isVIP" = true OR ("isCorporate" = true AND "corporateCommissionType" IS NOT NULL AND "corporateCommissionType" != 'default')))
            AND "status" NOT IN ('billing', 'completed', 'cancel')
        `;
        await prisma.$executeRaw`
          UPDATE "Job"
          SET "deliveryCommission" = GREATEST(0, FLOOR("deliveryDistance") * ${safeRate})
          WHERE "deliveryDistance" > 0
            AND "branchId" = ANY(${ptyBranchIds}::text[])
            AND ("remark" IS NULL OR ("remark" NOT LIKE '%Rewash%' AND "remark" NOT LIKE '%No Rider Comm%'))
            AND (
              ("remark" IS NULL OR "remark" NOT LIKE '%Free Delivery%')
              OR "customerId" IN (SELECT "id" FROM "Customer" WHERE "isCorporate" = true AND ("corporateCommissionType" = 'default' OR "corporateCommissionType" IS NULL))
            )
            AND ("customerId" IS NULL OR "customerId" NOT IN (SELECT "id" FROM "Customer" WHERE "isVIP" = true OR ("isCorporate" = true AND "corporateCommissionType" IS NOT NULL AND "corporateCommissionType" != 'default')))
            AND "status" NOT IN ('completed', 'cancel')
        `;
      } else {
        await prisma.$executeRaw`
          UPDATE "Job"
          SET "pickupCommission" = GREATEST(0, FLOOR("pickupDistance") * ${safeRate})
          WHERE "pickupDistance" > 0
            AND ("branchId" IS NULL OR NOT ("branchId" = ANY(${ptyBranchIds}::text[])))
            AND ("remark" IS NULL OR ("remark" NOT LIKE '%Rewash%' AND "remark" NOT LIKE '%No Rider Comm%'))
            AND (
              ("remark" IS NULL OR "remark" NOT LIKE '%Free Delivery%')
              OR "customerId" IN (SELECT "id" FROM "Customer" WHERE "isCorporate" = true AND ("corporateCommissionType" = 'default' OR "corporateCommissionType" IS NULL))
            )
            AND ("customerId" IS NULL OR "customerId" NOT IN (SELECT "id" FROM "Customer" WHERE "isVIP" = true OR ("isCorporate" = true AND "corporateCommissionType" IS NOT NULL AND "corporateCommissionType" != 'default')))
            AND "status" NOT IN ('billing', 'completed', 'cancel')
        `;
        await prisma.$executeRaw`
          UPDATE "Job"
          SET "deliveryCommission" = GREATEST(0, FLOOR("deliveryDistance") * ${safeRate})
          WHERE "deliveryDistance" > 0
            AND ("branchId" IS NULL OR NOT ("branchId" = ANY(${ptyBranchIds}::text[])))
            AND ("remark" IS NULL OR ("remark" NOT LIKE '%Rewash%' AND "remark" NOT LIKE '%No Rider Comm%'))
            AND (
              ("remark" IS NULL OR "remark" NOT LIKE '%Free Delivery%')
              OR "customerId" IN (SELECT "id" FROM "Customer" WHERE "isCorporate" = true AND ("corporateCommissionType" = 'default' OR "corporateCommissionType" IS NULL))
            )
            AND ("customerId" IS NULL OR "customerId" NOT IN (SELECT "id" FROM "Customer" WHERE "isVIP" = true OR ("isCorporate" = true AND "corporateCommissionType" IS NOT NULL AND "corporateCommissionType" != 'default')))
            AND "status" NOT IN ('completed', 'cancel')
        `;
      }
    };

    if (zoneRates.PTY !== undefined && !isNaN(zoneRates.PTY) && zoneRates.PTY >= 0) {
      await runZoneSql('PTY', zoneRates.PTY);
    }
    if (zoneRates.BKK !== undefined && !isNaN(zoneRates.BKK) && zoneRates.BKK >= 0) {
      await runZoneSql('BKK', zoneRates.BKK);
    }

    invalidateDbCache('jobs');
  } catch (err: any) {
    console.error('Failed to update active job commissions on setting change:', err?.message || err);
  }
}

export async function updateSettingsBatchAction(entries: Record<string, string>) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  const cleanEntries: Array<[string, string]> = [];

  for (const [key, rawVal] of Object.entries(entries || {})) {
    if (!key) continue;
    if (isBlockedInternalSettingKey(key)) {
      throw new Error(`Forbidden: Protected internal system setting (${key})`);
    }
    if (isAdminOnlySettingKey(key) && !isAdminOrSuperadmin(authUser)) {
      throw new Error(`Forbidden: Administrator privileges required to modify ${key}`);
    }
    const val = String(rawVal ?? '');
    if (
      (key === 'googleMapsApiKey' ||
        key === 'wiseApiToken' ||
        key === 'lineChannelAccessToken' ||
        key === 'lineChannelSecret') &&
      /^•+$/.test(val.trim())
    ) {
      continue;
    }
    cleanEntries.push([key, val]);
  }

  if (cleanEntries.length === 0) {
    return { success: true };
  }

  const changedCommissionEntries = cleanEntries.filter(([k]) =>
    (COMMISSION_SETTING_KEYS as readonly string[]).includes(k)
  );
  const prevCommissionMap: Record<string, string | null> = {};
  if (changedCommissionEntries.length > 0) {
    const existingRows = await prisma.setting.findMany({
      where: { key: { in: [...COMMISSION_SETTING_KEYS] } },
    });
    for (const k of COMMISSION_SETTING_KEYS) {
      prevCommissionMap[k] = existingRows.find((r) => r.key === k)?.value ?? null;
    }
  }

  await prisma.$transaction(
    cleanEntries.map(([key, value]) =>
      prisma.setting.upsert({
        where: { key },
        update: { value },
        create: { key, value },
      })
    )
  );

  patchSettingsInCache(Object.fromEntries(cleanEntries));

  if (changedCommissionEntries.length > 0) {
    const newCommMap = Object.fromEntries(changedCommissionEntries);
    const changes: Record<string, { from: string | null; to: string }> = {};
    for (const [k, v] of changedCommissionEntries) {
      changes[k] = { from: prevCommissionMap[k] ?? null, to: v };
    }
    await prisma.activityLog
      .create({
        data: {
          entityType: 'setting',
          entityId: 'riderCommissionPerKm',
          action: 'update',
          userId: authUser.id,
          userName: authUser.name || authUser.email,
          details: JSON.stringify(changes),
        },
      })
      .catch(() => {});

    const zoneRates: { BKK?: number; PTY?: number } = {};
    const bkkRaw = newCommMap.riderCommissionPerKm_BKK ?? (prevCommissionMap.riderCommissionPerKm_BKK == null ? newCommMap.riderCommissionPerKm : undefined);
    const ptyRaw = newCommMap.riderCommissionPerKm_PTY ?? (prevCommissionMap.riderCommissionPerKm_PTY == null ? newCommMap.riderCommissionPerKm : undefined);
    if (bkkRaw !== undefined) {
      const parsedBkk = parseFloat(bkkRaw);
      if (!isNaN(parsedBkk) && parsedBkk >= 0) zoneRates.BKK = Math.max(0, parsedBkk);
    }
    if (ptyRaw !== undefined) {
      const parsedPty = parseFloat(ptyRaw);
      if (!isNaN(parsedPty) && parsedPty >= 0) zoneRates.PTY = Math.max(0, parsedPty);
    }
    if (zoneRates.BKK !== undefined || zoneRates.PTY !== undefined) {
      schedulePostCommitTask(async () => {
        await recalculateActiveJobCommissionsByZone(zoneRates);
      });
    }
  }

  return { success: true };
}

export async function addJobLogAction(id: string, logEntry: any, actorId?: string, actorName?: string) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true });
  actorId = authUser.id;
  actorName = authUser.name || authUser.email;
  return withJobUpdateLock(id, async () => {
    const { updated, updatedJson } = await prisma.$transaction(async (tx) => {
      await lockJobRowForUpdate(tx, id);
      const job = await tx.job.findUnique({ where: { id } });
      if (!job) throw new Error('Job not found');
      if (!canUserAccessJob(authUser, job)) throw new Error('403 Forbidden: Access denied to this job');
      let notes: any[] = [];
      let payments: any[] = [];
      let isStructured = false;

      let existingObj: any = {};

      if (job.adminNotesJson) {
        try {
          const parsed = JSON.parse(job.adminNotesJson);
          if (parsed && typeof parsed === 'object') {
            existingObj = parsed;
            if (Array.isArray(parsed.notes) || Array.isArray(parsed.payments)) {
              isStructured = true;
              notes = Array.isArray(parsed.notes) ? parsed.notes : [];
              payments = Array.isArray(parsed.payments) ? parsed.payments : [];
            } else if (Array.isArray(parsed)) {
              notes = parsed;
            }
          }
        } catch (e) {
          notes = [];
        }
      }
      notes.push(logEntry);

      let nextJson: string;
      if (isStructured || payments.length > 0 || existingObj.isTaxInvoiceRequested !== undefined) {
        nextJson = JSON.stringify({ ...existingObj, payments, notes });
      } else {
        nextJson = JSON.stringify(notes);
      }

      const savedJob = await tx.job.update({ 
        where: { id }, 
        data: { adminNotesJson: nextJson } 
      });
      return { updated: savedJob, updatedJson: nextJson };
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: id,
          entityType: 'job',
          action: 'update',
          details: JSON.stringify({ adminNotesJson: updatedJson }),
          userId: actorId || null,
          userName: actorName || null,
          createdAt: updated.updatedAt,
        }
      });
    } catch (err: any) {
      console.error("Failed to write ActivityLog on addJobLogAction:", err.message);
    }

    await publishOrderEvent({
      type: 'job.updated',
      job: updated,
      action: 'note_added',
      changedFields: ['adminNotesJson'],
      actorId: actorId,
      actorName: actorName,
    });

    return updated;
  });
}

export async function diagnoseJobAction(jobId: string) {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (job && !canUserAccessJob(authUser, job)) return { success: false, error: '403 Forbidden' };
    if (!job) {
      return { success: false, error: 'Job not found' };
    }
    const gcsFiles = await listFilesForJob(jobId, [job.createdAt, job.updatedAt, job.completedAt]);
    return {
      success: true,
      job: {
        id: job.id,
        customerName: job.customerName,
        status: job.status,
        subStatus: job.subStatus,
        pickupRiderId: job.pickupRiderId,
        deliveryRiderId: job.deliveryRiderId,
        pickupProofImageUrl: job.pickupProofImageUrl,
        deliveryProofImageUrl: job.deliveryProofImageUrl,
        proofImageUrl: job.proofImageUrl,
        legsJson: job.legsJson,
        pickupCommission: job.pickupCommission,
        deliveryCommission: job.deliveryCommission,
      },
      gcsFiles
    };
  } catch (error: any) {
    console.error('Failed in diagnoseJobAction:', error);
    return { success: false, error: error.message || 'Diagnostic failed' };
  }
}

export async function resolveJobDiscrepancyAction(
  jobId: string,
  legType: 'pickup' | 'delivery',
  fileUrls: string[],
  actorId?: string,
  actorName?: string
) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    actorId = authUser.id;
    actorName = authUser.name || authUser.email;
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (job && !canUserAccessJob(authUser, job)) return { success: false, error: '403 Forbidden' };
    if (!job) return { success: false, error: 'Job not found' };

    const proofJson = JSON.stringify(fileUrls);
    const now = new Date();

    const currentLegs = JSON.parse(job.legsJson || '{}');
    let updatedLegs = { ...currentLegs };
    let updateData: any = {};
    let riderId = '';
    let commission = 0;
    let type = '';

    if (legType === 'pickup') {
      updateData = {
        status: 'billing',
        pickupProofImageUrl: proofJson,
      };
      updatedLegs.pickupOutbound = {
        ...updatedLegs.pickupOutbound,
        status: 'completed',
        completedAt: now,
      };
      updatedLegs.pickupInbound = {
        ...updatedLegs.pickupInbound,
        status: 'completed',
        completedAt: now,
      };
      riderId = job.pickupRiderId || '';
      commission = job.pickupCommission || 0;
      type = 'commission_pickup';
    } else {
      updateData = {
        status: 'completed',
        deliveryProofImageUrl: proofJson,
        proofImageUrl: fileUrls[0] || null,
        completedAt: now,
      };
      updatedLegs.deliveryOutbound = {
        ...updatedLegs.deliveryOutbound,
        status: 'completed',
        completedAt: now,
      };
      updatedLegs.deliveryInbound = {
        ...updatedLegs.deliveryInbound,
        status: 'completed',
        completedAt: now,
      };
      riderId = job.deliveryRiderId || '';
      commission = job.deliveryCommission || 0;
      type = 'commission_delivery';
    }

    updateData.legsJson = JSON.stringify(updatedLegs);

    // Update job
    const updatedJobRecord = await prisma.job.update({
      where: { id: jobId },
      data: updateData,
    });

    // Sync commissions based on payment eligibility (CSO Paid & SHOP Paid)
    await syncRiderCommissionsForJob(jobId);

    // Write Activity Log
    await prisma.activityLog.create({
      data: {
        entityId: jobId,
        entityType: 'job',
        action: 'update',
        details: JSON.stringify({
          status: updateData.status,
          ...(legType === 'pickup'
            ? { pickupProofImageUrl: proofJson }
            : { deliveryProofImageUrl: proofJson, proofImageUrl: updateData.proofImageUrl })
        }),
        userId: actorId || 'system-diag',
        userName: actorName || 'Diagnostics Recovery'
      }
    });

    await publishOrderEvent({
      type: 'job.updated',
      job: updatedJobRecord,
      action: 'resolve_discrepancy',
      changedFields: ['status', 'legsJson'],
      actorId: actorId || 'system-diag',
      actorName: actorName || 'Diagnostics Recovery',
    });

    return { success: true };
  } catch (error) {
    console.error('Failed in resolveJobDiscrepancyAction:', error);
    return { success: false, error: (error as Error).message || 'Resolve failed' };
  }
}

// CASHIER SHIFT OPERATIONS

/**
 * Lightweight combined check: returns user + branch open shifts in ONE round-trip.
 * Does NOT load job stats — use getOpenShiftAction for full stats (POS tab only).
 */
export async function getShiftStatusAction(userId: string, branchId?: string) {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'], targetBranchId: branchId || null });
    const [userShift, branchShift] = await Promise.all([
      prisma.cashierShift.findFirst({ where: { userId, status: 'open' }, orderBy: { openedAt: 'desc' } }),
      branchId ? prisma.cashierShift.findFirst({ where: { branchId, status: 'open' }, orderBy: { openedAt: 'desc' } }) : Promise.resolve(null)
    ]);
    return { userShift, branchShift };
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('Unauthorized:')) {
      return { userShift: null, branchShift: null };
    }
    console.error("Error in getShiftStatusAction:", e);
    return { userShift: null, branchShift: null };
  }
}

function calculateShiftSales(
  shift: { id: string; startingCash: number },
  jobs: Array<{
    shiftId?: string | null;
    totalAmount: number | null;
    paymentChannel: string | null;
    status: string;
    isPaid: boolean;
    isShopPaid?: boolean;
    source?: string | null;
    adminNotesJson: string | null;
  }>,
  cashRefunds: number = 0
) {
  let cashSales = 0, transferSales = 0, cardSales = 0, creditSales = 0;
  let totalOrders = 0, cashOrders = 0, transferOrders = 0, cardOrders = 0, creditOrders = 0;

  for (const job of jobs) {
    if (job.status === 'cancel') continue;
    if (!job.isShopPaid && !(job.source === 'pos' && job.isPaid)) continue;

    let hasStructuredPayments = false;
    let usedCash = false, usedTransfer = false, usedCard = false, usedCredit = false;

    // Parse structured payment records from adminNotesJson (supports split payments & All Jobs payments)
    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (parsed && Array.isArray(parsed.payments) && parsed.payments.length > 0) {
          hasStructuredPayments = true;
          for (const pay of parsed.payments) {
            // Only count payments that belong to THIS shift
            if (pay.shiftId) {
              if (pay.shiftId !== shift.id) continue;
            } else {
              if (job.shiftId && job.shiftId !== shift.id) continue;
            }
            const method = (pay.method || '').toLowerCase();
            const ch = (pay.channel || '').toLowerCase();
            const amount = Number(pay.amount) || 0;
            if (method === 'cash' || ch.includes('cash')) { cashSales += amount; usedCash = true; }
            else if (method === 'transfer' || ch.includes('transfer') || ch.includes('promptpay') || ch.includes('qr')) { transferSales += amount; usedTransfer = true; }
            else if (method === 'card' || ch.includes('card')) { cardSales += amount; usedCard = true; }
            else if (method === 'credit' || ch.includes('member') || ch.includes('wallet') || ch.includes('deduct') || ch.includes('credit')) { creditSales += amount; usedCredit = true; }
          }
        }
      } catch (e) {
        // Fall back to legacy check
      }
    }

    // Legacy fallback: single paymentChannel when adminNotesJson has no payments array
    if (!hasStructuredPayments && (!job.shiftId || job.shiftId === shift.id)) {
      const amount = job.totalAmount || 0;
      const ch = (job.paymentChannel || '').toLowerCase();
      if (ch === 'cash / cod' || ch === 'cash' || ch.includes('cash')) { cashSales += amount; usedCash = true; }
      else if (ch === 'transfer' || ch.includes('transfer') || ch.includes('promptpay') || ch.includes('qr')) { transferSales += amount; usedTransfer = true; }
      else if (ch === 'credit card' || ch === 'card' || ch.includes('card')) { cardSales += amount; usedCard = true; }
      else if (ch === 'hq/credit' || ch === 'credit' || ch.includes('member') || ch.includes('wallet') || ch.includes('deduct')) { creditSales += amount; usedCredit = true; }
      // Notice: unknown payment channels are NEVER counted as cash
    }

    if (usedCash || usedTransfer || usedCard || usedCredit) {
      totalOrders++;
      if (usedCash) cashOrders++;
      if (usedTransfer) transferOrders++;
      if (usedCard) cardOrders++;
      if (usedCredit) creditOrders++;
    }
  }

  const expectedCash = Math.max(0, shift.startingCash + cashSales - cashRefunds);
  return {
    cashSales,
    transferSales,
    cardSales,
    creditSales,
    cashRefunds,
    expectedCash,
    totalOrders,
    cashOrders,
    transferOrders,
    cardOrders,
    creditOrders
  };
}

export async function getOpenShiftAction(userId: string) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  try {
    const shift = await prisma.cashierShift.findFirst({
      where: { userId, status: 'open' },
      orderBy: { openedAt: 'desc' }
    });
    if (!shift) return null;

    const [jobs, refunds] = await Promise.all([
      prisma.job.findMany({
        where: {
          OR: [
            { shiftId: shift.id },
            { branchId: shift.branchId, adminNotesJson: { contains: shift.id } }
          ]
        },
        select: { shiftId: true, totalAmount: true, paymentChannel: true, status: true, isPaid: true, isShopPaid: true, source: true, adminNotesJson: true }
      }),
      prisma.jobRefund.findMany({
        where: { shiftId: shift.id, shiftAffected: true },
        select: { refundAmount: true, refundChannel: true, originalChannel: true }
      })
    ]);

    const cashRefunds = refunds
      .filter(r => r.refundChannel === 'cash' || (!r.refundChannel && r.originalChannel === 'Cash / COD'))
      .reduce((s, r) => s + (r.refundAmount || 0), 0);

    const stats = calculateShiftSales(shift, jobs, cashRefunds);

    return {
      ...shift,
      ...stats
    };
  } catch (e) {
    console.error("Error in getOpenShiftAction:", e);
    return null;
  }
}

export async function getBranchOpenShiftAction(branchId: string) {
  await assertServerActionAuthorized({ forbidRoles: ['rider'], targetBranchId: branchId || null });
  try {
    const shift = await prisma.cashierShift.findFirst({
      where: { branchId, status: 'open' },
      orderBy: { openedAt: 'desc' }
    });
    if (!shift) return null;

    const [jobs, refunds] = await Promise.all([
      prisma.job.findMany({
        where: {
          OR: [
            { shiftId: shift.id },
            { branchId: shift.branchId, adminNotesJson: { contains: shift.id } }
          ]
        },
        select: { shiftId: true, totalAmount: true, paymentChannel: true, status: true, isPaid: true, isShopPaid: true, source: true, adminNotesJson: true }
      }),
      prisma.jobRefund.findMany({
        where: { shiftId: shift.id, shiftAffected: true },
        select: { refundAmount: true, refundChannel: true, originalChannel: true }
      })
    ]);

    const cashRefunds = refunds
      .filter(r => r.refundChannel === 'cash' || (!r.refundChannel && r.originalChannel === 'Cash / COD'))
      .reduce((s, r) => s + (r.refundAmount || 0), 0);

    const stats = calculateShiftSales(shift, jobs, cashRefunds);

    return {
      ...shift,
      ...stats
    };
  } catch (e) {
    console.error("Error in getBranchOpenShiftAction:", e);
    return null;
  }
}

export async function openShiftAction(data: { userId: string, userName: string, branchId: string, startingCash: number, notes?: string }) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    data.userId = authUser.id;
    data.userName = authUser.name || authUser.email;
    const startingCashNum = Number(data.startingCash);
    if (!Number.isFinite(startingCashNum) || startingCashNum < 0) {
      throw new Error("Invalid starting cash amount");
    }
    return await prisma.$transaction(async (tx) => {
      // Acquire transaction-scoped advisory locks on branchId & userId (in deterministic order) to prevent concurrent duplicate open shifts
      const lockKeys = [`shift:branch:${data.branchId}`, `shift:user:${data.userId}`].sort();
      for (const k of lockKeys) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${k}))`;
      }

      // Check if there is already an open shift for this branch
      const existingBranchOpen = await tx.cashierShift.findFirst({
        where: { branchId: data.branchId, status: 'open' },
        orderBy: { openedAt: 'desc' }
      });
      if (existingBranchOpen) {
        throw new Error(`Branch already has an active shift opened by ${existingBranchOpen.userName}.`);
      }

      const newShift = await tx.cashierShift.create({
        data: {
          userId: data.userId,
          userName: data.userName,
          branchId: data.branchId,
          startingCash: startingCashNum,
          expectedCash: startingCashNum,
          status: 'open',
          notes: data.notes || null,
        }
      });
      invalidateDbCache('jobs');
      return { success: true as const, shift: newShift };
    });
  } catch (e) {
    console.error("Error in openShiftAction:", e);
    return { success: false as const, error: (e as Error).message || "Failed to open shift" };
  }
}

export async function closeShiftAction(data: { shiftId: string, actualCash: number, notes?: string }) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CashierShift" WHERE id = ${data.shiftId} FOR UPDATE`;
      const shift = await tx.cashierShift.findUnique({
        where: { id: data.shiftId }
      });
      if (!shift) {
        throw new Error("Shift not found");
      }
      if (!isAdminOrSuperadmin(authUser) && authUser.branchId && authUser.branchId !== 'all' && shift.branchId !== authUser.branchId) {
        throw new Error("403 Forbidden: Cannot close shift for another branch");
      }
      if (shift.status === 'closed') {
        throw new Error("Shift is already closed");
      }

      // Fetch all jobs and cash refunds linked to this shift
      const [jobs, refunds] = await Promise.all([
        tx.job.findMany({
          where: {
            OR: [
              { shiftId: data.shiftId },
              { branchId: shift.branchId, adminNotesJson: { contains: data.shiftId } }
            ]
          },
          select: {
            shiftId: true,
            totalAmount: true,
            paymentChannel: true,
            status: true,
            isPaid: true,
            isShopPaid: true,
            source: true,
            adminNotesJson: true,
          }
        }),
        tx.jobRefund.findMany({
          where: { shiftId: data.shiftId, shiftAffected: true },
          select: {
            refundAmount: true,
            refundChannel: true,
            originalChannel: true,
          }
        })
      ]);

      const cashRefunds = refunds
        .filter(r => r.refundChannel === 'cash' || (!r.refundChannel && r.originalChannel === 'Cash / COD'))
        .reduce((s, r) => s + (r.refundAmount || 0), 0);

      const stats = calculateShiftSales(shift, jobs, cashRefunds);
      const shortageOverage = data.actualCash - stats.expectedCash;

      // Preserve opening notes when closing shift
      const existingNotes = shift.notes ? shift.notes.trim() : "";
      const closingNotes = data.notes ? data.notes.trim() : "";
      const combinedNotes = closingNotes 
        ? (existingNotes ? `${existingNotes} | [Closing]: ${closingNotes}` : `[Closing]: ${closingNotes}`)
        : (existingNotes || null);

      let closedShift;
      try {
        closedShift = await tx.cashierShift.update({
          where: { id: data.shiftId },
          data: {
            closedAt: new Date(),
            actualCash: data.actualCash,
            cashSales: stats.cashSales,
            transferSales: stats.transferSales,
            cardSales: stats.cardSales,
            creditSales: stats.creditSales,
            expectedCash: stats.expectedCash,
            shortageOverage,
            status: 'closed',
            notes: combinedNotes,
            totalOrders: stats.totalOrders,
            cashOrders: stats.cashOrders,
            transferOrders: stats.transferOrders,
            cardOrders: stats.cardOrders,
            creditOrders: stats.creditOrders,
          }
        });
      } catch (err: any) {
        // Fallback if production DB lacks the 5 order count columns (P2022)
        if (err?.code === 'P2022' || err?.message?.includes('column') || err?.message?.includes('does not exist')) {
          closedShift = await tx.cashierShift.update({
            where: { id: data.shiftId },
            data: {
              closedAt: new Date(),
              actualCash: data.actualCash,
              cashSales: stats.cashSales,
              transferSales: stats.transferSales,
              cardSales: stats.cardSales,
              creditSales: stats.creditSales,
              expectedCash: stats.expectedCash,
              shortageOverage,
              status: 'closed',
              notes: combinedNotes,
            }
          });
        } else {
          throw err;
        }
      }

      invalidateDbCache('jobs');
      return { success: true as const, shift: closedShift };
    });
  } catch (e) {
    console.error("Error in closeShiftAction:", e);
    return { success: false as const, error: (e as Error).message || "Failed to close shift" };
  }
}

export async function getClosedShiftsAction(branchId?: string) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'], targetBranchId: branchId || null });
  if (!isAdminOrSuperadmin(authUser) && authUser.branchId && authUser.branchId !== 'all') {
    branchId = authUser.branchId;
  }
  try {
    const shifts = await prisma.cashierShift.findMany({
      where: {
        status: 'closed',
        ...(branchId ? { branchId } : {})
      },
      orderBy: { closedAt: 'desc' },
      take: 100
    });
    return shifts;
  } catch (e) {
    console.error("Error in getClosedShiftsAction:", e);
    return [];
  }
}

export async function getOpenShiftsAction() {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  try {
    const shifts = await prisma.cashierShift.findMany({
      where: {
        status: 'open',
        ...(!isAdminOrSuperadmin(authUser) && authUser.branchId && authUser.branchId !== 'all' ? { branchId: authUser.branchId } : {}),
      },
      orderBy: { openedAt: 'desc' }
    });
    return shifts;
  } catch (e) {
    console.error("Error in getOpenShiftsAction:", e);
    return [];
  }
}




function isJobPaymentEligibleSync(job: { source?: string | null; type?: string | null; isPaid?: boolean | null; isShopPaid?: boolean | null }) {
  const isWalkIn = job.source === 'pos' || job.type === 'in_store';
  if (isWalkIn) {
    return job.isShopPaid === true;
  }
  return job.isPaid === true && job.isShopPaid === true;
}

export async function checkIsPaymentEligible(job: { source?: string | null; type?: string | null; isPaid?: boolean | null; isShopPaid?: boolean | null }) {
  await assertServerActionAuthorized();
  return isJobPaymentEligibleSync(job);
}

export async function syncRiderCommissionsForJob(jobId: string, preloadedJob?: any, skipAuth?: boolean) {
  if (!skipAuth) {
    await assertServerActionAuthorized();
  }
  try {
    const job = preloadedJob || (await prisma.job.findUnique({ where: { id: jobId } }));
    if (!job) return;

    // If the job was refunded (has refundId), the rider already did the physical trip — protect their earned commission from being reverted
    if (job.refundId) {
      return;
    }

    // If this is a reissued job (has refundedFromId), the commission was already earned on the original job — do not award duplicate commission
    if (job.refundedFromId) {
      return;
    }

    const isEligible = isJobPaymentEligibleSync(job);

    // Check if Rewash or No Rider Commission is set via remark or adminNotesJson
    let isZeroCommForced = Boolean(
      job.paymentChannel === 'Rewash / No Charge' ||
      (typeof job.remark === 'string' && (/\bRewash\b/i.test(job.remark) || /\bNo Rider Comm\b/i.test(job.remark)))
    );
    if (!isZeroCommForced && job.adminNotesJson) {
      try {
        const parsed = typeof job.adminNotesJson === 'string' ? JSON.parse(job.adminNotesJson) : job.adminNotesJson;
        if (parsed && (parsed.isRewash === true || parsed.noRiderCommission === true)) {
          isZeroCommForced = true;
        }
      } catch {}
    }

    const existingCommissionTxs = await prisma.riderTransaction.findMany({
      where: {
        jobId,
        type: { in: ['commission_pickup', 'commission_delivery'] },
      },
    });
    const existingPickupTx = existingCommissionTxs.find((t) => t.type === 'commission_pickup') || null;
    const existingDeliveryTx = existingCommissionTxs.find((t) => t.type === 'commission_delivery') || null;

    // 1. Pickup Commission Check (exclude 3rd-party vendors)
    const pickupRiderId = job.pickupRiderId;
    const isPickupThirdParty = isThirdPartyRiderId(pickupRiderId);
    const pickupCommission = (isZeroCommForced || isPickupThirdParty) ? 0 : (job.pickupCommission || 0);
    const isPickupDone = job.status !== 'tba' && job.status !== 'pending' && job.status !== 'pickup' && job.status !== 'cancel' && job.status !== 'return';

    if (isEligible && isPickupDone && pickupRiderId && !isPickupThirdParty && pickupCommission > 0) {
      if (!existingPickupTx) {
        await prisma.riderTransaction.create({
          data: {
            riderId: pickupRiderId,
            jobId,
            amount: pickupCommission,
            type: 'commission_pickup',
            detail: `Job ${jobId} - Pickup`
          }
        });
        await prisma.rider.update({
          where: { id: pickupRiderId },
          data: { commissionBalance: { increment: pickupCommission } }
        });
        console.log(`[Commission Award] Awarded pickup commission of ฿${pickupCommission} for Rider ${pickupRiderId} on Job ${jobId}`);
      } else if (existingPickupTx.riderId !== pickupRiderId || existingPickupTx.amount !== pickupCommission) {
        await prisma.rider.update({
          where: { id: existingPickupTx.riderId },
          data: { commissionBalance: { decrement: existingPickupTx.amount } }
        });
        await prisma.riderTransaction.update({
          where: { id: existingPickupTx.id },
          data: {
            riderId: pickupRiderId,
            amount: pickupCommission,
            detail: `Job ${jobId} - Pickup`
          }
        });
        await prisma.rider.update({
          where: { id: pickupRiderId },
          data: { commissionBalance: { increment: pickupCommission } }
        });
      }
    } else if ((!isEligible || !isPickupDone || !pickupRiderId || isPickupThirdParty || pickupCommission <= 0) && existingPickupTx) {
      await prisma.rider.update({
        where: { id: existingPickupTx.riderId },
        data: { commissionBalance: { decrement: existingPickupTx.amount } }
      });
      await prisma.riderTransaction.delete({
        where: { id: existingPickupTx.id }
      });
      console.log(`[Commission Revert] Reverted pickup commission of ฿${existingPickupTx.amount} for Rider ${existingPickupTx.riderId} on Job ${jobId}`);
    }

    // 2. Delivery Commission Check (exclude 3rd-party vendors)
    const deliveryRiderId = job.deliveryRiderId;
    const isDeliveryThirdParty = isThirdPartyRiderId(deliveryRiderId);
    const deliveryCommission = (isZeroCommForced || isDeliveryThirdParty) ? 0 : (job.deliveryCommission || 0);
    let isDeliveredStage = false;
    if (job.status === 'delivery') {
      try {
        const parsedLegs = typeof job.legsJson === 'string' && job.legsJson ? JSON.parse(job.legsJson) : (job.legs || null);
        if (parsedLegs?.deliveryOutbound?.status === 'completed') isDeliveredStage = true;
      } catch {}
      if (job.adminNotesJson) {
        try {
          const parsedNotes = typeof job.adminNotesJson === 'string' ? JSON.parse(job.adminNotesJson) : job.adminNotesJson;
          if (parsedNotes?.kanbanStage === 'delivered') isDeliveredStage = true;
          else if (parsedNotes?.kanbanStage === 'delivery') isDeliveredStage = false;
        } catch {}
      }
    }
    const isDeliveryDone = job.status === 'completed' || isDeliveredStage;
    const isDeliveryEligible = isEligible || isDeliveredStage;

    if (isDeliveryEligible && isDeliveryDone && deliveryRiderId && !isDeliveryThirdParty && deliveryCommission > 0) {
      if (!existingDeliveryTx) {
        await prisma.riderTransaction.create({
          data: {
            riderId: deliveryRiderId,
            jobId,
            amount: deliveryCommission,
            type: 'commission_delivery',
            detail: `Job ${jobId} - Delivery`
          }
        });
        await prisma.rider.update({
          where: { id: deliveryRiderId },
          data: { commissionBalance: { increment: deliveryCommission } }
        });
        console.log(`[Commission Award] Awarded delivery commission of ฿${deliveryCommission} for Rider ${deliveryRiderId} on Job ${jobId}`);
      } else if (existingDeliveryTx.riderId !== deliveryRiderId || existingDeliveryTx.amount !== deliveryCommission) {
        await prisma.rider.update({
          where: { id: existingDeliveryTx.riderId },
          data: { commissionBalance: { decrement: existingDeliveryTx.amount } }
        });
        await prisma.riderTransaction.update({
          where: { id: existingDeliveryTx.id },
          data: {
            riderId: deliveryRiderId,
            amount: deliveryCommission,
            detail: `Job ${jobId} - Delivery`
          }
        });
        await prisma.rider.update({
          where: { id: deliveryRiderId },
          data: { commissionBalance: { increment: deliveryCommission } }
        });
      }
    } else if ((!isDeliveryEligible || !isDeliveryDone || !deliveryRiderId || isDeliveryThirdParty || deliveryCommission <= 0) && existingDeliveryTx) {
      await prisma.rider.update({
        where: { id: existingDeliveryTx.riderId },
        data: { commissionBalance: { decrement: existingDeliveryTx.amount } }
      });
      await prisma.riderTransaction.delete({
        where: { id: existingDeliveryTx.id }
      });
      console.log(`[Commission Revert] Reverted delivery commission of ฿${existingDeliveryTx.amount} for Rider ${existingDeliveryTx.riderId} on Job ${jobId}`);
    }
  } catch (err: any) {
    console.error(`[syncRiderCommissionsForJob Error] Job ${jobId}:`, err.message);
  }
}

function shouldPreserveExisting(newValue: any, existingValue: any): boolean {
  if (existingValue !== null && existingValue !== undefined) {
    const oldStr = typeof existingValue === 'string' ? existingValue.trim() : String(existingValue).trim();
    const newStr = typeof newValue === 'string' ? newValue.trim() : (newValue === null || newValue === undefined ? '' : String(newValue).trim());
    if (oldStr !== '' && newStr === '') {
      return true;
    }
  }
  return false;
}

async function allocateNextTopUpReceiptNumber(tx: any, now: Date): Promise<{ receiptNumber: string; nextSeq: number }> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${TOPUP_SEQ_KEY}))`;
  const [seqSetting, latestTx, latestWalletTx] = await Promise.all([
    tx.setting.findUnique({ where: { key: TOPUP_SEQ_KEY } }),
    tx.transaction.findFirst({
      where: { id: { startsWith: 'TU-' } },
      select: { id: true },
      orderBy: { id: 'desc' },
    }),
    tx.walletTransaction.findFirst({
      where: { type: 'TOPUP', referenceId: { startsWith: 'TU-' } },
      select: { referenceId: true },
      orderBy: { referenceId: 'desc' },
    }),
  ]);

  const parseTuSeq = (val?: string | null) => {
    const m = String(val || '').match(/-(\d+)$/);
    return m ? parseInt(m[1], 10) || 0 : 0;
  };

  const settingSeq = parseInt(seqSetting?.value || '0', 10) || 0;
  const maxExistingSeq = Math.max(settingSeq, parseTuSeq(latestTx?.id), parseTuSeq(latestWalletTx?.referenceId));
  const nextSeq = maxExistingSeq + 1;

  await tx.setting.upsert({
    where: { key: TOPUP_SEQ_KEY },
    update: { value: String(nextSeq) },
    create: { key: TOPUP_SEQ_KEY, value: String(nextSeq) },
  });

  return {
    receiptNumber: generateTopUpReceiptNumber(nextSeq, now),
    nextSeq,
  };
}

// ATOMIC TOP-UP ACTION: Atomically increments wallet balance and records Transaction & ActivityLog
export async function processTopUpAction(data: {
  receiptNumber?: string;
  customerId: string;
  paidAmount: number;
  bonusAmount?: number;
  totalCredit: number;
  paymentChannel: string;
  slipImageUrl?: string | null;
  packageName?: string;
  receiptData?: any;
  actorId?: string | null;
  actorName?: string | null;
  branchId?: string | null;
  priceListId?: string | null;
  paymentLinkId?: string | null;
  idempotencyKey?: string | null;
}) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'], targetBranchId: data?.branchId || null });
  if (authUser.id !== '__internal_system__') {
    data.actorId = authUser.id;
    data.actorName = authUser.name || authUser.email;
  }
  const requestedReceiptNumber = String(data.receiptNumber || '').trim();
  const useAutoReceipt = !requestedReceiptNumber || requestedReceiptNumber.toUpperCase() === 'AUTO';
  const paidAmt = Number(data.paidAmount);
  const bonusAmt = data.bonusAmount !== undefined ? Number(data.bonusAmount) : 0;
  const totalCred = Number(data.totalCredit);
  if (!Number.isFinite(paidAmt) || paidAmt < 0 || !Number.isFinite(bonusAmt) || bonusAmt < 0 || !Number.isFinite(totalCred) || totalCred <= 0) {
    throw new Error("Invalid top-up amount");
  }

  let allocatedNextSeq: number | null = null;
  const result = await prisma.$transaction(async (tx) => {
    // 1. Acquire row-level FOR UPDATE lock on the customer row first to serialize concurrent wallet mutations
    await lockCustomerRowForWallet(tx, data.customerId);

    const currentCust = await tx.customer.findUnique({
      where: { id: data.customerId },
      include: {
        jobs: {
          take: 1,
          orderBy: { createdAt: 'desc' },
          select: { branchId: true }
        }
      }
    });
    if (!currentCust) throw new Error("Customer not found");
    if (!canAccessCustomerRecords(authUser, currentCust.branchId)) {
      throw new Error("Forbidden: Customer branch restriction");
    }

    // Approach 3: Resolve branchId based on customer (customer.branchId -> customer latest job branch -> data.branchId -> null)
    const effectiveBranchId = currentCust.branchId || data.branchId || currentCust.jobs?.[0]?.branchId || null;

    const balBefore = Number(currentCust.creditBalance || 0);

    // Idempotency Check 1: Check structured paymentLinkId / idempotencyKey reference BEFORE allocating sequence
    const dedupRef = (data.paymentLinkId || data.idempotencyKey || '').trim();
    if (dedupRef) {
      const existingPaymentLink = await tx.walletTransaction.findFirst({
        where: {
          customerId: data.customerId,
          type: 'TOPUP',
          OR: [
            { referenceId: dedupRef },
            { reason: `Beam PaymentLink: ${dedupRef}` },
            { reason: `IdempotencyKey: ${dedupRef}` },
          ]
        }
      });
      if (existingPaymentLink) {
        console.warn(`[TopUp] Duplicate top-up ignored for reference: ${dedupRef}`);
        return {
          success: true,
          duplicate: true,
          receiptNumber: existingPaymentLink.referenceId || requestedReceiptNumber,
          updatedCustomer: currentCust,
          transaction: null,
          balanceBefore: balBefore,
          balanceAfter: balBefore,
        };
      }
    }

    const now = new Date();
    let cleanReceiptNumber = requestedReceiptNumber;
    if (useAutoReceipt) {
      const allocated = await allocateNextTopUpReceiptNumber(tx, now);
      cleanReceiptNumber = allocated.receiptNumber;
      allocatedNextSeq = allocated.nextSeq;
    } else {
      // Idempotency Check 2: Check if explicit receiptNumber already exists in Transaction or WalletTransaction
      const [existingTx, existingReceiptWalletTx] = await Promise.all([
        tx.transaction.findUnique({
          where: { id: cleanReceiptNumber }
        }),
        tx.walletTransaction.findFirst({
          where: {
            customerId: data.customerId,
            type: 'TOPUP',
            referenceId: cleanReceiptNumber,
          }
        }),
      ]);
      if (existingTx && existingTx.memberId !== data.customerId) {
        throw new Error(`Receipt number ${cleanReceiptNumber} is already used by another customer`);
      }
      if (existingTx || existingReceiptWalletTx) {
        console.warn(`[TopUp] Duplicate top-up ignored for receipt: ${cleanReceiptNumber}`);
        return {
          success: true,
          duplicate: true,
          receiptNumber: cleanReceiptNumber,
          updatedCustomer: currentCust,
          transaction: existingTx,
          balanceBefore: balBefore,
          balanceAfter: balBefore,
        };
      }
    }

    const balAfter = Math.round((balBefore + totalCred) * 100) / 100; const { effectiveDate: topUpSettledDate, actualDate: topUpActualDate, isRolledOver: isTopUpBeamRolled } = resolveBeamSettlementDate(now, data.paymentChannel);
    const expiry = calculateWalletExpiryDate(now);

    const updateData: any = {
      creditBalance: balAfter,
      isMember: true,
      memberExpiryDate: expiry,
      memberStartDate: currentCust.memberStartDate || now,
      updatedAt: now,
    };

    if (data.priceListId && !currentCust.isMember) {
      updateData.priceListId = data.priceListId;
    }

    // 2. Update customer atomically
    const updatedCustomer = await tx.customer.update({
      where: { id: data.customerId },
      data: updateData
    });

    // 3. Prepare receiptData and txDescription
    const rdata = data.receiptData ? {
      ...data.receiptData,
      id: cleanReceiptNumber,
      receiptNumber: cleanReceiptNumber,
      total: paidAmt,
      subtotal: paidAmt,
      isPaid: true,
      createdAt: now,
    } : null;

    const txDescription = JSON.stringify({
      packageName: data.packageName || "TOPUP",
      paymentChannel: data.paymentChannel,
      slipImageUrl: data.slipImageUrl || null,
      bonusAmount: bonusAmt,
      totalCredit: totalCred,
      balanceBefore: balBefore,
      balanceAfter: balAfter,
      createdBy: data.actorName || "Staff",
      branchId: effectiveBranchId,
      receiptData: rdata, ...(isTopUpBeamRolled ? { actualPaidAt: topUpActualDate.toISOString(), effectivePaidAt: topUpSettledDate.toISOString(), cutoffRolledOver: true } : {}),
    });

    // 4, 5, 6. Create Transaction, ActivityLog, and WalletTransaction concurrently
    const [transaction] = await Promise.all([
      tx.transaction.create({
      data: {
        id: cleanReceiptNumber,
        memberId: data.customerId,
        amount: paidAmt,
        type: 'TOPUP',
        description: txDescription, createdAt: topUpSettledDate,
        status: 'COMPLETED',
        updatedAt: now,
      }
      }),
      tx.activityLog.create({
      data: {
        entityId: data.customerId,
        entityType: 'customer',
        action: 'TOPUP',
        details: JSON.stringify({
          customerName: currentCust.name,
          receiptNo: cleanReceiptNumber,
          amount: paidAmt,
          type: 'TOPUP',
          bonusAmount: bonusAmt,
          totalCredit: totalCred,
          balanceBefore: balBefore,
          balanceAfter: balAfter,
          paymentChannel: data.paymentChannel,
          slipImageUrl: data.slipImageUrl || null,
          packageName: data.packageName,
          branchId: effectiveBranchId,
        }),
        userId: data.actorId || null,
        userName: data.actorName || null,
      }
      }),
      tx.walletTransaction.create({
      data: {
        customerId: data.customerId,
        customerName: currentCust.name,
        type: 'TOPUP',
        amount: totalCred,
        direction: 'CREDIT',
        balanceBefore: balBefore,
        balanceAfter: balAfter,
        referenceId: cleanReceiptNumber,
        referenceType: 'topup_receipt', createdAt: topUpSettledDate,
        packageName: data.packageName || 'TOPUP',
        bonusAmount: bonusAmt,
        paymentChannel: data.paymentChannel,
        slipImageUrl: data.slipImageUrl || null,
        reason: data.paymentLinkId
          ? `Beam PaymentLink: ${data.paymentLinkId.trim()}`
          : (data.idempotencyKey ? `IdempotencyKey: ${data.idempotencyKey.trim()}` : null),
        createdById: data.actorId || null,
        createdByName: data.actorName || 'Staff',
        branchId: effectiveBranchId,
        approvalStatus: 'PENDING',
      }
      }),
    ]);

    const sanitizedTopUpCust = primeCustomerCache(updatedCustomer) || sanitizeCustomerRecord(updatedCustomer);
    return {
      success: true,
      receiptNumber: cleanReceiptNumber,
      updatedCustomer: sanitizedTopUpCust,
      transaction,
      balanceBefore: balBefore,
      balanceAfter: balAfter,
    };
  }, { maxWait: 15000, timeout: 30000 });

  if (allocatedNextSeq !== null) {
    patchSettingsInCache({ [TOPUP_SEQ_KEY]: String(allocatedNextSeq) });
  }
  return result;
}

// TOP-UP TRANSACTIONS
export async function createTopUpTransactionAction(data: {
  id: string;
  memberId: string;
  amount: number;
  description: string;
  type?: string;
  status?: string;
  userId?: string | null;
  userName?: string | null;
}) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  data.userId = authUser.id;
  data.userName = authUser.name || authUser.email;
  const cust = await prisma.customer.findUnique({
    where: { id: data.memberId },
    select: { id: true, name: true, phone: true, branchId: true }
  });
  if (!cust) throw new Error("Customer not found");
  if (!canAccessCustomerRecords(authUser, cust.branchId)) {
    throw new Error("Forbidden: Customer branch restriction");
  }
  const tx = await prisma.transaction.create({
    data: {
      id: data.id,
      memberId: data.memberId,
      amount: data.amount,
      type: data.type || 'TOPUP',
      description: data.description,
      status: data.status || 'COMPLETED',
      updatedAt: new Date(),
    }
  });

  // Also record in ActivityLog for comprehensive top-up audit trail
  try {
    let parsedDesc: any = {};
    try { parsedDesc = JSON.parse(data.description); } catch {}

    await prisma.activityLog.create({
      data: {
        entityId: data.memberId,
        entityType: 'customer',
        action: 'TOPUP',
        details: JSON.stringify({
          customerName: cust?.name || parsedDesc.customerName || 'Customer',
          receiptNo: data.id,
          amount: data.amount,
          type: data.type || 'TOPUP',
          bonusAmount: parsedDesc.bonusAmount || 0,
          totalCredit: parsedDesc.totalCredit || data.amount,
          balanceBefore: parsedDesc.balanceBefore,
          balanceAfter: parsedDesc.balanceAfter,
          paymentChannel: parsedDesc.paymentChannel,
          slipImageUrl: parsedDesc.slipImageUrl || null,
          packageName: parsedDesc.packageName,
        }),
        userId: data.userId || parsedDesc.actorId || null,
        userName: data.userName || parsedDesc.createdBy || parsedDesc.actorName || null,
      }
    });
    console.log(`[ActivityLog] Top-up recorded for customer ${data.memberId} (${cust?.name}): ฿${data.amount}`);

  } catch (err: any) {
    console.error("Failed to write ActivityLog on top-up transaction:", err.message);
  }

  return tx;
}


export async function getTopUpTransactionsAction(
  filterOrCustomerId?: string | {
    customerId?: string;
    startDate?: string;
    endDate?: string;
    branchId?: string;
    includeRejected?: boolean;
  }
) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  let requestedCustomerId: string | undefined;
  const includeRejected =
    typeof filterOrCustomerId === 'object' && Boolean(filterOrCustomerId?.includeRejected);
  if (typeof filterOrCustomerId === 'string') {
    requestedCustomerId = filterOrCustomerId;
  } else if (filterOrCustomerId && typeof filterOrCustomerId === 'object') {
    requestedCustomerId = filterOrCustomerId.customerId;
  }
  if (requestedCustomerId) {
    const targetCustomer = await prisma.customer.findUnique({
      where: { id: requestedCustomerId },
      select: { id: true, branchId: true },
    });
    if (!targetCustomer) return [];
    if (!(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
      throw new Error("Forbidden: Customer branch restriction");
    }
  }
  try {
    const where: any = { type: 'TOPUP' };

    let customerId: string | undefined;
    let startDate: string | undefined;
    let endDate: string | undefined;

    if (typeof filterOrCustomerId === 'string') {
      customerId = filterOrCustomerId;
    } else if (filterOrCustomerId && typeof filterOrCustomerId === 'object') {
      customerId = filterOrCustomerId.customerId;
      startDate = filterOrCustomerId.startDate;
      endDate = filterOrCustomerId.endDate;
    }

    if (customerId) {
      where.memberId = customerId;
    }

    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = new Date(startDate);
      if (endDate) where.createdAt.lte = new Date(endDate);
    }

    const list = await prisma.transaction.findMany({
      where,
      include: {
        Customer: {
          select: {
            id: true,
            name: true,
            phone: true,
            memberId: true,
            creditBalance: true,
            isMember: true,
            isVIP: true,
            branchId: true,
            jobs: {
              take: 1,
              orderBy: { createdAt: 'desc' },
              select: { branchId: true }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' },
    });

    const isRejectedStatus = (status: unknown) =>
      ['REJECTED', 'VOID', 'CANCELLED'].includes(String(status || '').toUpperCase());

    const accessible = list.filter(
      (t) =>
        canAccessCustomerRecords(authUser, t.Customer?.branchId) &&
        (includeRejected || !isRejectedStatus(t.status))
    );

    const rejectInfoMap = new Map<
      string,
      { rejectReason: string | null; approvedByName: string | null; approvedAt: Date | null }
    >();
    if (includeRejected) {
      const rejectedIds = accessible.filter((t) => isRejectedStatus(t.status)).map((t) => t.id);
      if (rejectedIds.length > 0) {
        const walletRejects = await prisma.walletTransaction.findMany({
          where: {
            type: 'TOPUP',
            referenceId: { in: rejectedIds },
          },
          select: {
            referenceId: true,
            rejectReason: true,
            approvedByName: true,
            approvedAt: true,
          },
        });
        for (const wt of walletRejects) {
          if (wt.referenceId && !rejectInfoMap.has(wt.referenceId)) {
            rejectInfoMap.set(wt.referenceId, {
              rejectReason: wt.rejectReason || null,
              approvedByName: wt.approvedByName || null,
              approvedAt: wt.approvedAt || null,
            });
          }
        }
      }
    }

    const mapped = accessible.map(t => {
        let meta: any = {};
        try {
          meta = JSON.parse(t.description || "{}");
        } catch {}

        // Approach 3: Resolve branch from meta.branchId -> Customer.branchId -> Customer's latest Job.branchId -> null
        const resolvedBranchId = meta.branchId || t.Customer?.branchId || t.Customer?.jobs?.[0]?.branchId || null;
        const rejectInfo = isRejectedStatus(t.status) ? rejectInfoMap.get(t.id) : undefined;

        return {
          ...t,
          amount: Number(t.amount) || 0,
          createdAt: t.createdAt.toISOString(),
          customerName: t.Customer?.name || 'Customer',
          customerPhone: t.Customer?.phone || '',
          packageName: meta.packageName || 'Top Up',
          paymentChannel: meta.paymentChannel || 'Transfer',
          bonusAmount: Number(meta.bonusAmount) || 0,
          totalCredit: Number(meta.totalCredit) || Number(t.amount) || 0,
          balanceBefore: meta.balanceBefore != null ? Number(meta.balanceBefore) : null,
          balanceAfter: meta.balanceAfter != null ? Number(meta.balanceAfter) : null,
          createdBy: meta.createdBy || 'Staff',
          branchId: resolvedBranchId,
          customerBranchId: t.Customer?.branchId || t.Customer?.jobs?.[0]?.branchId || null,
          slipImageUrl: meta.slipImageUrl || null,
          rejectReason: rejectInfo?.rejectReason || null,
          rejectedBy: rejectInfo?.approvedByName || null,
          rejectedAt: rejectInfo?.approvedAt ? rejectInfo.approvedAt.toISOString() : null,
        };
      });

    let targetBranchId: string | undefined;
    if (typeof filterOrCustomerId === 'object' && filterOrCustomerId?.branchId) {
      targetBranchId = filterOrCustomerId.branchId;
    }

    if (!isAdminOrSuperadmin(authUser) && !canAccessCustomerRecords(authUser, '__cross_branch__') && authUser.branchId && authUser.branchId !== 'all') {
      targetBranchId = authUser.branchId;
    }
    if (targetBranchId && targetBranchId !== 'all') {
      return mapped.filter(t => t.branchId === targetBranchId);
    }

    return mapped;
  } catch (err: any) {
    console.error("Failed to load top-up transactions:", err?.message || err);
    return [];
  }
}

export async function getDailySaleStaffMetaAction() {
  await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  const users = await prisma.adminUser.findMany({
    select: { name: true, email: true, role: true, area: true, branchId: true },
  });
  return users;
}

export async function getUnpaidCompletedJobsSinceAction(
  sinceIso: string = '2026-11-30T17:00:00.000Z'
) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  const authWhere = buildJobAuthWhereClause(authUser);
  const parsedSince = new Date(sinceIso);
  const sinceDate = isNaN(parsedSince.getTime())
    ? new Date('2026-11-30T17:00:00.000Z')
    : parsedSince;

  const baseWhere: any = {
    isShopPaid: false,
    totalAmount: { gt: 0 },
    NOT: { id: { startsWith: 'TU-' } },
    OR: [
      {
        status: 'completed',
        OR: [
          { completedAt: { gte: sinceDate } },
          { completedAt: null, updatedAt: { gte: sinceDate } },
        ],
      },
      {
        status: { notIn: ['completed', 'cancel', 'cancelled', 'return'] },
        isPaid: true,
        type: { not: 'in_store' },
        AND: [
          {
            OR: [
              { source: null },
              { source: { not: 'pos' } },
            ],
          },
          {
            OR: [
              { csoPaidAt: { gte: sinceDate } },
              { csoPaidAt: null, updatedAt: { gte: sinceDate } },
            ],
          },
        ],
      },
    ],
  };

  const rows = await prisma.job.findMany({
    where: authWhere ? { AND: [baseWhere, authWhere] } : baseWhere,
    include: {
      customer: {
        select: { isCorporate: true, tier: true },
      },
    },
    orderBy: [{ completedAt: 'desc' }, { csoPaidAt: 'desc' }, { updatedAt: 'desc' }],
  });

  return rows
    .filter((j) => !(j.customer?.isCorporate || j.customer?.tier === 'corporate'))
    .map((j) => {
      const { customer: _customer, ...rest } = j;
      return {
        ...rest,
        laundryTypes: j.laundryTypes ? j.laundryTypes.split(',') : [],
        items: j.itemsJson
          ? (() => {
              try {
                return JSON.parse(j.itemsJson!);
              } catch {
                return [];
              }
            })()
          : [],
        legs: j.legsJson
          ? (() => {
              try {
                return JSON.parse(j.legsJson!);
              } catch {
                return undefined;
              }
            })()
          : undefined,
        pickupCoords: { lat: j.pickupLat, lng: j.pickupLng },
        dropoffCoords: { lat: j.dropoffLat, lng: j.dropoffLng },
        createdAt: j.createdAt.toISOString(),
        updatedAt: j.updatedAt.toISOString(),
        scheduledAt: j.scheduledAt ? j.scheduledAt.toISOString() : undefined,
        completedAt: j.completedAt ? j.completedAt.toISOString() : undefined,
        csoPaidAt: j.csoPaidAt ? j.csoPaidAt.toISOString() : undefined,
        shopPaidAt: j.shopPaidAt ? j.shopPaidAt.toISOString() : undefined,
        pickupScheduledAt: j.pickupScheduledAt ? j.pickupScheduledAt.toISOString() : undefined,
        pickupScheduledEndAt: j.pickupScheduledEndAt ? j.pickupScheduledEndAt.toISOString() : undefined,
        deliveryScheduledAt: j.deliveryScheduledAt ? j.deliveryScheduledAt.toISOString() : undefined,
        deliveryScheduledEndAt: j.deliveryScheduledEndAt ? j.deliveryScheduledEndAt.toISOString() : undefined,
      };
    });
}

export async function updateTopUpTransactionSlipAction(data: {
  transactionId: string;
  slipImageUrl: string;
  userId?: string | null;
  userName?: string | null;
}) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  data.userId = authUser.id;
  data.userName = authUser.name || authUser.email;
  const tx = await prisma.transaction.findUnique({
    where: { id: data.transactionId },
  });
  if (!tx) throw new Error("Transaction not found");
  const cust = await prisma.customer.findUnique({
    where: { id: tx.memberId },
    select: { name: true, branchId: true },
  });
  if (cust && !canAccessCustomerRecords(authUser, cust.branchId)) {
    throw new Error("Forbidden: Customer branch restriction");
  }

  let parsedDesc: any = {};
  try {
    parsedDesc = JSON.parse(tx.description || "{}");
  } catch {}

  parsedDesc.slipImageUrl = data.slipImageUrl;
  if (parsedDesc.receiptData) {
    parsedDesc.receiptData.slipImageUrl = data.slipImageUrl;
  }

  const updatedTx = await prisma.transaction.update({
    where: { id: data.transactionId },
    data: {
      description: JSON.stringify(parsedDesc),
      updatedAt: new Date(),
    },
  });

  // Also record in ActivityLog
  try {
    await prisma.activityLog.create({
      data: {
        entityId: tx.memberId,
        entityType: 'customer',
        action: 'UPDATE_TOPUP_SLIP',
        details: JSON.stringify({
          receiptNo: data.transactionId,
          customerName: cust?.name || 'Customer',
          slipImageUrl: data.slipImageUrl,
          amount: tx.amount,
        }),
        userId: data.userId || null,
        userName: data.userName || 'Admin',
      },
    });
  } catch (err: any) {
    console.error("Failed to write ActivityLog for slip update:", err.message);
  }

  return updatedTx;
}

export async function getCustomerTodayTopUpAction(customerId: string) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  if (customerId) {
    const targetCustomer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, branchId: true },
    });
    if (!targetCustomer) return null;
    if (!(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
      throw new Error("Forbidden: Customer branch restriction");
    }
  }
  try {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const todayTx = await prisma.transaction.findFirst({
      where: {
        memberId: customerId,
        type: 'TOPUP',
        createdAt: {
          gte: startOfDay,
          lte: endOfDay,
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    if (!todayTx) return null;

    let parsedDesc: any = {};
    try { parsedDesc = JSON.parse(todayTx.description); } catch {}

    return {
      id: todayTx.id,
      amount: todayTx.amount,
      bonusAmount: parsedDesc.bonusAmount || 0,
      totalCredit: parsedDesc.totalCredit || todayTx.amount,
      balanceBefore: parsedDesc.balanceBefore,
      balanceAfter: parsedDesc.balanceAfter,
      paymentChannel: parsedDesc.paymentChannel,
      packageName: parsedDesc.packageName,
      createdBy: parsedDesc.createdBy || 'Staff',
      createdAt: todayTx.createdAt.toISOString(),
    };
  } catch (err: any) {
    console.error("Failed to check today's top-up transaction:", err.message);
    return null;
  }
}

// ─── WALLET TRANSACTION APPROVALS ──────────────────────────────────────────

export async function createWalletTransactionAction(data: {
  customerId: string;
  customerName: string;
  type: string;
  amount: number;
  direction: string;
  balanceBefore: number;
  balanceAfter: number;
  referenceId?: string | null;
  referenceType?: string | null;
  reason?: string | null;
  slipImageUrl?: string | null;
  packageName?: string | null;
  bonusAmount?: number | null;
  paymentChannel?: string | null;
  originalTxId?: string | null;
  createdById?: string | null;
  createdByName?: string | null;
  branchId?: string | null;
}) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  const targetCustomer = await prisma.customer.findUnique({
    where: { id: data.customerId },
    select: { id: true, branchId: true },
  });
  if (!targetCustomer) throw new Error("Customer not found");
  if (!(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
    throw new Error("Forbidden: Customer branch restriction");
  }
  data.createdById = authUser.id;
  data.createdByName = authUser.name || authUser.email;
  return await prisma.walletTransaction.create({
    data: {
      customerId: data.customerId,
      customerName: data.customerName,
      type: data.type,
      amount: Math.abs(data.amount),
      direction: data.direction,
      balanceBefore: data.balanceBefore,
      balanceAfter: data.balanceAfter,
      referenceId: data.referenceId || null,
      referenceType: data.referenceType || null,
      reason: data.reason || null,
      slipImageUrl: data.slipImageUrl || null,
      packageName: data.packageName || null,
      bonusAmount: data.bonusAmount || null,
      paymentChannel: data.paymentChannel || null,
      originalTxId: data.originalTxId || null,
      createdById: data.createdById || null,
      createdByName: data.createdByName || 'Staff',
      branchId: data.branchId || targetCustomer.branchId || null,
      approvalStatus: 'PENDING',
    }
  });
}

export async function getWalletTransactionsAction(filters?: {
  customerId?: string;
  referenceId?: string;
  approvalStatus?: string;
  type?: string;
  startDate?: string;
  endDate?: string;
  branchId?: string;
}) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  if (filters?.customerId) {
    const targetCustomer = await prisma.customer.findUnique({
      where: { id: filters.customerId },
      select: { id: true, branchId: true },
    });
    if (!targetCustomer) return [];
    if (!(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
      throw new Error("Forbidden: Customer branch restriction");
    }
  }
  if (!isAdminOrSuperadmin(authUser) && !canAccessCustomerRecords(authUser, '__cross_branch__') && authUser.branchId && authUser.branchId !== 'all') {
    filters = { ...(filters || {}), branchId: authUser.branchId };
  }
  const where: any = {};
  if (filters?.customerId) where.customerId = filters.customerId;
  if (filters?.referenceId) where.referenceId = filters.referenceId;
  if (filters?.approvalStatus && filters.approvalStatus !== 'all') where.approvalStatus = filters.approvalStatus;
  if (filters?.type && filters.type !== 'all') where.type = filters.type;
  if (filters?.branchId && filters.branchId !== 'all') where.branchId = filters.branchId;

  if (filters?.startDate || filters?.endDate) {
    where.createdAt = {};
    if (filters.startDate) where.createdAt.gte = new Date(filters.startDate);
    if (filters.endDate) where.createdAt.lte = new Date(filters.endDate);
  }

  const txs = await prisma.walletTransaction.findMany({
    where,
    orderBy: { createdAt: 'desc' }
  });

  const customerIds = Array.from(new Set(txs.map(t => t.customerId).filter(Boolean)));
  const customers = customerIds.length > 0 ? await prisma.customer.findMany({
    where: { id: { in: customerIds } },
    select: { id: true, name: true, memberId: true, nickName: true, phone: true, branchId: true }
  }) : [];
  const customerMap = new Map(customers.map(c => [c.id, c]));

  return txs
    .filter(tx => {
      const cust = customerMap.get(tx.customerId);
      return canAccessCustomerRecords(authUser, cust?.branchId || tx.branchId);
    })
    .map(tx => {
      const cust = customerMap.get(tx.customerId);
      const resolvedMemberId = cust?.memberId 
        || (cust?.nickName && /^[A-Z0-9_-]+$/i.test(cust.nickName.trim()) ? cust.nickName.trim() : null)
        || null;
      return {
        ...tx,
        customerMemberId: resolvedMemberId,
        customerPhone: cust?.phone || null,
      };
    });
}

export async function getPendingWalletCountAction(customerId?: string) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  if (customerId) {
    const targetCustomer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, branchId: true },
    });
    if (!targetCustomer) return 0;
    if (!(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
      throw new Error("Forbidden: Customer branch restriction");
    }
  }
  const where: any = { approvalStatus: 'PENDING' };
  if (customerId) where.customerId = customerId;
  if (!isAdminOrSuperadmin(authUser) && !canAccessCustomerRecords(authUser, '__cross_branch__') && authUser.branchId && authUser.branchId !== 'all') {
    where.branchId = authUser.branchId;
  }
  return await prisma.walletTransaction.count({ where });
}

export async function getPendingWalletMapAction() {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
  const where: any = { approvalStatus: 'PENDING' };
  if (!isAdminOrSuperadmin(authUser) && !canAccessCustomerRecords(authUser, '__cross_branch__') && authUser.branchId && authUser.branchId !== 'all') {
    where.branchId = authUser.branchId;
  }
  const pendingTxs = await prisma.walletTransaction.findMany({
    where,
    select: { customerId: true }
  });

  const countMap: Record<string, number> = {};
  for (const tx of pendingTxs) {
    countMap[tx.customerId] = (countMap[tx.customerId] || 0) + 1;
  }

  return {
    total: pendingTxs.length,
    byCustomer: countMap,
  };
}

function assertCanApproveWallet(authUser: { role?: string; permissions?: string[] }) {
  const role = (authUser.role || '').toLowerCase();
  const perms = authUser.permissions || [];
  const allowed =
    role === 'admin' ||
    role === 'superadmin' ||
    role === 'accounting' ||
    perms.includes('approve-wallet') ||
    perms.includes('accounting');
  if (!allowed) {
    throw new Error('403 Forbidden: Only Admin or Accounting staff with wallet approval permission may approve or reject wallet transactions');
  }
}

export async function approveWalletTransactionAction(data: {
  id: string;
  approvedById: string;
  approvedByName: string;
}) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  assertCanApproveWallet(authUser);
  data.approvedById = authUser.id;
  data.approvedByName = authUser.name || authUser.email;
  const tx = await prisma.walletTransaction.findUnique({ where: { id: data.id } });
  if (!tx) throw new Error("Transaction not found");
  const targetCustomer = await prisma.customer.findUnique({
    where: { id: tx.customerId },
    select: { id: true, branchId: true },
  });
  if (!canAccessCustomerRecords(authUser, targetCustomer?.branchId || tx.branchId)) {
    throw new Error("Forbidden: Customer branch restriction");
  }
  if (tx.approvalStatus !== 'PENDING') throw new Error(`Transaction is already ${tx.approvalStatus}`);

  const updated = await prisma.walletTransaction.update({
    where: { id: data.id },
    data: {
      approvalStatus: 'APPROVED',
      approvedById: data.approvedById,
      approvedByName: data.approvedByName,
      approvedAt: new Date(),
    }
  });

  await prisma.activityLog.create({
    data: {
      entityId: tx.customerId,
      entityType: 'wallet',
      action: 'WALLET_APPROVED',
      details: JSON.stringify({
        transactionId: tx.id,
        customerName: tx.customerName,
        type: tx.type,
        amount: tx.amount,
        approvedBy: data.approvedByName,
      }),
      userId: data.approvedById,
      userName: data.approvedByName,
    }
  });

  return { success: true, transaction: updated };
}

export async function rejectWalletTransactionAction(data: {
  id: string;
  approvedById: string;
  approvedByName: string;
  rejectReason: string;
  deductFromWallet?: boolean;
}) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  assertCanApproveWallet(authUser);
  data.approvedById = authUser.id;
  data.approvedByName = authUser.name || authUser.email;
  const originalTx = await prisma.walletTransaction.findUnique({ where: { id: data.id } });
  if (!originalTx) throw new Error("Transaction not found");
  const targetCustomer = await prisma.customer.findUnique({
    where: { id: originalTx.customerId },
    select: { id: true, branchId: true },
  });
  if (!canAccessCustomerRecords(authUser, targetCustomer?.branchId || originalTx.branchId)) {
    throw new Error("Forbidden: Customer branch restriction");
  }
  if (originalTx.approvalStatus !== 'PENDING') throw new Error(`Transaction is already ${originalTx.approvalStatus}`);

  const isActualCreditBalanceIncrease =
    originalTx.type === 'TOPUP' ||
    (originalTx.direction === 'CREDIT' &&
      originalTx.type !== 'UNLOCK_PAID' &&
      Math.abs((Number(originalTx.balanceAfter) || 0) - (Number(originalTx.balanceBefore) || 0)) > 0.001);
  const shouldDeduct = Boolean(data.deductFromWallet && isActualCreditBalanceIncrease);

  // 1. Create a follow-up Task so staff can investigate, resolve, and discuss
  const cleanJobId =
    originalTx.referenceType === 'job' ||
    originalTx.referenceId?.startsWith('RF-') ||
    originalTx.type === 'DEDUCT' ||
    originalTx.type === 'REFUND' ||
    originalTx.type === 'UNLOCK_PAID'
      ? originalTx.referenceId || undefined
      : undefined;

  const taskTitle = `[Wallet Rejected] ${originalTx.type} ฿${originalTx.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} - ${originalTx.customerName || "Customer"}`;

  const taskDescription = [
    `### ⚠️ Wallet Transaction Rejected`,
    `- **Transaction Type:** ${originalTx.type}`,
    `- **Amount:** ฿${originalTx.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}`,
    `- **Customer:** ${originalTx.customerName || "-"} (ID: ${originalTx.customerId || "-"})`,
    cleanJobId ? `- **Linked Job:** #${cleanJobId}` : null,
    originalTx.referenceId && !cleanJobId ? `- **Reference:** ${originalTx.referenceId}` : null,
    `- **Created By:** ${originalTx.createdByName || "Staff"}`,
    `- **Rejected By:** ${data.approvedByName}`,
    `- **Reject Reason:** ${data.rejectReason}`,
    shouldDeduct
      ? `- **Wallet Balance Deduction:** Deducted ฿${originalTx.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} from customer wallet.`
      : `- **Wallet Balance Deduction:** None (marked as Rejected without altering wallet balance).`,
    ``,
    `---`,
    `**Action Required:**`,
    shouldDeduct
      ? `รายการ Top-Up นี้ถูก Reject และระบบได้หักยอดเงินคืนออกจาก Wallet ลูกค้าเรียบร้อยแล้ว กรุณาตรวจสอบและดำเนินการแก้ไข (เช่น ติดต่อลูกค้า, ขอสลิปใหม่, หรือเปลี่ยนช่องทางชำระเงิน) และพูดคุยอัปเดตความคืบหน้าผ่านกล่องข้อความด้านล่างนี้`
      : `รายการนี้ถูก Reject โดยไม่ปรับยอดเงินกลับ กรุณาตรวจสอบและดำเนินการแก้ไข (เช่น ติดต่อลูกค้า, ขอสลิปใหม่, หรือเปลี่ยนช่องทางชำระเงิน) และพูดคุยอัปเดตความคืบหน้าผ่านกล่องข้อความด้านล่างนี้`
  ].filter(Boolean).join("\n");

  const attachments = originalTx.slipImageUrl ? [
    {
      id: Math.random().toString(36).slice(2, 9),
      name: "transfer-slip.jpg",
      url: originalTx.slipImageUrl,
      type: "image/jpeg",
      uploadedAt: new Date().toISOString(),
    }
  ] : undefined;

  let createdTaskId: string | null = null;
  try {
    const taskRes = await createTask({
      title: taskTitle,
      description: taskDescription,
      priority: "high",
      jobId: cleanJobId || undefined,
      assignedToId: originalTx.createdById || undefined,
      assignedToName: originalTx.createdByName || undefined,
      attachments,
      createdById: data.approvedById,
      createdByName: data.approvedByName,
    });

    if (taskRes.success && taskRes.data?.id) {
      createdTaskId = taskRes.data.id;
      // Add initial reject comment from the rejecter
      await addTaskNote(createdTaskId, {
        text: `[Rejection Reason]\n${data.rejectReason}\n\nPlease follow up on this transaction and update here.`,
        userId: data.approvedById,
        userName: data.approvedByName,
      });
    }
  } catch (err) {
    console.warn("Failed to create auto task for rejected wallet tx:", err);
  }

  // 2. Run financial update in an atomic transaction
  const storedRejectReason = createdTaskId
    ? `${data.rejectReason} [Task: ${createdTaskId}]`
    : data.rejectReason;

  return await prisma.$transaction(async (tx) => {
    let updatedCustomer: any = null;
    let reversalWTx: any = null;
    let balBefore = 0;
    let balAfter = 0;

    if (shouldDeduct) {
      await lockCustomerRowForWallet(tx, originalTx.customerId);
      const currentCust = await tx.customer.findUnique({
        where: { id: originalTx.customerId }
      });
      if (!currentCust) throw new Error("Customer not found");

      balBefore = Number(currentCust.creditBalance || 0);
      const amountToDeduct = Number(originalTx.amount || 0);
      balAfter = Math.round((balBefore - amountToDeduct) * 100) / 100;

      // Update customer creditBalance atomically
      updatedCustomer = await tx.customer.update({
        where: { id: originalTx.customerId },
        data: {
          creditBalance: balAfter,
          updatedAt: new Date(),
        }
      });

      // Create Reversal WalletTransaction record
      reversalWTx = await tx.walletTransaction.create({
        data: {
          customerId: originalTx.customerId,
          customerName: currentCust.name,
          type: 'ADJUST_DEDUCT',
          amount: amountToDeduct,
          direction: 'DEBIT',
          balanceBefore: balBefore,
          balanceAfter: balAfter,
          referenceId: originalTx.referenceId || originalTx.id,
          referenceType: 'reversal',
          reason: `Reversal for rejected Top-Up #${originalTx.referenceId || originalTx.id}: ${data.rejectReason}`,
          createdById: data.approvedById,
          createdByName: data.approvedByName,
          branchId: originalTx.branchId || null,
          approvalStatus: 'APPROVED',
          approvedById: data.approvedById,
          approvedByName: data.approvedByName,
          approvedAt: new Date(),
          originalTxId: originalTx.id,
        }
      });

      // Mark existing transaction as REJECTED if exists
      const existingTx = await tx.transaction.findFirst({
        where: {
          OR: [
            { id: originalTx.referenceId || originalTx.id },
            { description: { contains: originalTx.referenceId || originalTx.id } }
          ]
        }
      });
      if (existingTx) {
        await tx.transaction.update({
          where: { id: existingTx.id },
          data: {
            status: 'REJECTED',
            updatedAt: new Date(),
          }
        });
      }

      // Also create an ADJUST_DEDUCT record in Transaction table
      await tx.transaction.create({
        data: {
          id: `REV-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          memberId: originalTx.customerId,
          amount: amountToDeduct,
          type: 'ADJUST_DEDUCT',
          description: JSON.stringify({
            reason: `Reversal of rejected Top-Up #${originalTx.referenceId || originalTx.id}: ${data.rejectReason}`,
            originalTxId: originalTx.id,
            referenceId: originalTx.referenceId,
            balanceBefore: balBefore,
            balanceAfter: balAfter,
            rejectedBy: data.approvedByName,
          }),
          status: 'COMPLETED',
          updatedAt: new Date(),
        }
      });
    }

    // Update original transaction to REJECTED (with linked Task reference)
    const updatedTx = await tx.walletTransaction.update({
      where: { id: data.id },
      data: {
        approvalStatus: 'REJECTED',
        approvedById: data.approvedById,
        approvedByName: data.approvedByName,
        approvedAt: new Date(),
        rejectReason: storedRejectReason,
      }
    });

    // Write ActivityLog
    try {
      await tx.activityLog.create({
        data: {
          entityId: originalTx.customerId,
          entityType: 'wallet',
          action: 'WALLET_REJECTED',
          details: JSON.stringify({
            originalTxId: originalTx.id,
            customerName: originalTx.customerName,
            type: originalTx.type,
            amount: originalTx.amount,
            rejectReason: data.rejectReason,
            rejectedBy: data.approvedByName,
            deductedFromWallet: shouldDeduct,
            balanceBefore: shouldDeduct ? balBefore : undefined,
            balanceAfter: shouldDeduct ? balAfter : undefined,
            taskId: createdTaskId,
          }),
          userId: data.approvedById,
          userName: data.approvedByName,
        }
      });
    } catch (e) {
      console.warn("Failed to write ActivityLog on wallet reject:", e);
    }

    return {
      success: true,
      originalTx: updatedTx,
      reversalTx: reversalWTx,
      updatedCustomer,
      deductedFromWallet: shouldDeduct,
      balanceBefore: shouldDeduct ? balBefore : undefined,
      balanceAfter: shouldDeduct ? balAfter : originalTx.balanceAfter,
      taskId: createdTaskId,
    };
  });
}

export async function bulkApproveWalletAction(data: {
  ids: string[];
  approvedById: string;
  approvedByName: string;
}) {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
  assertCanApproveWallet(authUser);
  data.approvedById = authUser.id;
  data.approvedByName = authUser.name || authUser.email;
  const targetTxs = await prisma.walletTransaction.findMany({
    where: { id: { in: data.ids } },
    select: { id: true, customerId: true, branchId: true },
  });
  const txCustomerIds = Array.from(new Set(targetTxs.map(t => t.customerId).filter(Boolean)));
  const txCustomers = txCustomerIds.length > 0 ? await prisma.customer.findMany({
    where: { id: { in: txCustomerIds } },
    select: { id: true, branchId: true },
  }) : [];
  const custBranchMap = new Map(txCustomers.map(c => [c.id, c.branchId]));
  for (const t of targetTxs) {
    const effectiveBranch = custBranchMap.get(t.customerId) ?? t.branchId ?? null;
    if (!canAccessCustomerRecords(authUser, effectiveBranch)) {
      throw new Error("Forbidden: Customer branch restriction");
    }
  }
  const count = await prisma.walletTransaction.updateMany({
    where: {
      id: { in: data.ids },
      approvalStatus: 'PENDING',
    },
    data: {
      approvalStatus: 'APPROVED',
      approvedById: data.approvedById,
      approvedByName: data.approvedByName,
      approvedAt: new Date(),
    }
  });

  try {
    await prisma.activityLog.create({
      data: {
        entityId: data.ids[0] || 'bulk',
        entityType: 'wallet',
        action: 'WALLET_BULK_APPROVED',
        details: JSON.stringify({
          count: count.count,
          approvedIds: data.ids,
          approvedBy: data.approvedByName,
        }),
        userId: data.approvedById,
        userName: data.approvedByName,
      }
    });
  } catch (e) {
    console.warn("Failed to write ActivityLog on bulk wallet approve:", e);
  }

  return { success: true, count: count.count };
}

// ─── REFUND & CORRECT ACTIONS ──────────────────────────────────────────────

export async function processRefundAndCorrectAction(data: {
  jobId: string;
  correctedAmount?: number;
  reason: string;
  refundChannel: string; // "original" | "wallet" | "cash"
  slipImageUrl?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  branchId?: string | null;
}) {
  const authUser = await assertServerActionAuthorized({
    requireWrite: true,
    forbidRoles: ['rider'],
    targetBranchId: data?.branchId || null,
  });
  const canRefund = authUser.role === 'admin' || authUser.role === 'superadmin' || authUser.permissions.includes('refund-job');
  if (!canRefund) {
    throw new Error("403 Forbidden: คุณไม่มีสิทธิ์ในการ Refund Job (ต้องมีสิทธิ์ refund-job หรือสิทธิ์ Admin)");
  }
  data.actorId = authUser.id;
  data.actorName = authUser.name || authUser.email;

  const result = await withJobUpdateLock(data.jobId, async () => prisma.$transaction(async (tx) => {
    await lockJobRowForUpdate(tx, data.jobId);
    const job = await tx.job.findUnique({
      where: { id: data.jobId },
      include: { customer: true, shift: true }
    });

    if (!job) {
      throw new Error("Job not found");
    }
    if (!canUserAccessJob(authUser, job)) {
      throw new Error("403 Forbidden: Cross-branch access denied");
    }

    if (job.refundId) {
      throw new Error("Job has already been refunded");
    }

    const originalAmount = Number(job.totalAmount) || 0;

    // Parse existing payments first to verify actual collected amount and eligibility
    let existingPayments: any[] = [];
    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (Array.isArray(parsed?.payments)) {
          existingPayments = parsed.payments;
        }
      } catch {}
    }

    const isWalkInPos = job.source === 'pos' || job.type === 'in_store';
    const isSettledShopPaid = isWalkInPos ? Boolean(job.isShopPaid || job.isPaid) : Boolean(job.isShopPaid);
    const recordedPaidSum = existingPayments.reduce((s, p) => s + (Number(p?.amount) || 0), 0);

    if (!isSettledShopPaid && recordedPaidSum <= 0) {
      throw new Error("ไม่สามารถทำรายการ Refund ได้ เนื่องจากออเดอร์นี้ยังไม่ได้รับชำระเงินสำเร็จ (Shop Paid)");
    }

    if (existingPayments.length === 0 && isSettledShopPaid && originalAmount > 0) {
      const rawOrigChannel = (job.paymentChannel || "").toLowerCase();
      existingPayments = [{
        amount: originalAmount,
        channel: job.paymentChannel || "Cash / COD",
        method:
          rawOrigChannel.includes("deduct") || rawOrigChannel.includes("wallet") || rawOrigChannel.includes("member")
            ? "credit"
            : rawOrigChannel.includes("transfer") || rawOrigChannel.includes("promptpay") || rawOrigChannel.includes("qr") || rawOrigChannel.includes("bank") || rawOrigChannel.includes("beam") || rawOrigChannel.includes("online")
            ? "transfer"
            : rawOrigChannel.includes("card")
            ? "card"
            : "cash",
        shiftId: job.shiftId || undefined,
      }];
    }

    const actualCollectedAmount = recordedPaidSum > 0
      ? (originalAmount > 0 ? Math.min(originalAmount, recordedPaidSum) : recordedPaidSum)
      : originalAmount;
    const refundAmount = Math.round(Math.max(0, actualCollectedAmount) * 100) / 100;

    // 1. Generate Credit Note sequence under advisory lock
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${CREDIT_NOTE_SEQ_KEY}))`;
    const seqSetting = await tx.setting.findUnique({
      where: { key: CREDIT_NOTE_SEQ_KEY }
    });
    const currentSeq = parseInt(seqSetting?.value || "0", 10);
    const nextSeq = currentSeq + 1;
    const creditNoteNumber = generateCreditNoteNumber(job.id);

    // 2. Prepare credit note receipt data JSON (Full Cancellation of original job)
    const creditNoteData = JSON.stringify({
      creditNoteNumber,
      jobId: job.id,
      originalBillNo: job.billNo,
      customerName: job.customerName,
      customerPhone: job.customerPhone,
      originalAmount,
      correctedAmount: 0,
      refundAmount,
      additionalAmount: 0,
      adjustmentType: "FULL_CANCELLATION_REISSUE",
      refundChannel: data.refundChannel,
      originalChannel: job.paymentChannel,
      reason: data.reason,
      slipImageUrl: data.slipImageUrl,
      issuedBy: data.actorName || "Staff",
      createdAt: new Date().toISOString(),
    });

    const isWalletPay = (p: any) => {
      const m = (p.method || "").toLowerCase();
      const ch = (p.channel || "").toLowerCase();
      return m === "credit" || m.includes("wallet") || m.includes("deduct") || ch.includes("deduct") || ch.includes("wallet") || ch.includes("member");
    };

    let walletRefundPortion = 0;
    let cashRefundPortion = 0;

    if (data.refundChannel === "wallet") {
      walletRefundPortion = refundAmount;
    } else if (data.refundChannel === "cash") {
      cashRefundPortion = refundAmount;
    } else {
      // "original" channel: refund according to original channels
      walletRefundPortion = existingPayments.filter(isWalletPay).reduce((s, p) => s + (Number(p.amount) || 0), 0);
      cashRefundPortion = existingPayments.filter(p => !isWalletPay(p) && ((p.channel || "").toLowerCase().includes("cash") || (p.method || "").toLowerCase() === "cash")).reduce((s, p) => s + (Number(p.amount) || 0), 0);
    }

    // Find active shift that actually pays out this cash refund
    let activeShiftForRefund = null;
    const isCashRefund = cashRefundPortion > 0;
    if (isCashRefund) {
      if (data.actorId) {
        activeShiftForRefund = await tx.cashierShift.findFirst({
          where: { userId: data.actorId, status: "open" },
          orderBy: { openedAt: "desc" }
        });
      }
      const targetBranchId = data.branchId || job.branchId;
      if (!activeShiftForRefund && targetBranchId) {
        activeShiftForRefund = await tx.cashierShift.findFirst({
          where: { branchId: targetBranchId, status: "open" },
          orderBy: { openedAt: "desc" }
        });
      }
    }
    const effectiveShiftId = activeShiftForRefund?.id || (job.shift?.status === "open" ? job.shiftId : null);
    const isShiftAffected = Boolean(isCashRefund && effectiveShiftId);

    // 3. Create JobRefund record
    const jobRefund = await tx.jobRefund.create({
      data: {
        jobId: job.id,
        originalAmount,
        correctedAmount: 0,
        refundAmount,
        originalChannel: job.paymentChannel || "Unspecified",
        refundChannel: data.refundChannel,
        reason: data.reason,
        slipImageUrl: data.slipImageUrl || null,
        creditNoteNumber,
        creditNoteData,
        walletAffected: walletRefundPortion > 0 && !!job.customerId,
        shiftAffected: isShiftAffected,
        shiftId: effectiveShiftId,
        createdById: data.actorId || null,
        createdByName: data.actorName || "Staff",
        branchId: data.branchId || job.branchId || null,
      }
    });

    // 4. Update Original Job -> status: 'cancel'
    const refundRemark = `[CANCELLED & REFUNDED ฿${originalAmount.toLocaleString()} via ${creditNoteNumber}: ${data.reason}]`;
    await tx.job.update({
      where: { id: job.id },
      data: {
        refundId: jobRefund.id,
        remark: job.remark ? `${job.remark} | ${refundRemark}` : refundRemark,
        status: "cancel",
      }
    });

    // 5. Duplicate Job with RF- prefix and unlocked paid status
    const cleanId = job.id.replace(/^RF-/, "");
    let newJobId = `RF-${cleanId}`;
    const existingJobWithId = await tx.job.findUnique({ where: { id: newJobId } });
    if (existingJobWithId) {
      newJobId = `RF-${cleanId}-${Date.now().toString().slice(-4)}`;
    }

    // Keep original billNo exactly as requested (remove any -R suffix)
    const newBillNo = job.billNo ? String(job.billNo).replace(/-R\d+$/i, "").trim() : null;

    // Clean adminNotesJson to keep communication notes but wipe out payments
    let cleanAdminNotesJson: string | null = null;
    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (typeof parsed === "object" && parsed !== null) {
          cleanAdminNotesJson = JSON.stringify({
            ...parsed,
            payments: []
          });
        }
      } catch {
        cleanAdminNotesJson = null;
      }
    }

    // Clean billImageUrl: keep user photos (bills/bag), but filter out old proforma/receipt generated proofs
    let cleanBillImageUrl: string | null = null;
    if (job.billImageUrl) {
      try {
        const urls: string[] = JSON.parse(job.billImageUrl);
        if (Array.isArray(urls)) {
          const filtered = urls.filter(u => !u.includes("/proofs/proforma-") && !u.includes("/proofs/receipt-"));
          cleanBillImageUrl = filtered.length > 0 ? JSON.stringify(filtered) : null;
        }
      } catch {
        cleanBillImageUrl = null;
      }
    }

    // Clean old remark to strip previous Proforma and Revision tags from cancelled job
    const oldRemarks = (job.remark || "")
      .split(" | ")
      .map(r => r.trim())
      .filter(r => !r.startsWith("Proforma:") && !r.startsWith("Revision:") && !r.startsWith("[REISSUED"));

    const cleanOriginalId = formatJobDisplayId(job.id).replace(/^RF-/i, "");
    const newProformaBase = `PR-${cleanOriginalId}`;
    const newRevision = 1;
    let initialCartHash: string | null = null;
    try {
      const items = job.itemsJson ? JSON.parse(job.itemsJson) : [];
      const vatMatch = job.remark?.match(/VAT:\s*(\w+)\s*\((\d+(?:\.\d+)?)\%\)/i);
      const vatType = vatMatch ? vatMatch[1].toLowerCase() : "none";
      const vatRate = vatMatch ? parseFloat(vatMatch[2]) : 0;
      const speedMatch = job.remark?.match(/Express\s*(\d+)%/i);
      const speed = speedMatch ? `express_${speedMatch[1]}` : "standard";
      const hasDiscountOn = job.remark ? job.remark.includes("Discount: on") : false;
      const discountPercent = hasDiscountOn ? (job.discountPercent || 0) : 0;

      initialCartHash = computeCartHash({
        items,
        serviceSpeed: speed,
        fee: job.fee || 0,
        discountPercent,
        vatType,
        vatRate,
        customerName: job.customerName,
        customerPhone: job.customerPhone,
        deliveryAt: job.deliveryScheduledAt,
      });
    } catch {}

    const reissuedRemark = [
      `[REISSUED from #${job.id} (CN: ${creditNoteNumber})]`,
      `Proforma: ${newProformaBase}-R${newRevision}`,
      `Revision: ${newRevision}`,
      ...oldRemarks
    ].filter(Boolean).join(" | ").trim();

    const duplicatedJob = await tx.job.create({
      data: {
        id: newJobId,
        type: job.type,
        customerId: job.customerId,
        customerName: job.customerName,
        customerPhone: job.customerPhone,
        pickupLocation: job.pickupLocation,
        dropoffLocation: job.dropoffLocation,
        pickupLat: job.pickupLat,
        pickupLng: job.pickupLng,
        dropoffLat: job.dropoffLat,
        dropoffLng: job.dropoffLng,
        distance: job.distance,
        fee: job.fee,
        status: "completed",
        scheduledAt: job.scheduledAt || new Date(),
        completedAt: job.completedAt || new Date(),
        source: job.source || "pos",
        totalAmount: originalAmount,
        paymentMethod: job.paymentMethod,
        paymentChannel: job.paymentChannel,
        isPaid: Boolean(job.isPaid),
        isShopPaid: false,
        shopPaidAt: null,
        csoPaidAt: job.csoPaidAt,
        discount: job.discount || 0,
        discountPercent: job.discountPercent || 0,
        pickupDistance: job.pickupDistance,
        deliveryDistance: job.deliveryDistance,
        pickupCommission: job.pickupCommission,
        deliveryCommission: job.deliveryCommission,
        pickupScheduledAt: job.pickupScheduledAt,
        pickupScheduledEndAt: job.pickupScheduledEndAt,
        deliveryScheduledAt: job.deliveryScheduledAt,
        deliveryScheduledEndAt: job.deliveryScheduledEndAt,
        pickupRiderId: job.pickupRiderId,
        deliveryRiderId: job.deliveryRiderId,
        itemsJson: job.itemsJson,
        legsJson: job.legsJson,
        remark: reissuedRemark,
        billNo: newBillNo,
        adminNotesJson: cleanAdminNotesJson,
        branchId: job.branchId,
        subStatus: null,
        laundryTypes: job.laundryTypes,
        createdBy: data.actorName || job.createdBy,
        cashPlaced: Boolean(job.cashPlaced),
        isStuck: false,
        shiftId: null,
        walletBalanceAfter: null,
        proformaNumber: newProformaBase,
        proformaRevision: newRevision,
        proformaCartHash: initialCartHash,
        refundId: null,
        refundedFromId: job.id,
        bagImageUrl: job.bagImageUrl,
        billImageUrl: cleanBillImageUrl,
        serviceType: job.serviceType,
        proofImageUrl: job.proofImageUrl,
        pickupProofImageUrl: job.pickupProofImageUrl,
        deliveryProofImageUrl: job.deliveryProofImageUrl,
        riderId: job.riderId,
      }
    });

    await tx.jobRefund.update({
      where: { id: jobRefund.id },
      data: { correctedJobId: duplicatedJob.id }
    });

    // 6. Handle Wallet refund if walletRefundPortion > 0, and ALWAYS create a PENDING review record for Accounts
    if (walletRefundPortion > 0 && job.customerId) {
      await lockCustomerRowForWallet(tx, job.customerId);
      const currentCust = await tx.customer.findUnique({ where: { id: job.customerId } });
      if (currentCust) {
        const balBefore = currentCust.creditBalance || 0;
        const balAfter = Math.round((balBefore + walletRefundPortion) * 100) / 100;

        await tx.customer.update({
          where: { id: job.customerId },
          data: { creditBalance: balAfter }
        });

        // Create WalletTransaction record in PENDING state so Accounts reviews every refund
        const walletTx = await tx.walletTransaction.create({
          data: {
            customerId: job.customerId,
            customerName: currentCust.name,
            type: "REFUND",
            amount: walletRefundPortion,
            direction: "CREDIT",
            balanceBefore: balBefore,
            balanceAfter: balAfter,
            referenceId: job.id,
            referenceType: "job",
            paymentChannel: data.refundChannel || "Wallet",
            reason: `Full Refund from Job #${job.id} (CN: ${creditNoteNumber}): ${data.reason}`,
            createdById: data.actorId || null,
            createdByName: data.actorName || "Staff",
            branchId: data.branchId || job.branchId || null,
            approvalStatus: "PENDING",
          }
        });

        await tx.jobRefund.update({
          where: { id: jobRefund.id },
          data: { walletTxId: walletTx.id }
        });
      }
    } else if (refundAmount > 0) {
      const currentCust = job.customerId
        ? await tx.customer.findUnique({ where: { id: job.customerId } })
        : null;
      const custBal = currentCust?.creditBalance || 0;
      const auditTx = await tx.walletTransaction.create({
        data: {
          customerId: job.customerId || "walk-in",
          customerName: currentCust?.name || job.customerName || "Customer",
          type: "UNLOCK_PAID",
          amount: refundAmount,
          direction: "NEUTRAL",
          balanceBefore: custBal,
          balanceAfter: custBal,
          referenceId: job.id,
          referenceType: "job",
          paymentChannel: data.refundChannel || job.paymentChannel || "Cash/Transfer",
          reason: `Full Refund (${data.refundChannel}) from Job #${job.id} (CN: ${creditNoteNumber}): ${data.reason}`,
          createdById: data.actorId || null,
          createdByName: data.actorName || "Staff",
          branchId: data.branchId || job.branchId || null,
          approvalStatus: "PENDING",
        }
      });
      await tx.jobRefund.update({
        where: { id: jobRefund.id },
        data: { walletTxId: auditTx.id }
      });
    }

    // 7. Handle CashierShift if cashRefundPortion > 0 and active open shift exists
    if (effectiveShiftId && isShiftAffected && cashRefundPortion > 0) {
      const shift = await tx.cashierShift.findUnique({ where: { id: effectiveShiftId } });
      if (shift && shift.status === "open") {
        await tx.cashierShift.update({
          where: { id: effectiveShiftId },
          data: {
            cashSales: Math.max(0, (shift.cashSales || 0) - cashRefundPortion),
            expectedCash: Math.max(0, (shift.expectedCash || 0) - cashRefundPortion),
          }
        });
      }
    }

    // 8. Log ActivityLog
    await tx.activityLog.create({
      data: {
        entityId: job.id,
        entityType: "job",
        action: "REFUND_AND_REISSUE",
        details: JSON.stringify({
          jobId: job.id,
          creditNoteNumber,
          originalAmount,
          refundAmount,
          refundChannel: data.refundChannel,
          reason: data.reason,
          duplicatedJobId: duplicatedJob.id,
        }),
        userId: data.actorId || null,
        userName: data.actorName || "Staff",
      }
    });

    return {
      success: true,
      jobRefund,
      creditNoteNumber,
      duplicatedJobId: duplicatedJob.id,
      duplicatedJob,
      correctedJob: duplicatedJob,
    };
  }));

  // 9. Void promo redemption on upstream marketing server if applicable (fire-and-forget)
  if (result?.jobRefund) {
    try {
      const originalJob = await prisma.job.findUnique({ where: { id: data.jobId } });
      const promoMatch = originalJob?.remark?.match(/Promo:\s*([^\s(|]+)/i);
      if (promoMatch && promoMatch[1]) {
        const pCode = promoMatch[1].trim().toUpperCase();
        try {
          await prisma.customerVoucher.updateMany({
            where: {
              OR: [
                { usedJobId: data.jobId, status: "USED" },
                { code: { equals: pCode, mode: "insensitive" as const }, status: "USED", OR: [{ usedJobId: data.jobId }, { usedJobId: null }] },
              ],
            },
            data: { status: "ACTIVE", usedAt: null, usedJobId: null, discountAmountUsed: null },
          });
          console.log(`[CustomerVoucher] Restored voucher to ACTIVE on refund for job ${data.jobId}`);
        } catch (err) {
          console.warn("[CustomerVoucher] Void/restore in job refund failed:", err);
        }

        const promoBase = process.env.TLS_PROMO_API_BASE || "https://thatlaundryshop.com";
        const promoKey = process.env.TLS_PROMO_API_KEY || "tls_pos_live_4cd242ae264a906fd734de04396617407bdb59f74d67bcac";
        fetch(`${promoBase}/api/pos/promo/void`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-tls-pos-key": promoKey },
          body: JSON.stringify({ code: pCode, receiptNo: data.jobId }),
        }).catch((e) => console.warn("[PromoCode] Void failed (non-blocking):", e));
      }
    } catch {}
  }

  if (result?.duplicatedJob) {
    await publishOrderEvent({
      type: 'job.updated',
      jobId: data.jobId,
      updatedAt: new Date(),
      branchId: result.duplicatedJob.branchId,
      brand: result.duplicatedJob.brand,
      status: 'cancel',
      action: 'refund_cancel',
      changedFields: ['status', 'refundId', 'remark'],
      actorId: data.actorId,
      actorName: data.actorName,
    });
    await publishOrderEvent({
      type: 'job.created',
      job: result.duplicatedJob,
      action: 'refund_reissue',
      actorId: data.actorId,
      actorName: data.actorName,
    });
  }

  invalidateDbCache('customers');
  return result;
}

export async function getJobRefundsAction(filters?: {
  jobId?: string;
  startDate?: string;
  endDate?: string;
  branchId?: string;
}) {
  const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'], targetBranchId: filters?.branchId || null });
  if (!isAdminOrSuperadmin(authUser) && authUser.branchId && authUser.branchId !== 'all') {
    filters = { ...(filters || {}), branchId: authUser.branchId };
  }
  const where: any = {};
  if (filters?.jobId) where.jobId = filters.jobId;
  if (filters?.branchId && filters.branchId !== 'all') where.branchId = filters.branchId;

  if (filters?.startDate || filters?.endDate) {
    where.createdAt = {};
    if (filters.startDate) where.createdAt.gte = new Date(filters.startDate);
    if (filters.endDate) where.createdAt.lte = new Date(filters.endDate);
  }

  return await prisma.jobRefund.findMany({
    where,
    orderBy: { createdAt: 'desc' }
  });
}

export async function unlockPaidJobAction(data: {
  jobId: string;
  reason: string;
  actorId?: string;
  actorName?: string;
  actorRole?: string;
}): Promise<{
  success: boolean;
  error?: string;
  updatedJob?: any;
  walletRefundAmount?: number;
  clearedPayments?: any[];
}> {
  try {
    const authUser = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ['rider'],
    });
    const unlockRes = await withJobUpdateLock(data.jobId, async () => prisma.$transaction(async (tx) => {
      // ──── 1. Lock Row & Fetch & Validate ────
      await lockJobRowForUpdate(tx, data.jobId);
      const job = await tx.job.findUnique({ where: { id: data.jobId } });
      if (!job) throw new Error("Job not found");
      if (!canUserAccessJob(authUser, job)) throw new Error("403 Forbidden: Cross-branch access denied");
      if (!job.isPaid && !job.isShopPaid) throw new Error("Job is not currently paid");
      const role = (authUser.role || "").toLowerCase();
      const hasFullAccess = role === "admin" || role === "superadmin" || role === "accounting" || authUser.permissions.includes("accounting");
      data.actorId = authUser.id;
      data.actorName = authUser.name || authUser.email;
      data.actorRole = authUser.role;
      if (!hasFullAccess) {
        const paymentDate = getJobPaymentDate(job);
        if (!isPaidTodayOrYesterday(paymentDate)) {
          throw new Error("CSO สามารถปลดล็อคการชำระเงินได้เฉพาะงานที่บันทึกชำระวันนี้และเมื่อวานเท่านั้น");
        }
      }

      // ──── 2. Parse Existing Payments from adminNotesJson ────
      let existingNotes: any = {};
      let existingPayments: any[] = [];
      if (job.adminNotesJson) {
        try {
          const parsed = JSON.parse(job.adminNotesJson);
          existingNotes = parsed || {};
          existingPayments = Array.isArray(parsed.payments) ? parsed.payments : [];
        } catch {}
      }

      // Legacy fallback: if payments array is empty but job was marked paid
      if (existingPayments.length === 0 && (job.isPaid || job.isShopPaid) && (job.totalAmount || 0) > 0) {
        const legacyMethod = (job.paymentChannel || job.paymentMethod || "cash").toLowerCase();
        existingPayments = [{
          amount: job.totalAmount || 0,
          method:
            !legacyMethod.includes("hq") && (legacyMethod.includes("credit") || legacyMethod.includes("wallet") || legacyMethod.includes("member"))
              ? "credit"
              : legacyMethod.includes("transfer") || legacyMethod.includes("promptpay") || legacyMethod.includes("qr") || legacyMethod.includes("bank") || legacyMethod.includes("beam") || legacyMethod.includes("online")
              ? "transfer"
              : legacyMethod.includes("card") || legacyMethod.includes("edc") || legacyMethod.includes("visa") || legacyMethod.includes("master")
              ? "card"
              : "cash",
          channel: job.paymentChannel || job.paymentMethod || undefined,
          shiftId: job.shiftId || undefined,
          timestamp: job.updatedAt?.toISOString() || new Date().toISOString(),
          paidBy: "Legacy Record"
        }];
      }

      // ──── 3. Wallet Refund (สำหรับยอดที่ชำระด้วย Member Wallet / Credit) ────
      const isWalletPay = (p: any) => {
        const m = (p.method || "").toLowerCase();
        const ch = (p.channel || "").toLowerCase();
        if (ch.includes("hq")) return false;
        return m === "credit" || m.includes("wallet") || m.includes("deduct") || ch.includes("deduct") || ch.includes("wallet") || ch.includes("member");
      };

      const rawWalletRefundAmount = existingPayments
        .filter(isWalletPay)
        .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      const totalUnlockedAmount =
        existingPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0) ||
        Number(job.totalAmount) ||
        0;
      const unlockedChannels = Array.from(
        new Set(existingPayments.map((p: any) => p.channel || p.method).filter(Boolean))
      ).join(", ") || job.paymentChannel || job.paymentMethod || "Paid";

      // Annotate any prior PENDING DEDUCT transactions for this job so Accounts sees that this payment was unlocked
      const priorPendingDeducts = await tx.walletTransaction.findMany({
        where: {
          referenceId: job.id,
          type: "DEDUCT",
          approvalStatus: "PENDING",
        },
      });
      for (const priorTx of priorPendingDeducts) {
        if (!priorTx.reason?.includes("[Unlocked:")) {
          await tx.walletTransaction.update({
            where: { id: priorTx.id },
            data: {
              reason: `${priorTx.reason || `Order Payment #${job.billNo || job.id}`} [Unlocked: ${data.reason}]`,
            },
          });
        }
      }

      let walletRefundAmount = 0;
      const preCheckCustomer = job.customerId ? await tx.customer.findUnique({ where: { id: job.customerId }, select: { id: true, isMember: true } }) : null;
      if (rawWalletRefundAmount > 0 && job.customerId && preCheckCustomer?.isMember) {
        walletRefundAmount = rawWalletRefundAmount;
        await lockCustomerRowForWallet(tx, job.customerId);
        const customer = await tx.customer.findUnique({ where: { id: job.customerId } });
        if (customer) {
          const balBefore = customer.creditBalance || 0;
          const balAfter = Math.round((balBefore + walletRefundAmount) * 100) / 100;

          await tx.customer.update({
            where: { id: job.customerId },
            data: { creditBalance: balAfter },
          });

          await tx.walletTransaction.create({
            data: {
              customerId: job.customerId,
              customerName: customer.name,
              type: "REFUND",
              amount: walletRefundAmount,
              direction: "CREDIT",
              balanceBefore: balBefore,
              balanceAfter: balAfter,
              reason: `🔓 Unlock Paid: ${data.reason}`,
              referenceId: job.id,
              referenceType: "job",
              paymentChannel: unlockedChannels,
              branchId: job.branchId || null,
              createdById: data.actorId || null,
              createdByName: data.actorName || "CSO",
              approvalStatus: "PENDING",
            },
          });
        }
      } else {
        // Non-wallet payment unlocked (Cash, Transfer, Card, etc.) -> Create PENDING UNLOCK_PAID review record so Accounts is always notified!
        const customer = job.customerId
          ? await tx.customer.findUnique({ where: { id: job.customerId } })
          : null;
        const custBal = customer?.creditBalance || 0;
        await tx.walletTransaction.create({
          data: {
            customerId: job.customerId || "walk-in",
            customerName: customer?.name || job.customerName || "Customer",
            type: "UNLOCK_PAID",
            amount: totalUnlockedAmount,
            direction: "NEUTRAL",
            balanceBefore: custBal,
            balanceAfter: custBal,
            reason: `🔓 Unlock Paid (${unlockedChannels}): ${data.reason}`,
            referenceId: job.id,
            referenceType: "job",
            paymentChannel: unlockedChannels,
            branchId: job.branchId || null,
            createdById: data.actorId || null,
            createdByName: data.actorName || "CSO",
            approvalStatus: "PENDING",
          },
        });
      }

      // ──── 4. Cashier Shift Adjustment (สำหรับกะที่ยังเปิดอยู่) ────
      for (const pay of existingPayments) {
        const effectiveShiftId = pay.shiftId || job.shiftId;
        if (!effectiveShiftId) continue;

        const shift = await tx.cashierShift.findUnique({ where: { id: effectiveShiftId } });
        if (shift && shift.status === "open") {
          const m = (pay.method || "").toLowerCase();
          const ch = (pay.channel || "").toLowerCase();
          const amount = Number(pay.amount) || 0;
          const shiftUpdates: any = {};

          if (m === "cash" || ch.includes("cash") || ch.includes("cod")) {
            shiftUpdates.cashSales = Math.max(0, (shift.cashSales || 0) - amount);
            shiftUpdates.expectedCash = Math.max(0, (shift.expectedCash || 0) - amount);
          } else if (m === "transfer" || ch.includes("transfer") || ch.includes("qr") || ch.includes("promptpay")) {
            shiftUpdates.transferSales = Math.max(0, (shift.transferSales || 0) - amount);
          } else if (m === "card" || ch.includes("card") || ch.includes("debit")) {
            shiftUpdates.cardSales = Math.max(0, (shift.cardSales || 0) - amount);
          } else if (isWalletPay(pay)) {
            shiftUpdates.creditSales = Math.max(0, (shift.creditSales || 0) - amount);
          }

          if (Object.keys(shiftUpdates).length > 0) {
            await tx.cashierShift.update({
              where: { id: effectiveShiftId },
              data: shiftUpdates,
            });
          }
        }
      }

      // ──── 5. Append Unlock Log into adminNotesJson.notes ────
      const existingLogs = Array.isArray(existingNotes.notes) ? existingNotes.notes : [];
      const unlockLog = {
        id: crypto.randomUUID(),
        text: `🔓 UNLOCK PAID — ${data.reason}${walletRefundAmount > 0 ? ` | Wallet Refund: ฿${walletRefundAmount.toLocaleString()}` : ""}`,
        timestamp: new Date().toISOString(),
        userId: data.actorId || "system",
        userName: data.actorName || "CSO",
      };

      const prevClearedIds = Array.isArray(existingNotes.clearedChargeIds) ? existingNotes.clearedChargeIds : [];
      const newClearedIds = Array.from(
        new Set([
          ...prevClearedIds,
          ...existingPayments.map((p: any) => p?.chargeId).filter(Boolean),
          ...(existingNotes.lastBeamPaymentLink?.id ? [existingNotes.lastBeamPaymentLink.id] : []),
        ])
      );

      const { lastBeamPaymentLink: _removedBeamLink, ...restNotes } = existingNotes;
      const updatedNotesJson = JSON.stringify({
        ...restNotes,
        payments: [], // Clear ALL payments (Option A)
        clearedChargeIds: newClearedIds,
        notes: [...existingLogs, unlockLog],
      });

      // ──── 6. Clean billImageUrl: Remove old receipt proofs ────
      let updatedBillImageUrl: string | null = null;
      if (job.billImageUrl) {
        try {
          const parsed = JSON.parse(job.billImageUrl);
          if (Array.isArray(parsed)) {
            const filtered = parsed.filter((u: string) => 
              typeof u === "string" && 
              !u.includes(`/receipt-${job.id}`) && 
              !u.includes(`receipt-${job.id}.png`) && 
              !u.includes("/proofs/receipt-")
            );
            updatedBillImageUrl = filtered.length > 0 ? JSON.stringify(filtered) : null;
          } else if (typeof parsed === "string") {
            const isReceipt = parsed.includes(`/receipt-${job.id}`) || parsed.includes(`receipt-${job.id}.png`) || parsed.includes("/proofs/receipt-");
            updatedBillImageUrl = isReceipt ? null : JSON.stringify([parsed]);
          }
        } catch {
          if (typeof job.billImageUrl === "string" && (job.billImageUrl.includes(`/receipt-${job.id}`) || job.billImageUrl.includes("/proofs/receipt-"))) {
            updatedBillImageUrl = null;
          } else {
            updatedBillImageUrl = job.billImageUrl;
          }
        }
      }

      // ──── 7. Update Job: Reset Paid Flags & billImageUrl ────
      const updatedJob = await tx.job.update({
        where: { id: data.jobId },
        data: {
          isPaid: false,
          isShopPaid: false,
          shopPaidAt: null,
          csoPaidAt: null,
          walletBalanceAfter: null,
          adminNotesJson: updatedNotesJson,
          billImageUrl: updatedBillImageUrl,
        },
      });

      // ──── 7. ActivityLog for Audit Trail ────
      await tx.activityLog.create({
        data: {
          entityId: data.jobId,
          entityType: "job",
          action: "UNLOCK_PAID",
          details: JSON.stringify({
            reason: data.reason,
            clearedPayments: existingPayments,
            walletRefundAmount,
            timestamp: new Date().toISOString(),
          }),
          userId: data.actorId || null,
          userName: data.actorName || null,
        },
      });

      return {
        success: true,
        updatedJob,
        walletRefundAmount,
        clearedPayments: existingPayments,
      };
    }, { maxWait: 15000, timeout: 30000 }));

    if (unlockRes.walletRefundAmount && unlockRes.updatedJob?.customerId) {
      const refreshedCust = await prisma.customer.findUnique({
        where: { id: unlockRes.updatedJob.customerId },
        include: { addresses: { orderBy: { isPrimary: 'desc' } } },
      });
      if (refreshedCust) primeCustomerCache(refreshedCust);
    }
    if (unlockRes.updatedJob) {
      await publishOrderEvent({
        type: 'job.updated',
        job: unlockRes.updatedJob,
        action: 'unlock_paid',
        changedFields: ['isPaid', 'isShopPaid', 'walletBalanceAfter', 'adminNotesJson', 'billImageUrl'],
        actorId: data.actorId,
        actorName: data.actorName,
      });
    }
    return unlockRes;
  } catch (err: any) {
    console.error("[unlockPaidJobAction] Error:", err);
    return {
      success: false,
      error: err?.message || "Failed to unlock paid job",
    };
  }
}

// ==========================================
// MULTI-PAYMENT / SPLIT PAYMENT ACTIONS
// ==========================================

export async function recordJobPaymentAction(data: {
  jobId: string;
  amount: number;
  channel: string;
  method?: string;
  actorId?: string;
  actorName?: string;
  actorRole?: string;
  shiftId?: string | null;
  slipUrl?: string | null;
  note?: string | null;
  received?: number;
  change?: number;
}): Promise<{
  success: boolean;
  error?: string;
  updatedJob?: any;
  paymentEntry?: any;
  newBalance?: number;
  couponsIssued?: any[];
}> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    data.actorId = authUser.id;
    data.actorName = authUser.name || authUser.email;
    data.actorRole = authUser.role;
    const result = await withJobUpdateLock(data.jobId, async () => prisma.$transaction(async (tx) => {
      await lockJobRowForUpdate(tx, data.jobId);
      const job = await tx.job.findUnique({ where: { id: data.jobId } });
      if (!job) throw new Error("Job not found");
      if (!canUserAccessJob(authUser, job)) throw new Error("403 Forbidden: Cross-branch access denied");
      if (job.status === 'cancel') throw new Error("งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้");

      const amount = Math.round(Number(data.amount) * 100) / 100;
      if (isNaN(amount) || amount <= 0) throw new Error("จำนวนเงินต้องมากกว่า 0");

      const totalAmount = Number(job.totalAmount) || 0;

      // Parse existing payments
      let existingNotes: any = {};
      let existingPayments: any[] = [];
      if (job.adminNotesJson) {
        try {
          const parsed = JSON.parse(job.adminNotesJson);
          existingNotes = parsed || {};
          existingPayments = Array.isArray(parsed.payments) ? parsed.payments : [];
        } catch {}
      }

      const currentPaid = existingPayments.reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
      const remaining = Math.max(0, Math.round((totalAmount - currentPaid) * 100) / 100);

      // Check if amount exceeds remaining (allow 0.01 margin for float rounding)
      if (totalAmount > 0 && amount > remaining + 0.01) {
        throw new Error(`ยอดเงินที่ระบุ (฿${amount}) เกินยอดคงเหลือที่ค้างชำระ (฿${remaining})`);
      }

      const rawChannelLower = (data.channel || "").toLowerCase();
      const method = data.method || (
        rawChannelLower.includes("member") || rawChannelLower.includes("wallet") || rawChannelLower.includes("deduct") ? "credit" :
        rawChannelLower.includes("transfer") || rawChannelLower.includes("promptpay") || rawChannelLower.includes("qr") || rawChannelLower.includes("bank") || rawChannelLower.includes("beam") || rawChannelLower.includes("online") ? "transfer" :
        rawChannelLower.includes("card") || rawChannelLower.includes("edc") || rawChannelLower.includes("visa") || rawChannelLower.includes("master") ? "card" : "cash"
      );

      let newBalance: number | undefined = undefined;

      // If method is credit / Deduct Member
      if (method === "credit") {
        if (!job.customerId) throw new Error("ไม่พบข้อมูลลูกค้าสำหรับหักกระเป๋าเงินสมาชิก");
        await lockCustomerRowForWallet(tx, job.customerId);
        const customer = await tx.customer.findUnique({ where: { id: job.customerId } });
        if (!customer) throw new Error("ไม่พบข้อมูลลูกค้าในระบบ");
        if (!customer.isMember) throw new Error("ลูกค้ารายนี้ไม่ได้เป็นสมาชิก (Member)");

        // Check expiry
        if (customer.memberExpiryDate && new Date(customer.memberExpiryDate).getTime() < Date.now()) {
          throw new Error("กระเป๋าเงินสมาชิกหมดอายุแล้ว กรุณาเติมเงินต่ออายุก่อนใช้งาน");
        }

        const currentBal = customer.creditBalance || 0;
        if (currentBal < amount) {
          throw new Error(`ยอดเงินในกระเป๋า Wallet ไม่เพียงพอ (มี ฿${currentBal.toLocaleString()}, ต้องการหัก ฿${amount.toLocaleString()})`);
        }

        const balBefore = currentBal;
        const balAfter = Math.round((balBefore - amount) * 100) / 100;

        await tx.customer.update({
          where: { id: job.customerId },
          data: { creditBalance: balAfter }
        });

        await tx.walletTransaction.create({
          data: {
            customerId: job.customerId,
            customerName: customer.name,
            type: "DEDUCT",
            amount: amount,
            direction: "DEBIT",
            balanceBefore: balBefore,
            balanceAfter: balAfter,
            reason: `ชำระค่างาน #${job.id}${data.note ? ` (${data.note})` : ""}`,
            referenceId: job.id,
            referenceType: "job",
            paymentChannel: data.channel,
            branchId: job.branchId || null,
            createdById: data.actorId || null,
            createdByName: data.actorName || "Staff",
            approvalStatus: "PENDING",
          }
        });

        newBalance = balAfter;
      }

      // Handle CashierShift sales by payment method when shiftId is provided
      const effectiveShiftId = data.shiftId || job.shiftId;
      if (effectiveShiftId) {
        const shift = await tx.cashierShift.findUnique({ where: { id: effectiveShiftId } });
        if (shift && shift.status === "open") {
          if (method === "cash") {
            await tx.cashierShift.update({
              where: { id: effectiveShiftId },
              data: {
                cashSales: { increment: amount },
                expectedCash: { increment: amount },
              }
            });
          } else if (method === "transfer") {
            await tx.cashierShift.update({
              where: { id: effectiveShiftId },
              data: {
                transferSales: { increment: amount },
              }
            });
          } else if (method === "card") {
            await tx.cashierShift.update({
              where: { id: effectiveShiftId },
              data: {
                cardSales: { increment: amount },
              }
            });
          } else if (method === "credit") {
            await tx.cashierShift.update({
              where: { id: effectiveShiftId },
              data: {
                creditSales: { increment: amount },
              }
            });
          }
        }
      }

      // Construct payment entry
      const effReceived = method === "cash" && data.received != null && !isNaN(Number(data.received)) && Number(data.received) > 0
        ? Math.round(Number(data.received) * 100) / 100
        : undefined;
      const effChange = effReceived !== undefined
        ? (data.change != null && !isNaN(Number(data.change)) ? Math.max(0, Math.round(Number(data.change) * 100) / 100) : Math.max(0, Math.round((effReceived - amount) * 100) / 100))
        : undefined;
      const paymentEntry = {
        id: crypto.randomUUID(),
        amount,
        channel: data.channel,
        method,
        timestamp: new Date().toISOString(),
        shiftId: effectiveShiftId || null,
        paidBy: data.actorName || "Staff",
        slipUrl: data.slipUrl || null,
        note: data.note || null,
        ...(effReceived !== undefined ? { received: effReceived, change: effChange } : {}), ...(resolveBeamSettlementDate(new Date(), data.channel).isRolledOver ? { actualPaidAt: new Date().toISOString() } : {}),
      };

      paymentEntry.timestamp = resolveBeamSettlementDate(new Date(), data.channel).effectiveDate.toISOString(); const updatedPayments = [...existingPayments, paymentEntry];
      const newTotalPaid = updatedPayments.reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
      const isFullyPaid = (totalAmount > 0 && newTotalPaid >= totalAmount - 0.01);

      // Determine paymentChannel string
      const distinctChannels = Array.from(new Set(updatedPayments.map(p => p.channel).filter(Boolean)));
      let finalChannel = job.paymentChannel;
      if (distinctChannels.length === 1) {
        finalChannel = distinctChannels[0];
      } else if (distinctChannels.length > 1) {
        finalChannel = "Split Payment";
      }

      // Log note
      const existingLogs = Array.isArray(existingNotes.notes) ? existingNotes.notes : [];
      const paymentLog = {
        id: crypto.randomUUID(),
        text: `💰 RECORD PAYMENT: ฿${amount.toLocaleString()} via ${data.channel}${isFullyPaid ? " (ชำระครบถ้วนแล้ว)" : ` (ค้างอีก ฿${Math.max(0, totalAmount - newTotalPaid).toLocaleString()})`}`,
        timestamp: new Date().toISOString(),
        userId: data.actorId || "system",
        userName: data.actorName || "Staff",
      };

      const updatedAdminNotesJson = JSON.stringify({
        ...existingNotes,
        payments: updatedPayments,
        notes: [...existingLogs, paymentLog],
      });

      // Invalidate stale receipt images so auto-receipt-worker captures a fresh receipt with latest payment and wallet balance
      let updatedBillImageUrl = job.billImageUrl;
      if (job.billImageUrl) {
        try {
          const parsedBills = JSON.parse(job.billImageUrl);
          const billsArr: string[] = Array.isArray(parsedBills) ? parsedBills : [parsedBills];
          const filteredBills = billsArr.filter(
            (url) => typeof url === "string" && !url.includes(`receipt-${job.id}`) && !url.includes("/receipt-")
          );
          updatedBillImageUrl = filteredBills.length > 0 ? JSON.stringify(filteredBills) : null;
        } catch {}
      }

      const updatedJob = await tx.job.update({
        where: { id: data.jobId },
        data: {
          isPaid: isFullyPaid ? true : job.isPaid,
          isShopPaid: isFullyPaid ? true : job.isShopPaid,
          csoPaidAt: isFullyPaid ? (job.csoPaidAt || resolveBeamSettlementDate(new Date(), isBeamPaymentChannel(data.channel) ? data.channel : finalChannel).effectiveDate) : job.csoPaidAt,
          walletBalanceAfter: newBalance !== undefined ? newBalance : (isFullyPaid && job.customerId ? ((await tx.customer.findUnique({ where: { id: job.customerId }, select: { isMember: true, creditBalance: true } }))?.isMember ? ((await tx.customer.findUnique({ where: { id: job.customerId }, select: { creditBalance: true } }))?.creditBalance ?? 0) : null) : job.walletBalanceAfter),
          shopPaidAt: isFullyPaid ? (job.shopPaidAt || resolveBeamSettlementDate(new Date(), isBeamPaymentChannel(data.channel) ? data.channel : finalChannel).effectiveDate) : job.shopPaidAt,
          paymentChannel: finalChannel,

          billImageUrl: updatedBillImageUrl,
          adminNotesJson: updatedAdminNotesJson,
        }
      });

      // ActivityLog
      await tx.activityLog.create({
        data: {
          entityId: data.jobId,
          entityType: "job",
          action: "RECORD_PAYMENT",
          details: JSON.stringify({
            paymentEntry,
            newTotalPaid,
            remaining: Math.max(0, totalAmount - newTotalPaid),
            isFullyPaid,
          }),
          userId: data.actorId || null,
          userName: data.actorName || null,
        }
      });

      return {
        success: true,
        updatedJob,
        paymentEntry,
        newBalance,
      };
    }, { maxWait: 15000, timeout: 30000 }));

    // Evaluate promotion coupon issuance when job payment completes and marks shop paid
    let couponsIssued: any[] = [];
    if (result.success && result.updatedJob && result.updatedJob.isShopPaid) {
      try {
        const promoRes = await evaluateAndIssuePromotionCouponsAction({
          jobId: result.updatedJob.id,
          customerId: result.updatedJob.customerId ?? undefined,
          actor: { id: data.actorId, name: data.actorName },
        });
        if (promoRes.success && promoRes.couponsIssued) {
          couponsIssued = promoRes.couponsIssued;
        }
      } catch (e) {
        console.warn("[recordJobPaymentAction] Promo evaluation failed:", e);
      }
    }

    if (result.newBalance !== undefined && result.updatedJob?.customerId) {
      primeCustomerCache({
        id: result.updatedJob.customerId,
        creditBalance: result.newBalance,
        updatedAt: new Date(),
      });
    }
    if (result.updatedJob) {
      await publishOrderEvent({
        type: 'job.updated',
        job: result.updatedJob,
        action: 'record_payment',
        changedFields: ['isPaid', 'isShopPaid', 'paymentChannel', 'adminNotesJson'],
        actorId: data.actorId,
        actorName: data.actorName,
      });
    }

    return {
      ...result,
      couponsIssued,
    };
  } catch (err: any) {
    console.error("[recordJobPaymentAction] Error:", err);
    return {
      success: false,
      error: err?.message || "Failed to record payment",
    };
  }
}

export async function voidJobPaymentAction(data: {
  jobId: string;
  paymentId: string;
  reason: string;
  actorId?: string;
  actorName?: string;
  actorRole?: string;
}): Promise<{
  success: boolean;
  error?: string;
  updatedJob?: any;
  refundedAmount?: number;
  newBalance?: number;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    data.actorId = authUser.id;
    data.actorName = authUser.name || authUser.email;
    data.actorRole = authUser.role;
    const voidRes = await withJobUpdateLock(data.jobId, async () => prisma.$transaction(async (tx) => {
      await lockJobRowForUpdate(tx, data.jobId);
      const job = await tx.job.findUnique({ where: { id: data.jobId } });
      if (!job) throw new Error("Job not found");
      if (!canUserAccessJob(authUser, job)) throw new Error("403 Forbidden: Cross-branch access denied");

      if (!data.reason || !data.reason.trim()) {
        throw new Error("กรุณาระบุเหตุผลในการยกเลิกรายการชำระเงิน");
      }

      const role = (authUser.role || "").toLowerCase();
      const hasFullAccess = role === "admin" || role === "superadmin" || role === "accounting" || authUser.permissions.includes("accounting");

      // Parse existing payments
      let existingNotes: any = {};
      let existingPayments: any[] = [];
      if (job.adminNotesJson) {
        try {
          const parsed = JSON.parse(job.adminNotesJson);
          existingNotes = parsed || {};
          existingPayments = Array.isArray(parsed.payments) ? parsed.payments : [];
        } catch {}
      }

      const targetPaymentIndex = existingPayments.findIndex((p: any) => p.id === data.paymentId);
      if (targetPaymentIndex === -1) {
        throw new Error("ไม่พบรายการชำระเงินที่ต้องการยกเลิก");
      }

      const targetPayment = existingPayments[targetPaymentIndex];
      const targetAmount = Number(targetPayment.amount) || 0;
      const targetMethod = (targetPayment.method || "").toLowerCase();
      const targetChannel = targetPayment.channel || targetMethod;

      // CSO time limit check: only today or yesterday
      if (!hasFullAccess) {
        const payDate = targetPayment.timestamp ? new Date(targetPayment.timestamp) : null;
        if (!isPaidTodayOrYesterday(payDate)) {
          throw new Error("CSO สามารถยกเลิกรายการชำระเงินได้เฉพาะรายการของวันนี้และเมื่อวานเท่านั้น");
        }
      }

      let refundedAmount = 0;
      let newBalance: number | undefined = undefined;

      // 1. If method was credit (Member Wallet), refund back to wallet and notify Accounts (PENDING)
      const isTargetMemberWallet = !String(targetChannel || "").toLowerCase().includes("hq") && (targetMethod === "credit" || String(targetChannel || "").toLowerCase().includes("wallet") || String(targetChannel || "").toLowerCase().includes("member"));
      const preCheckVoidCust = job.customerId ? await tx.customer.findUnique({ where: { id: job.customerId }, select: { id: true, isMember: true } }) : null;
      if (isTargetMemberWallet && job.customerId && preCheckVoidCust?.isMember) {
        await lockCustomerRowForWallet(tx, job.customerId);
        const customer = await tx.customer.findUnique({ where: { id: job.customerId } });
        if (customer) {
          const balBefore = customer.creditBalance || 0;
          const balAfter = Math.round((balBefore + targetAmount) * 100) / 100;

          await tx.customer.update({
            where: { id: job.customerId },
            data: { creditBalance: balAfter },
          });

          await tx.walletTransaction.create({
            data: {
              customerId: job.customerId,
              customerName: customer.name,
              type: "REFUND",
              amount: targetAmount,
              direction: "CREDIT",
              balanceBefore: balBefore,
              balanceAfter: balAfter,
              reason: `🔓 ยกเลิกการชำระเงิน (Void Payment): ${data.reason.trim()}`,
              referenceId: job.id,
              referenceType: "job",
              paymentChannel: targetChannel || "Deduct Member",
              branchId: job.branchId || null,
              createdById: data.actorId || null,
              createdByName: data.actorName || "CSO",
              approvalStatus: "PENDING",
            }
          });

          refundedAmount = targetAmount;
          newBalance = balAfter;
        }
      } else if (targetAmount > 0) {
        const customer = job.customerId
          ? await tx.customer.findUnique({ where: { id: job.customerId } })
          : null;
        const custBal = customer?.creditBalance || 0;
        await tx.walletTransaction.create({
          data: {
            customerId: job.customerId || "walk-in",
            customerName: customer?.name || job.customerName || "Customer",
            type: "UNLOCK_PAID",
            amount: targetAmount,
            direction: "NEUTRAL",
            balanceBefore: custBal,
            balanceAfter: custBal,
            reason: `🔓 ยกเลิกการชำระเงิน (${targetChannel || targetMethod}): ${data.reason.trim()}`,
            referenceId: job.id,
            referenceType: "job",
            paymentChannel: targetChannel || targetMethod,
            branchId: job.branchId || null,
            createdById: data.actorId || null,
            createdByName: data.actorName || "CSO",
            approvalStatus: "PENDING",
          }
        });
      }

      // 2. If open shift, adjust shift sales by method
      const effectiveShiftId = targetPayment.shiftId || job.shiftId;
      if (effectiveShiftId) {
        const shift = await tx.cashierShift.findUnique({ where: { id: effectiveShiftId } });
        if (shift && shift.status === "open") {
          const chLower = String(targetChannel || "").toLowerCase();
          if (targetMethod === "cash" || chLower.includes("cash") || chLower.includes("cod")) {
            await tx.cashierShift.update({
              where: { id: effectiveShiftId },
              data: {
                cashSales: Math.max(0, (shift.cashSales || 0) - targetAmount),
                expectedCash: Math.max(0, (shift.expectedCash || 0) - targetAmount),
              }
            });
          } else if (targetMethod === "transfer" || chLower.includes("transfer") || chLower.includes("promptpay") || chLower.includes("qr")) {
            await tx.cashierShift.update({
              where: { id: effectiveShiftId },
              data: {
                transferSales: Math.max(0, (shift.transferSales || 0) - targetAmount),
              }
            });
          } else if (targetMethod === "card" || chLower.includes("card")) {
            await tx.cashierShift.update({
              where: { id: effectiveShiftId },
              data: {
                cardSales: Math.max(0, (shift.cardSales || 0) - targetAmount),
              }
            });
          } else if (targetMethod === "credit" || chLower.includes("wallet") || chLower.includes("member")) {
            await tx.cashierShift.update({
              where: { id: effectiveShiftId },
              data: {
                creditSales: Math.max(0, (shift.creditSales || 0) - targetAmount),
              }
            });
          }
        }
      }

      // 3. Remove payment from array
      const updatedPayments = existingPayments.filter((_: any, idx: number) => idx !== targetPaymentIndex);
      const newTotalPaid = updatedPayments.reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
      const totalAmount = Number(job.totalAmount) || 0;
      const isStillFullyPaid = (totalAmount > 0 && newTotalPaid >= totalAmount - 0.01);

      // Recompute channel
      const distinctChannels = Array.from(new Set(updatedPayments.map(p => p.channel).filter(Boolean)));
      let finalChannel: string | null = null;
      if (distinctChannels.length === 1) {
        finalChannel = distinctChannels[0];
      } else if (distinctChannels.length > 1) {
        finalChannel = "Split Payment";
      }

      // Append log
      const existingLogs = Array.isArray(existingNotes.notes) ? existingNotes.notes : [];
      const voidLog = {
        id: crypto.randomUUID(),
        text: `❌ VOID PAYMENT: ฿${targetAmount.toLocaleString()} (${targetChannel}) — Reason: ${data.reason.trim()}${refundedAmount > 0 ? ` | คืนเข้า Wallet: ฿${refundedAmount.toLocaleString()}` : ""}`,
        timestamp: new Date().toISOString(),
        userId: data.actorId || "system",
        userName: data.actorName || "Staff",
      };

      const updatedAdminNotesJson = JSON.stringify({
        ...existingNotes,
        payments: updatedPayments,
        notes: [...existingLogs, voidLog],
      });

      // Invalidate stale receipt images so auto-receipt-worker removes or captures a fresh receipt
      let updatedBillImageUrl = job.billImageUrl;
      if (job.billImageUrl) {
        try {
          const parsedBills = JSON.parse(job.billImageUrl);
          const billsArr: string[] = Array.isArray(parsedBills) ? parsedBills : [parsedBills];
          const filteredBills = billsArr.filter(
            (url) => typeof url === "string" && !url.includes(`receipt-${job.id}`) && !url.includes("/receipt-")
          );
          updatedBillImageUrl = filteredBills.length > 0 ? JSON.stringify(filteredBills) : null;
        } catch {}
      }

      const updatedJob = await tx.job.update({
        where: { id: data.jobId },
        data: {
          isPaid: isStillFullyPaid,
          isShopPaid: isStillFullyPaid,
          csoPaidAt: isStillFullyPaid ? job.csoPaidAt : null,
          walletBalanceAfter: newBalance !== undefined ? newBalance : (isStillFullyPaid ? job.walletBalanceAfter : null),
          shopPaidAt: isStillFullyPaid ? job.shopPaidAt : null,
          paymentChannel: finalChannel,

          billImageUrl: updatedBillImageUrl,
          adminNotesJson: updatedAdminNotesJson,
        }
      });

      // ActivityLog
      await tx.activityLog.create({
        data: {
          entityId: data.jobId,
          entityType: "job",
          action: "VOID_PAYMENT",
          details: JSON.stringify({
            voidedPayment: targetPayment,
            reason: data.reason.trim(),
            refundedAmount,
            newTotalPaid,
          }),
          userId: data.actorId || null,
          userName: data.actorName || null,
        }
      });

      return {
        success: true,
        updatedJob,
        refundedAmount,
        newBalance,
      };
    }));

    if (voidRes.newBalance !== undefined && voidRes.updatedJob?.customerId) {
      primeCustomerCache({
        id: voidRes.updatedJob.customerId,
        creditBalance: voidRes.newBalance,
        updatedAt: new Date(),
      });
    }
    if (voidRes.updatedJob) {
      await publishOrderEvent({
        type: 'job.updated',
        job: voidRes.updatedJob,
        action: 'void_payment',
        changedFields: ['isPaid', 'isShopPaid', 'paymentChannel', 'adminNotesJson'],
        actorId: data.actorId,
        actorName: data.actorName,
      });
    }
    return voidRes;
  } catch (err: any) {
    console.error("[voidJobPaymentAction] Error:", err);
    return {
      success: false,
      error: err?.message || "Failed to void payment",
    };
  }
}

// ==========================================
// CUSTOMER COUPONS ACTIONS
// ==========================================

export async function createCustomerCouponAction(data: {
  customerId: string;
  code: string;
  name: string;
  description?: string;
  discountType: 'FIXED' | 'PERCENTAGE' | 'FREE_DELIVERY' | 'CASH_VOUCHER';
  discountValue: number;
  minOrderAmount?: number | null;
  maxDiscount?: number | null;
  expiryDate?: Date | string | null;
  issuedReason?: string;
  issuedById?: string;
  issuedByName?: string;
  brand?: string;
  applicableCategory?: string | null;
  campaignId?: string | null;
  discountAmountUsed?: number | null;
  sourceJobId?: string | null;
}) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    data.issuedById = authUser.id;
    data.issuedByName = authUser.name || authUser.email;
    const customer = await prisma.customer.findUnique({
      where: { id: data.customerId },
      select: { id: true, name: true, phone: true, brand: true, branchId: true },
    });
    if (!customer) throw new Error("ไม่พบข้อมูลลูกค้า");
    if (!(await canAccessCustomerOrLinkedJob(authUser, customer.id, customer.branchId))) {
      throw new Error("Forbidden: Customer branch restriction");
    }

    const cleanCode = (data.code || "").trim().toUpperCase();
    if (!cleanCode) throw new Error("กรุณาระบุรหัสวอยเชอร์ (Voucher Code)");

    const coupon = await prisma.customerVoucher.create({
      data: {
        customerId: customer.id,
        customerName: customer.name,
        customerPhone: customer.phone,
        code: cleanCode,
        name: data.name.trim(),
        description: data.description?.trim() || null,
        discountType: data.discountType || "FIXED",
        discountValue: Number(data.discountValue) || 0,
        minOrderAmount: data.minOrderAmount != null ? Number(data.minOrderAmount) : null,
        maxDiscount: data.maxDiscount != null ? Number(data.maxDiscount) : null,
        status: "ACTIVE",
        issuedAt: new Date(),
        expiryDate: data.expiryDate ? new Date(data.expiryDate) : null,
        issuedById: data.issuedById || null,
        issuedByName: data.issuedByName || null,
        issuedReason: data.issuedReason?.trim() || null,
        brand: data.brand || customer.brand || "that_laundry_shop",
        applicableCategory: data.applicableCategory || null,
        campaignId: data.campaignId || null,
        discountAmountUsed: data.discountAmountUsed != null ? Number(data.discountAmountUsed) : null,
        sourceJobId: data.sourceJobId || null,
      },
    });

    await prisma.activityLog.create({
      data: {
        entityId: customer.id,
        entityType: "customer",
        action: "ISSUE_COUPON",
        details: JSON.stringify({
          couponId: coupon.id,
          code: coupon.code,
          name: coupon.name,
          discountType: coupon.discountType,
          discountValue: coupon.discountValue,
          expiryDate: coupon.expiryDate,
          reason: coupon.issuedReason,
        }),
        userId: data.issuedById || null,
        userName: data.issuedByName || null,
      },
    });

    return { success: true, coupon };
  } catch (err: any) {
    console.error("[createCustomerCouponAction] Error:", err);
    return { success: false, error: err?.message || "Failed to issue coupon" };
  }
}

export async function getCustomerCouponsAction(filters?: {
  customerId?: string;
  status?: string;
  brand?: string;
  search?: string;
}) {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    if (filters?.customerId) {
      const targetCustomer = await prisma.customer.findUnique({
        where: { id: filters.customerId },
        select: { id: true, branchId: true },
      });
      if (!targetCustomer) return { success: true, coupons: [] };
      if (!(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
        throw new Error("Forbidden: Customer branch restriction");
      }
    }
    const where: any = {};
    if (filters?.customerId) {
      where.customerId = filters.customerId;
    }
    if (filters?.status && filters.status !== "all") {
      where.status = filters.status;
    }
    if (filters?.brand && filters.brand !== "all") {
      where.brand = filters.brand;
    }
    if (filters?.search && filters.search.trim()) {
      const q = filters.search.trim();
      where.OR = [
        { code: { contains: q, mode: "insensitive" } },
        { name: { contains: q, mode: "insensitive" } },
        { customerName: { contains: q, mode: "insensitive" } },
        { customerPhone: { contains: q, mode: "insensitive" } },
        { issuedReason: { contains: q, mode: "insensitive" } },
      ];
    }

    const couponsRaw = await prisma.customerVoucher.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });

    let coupons = couponsRaw;
    if (!isAdminOrSuperadmin(authUser) && authUser.branchId && authUser.branchId !== 'all') {
      const custIds = Array.from(new Set(couponsRaw.map(c => c.customerId).filter(Boolean)));
      const custs = custIds.length > 0 ? await prisma.customer.findMany({
        where: { id: { in: custIds } },
        select: { id: true, branchId: true },
      }) : [];
      const custBranchMap = new Map(custs.map(c => [c.id, c.branchId]));
      coupons = couponsRaw.filter(c => canAccessCustomerRecords(authUser, custBranchMap.get(c.customerId)));
    }

    // Lazy auto-expire check
    const now = new Date();
    const updatedCoupons = await Promise.all(
      coupons.map(async (c) => {
        if (c.status === "ACTIVE" && c.expiryDate) {
          const expDate = new Date(c.expiryDate);
          if (expDate.getHours() === 0 && expDate.getMinutes() === 0) {
            expDate.setHours(23, 59, 59, 999);
          }
          if (expDate < now) {
            try {
              return await prisma.customerVoucher.update({
                where: { id: c.id },
                data: { status: "EXPIRED" },
              });
            } catch {
              return { ...c, status: "EXPIRED" };
            }
          }
        }
        return c;
      })
    );

    return { success: true, coupons: updatedCoupons };
  } catch (err: any) {
    console.error("[getCustomerCouponsAction] Error:", err);
    return { success: false, coupons: [], error: err?.message || "Failed to load coupons" };
  }
}

export async function updateCustomerCouponStatusAction(
  id: string,
  status: "ACTIVE" | "USED" | "EXPIRED" | "VOID",
  details?: { usedJobId?: string; actorId?: string; actorName?: string; reason?: string }
) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const existingCoupon = await prisma.customerVoucher.findUnique({ where: { id } });
    if (!existingCoupon) throw new Error("ไม่พบวอยเชอร์");
    const targetCustomer = await prisma.customer.findUnique({
      where: { id: existingCoupon.customerId },
      select: { id: true, branchId: true },
    });
    if (targetCustomer && !(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
      throw new Error("Forbidden: Customer branch restriction");
    }
    details = { ...(details || {}), actorId: authUser.id, actorName: authUser.name || authUser.email };
    const data: any = { status };
    if (status === "USED") {
      data.usedAt = new Date();
      if (details?.usedJobId) data.usedJobId = details.usedJobId;
    } else if (status === "ACTIVE") {
      data.usedAt = null;
      data.usedJobId = null;
    }

    const updated = await prisma.customerVoucher.update({
      where: { id },
      data,
    });

    await prisma.activityLog.create({
      data: {
        entityId: updated.customerId,
        entityType: "customer",
        action: `COUPON_${status}`,
        details: JSON.stringify({
          couponId: updated.id,
          code: updated.code,
          status,
          usedJobId: details?.usedJobId,
          reason: details?.reason,
        }),
        userId: details?.actorId || null,
        userName: details?.actorName || null,
      },
    });

    return { success: true, coupon: updated };
  } catch (err: any) {
    console.error("[updateCustomerCouponStatusAction] Error:", err);
    return { success: false, error: err?.message || "Failed to update coupon status" };
  }
}

export async function deleteCustomerCouponAction(id: string, actor?: { id?: string; name?: string }) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    actor = { id: authUser.id, name: authUser.name || authUser.email };
    const coupon = await prisma.customerVoucher.findUnique({ where: { id } });
    if (!coupon) throw new Error("ไม่พบวอยเชอร์");
    const targetCustomer = await prisma.customer.findUnique({
      where: { id: coupon.customerId },
      select: { id: true, branchId: true },
    });
    if (targetCustomer && !(await canAccessCustomerOrLinkedJob(authUser, targetCustomer.id, targetCustomer.branchId))) {
      throw new Error("Forbidden: Customer branch restriction");
    }

    await prisma.customerVoucher.delete({ where: { id } });

    await prisma.activityLog.create({
      data: {
        entityId: coupon.customerId,
        entityType: "customer",
        action: "DELETE_COUPON",
        details: JSON.stringify({
          couponId: coupon.id,
          code: coupon.code,
          name: coupon.name,
        }),
        userId: actor?.id || null,
        userName: actor?.name || null,
      },
    });

    return { success: true };
  } catch (err: any) {
    console.error("[deleteCustomerCouponAction] Error:", err);
    return { success: false, error: err?.message || "Failed to delete coupon" };
  }
}

// ---------------------------------------------------------------------------
// COUPON TEMPLATES (SETTING KEY: "coupon_templates")
// ---------------------------------------------------------------------------
const DEFAULT_COUPON_TEMPLATES: CouponTemplate[] = [
  {
    id: "tpl-welcome-100",
    label: "🎁 Welcome Member (ลด ฿100)",
    codePrefix: "WELCOME100",
    name: "วอยเชอร์ต้อนรับสมาชิกใหม่ ลด ฿100",
    description: "ต้อนรับสมาชิกใหม่ ลด ฿100 เมื่อสั่งซื้อขั้นต่ำ ฿300",
    discountType: "FIXED",
    discountValue: 100,
    minOrderAmount: 300,
    maxDiscount: null,
    days: 30,
    reason: "ต้อนรับสมาชิกใหม่ (Welcome Member)",
    brand: "all",
  },
  {
    id: "tpl-bday-20",
    label: "🎂 Birthday Perk (ลด 20%)",
    codePrefix: "BDAY20",
    name: "วอยเชอร์วันเกิดพิเศษ ลด 20%",
    description: "สิทธิพิเศษวันเกิด ลด 20% สูงสุด ฿200",
    discountType: "PERCENTAGE",
    discountValue: 20,
    minOrderAmount: 200,
    maxDiscount: 200,
    days: 30,
    reason: "สิทธิพิเศษเดือนเกิดลูกค้า (Birthday Perk)",
    brand: "all",
  },
  {
    id: "tpl-free-delivery",
    label: "🚚 Free Delivery (ฟรีค่าส่ง)",
    codePrefix: "FREEDELIVERY",
    name: "วอยเชอร์ฟรีค่าจัดส่ง Delivery",
    description: "ฟรีค่าจัดส่ง Delivery เมื่อสั่งซื้อขั้นต่ำ ฿150",
    discountType: "FREE_DELIVERY",
    discountValue: 0,
    minOrderAmount: 150,
    maxDiscount: null,
    days: 14,
    reason: "โปรโมชั่นฟรีค่าจัดส่ง Delivery",
    brand: "all",
  },
  {
    id: "tpl-service-recovery",
    label: "🛠️ Service Recovery (ลด ฿200)",
    codePrefix: "SRV200",
    name: "วอยเชอร์ชดเชยบริการ Service Recovery ฿200",
    description: "ชดเชยกรณีบริการล่าช้า หรือเกิดปัญหาการจัดส่ง",
    discountType: "FIXED",
    discountValue: 200,
    minOrderAmount: 0,
    maxDiscount: null,
    days: 60,
    reason: "ชดเชยบริการล่าช้า / ปัญหาการจัดส่ง",
    brand: "all",
  },
  {
    id: "tpl-loyalty-50",
    label: "💖 Special Loyalty (ลด ฿50)",
    codePrefix: "TLS50",
    name: "วอยเชอร์ส่วนลดพิเศษ ฿50",
    description: "สมนาคุณลูกค้าประจำ ลดทันที ฿50",
    discountType: "FIXED",
    discountValue: 50,
    minOrderAmount: 200,
    maxDiscount: null,
    days: 30,
    reason: "สมนาคุณลูกค้าประจำ",
    brand: "all",
  },
];

export async function getCouponTemplatesAction(): Promise<{ success: boolean; templates: CouponTemplate[]; error?: string }> {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const setting = await prisma.setting.findUnique({ where: { key: "coupon_templates" } });
    if (!setting || !setting.value) {
      // Lazy initialize with defaults
      await prisma.setting.upsert({
        where: { key: "coupon_templates" },
        update: { value: JSON.stringify(DEFAULT_COUPON_TEMPLATES) },
        create: { key: "coupon_templates", value: JSON.stringify(DEFAULT_COUPON_TEMPLATES) },
      });
      return { success: true, templates: DEFAULT_COUPON_TEMPLATES };
    }
    const templates: CouponTemplate[] = JSON.parse(setting.value);
    return { success: true, templates: Array.isArray(templates) ? templates : DEFAULT_COUPON_TEMPLATES };
  } catch (err: any) {
    console.error("[getCouponTemplatesAction] Error:", err);
    return { success: false, templates: DEFAULT_COUPON_TEMPLATES, error: err?.message };
  }
}

export async function saveCouponTemplateAction(
  template: Partial<CouponTemplate> & {
    label: string;
    name: string;
    discountType: CouponTemplate["discountType"];
    discountValue: number;
    expectedUpdatedAt?: string | Date;
  }
): Promise<{
  success: boolean;
  isConflict?: boolean;
  conflictFields?: string[];
  template?: CouponTemplate;
  templates?: CouponTemplate[];
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const txResult = await withSettingUpdateLock("coupon_templates", async () => {
      return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('setting:coupon_templates'))`;
        const setting = await tx.setting.findUnique({ where: { key: "coupon_templates" } });
        let currentTemplates: CouponTemplate[] = DEFAULT_COUPON_TEMPLATES.map((t) => ({ ...t }));
        if (setting?.value) {
          try {
            const parsed = JSON.parse(setting.value);
            if (Array.isArray(parsed)) currentTemplates = parsed;
          } catch {}
        }

        const now = new Date().toISOString();
        let savedTemplate!: CouponTemplate;

        const existingIdx = template.id ? currentTemplates.findIndex((t) => t.id === template.id) : -1;
        if (existingIdx >= 0) {
          const existingTpl = currentTemplates[existingIdx];

          // Item-level OCC check if expectedUpdatedAt is supplied
          if (template.expectedUpdatedAt && existingTpl.updatedAt) {
            const expectedMs = new Date(template.expectedUpdatedAt).getTime();
            const actualMs = new Date(existingTpl.updatedAt).getTime();
            if (Number.isFinite(expectedMs) && Number.isFinite(actualMs) && actualMs > expectedMs) {
              const conflictFields: string[] = [];
              if (template.label !== undefined && template.label.trim() !== existingTpl.label) conflictFields.push("label");
              if (template.name !== undefined && template.name.trim() !== existingTpl.name) conflictFields.push("name");
              if (template.discountType !== undefined && template.discountType !== existingTpl.discountType) conflictFields.push("discountType");
              if (template.discountValue !== undefined && Number(template.discountValue) !== Number(existingTpl.discountValue)) conflictFields.push("discountValue");
              if (conflictFields.length > 0) {
                return {
                  success: false as const,
                  isConflict: true as const,
                  conflictFields,
                  template: existingTpl,
                  templates: currentTemplates,
                  error: "แม่แบบคูปองนี้ถูกแก้ไขโดยผู้ใช้อื่นเมื่อสักครู่ ระบบโหลดข้อมูลล่าสุดให้แล้ว",
                };
              }
            }
          }

          savedTemplate = {
            ...existingTpl,
            ...template,
            label: template.label.trim(),
            name: template.name.trim(),
            codePrefix: (template.codePrefix || existingTpl.codePrefix || "COUPON").trim().toUpperCase(),
            description: template.description !== undefined ? (template.description?.trim() || null) : existingTpl.description,
            discountType: template.discountType,
            discountValue: Number(template.discountValue) || 0,
            minOrderAmount: template.minOrderAmount != null ? Number(template.minOrderAmount) : null,
            maxDiscount: template.maxDiscount != null ? Number(template.maxDiscount) : null,
            days: template.days != null ? Number(template.days) : (existingTpl.days || 30),
            reason: template.reason !== undefined ? (template.reason?.trim() || null) : existingTpl.reason,
            brand: template.brand || existingTpl.brand || "all",
            updatedAt: now,
          };
          delete (savedTemplate as any).expectedUpdatedAt;
          currentTemplates[existingIdx] = savedTemplate;
        } else {
          savedTemplate = {
            id: template.id || `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            label: template.label.trim(),
            codePrefix: (template.codePrefix || "COUPON").trim().toUpperCase(),
            name: template.name.trim(),
            description: template.description?.trim() || null,
            discountType: template.discountType,
            discountValue: Number(template.discountValue) || 0,
            minOrderAmount: template.minOrderAmount != null ? Number(template.minOrderAmount) : null,
            maxDiscount: template.maxDiscount != null ? Number(template.maxDiscount) : null,
            days: template.days != null ? Number(template.days) : 30,
            reason: template.reason?.trim() || null,
            brand: template.brand || "all",
            createdAt: now,
            updatedAt: now,
          };
          currentTemplates.push(savedTemplate);
        }

        await tx.setting.upsert({
          where: { key: "coupon_templates" },
          update: { value: JSON.stringify(currentTemplates) },
          create: { key: "coupon_templates", value: JSON.stringify(currentTemplates) },
        });

        try {
          await tx.activityLog.create({
            data: {
              entityId: savedTemplate.id,
              entityType: "coupon_template",
              action: existingIdx >= 0 ? "update" : "create",
              details: JSON.stringify({ id: savedTemplate.id, name: savedTemplate.name, discountValue: savedTemplate.discountValue }),
              userId: authUser.id,
              userName: authUser.name || authUser.email,
            },
          });
        } catch {}

        return { success: true as const, template: savedTemplate, templates: currentTemplates };
      });
    });

    invalidateDbCache('master');
    return txResult;
  } catch (err: any) {
    console.error("[saveCouponTemplateAction] Error:", err);
    return { success: false, error: err?.message || "Failed to save template" };
  }
}

export async function deleteCouponTemplateAction(
  id: string
): Promise<{ success: boolean; templates?: CouponTemplate[]; error?: string }> {
  try {
    await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const currentTemplates = await withSettingUpdateLock("coupon_templates", async () => {
      return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('setting:coupon_templates'))`;
        const setting = await tx.setting.findUnique({ where: { key: "coupon_templates" } });
        let templates: CouponTemplate[] = DEFAULT_COUPON_TEMPLATES.map((t) => ({ ...t }));
        if (setting?.value) {
          try {
            const parsed = JSON.parse(setting.value);
            if (Array.isArray(parsed)) templates = parsed;
          } catch {}
        }
        const nextTemplates = templates.filter((t) => t.id !== id);
        await tx.setting.upsert({
          where: { key: "coupon_templates" },
          update: { value: JSON.stringify(nextTemplates) },
          create: { key: "coupon_templates", value: JSON.stringify(nextTemplates) },
        });
        return nextTemplates;
      });
    });

    invalidateDbCache('master');
    return { success: true, templates: currentTemplates };
  } catch (err: any) {
    console.error("[deleteCouponTemplateAction] Error:", err);
    return { success: false, error: err?.message || "Failed to delete template" };
  }
}

export async function resetCouponTemplatesAction(): Promise<{ success: boolean; templates: CouponTemplate[]; error?: string }> {
  try {
    await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    await withSettingUpdateLock("coupon_templates", async () => {
      return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('setting:coupon_templates'))`;
        await tx.setting.upsert({
          where: { key: "coupon_templates" },
          update: { value: JSON.stringify(DEFAULT_COUPON_TEMPLATES) },
          create: { key: "coupon_templates", value: JSON.stringify(DEFAULT_COUPON_TEMPLATES) },
        });
      });
    });
    invalidateDbCache('master');
    return { success: true, templates: DEFAULT_COUPON_TEMPLATES };
  } catch (err: any) {
    console.error("[resetCouponTemplatesAction] Error:", err);
    return { success: false, templates: DEFAULT_COUPON_TEMPLATES, error: err?.message };
  }
}

// ==========================================
// PROMOTION CAMPAIGNS & EVALUATION ACTIONS
// ==========================================

export async function getPromotionCampaignsAction(): Promise<{ success: boolean; campaigns: PromotionCampaign[]; error?: string }> {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const setting = await prisma.setting.findUnique({ where: { key: "promotion_campaigns" } });
    if (!setting || !setting.value) {
      await prisma.setting.upsert({
        where: { key: "promotion_campaigns" },
        update: { value: JSON.stringify(DEFAULT_PROMOTION_CAMPAIGNS) },
        create: { key: "promotion_campaigns", value: JSON.stringify(DEFAULT_PROMOTION_CAMPAIGNS) },
      });
      return { success: true, campaigns: DEFAULT_PROMOTION_CAMPAIGNS };
    }
    let campaigns: PromotionCampaign[] = JSON.parse(setting.value);
    if (!Array.isArray(campaigns)) {
      campaigns = DEFAULT_PROMOTION_CAMPAIGNS;
    } else {
      // Ensure any new default campaigns (e.g. 11.11 Wash Iron Fold 120฿/Kg) are seeded if not present yet
      let didAddDefault = false;
      for (const defCamp of DEFAULT_PROMOTION_CAMPAIGNS) {
        if (!campaigns.some((c) => c.id === defCamp.id)) {
          campaigns.unshift(defCamp);
          didAddDefault = true;
        }
      }
      if (didAddDefault) {
        await prisma.setting.upsert({
          where: { key: "promotion_campaigns" },
          update: { value: JSON.stringify(campaigns) },
          create: { key: "promotion_campaigns", value: JSON.stringify(campaigns) },
        }).catch(() => {});
      }
    }
    return { success: true, campaigns };
  } catch (err: any) {
    console.error("[getPromotionCampaignsAction] Error:", err);
    return { success: false, campaigns: DEFAULT_PROMOTION_CAMPAIGNS, error: err?.message };
  }
}

export async function savePromotionCampaignAction(
  campaign: PromotionCampaign & { expectedUpdatedAt?: string | Date }
): Promise<{
  success: boolean;
  isConflict?: boolean;
  conflictFields?: string[];
  campaign?: PromotionCampaign;
  campaigns?: PromotionCampaign[];
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const txResult = await withSettingUpdateLock("promotion_campaigns", async () => {
      return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('setting:promotion_campaigns'))`;
        const setting = await tx.setting.findUnique({ where: { key: "promotion_campaigns" } });
        let campaigns: PromotionCampaign[] = DEFAULT_PROMOTION_CAMPAIGNS.map((c) => ({ ...c }));
        if (setting?.value) {
          try {
            const parsed = JSON.parse(setting.value);
            if (Array.isArray(parsed)) campaigns = parsed;
          } catch {}
        }

        const incomingCampaign: any = { ...campaign };
        const expectedUpdatedAt = incomingCampaign.expectedUpdatedAt;
        delete incomingCampaign.expectedUpdatedAt;

        if (!incomingCampaign.id) {
          incomingCampaign.id = `promo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        }

        const existingIdx = campaigns.findIndex((c) => c.id === incomingCampaign.id);
        if (existingIdx >= 0) {
          const existingCamp: any = campaigns[existingIdx];
          if (expectedUpdatedAt && existingCamp.updatedAt) {
            const expectedMs = new Date(expectedUpdatedAt).getTime();
            const actualMs = new Date(existingCamp.updatedAt).getTime();
            if (Number.isFinite(expectedMs) && Number.isFinite(actualMs) && actualMs > expectedMs) {
              const conflictFields: string[] = [];
              if (incomingCampaign.name !== undefined && incomingCampaign.name !== existingCamp.name) conflictFields.push("name");
              if (incomingCampaign.enabled !== undefined && incomingCampaign.enabled !== existingCamp.enabled) conflictFields.push("enabled");
              if (JSON.stringify(incomingCampaign.condition) !== JSON.stringify(existingCamp.condition)) conflictFields.push("condition");
              if (JSON.stringify(incomingCampaign.reward) !== JSON.stringify(existingCamp.reward)) conflictFields.push("reward");
              if (conflictFields.length > 0) {
                return {
                  success: false as const,
                  isConflict: true as const,
                  conflictFields,
                  campaign: existingCamp as PromotionCampaign,
                  campaigns,
                  error: "แคมเปญนี้ถูกแก้ไขโดยผู้ใช้อื่นเมื่อสักครู่ ระบบโหลดข้อมูลล่าสุดให้แล้ว",
                };
              }
            }
          }

          campaigns[existingIdx] = {
            ...existingCamp,
            ...incomingCampaign,
            updatedAt: new Date().toISOString(),
          };
        } else {
          campaigns.push({
            ...incomingCampaign,
            updatedAt: new Date().toISOString(),
          });
        }

        await tx.setting.upsert({
          where: { key: "promotion_campaigns" },
          update: { value: JSON.stringify(campaigns) },
          create: { key: "promotion_campaigns", value: JSON.stringify(campaigns) },
        });

        try {
          await tx.activityLog.create({
            data: {
              entityId: incomingCampaign.id,
              entityType: "promotion_campaign",
              action: existingIdx >= 0 ? "update" : "create",
              details: JSON.stringify({ id: incomingCampaign.id, name: incomingCampaign.name, enabled: incomingCampaign.enabled }),
              userId: authUser.id,
              userName: authUser.name || authUser.email,
            },
          });
        } catch {}

        return { success: true as const, campaign: campaigns[existingIdx >= 0 ? existingIdx : campaigns.length - 1], campaigns };
      });
    });

    invalidateDbCache('master');
    return txResult;
  } catch (err: any) {
    console.error("[savePromotionCampaignAction] Error:", err);
    return { success: false, error: err?.message };
  }
}

export async function deletePromotionCampaignAction(
  campaignId: string
): Promise<{ success: boolean; campaigns?: PromotionCampaign[]; error?: string }> {
  try {
    await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const txResult = await withSettingUpdateLock("promotion_campaigns", async () => {
      return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('setting:promotion_campaigns'))`;

        // Check if any coupons were issued under this campaignId
        const issuedCount = await tx.customerVoucher.count({
          where: { campaignId },
        });

        if (issuedCount > 0) {
          return {
            success: false as const,
            error: `ไม่สามารถลบแคมเปญนี้ได้ เนื่องจากมีการแจกวอยเชอร์ไปแล้ว (${issuedCount} ใบ) แนะนำให้กดปิดใช้งานแคมเปญแทนเพื่อรักษาประวัติรายงาน`,
          };
        }

        const setting = await tx.setting.findUnique({ where: { key: "promotion_campaigns" } });
        let campaigns: PromotionCampaign[] = DEFAULT_PROMOTION_CAMPAIGNS.map((c) => ({ ...c }));
        if (setting?.value) {
          try {
            const parsed = JSON.parse(setting.value);
            if (Array.isArray(parsed)) campaigns = parsed;
          } catch {}
        }

        campaigns = campaigns.filter((c) => c.id !== campaignId);

        await tx.setting.upsert({
          where: { key: "promotion_campaigns" },
          update: { value: JSON.stringify(campaigns) },
          create: { key: "promotion_campaigns", value: JSON.stringify(campaigns) },
        });

        return { success: true as const, campaigns };
      });
    });

    if (txResult.success) {
      invalidateDbCache('master');
    }
    return txResult;
  } catch (err: any) {
    console.error("[deletePromotionCampaignAction] Error:", err);
    return { success: false, error: err?.message };
  }
}

export async function evaluateAndIssuePromotionCouponsAction(data: {
  jobId: string;
  customerId?: string | null;
  actor?: { id?: string; name?: string };
}): Promise<{
  success: boolean;
  qualified: boolean;
  couponsIssued: any[];
  reasons?: string[];
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const job = await prisma.job.findUnique({
      where: { id: data.jobId },
      include: { customer: true },
    });
    if (!job) return { success: false, qualified: false, couponsIssued: [], error: "ไม่พบข้อมูลบิลงาน" };

    // STRICT GUARD 1: Job MUST be confirmed as SHOP PAID (isShopPaid === true)
    if (!job.isShopPaid) {
      return {
        success: true,
        qualified: false,
        couponsIssued: [],
        reasons: ["บิลนี้ยังไม่ได้ยืนยันการชำระเงินของร้าน (ยังไม่ได้กด SHOP PAID)"],
      };
    }

    // STRICT GUARD 2: Voided, cancelled, or refunded jobs never earn promotion vouchers
    if (job.status === "cancel" || job.refundId) {
      return {
        success: true,
        qualified: false,
        couponsIssued: [],
        reasons: ["บิลนี้ถูกยกเลิกหรือขอคืนเงินแล้ว"],
      };
    }

    const custId = data.customerId || job.customerId;
    if (!custId) {
      return { success: true, qualified: false, couponsIssued: [], reasons: ["ไม่มีข้อมูลลูกค้าผูกกับบิล"] };
    }

    const customer = job.customer || await prisma.customer.findUnique({ where: { id: custId } });
    if (!customer) {
      return { success: false, qualified: false, couponsIssued: [], error: "ไม่พบข้อมูลลูกค้า" };
    }

    const { campaigns } = await getPromotionCampaignsAction();
    const activeCampaigns = campaigns.filter(
      (c) => c.enabled && (!c.campaignMode || c.campaignMode === "ISSUE_COUPON")
    );
    if (activeCampaigns.length === 0) {
      return { success: true, qualified: false, couponsIssued: [], reasons: ["ไม่มีแคมเปญโปรโมชั่นที่เปิดใช้งาน"] };
    }

    const now = new Date();
    const couponsIssued: any[] = [];
    const reasons: string[] = [];

    if (job.status === "topup") {
      return { success: true, qualified: false, couponsIssued: [], reasons: ["รายการเติมเงินแพ็กเกจ (Top-up) ไม่นับรวมเป็นยอดซัก"] };
    }

    // Calculate subtotals (with and without delivery, excluding PACKAGE/Top-up items)
    let subtotalWithoutDelivery = 0;
    let subtotalWithDelivery = 0;
    let expressEligibleSubtotal = 0;
    let hasDeliveryItemInJson = false;
    if (job.itemsJson) {
      try {
        const items = JSON.parse(job.itemsJson);
        if (Array.isArray(items)) {
          items.forEach((it: any) => {
            const sid = (it.serviceId || it.id || "").toLowerCase();
            const cat = (it.category || "").toUpperCase();
            if (cat === "PACKAGE" || sid.includes("topup") || (it.name || "").toUpperCase() === "PACKAGE") {
              return;
            }
            const lineTotal = safeCeil((Number(it.price) || 0) * (Number(it.quantity) || 1));
            subtotalWithDelivery += lineTotal;
            if (sid.includes("delivery") || cat === "DELIVERY") {
              hasDeliveryItemInJson = true;
            } else {
              subtotalWithoutDelivery += lineTotal;
              if (!isExpressExcludedItem(it)) {
                expressEligibleSubtotal += lineTotal;
              }
            }
          });
        }
      } catch {}
    }

    // Include Express surcharge if applicable (skip when Express rate is already baked into NoName item prices,
    // and exclude Express-exempt add-ons such as HANGERS and LAUNDRY BAG)
    const expressMatch = job.remark?.match(/Express\s*(\d+)%/i);
    const expressPercent = expressMatch ? parseInt(expressMatch[1], 10) : 0;
    if (!isExpressIncludedInItemPrice(job) && expressPercent > 0 && expressEligibleSubtotal > 0) {
      const surcharge = safeCeil(expressEligibleSubtotal * (expressPercent / 100));
      subtotalWithoutDelivery += surcharge;
      subtotalWithDelivery += surcharge;
    }

    // If delivery fee is stored on job.fee and not already in itemsJson, add to subtotalWithDelivery
    const isFreeDelivery = /Free\s*Delivery/i.test(job.remark || "");
    const effectiveFee = isFreeDelivery ? 0 : (Number(job.fee) || 0);
    if (!hasDeliveryItemInJson && effectiveFee > 0) {
      subtotalWithDelivery += effectiveFee;
    }

    if (subtotalWithoutDelivery <= 0 && !job.itemsJson) {
      subtotalWithoutDelivery = Math.max(0, (Number(job.totalAmount) || 0) + (Number(job.discount) || 0) - effectiveFee);
    }
    if (subtotalWithDelivery <= 0 && !job.itemsJson) {
      subtotalWithDelivery = Math.max(0, (Number(job.totalAmount) || 0) + (Number(job.discount) || 0));
    }

    // Determine job order date in Thailand timezone (UTC+7)
    const jobCreatedAt = job.createdAt ? new Date(job.createdAt) : now;
    const jobOrderDateStr = new Date(jobCreatedAt.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const todayStr = new Date(now.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

    for (const campaign of activeCampaigns) {
      // Rule: Order must be opened/created from campaign start date to end date in Thai timezone (UTC+7)
      // (Payment can happen anytime after the order is opened)
      const startDayStr = (campaign.startDate || "").slice(0, 10);
      const endDayStr = (campaign.endDate || "").slice(0, 10);

      if (startDayStr && jobOrderDateStr < startDayStr) {
        reasons.push(`บิล #${job.billNo || job.id} เปิดรับผ้าวันที่ ${jobOrderDateStr} ก่อนเริ่มแคมเปญ "${campaign.name}" (เริ่ม ${startDayStr})`);
        continue;
      }
      if (endDayStr && jobOrderDateStr > endDayStr) {
        reasons.push(`บิล #${job.billNo || job.id} เปิดรับผ้าวันที่ ${jobOrderDateStr} หลังสิ้นสุดแคมเปญ "${campaign.name}" (สิ้นสุด ${endDayStr})`);
        continue;
      }

      // Check if fixed-date voucher has already expired in case payment happens after voucher expiry
      if (campaign.rewardCouponExpiryType === "FIXED_DATE" && campaign.rewardCouponExpiryDate) {
        const expDayStr = campaign.rewardCouponExpiryDate.slice(0, 10);
        if (expDayStr && todayStr > expDayStr) {
          reasons.push(`วอยเชอร์ของแคมเปญ "${campaign.name}" หมดอายุการใช้งานแล้ว (${expDayStr})`);
          continue;
        }
      }

      // Check Eligible Brands
      if (campaign.conditions.eligibleBrands && campaign.conditions.eligibleBrands.length > 0) {
        const custBrand = customer.brand || "that_laundry_shop";
        if (!campaign.conditions.eligibleBrands.includes(custBrand)) {
          reasons.push(`แบรนด์ ${custBrand} ไม่ร่วมรายการในแคมเปญ "${campaign.name}"`);
          continue;
        }
      }

      // Check Customer Type Eligibility
      const isCorp = Boolean(
        customer.isCorporate || 
        (customer as any).customerType === "corporate" || 
        (customer as any).priceType === "corporate" ||
        (customer as any).tier === "corporate"
      );
      const isVIP = Boolean(customer.isVIP || (customer as any).tier === "vip");
      const isMember = Boolean(customer.isMember || customer.memberId || (customer as any).tier === "member");
      const isGeneral = !isCorp && !isVIP && !isMember;

      // 1. Corporate
      const allowCorp = campaign.conditions.allowCorporate ?? !campaign.conditions.excludeCorporate;
      if (isCorp && !allowCorp) {
        reasons.push(`ลูกค้านิติบุคคล (Corporate) ไม่ร่วมโปรโมชั่น "${campaign.name}"`);
        continue;
      }

      // 2. VIP
      const allowVIP = campaign.conditions.allowVIP ?? !campaign.conditions.excludeVIP;
      if (isVIP && !allowVIP) {
        reasons.push(`ลูกค้า VIP ไม่ร่วมโปรโมชั่น "${campaign.name}"`);
        continue;
      }

      // 3. Member
      const allowMember = campaign.conditions.allowMember ?? !campaign.conditions.excludeMember;
      if (isMember && !isVIP && !allowMember) {
        reasons.push(`ลูกค้าสมาชิก (Member) ไม่ร่วมโปรโมชั่น "${campaign.name}"`);
        continue;
      }

      // 4. General
      const allowGeneral = campaign.conditions.allowGeneral ?? true;
      if (isGeneral && !allowGeneral) {
        reasons.push(`ลูกค้าทั่วไปไม่ร่วมโปรโมชั่น "${campaign.name}" (เฉพาะสมาชิก/VIP)`);
        continue;
      }

      // Check Min Subtotal
      const qualifyingSubtotal = campaign.conditions.excludeDeliveryFee !== false 
        ? subtotalWithoutDelivery 
        : subtotalWithDelivery;

      if (qualifyingSubtotal < campaign.conditions.minOrderSubtotal) {
        const feeNote = campaign.conditions.excludeDeliveryFee !== false ? " (ไม่รวมค่าส่ง)" : "";
        reasons.push(`ยอดซัก ฿${qualifyingSubtotal.toLocaleString()}${feeNote} ไม่ถึงเกณฑ์ขั้นต่ำ ฿${campaign.conditions.minOrderSubtotal.toLocaleString()}`);
        continue;
      }

      // Serialize check + creation per (campaign, customer) using PostgreSQL transaction advisory lock
      // to prevent concurrent requests (e.g. simultaneous Beam online payment pollers) from issuing duplicate vouchers
      const txResult = await prisma.$transaction(async (tx) => {
        const lockKey = `promo_voucher_${campaign.id}_${customer.id}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

        // Check limit per customer (max per customer across campaign)
        if (campaign.conditions.limitPerCustomer > 0) {
          const phoneDigits = (customer.phone || "").replace(/\D/g, "");
          const existingCount = await tx.customerVoucher.count({
            where: {
              campaignId: campaign.id,
              status: { not: "VOID" },
              OR: [
                { customerId: customer.id },
                ...(phoneDigits.length >= 8 ? [{ customerPhone: customer.phone }] : []),
              ],
            },
          });

          if (existingCount >= campaign.conditions.limitPerCustomer) {
            return {
              coupon: null,
              reason: `ลูกค้าท่านนี้ได้รับสิทธิ์วอยเชอร์แคมเปญ "${campaign.name}" ครบ ${campaign.conditions.limitPerCustomer} สิทธิ์แล้ว`,
            };
          }
        }

        // Prevent duplicate issuance for the exact same source job
        const duplicateJobCoupon = await tx.customerVoucher.findFirst({
          where: {
            campaignId: campaign.id,
            sourceJobId: job.id,
            status: { not: "VOID" },
          },
        });
        if (duplicateJobCoupon) {
          return {
            coupon: null,
            reason: `บิล #${job.billNo || job.id} เคยได้รับวอยเชอร์ไปแล้ว (${duplicateJobCoupon.code})`,
          };
        }

        // Eligible! Generate unique code and create coupon
        let uniqueCode = "";
        let isCodeUnique = false;
        let attempts = 0;
        while (!isCodeUnique && attempts < 10) {
          attempts++;
          const testCode = generateCouponCode(campaign.reward.codePrefix || "PROMO");
          const existing = await tx.customerVoucher.findFirst({ where: { code: testCode } });
          if (!existing) {
            uniqueCode = testCode;
            isCodeUnique = true;
          }
        }

        if (!uniqueCode) {
          uniqueCode = `${campaign.reward.codePrefix || "PROMO"}-${Date.now().toString().slice(-4)}`;
        }

        const targetCategory = campaign.reward.applicableCategory && campaign.reward.applicableCategory.toUpperCase() !== "ALL"
          ? campaign.reward.applicableCategory.toUpperCase().trim()
          : null;

        let resolvedExpiryDate: Date;
        if (campaign.rewardCouponExpiryType === "FIXED_DATE" && campaign.rewardCouponExpiryDate) {
          const dateMatch = campaign.rewardCouponExpiryDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
          if (dateMatch) {
            const [, y, m, d] = dateMatch;
            resolvedExpiryDate = new Date(Number(y), Number(m) - 1, Number(d), 23, 59, 59, 999);
          } else {
            resolvedExpiryDate = new Date(campaign.rewardCouponExpiryDate);
            resolvedExpiryDate.setHours(23, 59, 59, 999);
          }
        } else if (campaign.rewardCouponValidityDays && Number(campaign.rewardCouponValidityDays) > 0) {
          const days = Number(campaign.rewardCouponValidityDays);
          resolvedExpiryDate = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
          resolvedExpiryDate.setHours(23, 59, 59, 999);
        } else if (campaign.rewardCouponExpiryDate) {
          const dateMatch = campaign.rewardCouponExpiryDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
          if (dateMatch) {
            const [, y, m, d] = dateMatch;
            resolvedExpiryDate = new Date(Number(y), Number(m) - 1, Number(d), 23, 59, 59, 999);
          } else {
            resolvedExpiryDate = new Date(campaign.rewardCouponExpiryDate);
            resolvedExpiryDate.setHours(23, 59, 59, 999);
          }
        } else {
          resolvedExpiryDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
          resolvedExpiryDate.setHours(23, 59, 59, 999);
        }

        const coupon = await tx.customerVoucher.create({
          data: {
            customerId: customer.id,
            customerName: customer.name,
            customerPhone: customer.phone,
            code: uniqueCode,
            name: campaign.reward.couponName,
            description: campaign.description,
            discountType: campaign.reward.discountType,
            discountValue: Number(campaign.reward.discountValue) || 100,
            applicableCategory: targetCategory,
            campaignId: campaign.id,
            sourceJobId: job.id,
            minOrderAmount: campaign.reward.minOrderAmount ?? null,
            maxDiscount: campaign.reward.maxDiscount ?? null,
            status: "ACTIVE",
            issuedAt: new Date(),
            expiryDate: resolvedExpiryDate,
            issuedById: data.actor?.id || null,
            issuedByName: data.actor?.name || null,
            issuedReason: `Promotion: ${campaign.name} (บิล #${job.billNo || job.id})`,
            brand: customer.brand || "that_laundry_shop",
          },
        });

        await tx.activityLog.create({
          data: {
            entityId: customer.id,
            entityType: "customer",
            action: "ISSUE_PROMO_COUPON",
            details: JSON.stringify({
              couponId: coupon.id,
              code: coupon.code,
              campaignId: campaign.id,
              sourceJobId: job.id,
              discountValue: coupon.discountValue,
              expiryDate: coupon.expiryDate,
            }),
            userId: data.actor?.id || null,
            userName: data.actor?.name || null,
          },
        });

        return { coupon, reason: null };
      });

      if (txResult.reason) {
        reasons.push(txResult.reason);
        continue;
      }
      if (txResult.coupon) {
        couponsIssued.push(txResult.coupon);
      }
    }

    return {
      success: true,
      qualified: couponsIssued.length > 0,
      couponsIssued,
      reasons,
    };
  } catch (err: any) {
    console.error("[evaluateAndIssuePromotionCouponsAction] Error:", err);
    return { success: false, qualified: false, couponsIssued: [], error: err?.message };
  }
}

export async function getPromotionReportAction(filters?: {
  campaignId?: string;
  branchId?: string;
  startDate?: string;
  endDate?: string;
}) {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'], targetBranchId: filters?.branchId || null });
    if (!isAdminOrSuperadmin(authUser) && authUser.branchId && authUser.branchId !== 'all') {
      filters = { ...(filters || {}), branchId: authUser.branchId };
    }
    const campaignId = filters?.campaignId || "promo_wif120_nov26";
    const { campaigns: allCampaigns } = await getPromotionCampaignsAction();
    const targetCampaign = allCampaigns.find((c) => c.id === campaignId);

    // Handle INSTANT_DISCOUNT & SERVICE_PROMO campaigns directly from Jobs
    if (
      targetCampaign &&
      (targetCampaign.campaignMode === "INSTANT_DISCOUNT" ||
        (targetCampaign.campaignMode as string) === "SERVICE_PROMO")
    ) {
      const isServicePromo = (targetCampaign.campaignMode as string) === "SERVICE_PROMO";
      const promoCode = (targetCampaign.instantRule?.promoCode || targetCampaign.reward?.codePrefix || "PROMO").trim().toUpperCase();
      const targetSvcId = (targetCampaign.instantRule?.targetServiceId || "").trim();
      const targetSvcName = (targetCampaign.instantRule?.targetServiceName || "").trim();

      const promoJobs = await prisma.job.findMany({
        where: {
          status: { not: "cancel" },
          ...(filters?.branchId && filters.branchId !== "all" ? { branchId: filters.branchId } : {}),
          ...(isServicePromo
            ? {
                OR: [
                  ...(targetSvcId ? [{ itemsJson: { contains: targetSvcId, mode: "insensitive" as const } }] : []),
                  ...(targetSvcName ? [{ itemsJson: { contains: targetSvcName, mode: "insensitive" as const } }] : []),
                  { itemsJson: { contains: "WINTER BEDDING SET", mode: "insensitive" as const } },
                  { remark: { contains: promoCode, mode: "insensitive" as const } },
                ],
              }
            : {
                remark: {
                  contains: `Promo: ${promoCode}`,
                  mode: "insensitive",
                },
              }),
        },
        include: {
          customer: {
            select: { id: true, name: true, phone: true, isCorporate: true, isMember: true, brand: true },
          },
        },
        orderBy: { createdAt: "desc" },
      });

      const distinctCustomerKeys = new Set<string>();
      let totalDiscountGiven = 0;
      let totalSalesGenerated = 0;
      let totalPromoQuantity = 0;

      const redeemedList = promoJobs.map((j) => {
        const custKey = j.customerId || (j.customerPhone || "").replace(/\D/g, "") || j.id;
        distinctCustomerKeys.add(custKey);

        const match = j.remark?.match(new RegExp(`Promo:\\s*${promoCode}\\s*(?:\\((?:[^:)]+):([\\d.]+)\\))?`, "i"));
        const explicitDiscount = match && match[1] ? parseFloat(match[1]) : (Number(j.discount) || 0);
        const discountUsed = Math.round(explicitDiscount * 100) / 100;
        totalDiscountGiven += discountUsed;
        totalSalesGenerated += Number(j.totalAmount) || 0;

        let itemsSummary = "";
        let jobQty = 0;
        if (j.itemsJson) {
          try {
            const parsedItems = JSON.parse(j.itemsJson);
            if (Array.isArray(parsedItems)) {
              const matched = parsedItems.filter((it: any) => isItemMatchingInstantCampaign(it, targetCampaign));
              jobQty = matched.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 0), 0);
              itemsSummary = matched.map((it: any) => `${it.name} (${it.quantity} ${it.unit || (isServicePromo ? "set" : "Kg")})`).join(", ");
            }
          } catch {}
        }
        if (isServicePromo && jobQty <= 0) jobQty = 1;
        totalPromoQuantity += jobQty;

        return {
          id: j.id,
          code: isServicePromo ? (targetSvcId || promoCode) : promoCode,
          customerId: j.customerId || null,
          customerName: j.customerName || j.customer?.name || "ไม่ระบุชื่อ",
          customerPhone: j.customerPhone || j.customer?.phone || "-",
          discountAmountUsed: discountUsed,
          usedAt: j.createdAt,
          usedJobId: j.id,
          usedBillNo: j.billNo || j.id,
          usedJobTotal: j.totalAmount,
          usedBranchId: j.branchId,
          paymentChannel: j.paymentChannel || j.paymentMethod || "-",
          isShopPaid: Boolean(j.isShopPaid),
          promoQuantity: jobQty,
          cashier: j.createdBy || "-",
          shoeItemsSummary: itemsSummary || `${targetCampaign.instantRule?.targetServiceName || "WASH/IRON"}`,
          itemsSummary: itemsSummary || `${targetCampaign.instantRule?.targetServiceName || "WASH/IRON"}`,
        };
      });

      const issuedList = redeemedList.map((r) => ({
        id: r.id,
        code: r.code,
        name: targetCampaign.name,
        customerId: r.customerId,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        status: r.isShopPaid ? "USED" : "ACTIVE",
        discountValue: r.discountAmountUsed,
        discountAmountUsed: r.discountAmountUsed,
        issuedAt: r.usedAt,
        expiryDate: targetCampaign.endDate || r.usedAt,
        sourceJobId: r.usedJobId,
        sourceBillNo: r.usedBillNo,
        sourceJobAmount: r.usedJobTotal,
        sourceBranchId: r.usedBranchId,
        usedAt: r.usedAt,
        usedJobId: r.usedJobId,
        usedBillNo: r.usedBillNo,
        usedJobAmount: r.usedJobTotal,
        usedBranchId: r.usedBranchId,
      }));

      return {
        success: true,
        stats: {
          totalIssued: redeemedList.length,
          totalCustomers: distinctCustomerKeys.size,
          totalRedeemed: redeemedList.length,
          redemptionRate: redeemedList.length > 0 ? 100 : 0,
          activeRemaining: Math.round(totalPromoQuantity * 10) / 10, // Stores total promo Kg for INSTANT_DISCOUNT
          expiredOrVoid: 0,
          totalDiscountGiven: Math.round(totalDiscountGiven * 100) / 100,
          totalSalesGenerated: Math.round(totalSalesGenerated * 100) / 100,
        },
        issuedList,
        redeemedList,
      };
    }

    // Query all coupons belonging to this campaign
    const coupons = await prisma.customerVoucher.findMany({
      where: {
        campaignId,
      },
      include: {
        customer: {
          select: { id: true, name: true, phone: true, isCorporate: true, brand: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // Collect all job IDs (source jobs and used jobs)
    const allJobIds = Array.from(
      new Set(
        coupons
          .flatMap(c => [c.sourceJobId, c.usedJobId])
          .filter((id): id is string => Boolean(id))
      )
    );

    const jobs = allJobIds.length > 0
      ? await prisma.job.findMany({
          where: { id: { in: allJobIds } },
          select: {
            id: true,
            billNo: true,
            totalAmount: true,
            fee: true,
            discount: true,
            branchId: true,
            createdBy: true,
            status: true,
            createdAt: true,
            completedAt: true,
            itemsJson: true,
          },
        })
      : [];

    const jobMap = new Map(jobs.map(j => [j.id, j]));

    // Filter by branch if specified
    const filteredCoupons = coupons.filter(c => {
      if (!filters?.branchId || filters.branchId === "all") return true;
      const srcJob = c.sourceJobId ? jobMap.get(c.sourceJobId) : null;
      const usedJob = c.usedJobId ? jobMap.get(c.usedJobId) : null;
      return srcJob?.branchId === filters.branchId || usedJob?.branchId === filters.branchId;
    });

    // Summary KPIs
    const totalIssued = filteredCoupons.length;
    const distinctCustomerIds = new Set(filteredCoupons.map(c => c.customerId));
    const totalCustomers = distinctCustomerIds.size;
    const usedCoupons = filteredCoupons.filter(c => c.status === "USED");
    const totalRedeemed = usedCoupons.length;
    const activeCoupons = filteredCoupons.filter(c => c.status === "ACTIVE");
    const activeRemaining = activeCoupons.length;
    const expiredOrVoid = filteredCoupons.filter(c => c.status === "EXPIRED" || c.status === "VOID").length;
    const redemptionRate = totalIssued > 0 ? (totalRedeemed / totalIssued) * 100 : 0;

    let totalDiscountGiven = 0;
    let totalSalesGenerated = 0;

    usedCoupons.forEach(c => {
      const discount = c.discountAmountUsed != null ? Number(c.discountAmountUsed) : Number(c.discountValue);
      totalDiscountGiven += discount;

      const job = c.usedJobId ? jobMap.get(c.usedJobId) : null;
      if (job) {
        totalSalesGenerated += Number(job.totalAmount) || 0;
      }
    });

    // Detail rows for UI
    const issuedList = filteredCoupons.map(c => {
      const srcJob = c.sourceJobId ? jobMap.get(c.sourceJobId) : null;
      const usedJob = c.usedJobId ? jobMap.get(c.usedJobId) : null;
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        customerId: c.customerId,
        customerName: c.customerName || c.customer?.name || "ไม่ระบุชื่อ",
        customerPhone: c.customerPhone || c.customer?.phone || "-",
        status: c.status,
        discountValue: c.discountValue,
        discountAmountUsed: c.discountAmountUsed,
        issuedAt: c.issuedAt,
        expiryDate: c.expiryDate,
        sourceJobId: c.sourceJobId,
        sourceBillNo: srcJob?.billNo || c.sourceJobId,
        sourceJobAmount: srcJob?.totalAmount,
        sourceBranchId: srcJob?.branchId,
        usedAt: c.usedAt,
        usedJobId: c.usedJobId,
        usedBillNo: usedJob?.billNo || c.usedJobId,
        usedJobAmount: usedJob?.totalAmount,
        usedBranchId: usedJob?.branchId,
      };
    });

    const redeemedList = usedCoupons.map(c => {
      const usedJob = c.usedJobId ? jobMap.get(c.usedJobId) : null;
      let itemsSummary = "";
      if (usedJob?.itemsJson) {
        try {
          const items = JSON.parse(usedJob.itemsJson);
          if (Array.isArray(items)) {
            const matchedItems = items.filter((it: any) => isItemMatchingCategory(it, c.applicableCategory));
            itemsSummary = matchedItems.map((it: any) => `${it.name} x${it.quantity}`).join(", ");
          }
        } catch {}
      }

      const defaultCategoryText = c.applicableCategory 
        ? `บริการหมวด ${getCategoryLabel(c.applicableCategory)}` 
        : "บริการซักรีด";

      return {
        id: c.id,
        code: c.code,
        customerId: c.customerId,
        customerName: c.customerName || c.customer?.name || "ไม่ระบุชื่อ",
        customerPhone: c.customerPhone || c.customer?.phone || "-",
        discountAmountUsed: c.discountAmountUsed != null ? Number(c.discountAmountUsed) : Number(c.discountValue),
        usedAt: c.usedAt,
        usedJobId: c.usedJobId,
        usedBillNo: usedJob?.billNo || c.usedJobId,
        usedJobTotal: usedJob?.totalAmount,
        usedBranchId: usedJob?.branchId,
        cashier: usedJob?.createdBy || "-",
        shoeItemsSummary: itemsSummary || defaultCategoryText,
        itemsSummary: itemsSummary || defaultCategoryText,
      };
    });

    return {
      success: true,
      stats: {
        totalIssued,
        totalCustomers,
        totalRedeemed,
        redemptionRate,
        activeRemaining,
        expiredOrVoid,
        totalDiscountGiven,
        totalSalesGenerated,
      },
      issuedList,
      redeemedList,
    };
  } catch (err: any) {
    console.error("[getPromotionReportAction] Error:", err);
    return {
      success: false,
      error: err?.message,
      stats: {
        totalIssued: 0,
        totalCustomers: 0,
        totalRedeemed: 0,
        redemptionRate: 0,
        activeRemaining: 0,
        expiredOrVoid: 0,
        totalDiscountGiven: 0,
        totalSalesGenerated: 0,
      },
      issuedList: [],
      redeemedList: [],
    };
  }
}


// ==========================================
// PETTY CASH (??????????????????) ACTIONS
// ==========================================

const DEFAULT_PETTY_CASH_CATEGORIES = [
  "Laundry Supplies (\u0E19\u0E49\u0E33\u0E22\u0E32/\u0E2D\u0E38\u0E1B\u0E01\u0E23\u0E13\u0E4C\u0E0B\u0E31\u0E01\u0E23\u0E35\u0E14)",
  "Transport & Fuel (\u0E04\u0E48\u0E32\u0E19\u0E49\u0E33\u0E21\u0E31\u0E19/\u0E17\u0E32\u0E07\u0E14\u0E48\u0E27\u0E19/\u0E04\u0E48\u0E32\u0E23\u0E16)",
  "Maintenance & Parts (\u0E04\u0E48\u0E32\u0E0B\u0E48\u0E2D\u0E21\u0E1A\u0E33\u0E23\u0E38\u0E07/\u0E2D\u0E30\u0E44\u0E2B\u0E25\u0E48)",
  "Store Misc (\u0E04\u0E48\u0E32\u0E43\u0E0A\u0E49\u0E08\u0E48\u0E32\u0E22\u0E2B\u0E19\u0E49\u0E32\u0E23\u0E49\u0E32\u0E19/\u0E40\u0E1A\u0E47\u0E14\u0E40\u0E15\u0E25\u0E47\u0E14)",
  "Shipping & Postage (\u0E04\u0E48\u0E32\u0E1E\u0E31\u0E2A\u0E14\u0E38/\u0E44\u0E1B\u0E23\u0E29\u0E13\u0E35\u0E22\u0E4C)",
  "Office Supplies (\u0E04\u0E48\u0E32\u0E40\u0E04\u0E23\u0E37\u0E48\u0E2D\u0E07\u0E40\u0E02\u0E35\u0E22\u0E19/\u0E2D\u0E38\u0E1B\u0E01\u0E23\u0E13\u0E4C)",
  "Staff Welfare (\u0E2A\u0E27\u0E31\u0E2A\u0E14\u0E34\u0E01\u0E32\u0E23/\u0E19\u0E49\u0E33\u0E14\u0E37\u0E48\u0E21/\u0E2D\u0E32\u0E2B\u0E32\u0E23)",
];

let pettyCashTableReady = false;
async function ensurePettyCashTableExists() {
  if (pettyCashTableReady) return;
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "PettyCashTransaction" (
        "id" TEXT NOT NULL,
        "txNumber" TEXT,
        "type" TEXT NOT NULL,
        "direction" TEXT NOT NULL,
        "amount" DOUBLE PRECISION NOT NULL,
        "balanceBefore" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "balanceAfter" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "holderId" TEXT NOT NULL,
        "holderName" TEXT NOT NULL,
        "branchId" TEXT,
        "relatedTxId" TEXT,
        "counterpartyId" TEXT,
        "counterpartyName" TEXT,
        "category" TEXT NOT NULL,
        "description" TEXT NOT NULL,
        "vendorName" TEXT,
        "invoiceNo" TEXT,
        "paymentMethod" TEXT,
        "receiptUrls" TEXT,
        "slipUrls" TEXT,
        "status" TEXT NOT NULL DEFAULT 'PENDING',
        "transactionDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "createdById" TEXT,
        "createdByName" TEXT,
        "approvedById" TEXT,
        "approvedByName" TEXT,
        "approvedAt" TIMESTAMP(3),
        "rejectReason" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "PettyCashTransaction_pkey" PRIMARY KEY ("id")
      );
    `);
    await prisma.$executeRawUnsafe(`ALTER TABLE "PettyCashTransaction" ADD COLUMN IF NOT EXISTS "relatedTxId" TEXT;`);
    await prisma.$executeRawUnsafe(`ALTER TABLE "PettyCashTransaction" ADD COLUMN IF NOT EXISTS "counterpartyId" TEXT;`);
    await prisma.$executeRawUnsafe(`ALTER TABLE "PettyCashTransaction" ADD COLUMN IF NOT EXISTS "counterpartyName" TEXT;`);
    await prisma.$executeRawUnsafe(`ALTER TABLE "PettyCashTransaction" ADD COLUMN IF NOT EXISTS "vehiclePlate" TEXT;`);
    await prisma.$executeRawUnsafe(`ALTER TABLE "PettyCashTransaction" ADD COLUMN IF NOT EXISTS "replenishmentReportId" TEXT;`);
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "PettyCashReplenishmentReport" (
        "id" TEXT NOT NULL,
        "reportNumber" TEXT NOT NULL,
        "holderId" TEXT NOT NULL,
        "holderName" TEXT NOT NULL,
        "branchId" TEXT,
        "periodStart" TIMESTAMP(3),
        "periodEnd" TIMESTAMP(3),
        "quotaLimit" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "currentBalanceAtSubmit" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "totalExpenseAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "requestedAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
        "expenseTxIds" TEXT,
        "categorySummary" TEXT,
        "note" TEXT,
        "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
        "submittedById" TEXT,
        "submittedByName" TEXT,
        "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "reviewedById" TEXT,
        "reviewedByName" TEXT,
        "reviewedAt" TIMESTAMP(3),
        "rejectReason" TEXT,
        "topupTxId" TEXT,
        "topupChannel" TEXT,
        "slipUrls" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "PettyCashReplenishmentReport_pkey" PRIMARY KEY ("id")
      );
    `);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PettyCashTransaction_holder_date_idx" ON "PettyCashTransaction" ("holderId", "transactionDate" ASC, "createdAt" ASC);`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PettyCashTransaction_date_desc_idx" ON "PettyCashTransaction" ("transactionDate" DESC, "createdAt" DESC);`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PettyCashTransaction_txNumber_idx" ON "PettyCashTransaction" ("txNumber");`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "PettyCashReplenishmentReport_submittedAt_idx" ON "PettyCashReplenishmentReport" ("submittedAt" DESC);`);
    pettyCashTableReady = true;
  } catch (e) {
    console.warn("[ensurePettyCashTableExists]", e);
  }
}

async function recalculateHolderPettyCashBalances(holderId: string) {
  if (!holderId) return;
  const rows: any[] = await prisma.$queryRaw`
    SELECT * FROM "PettyCashTransaction"
    WHERE "holderId" = ${holderId}
    ORDER BY "transactionDate" ASC, "createdAt" ASC, "id" ASC
  `;

  let runningBal = 0;
  for (const row of rows) {
    const isRejectedOrVoid = row.status === "REJECTED" || row.status === "VOID";
    const amt = Math.round((Number(row.amount) || 0) * 100) / 100;
    const balBefore = runningBal;
    let balAfter = runningBal;
    if (!isRejectedOrVoid) {
      if (row.direction === "CREDIT") {
        balAfter = Math.round((runningBal + amt) * 100) / 100;
      } else {
        balAfter = Math.round((runningBal - amt) * 100) / 100;
      }
      runningBal = balAfter;
    }
    if (Math.abs((Number(row.balanceBefore) || 0) - balBefore) > 0.001 || Math.abs((Number(row.balanceAfter) || 0) - balAfter) > 0.001) {
      await prisma.$executeRaw`
        UPDATE "PettyCashTransaction"
        SET "balanceBefore" = ${balBefore}, "balanceAfter" = ${balAfter}
        WHERE "id" = ${row.id}
      `;
    }
  }
}

let pettyCashSeqVerified = false;

async function ensureSequentialPettyCashTxNumbers(): Promise<void> {
  if (pettyCashSeqVerified) return;
  const allRows: any[] = await prisma.$queryRaw`
    SELECT "id", "txNumber", "type", "relatedTxId", "transactionDate", "createdAt"
    FROM "PettyCashTransaction"
    ORDER BY "transactionDate" ASC, "createdAt" ASC, "id" ASC
  `;
  if (!allRows || allRows.length === 0) {
    pettyCashSeqVerified = true;
    return;
  }

  // Check if any row still uses the old random 4-digit number (>= 1000 when total rows < 900) or is missing txNumber
  const needsRenumber = allRows.some((r) => {
    const txNo = String(r.txNumber || "");
    if (!txNo) return true;
    const m = txNo.match(/^PC-(?:TR-)?\d{4}-(\d{4})/);
    if (!m) return true;
    const num = parseInt(m[1], 10);
    return num >= 1000 && allRows.length < 900;
  });

  if (!needsRenumber) {
    pettyCashSeqVerified = true;
    return;
  }

  const pcCounters: Record<string, number> = {};
  const trCounters: Record<string, number> = {};
  const assignedTransferSeq: Record<string, string> = {};

  for (const r of allRows) {
    const d = r.transactionDate ? new Date(r.transactionDate) : new Date(r.createdAt || Date.now());
    const ym = `${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, "0")}`;
    let newTxNo = "";

    if (r.type === "TRANSFER_OUT" || r.type === "TRANSFER_IN") {
      const suffix = r.type === "TRANSFER_OUT" ? "OUT" : "IN";
      let seqStr = assignedTransferSeq[r.id];
      if (!seqStr && r.relatedTxId && assignedTransferSeq[r.relatedTxId]) {
        seqStr = assignedTransferSeq[r.relatedTxId];
      }
      if (!seqStr) {
        trCounters[ym] = (trCounters[ym] || 0) + 1;
        seqStr = String(trCounters[ym]).padStart(4, "0");
        assignedTransferSeq[r.id] = seqStr;
        if (r.relatedTxId) {
          assignedTransferSeq[r.relatedTxId] = seqStr;
        }
      }
      newTxNo = `PC-TR-${ym}-${seqStr}-${suffix}`;
    } else {
      pcCounters[ym] = (pcCounters[ym] || 0) + 1;
      const seqStr = String(pcCounters[ym]).padStart(4, "0");
      newTxNo = `PC-${ym}-${seqStr}`;
    }

    if (r.txNumber !== newTxNo) {
      await prisma.$executeRaw`
        UPDATE "PettyCashTransaction"
        SET "txNumber" = ${newTxNo}
        WHERE "id" = ${r.id}
      `;
    }
  }
  pettyCashSeqVerified = true;
}

async function getNextPettyCashSeq(txDate: Date, isTransfer: boolean): Promise<{ ym: string; seqStr: string }> {
  await ensureSequentialPettyCashTxNumbers();
  const ym = `${String(txDate.getFullYear()).slice(-2)}${String(txDate.getMonth() + 1).padStart(2, "0")}`;
  const likePattern = isTransfer ? `PC-TR-${ym}-%` : `PC-${ym}-%`;
  const existingRows: any[] = await prisma.$queryRaw`
    SELECT "txNumber" FROM "PettyCashTransaction"
    WHERE "txNumber" LIKE ${likePattern}
  `;
  let maxSeq = 0;
  const regex = isTransfer
    ? new RegExp(`^PC-TR-${ym}-(\\d+)-(?:OUT|IN)$`)
    : new RegExp(`^PC-${ym}-(\\d+)$`);
  for (const row of existingRows) {
    const m = String(row.txNumber || "").match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxSeq) {
        maxSeq = n;
      }
    }
  }
  const seqStr = String(maxSeq + 1).padStart(4, "0");
  return { ym, seqStr };
}

export async function getPettyCashDataAction(): Promise<{
  success: boolean;
  error?: string;
  transactions: any[];
  categories: string[];
  holderLimits?: Record<string, number>;
  vehiclePlates?: string[];
  replenishmentReports?: any[];
  riderExpenseEnabled?: boolean;
}> {
  try {
    await assertServerActionAuthorized({ forbidRoles: ["rider"] });
    await ensurePettyCashTableExists();
    await ensureSequentialPettyCashTxNumbers();

    const [rows, catSetting, limitSetting, plateSetting, riderExpSetting, ridersList, reportRows] = await Promise.all([
      prisma.$queryRaw<any[]>`
        SELECT * FROM "PettyCashTransaction"
        ORDER BY "transactionDate" DESC, "createdAt" DESC
      `,
      prisma.setting.findUnique({ where: { key: "pettyCashCategories" } }),
      prisma.setting.findUnique({ where: { key: "pettyCashHolderLimits" } }),
      prisma.setting.findUnique({ where: { key: "pettyCashVehiclePlates" } }),
      prisma.setting.findUnique({ where: { key: "riderPettyCashExpenseEnabled" } }),
      prisma.rider.findMany({ where: { isActive: true }, select: { name: true, nickname: true, vehiclePlate: true } }),
      prisma.$queryRaw<any[]>`
        SELECT * FROM "PettyCashReplenishmentReport"
        ORDER BY "submittedAt" DESC, "createdAt" DESC
      `.catch(() => []),
    ]);

    let categories = DEFAULT_PETTY_CASH_CATEGORIES;
    if (catSetting?.value) {
      try {
        const parsed = JSON.parse(catSetting.value);
        if (Array.isArray(parsed) && parsed.length > 0) {
          categories = parsed.map((c: any) => String(c).trim()).filter(Boolean);
        }
      } catch {}
    }

    let holderLimits: Record<string, number> = {};
    if (limitSetting?.value) {
      try {
        const parsed = JSON.parse(limitSetting.value);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          holderLimits = parsed;
        }
      } catch {}
    }

    const transactions = (rows || []).map((r: any) => {
      let receiptUrls: string[] = [];
      let slipUrls: string[] = [];
      try { if (r.receiptUrls) receiptUrls = JSON.parse(r.receiptUrls); } catch {}
      try { if (r.slipUrls) slipUrls = JSON.parse(r.slipUrls); } catch {}
      return {
        ...r,
        amount: Number(r.amount) || 0,
        balanceBefore: Number(r.balanceBefore) || 0,
        balanceAfter: Number(r.balanceAfter) || 0,
        receiptUrls: Array.isArray(receiptUrls) ? receiptUrls : [],
        slipUrls: Array.isArray(slipUrls) ? slipUrls : [],
      };
    });

    const plateSet = new Set<string>();
    (ridersList || []).forEach((r: any) => {
      if (r.vehiclePlate && String(r.vehiclePlate).trim()) {
        plateSet.add(String(r.vehiclePlate).trim());
      }
    });
    if (plateSetting?.value) {
      try {
        const parsedPlates = JSON.parse(plateSetting.value);
        if (Array.isArray(parsedPlates)) {
          parsedPlates.forEach((p: any) => {
            if (p && String(p).trim()) plateSet.add(String(p).trim());
          });
        }
      } catch {}
    }
    const vehiclePlates = Array.from(plateSet);

    const replenishmentReports = (reportRows || []).map((rep: any) => {
      let expenseTxIds: string[] = [];
      let categorySummary: Array<{ category: string; amount: number; count: number }> = [];
      let slipUrls: string[] = [];
      try { if (rep.expenseTxIds) expenseTxIds = JSON.parse(rep.expenseTxIds); } catch {}
      try { if (rep.categorySummary) categorySummary = JSON.parse(rep.categorySummary); } catch {}
      try { if (rep.slipUrls) slipUrls = JSON.parse(rep.slipUrls); } catch {}
      return {
        ...rep,
        quotaLimit: Number(rep.quotaLimit) || 0,
        currentBalanceAtSubmit: Number(rep.currentBalanceAtSubmit) || 0,
        totalExpenseAmount: Number(rep.totalExpenseAmount) || 0,
        requestedAmount: Number(rep.requestedAmount) || 0,
        expenseTxIds: Array.isArray(expenseTxIds) ? expenseTxIds : [],
        categorySummary: Array.isArray(categorySummary) ? categorySummary : [],
        slipUrls: Array.isArray(slipUrls) ? slipUrls : [],
      };
    });

    return {
      success: true,
      transactions,
      categories,
      holderLimits,
      vehiclePlates,
      replenishmentReports,
      riderExpenseEnabled: riderExpSetting?.value !== "false",
    };
  } catch (err: any) {
    console.error("[getPettyCashDataAction] Error:", err);
    return {
      success: false,
      error: err?.message || "Failed to load petty cash data",
      transactions: [],
      categories: DEFAULT_PETTY_CASH_CATEGORIES,
      holderLimits: {},
    };
  }
}

export async function createPettyCashTransactionAction(data: {
  type: "EXPENSE" | "INCOME" | "TOPUP" | "RETURN" | "ADJUST_ADD" | "ADJUST_DEDUCT";
  amount: number;
  holderId: string;
  holderName: string;
  branchId?: string | null;
  category: string;
  description: string;
  vendorName?: string | null;
  invoiceNo?: string | null;
  vehiclePlate?: string | null;
  paymentMethod?: string | null;
  receiptUrls?: string[];
  slipUrls?: string[];
  transactionDate?: string | Date;
}): Promise<{ success: boolean; error?: string; id?: string }> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ["rider"] });
    await ensurePettyCashTableExists();

    const amt = Math.round((Number(data.amount) || 0) * 100) / 100;
    if (isNaN(amt) || amt <= 0) {
      return { success: false, error: "\u0E01\u0E23\u0E38\u0E13\u0E32\u0E23\u0E30\u0E1A\u0E38\u0E08\u0E33\u0E19\u0E27\u0E19\u0E40\u0E07\u0E34\u0E19\u0E17\u0E35\u0E48\u0E21\u0E32\u0E01\u0E01\u0E27\u0E48\u0E32 0" };
    }
    if (!data.holderId || !data.holderName) {
      return { success: false, error: "\u0E01\u0E23\u0E38\u0E13\u0E32\u0E40\u0E25\u0E37\u0E2D\u0E01\u0E1C\u0E39\u0E49\u0E16\u0E37\u0E2D\u0E40\u0E07\u0E34\u0E19\u0E2A\u0E14\u0E22\u0E48\u0E2D\u0E22 (\u0E23\u0E32\u0E22\u0E1A\u0E38\u0E04\u0E04\u0E25)" };
    }

    const isCredit = data.type === "TOPUP" || data.type === "ADJUST_ADD" || data.type === "INCOME";
    const direction = isCredit ? "CREDIT" : "DEBIT";

    if (isCredit) {
      const role = (authUser.role || "").toLowerCase();
      const canTopUp = role === "admin" || role === "superadmin" || role === "accounting" || (authUser.permissions || []).includes("approve-petty-cash");
      if (!canTopUp) {
        return {
          success: false,
          error:
            data.type === "INCOME"
              ? "เฉพาะฝ่ายบัญชี (Tier 1) หรือผู้ดูแลระบบเท่านั้นที่สามารถบันทึกรายรับได้"
              : "เฉพาะฝ่ายบัญชี (Tier 1) หรือผู้ดูแลระบบเท่านั้นที่สามารถทำรายการ Company Top-up ได้",
        };
      }
    }
    // [TEMP_ALLOW_NEGATIVE_PETTY_CASH] Temporarily allow negative petty cash wallet balances
    // else {
    //   const balRows: any[] = await prisma.$queryRaw`
    //     SELECT COALESCE(SUM(CASE WHEN "direction" = 'CREDIT' THEN "amount" ELSE -"amount" END), 0) AS bal
    //     FROM "PettyCashTransaction"
    //     WHERE "holderId" = ${data.holderId}
    //       AND "status" NOT IN ('REJECTED', 'VOID')
    //   `;
    //   const currentBal = Math.round((Number(balRows[0]?.bal) || 0) * 100) / 100;
    //   if (Math.round((currentBal - amt) * 100) / 100 < 0) {
    //     return {
    //       success: false,
    //       error: `ยอดเงินคงเหลือในกระเป๋าไม่เพียงพอ (คงเหลือ ฿${currentBal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} แต่ต้องการบันทึก ฿${amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) — ยอดคงเหลือในกระเป๋าห้ามติดลบ`,
    //     };
    //   }
    // }

    // TOPUP / ADJUST_ADD by Accounting/Admin is auto-approved; EXPENSE starts as PENDING (but deducts balance immediately per rule #1!)
    const initialStatus = isCredit ? "APPROVED" : "PENDING";
    const now = new Date();
    const parsedTxDate = data.transactionDate ? new Date(data.transactionDate) : null;
    const txDate =
      parsedTxDate && !isNaN(parsedTxDate.getTime()) ? parsedTxDate : now;
    const id = crypto.randomUUID();
    const { ym, seqStr } = await getNextPettyCashSeq(txDate, false);
    const txNumber = `PC-${ym}-${seqStr}`;

    const receiptJson = JSON.stringify(Array.isArray(data.receiptUrls) ? data.receiptUrls : []);
    const slipJson = JSON.stringify(Array.isArray(data.slipUrls) ? data.slipUrls : []);
    const actorName = authUser.name || authUser.email || "Staff";

    await prisma.$executeRaw`
      INSERT INTO "PettyCashTransaction" (
        "id", "txNumber", "type", "direction", "amount", "balanceBefore", "balanceAfter",
        "holderId", "holderName", "branchId", "category", "description", "vendorName",
        "invoiceNo", "vehiclePlate", "paymentMethod", "receiptUrls", "slipUrls", "status", "transactionDate",
        "createdById", "createdByName", "approvedById", "approvedByName", "approvedAt",
        "createdAt", "updatedAt"
      ) VALUES (
        ${id}, ${txNumber}, ${data.type}, ${direction}, ${amt}, 0, 0,
        ${data.holderId}, ${data.holderName}, ${data.branchId || null}, ${data.category.trim()}, ${data.description.trim()}, ${data.vendorName?.trim() || null},
        ${data.invoiceNo?.trim() || null}, ${data.vehiclePlate?.trim() || null}, ${data.paymentMethod || (isCredit ? "Transfer" : "Cash")}, ${receiptJson}, ${slipJson}, ${initialStatus}, ${txDate},
        ${authUser.id}, ${actorName}, ${isCredit ? authUser.id : null}, ${isCredit ? actorName : null}, ${isCredit ? now : null},
        ${now}, ${now}
      )
    `;

    await recalculateHolderPettyCashBalances(data.holderId);

    await prisma.activityLog.create({
      data: {
        userId: authUser.id,
        userName: actorName,
        action: data.type === "INCOME" ? "PETTY_CASH_INCOME" : isCredit ? "PETTY_CASH_TOPUP" : "PETTY_CASH_EXPENSE",
        entityType: "petty_cash",
        entityId: id,
        details: `[${txNumber}] ${isCredit ? "+" : "-"}฿${amt.toLocaleString()} (${data.holderName}) - ${data.category}: ${data.description}`,
      },
    }).catch(() => {});

    return { success: true, id };
  } catch (err: any) {
    console.error("[createPettyCashTransactionAction] Error:", err);
    return { success: false, error: err?.message || "Failed to record petty cash transaction" };
  }
}

export async function updatePettyCashTransactionAction(
  id: string,
  data: {
    amount?: number;
    holderId?: string;
    holderName?: string;
    branchId?: string | null;
    category?: string;
    description?: string;
    vendorName?: string | null;
    invoiceNo?: string | null;
    vehiclePlate?: string | null;
    paymentMethod?: string | null;
    receiptUrls?: string[];
    slipUrls?: string[];
    transactionDate?: string | Date;
    resubmit?: boolean;
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ["rider"] });
    await ensurePettyCashTableExists();

    const existingRows: any[] = await prisma.$queryRaw`SELECT * FROM "PettyCashTransaction" WHERE "id" = ${id} LIMIT 1`;
    const existing = existingRows[0];
    if (!existing) return { success: false, error: "\u0E44\u0E21\u0E48\u0E1E\u0E1A\u0E23\u0E32\u0E22\u0E01\u0E32\u0E23\u0E19\u0E35\u0E49\u0E43\u0E19\u0E23\u0E30\u0E1A\u0E1A" };

    const role = (authUser.role || "").toLowerCase();
    const isAdminOrAccounting =
      role === "admin" ||
      role === "superadmin" ||
      role === "accounting" ||
      (authUser.permissions || []).includes("approve-petty-cash");
    const isOwner = Boolean(
      authUser.id && (existing.createdById === authUser.id || existing.holderId === authUser.id)
    );

    if (existing.replenishmentReportId) {
      return { success: false, error: "รายการนี้ได้ทำเบิกไปแล้ว ไม่สามารถแก้ไขข้อมูลได้" };
    }
    if (existing.status === "VOID") {
      return { success: false, error: "รายการที่ยกเลิก (VOID) แล้วไม่สามารถแก้ไขข้อมูลได้" };
    }
    if (existing.relatedTxId) {
      const pairedLockRows: any[] = await prisma.$queryRaw`SELECT "replenishmentReportId" FROM "PettyCashTransaction" WHERE "id" = ${existing.relatedTxId} LIMIT 1`;
      if (pairedLockRows[0]?.replenishmentReportId) {
        return { success: false, error: "รายการคู่โอนนี้ได้ทำเบิกไปแล้ว ไม่สามารถแก้ไขข้อมูลได้" };
      }
    }
    if (!isAdminOrAccounting && !isOwner) {
      return {
        success: false,
        error: "เฉพาะผู้บันทึกรายการ เจ้าของวงเงิน หรือฝ่ายบัญชี/ผู้ดูแลระบบเท่านั้นที่สามารถแก้ไขรายการนี้ได้",
      };
    }

    const amt = data.amount !== undefined ? Math.round((Number(data.amount) || 0) * 100) / 100 : Number(existing.amount);
    if (isNaN(amt) || amt <= 0) {
      return { success: false, error: "\u0E08\u0E33\u0E19\u0E27\u0E19\u0E40\u0E07\u0E34\u0E19\u0E15\u0E49\u0E2D\u0E07\u0E21\u0E32\u0E01\u0E01\u0E27\u0E48\u0E32 0" };
    }

    const nextHolderId = data.holderId || existing.holderId;
    const nextHolderName = data.holderName || existing.holderName;
    const nextBranchId = data.branchId !== undefined ? data.branchId : existing.branchId;
    const nextCategory = data.category !== undefined ? data.category.trim() : existing.category;
    const nextDesc = data.description !== undefined ? data.description.trim() : existing.description;
    const nextVendor = data.vendorName !== undefined ? (data.vendorName?.trim() || null) : existing.vendorName;
    const nextInvoice = data.invoiceNo !== undefined ? (data.invoiceNo?.trim() || null) : existing.invoiceNo;
    const nextPlate = data.vehiclePlate !== undefined ? (data.vehiclePlate?.trim() || null) : (existing.vehiclePlate || null);
    const nextMethod = data.paymentMethod !== undefined ? data.paymentMethod : existing.paymentMethod;
    const nextReceipts = data.receiptUrls !== undefined ? JSON.stringify(data.receiptUrls) : existing.receiptUrls;
    const nextSlips = data.slipUrls !== undefined ? JSON.stringify(data.slipUrls) : existing.slipUrls;
    const parsedTxDate = data.transactionDate ? new Date(data.transactionDate) : null;
    const nextTxDate =
      parsedTxDate && !isNaN(parsedTxDate.getTime())
        ? parsedTxDate
        : new Date(existing.transactionDate);
    const shouldResubmit = Boolean(data.resubmit && existing.status === "REJECTED");
    // [TEMP_ALLOW_NEGATIVE_PETTY_CASH] Temporarily allow negative petty cash wallet balances
    // if (existing.direction === "DEBIT" && (existing.status !== "REJECTED" || shouldResubmit)) {
    //   const balRows: any[] = await prisma.$queryRaw`
    //     SELECT COALESCE(SUM(CASE WHEN "direction" = 'CREDIT' THEN "amount" ELSE -"amount" END), 0) AS bal
    //     FROM "PettyCashTransaction"
    //     WHERE "holderId" = ${nextHolderId}
    //       AND "status" NOT IN ('REJECTED', 'VOID')
    //       AND "id" <> ${id}
    //   `;
    //   const availBal = Math.round((Number(balRows[0]?.bal) || 0) * 100) / 100;
    //   if (Math.round((availBal - amt) * 100) / 100 < 0) {
    //     return {
    //       success: false,
    //       error: `ยอดเงินคงเหลือในกระเป๋าไม่เพียงพอ (คงเหลือที่หักได้ ฿${availBal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} แต่ต้องการบันทึก ฿${amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) — ยอดคงเหลือในกระเป๋าห้ามติดลบ`,
    //     };
    //   }
    // }
    const nextStatus = shouldResubmit ? "PENDING" : existing.status;
    const nextRejectReason = shouldResubmit ? null : existing.rejectReason;
    const nextApprovedById = shouldResubmit ? null : existing.approvedById;
    const nextApprovedByName = shouldResubmit ? null : existing.approvedByName;
    const nextApprovedAt = shouldResubmit ? null : existing.approvedAt;
    const now = new Date();

    await prisma.$executeRaw`
      UPDATE "PettyCashTransaction"
      SET
        "amount" = ${amt},
        "holderId" = ${nextHolderId},
        "holderName" = ${nextHolderName},
        "branchId" = ${nextBranchId},
        "category" = ${nextCategory},
        "description" = ${nextDesc},
        "vendorName" = ${nextVendor},
        "invoiceNo" = ${nextInvoice},
        "vehiclePlate" = ${nextPlate},
        "paymentMethod" = ${nextMethod},
        "receiptUrls" = ${nextReceipts},
        "slipUrls" = ${nextSlips},
        "transactionDate" = ${nextTxDate},
        "status" = ${nextStatus},
        "rejectReason" = ${nextRejectReason},
        "approvedById" = ${nextApprovedById},
        "approvedByName" = ${nextApprovedByName},
        "approvedAt" = ${nextApprovedAt},
        "updatedAt" = ${now}
      WHERE "id" = ${id}
    `;

    if (shouldResubmit) {
      await prisma.activityLog.create({
        data: {
          userId: authUser.id,
          userName: authUser.name || authUser.email || "Staff",
          action: "PETTY_CASH_RESUBMIT",
          entityType: "petty_cash",
          entityId: id,
          details: `[${existing.txNumber || id}] Resubmitted rejected expense ฿${amt.toLocaleString()} (${nextHolderName}) - ${nextCategory}: ${nextDesc}`,
        },
      }).catch(() => {});
    }

    await recalculateHolderPettyCashBalances(existing.holderId);
    if (nextHolderId !== existing.holderId) {
      await recalculateHolderPettyCashBalances(nextHolderId);
    }

    // If this transaction is part of a 2-leg internal transfer (TRANSFER_OUT / TRANSFER_IN), sync amount/date/files/description to its paired leg
    if (existing.relatedTxId) {
      const pairedRows: any[] = await prisma.$queryRaw`SELECT * FROM "PettyCashTransaction" WHERE "id" = ${existing.relatedTxId} LIMIT 1`;
      const paired = pairedRows[0];
      if (paired) {
        await prisma.$executeRaw`
          UPDATE "PettyCashTransaction"
          SET
            "amount" = ${amt},
            "description" = ${nextDesc},
            "paymentMethod" = ${nextMethod},
            "receiptUrls" = ${nextReceipts},
            "slipUrls" = ${nextSlips},
            "transactionDate" = ${nextTxDate},
            "updatedAt" = ${now}
          WHERE "id" = ${paired.id}
        `;
        await recalculateHolderPettyCashBalances(paired.holderId);
      }
    }

    return { success: true };
  } catch (err: any) {
    console.error("[updatePettyCashTransactionAction] Error:", err);
    return { success: false, error: err?.message || "Failed to update petty cash transaction" };
  }
}

export async function reviewPettyCashTransactionAction(data: {
  id: string;
  action: "REVIEW" | "APPROVE" | "REJECT" | "VOID";
  reason?: string;
}): Promise<{ success: boolean; taskId?: string | null; error?: string }> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ["rider"] });
    const role = (authUser.role || "").toLowerCase();
    const isAdminOrAccounting =
      role === "admin" ||
      role === "superadmin" ||
      role === "accounting" ||
      (authUser.permissions || []).includes("approve-petty-cash");
    await ensurePettyCashTableExists();

    const existingRows: any[] = await prisma.$queryRaw`SELECT * FROM "PettyCashTransaction" WHERE "id" = ${data.id} LIMIT 1`;
    const existing = existingRows[0];
    if (!existing) return { success: false, error: "\u0E44\u0E21\u0E48\u0E1E\u0E1A\u0E23\u0E32\u0E22\u0E01\u0E32\u0E23\u0E19\u0E35\u0E49\u0E43\u0E19\u0E23\u0E30\u0E1A\u0E1A" };

    const isOwner = Boolean(
      authUser.id && (existing.createdById === authUser.id || existing.holderId === authUser.id)
    );
    const cleanReason = data.reason?.trim() || "";

    if (data.action === "VOID") {
      if (!isAdminOrAccounting && !isOwner) {
        return {
          success: false,
          error: "เฉพาะเจ้าของรายการ หรือฝ่ายบัญชี/ผู้ดูแลระบบเท่านั้นที่สามารถยกเลิกรายการ (Void) ได้",
        };
      }
      if (!cleanReason) {
        return { success: false, error: "กรุณาระบุเหตุผลในการยกเลิกรายการ (Void)" };
      }
    } else if (!isAdminOrAccounting) {
      return {
        success: false,
        error: "เฉพาะฝ่ายบัญชี (Tier 1) หรือผู้ดูแลระบบเท่านั้นที่สามารถอนุมัติหรือปฏิเสธรายการเงินสดย่อยได้",
      };
    }

    if ((data.action === "VOID" || data.action === "REJECT") && existing.replenishmentReportId) {
      return { success: false, error: "รายการนี้ได้ทำเบิกไปแล้ว ไม่สามารถยกเลิกหรือปฏิเสธได้" };
    }
    if ((data.action === "VOID" || data.action === "REJECT") && existing.relatedTxId) {
      const pairedLockRows: any[] = await prisma.$queryRaw`SELECT "replenishmentReportId" FROM "PettyCashTransaction" WHERE "id" = ${existing.relatedTxId} LIMIT 1`;
      if (pairedLockRows[0]?.replenishmentReportId) {
        return { success: false, error: "รายการคู่โอนนี้ได้ทำเบิกไปแล้ว ไม่สามารถยกเลิกหรือปฏิเสธได้" };
      }
    }

    const nextStatus =
      data.action === "REVIEW" || data.action === "APPROVE"
        ? "REVIEWED"
        : data.action === "REJECT"
          ? "REJECTED"
          : "VOID";
    if (existing.status === nextStatus) {
      return { success: false, error: `รายการนี้อยู่ในสถานะ ${nextStatus} แล้ว` };
    }
    const now = new Date();
    const actorName = authUser.name || authUser.email || "Staff";

    // Auto-create a follow-up Task when a Petty Cash transaction is REJECTED
    let createdTaskId: string | null = null;
    if (data.action === "REJECT") {
      try {
        const parseUrlList = (raw: any): string[] => {
          if (!raw) return [];
          try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed.filter((u) => typeof u === "string" && u.trim()) : [];
          } catch {
            return typeof raw === "string" && raw.trim() ? [raw.trim()] : [];
          }
        };
        const receiptList = parseUrlList(existing.receiptUrls);
        const slipList = parseUrlList(existing.slipUrls);
        const allDocUrls = [...receiptList, ...slipList];
        const taskAttachments =
          allDocUrls.length > 0
            ? allDocUrls.map((url, idx) => ({
                id: `pc_att_${Date.now()}_${idx}`,
                name: idx < receiptList.length ? `receipt-${idx + 1}` : `slip-${idx - receiptList.length + 1}`,
                url,
                type: url.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg",
                uploadedAt: now.toISOString(),
              }))
            : undefined;

        const formattedAmt = Number(existing.amount || 0).toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        const txNoLabel = existing.txNumber || existing.id;
        const taskTitle = `[Petty Cash Rejected] ${txNoLabel} ฿${formattedAmt} - ${existing.holderName || "Holder"}`;
        const taskDescription = [
          `### ⚠️ Petty Cash Expense Rejected (ปฏิเสธรายการเบิกเงินสดย่อย & คืนเงินกลับ)`,
          `- **Transaction No.:** ${txNoLabel}`,
          `- **Type / Category:** ${existing.type || "EXPENSE"} — ${existing.category || "-"}`,
          `- **Description:** ${existing.description || "-"}`,
          existing.invoiceNo ? `- **Document / Invoice No.:** ${existing.invoiceNo}` : null,
          existing.vehiclePlate ? `- **Vehicle License Plate:** ${existing.vehiclePlate}` : null,
          `- **Amount Refunded to Balance:** ฿${formattedAmt}`,
          `- **Petty Cash Holder:** ${existing.holderName || "-"} (ID: ${existing.holderId || "-"})`,
          `- **Created By:** ${existing.createdByName || existing.holderName || "Staff"}`,
          `- **Rejected By:** ${actorName}`,
          `- **Reject Reason:** ${cleanReason || "ไม่ระบุเหตุผล"}`,
          `- **Petty Cash Balance Refund:** ระบบได้คืนยอดเงิน ฿${formattedAmt} กลับเข้าวงเงินสดย่อยของ ${existing.holderName || "ผู้ถือวงเงิน"} เรียบร้อยแล้ว`,
          ``,
          `---`,
          `**Action Required (สิ่งที่ต้องดำเนินการ):**`,
          `รายการเบิกจ่ายเงินสดย่อยนี้ถูก Reject และระบบได้คืนยอดเงินกลับเข้าวงเงินคงเหลือของผู้ถือเงินสดย่อยเรียบร้อยแล้ว กรุณาตรวจสอบใบเสร็จ/เอกสารและดำเนินการแก้ไข หรืออัปเดตความคืบหน้าผ่านกล่องข้อความใน Task นี้`,
        ]
          .filter(Boolean)
          .join("\n");

        const taskRes = await createTask({
          title: taskTitle,
          description: taskDescription,
          priority: "high",
          assignedToId: existing.holderId || existing.createdById || undefined,
          assignedToName: existing.holderName || existing.createdByName || undefined,
          attachments: taskAttachments,
          createdById: authUser.id,
          createdByName: actorName,
        });

        if (taskRes.success && taskRes.data?.id) {
          createdTaskId = taskRes.data.id;
          await addTaskNote(createdTaskId, {
            text: `[Rejection Reason / เหตุผลที่ปฏิเสธรายการ]\n${cleanReason || "ไม่ระบุเหตุผล"}\n\n💰 ระบบได้คืนยอดเงิน ฿${formattedAmt} กลับเข้าวงเงินสดย่อยของ ${existing.holderName || "ผู้ถือวงเงิน"} เรียบร้อยแล้ว กรุณาตรวจสอบและอัปเดตข้อมูลที่นี่`,
            userId: authUser.id,
            userName: actorName,
          });
        }
      } catch (taskErr) {
        console.warn("[reviewPettyCashTransactionAction] Failed to auto-create task:", taskErr);
      }
    }

    const storedRejectReason =
      createdTaskId && cleanReason
        ? `${cleanReason} [Task: ${createdTaskId}]`
        : createdTaskId
          ? `Rejected [Task: ${createdTaskId}]`
          : cleanReason || null;

    await prisma.$executeRaw`
      UPDATE "PettyCashTransaction"
      SET
        "status" = ${nextStatus},
        "approvedById" = ${authUser.id},
        "approvedByName" = ${actorName},
        "approvedAt" = ${now},
        "rejectReason" = ${storedRejectReason},
        "updatedAt" = ${now}
      WHERE "id" = ${data.id}
    `;

    // Recalculate holder's running balance (automatically refunds/restores rejected expense amount back to balance)
    await recalculateHolderPettyCashBalances(existing.holderId);

    // If voiding/rejecting/approving a 2-leg transfer, sync status to the paired leg and recalculate its holder's balance
    if (existing.relatedTxId) {
      const pairedRows: any[] = await prisma.$queryRaw`SELECT * FROM "PettyCashTransaction" WHERE "id" = ${existing.relatedTxId} LIMIT 1`;
      const paired = pairedRows[0];
      if (paired) {
        await prisma.$executeRaw`
          UPDATE "PettyCashTransaction"
          SET
            "status" = ${nextStatus},
            "approvedById" = ${authUser.id},
            "approvedByName" = ${actorName},
            "approvedAt" = ${now},
            "rejectReason" = ${storedRejectReason},
            "updatedAt" = ${now}
          WHERE "id" = ${paired.id}
        `;
        await recalculateHolderPettyCashBalances(paired.holderId);
      }
    }

    await prisma.activityLog.create({
      data: {
        userId: authUser.id,
        userName: actorName,
        action: `PETTY_CASH_${nextStatus}`,
        entityType: "petty_cash",
        entityId: data.id,
        details: `[${existing.txNumber || data.id}] ${nextStatus} (฿${Number(existing.amount).toLocaleString()} - ${existing.holderName})${cleanReason ? ` เหตุผล: ${cleanReason}` : ""}${createdTaskId ? ` [Task: ${createdTaskId}]` : ""}`,
      },
    }).catch(() => {});

    return { success: true, taskId: createdTaskId };
  } catch (err: any) {
    console.error("[reviewPettyCashTransactionAction] Error:", err);
    return { success: false, error: err?.message || "Failed to review petty cash transaction" };
  }
}

export async function getPettyCashPendingApprovalCountAction(): Promise<{
  success: boolean;
  pendingTxCount: number;
  pendingReportCount: number;
  total: number;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ["rider"] });
    const role = (authUser.role || "").toLowerCase();
    const canApprove =
      role === "admin" ||
      role === "superadmin" ||
      role === "accounting" ||
      (authUser.permissions || []).includes("approve-petty-cash");
    if (!canApprove) {
      return { success: true, pendingTxCount: 0, pendingReportCount: 0, total: 0 };
    }
    await ensurePettyCashTableExists();

    const [txRes, repRes] = await Promise.all([
      prisma.$queryRaw<any[]>`SELECT COUNT(*)::int AS cnt FROM "PettyCashTransaction" WHERE "status" = 'PENDING'`,
      prisma.$queryRaw<any[]>`SELECT COUNT(*)::int AS cnt FROM "PettyCashReplenishmentReport" WHERE "status" = 'PENDING_APPROVAL'`,
    ]);

    const pendingTxCount = Number(txRes?.[0]?.cnt || 0);
    const pendingReportCount = Number(repRes?.[0]?.cnt || 0);
    return {
      success: true,
      pendingTxCount,
      pendingReportCount,
      total: pendingTxCount + pendingReportCount,
    };
  } catch {
    return { success: false, pendingTxCount: 0, pendingReportCount: 0, total: 0 };
  }
}

export async function transferPettyCashAction(data: {
  fromHolderId: string;
  fromHolderName: string;
  fromBranchId?: string | null;
  toHolderId: string;
  toHolderName: string;
  toBranchId?: string | null;
  amount: number;
  description: string;
  paymentMethod?: string | null;
  receiptUrls?: string[];
  slipUrls?: string[];
  transactionDate?: string | Date;
}): Promise<{ success: boolean; error?: string; outId?: string; inId?: string }> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ["rider"] });
    const role = (authUser.role || "").toLowerCase();
    const canTransfer = role === "admin" || role === "superadmin" || role === "accounting" || (authUser.permissions || []).includes("approve-petty-cash");
    if (!canTransfer) {
      return { success: false, error: "เฉพาะฝ่ายบัญชี (Tier 1) หรือผู้ดูแลระบบเท่านั้นที่สามารถโอนวงเงินสดย่อยได้" };
    }
    await ensurePettyCashTableExists();

    const amt = Math.round((Number(data.amount) || 0) * 100) / 100;
    if (isNaN(amt) || amt <= 0) {
      return { success: false, error: "กรุณาระบุจำนวนเงินที่มากกว่า 0" };
    }
    if (!data.fromHolderId || !data.fromHolderName) {
      return { success: false, error: "ไม่พบข้อมูลผู้โอนต้นทาง" };
    }
    if (!data.toHolderId || !data.toHolderName) {
      return { success: false, error: "กรุณาเลือกผู้รับโอนปลายทาง (หน้าร้าน / พนักงาน)" };
    }
    if (data.fromHolderId === data.toHolderId) {
      return { success: false, error: "ผู้โอนต้นทางและผู้รับปลายทางต้องไม่ใช่คนเดียวกัน" };
    }

    const now = new Date();
    const parsedTxDate = data.transactionDate ? new Date(data.transactionDate) : null;
    const txDate =
      parsedTxDate && !isNaN(parsedTxDate.getTime()) ? parsedTxDate : now;
    const outId = crypto.randomUUID();
    const inId = crypto.randomUUID();
    const { ym, seqStr } = await getNextPettyCashSeq(txDate, true);
    const outTxNo = `PC-TR-${ym}-${seqStr}-OUT`;
    const inTxNo = `PC-TR-${ym}-${seqStr}-IN`;

    const receiptJson = JSON.stringify(Array.isArray(data.receiptUrls) ? data.receiptUrls : []);
    const slipJson = JSON.stringify(Array.isArray(data.slipUrls) ? data.slipUrls : []);
    const actorName = authUser.name || authUser.email || data.fromHolderName;
    const cleanDesc = data.description.trim() || `โอนวงเงินสดย่อยให้ ${data.toHolderName}`;
    const method = data.paymentMethod || "Transfer";

    // Leg 1: TRANSFER_OUT (DEBIT from Accounting staff wallet)
    await prisma.$executeRaw`
      INSERT INTO "PettyCashTransaction" (
        "id", "txNumber", "type", "direction", "amount", "balanceBefore", "balanceAfter",
        "holderId", "holderName", "branchId", "relatedTxId", "counterpartyId", "counterpartyName",
        "category", "description", "vendorName", "invoiceNo", "paymentMethod",
        "receiptUrls", "slipUrls", "status", "transactionDate",
        "createdById", "createdByName", "approvedById", "approvedByName", "approvedAt",
        "createdAt", "updatedAt"
      ) VALUES (
        ${outId}, ${outTxNo}, 'TRANSFER_OUT', 'DEBIT', ${amt}, 0, 0,
        ${data.fromHolderId}, ${data.fromHolderName}, ${data.fromBranchId || "HQ"}, ${inId}, ${data.toHolderId}, ${data.toHolderName},
        'โอนกระจายวงเงินให้หน้าร้าน (Transfer to Store)', ${cleanDesc}, ${data.toHolderName}, null, ${method},
        ${receiptJson}, ${slipJson}, 'APPROVED', ${txDate},
        ${authUser.id}, ${actorName}, ${authUser.id}, ${actorName}, ${now},
        ${now}, ${now}
      )
    `;

    // Leg 2: TRANSFER_IN (CREDIT to Store/Branch staff wallet)
    await prisma.$executeRaw`
      INSERT INTO "PettyCashTransaction" (
        "id", "txNumber", "type", "direction", "amount", "balanceBefore", "balanceAfter",
        "holderId", "holderName", "branchId", "relatedTxId", "counterpartyId", "counterpartyName",
        "category", "description", "vendorName", "invoiceNo", "paymentMethod",
        "receiptUrls", "slipUrls", "status", "transactionDate",
        "createdById", "createdByName", "approvedById", "approvedByName", "approvedAt",
        "createdAt", "updatedAt"
      ) VALUES (
        ${inId}, ${inTxNo}, 'TRANSFER_IN', 'CREDIT', ${amt}, 0, 0,
        ${data.toHolderId}, ${data.toHolderName}, ${data.toBranchId || "HQ"}, ${outId}, ${data.fromHolderId}, ${data.fromHolderName},
        'รับโอนวงเงินจากฝ่ายบัญชี (Received from Accounting)', ${cleanDesc}, ${data.fromHolderName}, null, ${method},
        ${receiptJson}, ${slipJson}, 'APPROVED', ${txDate},
        ${authUser.id}, ${actorName}, ${authUser.id}, ${actorName}, ${now},
        ${now}, ${now}
      )
    `;

    await recalculateHolderPettyCashBalances(data.fromHolderId);
    await recalculateHolderPettyCashBalances(data.toHolderId);

    await prisma.activityLog.create({
      data: {
        userId: authUser.id,
        userName: actorName,
        action: "PETTY_CASH_TRANSFER",
        entityType: "petty_cash",
        entityId: outId,
        details: `[PC-TR-${ym}-${seqStr}] โอนวงเงินสดย่อย ฿${amt.toLocaleString()} จาก ${data.fromHolderName} -> ${data.toHolderName} (${cleanDesc})`,
      },
    }).catch(() => {});

    return { success: true, outId, inId };
  } catch (err: any) {
    console.error("[transferPettyCashAction] Error:", err);
    return { success: false, error: err?.message || "Failed to transfer petty cash" };
  }
}

export async function savePettyCashCategoriesAction(categories: string[]): Promise<{
  success: boolean;
  error?: string;
  categories?: string[];
}> {
  try {
    await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ["rider"] });
    const cleaned = Array.from(new Set((categories || []).map((c) => String(c).trim()).filter(Boolean)));
    if (cleaned.length === 0) {
      return { success: false, error: "\u0E15\u0E49\u0E2D\u0E07\u0E21\u0E35\u0E2B\u0E21\u0E27\u0E14\u0E2B\u0E21\u0E39\u0E48\u0E2D\u0E22\u0E48\u0E32\u0E07\u0E19\u0E49\u0E2D\u0E22 1 \u0E23\u0E32\u0E22\u0E01\u0E32\u0E23" };
    }
    await prisma.setting.upsert({
      where: { key: "pettyCashCategories" },
      update: { value: JSON.stringify(cleaned) },
      create: { key: "pettyCashCategories", value: JSON.stringify(cleaned) },
    });
    return { success: true, categories: cleaned };
  } catch (err: any) {
    console.error("[savePettyCashCategoriesAction] Error:", err);
    return { success: false, error: err?.message || "Failed to save categories" };
  }
}

export async function savePettyCashVehiclePlatesAction(plates: string[]): Promise<{
  success: boolean;
  error?: string;
  vehiclePlates?: string[];
}> {
  try {
    await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ["rider"] });
    const cleaned = Array.from(new Set((plates || []).map((p) => String(p).trim()).filter(Boolean)));
    await prisma.setting.upsert({
      where: { key: "pettyCashVehiclePlates" },
      update: { value: JSON.stringify(cleaned) },
      create: { key: "pettyCashVehiclePlates", value: JSON.stringify(cleaned) },
    });
    return { success: true, vehiclePlates: cleaned };
  } catch (err: any) {
    console.error("[savePettyCashVehiclePlatesAction] Error:", err);
    return { success: false, error: err?.message || "Failed to save vehicle plates" };
  }
}

const RIDER_ALLOWED_PETTY_CASH_CATEGORIES = [
  "Transport & Fuel (ค่าน้ำมัน/ทางด่วน/ค่ารถ)",
  "Maintenance & Parts (ค่าซ่อมบำรุง/อะไหล่)",
];

const FALLBACK_RIDER_MANAGER_IDS = new Set([
  "6448f2cb-2c11-46c8-99e7-559f8c52f782", // Arthid (BKK)
  "d1982383-7eeb-478c-9e0c-dc76c1536de2", // Titinan (BKK)
  "0a4ee6e7-c90f-4392-b3c6-2897d9fa16ff", // Chanokkarn (PTY)
]);

export async function saveRiderPettyCashExpenseEnabledAction(enabled: boolean): Promise<{
  success: boolean;
  error?: string;
  enabled?: boolean;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ["rider"] });
    const role = (authUser.role || "").toLowerCase();
    const canManage =
      role === "admin" ||
      role === "superadmin" ||
      role === "accounting" ||
      (authUser.permissions || []).includes("approve-petty-cash");
    if (!canManage) {
      return { success: false, error: "เฉพาะฝ่ายบัญชีหรือผู้ดูแลระบบเท่านั้นที่สามารถเปิด/ปิดฟังก์ชันนี้ได้" };
    }

    const nextVal = enabled ? "true" : "false";
    await prisma.setting.upsert({
      where: { key: "riderPettyCashExpenseEnabled" },
      update: { value: nextVal },
      create: { key: "riderPettyCashExpenseEnabled", value: nextVal },
    });

    await prisma.activityLog
      .create({
        data: {
          userId: authUser.id,
          userName: authUser.name || authUser.email || "Admin",
          action: "PETTY_CASH_TOGGLE_RIDER_EXPENSE",
          entityType: "setting",
          entityId: "riderPettyCashExpenseEnabled",
          details: `ตั้งค่าฟังก์ชันบันทึกรายจ่ายบน Rider App เป็น ${enabled ? "ON (เปิด)" : "OFF (ปิด)"}`,
        },
      })
      .catch(() => {});

    return { success: true, enabled };
  } catch (err: any) {
    console.error("[saveRiderPettyCashExpenseEnabledAction] Error:", err);
    return { success: false, error: err?.message || "Failed to update rider expense toggle" };
  }
}

async function resolveRiderPettyCashScope(effectiveRiderId: string, authUser: any) {
  const [rider, limitSetting, plateSetting, activeRiders, managerUsers] = await Promise.all([
    prisma.rider.findUnique({
      where: { id: effectiveRiderId },
      include: { branch: { select: { id: true, area: true } } },
    }),
    prisma.setting.findUnique({ where: { key: "pettyCashHolderLimits" } }),
    prisma.setting.findUnique({ where: { key: "pettyCashVehiclePlates" } }),
    prisma.rider.findMany({ where: { isActive: true }, select: { vehiclePlate: true } }),
    prisma.adminUser.findMany({
      where: { isActive: true, role: "manager" },
      select: { id: true, name: true, department: true, branchId: true, area: true },
      orderBy: { name: "asc" },
    }),
  ]);

  let holderLimits: Record<string, number> = {};
  if (limitSetting?.value) {
    try {
      const parsed = JSON.parse(limitSetting.value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        holderLimits = parsed;
      }
    } catch {}
  }
  const hasConfiguredLimits = Object.keys(holderLimits).length > 0;

  const isPattaya =
    rider?.branchId === "SHOP-MOLCJ2X8" ||
    String(rider?.branch?.area || "").toUpperCase() === "PTY" ||
    String(authUser?.area || "").toUpperCase().includes("PTY") ||
    String(authUser?.area || "").includes("SHOP-MOLCJ2X8");

  const managers = (managerUsers || [])
    .filter((m) => {
      const hasWallet = hasConfiguredLimits
        ? Object.prototype.hasOwnProperty.call(holderLimits, m.id)
        : FALLBACK_RIDER_MANAGER_IDS.has(m.id);
      if (!hasWallet) return false;
      const isPtyManager =
        m.branchId === "SHOP-MOLCJ2X8" ||
        String(m.department || "").toLowerCase() === "pty_branch_operation";
      return isPattaya ? isPtyManager : !isPtyManager;
    })
    .map((m) => ({
      id: m.id,
      name: m.name,
      branchId: isPattaya ? "SHOP-MOLCJ2X8" : "shop-head",
    }));

  const plateSet = new Set<string>();
  if (rider?.vehiclePlate && String(rider.vehiclePlate).trim()) {
    plateSet.add(String(rider.vehiclePlate).trim());
  }
  (activeRiders || []).forEach((r) => {
    if (r.vehiclePlate && String(r.vehiclePlate).trim()) {
      plateSet.add(String(r.vehiclePlate).trim());
    }
  });
  if (plateSetting?.value) {
    try {
      const parsedPlates = JSON.parse(plateSetting.value);
      if (Array.isArray(parsedPlates)) {
        parsedPlates.forEach((p: any) => {
          if (p && String(p).trim()) plateSet.add(String(p).trim());
        });
      }
    } catch {}
  }

  return {
    rider,
    area: (isPattaya ? "PTY" : "BKK") as "PTY" | "BKK",
    managers,
    vehiclePlates: Array.from(plateSet),
  };
}

export async function getRiderPettyCashContextAction(previewRiderId?: string): Promise<{
  success: boolean;
  error?: string;
  enabled: boolean;
  area: "BKK" | "PTY";
  managers: Array<{ id: string; name: string; branchId: string }>;
  categories: string[];
  vehiclePlates: string[];
  riderVehiclePlate: string;
  myExpenses: Array<{
    id: string;
    txNumber?: string | null;
    amount: number;
    holderName: string;
    category: string;
    description: string;
    vehiclePlate?: string | null;
    receiptUrls: string[];
    status: string;
    rejectReason?: string | null;
    transactionDate: string | Date;
    createdAt: string | Date;
  }>;
}> {
  try {
    const authUser = await assertServerActionAuthorized();
    await ensurePettyCashTableExists();

    const enabledSetting = await prisma.setting.findUnique({
      where: { key: "riderPettyCashExpenseEnabled" },
    });
    const enabled = enabledSetting?.value !== "false";
    if (!enabled) {
      return {
        success: true,
        enabled: false,
        area: "BKK",
        managers: [],
        categories: [...RIDER_ALLOWED_PETTY_CASH_CATEGORIES],
        vehiclePlates: [],
        riderVehiclePlate: "",
        myExpenses: [],
      };
    }

    const isRiderRole = (authUser.role || "").toLowerCase() === "rider";
    const effectiveRiderId = isRiderRole ? authUser.id : previewRiderId || authUser.id;
    const scope = await resolveRiderPettyCashScope(effectiveRiderId, authUser);

    const rows: any[] = await prisma.$queryRaw`
      SELECT "id", "txNumber", "amount", "holderName", "category", "description", "vehiclePlate", "receiptUrls", "status", "rejectReason", "transactionDate", "createdAt"
      FROM "PettyCashTransaction"
      WHERE "createdById" = ${effectiveRiderId}
        AND "type" = 'EXPENSE'
      ORDER BY "transactionDate" DESC, "createdAt" DESC
      LIMIT 50
    `;

    const myExpenses = (rows || []).map((r) => {
      let receiptUrls: string[] = [];
      try {
        if (r.receiptUrls) receiptUrls = JSON.parse(r.receiptUrls);
      } catch {}
      return {
        id: r.id,
        txNumber: r.txNumber,
        amount: Number(r.amount) || 0,
        holderName: r.holderName,
        category: r.category,
        description: r.description,
        vehiclePlate: r.vehiclePlate,
        receiptUrls: Array.isArray(receiptUrls) ? receiptUrls : [],
        status: r.status,
        rejectReason: r.rejectReason,
        transactionDate: r.transactionDate,
        createdAt: r.createdAt,
      };
    });

    return {
      success: true,
      enabled: true,
      area: scope.area,
      managers: scope.managers,
      categories: [...RIDER_ALLOWED_PETTY_CASH_CATEGORIES],
      vehiclePlates: scope.vehiclePlates,
      riderVehiclePlate: scope.rider?.vehiclePlate || "",
      myExpenses,
    };
  } catch (err: any) {
    console.error("[getRiderPettyCashContextAction] Error:", err);
    return {
      success: false,
      error: err?.message || "Failed to load rider petty cash context",
      enabled: false,
      area: "BKK",
      managers: [],
      categories: [...RIDER_ALLOWED_PETTY_CASH_CATEGORIES],
      vehiclePlates: [],
      riderVehiclePlate: "",
      myExpenses: [],
    };
  }
}

export async function createRiderPettyCashExpenseAction(data: {
  holderId: string;
  category: string;
  amount: number;
  description: string;
  vehiclePlate?: string | null;
  receiptUrls: string[];
  previewRiderId?: string;
}): Promise<{ success: boolean; error?: string; id?: string; txNumber?: string }> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true });
    await ensurePettyCashTableExists();

    const enabledSetting = await prisma.setting.findUnique({
      where: { key: "riderPettyCashExpenseEnabled" },
    });
    if (enabledSetting?.value === "false") {
      return { success: false, error: "ระบบปิดฟังก์ชันบันทึกรายจ่ายสำหรับ Rider ชั่วคราว" };
    }

    const amt = Math.round((Number(data.amount) || 0) * 100) / 100;
    if (isNaN(amt) || amt <= 0) {
      return { success: false, error: "กรุณาระบุจำนวนเงินที่มากกว่า 0" };
    }
    if (!RIDER_ALLOWED_PETTY_CASH_CATEGORIES.includes(data.category)) {
      return { success: false, error: "เลือกได้เฉพาะหมวดค่าน้ำมันหรือค่าซ่อมบำรุงเท่านั้น" };
    }
    const cleanDesc = (data.description || "").trim();
    if (!cleanDesc) {
      return { success: false, error: "กรุณาระบุรายละเอียดรายการ" };
    }
    const cleanReceipts = (Array.isArray(data.receiptUrls) ? data.receiptUrls : [])
      .map((u) => String(u || "").trim())
      .filter(Boolean);
    if (cleanReceipts.length === 0) {
      return { success: false, error: "กรุณาแนบรูปใบเสร็จอย่างน้อย 1 รูป" };
    }

    const isRiderRole = (authUser.role || "").toLowerCase() === "rider";
    const effectiveRiderId = isRiderRole ? authUser.id : data.previewRiderId || authUser.id;
    const scope = await resolveRiderPettyCashScope(effectiveRiderId, authUser);
    const targetManager = scope.managers.find((m) => m.id === data.holderId);
    if (!targetManager) {
      return { success: false, error: "ไม่พบ Manager ที่เลือกหรือไม่ได้อยู่ในโซนของท่าน" };
    }

    // Check Manager wallet balance without exposing exact balance in error message
    const balRows: any[] = await prisma.$queryRaw`
      SELECT COALESCE(SUM(CASE WHEN "direction" = 'CREDIT' THEN "amount" ELSE -"amount" END), 0) AS bal
      FROM "PettyCashTransaction"
      WHERE "holderId" = ${targetManager.id}
        AND "status" NOT IN ('REJECTED', 'VOID')
    `;
    const currentBal = Math.round((Number(balRows[0]?.bal) || 0) * 100) / 100;
    if (Math.round((currentBal - amt) * 100) / 100 < 0) {
      return {
        success: false,
        error: `ยอดเงินในกระเป๋าของ ${targetManager.name} ไม่เพียงพอ กรุณาแจ้ง ${targetManager.name} เพื่อเติมเงินก่อนบันทึก`,
      };
    }

    const now = new Date();
    const id = crypto.randomUUID();
    const { ym, seqStr } = await getNextPettyCashSeq(now, false);
    const txNumber = `PC-${ym}-${seqStr}`;
    const riderDisplayName =
      scope.rider?.nickname || scope.rider?.name || authUser.name || authUser.email || "Rider";
    const plate = (data.vehiclePlate || scope.rider?.vehiclePlate || "").trim() || null;

    await prisma.$executeRaw`
      INSERT INTO "PettyCashTransaction" (
        "id", "txNumber", "type", "direction", "amount", "balanceBefore", "balanceAfter",
        "holderId", "holderName", "branchId", "category", "description", "vendorName",
        "invoiceNo", "vehiclePlate", "paymentMethod", "receiptUrls", "slipUrls", "status", "transactionDate",
        "createdById", "createdByName", "approvedById", "approvedByName", "approvedAt",
        "createdAt", "updatedAt"
      ) VALUES (
        ${id}, ${txNumber}, 'EXPENSE', 'DEBIT', ${amt}, 0, 0,
        ${targetManager.id}, ${targetManager.name}, ${targetManager.branchId}, ${data.category}, ${cleanDesc}, null,
        null, ${plate}, 'Cash', ${JSON.stringify(cleanReceipts)}, '[]', 'PENDING', ${now},
        ${effectiveRiderId}, ${riderDisplayName}, null, null, null,
        ${now}, ${now}
      )
    `;

    await recalculateHolderPettyCashBalances(targetManager.id);

    await prisma.activityLog
      .create({
        data: {
          userId: effectiveRiderId,
          userName: riderDisplayName,
          action: "PETTY_CASH_RIDER_EXPENSE",
          entityType: "petty_cash",
          entityId: id,
          details: `[${txNumber}] Rider ${riderDisplayName} บันทึกรายจ่าย ฿${amt.toLocaleString()} (ตัดกระเป๋า ${targetManager.name}) - ${data.category}: ${cleanDesc}${plate ? ` [${plate}]` : ""}`,
        },
      })
      .catch(() => {});

    return { success: true, id, txNumber };
  } catch (err: any) {
    console.error("[createRiderPettyCashExpenseAction] Error:", err);
    return { success: false, error: err?.message || "Failed to save rider expense" };
  }
}

export async function savePettyCashHolderLimitAction(
  holderId: string,
  limitAmount: number
): Promise<{
  success: boolean;
  error?: string;
  holderLimits?: Record<string, number>;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ["rider"] });
    const role = (authUser.role || "").toLowerCase();
    const canManageLimit =
      role === "admin" ||
      role === "superadmin" ||
      role === "accounting" ||
      (authUser.permissions || []).includes("approve-petty-cash") ||
      (authUser.permissions || []).includes("petty-cash") ||
      authUser.id === holderId;
    if (!canManageLimit) {
      return { success: false, error: "คุณไม่มีสิทธิ์กำหนดงบประมาณเงินสดย่อยของกระเป๋านี้" };
    }
    if (!holderId) {
      return { success: false, error: "ไม่พบรหัสผู้ถือเงินสดย่อย" };
    }
    const cleanLimit = Math.max(0, Math.round((Number(limitAmount) || 0) * 100) / 100);

    const existing = await prisma.setting.findUnique({ where: { key: "pettyCashHolderLimits" } });
    let currentMap: Record<string, number> = {};
    if (existing?.value) {
      try {
        const parsed = JSON.parse(existing.value);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          currentMap = parsed;
        }
      } catch {}
    }
    currentMap[holderId] = cleanLimit;

    await prisma.setting.upsert({
      where: { key: "pettyCashHolderLimits" },
      update: { value: JSON.stringify(currentMap) },
      create: { key: "pettyCashHolderLimits", value: JSON.stringify(currentMap) },
    });

    return { success: true, holderLimits: currentMap };
  } catch (err: any) {
    console.error("[savePettyCashHolderLimitAction] Error:", err);
    return { success: false, error: err?.message || "Failed to save holder limit" };
  }
}

export async function submitPettyCashReplenishmentReportAction(data: {
  holderId: string;
  holderName: string;
  branchId?: string | null;
  periodStart?: string | Date | null;
  periodEnd?: string | Date | null;
  quotaLimit: number;
  currentBalanceAtSubmit: number;
  totalExpenseAmount: number;
  requestedAmount: number;
  expenseTxIds: string[];
  categorySummary: Array<{ category: string; amount: number; count: number }>;
  note?: string;
}): Promise<{ success: boolean; error?: string; report?: any }> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ["rider"] });
    await ensurePettyCashTableExists();

    if (!data.holderId || !data.holderName) {
      return { success: false, error: "ไม่พบข้อมูลผู้ขอเบิกชดเชยเงินสดย่อย" };
    }
    const txIds = Array.from(new Set((data.expenseTxIds || []).filter(Boolean)));
    if (txIds.length === 0) {
      return { success: false, error: "กรุณาเลือกรายการใช้จ่ายอย่างน้อย 1 รายการเพื่อสรุป Report ขอเบิกเงินสดย่อย" };
    }
    const reqAmt = Math.round((Number(data.requestedAmount) || 0) * 100) / 100;
    if (isNaN(reqAmt) || reqAmt <= 0) {
      return { success: false, error: "ยอดขอเบิกชดเชยต้องมากกว่า 0 บาท" };
    }

    // Only unreplenished REVIEWED expenses (or REVIEWED/APPROVED non-EXPENSE transfers/returns) may be submitted in a Replenishment Report
    const invalidTxRows: any[] = await prisma.$queryRaw`
      SELECT "id", "type", "status", "replenishmentReportId" FROM "PettyCashTransaction"
      WHERE "id" = ANY(${txIds}::text[])
        AND (
          "replenishmentReportId" IS NOT NULL
          OR ("type" = 'EXPENSE' AND "status" <> 'REVIEWED')
          OR ("type" <> 'EXPENSE' AND "status" NOT IN ('REVIEWED', 'APPROVED'))
        )
      LIMIT 1
    `;
    if (invalidTxRows.length > 0) {
      const invalid = invalidTxRows[0];
      if (invalid.replenishmentReportId) {
        return {
          success: false,
          error: "มีบางรายการใช้จ่ายถูกส่งในใบสรุป Report อื่นไปแล้ว กรุณารีเฟรชหน้าแล้วเลือกใหม่",
        };
      }
      return {
        success: false,
        error: "สามารถดึงเข้าใบขอเบิกได้เฉพาะรายการที่ผ่านการตรวจสอบจากบัญชี (REVIEWED) แล้วเท่านั้น",
      };
    }

    const now = new Date();
    const ym = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, "0")}`;
    const likePattern = `PCR-${ym}-%`;
    const existingReps: any[] = await prisma.$queryRaw`
      SELECT "reportNumber" FROM "PettyCashReplenishmentReport"
      WHERE "reportNumber" LIKE ${likePattern}
    `;
    let maxSeq = 0;
    const regex = new RegExp(`^PCR-${ym}-(\\d+)$`);
    for (const r of existingReps) {
      const m = String(r.reportNumber || "").match(regex);
      if (m) {
        const n = parseInt(m[1], 10);
        if (!isNaN(n) && n > maxSeq) maxSeq = n;
      }
    }
    const reportNumber = `PCR-${ym}-${String(maxSeq + 1).padStart(4, "0")}`;
    const id = crypto.randomUUID();
    const actorName = authUser.name || authUser.email || data.holderName;
    const pStart = data.periodStart ? new Date(data.periodStart) : null;
    const pEnd = data.periodEnd ? new Date(data.periodEnd) : null;
    const quota = Math.round((Number(data.quotaLimit) || 0) * 100) / 100;
    const curBal = Math.round((Number(data.currentBalanceAtSubmit) || 0) * 100) / 100;
    const totExp = Math.round((Number(data.totalExpenseAmount) || 0) * 100) / 100;
    const txIdsJson = JSON.stringify(txIds);
    const catSumJson = JSON.stringify(Array.isArray(data.categorySummary) ? data.categorySummary : []);
    const cleanNote = data.note?.trim() || null;

    await prisma.$executeRaw`
      INSERT INTO "PettyCashReplenishmentReport" (
        "id", "reportNumber", "holderId", "holderName", "branchId",
        "periodStart", "periodEnd", "quotaLimit", "currentBalanceAtSubmit",
        "totalExpenseAmount", "requestedAmount", "expenseTxIds", "categorySummary",
        "note", "status", "submittedById", "submittedByName", "submittedAt",
        "createdAt", "updatedAt"
      ) VALUES (
        ${id}, ${reportNumber}, ${data.holderId}, ${data.holderName}, ${data.branchId || "HQ"},
        ${pStart}, ${pEnd}, ${quota}, ${curBal},
        ${totExp}, ${reqAmt}, ${txIdsJson}, ${catSumJson},
        ${cleanNote}, 'PENDING_APPROVAL', ${authUser.id}, ${actorName}, ${now},
        ${now}, ${now}
      )
    `;

    await prisma.$executeRaw`
      UPDATE "PettyCashTransaction"
      SET "replenishmentReportId" = ${id}, "updatedAt" = ${now}
      WHERE "id" = ANY(${txIds}::text[])
    `;

    await prisma.activityLog.create({
      data: {
        userId: authUser.id,
        userName: actorName,
        action: "PETTY_CASH_REPORT_SUBMIT",
        entityType: "petty_cash_report",
        entityId: id,
        details: `[${reportNumber}] ส่งสรุป Report ขอเบิกชดเชยเงินสดย่อย ฿${reqAmt.toLocaleString()} (${txIds.length} บิล) ของ ${data.holderName}`,
      },
    }).catch(() => {});

    return {
      success: true,
      report: {
        id,
        reportNumber,
        holderId: data.holderId,
        holderName: data.holderName,
        branchId: data.branchId || "HQ",
        requestedAmount: reqAmt,
        totalExpenseAmount: totExp,
        status: "PENDING_APPROVAL",
      },
    };
  } catch (err: any) {
    console.error("[submitPettyCashReplenishmentReportAction] Error:", err);
    return { success: false, error: err?.message || "Failed to submit replenishment report" };
  }
}

export async function reviewPettyCashReplenishmentReportAction(data: {
  reportId: string;
  action: "APPROVE" | "APPROVE_AND_DISBURSE" | "REJECT";
  approvedAmount?: number;
  rejectReason?: string;
  topupSourceAccount?: string;
  sourceHolderId?: string;
  sourceHolderName?: string;
  sourceBranchId?: string | null;
  slipUrls?: string[];
  remark?: string;
  transactionDate?: string | Date;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ["rider"] });
    const role = (authUser.role || "").toLowerCase();
    const canApprove =
      role === "admin" ||
      role === "superadmin" ||
      role === "accounting" ||
      (authUser.permissions || []).includes("approve-petty-cash");
    if (!canApprove) {
      return { success: false, error: "เฉพาะฝ่ายบัญชีหรือผู้ดูแลระบบเท่านั้นที่สามารถตรวจสอบและอนุมัติ Report เงินสดย่อยได้" };
    }
    await ensurePettyCashTableExists();

    const rows: any[] = await prisma.$queryRaw`
      SELECT * FROM "PettyCashReplenishmentReport"
      WHERE "id" = ${data.reportId}
      LIMIT 1
    `;
    const rep = rows[0];
    if (!rep) {
      return { success: false, error: "ไม่พบเอกสารสรุป Report ขอเบิกเงินสดย่อยนี้" };
    }

    if (rep.status === "DISBURSED" || rep.topupTxId) {
      return {
        success: false,
        error: `เอกสารสรุป #${rep.reportNumber} ได้รับการโอนเติมเงินชดเชยเรียบร้อยแล้ว ไม่สามารถทำรายการซ้ำได้`,
      };
    }
    if (rep.status === "REJECTED" && data.action !== "REJECT") {
      return {
        success: false,
        error: `เอกสารสรุป #${rep.reportNumber} ถูกปฏิเสธไปแล้ว กรุณาให้ผู้ขอเบิกส่งใบสรุปใหม่`,
      };
    }

    let txIds: string[] = [];
    try { if (rep.expenseTxIds) txIds = JSON.parse(rep.expenseTxIds); } catch {}
    const now = new Date();
    const actorName = authUser.name || authUser.email || "Accounting";

    if (data.action === "REJECT") {
      const reason = data.rejectReason?.trim() || "ไม่ผ่านการอนุมัติจากฝ่ายบัญชี";
      await prisma.$executeRaw`
        UPDATE "PettyCashReplenishmentReport"
        SET
          "status" = 'REJECTED',
          "reviewedById" = ${authUser.id},
          "reviewedByName" = ${actorName},
          "reviewedAt" = ${now},
          "rejectReason" = ${reason},
          "updatedAt" = ${now}
        WHERE "id" = ${rep.id}
      `;
      // Unlink transactions so user can edit and re-submit a new report
      for (const txId of txIds) {
        await prisma.$executeRaw`
          UPDATE "PettyCashTransaction"
          SET "replenishmentReportId" = NULL, "updatedAt" = ${now}
          WHERE "id" = ${txId} AND "replenishmentReportId" = ${rep.id}
        `;
      }
      await prisma.activityLog.create({
        data: {
          userId: authUser.id,
          userName: actorName,
          action: "PETTY_CASH_REPORT_REJECTED",
          entityType: "petty_cash_report",
          entityId: rep.id,
          details: `[${rep.reportNumber}] ปฏิเสธ Report ขอเบิกเงินสดย่อยของ ${rep.holderName} เหตุผล: ${reason}`,
        },
      }).catch(() => {});
      return { success: true };
    }

    // 1. Promote all REVIEWED / PENDING expense transactions included in this report to APPROVED
    for (const txId of txIds) {
      await prisma.$executeRaw`
        UPDATE "PettyCashTransaction"
        SET
          "status" = 'APPROVED',
          "approvedById" = ${authUser.id},
          "approvedByName" = ${actorName},
          "approvedAt" = ${now},
          "updatedAt" = ${now}
        WHERE "id" = ${txId} AND "status" IN ('PENDING', 'REVIEWED')
      `;
    }
    await recalculateHolderPettyCashBalances(rep.holderId);

    const finalAmount =
      data.approvedAmount !== undefined && Number(data.approvedAmount) > 0
        ? Math.round(Number(data.approvedAmount) * 100) / 100
        : Number(rep.requestedAmount) || 0;

    let createdTopupTxId: string | null = null;
    let nextStatus = "APPROVED";
    const slipList = Array.isArray(data.slipUrls) ? data.slipUrls : [];
    const slipJson = JSON.stringify(slipList);
    const channel = data.topupSourceAccount || "Bank Account";

    // 2. If APPROVE_AND_DISBURSE, automatically create the Top-up / Transfer transaction
    if (data.action === "APPROVE_AND_DISBURSE" && finalAmount > 0) {
      const parsedTxDate = data.transactionDate ? new Date(data.transactionDate) : null;
      const disburseTxDate =
        parsedTxDate && !isNaN(parsedTxDate.getTime()) ? parsedTxDate : now;
      const descText =
        data.remark?.trim() ||
        `Replenishment per Approved Report #${rep.reportNumber} (${txIds.length} bills)`;

      if (channel === "Petty Cash Wallet" && data.sourceHolderId && data.sourceHolderId !== rep.holderId) {
        const trRes = await transferPettyCashAction({
          fromHolderId: data.sourceHolderId,
          fromHolderName: data.sourceHolderName || actorName,
          fromBranchId: data.sourceBranchId || "HQ",
          toHolderId: rep.holderId,
          toHolderName: rep.holderName,
          toBranchId: rep.branchId || "HQ",
          amount: finalAmount,
          description: descText,
          paymentMethod: "Transfer",
          slipUrls: slipList,
          transactionDate: disburseTxDate,
        });
        if (!trRes.success) {
          return { success: false, error: trRes.error || "อนุมัติสำเร็จ แต่โอนเงินจากกระเป๋าต้นทางไม่สำเร็จ" };
        }
        createdTopupTxId = trRes.inId || trRes.outId || null;
      } else {
        const topupRes = await createPettyCashTransactionAction({
          type: "TOPUP",
          amount: finalAmount,
          holderId: rep.holderId,
          holderName: rep.holderName,
          branchId: rep.branchId || "HQ",
          category: `Company Top-up (${channel})`,
          description: descText,
          invoiceNo: rep.reportNumber,
          paymentMethod: channel === "Cash" ? "Cash" : "Transfer",
          slipUrls: slipList,
          transactionDate: disburseTxDate,
        });
        if (!topupRes.success) {
          return { success: false, error: topupRes.error || "อนุมัติสำเร็จ แต่สร้างรายการเติมเงินไม่สำเร็จ" };
        }
        createdTopupTxId = topupRes.id || null;
      }
      nextStatus = "DISBURSED";
    }

    await prisma.$executeRaw`
      UPDATE "PettyCashReplenishmentReport"
      SET
        "status" = ${nextStatus},
        "requestedAmount" = ${finalAmount},
        "reviewedById" = ${authUser.id},
        "reviewedByName" = ${actorName},
        "reviewedAt" = ${now},
        "topupTxId" = ${createdTopupTxId},
        "topupChannel" = ${data.action === "APPROVE_AND_DISBURSE" ? channel : rep.topupChannel},
        "slipUrls" = ${slipList.length > 0 ? slipJson : rep.slipUrls},
        "updatedAt" = ${now}
      WHERE "id" = ${rep.id}
    `;

    await prisma.activityLog.create({
      data: {
        userId: authUser.id,
        userName: actorName,
        action: `PETTY_CASH_REPORT_${nextStatus}`,
        entityType: "petty_cash_report",
        entityId: rep.id,
        details: `[${rep.reportNumber}] ${nextStatus === "DISBURSED" ? "อนุมัติและโอนเติมเงินชดเชย" : "อนุมัติ Report"} ฿${finalAmount.toLocaleString()} ให้ ${rep.holderName}`,
      },
    }).catch(() => {});

    return { success: true };
  } catch (err: any) {
    console.error("[reviewPettyCashReplenishmentReportAction] Error:", err);
    return { success: false, error: err?.message || "Failed to review replenishment report" };
  }
}



// -------------------------------------------------------------
// RECURRING ORDER AUTOMATION (SETTING KEY: "recurring_orders_schedules")
// -------------------------------------------------------------
const RECURRING_ORDERS_SETTING_KEY = "recurring_orders_schedules";

export async function getRecurringSchedulesAction() {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const setting = await prisma.setting.findUnique({
      where: { key: RECURRING_ORDERS_SETTING_KEY },
    });
    let schedules: any[] = [];
    if (setting?.value) {
      try {
        const parsed = JSON.parse(setting.value);
        if (Array.isArray(parsed)) {
          schedules = parsed;
        }
      } catch (e) {
        console.error("[getRecurringSchedulesAction] Parse error:", e);
      }
    }
    return { success: true, schedules };
  } catch (err: any) {
    console.error("[getRecurringSchedulesAction] Error:", err);
    return { success: false, schedules: [], error: err?.message || "Failed to fetch recurring schedules" };
  }
}

export async function saveRecurringScheduleAction(scheduleData: any) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    if (!scheduleData || !scheduleData.customerId || !scheduleData.customerName) {
      return { success: false, error: "Customer name and customer ID are required" };
    }

    if (!Array.isArray(scheduleData.daysOfWeek) || scheduleData.daysOfWeek.length === 0) {
      return { success: false, error: "Please select at least one day of the week" };
    }

    const res = await getRecurringSchedulesAction();
    let schedules: any[] = (res.schedules as any[]) || [];

    const nowIso = new Date().toISOString();
    let targetSchedule: any;

    if (scheduleData.id) {
      const idx = schedules.findIndex((s: any) => s.id === scheduleData.id);
      if (idx >= 0) {
        targetSchedule = {
          ...schedules[idx],
          ...scheduleData,
          updatedAt: nowIso,
        };
        schedules[idx] = targetSchedule;
      } else {
        targetSchedule = {
          ...scheduleData,
          id: scheduleData.id,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: authUser.name || authUser.email,
          totalJobsCreated: 0,
        };
        schedules.unshift(targetSchedule);
      }
    } else {
      targetSchedule = {
        ...scheduleData,
        id: `REC-${Date.now()}`,
        status: scheduleData.status || "active",
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: authUser.name || authUser.email,
        totalJobsCreated: 0,
      };
      schedules.unshift(targetSchedule);
    }

    await prisma.setting.upsert({
      where: { key: RECURRING_ORDERS_SETTING_KEY },
      update: { value: JSON.stringify(schedules) },
      create: { key: RECURRING_ORDERS_SETTING_KEY, value: JSON.stringify(schedules) },
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: targetSchedule.id,
          entityType: "RECURRING_SCHEDULE",
          action: scheduleData.id ? "UPDATE_RECURRING_SCHEDULE" : "CREATE_RECURRING_SCHEDULE",
          details: `Recurring schedule for ${targetSchedule.customerName} (${targetSchedule.daysOfWeek.length} days/week)`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch (logErr) {
      console.warn("[saveRecurringScheduleAction] ActivityLog error:", logErr);
    }

    return { success: true, schedule: targetSchedule, schedules };
  } catch (err: any) {
    console.error("[saveRecurringScheduleAction] Error:", err);
    return { success: false, error: err?.message || "Failed to save recurring schedule" };
  }
}

export async function deleteRecurringScheduleAction(scheduleId: string) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    if (!scheduleId) return { success: false, error: "Schedule ID is required" };

    const res = await getRecurringSchedulesAction();
    let schedules: any[] = (res.schedules as any[]) || [];
    const target = schedules.find((s: any) => s.id === scheduleId);
    schedules = schedules.filter((s: any) => s.id !== scheduleId);

    await prisma.setting.upsert({
      where: { key: RECURRING_ORDERS_SETTING_KEY },
      update: { value: JSON.stringify(schedules) },
      create: { key: RECURRING_ORDERS_SETTING_KEY, value: JSON.stringify(schedules) },
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: scheduleId,
          entityType: "RECURRING_SCHEDULE",
          action: "DELETE_RECURRING_SCHEDULE",
          details: `Deleted recurring schedule for ${target?.customerName || scheduleId}`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    return { success: true, schedules };
  } catch (err: any) {
    console.error("[deleteRecurringScheduleAction] Error:", err);
    return { success: false, error: err?.message || "Failed to delete recurring schedule" };
  }
}

export async function toggleRecurringScheduleStatusAction(scheduleId: string, status: "active" | "paused", reason?: string, pausedUntil?: string) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const res = await getRecurringSchedulesAction();
    let schedules: any[] = (res.schedules as any[]) || [];
    const idx = schedules.findIndex((s: any) => s.id === scheduleId);
    if (idx === -1) return { success: false, error: "Schedule not found" };

    schedules[idx].status = status;
    schedules[idx].pauseReason = status === "paused" ? (reason || null) : null;
    schedules[idx].pausedUntil = status === "paused" ? (pausedUntil || null) : null;
    schedules[idx].updatedAt = new Date().toISOString();

    await prisma.setting.upsert({
      where: { key: RECURRING_ORDERS_SETTING_KEY },
      update: { value: JSON.stringify(schedules) },
      create: { key: RECURRING_ORDERS_SETTING_KEY, value: JSON.stringify(schedules) },
    });

    return { success: true, schedule: schedules[idx], schedules };
  } catch (err: any) {
    console.error("[toggleRecurringScheduleStatusAction] Error:", err);
    return { success: false, error: err?.message || "Failed to update schedule status" };
  }
}

function getBangkokCurrentDateParts() {
  const bkkNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const year = bkkNow.getUTCFullYear();
  const monthIdx = bkkNow.getUTCMonth();
  const dayNum = bkkNow.getUTCDate();
  const dayOfWeek = bkkNow.getUTCDay();
  const todayStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
  return { bkkNow, year, monthIdx, dayNum, dayOfWeek, todayStr };
}

function parseBangkokSlotBounds(ymdStr: string, slotStr: string | undefined, defaultStartHour: number): { start: Date; end?: Date } {
  let startHH = defaultStartHour;
  let startMM = 0;
  let endHH: number | null = null;
  let endMM = 0;

  if (slotStr) {
    const matches = Array.from(String(slotStr).matchAll(/(\d{1,2}):(\d{2})/g));
    if (matches.length >= 1) {
      startHH = Math.min(23, Math.max(0, parseInt(matches[0][1], 10)));
      startMM = Math.min(59, Math.max(0, parseInt(matches[0][2], 10)));
    }
    if (matches.length >= 2) {
      endHH = Math.min(23, Math.max(0, parseInt(matches[1][1], 10)));
      endMM = Math.min(59, Math.max(0, parseInt(matches[1][2], 10)));
    }
  }

  const start = new Date(`${ymdStr}T${String(startHH).padStart(2, '0')}:${String(startMM).padStart(2, '0')}:00+07:00`);
  const end =
    endHH !== null
      ? new Date(`${ymdStr}T${String(endHH).padStart(2, '0')}:${String(endMM).padStart(2, '0')}:00+07:00`)
      : undefined;
  return { start, end };
}

async function buildRecurringJobPayload(params: {
  schedule: any;
  authUser: { id: string; name?: string | null; email?: string | null; allowedBranchIds: string[] | 'ALL' };
  source: 'recurring_automation' | 'recurring_manual_trigger';
  clientRequestId: string;
}) {
  const { schedule, authUser, source, clientRequestId } = params;
  const { year, monthIdx, dayNum, todayStr } = getBangkokCurrentDateParts();

  const pickupSlot = parseBangkokSlotBounds(todayStr, schedule.timeSlot, 9);
  const turnaroundDays =
    schedule.deliveryDaysOffset !== undefined &&
    schedule.deliveryDaysOffset !== null &&
    !isNaN(Number(schedule.deliveryDaysOffset))
      ? Math.max(0, Number(schedule.deliveryDaysOffset))
      : 1;
  const delivUtc = new Date(Date.UTC(year, monthIdx, dayNum + turnaroundDays));
  const delivYmd = `${delivUtc.getUTCFullYear()}-${String(delivUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(delivUtc.getUTCDate()).padStart(2, '0')}`;
  const deliverySlot = parseBangkokSlotBounds(delivYmd, schedule.deliveryTimeSlot, 17);

  const [customer, latestCustomerJob, shopRows, vatSettingRows] = await Promise.all([
    schedule.customerId
      ? prisma.customer.findUnique({
          where: { id: schedule.customerId },
          include: {
            addresses: {
              orderBy: [{ isPrimary: 'desc' }, { updatedAt: 'desc' }],
              take: 1,
            },
          },
        })
      : Promise.resolve(null),
    schedule.customerId
      ? prisma.job.findFirst({
          where: { customerId: schedule.customerId, status: { not: 'cancel' } },
          orderBy: { createdAt: 'desc' },
          select: {
            branchId: true,
            pickupLocation: true,
            dropoffLocation: true,
            pickupLat: true,
            pickupLng: true,
            dropoffLat: true,
            dropoffLng: true,
            distance: true,
            fee: true,
          },
        })
      : Promise.resolve(null),
    prisma.shopLocation.findMany({ select: { id: true } }),
    prisma.setting.findMany({ where: { key: { in: ['vatType', 'vatRate'] } } }),
  ]);

  const validShopIds = new Set(shopRows.map((s) => s.id));
  let resolvedBranchId: string | null = null;
  if (schedule.branchId && validShopIds.has(schedule.branchId)) {
    resolvedBranchId = schedule.branchId;
  } else if (latestCustomerJob?.branchId && validShopIds.has(latestCustomerJob.branchId)) {
    resolvedBranchId = latestCustomerJob.branchId;
  } else if (authUser.allowedBranchIds !== 'ALL' && authUser.allowedBranchIds.length > 0) {
    const allowedValid = authUser.allowedBranchIds.find((id) => validShopIds.has(id));
    resolvedBranchId = allowedValid || null;
  } else if (validShopIds.has('shop-head')) {
    resolvedBranchId = 'shop-head';
  } else {
    resolvedBranchId = shopRows[0]?.id || null;
  }

  const primaryAddr = customer?.addresses?.[0];
  const baseAddress = String(
    schedule.address ||
      customer?.defaultAddress ||
      primaryAddr?.address ||
      latestCustomerJob?.pickupLocation ||
      ''
  ).trim();
  const roomNo = String(
    schedule.roomNo ||
      customer?.roomNo ||
      primaryAddr?.roomNumber ||
      ''
  ).trim();

  let pickupLocation = baseAddress;
  if (roomNo && !/\b(room|ห้อง|#)\s*\w+/i.test(pickupLocation)) {
    pickupLocation = pickupLocation ? `${pickupLocation} (Room ${roomNo})` : `Room ${roomNo}`;
  }
  if (!pickupLocation) {
    pickupLocation = '-';
  }
  const dropoffLocation =
    !schedule.address && latestCustomerJob?.dropoffLocation
      ? latestCustomerJob.dropoffLocation
      : pickupLocation;

  const pickupLat = customer?.defaultLat ?? primaryAddr?.latitude ?? latestCustomerJob?.pickupLat ?? 0;
  const pickupLng = customer?.defaultLng ?? primaryAddr?.longitude ?? latestCustomerJob?.pickupLng ?? 0;
  const dropoffLat = customer?.defaultLat ?? primaryAddr?.latitude ?? latestCustomerJob?.dropoffLat ?? pickupLat;
  const dropoffLng = customer?.defaultLng ?? primaryAddr?.longitude ?? latestCustomerJob?.dropoffLng ?? pickupLng;

  const sysVatType = vatSettingRows.find((s) => s.key === 'vatType')?.value || 'none';
  const sysVatRate = parseFloat(vatSettingRows.find((s) => s.key === 'vatRate')?.value || '7') || 7;
  const custVatType = (customer as any)?.vatType;
  const resolvedVatType =
    custVatType && custVatType !== 'default' ? String(custVatType).toLowerCase() : String(sysVatType).toLowerCase();
  const vatSuffix =
    resolvedVatType && resolvedVatType !== 'none'
      ? ` | VAT: ${resolvedVatType} (${sysVatRate}%)`
      : '';

  const isCustFreeDelivery = Boolean((customer as any)?.isCorporate && (customer as any)?.isFreeDelivery);
  const custFixedDeliveryFee =
    !isCustFreeDelivery &&
    Boolean((customer as any)?.isCorporate) &&
    (customer as any)?.corporateDeliveryFee != null &&
    !Number.isNaN(Number((customer as any).corporateDeliveryFee)) &&
    Number((customer as any).corporateDeliveryFee) >= 0
      ? Number((customer as any).corporateDeliveryFee)
      : null;
  const freeDeliverySuffix = isCustFreeDelivery ? ' | Free Delivery' : '';
  const specialNotes = schedule.specialInstructions ? ` [Notes: ${schedule.specialInstructions}]` : '';
  const remarkPrefix =
    source === 'recurring_manual_trigger'
      ? `[Manual Trigger: Recurring Order] ${schedule.frequencyType === 'weekly' ? 'Weekly' : 'Multi-day'}`
      : `[Auto-Recurring Order] ${schedule.frequencyType === 'weekly' ? 'Weekly pickup' : 'Multi-day pickup'}`;
  const jobRemark = `${remarkPrefix}${specialNotes}${vatSuffix}${freeDeliverySuffix}`;

  const defaultServiceItems =
    Array.isArray(schedule.defaultItems) && schedule.defaultItems.length > 0
      ? schedule.defaultItems
      : [
          {
            serviceId: `S-${schedule.serviceType || 'KILO'}`,
            name: schedule.serviceSummary || `${schedule.serviceType || 'KILO'} Service`,
            category: schedule.serviceType || 'KILO',
            price: 0,
            quantity: 1,
            unit: schedule.serviceType === 'KILO' ? 'kg' : 'pcs',
          },
        ];

  const mappedServiceType =
    String(schedule.serviceType || 'KILO').toUpperCase() === 'DRY_CLEAN'
      ? 'dry_clean'
      : String(schedule.serviceType || 'KILO').toUpperCase() === 'IRON'
        ? 'iron_only'
        : 'wash_fold';

  return {
    todayStr,
    pickupDate: pickupSlot.start,
    payload: {
      customerName: schedule.customerName || customer?.name || '',
      customerPhone: schedule.customerPhone || customer?.phone || '',
      customerId: schedule.customerId,
      pickupLocation,
      dropoffLocation,
      pickupCoords: { lat: pickupLat, lng: pickupLng },
      dropoffCoords: { lat: dropoffLat, lng: dropoffLng },
      distance: latestCustomerJob?.distance ?? 0,
      fee: isCustFreeDelivery ? 0 : (custFixedDeliveryFee !== null ? custFixedDeliveryFee : (latestCustomerJob?.fee ?? 0)),
      branchId: resolvedBranchId,
      brand: schedule.brand || customer?.brand || 'that_laundry_shop',
      type: 'full_service',
      status: 'pending',
      serviceType: mappedServiceType,
      scheduledAt: pickupSlot.start,
      pickupScheduledAt: pickupSlot.start,
      pickupScheduledEndAt: pickupSlot.end,
      deliveryScheduledAt: deliverySlot.start,
      deliveryScheduledEndAt: deliverySlot.end,
      items: defaultServiceItems,
      remark: jobRemark,
      source,
      createdBy:
        source === 'recurring_automation'
          ? 'System (Auto-Recurring)'
          : (authUser.name || authUser.email || 'System'),
      legs: {
        pickupOutbound: { scheduledAt: pickupSlot.start, status: 'pending' },
        pickupInbound: { scheduledAt: pickupSlot.start, status: 'pending' },
        deliveryOutbound: { scheduledAt: deliverySlot.start, status: 'pending' },
        deliveryInbound: { scheduledAt: deliverySlot.start, status: 'pending' },
      },
      clientRequestId,
    },
  };
}

let activeRecurringAutomationPromise: Promise<any> | null = null;

export async function runRecurringOrdersAutomationAction() {
  const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });

  // Deduplicate concurrent calls from multiple open staff browsers
  if (activeRecurringAutomationPromise) {
    return activeRecurringAutomationPromise;
  }

  activeRecurringAutomationPromise = (async () => {
    try {
      const res = await getRecurringSchedulesAction();
      const schedules: any[] = (res.schedules as any[]) || [];

      const { bkkNow, dayOfWeek: todayDayOfWeek, todayStr } = getBangkokCurrentDateParts();

      const dueSchedules = schedules.filter((s: any) => {
        if (s.status !== "active") return false;
        if (s.pausedUntil && new Date(s.pausedUntil) > bkkNow) return false;
        if (!Array.isArray(s.daysOfWeek) || !s.daysOfWeek.includes(todayDayOfWeek)) return false;
        if (s.lastGeneratedDate === todayStr) return false; // Already created today!
        return true;
      });

      if (dueSchedules.length === 0) {
        return { success: true, generatedCount: 0, message: "No recurring orders due for today or all already generated." };
      }

      const generatedJobs: any[] = [];

      for (const schedule of dueSchedules) {
        try {
          const { pickupDate, payload } = await buildRecurringJobPayload({
            schedule,
            authUser,
            source: 'recurring_automation',
            clientRequestId: `REC_AUTO_${schedule.id}_${todayStr}`,
          });

          const createdJob = await addJobAction(payload);
          if (createdJob && createdJob.id) {
            schedule.lastGeneratedDate = todayStr;
            schedule.lastJobId = createdJob.id;
            schedule.totalJobsCreated = (schedule.totalJobsCreated || 0) + 1;
            generatedJobs.push({
              scheduleId: schedule.id,
              customerName: schedule.customerName,
              jobId: createdJob.id,
              pickupDate: pickupDate.toISOString(),
            });
          }
        } catch (jobErr: any) {
          console.error(`[runRecurringOrdersAutomationAction] Error creating job for schedule ${schedule.id}:`, jobErr);
        }
      }

      // Save updated schedule timestamps
      if (generatedJobs.length > 0) {
        await prisma.setting.upsert({
          where: { key: RECURRING_ORDERS_SETTING_KEY },
          update: { value: JSON.stringify(schedules) },
          create: { key: RECURRING_ORDERS_SETTING_KEY, value: JSON.stringify(schedules) },
        });

        try {
          await prisma.activityLog.create({
            data: {
              entityId: "RECURRING_AUTOMATION",
              entityType: "AUTOMATION",
              action: "AUTO_GENERATE_RECURRING_ORDERS",
              details: `Auto-generated ${generatedJobs.length} recurring orders for today (${todayStr}) (triggered via background check)`,
              userId: "SYSTEM_AUTO_RECURRING",
              userName: "System (Auto-Recurring)",
            },
          });
        } catch {}
      }

      return {
        success: true,
        generatedCount: generatedJobs.length,
        generatedJobs,
        schedules,
      };
    } catch (err: any) {
      console.error("[runRecurringOrdersAutomationAction] Error:", err);
      return { success: false, error: err?.message || "Failed to execute recurring orders automation" };
    } finally {
      activeRecurringAutomationPromise = null;
    }
  })();

  return activeRecurringAutomationPromise;
}

export async function triggerRecurringOrderNowAction(scheduleId: string) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const res = await getRecurringSchedulesAction();
    const schedules: any[] = (res.schedules as any[]) || [];
    const schedule = schedules.find((s: any) => s.id === scheduleId);
    if (!schedule) return { success: false, error: "Schedule not found" };

    const { todayStr, payload } = await buildRecurringJobPayload({
      schedule,
      authUser,
      source: 'recurring_manual_trigger',
      clientRequestId: `REC_MANUAL_${schedule.id}_${Date.now()}`,
    });

    const createdJob = await addJobAction(payload);

    // Update schedule
    schedule.lastGeneratedDate = todayStr;
    schedule.lastJobId = createdJob.id;
    schedule.totalJobsCreated = (schedule.totalJobsCreated || 0) + 1;

    await prisma.setting.upsert({
      where: { key: RECURRING_ORDERS_SETTING_KEY },
      update: { value: JSON.stringify(schedules) },
      create: { key: RECURRING_ORDERS_SETTING_KEY, value: JSON.stringify(schedules) },
    });

    return { success: true, job: createdJob, schedule };
  } catch (err: any) {
    console.error("[triggerRecurringOrderNowAction] Error:", err);
    return { success: false, error: err?.message || "Failed to trigger recurring order" };
  }
}

// ==========================================
// CHEMICALS & LAUNDRY SUPPLIES ORDERS
// ==========================================
const SUPPLY_ORDERS_SETTING_KEY = "TLS_SUPPLY_ORDERS_V1";
const SUPPLY_PERMISSIONS_SETTING_KEY = "TLS_SUPPLY_PERMISSIONS_V1";

async function getResolvedSupplyPermsForUser(authUser: { role?: string | null }) {
  const { normalizeSupplyPermissionsMap, resolveSupplyPermissionsForUser } = await import('@/types/supply-order');
  let rawMap: any = null;
  try {
    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_PERMISSIONS_SETTING_KEY },
    });
    if (setting?.value) {
      rawMap = JSON.parse(setting.value);
    }
  } catch {}
  const permissionsMap = normalizeSupplyPermissionsMap(rawMap);
  const perms = resolveSupplyPermissionsForUser(authUser, permissionsMap);
  return { perms, permissionsMap };
}

export async function getSupplyPermissionsAction() {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const { normalizeSupplyPermissionsMap } = await import('@/types/supply-order');
    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_PERMISSIONS_SETTING_KEY },
    });
    let rawMap: any = null;
    if (setting?.value) {
      try {
        rawMap = JSON.parse(setting.value);
      } catch {
        rawMap = null;
      }
    }
    const permissions = normalizeSupplyPermissionsMap(rawMap);
    return { success: true, permissions };
  } catch (err: any) {
    console.error("[getSupplyPermissionsAction] Error:", err);
    const { DEFAULT_SUPPLY_ROLE_PERMISSIONS } = await import('@/types/supply-order');
    return {
      success: false,
      error: err?.message || "Failed to load supply permissions",
      permissions: DEFAULT_SUPPLY_ROLE_PERMISSIONS,
    };
  }
}

export async function saveSupplyPermissionsAction(permissionsInput: Record<string, any>) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
    const { normalizeSupplyPermissionsMap } = await import('@/types/supply-order');
    const normalized = normalizeSupplyPermissionsMap(permissionsInput);

    await prisma.setting.upsert({
      where: { key: SUPPLY_PERMISSIONS_SETTING_KEY },
      update: { value: JSON.stringify(normalized) },
      create: { key: SUPPLY_PERMISSIONS_SETTING_KEY, value: JSON.stringify(normalized) },
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: SUPPLY_PERMISSIONS_SETTING_KEY,
          entityType: "SUPPLY_PERMISSIONS",
          action: "UPDATE_SUPPLY_PERMISSIONS",
          details: `Updated Order Supplies role permissions matrix by ${authUser.name || authUser.email}`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    return { success: true, permissions: normalized };
  } catch (err: any) {
    console.error("[saveSupplyPermissionsAction] Error:", err);
    return { success: false, error: err?.message || "Failed to save supply permissions" };
  }
}

export async function getSupplyOrdersAction(filterBranchId?: string) {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_ORDERS_SETTING_KEY },
    });

    let orders: any[] = [];
    if (setting?.value) {
      try {
        orders = JSON.parse(setting.value);
      } catch {
        orders = [];
      }
    }

    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    const canViewAllBranches = isAdmin || perms.canProcessOrder;
    
    // Strict Outlet Isolation:
    // Non-admin/non-processor staff can strictly ONLY view orders belonging to their assigned outlet (branchId)
    // or orders they personally created.
    if (!canViewAllBranches) {
      const staffBranchId = authUser.branchId;
      if (!staffBranchId) {
        orders = orders.filter((o: any) => o.requesterId === authUser.id);
      } else {
        orders = orders.filter((o: any) => o.branchId === staffBranchId || o.requesterId === authUser.id);
      }
    } else if (filterBranchId && filterBranchId !== 'all') {
      orders = orders.filter((o: any) => o.branchId === filterBranchId);
    }

    orders.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return { success: true, orders };
  } catch (err: any) {
    console.error("[getSupplyOrdersAction] Error:", err);
    return { success: false, error: err?.message || "Failed to load supply orders", orders: [] };
  }
}

export async function createSupplyOrderAction(input: {
  branchId: string;
  branchName: string;
  priority: 'normal' | 'urgent' | 'critical';
  neededByDate?: string;
  items: any[];
  notes?: string;
}) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });

    if (!input.items || input.items.length === 0) {
      return { success: false, error: "Please select at least one item to order." };
    }

    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);

    if (!isAdmin && !perms.canMakeOrder && !perms.canRequestOrder) {
      return {
        success: false,
        error: "Permission Denied: Your role does not have permission to Make Order or Request Order.",
      };
    }

    const hasCatalogItems = input.items.some((it: any) => Boolean(it.catalogItemId));
    const hasCustomItems = input.items.some((it: any) => !it.catalogItemId);

    if (!isAdmin && hasCatalogItems && !perms.canMakeOrder) {
      return {
        success: false,
        error: "Permission Denied: Your role does not have 'Make Order' permission for catalog items.",
      };
    }
    if (!isAdmin && hasCustomItems && !perms.canRequestOrder) {
      return {
        success: false,
        error: "Permission Denied: Your role does not have 'Request Order' permission for custom items.",
      };
    }

    let targetBranchId = input.branchId;
    let targetBranchName = input.branchName;

    // Strict Outlet Isolation:
    // Non-admin staff can strictly ONLY make orders for their assigned outlet (unless they also have canProcessOrder or have no branchId restriction).
    if (!isAdmin && !perms.canProcessOrder) {
      if (!authUser.branchId) {
        return {
          success: false,
          error: "Permission Denied: Your staff account is not assigned to an outlet. You can only place orders for your assigned outlet.",
        };
      }

      // Enforce the user's assigned outlet, overriding any arbitrary branchId submitted
      targetBranchId = authUser.branchId;

      try {
        const staffShop = await prisma.shopLocation.findUnique({
          where: { id: targetBranchId },
          select: { name: true },
        });
        if (staffShop?.name) {
          targetBranchName = staffShop.name;
        }
      } catch (err) {
        console.warn("[createSupplyOrderAction] Could not fetch shop name for branch:", targetBranchId);
      }
    }

    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_ORDERS_SETTING_KEY },
    });

    let orders: any[] = [];
    if (setting?.value) {
      try {
        orders = JSON.parse(setting.value);
      } catch {
        orders = [];
      }
    }

    const nowBkk = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
    const yearMonth = `${nowBkk.getFullYear()}${String(nowBkk.getMonth() + 1).padStart(2, '0')}`;
    const seq = String(orders.length + 1).padStart(4, '0');
    const orderNumber = `SUP-${yearMonth}-${seq}`;
    const id = `order_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    const totalItemsCount = input.items.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 1), 0);
    const totalEstimatedCost = input.items.reduce((sum: number, it: any) => {
      const price = Number(it.estimatedPrice) || 0;
      const qty = Number(it.quantity) || 1;
      return sum + (price * qty);
    }, 0);

    const newOrder = {
      id,
      orderNumber,
      branchId: targetBranchId,
      branchName: targetBranchName,
      requesterId: authUser.id,
      requesterName: authUser.name || authUser.email?.split('@')[0] || "Staff",
      requesterEmail: authUser.email,
      requesterRole: authUser.role,
      priority: input.priority || "normal",
      neededByDate: input.neededByDate || "",
      items: input.items,
      totalItemsCount,
      totalEstimatedCost,
      notes: input.notes || "",
      status: "pending",
      createdAt: nowBkk.toISOString(),
      updatedAt: nowBkk.toISOString(),
    };

    orders.unshift(newOrder);

    await prisma.setting.upsert({
      where: { key: SUPPLY_ORDERS_SETTING_KEY },
      update: { value: JSON.stringify(orders) },
      create: { key: SUPPLY_ORDERS_SETTING_KEY, value: JSON.stringify(orders) },
    });

    // If storefront employee reported currentStockOnHand on ordered items, sync branch stock, log usage movements, and snapshot monthly record
    const itemsWithStockCount = (input.items || []).filter(
      (it: any) => it.catalogItemId && it.currentStockOnHand !== undefined && it.currentStockOnHand !== null
    );
    if (itemsWithStockCount.length > 0 && targetBranchId) {
      try {
        const [stockSet, movSet, catSet] = await Promise.all([
          prisma.setting.findUnique({ where: { key: "TLS_SUPPLY_BRANCH_STOCK_V1" } }),
          prisma.setting.findUnique({ where: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1" } }),
          prisma.setting.findUnique({ where: { key: "TLS_SUPPLY_CATALOG_V1" } }),
        ]);
        let stockList: any[] = [];
        let movements: any[] = [];
        let catalogItems: any[] = [];
        try { if (stockSet?.value) stockList = JSON.parse(stockSet.value); } catch {}
        try { if (movSet?.value) movements = JSON.parse(movSet.value); } catch {}
        try { if (catSet?.value) catalogItems = JSON.parse(catSet.value); } catch {}
        if (!catalogItems.length) {
          const { DEFAULT_SUPPLY_CATALOG } = await import('@/types/supply-order');
          catalogItems = DEFAULT_SUPPLY_CATALOG;
        }

        const nowIso = nowBkk.toISOString();
        let movementsChanged = false;

        catalogItems.forEach((catItem: any, catIdx: number) => {
          const orderedItem = itemsWithStockCount.find((it: any) => it.catalogItemId === catItem.id);
          if (!orderedItem) return;
          const reportedQty = Math.max(0, Number(orderedItem.currentStockOnHand) || 0);
          const sIdx = stockList.findIndex(
            (s: any) => s.branchId === targetBranchId && s.catalogItemId === catItem.id
          );
          const defaultInitialQty = catItem.popular ? (catIdx % 3 === 0 ? 1 : 5) : 3;
          const prevQty = sIdx >= 0 ? Number(stockList[sIdx].quantity) || 0 : defaultInitialQty;
          const minStock = sIdx >= 0 ? Number(stockList[sIdx].minStock ?? 2) : 2;
          const delta = reportedQty - prevQty;

          const entry = {
            branchId: targetBranchId,
            catalogItemId: catItem.id,
            quantity: reportedQty,
            minStock,
            updatedAt: nowIso,
            updatedBy: authUser.name || authUser.email || 'Staff',
            lastNote: `Storefront stock count when ordering ${orderNumber} (On-hand: ${reportedQty}, Ordered: +${orderedItem.quantity})`,
          };
          if (sIdx >= 0) stockList[sIdx] = entry;
          else stockList.push(entry);

          if (delta !== 0) {
            const unitPrice = Number(catItem.estimatedPrice || orderedItem.estimatedPrice) || 0;
            movements.unshift({
              id: `mov_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
              branchId: targetBranchId,
              branchName: targetBranchName,
              catalogItemId: catItem.id,
              itemName: catItem.name || orderedItem.name,
              itemNameTh: catItem.nameTh || orderedItem.nameTh || catItem.name,
              category: catItem.category || orderedItem.category || 'chemical',
              unit: catItem.defaultUnit || orderedItem.unit || 'Unit',
              unitPrice,
              type: delta < 0 ? 'usage' : 'audit_adjust',
              deltaQty: delta,
              previousQty: prevQty,
              newQty: reportedQty,
              estimatedCostImpact: Math.abs(delta) * unitPrice,
              note:
                delta < 0
                  ? `อัปเดตยอดคงเหลือหน้าร้านตอนสั่งเบิก ${orderNumber} (ใช้ไป ${Math.abs(delta)} หน่วย, เหลือ ${reportedQty})`
                  : `ปรับยอดคงเหลือหน้าร้านตอนสั่งเบิก ${orderNumber} (+${delta} หน่วย, เหลือ ${reportedQty})`,
              orderNumber,
              userId: authUser.id,
              userName: authUser.name || authUser.email || 'Staff',
              createdAt: nowIso,
            });
            movementsChanged = true;
          }
        });

        if (movements.length > 2000) movements = movements.slice(0, 2000);

        await Promise.all([
          prisma.setting.upsert({
            where: { key: "TLS_SUPPLY_BRANCH_STOCK_V1" },
            update: { value: JSON.stringify(stockList) },
            create: { key: "TLS_SUPPLY_BRANCH_STOCK_V1", value: JSON.stringify(stockList) },
          }),
          movementsChanged
            ? prisma.setting.upsert({
                where: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1" },
                update: { value: JSON.stringify(movements) },
                create: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1", value: JSON.stringify(movements) },
              })
            : Promise.resolve(),
        ]);

        // Also update the monthly historical record snapshot for this branch & month
        const monthKey = `${nowBkk.getFullYear()}-${String(nowBkk.getMonth() + 1).padStart(2, '0')}`;
        await upsertMonthlyBranchSupplySnapshotInternal({
          monthKey,
          branchId: targetBranchId,
          branchName: targetBranchName,
          submittedById: authUser.id,
          submittedByName: authUser.name || authUser.email || 'Staff',
          linkedOrderId: id,
          linkedOrderNumber: orderNumber,
          notes: `Updated storefront stock balance & placed top-up order ${orderNumber}`,
        });
      } catch (e) {
        console.error("[createSupplyOrderAction] Stock/Monthly snapshot sync error:", e);
      }
    }

    try {
      await prisma.activityLog.create({
        data: {
          entityId: id,
          entityType: "SUPPLY_ORDER",
          action: "CREATE_SUPPLY_ORDER",
          details: `Supply order ${orderNumber} created for branch ${targetBranchName} (${input.items.length} items, est. ฿${totalEstimatedCost})`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    try {
      const adminUsers = await prisma.adminUser.findMany({
        where: { role: 'admin' },
        select: { id: true }
      });
      if (adminUsers.length > 0) {
        await prisma.notification.createMany({
          data: adminUsers.map(adm => ({
            userId: adm.id,
            title: `New Supply Order: ${orderNumber}`,
            message: `${authUser.name || authUser.email} requested ${totalItemsCount} item(s) for ${targetBranchName}`,
            type: "note",
          }))
        });
      }
    } catch {}

    return { success: true, order: newOrder, orders };
  } catch (err: any) {
    console.error("[createSupplyOrderAction] Error:", err);
    return { success: false, error: err?.message || "Failed to submit supply order" };
  }
}

export async function updateSupplyOrderStatusAction(
  orderId: string,
  status: 'pending' | 'approved' | 'processing' | 'dispatched' | 'completed' | 'cancelled',
  updates?: {
    adminNotes?: string;
    vendorName?: string;
    vendorPoNumber?: string;
    trackingNumber?: string;
    estimatedDeliveryDate?: string;
    deliveryNoteNumber?: string;
    receiptImageUrls?: string[];
    receivedNotes?: string;
    pettyCashTxId?: string;
    telegramSentAt?: string;
    receivedItems?: {
      id: string;
      receivedQuantity: number;
      actualUnitPrice?: number;
      receiveNote?: string;
    }[];
  }
) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_ORDERS_SETTING_KEY },
    });

    let orders: any[] = [];
    if (setting?.value) {
      try {
        orders = JSON.parse(setting.value);
      } catch {
        orders = [];
      }
    }

    const orderIdx = orders.findIndex((o: any) => o.id === orderId);
    if (orderIdx === -1) {
      return { success: false, error: "Supply order not found" };
    }

    const order = orders[orderIdx];
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    const canProcess = isAdmin || perms.canProcessOrder;
    const isSameBranchOrRequester =
      order.requesterId === authUser.id ||
      (authUser.branchId && order.branchId === authUser.branchId);

    if (!canProcess) {
      const canBranchCancel = status === 'cancelled' && isSameBranchOrRequester && order.status === 'pending';
      const canBranchReceive = status === 'completed' && isSameBranchOrRequester;
      const canBranchUpdateMeta = status === order.status && isSameBranchOrRequester;
      if (!canBranchCancel && !canBranchReceive && !canBranchUpdateMeta) {
        return { success: false, error: "Only authorized Order Processors (e.g. Admin / CSO) or the destination branch can update this order." };
      }
    }

    const nowBkk = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
    const nowIso = nowBkk.toISOString();

    const prevStatus = order.status;
    order.status = status;
    order.updatedAt = nowIso;

    if (updates?.adminNotes !== undefined) order.adminNotes = updates.adminNotes;
    if (updates?.vendorName !== undefined) order.vendorName = updates.vendorName;
    if (updates?.vendorPoNumber !== undefined) order.vendorPoNumber = updates.vendorPoNumber;
    if (updates?.trackingNumber !== undefined) order.trackingNumber = updates.trackingNumber;
    if (updates?.estimatedDeliveryDate !== undefined) order.estimatedDeliveryDate = updates.estimatedDeliveryDate;
    if (updates?.deliveryNoteNumber !== undefined) order.deliveryNoteNumber = updates.deliveryNoteNumber;
    if (updates?.receiptImageUrls !== undefined) order.receiptImageUrls = updates.receiptImageUrls;
    if (updates?.receivedNotes !== undefined) order.receivedNotes = updates.receivedNotes;
    if (updates?.pettyCashTxId !== undefined) order.pettyCashTxId = updates.pettyCashTxId;
    if (updates?.telegramSentAt !== undefined) order.telegramSentAt = updates.telegramSentAt;

    if (Array.isArray(updates?.receivedItems) && updates.receivedItems.length > 0) {
      const recMap = new Map(updates.receivedItems.map((r) => [r.id, r]));
      order.items = (order.items || []).map((it: any) => {
        const matched = recMap.get(it.id) || (it.catalogItemId ? recMap.get(it.catalogItemId) : undefined);
        if (!matched) return it;
        return {
          ...it,
          receivedQuantity: Math.max(0, Number(matched.receivedQuantity) || 0),
          actualUnitPrice:
            matched.actualUnitPrice !== undefined
              ? Math.max(0, Number(matched.actualUnitPrice) || 0)
              : it.actualUnitPrice ?? it.estimatedPrice,
          receiveNote: matched.receiveNote !== undefined ? matched.receiveNote : it.receiveNote,
        };
      });
      order.actualTotalCost = (order.items || []).reduce((sum: number, it: any) => {
        const q = it.receivedQuantity !== undefined ? Number(it.receivedQuantity) : Number(it.quantity) || 0;
        const p = it.actualUnitPrice !== undefined ? Number(it.actualUnitPrice) : Number(it.estimatedPrice) || 0;
        return sum + q * p;
      }, 0);
    }

    if (status === 'processing' || status === 'approved') {
      order.processedBy = authUser.id;
      order.processedByName = authUser.name || authUser.email;
      order.processedAt = nowIso;
    } else if (status === 'dispatched') {
      order.dispatchedAt = nowIso;
    } else if (status === 'completed') {
      order.completedAt = nowIso;
      order.receivedByName = authUser.name || authUser.email || 'Branch Staff';
    }

    // Auto-increment Branch Stock when order transitions to 'completed' for the first time
    if (status === 'completed' && prevStatus !== 'completed' && !order.stockAdded && order.branchId) {
      try {
        const stockSetting = await prisma.setting.findUnique({
          where: { key: "TLS_SUPPLY_BRANCH_STOCK_V1" },
        });
        let stockList: any[] = [];
        if (stockSetting?.value) {
          try {
            stockList = JSON.parse(stockSetting.value);
          } catch {
            stockList = [];
          }
        }

        const movSetting = await prisma.setting.findUnique({
          where: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1" },
        });
        let movements: any[] = [];
        if (movSetting?.value) {
          try {
            movements = JSON.parse(movSetting.value);
          } catch {
            movements = [];
          }
        }

        for (const it of order.items || []) {
          const catalogId = it.catalogItemId || it.id;
          if (!catalogId) continue;
          const qtyToAdd = Math.max(
            0,
            it.receivedQuantity !== undefined ? Number(it.receivedQuantity) : Number(it.quantity) || 0
          );
          if (qtyToAdd <= 0) continue;

          const idx = stockList.findIndex(
            (s: any) => s.branchId === order.branchId && s.catalogItemId === catalogId
          );
          const prevQty = idx >= 0 ? Number(stockList[idx].quantity) || 0 : 0;
          const nextQty = prevQty + qtyToAdd;

          if (idx >= 0) {
            stockList[idx] = {
              ...stockList[idx],
              quantity: nextQty,
              updatedAt: nowIso,
              updatedBy: authUser.name || authUser.email,
              lastNote: `Verified & received from Order ${order.orderNumber} (+${qtyToAdd})${it.receiveNote ? ` [${it.receiveNote}]` : ''}`,
            };
          } else {
            stockList.push({
              branchId: order.branchId,
              catalogItemId: catalogId,
              quantity: nextQty,
              minStock: 2,
              updatedAt: nowIso,
              updatedBy: authUser.name || authUser.email,
              lastNote: `Verified & received from Order ${order.orderNumber} (+${qtyToAdd})${it.receiveNote ? ` [${it.receiveNote}]` : ''}`,
            });
          }

          const unitPrice =
            it.actualUnitPrice !== undefined
              ? Number(it.actualUnitPrice) || 0
              : Number(it.estimatedPrice) || 0;
          movements.unshift({
            id: `mov_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            branchId: order.branchId,
            branchName: order.branchName || order.branchId,
            catalogItemId: catalogId,
            itemName: it.name,
            itemNameTh: it.nameTh || it.name,
            category: it.category || 'chemical',
            unit: it.unit || 'Unit',
            unitPrice,
            type: 'receive_order',
            deltaQty: qtyToAdd,
            previousQty: prevQty,
            newQty: nextQty,
            estimatedCostImpact: qtyToAdd * unitPrice,
            note: `ตรวจรับของเข้าสต็อกจากใบสั่งซื้อ ${order.orderNumber}${order.deliveryNoteNumber ? ` (บิล #${order.deliveryNoteNumber})` : ''}${it.receiveNote ? ` - ${it.receiveNote}` : ''}`,
            orderNumber: order.orderNumber,
            userId: authUser.id,
            userName: authUser.name || authUser.email || 'Admin',
            createdAt: nowIso,
          });
        }

        if (movements.length > 2000) movements = movements.slice(0, 2000);

        await Promise.all([
          prisma.setting.upsert({
            where: { key: "TLS_SUPPLY_BRANCH_STOCK_V1" },
            update: { value: JSON.stringify(stockList) },
            create: { key: "TLS_SUPPLY_BRANCH_STOCK_V1", value: JSON.stringify(stockList) },
          }),
          prisma.setting.upsert({
            where: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1" },
            update: { value: JSON.stringify(movements) },
            create: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1", value: JSON.stringify(movements) },
          }),
        ]);
        order.stockAdded = true;
      } catch (stockErr) {
        console.error("[updateSupplyOrderStatusAction] Auto-stock update error:", stockErr);
      }
    }

    orders[orderIdx] = order;

    await prisma.setting.upsert({
      where: { key: SUPPLY_ORDERS_SETTING_KEY },
      update: { value: JSON.stringify(orders) },
      create: { key: SUPPLY_ORDERS_SETTING_KEY, value: JSON.stringify(orders) },
    });

    if (status === 'completed' && order.branchId) {
      try {
        const monthKey = `${nowBkk.getFullYear()}-${String(nowBkk.getMonth() + 1).padStart(2, '0')}`;
        await upsertMonthlyBranchSupplySnapshotInternal({
          monthKey,
          branchId: order.branchId,
          branchName: order.branchName || order.branchId,
          submittedById: authUser.id,
          submittedByName: authUser.name || authUser.email || 'Admin',
          linkedOrderId: order.id,
          linkedOrderNumber: order.orderNumber,
        });
      } catch {}
    }

    try {
      await prisma.activityLog.create({
        data: {
          entityId: order.id,
          entityType: "SUPPLY_ORDER",
          action: `UPDATE_STATUS_${status.toUpperCase()}`,
          details: `Supply order ${order.orderNumber} status changed to ${status}${updates?.adminNotes ? ` (Note: ${updates.adminNotes})` : ''}`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    if (canProcess && order.requesterId && order.requesterId !== authUser.id) {
      try {
        await prisma.notification.create({
          data: {
            userId: order.requesterId,
            title: `Supply Order ${order.orderNumber}: ${status.toUpperCase()}`,
            message: `Your supply order is now ${status}.${updates?.adminNotes ? ` Note: ${updates.adminNotes}` : ''}`,
            type: "note",
          }
        });
      } catch {}
    }

    return { success: true, order, orders };
  } catch (err: any) {
    console.error("[updateSupplyOrderStatusAction] Error:", err);
    return { success: false, error: err?.message || "Failed to update supply order status" };
  }
}

export async function sendSupplyOrderToTelegramAction(orderId: string) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const [orderSetting, convSetting, msgSetting, cfgSetting] = await Promise.all([
      prisma.setting.findUnique({ where: { key: SUPPLY_ORDERS_SETTING_KEY } }),
      prisma.setting.findUnique({ where: { key: "TLS_SOCIAL_CONVERSATIONS_V1" } }),
      prisma.setting.findUnique({ where: { key: "TLS_SOCIAL_MESSAGES_V1" } }),
      prisma.setting.findUnique({ where: { key: "TLS_SOCIAL_CONFIG_V1" } }),
    ]);

    let orders: any[] = [];
    try { if (orderSetting?.value) orders = JSON.parse(orderSetting.value); } catch {}
    const orderIdx = orders.findIndex((o: any) => o.id === orderId);
    if (orderIdx === -1) {
      return { success: false, error: "Supply order not found" };
    }
    const order = orders[orderIdx];

    let conversations: any[] = [];
    let messages: any[] = [];
    let config: any = {};
    try { if (convSetting?.value) conversations = JSON.parse(convSetting.value); } catch {}
    try { if (msgSetting?.value) messages = JSON.parse(msgSetting.value); } catch {}
    try { if (cfgSetting?.value) config = JSON.parse(cfgSetting.value); } catch {}

    const lines = [
      `🧾 PURCHASE ORDER / ใบสั่งเบิกวัสดุซักรีด`,
      `📌 Order #: ${order.orderNumber} [${String(order.priority || 'normal').toUpperCase()}]`,
      `🏪 Branch (สาขา): ${order.branchName}`,
      `👤 Requested by: ${order.requesterName}${order.neededByDate ? ` (Needed by: ${order.neededByDate})` : ''}`,
      order.vendorName ? `🏢 Vendor (ร้านค้า): ${order.vendorName}` : null,
      order.vendorPoNumber ? `📄 PO #: ${order.vendorPoNumber}` : null,
      `--------------------------------`,
      ...(order.items || []).map(
        (it: any, i: number) =>
          `${i + 1}. ${it.name}${it.nameTh ? ` (${it.nameTh})` : ''} — ${it.quantity} ${it.unit}${
            it.estimatedPrice ? ` (~฿${(Number(it.estimatedPrice) * Number(it.quantity)).toLocaleString()})` : ''
          }`
      ),
      `--------------------------------`,
      `📦 Total Units: ${order.totalItemsCount} units`,
      `💰 Est. Total Cost: ฿${Number(order.totalEstimatedCost || 0).toLocaleString()}`,
      order.notes ? `📝 Notes: ${order.notes}` : null,
      order.adminNotes ? `🛡️ Admin Note: ${order.adminNotes}` : null,
    ].filter(Boolean);

    const poMessageText = lines.join('\n');
    const nowIso = new Date().toISOString();

    // Find existing Telegram conversation (preferring "Purchase Document" group)
    let tgConvIdx = conversations.findIndex(
      (c: any) =>
        c.channel === 'telegram' &&
        (String(c.contactName || '').toLowerCase().includes('purchase') ||
          String(c.externalContactId || '').startsWith('-'))
    );
    if (tgConvIdx === -1) {
      tgConvIdx = conversations.findIndex((c: any) => c.channel === 'telegram');
    }

    let tgConv: any;
    if (tgConvIdx >= 0) {
      tgConv = {
        ...conversations[tgConvIdx],
        lastMessageText: poMessageText,
        lastMessageAt: nowIso,
        lastMessageDirection: 'outbound',
        updatedAt: nowIso,
      };
      conversations.splice(tgConvIdx, 1);
      conversations.unshift(tgConv);
    } else {
      tgConv = {
        id: `conv_tg_purchase_doc`,
        channel: 'telegram',
        externalContactId: '-1000000000000',
        contactName: '👥 Purchase Document',
        contactHandle: 'Telegram Group Chat',
        status: 'open',
        unreadCount: 0,
        lastMessageText: poMessageText,
        lastMessageAt: nowIso,
        lastMessageDirection: 'outbound',
        brand: 'that_laundry_shop',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      conversations.unshift(tgConv);
    }

    let deliveredViaBotApi = false;
    const botToken = config?.telegram?.botToken?.trim();
    const targetChatId = tgConv.externalContactId;
    if (botToken && targetChatId && targetChatId !== '-1000000000000') {
      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: targetChatId,
            text: poMessageText,
          }),
        });
        if (tgRes.ok) deliveredViaBotApi = true;
      } catch (e) {
        console.warn("[sendSupplyOrderToTelegramAction] Telegram API error:", e);
      }
    }

    messages.push({
      id: `msg_po_${Date.now()}`,
      conversationId: tgConv.id,
      channel: 'telegram',
      direction: 'outbound',
      text: poMessageText,
      senderName: authUser.name || authUser.email || 'Admin',
      senderId: authUser.id,
      senderRole: authUser.role,
      status: 'delivered',
      deliveryMethod: deliveredViaBotApi ? 'telegram_bot_api' : 'social_api',
      createdAt: nowIso,
    });

    order.telegramSentAt = nowIso;
    order.updatedAt = nowIso;
    orders[orderIdx] = order;

    await Promise.all([
      prisma.setting.upsert({
        where: { key: SUPPLY_ORDERS_SETTING_KEY },
        update: { value: JSON.stringify(orders) },
        create: { key: SUPPLY_ORDERS_SETTING_KEY, value: JSON.stringify(orders) },
      }),
      prisma.setting.upsert({
        where: { key: "TLS_SOCIAL_CONVERSATIONS_V1" },
        update: { value: JSON.stringify(conversations.slice(0, 1000)) },
        create: { key: "TLS_SOCIAL_CONVERSATIONS_V1", value: JSON.stringify(conversations.slice(0, 1000)) },
      }),
      prisma.setting.upsert({
        where: { key: "TLS_SOCIAL_MESSAGES_V1" },
        update: { value: JSON.stringify(messages.slice(-5000)) },
        create: { key: "TLS_SOCIAL_MESSAGES_V1", value: JSON.stringify(messages.slice(-5000)) },
      }),
    ]);

    return {
      success: true,
      order,
      orders,
      groupName: tgConv.contactName,
      deliveredViaBotApi,
    };
  } catch (err: any) {
    console.error("[sendSupplyOrderToTelegramAction] Error:", err);
    return { success: false, error: err?.message || "Failed to send supply order to Telegram" };
  }
}

export async function deleteSupplyOrderAction(orderId: string) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    if (!isAdmin) {
      return { success: false, error: "Only administrators can delete supply orders." };
    }

    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_ORDERS_SETTING_KEY },
    });

    let orders: any[] = [];
    if (setting?.value) {
      try {
        orders = JSON.parse(setting.value);
      } catch {
        orders = [];
      }
    }

    const filtered = orders.filter((o: any) => o.id !== orderId);

    await prisma.setting.upsert({
      where: { key: SUPPLY_ORDERS_SETTING_KEY },
      update: { value: JSON.stringify(filtered) },
      create: { key: SUPPLY_ORDERS_SETTING_KEY, value: JSON.stringify(filtered) },
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: orderId,
          entityType: "SUPPLY_ORDER",
          action: "DELETE_SUPPLY_ORDER",
          details: `Supply order ${orderId} was permanently deleted`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    return { success: true, orders: filtered };
  } catch (err: any) {
    console.error("[deleteSupplyOrderAction] Error:", err);
    return { success: false, error: err?.message || "Failed to delete supply order" };
  }
}

// ==========================================
// SUPPLY CATALOG MANAGEMENT (ADMIN SETTINGS)
// ==========================================
const SUPPLY_CATALOG_SETTING_KEY = "TLS_SUPPLY_CATALOG_V1";

export async function getSupplyCatalogAction() {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
    });

    let items: any[] = [];
    if (setting?.value) {
      try {
        items = JSON.parse(setting.value);
      } catch {
        items = [];
      }
    }

    if (!items || items.length === 0) {
      const { DEFAULT_SUPPLY_CATALOG } = await import('@/types/supply-order');
      items = DEFAULT_SUPPLY_CATALOG.map((item) => ({ ...item, available: item.available !== false }));
    }

    return { success: true, items };
  } catch (err: any) {
    console.error("[getSupplyCatalogAction] Error:", err);
    return { success: false, error: err?.message || "Failed to load supply catalog", items: [] };
  }
}

export async function saveSupplyCatalogItemAction(item: {
  id?: string;
  name: string;
  nameTh?: string;
  category: any;
  categoryLabel?: string;
  defaultUnit: string;
  estimatedPrice: number;
  popular?: boolean;
  description?: string;
  available?: boolean;
  vendor?: string;
  vendorId?: string;
}) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    if (!isAdmin && !perms.canCreateItem && !perms.canProcessOrder) {
      return { success: false, error: "Permission Denied: Your role does not have 'Create Item' or 'Process Order' permission." };
    }

    if (!item.name || !item.name.trim()) {
      return { success: false, error: "Item name is required." };
    }

    const { DEFAULT_SUPPLY_CATALOG, computeNextPriceReviewDate } = await import('@/types/supply-order');
    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
    });

    let items: any[] = [];
    if (setting?.value) {
      try {
        items = JSON.parse(setting.value);
      } catch {
        items = [];
      }
    }

    if (!items || items.length === 0) {
      items = [...DEFAULT_SUPPLY_CATALOG.map((i) => ({ ...i, available: i.available !== false }))];
    }

    const itemId = item.id || `item_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const categoryLabel = item.categoryLabel || item.category;
    const existingIdx = items.findIndex((i: any) => i.id === itemId);
    const existingItem = existingIdx >= 0 ? items[existingIdx] : null;

    const nowIso = new Date().toISOString();
    const nextPriceVal = Number(item.estimatedPrice) || 0;
    const priceChangedOrNew = !existingItem || Number(existingItem.estimatedPrice) !== nextPriceVal;

    const lastPriceUpdatedAt = priceChangedOrNew
      ? nowIso
      : existingItem?.lastPriceUpdatedAt || nowIso;
    const lastPriceUpdatedBy = priceChangedOrNew
      ? (authUser.name || authUser.email)
      : existingItem?.lastPriceUpdatedBy || (authUser.name || authUser.email);
    const nextPriceReviewAt = priceChangedOrNew
      ? computeNextPriceReviewDate(nowIso)
      : existingItem?.nextPriceReviewAt || computeNextPriceReviewDate(lastPriceUpdatedAt);

    const formattedItem = {
      id: itemId,
      name: item.name.trim(),
      nameTh: item.nameTh?.trim() || item.name.trim(),
      category: item.category || 'chemical',
      categoryLabel,
      defaultUnit: item.defaultUnit?.trim() || 'Unit',
      estimatedPrice: nextPriceVal,
      popular: Boolean(item.popular),
      description: item.description?.trim() || "",
      available: item.available !== false,
      vendor: item.vendor?.trim() || "",
      vendorId: item.vendorId?.trim() || existingItem?.vendorId || "",
      lastPriceUpdatedAt,
      lastPriceUpdatedBy,
      nextPriceReviewAt,
    };

    if (existingIdx >= 0) {
      items[existingIdx] = formattedItem;
    } else {
      items.push(formattedItem);
    }

    await prisma.setting.upsert({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
      update: { value: JSON.stringify(items) },
      create: { key: SUPPLY_CATALOG_SETTING_KEY, value: JSON.stringify(items) },
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: itemId,
          entityType: "SUPPLY_CATALOG",
          action: existingIdx >= 0 ? "UPDATE_SUPPLY_ITEM" : "CREATE_SUPPLY_ITEM",
          details: `Supply item ${formattedItem.name} (${formattedItem.category}) ${existingIdx >= 0 ? 'updated' : 'added'} by ${authUser.name || authUser.email}`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    return { success: true, item: formattedItem, items };
  } catch (err: any) {
    console.error("[saveSupplyCatalogItemAction] Error:", err);
    return { success: false, error: err?.message || "Failed to save supply item" };
  }
}

export async function toggleSupplyItemAvailabilityAction(itemId: string, available: boolean) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    if (!isAdmin && !perms.canCreateItem) {
      return { success: false, error: "Permission Denied: Your role does not have 'Create Item' permission." };
    }

    const { DEFAULT_SUPPLY_CATALOG } = await import('@/types/supply-order');
    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
    });

    let items: any[] = [];
    if (setting?.value) {
      try {
        items = JSON.parse(setting.value);
      } catch {
        items = [];
      }
    }

    if (!items || items.length === 0) {
      items = [...DEFAULT_SUPPLY_CATALOG.map((i) => ({ ...i, available: i.available !== false }))];
    }

    const targetItem = items.find((i: any) => i.id === itemId);
    if (!targetItem) {
      return { success: false, error: "Item not found in catalog." };
    }

    targetItem.available = available;

    await prisma.setting.upsert({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
      update: { value: JSON.stringify(items) },
      create: { key: SUPPLY_CATALOG_SETTING_KEY, value: JSON.stringify(items) },
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: itemId,
          entityType: "SUPPLY_CATALOG",
          action: available ? "ENABLE_SUPPLY_ITEM" : "DISABLE_SUPPLY_ITEM",
          details: `Supply item ${targetItem.name} marked ${available ? 'AVAILABLE' : 'UNAVAILABLE'} for orders`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    return { success: true, items };
  } catch (err: any) {
    console.error("[toggleSupplyItemAvailabilityAction] Error:", err);
    return { success: false, error: err?.message || "Failed to update item availability" };
  }
}

export async function deleteSupplyCatalogItemAction(itemId: string) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    if (!isAdmin && !perms.canCreateItem) {
      return { success: false, error: "Permission Denied: Your role does not have 'Create Item' permission." };
    }

    const { DEFAULT_SUPPLY_CATALOG } = await import('@/types/supply-order');
    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
    });

    let items: any[] = [];
    if (setting?.value) {
      try {
        items = JSON.parse(setting.value);
      } catch {
        items = [];
      }
    }

    if (!items || items.length === 0) {
      items = [...DEFAULT_SUPPLY_CATALOG.map((i) => ({ ...i, available: i.available !== false }))];
    }

    const filtered = items.filter((i: any) => i.id !== itemId);

    await prisma.setting.upsert({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
      update: { value: JSON.stringify(filtered) },
      create: { key: SUPPLY_CATALOG_SETTING_KEY, value: JSON.stringify(filtered) },
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: itemId,
          entityType: "SUPPLY_CATALOG",
          action: "DELETE_SUPPLY_ITEM",
          details: `Supply item ${itemId} was deleted from catalog`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    return { success: true, items: filtered };
  } catch (err: any) {
    console.error("[deleteSupplyCatalogItemAction] Error:", err);
    return { success: false, error: err?.message || "Failed to delete supply item" };
  }
}

export async function resetSupplyCatalogAction() {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    if (!isAdmin && !perms.canCreateItem) {
      return { success: false, error: "Permission Denied: Your role does not have 'Create Item' permission." };
    }

    const { DEFAULT_SUPPLY_CATALOG } = await import('@/types/supply-order');
    const defaultItems = DEFAULT_SUPPLY_CATALOG.map((i) => ({ ...i, available: true }));

    await prisma.setting.upsert({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
      update: { value: JSON.stringify(defaultItems) },
      create: { key: SUPPLY_CATALOG_SETTING_KEY, value: JSON.stringify(defaultItems) },
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: "SUPPLY_CATALOG",
          entityType: "SUPPLY_CATALOG",
          action: "RESET_SUPPLY_CATALOG",
          details: `Supply catalog reset to default items by ${authUser.name || authUser.email}`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    return { success: true, items: defaultItems };
  } catch (err: any) {
    console.error("[resetSupplyCatalogAction] Error:", err);
    return { success: false, error: err?.message || "Failed to reset supply catalog" };
  }
}

// ==========================================
// 6-MONTH PRICE REVIEW REMINDER (CSO / ADMIN)
// ==========================================
export async function reviewSupplyItemPriceAction(input: {
  itemId: string;
  newPrice: number;
  vendor?: string;
  vendorId?: string;
}) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    if (!isAdmin && !perms.canProcessOrder && !perms.canCreateItem && authUser.role !== 'cso') {
      return { success: false, error: "Only CSO, Marketing, or Admin can review and update supply prices." };
    }

    const { DEFAULT_SUPPLY_CATALOG, computeNextPriceReviewDate } = await import('@/types/supply-order');
    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
    });

    let items: any[] = [];
    if (setting?.value) {
      try {
        items = JSON.parse(setting.value);
      } catch {
        items = [];
      }
    }
    if (!items || items.length === 0) {
      items = [...DEFAULT_SUPPLY_CATALOG.map((i) => ({ ...i, available: i.available !== false }))];
    }

    const idx = items.findIndex((i: any) => i.id === input.itemId);
    if (idx === -1) {
      return { success: false, error: "Supply item not found in catalog." };
    }

    const nowIso = new Date().toISOString();
    const nextPrice = Math.max(0, Number(input.newPrice) || 0);
    const prevPrice = Number(items[idx].estimatedPrice) || 0;

    items[idx] = {
      ...items[idx],
      estimatedPrice: nextPrice,
      vendor: input.vendor !== undefined ? input.vendor.trim() : items[idx].vendor,
      vendorId: input.vendorId !== undefined ? input.vendorId.trim() : items[idx].vendorId,
      lastPriceUpdatedAt: nowIso,
      lastPriceUpdatedBy: authUser.name || authUser.email,
      nextPriceReviewAt: computeNextPriceReviewDate(nowIso),
    };

    await prisma.setting.upsert({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
      update: { value: JSON.stringify(items) },
      create: { key: SUPPLY_CATALOG_SETTING_KEY, value: JSON.stringify(items) },
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: input.itemId,
          entityType: "SUPPLY_CATALOG",
          action: "REVIEW_SUPPLY_PRICE",
          details: `6-Month Price Review for "${items[idx].name}": ฿${prevPrice} -> ฿${nextPrice} (Next review in 6 months) by ${authUser.name || authUser.email}`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    return { success: true, item: items[idx], items };
  } catch (err: any) {
    console.error("[reviewSupplyItemPriceAction] Error:", err);
    return { success: false, error: err?.message || "Failed to review supply item price" };
  }
}

export async function triggerSupplyPriceReviewReminderAction() {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const { DEFAULT_SUPPLY_CATALOG, getSupplyItemPriceReviewStatus } = await import('@/types/supply-order');

    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_CATALOG_SETTING_KEY },
    });
    let items: any[] = [];
    if (setting?.value) {
      try {
        items = JSON.parse(setting.value);
      } catch {
        items = [];
      }
    }
    if (!items || items.length === 0) {
      items = [...DEFAULT_SUPPLY_CATALOG];
    }

    const dueItems = items.filter((it) => {
      const st = getSupplyItemPriceReviewStatus(it);
      return st.isDue || st.isDueSoon;
    });

    if (dueItems.length === 0) {
      return { success: true, createdCount: 0, message: "All supply prices are up to date (within 6-month cycle)." };
    }

    const csoAndAdmins = await prisma.adminUser.findMany({
      where: { role: { in: ['cso', 'admin', 'superadmin'] } },
      select: { id: true, name: true, role: true },
    });

    const csoUsers = csoAndAdmins.filter((u) => u.role === 'cso');
    const targetUsers = csoUsers.length > 0 ? csoUsers : csoAndAdmins;

    const itemNamesPreview = dueItems.slice(0, 4).map((i) => i.nameTh || i.name).join(', ');
    const title = `⏰ 6-Month Supply Price Review (${dueItems.length} items due)`;
    const description = `กรุณาตรวจสอบและอัปเดตราคาสินค้าน้ำยา/อุปกรณ์กับ Vendor ประจำรอบ 6 เดือน จำนวน ${dueItems.length} รายการ (อาทิ ${itemNamesPreview}) ในเมนู Order Supplies`;

    const dueDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    for (const target of targetUsers) {
      try {
        await prisma.task.create({
          data: {
            title,
            description,
            assignedToId: target.id,
            assignedToName: target.name || 'CSO',
            createdById: authUser.id,
            createdByName: authUser.name || authUser.email || 'System',
            status: 'pending',
            priority: 'high',
            dueDate,
          },
        });
      } catch {}

      try {
        await prisma.notification.create({
          data: {
            userId: target.id,
            title,
            message: description,
            type: 'task',
          },
        });
      } catch {}
    }

    return {
      success: true,
      createdCount: targetUsers.length,
      dueItemsCount: dueItems.length,
      message: `Sent 6-month price review reminder & created task for ${targetUsers.length} CSO/Admin user(s).`,
    };
  } catch (err: any) {
    console.error("[triggerSupplyPriceReviewReminderAction] Error:", err);
    return { success: false, error: err?.message || "Failed to send price review reminder" };
  }
}

// ==========================================
// BRANCH SUPPLY STOCK MANAGEMENT
// ==========================================
const SUPPLY_BRANCH_STOCK_SETTING_KEY = "TLS_SUPPLY_BRANCH_STOCK_V1";

export async function getBranchSupplyStockAction(branchId?: string) {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    const canViewAll = isAdmin || perms.canProcessOrder;

    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_BRANCH_STOCK_SETTING_KEY },
    });

    let stockList: any[] = [];
    if (setting?.value) {
      try {
        stockList = JSON.parse(setting.value);
      } catch {
        stockList = [];
      }
    }

    if (!canViewAll && authUser.branchId) {
      stockList = stockList.filter((s: any) => s.branchId === authUser.branchId);
    } else if (branchId && branchId !== 'all') {
      stockList = stockList.filter((s: any) => s.branchId === branchId);
    }

    return { success: true, stock: stockList };
  } catch (err: any) {
    console.error("[getBranchSupplyStockAction] Error:", err);
    return { success: false, error: err?.message || "Failed to load branch stock", stock: [] };
  }
}

export async function updateBranchSupplyStockAction(input: {
  branchId: string;
  branchName?: string;
  catalogItemId: string;
  quantity: number;
  previousQty?: number;
  minStock?: number;
  note?: string;
  movementType?: 'manual_add' | 'usage' | 'audit_adjust';
}) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    const canViewAll = isAdmin || perms.canProcessOrder;

    const targetBranchId = !canViewAll && authUser.branchId ? authUser.branchId : input.branchId;
    if (!targetBranchId || targetBranchId === 'all') {
      return { success: false, error: "Please select a specific branch to update stock." };
    }

    const [setting, catSetting, movSetting] = await Promise.all([
      prisma.setting.findUnique({ where: { key: SUPPLY_BRANCH_STOCK_SETTING_KEY } }),
      prisma.setting.findUnique({ where: { key: SUPPLY_CATALOG_SETTING_KEY } }),
      prisma.setting.findUnique({ where: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1" } }),
    ]);

    let stockList: any[] = [];
    if (setting?.value) {
      try {
        stockList = JSON.parse(setting.value);
      } catch {
        stockList = [];
      }
    }

    let catalogItems: any[] = [];
    if (catSetting?.value) {
      try {
        catalogItems = JSON.parse(catSetting.value);
      } catch {
        catalogItems = [];
      }
    }
    if (!catalogItems || catalogItems.length === 0) {
      const { DEFAULT_SUPPLY_CATALOG } = await import('@/types/supply-order');
      catalogItems = DEFAULT_SUPPLY_CATALOG;
    }

    let movements: any[] = [];
    if (movSetting?.value) {
      try {
        movements = JSON.parse(movSetting.value);
      } catch {
        movements = [];
      }
    }

    const nowIso = new Date().toISOString();
    const nextQty = Math.max(0, Number(input.quantity) || 0);
    const idx = stockList.findIndex(
      (s: any) => s.branchId === targetBranchId && s.catalogItemId === input.catalogItemId
    );

    const prevQty = idx >= 0
      ? Number(stockList[idx].quantity) || 0
      : (input.previousQty !== undefined ? Number(input.previousQty) : 0);
    const delta = nextQty - prevQty;

    const entry = {
      branchId: targetBranchId,
      catalogItemId: input.catalogItemId,
      quantity: nextQty,
      minStock: input.minStock !== undefined ? Math.max(0, Number(input.minStock) || 0) : (idx >= 0 ? stockList[idx].minStock ?? 2 : 2),
      updatedAt: nowIso,
      updatedBy: authUser.name || authUser.email,
      lastNote: input.note?.trim() || (idx >= 0 ? stockList[idx].lastNote : ""),
    };

    if (idx >= 0) {
      stockList[idx] = entry;
    } else {
      stockList.push(entry);
    }

    let newMovement: any = null;
    if (delta !== 0) {
      const catItem = catalogItems.find((c: any) => c.id === input.catalogItemId);
      const unitPrice = Number(catItem?.estimatedPrice) || 0;
      const movType = input.movementType || (delta < 0 ? 'usage' : 'manual_add');

      newMovement = {
        id: `mov_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        branchId: targetBranchId,
        branchName: input.branchName || targetBranchId,
        catalogItemId: input.catalogItemId,
        itemName: catItem?.name || input.catalogItemId,
        itemNameTh: catItem?.nameTh || catItem?.name || input.catalogItemId,
        category: catItem?.category || 'chemical',
        unit: catItem?.defaultUnit || 'Unit',
        unitPrice,
        type: movType,
        deltaQty: delta,
        previousQty: prevQty,
        newQty: nextQty,
        estimatedCostImpact: Math.abs(delta) * unitPrice,
        note: input.note?.trim() || (delta < 0 ? `ตัดสต็อกใช้งาน (${delta})` : `รับเข้า/เพิ่มสต็อก (+${delta})`),
        userId: authUser.id,
        userName: authUser.name || authUser.email || 'Staff',
        createdAt: nowIso,
      };
      movements.unshift(newMovement);
      if (movements.length > 2000) movements = movements.slice(0, 2000);
    }

    await Promise.all([
      prisma.setting.upsert({
        where: { key: SUPPLY_BRANCH_STOCK_SETTING_KEY },
        update: { value: JSON.stringify(stockList) },
        create: { key: SUPPLY_BRANCH_STOCK_SETTING_KEY, value: JSON.stringify(stockList) },
      }),
      delta !== 0
        ? prisma.setting.upsert({
            where: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1" },
            update: { value: JSON.stringify(movements) },
            create: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1", value: JSON.stringify(movements) },
          })
        : Promise.resolve(),
    ]);

    let monthlyRecords: any[] | undefined;
    try {
      const nowBkk = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
      const monthKey = `${nowBkk.getFullYear()}-${String(nowBkk.getMonth() + 1).padStart(2, '0')}`;
      const snap = await upsertMonthlyBranchSupplySnapshotInternal({
        monthKey,
        branchId: targetBranchId,
        branchName: input.branchName || targetBranchId,
        submittedById: authUser.id,
        submittedByName: authUser.name || authUser.email || 'Staff',
      });
      monthlyRecords = snap.records;
    } catch {}

    return { success: true, entry, stock: stockList, movement: newMovement, movements, monthlyRecords };
  } catch (err: any) {
    console.error("[updateBranchSupplyStockAction] Error:", err);
    return { success: false, error: err?.message || "Failed to update branch supply stock" };
  }
}

export async function getBranchSupplyMovementsAction(branchId?: string) {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    const canViewAll = isAdmin || perms.canProcessOrder;

    const setting = await prisma.setting.findUnique({
      where: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1" },
    });

    let movements: any[] = [];
    if (setting?.value) {
      try {
        movements = JSON.parse(setting.value);
      } catch {
        movements = [];
      }
    }

    if (!canViewAll && authUser.branchId) {
      movements = movements.filter((m: any) => m.branchId === authUser.branchId);
    } else if (branchId && branchId !== 'all') {
      movements = movements.filter((m: any) => m.branchId === branchId);
    }

    return { success: true, movements };
  } catch (err: any) {
    console.error("[getBranchSupplyMovementsAction] Error:", err);
    return { success: false, error: err?.message || "Failed to load supply movements", movements: [] };
  }
}

// ============================================================================
// MONTHLY STOREFRONT STOCK BALANCE & CONSUMPTION RECORDS ARCHIVE
// ============================================================================
const SUPPLY_MONTHLY_RECORDS_SETTING_KEY = "TLS_SUPPLY_MONTHLY_RECORDS_V1";

const CHEMICAL_CATEGORIES_SET = new Set(['chemical', 'spotting', 'dry_clean', 'cleaning']);

async function upsertMonthlyBranchSupplySnapshotInternal(params: {
  monthKey: string; // "YYYY-MM"
  branchId: string;
  branchName: string;
  submittedById?: string;
  submittedByName: string;
  notes?: string;
  linkedOrderId?: string;
  linkedOrderNumber?: string;
}) {
  const [recSet, stockSet, movSet, ordSet, catSet] = await Promise.all([
    prisma.setting.findUnique({ where: { key: SUPPLY_MONTHLY_RECORDS_SETTING_KEY } }),
    prisma.setting.findUnique({ where: { key: SUPPLY_BRANCH_STOCK_SETTING_KEY } }),
    prisma.setting.findUnique({ where: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1" } }),
    prisma.setting.findUnique({ where: { key: SUPPLY_ORDERS_SETTING_KEY } }),
    prisma.setting.findUnique({ where: { key: SUPPLY_CATALOG_SETTING_KEY } }),
  ]);

  let records: any[] = [];
  let stockList: any[] = [];
  let movements: any[] = [];
  let orders: any[] = [];
  let catalogItems: any[] = [];

  try { if (recSet?.value) records = JSON.parse(recSet.value); } catch {}
  try { if (stockSet?.value) stockList = JSON.parse(stockSet.value); } catch {}
  try { if (movSet?.value) movements = JSON.parse(movSet.value); } catch {}
  try { if (ordSet?.value) orders = JSON.parse(ordSet.value); } catch {}
  try { if (catSet?.value) catalogItems = JSON.parse(catSet.value); } catch {}

  if (!catalogItems.length) {
    const { DEFAULT_SUPPLY_CATALOG } = await import('@/types/supply-order');
    catalogItems = DEFAULT_SUPPLY_CATALOG;
  }

  const [yStr, mStr] = params.monthKey.split('-');
  const yearNum = Number(yStr);
  const monthNum = Number(mStr); // 1-12
  const monthStartMs = new Date(yearNum, monthNum - 1, 1, 0, 0, 0, 0).getTime();
  const monthEndMs = new Date(yearNum, monthNum, 0, 23, 59, 59, 999).getTime();

  const branchMovements = movements.filter((m: any) => {
    if (m.branchId !== params.branchId) return false;
    const t = new Date(m.createdAt).getTime();
    return t >= monthStartMs && t <= monthEndMs;
  });

  const branchOrders = orders.filter((o: any) => {
    if (o.status === 'cancelled' || o.branchId !== params.branchId) return false;
    const t = new Date(o.createdAt).getTime();
    return t >= monthStartMs && t <= monthEndMs;
  });

  const availItems = catalogItems.filter((i: any) => i.available !== false);

  const snapshotItems = availItems.map((catItem: any, idx: number) => {
    const st = stockList.find(
      (s: any) => s.branchId === params.branchId && s.catalogItemId === catItem.id
    );
    const defaultInitialQty = catItem.popular ? (idx % 3 === 0 ? 1 : 5) : 3;
    const closingStockQty = st ? Number(st.quantity) : defaultInitialQty;
    const minStock = st ? Number(st.minStock ?? 2) : 2;
    const unitPrice = Number(catItem.estimatedPrice) || 0;

    let receivedQty = 0;
    let consumedQty = 0;
    let consumedCost = 0;

    branchMovements.forEach((m: any) => {
      if (m.catalogItemId === catItem.id || m.itemName === catItem.name) {
        if (m.deltaQty < 0) {
          const absQ = Math.abs(Number(m.deltaQty) || 0);
          consumedQty += absQ;
          consumedCost += Number(m.estimatedCostImpact) || absQ * unitPrice;
        } else if (m.deltaQty > 0) {
          receivedQty += Number(m.deltaQty) || 0;
        }
      }
    });

    let topUpOrderedQty = 0;
    let topUpOrderedCost = 0;
    branchOrders.forEach((o: any) => {
      (o.items || []).forEach((it: any) => {
        if (it.catalogItemId === catItem.id || it.name === catItem.name) {
          const q = Number(it.quantity) || 0;
          const p = Number(it.actualUnitPrice ?? it.estimatedPrice ?? unitPrice) || 0;
          topUpOrderedQty += q;
          topUpOrderedCost += q * p;
        }
      });
    });

    // If no explicit negative movements were logged yet for an item that was ordered as a top-up,
    // use topUpOrderedQty as estimated monthly replenishment consumption so reports stay informative
    const effectiveConsumedQty = consumedQty > 0 ? consumedQty : topUpOrderedQty;
    const effectiveConsumedCost = consumedCost > 0 ? consumedCost : topUpOrderedCost;
    const openingStockQty = Math.max(0, closingStockQty + consumedQty - receivedQty);

    return {
      catalogItemId: catItem.id,
      name: catItem.name,
      nameTh: catItem.nameTh || catItem.name,
      category: catItem.category || 'chemical',
      unit: catItem.defaultUnit || 'Unit',
      unitPrice,
      openingStockQty,
      receivedQty,
      closingStockQty,
      consumedQty: effectiveConsumedQty,
      consumedCost: effectiveConsumedCost,
      topUpOrderedQty,
      topUpOrderedCost,
      minStock,
    };
  });

  let totalConsumedUnits = 0;
  let totalConsumedCost = 0;
  let chemicalConsumedCost = 0;
  let nonChemicalConsumedCost = 0;
  let totalTopUpOrderedUnits = 0;
  let totalTopUpOrderedCost = 0;
  let chemicalTopUpOrderedCost = 0;

  snapshotItems.forEach((it: any) => {
    totalConsumedUnits += it.consumedQty;
    totalConsumedCost += it.consumedCost;
    totalTopUpOrderedUnits += it.topUpOrderedQty;
    totalTopUpOrderedCost += it.topUpOrderedCost;
    if (CHEMICAL_CATEGORIES_SET.has(it.category)) {
      chemicalConsumedCost += it.consumedCost;
      chemicalTopUpOrderedCost += it.topUpOrderedCost;
    } else {
      nonChemicalConsumedCost += it.consumedCost;
    }
  });

  const nowIso = new Date().toISOString();
  const recordId = `MSR-${params.monthKey}-${params.branchId}`;
  const existingIdx = records.findIndex(
    (r: any) => r.monthKey === params.monthKey && r.branchId === params.branchId
  );
  const existing = existingIdx >= 0 ? records[existingIdx] : null;

  const savedRecord = {
    id: recordId,
    monthKey: params.monthKey,
    branchId: params.branchId,
    branchName: params.branchName,
    submittedById: params.submittedById || existing?.submittedById,
    submittedByName: params.submittedByName || existing?.submittedByName || 'Storefront Staff',
    submittedAt: existing?.submittedAt || nowIso,
    updatedAt: nowIso,
    notes: params.notes || existing?.notes || '',
    linkedOrderId: params.linkedOrderId || existing?.linkedOrderId,
    linkedOrderNumber: params.linkedOrderNumber || existing?.linkedOrderNumber,
    items: snapshotItems,
    totalItemsTracked: snapshotItems.length,
    totalConsumedUnits,
    totalConsumedCost,
    chemicalConsumedCost,
    nonChemicalConsumedCost,
    totalTopUpOrderedUnits,
    totalTopUpOrderedCost,
    chemicalTopUpOrderedCost,
  };

  if (existingIdx >= 0) {
    records[existingIdx] = savedRecord;
  } else {
    records.unshift(savedRecord);
  }

  // Sort newest month first
  records.sort((a: any, b: any) => String(b.monthKey).localeCompare(String(a.monthKey)));

  await prisma.setting.upsert({
    where: { key: SUPPLY_MONTHLY_RECORDS_SETTING_KEY },
    update: { value: JSON.stringify(records.slice(0, 600)) },
    create: { key: SUPPLY_MONTHLY_RECORDS_SETTING_KEY, value: JSON.stringify(records.slice(0, 600)) },
  });

  return { record: savedRecord, records };
}

export async function getMonthlySupplyRecordsAction(branchId?: string) {
  try {
    const authUser = await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    const canViewAll = isAdmin || perms.canProcessOrder;

    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_MONTHLY_RECORDS_SETTING_KEY },
    });

    let records: any[] = [];
    if (setting?.value) {
      try {
        records = JSON.parse(setting.value);
      } catch {
        records = [];
      }
    }

    if (!canViewAll && authUser.branchId) {
      records = records.filter((r: any) => r.branchId === authUser.branchId);
    } else if (branchId && branchId !== 'all') {
      records = records.filter((r: any) => r.branchId === branchId);
    }

    return { success: true, records };
  } catch (err: any) {
    console.error("[getMonthlySupplyRecordsAction] Error:", err);
    return { success: false, error: err?.message || "Failed to load monthly supply records", records: [] };
  }
}

export async function saveMonthlyStorefrontStockAuditAction(input: {
  monthKey: string; // "YYYY-MM"
  branchId: string;
  branchName: string;
  notes?: string;
  createTopUpOrder?: boolean;
  priority?: 'normal' | 'urgent' | 'critical';
  neededByDate?: string;
  entries: {
    catalogItemId: string;
    closingStockQty: number;
    minStock?: number;
    topUpQty?: number;
  }[];
}) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const isAdmin = authUser.role === 'admin' || authUser.role === 'superadmin';
    const { perms } = await getResolvedSupplyPermsForUser(authUser);
    const canViewAll = isAdmin || perms.canProcessOrder;

    const targetBranchId = !canViewAll && authUser.branchId ? authUser.branchId : input.branchId;
    if (!targetBranchId || targetBranchId === 'all') {
      return { success: false, error: "Please select a specific storefront branch." };
    }

    let targetBranchName = input.branchName || targetBranchId;
    if (!canViewAll && authUser.branchId) {
      try {
        const shop = await prisma.shopLocation.findUnique({
          where: { id: targetBranchId },
          select: { name: true },
        });
        if (shop?.name) targetBranchName = shop.name;
      } catch {}
    }

    const [stockSet, movSet, catSet] = await Promise.all([
      prisma.setting.findUnique({ where: { key: SUPPLY_BRANCH_STOCK_SETTING_KEY } }),
      prisma.setting.findUnique({ where: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1" } }),
      prisma.setting.findUnique({ where: { key: SUPPLY_CATALOG_SETTING_KEY } }),
    ]);

    let stockList: any[] = [];
    let movements: any[] = [];
    let catalogItems: any[] = [];
    try { if (stockSet?.value) stockList = JSON.parse(stockSet.value); } catch {}
    try { if (movSet?.value) movements = JSON.parse(movSet.value); } catch {}
    try { if (catSet?.value) catalogItems = JSON.parse(catSet.value); } catch {}
    if (!catalogItems.length) {
      const { DEFAULT_SUPPLY_CATALOG } = await import('@/types/supply-order');
      catalogItems = DEFAULT_SUPPLY_CATALOG;
    }

    const nowBkk = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
    const nowIso = nowBkk.toISOString();
    const monthKey = input.monthKey || `${nowBkk.getFullYear()}-${String(nowBkk.getMonth() + 1).padStart(2, '0')}`;

    const entryMap = new Map((input.entries || []).map((e) => [e.catalogItemId, e]));
    let movementsAdded = 0;

    catalogItems.forEach((catItem: any, idx: number) => {
      const incoming = entryMap.get(catItem.id);
      if (!incoming) return;

      const sIdx = stockList.findIndex(
        (s: any) => s.branchId === targetBranchId && s.catalogItemId === catItem.id
      );
      const defaultInitialQty = catItem.popular ? (idx % 3 === 0 ? 1 : 5) : 3;
      const prevQty = sIdx >= 0 ? Number(stockList[sIdx].quantity) || 0 : defaultInitialQty;
      const nextQty = Math.max(0, Number(incoming.closingStockQty) || 0);
      const minStock =
        incoming.minStock !== undefined
          ? Math.max(0, Number(incoming.minStock) || 0)
          : sIdx >= 0
          ? Number(stockList[sIdx].minStock ?? 2)
          : 2;
      const delta = nextQty - prevQty;

      const updatedStockEntry = {
        branchId: targetBranchId,
        catalogItemId: catItem.id,
        quantity: nextQty,
        minStock,
        updatedAt: nowIso,
        updatedBy: authUser.name || authUser.email || 'Storefront Staff',
        lastNote: `Monthly Stock Count (${monthKey}): ${nextQty} ${catItem.defaultUnit || 'Unit'}`,
      };
      if (sIdx >= 0) stockList[sIdx] = updatedStockEntry;
      else stockList.push(updatedStockEntry);

      if (delta !== 0) {
        const unitPrice = Number(catItem.estimatedPrice) || 0;
        movements.unshift({
          id: `mov_${Date.now()}_${Math.random().toString(36).substring(2, 6)}_${idx}`,
          branchId: targetBranchId,
          branchName: targetBranchName,
          catalogItemId: catItem.id,
          itemName: catItem.name,
          itemNameTh: catItem.nameTh || catItem.name,
          category: catItem.category || 'chemical',
          unit: catItem.defaultUnit || 'Unit',
          unitPrice,
          type: delta < 0 ? 'usage' : 'audit_adjust',
          deltaQty: delta,
          previousQty: prevQty,
          newQty: nextQty,
          estimatedCostImpact: Math.abs(delta) * unitPrice,
          note:
            delta < 0
              ? `[Monthly Stock Update ${monthKey}] ใช้ไป ${Math.abs(delta)} ${catItem.defaultUnit || 'Unit'} (คงเหลือหน้าร้าน ${nextQty})`
              : `[Monthly Stock Update ${monthKey}] ปรับยอดสต็อกหน้าร้าน +${delta} (คงเหลือ ${nextQty})`,
          userId: authUser.id,
          userName: authUser.name || authUser.email || 'Storefront Staff',
          createdAt: nowIso,
        });
        movementsAdded++;
      }
    });

    if (movements.length > 2000) movements = movements.slice(0, 2000);

    await Promise.all([
      prisma.setting.upsert({
        where: { key: SUPPLY_BRANCH_STOCK_SETTING_KEY },
        update: { value: JSON.stringify(stockList) },
        create: { key: SUPPLY_BRANCH_STOCK_SETTING_KEY, value: JSON.stringify(stockList) },
      }),
      movementsAdded > 0
        ? prisma.setting.upsert({
            where: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1" },
            update: { value: JSON.stringify(movements) },
            create: { key: "TLS_SUPPLY_STOCK_MOVEMENTS_V1", value: JSON.stringify(movements) },
          })
        : Promise.resolve(),
    ]);

    // Optionally create a Top-Up Supply Order for items with topUpQty > 0
    let createdOrder: any = null;
    const topUpEntries = (input.entries || []).filter((e) => Number(e.topUpQty) > 0);
    if (input.createTopUpOrder && topUpEntries.length > 0) {
      const orderItems = topUpEntries
        .map((e, i) => {
          const catItem = catalogItems.find((c: any) => c.id === e.catalogItemId);
          if (!catItem) return null;
          return {
            id: `topup_${Date.now()}_${i}`,
            catalogItemId: catItem.id,
            name: catItem.name,
            nameTh: catItem.nameTh || catItem.name,
            category: catItem.category || 'chemical',
            quantity: Math.max(1, Number(e.topUpQty) || 1),
            currentStockOnHand: Math.max(0, Number(e.closingStockQty) || 0),
            unit: catItem.defaultUnit || 'Unit',
            estimatedPrice: Number(catItem.estimatedPrice) || 0,
            notes: `Current storefront stock: ${Math.max(0, Number(e.closingStockQty) || 0)} ${catItem.defaultUnit || 'Unit'}`,
          };
        })
        .filter(Boolean) as any[];

      if (orderItems.length > 0) {
        const orderRes = await createSupplyOrderAction({
          branchId: targetBranchId,
          branchName: targetBranchName,
          priority: input.priority || 'normal',
          neededByDate: input.neededByDate || '',
          items: orderItems,
          notes:
            input.notes ||
            `[Monthly Stock Balance & Top-Up ${monthKey}] Storefront stock balance updated and top-up requested.`,
        });
        if (orderRes.success && orderRes.order) {
          createdOrder = orderRes.order;
        }
      }
    }

    const { record, records } = await upsertMonthlyBranchSupplySnapshotInternal({
      monthKey,
      branchId: targetBranchId,
      branchName: targetBranchName,
      submittedById: authUser.id,
      submittedByName: authUser.name || authUser.email || 'Storefront Staff',
      notes: input.notes,
      linkedOrderId: createdOrder?.id,
      linkedOrderNumber: createdOrder?.orderNumber,
    });

    return {
      success: true,
      record,
      records,
      stock: stockList,
      movements,
      createdOrder,
    };
  } catch (err: any) {
    console.error("[saveMonthlyStorefrontStockAuditAction] Error:", err);
    return {
      success: false,
      error: err?.message || "Failed to save monthly storefront stock audit",
    };
  }
}

// ==========================================
// VENDOR CRM MANAGEMENT (CRM >> VENDORS)
// ==========================================
const SUPPLY_VENDORS_SETTING_KEY = "TLS_SUPPLY_VENDORS_V1";

export async function getSupplyVendorsAction() {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_VENDORS_SETTING_KEY },
    });

    let vendors: any[] = [];
    if (setting?.value) {
      try {
        vendors = JSON.parse(setting.value);
      } catch {
        vendors = [];
      }
    }

    if (!Array.isArray(vendors)) {
      vendors = [];
    }

    return { success: true, vendors };
  } catch (err: any) {
    console.error("[getSupplyVendorsAction] Error:", err);
    return { success: false, error: err?.message || "Failed to load supply vendors", vendors: [] };
  }
}

export async function saveSupplyVendorAction(vendorInput: {
  id?: string;
  code?: string;
  name: string;
  category?: string;
  contactPerson?: string;
  phone?: string;
  lineId?: string;
  email?: string;
  orderChannel?: string;
  address?: string;
  taxId?: string;
  paymentTerms?: string;
  leadTimeDays?: number;
  minOrderAmount?: number;
  bankAccount?: string;
  notes?: string;
  isActive?: boolean;
}) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const allowedRoles = ['admin', 'superadmin', 'cso', 'marketing', 'accounting'];
    if (!allowedRoles.includes(String(authUser.role || '').toLowerCase())) {
      return { success: false, error: "Permission Denied: Only Admin, CSO, Marketing, or Accounting can manage Vendors." };
    }

    if (!vendorInput.name || !vendorInput.name.trim()) {
      return { success: false, error: "Vendor company/supplier name is required." };
    }

    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_VENDORS_SETTING_KEY },
    });

    let vendors: any[] = [];
    if (setting?.value) {
      try {
        vendors = JSON.parse(setting.value);
      } catch {
        vendors = [];
      }
    }
    if (!Array.isArray(vendors)) {
      vendors = [];
    }

    const nowIso = new Date().toISOString();
    const existingIdx = vendorInput.id ? vendors.findIndex((v: any) => v.id === vendorInput.id) : -1;
    const existing = existingIdx >= 0 ? vendors[existingIdx] : null;

    const vendorId = existing?.id || vendorInput.id || `vnd_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const autoCode = `VD-${String(vendors.length + 1).padStart(3, '0')}`;

    const savedVendor = {
      id: vendorId,
      code: vendorInput.code?.trim() || existing?.code || autoCode,
      name: vendorInput.name.trim(),
      category: vendorInput.category || existing?.category || 'chemical',
      contactPerson: vendorInput.contactPerson?.trim() || "",
      phone: vendorInput.phone?.trim() || "",
      lineId: vendorInput.lineId?.trim() || "",
      email: vendorInput.email?.trim() || "",
      orderChannel: vendorInput.orderChannel?.trim() || "LINE OA",
      address: vendorInput.address?.trim() || "",
      taxId: vendorInput.taxId?.trim() || "",
      paymentTerms: vendorInput.paymentTerms?.trim() || "Credit 30 Days",
      leadTimeDays: Number(vendorInput.leadTimeDays) || 2,
      minOrderAmount: Number(vendorInput.minOrderAmount) || 0,
      bankAccount: vendorInput.bankAccount?.trim() || "",
      notes: vendorInput.notes?.trim() || "",
      isActive: vendorInput.isActive !== false,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    if (existingIdx >= 0) {
      vendors[existingIdx] = savedVendor;
    } else {
      vendors.unshift(savedVendor);
    }

    await prisma.setting.upsert({
      where: { key: SUPPLY_VENDORS_SETTING_KEY },
      update: { value: JSON.stringify(vendors) },
      create: { key: SUPPLY_VENDORS_SETTING_KEY, value: JSON.stringify(vendors) },
    });

    try {
      await prisma.activityLog.create({
        data: {
          entityId: vendorId,
          entityType: "SUPPLY_VENDOR",
          action: existingIdx >= 0 ? "UPDATE_VENDOR" : "CREATE_VENDOR",
          details: `Vendor ${savedVendor.name} (${savedVendor.code}) ${existingIdx >= 0 ? 'updated' : 'created'} by ${authUser.name || authUser.email}`,
          userId: authUser.id,
          userName: authUser.name || authUser.email,
        },
      });
    } catch {}

    return { success: true, vendor: savedVendor, vendors };
  } catch (err: any) {
    console.error("[saveSupplyVendorAction] Error:", err);
    return { success: false, error: err?.message || "Failed to save vendor" };
  }
}

export async function deleteSupplyVendorAction(vendorId: string) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true, forbidRoles: ['rider'] });
    const allowedRoles = ['admin', 'superadmin', 'cso', 'marketing'];
    if (!allowedRoles.includes(String(authUser.role || '').toLowerCase())) {
      return { success: false, error: "Permission Denied: Only Admin, CSO, or Marketing can delete Vendors." };
    }

    const setting = await prisma.setting.findUnique({
      where: { key: SUPPLY_VENDORS_SETTING_KEY },
    });

    let vendors: any[] = [];
    if (setting?.value) {
      try {
        vendors = JSON.parse(setting.value);
      } catch {
        vendors = [];
      }
    }
    if (!Array.isArray(vendors)) {
      vendors = [];
    }

    const filtered = vendors.filter((v: any) => v.id !== vendorId);

    await prisma.setting.upsert({
      where: { key: SUPPLY_VENDORS_SETTING_KEY },
      update: { value: JSON.stringify(filtered) },
      create: { key: SUPPLY_VENDORS_SETTING_KEY, value: JSON.stringify(filtered) },
    });

    return { success: true, vendors: filtered };
  } catch (err: any) {
    console.error("[deleteSupplyVendorAction] Error:", err);
    return { success: false, error: err?.message || "Failed to delete vendor" };
  }
}

// ============================================================================
// DISPATCH AUTO-ASSIGN SIMULATION SHARED STATE (Admin-only, Setting table)
// ============================================================================
export async function getDispatchAutoSimStateAction(dateKey: string) {
  try {
    const authUser = await assertServerActionAuthorized();
    if ((authUser.role || "").toLowerCase() === "rider" && !hasAutoAssignLiveAccess(authUser)) {
      throw new Error("403 Forbidden: Riders are not permitted to access Auto-Assign Live.");
    }
    const cleanKey = String(dateKey || "").replace(/[^A-Za-z0-9_-]/g, "");
    const safeKey = `TLS_DISPATCH_AUTO_SIM_V1_${cleanKey}`;
    const modeSuffix = cleanKey.includes("LIVE_SHADOW") ? "LIVE_SHADOW" : "SANDBOX";
    const settingsKey = `TLS_DISPATCH_AUTO_SIM_SETTINGS_${modeSuffix}`;

    const [setting, persistedSettingsRow] = await Promise.all([
      prisma.setting.findUnique({ where: { key: safeKey } }),
      prisma.setting.findUnique({ where: { key: settingsKey } }),
    ]);

    let persistedSettings: any = null;
    if (persistedSettingsRow?.value) {
      try {
        persistedSettings = JSON.parse(persistedSettingsRow.value);
      } catch {}
    }

    if (!setting?.value) {
      return { success: true, state: null, persistedSettings };
    }
    const parsedState = JSON.parse(setting.value);
    if (!parsedState.settings && persistedSettings) {
      parsedState.settings = persistedSettings;
    }
    return { success: true, state: parsedState, persistedSettings };
  } catch (err: any) {
    console.error("[getDispatchAutoSimStateAction] Error:", err);
    return { success: false, error: err?.message || "Failed to load simulation state" };
  }
}

export async function saveDispatchAutoSimStateAction(dateKey: string, stateJson: string) {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true });
    if ((authUser.role || "").toLowerCase() === "rider" && !hasAutoAssignLiveAccess(authUser)) {
      throw new Error("403 Forbidden: Riders are not permitted to update Auto-Assign Live.");
    }
    const canManageSettings =
      String(authUser.role || "").toLowerCase() === "admin" ||
      String(authUser.role || "").toLowerCase() === "superadmin" ||
      /\barthid\b/i.test(authUser.name || "") ||
      /\barthid\b/i.test(authUser.email || "") ||
      (authUser.permissions || []).includes("auto-assign-manage");
    const cleanKey = String(dateKey || "").replace(/[^A-Za-z0-9_-]/g, "");
    const safeKey = `TLS_DISPATCH_AUTO_SIM_V1_${cleanKey}`;
    const modeSuffix = cleanKey.includes("LIVE_SHADOW") ? "LIVE_SHADOW" : "SANDBOX";
    const settingsKey = `TLS_DISPATCH_AUTO_SIM_SETTINGS_${modeSuffix}`;

    await prisma.setting.upsert({
      where: { key: safeKey },
      update: { value: stateJson },
      create: { key: safeKey, value: stateJson },
    });

    if (canManageSettings) {
      try {
        const parsed = JSON.parse(stateJson);
        if (parsed?.settings) {
          await prisma.setting.upsert({
            where: { key: settingsKey },
            update: { value: JSON.stringify(parsed.settings) },
            create: { key: settingsKey, value: JSON.stringify(parsed.settings) },
          });
        }
      } catch {}
    }

    return { success: true };
  } catch (err: any) {
    console.error("[saveDispatchAutoSimStateAction] Error:", err);
    return { success: false, error: err?.message || "Failed to save simulation state" };
  }
}

export async function triggerAutoAssignLiveNowAction() {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true });
    if ((authUser.role || "").toLowerCase() === "rider" && !hasAutoAssignLiveAccess(authUser)) {
      throw new Error("403 Forbidden: Riders are not permitted to run Auto-Assign Live.");
    }
    const { runAutoAssignLiveOnServer } = await import("@/lib/auto-assign-live-runner");
    return await runAutoAssignLiveOnServer();
  } catch (err: any) {
    console.error("[triggerAutoAssignLiveNowAction] Error:", err);
    return { success: false, error: err?.message || "Failed to run Auto-Assign Live" };
  }
}

export interface JobRealAssignmentMeta {
  jobId: string;
  createdAtIso: string;
  pickupAssignedAtIso: string | null;
  pickupAssignedRiderName: string | null;
  deliveryAssignedAtIso: string | null;
  deliveryAssignedRiderName: string | null;
}

export async function getJobRealAssignmentMetaAction(jobIds: string[]): Promise<{
  success: boolean;
  metaByJobId: Record<string, JobRealAssignmentMeta>;
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized();
    if ((authUser.role || "").toLowerCase() === "rider" && !hasAutoAssignLiveAccess(authUser)) {
      throw new Error("403 Forbidden: Riders are not permitted to access job dispatch metadata.");
    }
    const uniqueIds = Array.from(new Set((jobIds || []).filter(Boolean))).slice(0, 400);
    if (uniqueIds.length === 0) {
      return { success: true, metaByJobId: {} };
    }

    const [jobs, logs] = await Promise.all([
      prisma.job.findMany({
        where: { id: { in: uniqueIds } },
        select: {
          id: true,
          createdAt: true,
          pickupRiderId: true,
          deliveryRiderId: true,
          riderId: true,
        },
      }),
      prisma.activityLog.findMany({
        where: {
          entityType: "job",
          entityId: { in: uniqueIds },
        },
        orderBy: { createdAt: "asc" },
        select: {
          entityId: true,
          details: true,
          createdAt: true,
        },
      }),
    ]);

    const metaByJobId: Record<string, JobRealAssignmentMeta> = {};
    for (const j of jobs) {
      metaByJobId[j.id] = {
        jobId: j.id,
        createdAtIso: j.createdAt.toISOString(),
        pickupAssignedAtIso: null,
        pickupAssignedRiderName: null,
        deliveryAssignedAtIso: null,
        deliveryAssignedRiderName: null,
      };
    }

    for (const log of logs) {
      const m = metaByJobId[log.entityId];
      if (!m || !log.details) continue;
      try {
        const d = JSON.parse(log.details);
        const atIso = log.createdAt.toISOString();
        if ((d.pickupRiderId || d.riderId) && !m.pickupAssignedAtIso) {
          m.pickupAssignedAtIso = atIso;
          m.pickupAssignedRiderName = d.pickupRiderName || d.riderName || null;
        }
        if (d.deliveryRiderId && !m.deliveryAssignedAtIso) {
          m.deliveryAssignedAtIso = atIso;
          m.deliveryAssignedRiderName = d.deliveryRiderName || null;
        }
      } catch {}
    }

    return { success: true, metaByJobId };
  } catch (err: any) {
    console.error("[getJobRealAssignmentMetaAction] Error:", err);
    return { success: false, metaByJobId: {}, error: err?.message };
  }
}