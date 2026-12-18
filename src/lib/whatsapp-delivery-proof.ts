import { prisma } from '@/lib/prisma';
import { invalidateDbCache } from '@/lib/db-cache';
import { publishOrderEvent } from '@/lib/realtime-bus';
import { formatJobDisplayId, isValidPhoneNumber } from '@/lib/utils';
import { formatPhoneForWhatsApp } from '@/lib/social-helpers';
import { parseJobDeliveryPhotos } from '@/lib/line-internal';
import {
  isLiveMessagingDisabled,
  getLiveMessagingDisabledReason,
} from '@/lib/messaging-env-guard';
import {
  loadSocialChannelConfig,
  resolvePublicHttpsMediaUrl,
  recordOutboundSocialMessageFromSystemInternal,
} from '@/lib/social-inbox-internal';
import {
  getWhatsAppQrStatusAsync,
  sendDirectWhatsAppQrMessage,
} from '@/lib/whatsapp-qr-manager';
import {
  resolveWhatsAppCloudCredentials,
  sendWhatsAppCloudApiMessage,
} from '@/lib/whatsapp-cloud-api';

const globalForWaAutoSend = globalThis as unknown as {
  __tlsWaDeliveryInFlight?: Set<string>;
};

function getInFlightJobIds(): Set<string> {
  if (!globalForWaAutoSend.__tlsWaDeliveryInFlight) {
    globalForWaAutoSend.__tlsWaDeliveryInFlight = new Set<string>();
  }
  return globalForWaAutoSend.__tlsWaDeliveryInFlight;
}

function normalizeCustomerNameForGuard(raw?: string | null): string {
  if (!raw) return '';
  return String(raw)
    .toLowerCase()
    .replace(/\b(mr|mrs|ms|miss|dr|khun|k)\.?\s+/gi, '')
    .replace(/^คุณ\s*/g, '')
    .replace(/^k\./i, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim();
}

function normalizeWaDigits(raw?: string | null, defaultCountryCode = '66'): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits || digits.length < 9) return '';
  return formatPhoneForWhatsApp(digits, defaultCountryCode);
}

function buildPhoneVariantsForGuard(e164Digits: string): string[] {
  const variants = new Set<string>();
  if (!e164Digits) return [];
  variants.add(e164Digits);
  variants.add(`+${e164Digits}`);
  if (e164Digits.startsWith('66') && e164Digits.length >= 10) {
    const local = `0${e164Digits.slice(2)}`;
    variants.add(local);
  }
  return Array.from(variants);
}

export type VerifiedWhatsAppDeliveryRecipientResult =
  | {
      ok: true;
      targetE164: string;
      conversation: {
        id: string;
        externalContactId: string;
        contactName: string;
        contactPhone: string | null;
        customerId: string | null;
        customerName: string | null;
        brand: string | null;
        lastMessageAt: Date;
      };
      job: any;
      customer: any | null;
      brand: string;
      rawPhotos: string[];
      defaultCountryCode: string;
    }
  | {
      ok: false;
      reason: string;
      details?: Record<string, any>;
    };

/**
 * Strictly verifies whether a Job's delivery proof photos can be safely auto-sent
 * via WhatsApp to the exact right customer. Never guesses by name, never sends to
 * unverified phone numbers without an active WhatsApp conversation, and aborts on
 * any multi-customer / shared-phone / multi-conversation ambiguity.
 */
export async function resolveVerifiedWhatsAppDeliveryRecipient(
  jobId: string,
  options?: { ignoreAlreadySent?: boolean }
): Promise<VerifiedWhatsAppDeliveryRecipientResult> {
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) {
    return { ok: false, reason: 'job_not_found' };
  }

  // Layer 1: Linked Customer strictly by job.customerId (NEVER guess by customerName)
  const customer = job.customerId
    ? await prisma.customer.findUnique({ where: { id: job.customerId } })
    : null;

  // Layer 2: Parse adminNotesJson -> check already sent & explicit contactChannel
  let meta: Record<string, any> = {};
  if (job.adminNotesJson) {
    try {
      meta = JSON.parse(job.adminNotesJson) || {};
    } catch {}
  }

  if (!options?.ignoreAlreadySent && meta.isDeliveryPhotoSent === true) {
    return { ok: false, reason: 'already_sent' };
  }

  const contactChannel =
    typeof meta.contactChannel === 'string' ? meta.contactChannel.trim().toLowerCase() : '';
  if (contactChannel && contactChannel !== 'whatsapp') {
    return {
      ok: false,
      reason: 'channel_not_whatsapp',
      details: { contactChannel },
    };
  }

  // Layer 3: Must have at least 1 delivery proof photo
  const rawPhotos = parseJobDeliveryPhotos(job);
  if (rawPhotos.length === 0) {
    return { ok: false, reason: 'no_photos' };
  }

  // Layer 4: Load social config for defaultCountryCode
  const socialConfig = await loadSocialChannelConfig();
  const defaultCountryCode = socialConfig.whatsapp.defaultCountryCode || '66';

  const validJobPhone = isValidPhoneNumber(job.customerPhone) ? job.customerPhone.trim() : '';
  const jobE164 = validJobPhone ? normalizeWaDigits(validJobPhone, defaultCountryCode) : '';

  // Layer 5: Require an existing, active WhatsApp SocialConversation
  let matchedConv: {
    id: string;
    externalContactId: string;
    contactName: string;
    contactPhone: string | null;
    customerId: string | null;
    customerName: string | null;
    brand: string | null;
    lastMessageAt: Date;
  } | null = null;

  if (job.customerId) {
    const convsByCust = await prisma.socialConversation.findMany({
      where: {
        channel: 'whatsapp',
        customerId: job.customerId,
      },
      select: {
        id: true,
        externalContactId: true,
        contactName: true,
        contactPhone: true,
        customerId: true,
        customerName: true,
        brand: true,
        lastMessageAt: true,
      },
      orderBy: { lastMessageAt: 'desc' },
    });

    // Deduplicate by normalized E.164 WhatsApp number
    const byE164 = new Map<string, typeof convsByCust[number]>();
    for (const c of convsByCust) {
      const norm = normalizeWaDigits(c.externalContactId, defaultCountryCode);
      if (!norm) continue;
      if (!byE164.has(norm)) {
        byE164.set(norm, c);
      }
    }

    if (byE164.size === 1) {
      matchedConv = Array.from(byE164.values())[0];
    } else if (byE164.size > 1) {
      // Narrow down ONLY if jobE164 uniquely matches one of those conversations
      if (jobE164 && byE164.has(jobE164)) {
        matchedConv = byE164.get(jobE164)!;
      } else {
        return {
          ok: false,
          reason: 'ambiguous_multiple_wa_conversations',
          details: { count: byE164.size, numbers: Array.from(byE164.keys()) },
        };
      }
    }
  }

  // Path B: Exact E.164 phone match ONLY when Path A found 0
  if (!matchedConv && jobE164) {
    const exactConvs = await prisma.socialConversation.findMany({
      where: {
        channel: 'whatsapp',
        externalContactId: jobE164,
      },
      select: {
        id: true,
        externalContactId: true,
        contactName: true,
        contactPhone: true,
        customerId: true,
        customerName: true,
        brand: true,
        lastMessageAt: true,
      },
      orderBy: { lastMessageAt: 'desc' },
    });

    if (exactConvs.length === 1) {
      const candidate = exactConvs[0];
      if (candidate.customerId && job.customerId && candidate.customerId !== job.customerId) {
        return {
          ok: false,
          reason: 'conversation_owned_by_different_customer',
          details: { convCustomerId: candidate.customerId, jobCustomerId: job.customerId },
        };
      }
      matchedConv = candidate;
    } else if (exactConvs.length > 1) {
      return {
        ok: false,
        reason: 'ambiguous_multiple_wa_conversations',
        details: { count: exactConvs.length, jobE164 },
      };
    }
  }

  if (!matchedConv) {
    return { ok: false, reason: 'no_verified_wa_conversation' };
  }

  const targetE164 = normalizeWaDigits(matchedConv.externalContactId, defaultCountryCode);
  if (!targetE164) {
    return { ok: false, reason: 'invalid_conversation_phone' };
  }

  // Layer 6a: Cross-check job phone consistency with conversation phone
  if (jobE164 && jobE164 !== targetE164) {
    return {
      ok: false,
      reason: 'job_phone_mismatch_with_conversation',
      details: { jobE164, targetE164 },
    };
  }

  // Layer 6b: Shared-phone / hotel concierge guard (reject if >= 2 distinct Customer names share this phone)
  const phoneVariants = buildPhoneVariantsForGuard(targetE164);
  if (phoneVariants.length > 0) {
    const orFilters: any[] = phoneVariants.map((v) => ({ phone: v }));
    const tail9 = targetE164.slice(-9);
    if (tail9.length === 9) {
      orFilters.push({ phone: { endsWith: tail9 } });
    }
    const matchingCustomers = await prisma.customer.findMany({
      where: { OR: orFilters },
      select: { id: true, name: true, phone: true },
    });

    const verifiedSamePhone = matchingCustomers.filter(
      (c) => normalizeWaDigits(c.phone, defaultCountryCode) === targetE164
    );
    const distinctNames = new Set(
      verifiedSamePhone.map((c) => normalizeCustomerNameForGuard(c.name)).filter(Boolean)
    );
    if (distinctNames.size >= 2) {
      return {
        ok: false,
        reason: 'shared_phone_multiple_customers',
        details: {
          targetE164,
          distinctNames: Array.from(distinctNames),
        },
      };
    }
  }

  // Layer 6c: If contactChannel wasn't explicitly 'whatsapp', check if customer has a more recent LINE conversation
  if (contactChannel !== 'whatsapp' && job.customerId) {
    const recentLineConv = await prisma.socialConversation.findFirst({
      where: {
        channel: 'line',
        customerId: job.customerId,
      },
      orderBy: { lastMessageAt: 'desc' },
      select: { id: true, lastMessageAt: true },
    });
    if (
      recentLineConv &&
      recentLineConv.lastMessageAt.getTime() > matchedConv.lastMessageAt.getTime()
    ) {
      return {
        ok: false,
        reason: 'line_conversation_more_recent',
        details: {
          lineAt: recentLineConv.lastMessageAt.toISOString(),
          waAt: matchedConv.lastMessageAt.toISOString(),
        },
      };
    }
  }

  const brand = customer?.brand || matchedConv.brand || 'that_laundry_shop';

  return {
    ok: true,
    targetE164,
    conversation: matchedConv,
    job,
    customer,
    brand,
    rawPhotos,
    defaultCountryCode,
  };
}

/**
 * Sends delivery proof photos and review message for a strictly verified WhatsApp job.
 */
export async function sendDeliveryProofViaWhatsAppInternal(params: {
  jobId: string;
  actorName?: string;
}): Promise<{
  success: boolean;
  sentToPhone?: string;
  photoCount?: number;
  deliveryMethod?: 'whatsapp_gateway_api' | 'whatsapp_cloud_api';
  reason?: string;
  error?: string;
}> {
  if (isLiveMessagingDisabled()) {
    const reason = getLiveMessagingDisabledReason('WhatsApp');
    return { success: false, reason: 'env_disabled', error: reason };
  }

  try {
    const resolved = await resolveVerifiedWhatsAppDeliveryRecipient(params.jobId);
    if (!resolved.ok) {
      return { success: false, reason: resolved.reason };
    }

    const { targetE164, conversation, job, customer, brand, rawPhotos, defaultCountryCode } = resolved;

    const resolvedPhotos = await Promise.all(
      rawPhotos.slice(0, 4).map((u) => resolvePublicHttpsMediaUrl(u))
    );
    const httpsPhotos = resolvedPhotos.filter((u): u is string => Boolean(u));
    if (httpsPhotos.length === 0) {
      return {
        success: false,
        reason: 'no_public_https_photos',
        error: 'Delivery proof photos could not be resolved to public HTTPS URLs.',
      };
    }

    const branch = job.branchId
      ? await prisma.shopLocation.findUnique({ where: { id: job.branchId } }).catch(() => null)
      : null;
    const locationSignal = [
      job.dropoffLocation || '',
      job.pickupLocation || '',
      (job as any).deliveryAddress || '',
      customer?.defaultAddress || '',
      branch?.name || '',
      branch?.area || '',
      job.branchId || '',
    ].join(' ');
    const dLat = Number((job as any).dropoffLat ?? (job as any).pickupLat ?? 0);
    const dLng = Number((job as any).dropoffLng ?? (job as any).pickupLng ?? 0);
    const isPattayaCoords =
      dLat > 12.5 && dLat < 13.35 && dLng > 100.75 && dLng < 101.15;
    const isPattayaLocation =
      (branch?.area || '').toUpperCase() === 'PTY' ||
      isPattayaCoords ||
      /pattaya|พัทยา|chonburi|ชลบุรี|jomtien|จอมเทียน|naklua|นาเกลือ|pratumnak|พระตำหนัก|banglamung|บางละมุง/i.test(
        locationSignal
      );
    const googleReviewUrl = isPattayaLocation
      ? 'https://g.page/r/Ca87xY1AD8r3EBE/review'
      : 'https://g.page/r/CRQrSI5dp5a8EBE/review';

    const displayId = formatJobDisplayId(job.id);
    const customerDisplayName = job.customerName || customer?.name || 'Valued Customer';
    const dropoffText = job.dropoffLocation ? `\n📍 Location: ${job.dropoffLocation}` : '';
    const shopBrandLabel =
      brand === 'noname_laundry' ? 'NoName Laundry' : 'That Laundry Shop';

    const textMessage =
      `✨ Hello ${customerDisplayName},\nYour laundry order #${displayId} has been delivered! 🧺🚚${dropoffText}\n\nThank you for choosing ${shopBrandLabel}! 💚\nIf you are happy with our service, please give us an honest good review on Google:\n${googleReviewUrl}`;

    const socialConfig = await loadSocialChannelConfig();
    const waCreds = resolveWhatsAppCloudCredentials(socialConfig.whatsapp);
    const waQr = await getWhatsAppQrStatusAsync(true);

    const hasQrLinked = waQr.status === 'connected' || waQr.status === 'connecting';
    const CLOUD_FREE_WINDOW_MS = 23 * 60 * 60 * 1000;
    let isWithinFreeCloudWindow = false;
    if (waCreds.isConfigured) {
      const latestInbound = await prisma.socialMessage
        .findFirst({
          where: { conversationId: conversation.id, direction: 'inbound' },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        })
        .catch(() => null);
      isWithinFreeCloudWindow = Boolean(
        latestInbound?.createdAt &&
          Date.now() - latestInbound.createdAt.getTime() < CLOUD_FREE_WINDOW_MS
      );
    }

    let delivered = false;
    let deliveryMethod: 'whatsapp_gateway_api' | 'whatsapp_cloud_api' = 'whatsapp_gateway_api';
    let externalMessageId: string | undefined;
    let lastError: string | undefined;
    let waQrUncertain = false;
    let waNotOnWhatsApp = false;

    const trySendCloud = async (allowTemplateFallback: boolean) => {
      if (!waCreds.isConfigured) return false;
      const cloudRes = await sendWhatsAppCloudApiMessage({
        phoneNumberId: waCreds.phoneNumberId,
        accessToken: waCreds.accessToken,
        toPhoneE164: targetE164,
        customerName: customerDisplayName,
        text: textMessage,
        resolvedImageUrls: httpsPhotos,
        allowTemplateFallback,
      });
      if (cloudRes.delivered) {
        delivered = true;
        deliveryMethod = 'whatsapp_cloud_api';
        externalMessageId = cloudRes.externalMessageId;
        return true;
      }
      lastError = cloudRes.error || lastError;
      return false;
    };

    const trySendQr = async () => {
      if (!hasQrLinked) return false;
      const qrRes = await sendDirectWhatsAppQrMessage({
        phone: targetE164,
        countryCode: defaultCountryCode,
        text: textMessage,
        attachments: httpsPhotos.map((url, idx) => ({
          id: `att_wa_proof_${job.id}_${idx}`,
          type: 'image' as const,
          url,
          name: `delivery-proof-${displayId}-${idx + 1}.jpg`,
        })),
      });
      if (qrRes.ok) {
        delivered = true;
        deliveryMethod = 'whatsapp_gateway_api';
        if (qrRes.externalMessageId) {
          externalMessageId = qrRes.externalMessageId;
        }
        return true;
      }
      lastError = qrRes.error || lastError;
      if (qrRes.uncertain) {
        waQrUncertain = true;
      }
      if (qrRes.notOnWhatsApp) {
        waNotOnWhatsApp = true;
      }
      return false;
    };

    if (waCreds.isConfigured && isWithinFreeCloudWindow) {
      // Priority 1 (inside free 24h window): Meta Cloud API (zero E2EE desync, auto-syncs to WA App)
      await trySendCloud(false);
      // Priority 2: Direct WhatsApp QR fallback
      if (!delivered && hasQrLinked) {
        await trySendQr();
      }
    } else {
      // Priority 1 (outside 24h window or Cloud API unconfigured): Direct WhatsApp QR Bridge
      if (hasQrLinked) {
        await trySendQr();
      }
      // Priority 2: Meta Cloud API fallback (locked 0-Baht: never auto-fire paid template)
      if (!delivered && !waQrUncertain && !waNotOnWhatsApp && waCreds.isConfigured) {
        await trySendCloud(false);
      }
    }

    if (!delivered) {
      return {
        success: false,
        reason: waQrUncertain ? 'qr_uncertain' : 'delivery_failed',
        error: lastError || 'Failed to send delivery proof via WhatsApp.',
      };
    }

    let existingMeta: Record<string, any> = {};
    if (job.adminNotesJson) {
      try {
        existingMeta = JSON.parse(job.adminNotesJson) || {};
      } catch {}
    }

    const nowIso = new Date().toISOString();
    const actorName = params.actorName || 'WhatsApp Auto-Send';
    const nextMeta = {
      ...existingMeta,
      isDeliveryPhotoSent: true,
      deliveryPhotoSentAt: nowIso,
      deliveryPhotoSentBy: actorName,
      deliveryPhotoSentChannel: 'WhatsApp',
      deliveryPhotoSentWhatsAppPhone: targetE164,
      deliveryPhotoSentMessageText: textMessage,
    };

    const updatedJob = await prisma.job.update({
      where: { id: job.id },
      data: {
        adminNotesJson: JSON.stringify(nextMeta),
      },
    });

    await prisma.activityLog.create({
      data: {
        entityId: job.id,
        entityType: 'job',
        action: 'WHATSAPP_DELIVERY_PROOF_SENT',
        details: JSON.stringify({
          phone: targetE164,
          photoCount: httpsPhotos.length,
          deliveryMethod,
          sentBy: actorName,
          sentAt: nowIso,
        }),
        userName: actorName,
      },
    });

    try {
      await recordOutboundSocialMessageFromSystemInternal({
        channel: 'whatsapp',
        externalContactId: targetE164,
        contactName: customer?.name || job.customerName || undefined,
        contactPhone: targetE164,
        customerId: customer?.id || job.customerId || null,
        text: textMessage,
        imageUrls: httpsPhotos,
        senderName: actorName,
        messageId: `msg_wa_job_${job.id}`,
        externalMessageId,
        deliveryMethod,
      });
    } catch (inboxErr) {
      console.warn('[WhatsApp Auto-Send] Failed to record outbound message to Social Inbox:', inboxErr);
    }

    invalidateDbCache('jobs');
    await publishOrderEvent({
      type: 'job.updated',
      job: updatedJob,
      action: 'update',
      changedFields: ['adminNotesJson'],
      actorName,
    }).catch(() => {});

    return {
      success: true,
      sentToPhone: targetE164,
      photoCount: httpsPhotos.length,
      deliveryMethod,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Unexpected error sending via WhatsApp.',
    };
  }
}

/**
 * Post-upload hook called after a rider uploads a delivery proof photo.
 * Strictly guarded against local/staging sends, disabled setting, concurrent duplicates,
 * and ambiguous/unverified recipients.
 */
export async function tryAutoSendWhatsAppDeliveryProofOnUpload(jobId: string): Promise<void> {
  if (isLiveMessagingDisabled()) return;

  const inFlight = getInFlightJobIds();
  if (inFlight.has(jobId)) return;
  inFlight.add(jobId);

  try {
    const setting = await prisma.setting.findUnique({
      where: { key: 'whatsappAutoSendDeliveryPhoto' },
      select: { value: true },
    });
    if (setting?.value === 'false') {
      return;
    }

    const res = await sendDeliveryProofViaWhatsAppInternal({
      jobId,
      actorName: 'WhatsApp Auto-Send',
    });

    if (res.success) {
      console.log(
        `[WhatsApp Auto-Send] Automatically sent ${res.photoCount} delivery proof photo(s) for Job #${jobId} to +${res.sentToPhone} via ${res.deliveryMethod}`
      );
    } else if (res.reason) {
      console.log(
        `[WhatsApp Auto-Send] Skipped Job #${jobId}: ${res.reason}${res.error ? ` (${res.error})` : ''}`
      );
    }
  } catch (err) {
    console.warn(`[WhatsApp Auto-Send] Non-fatal error for job ${jobId}:`, err);
  } finally {
    inFlight.delete(jobId);
  }
}
