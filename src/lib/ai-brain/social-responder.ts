import { GoogleGenAI } from '@google/genai';
import { prisma } from '@/lib/prisma';
import {
  DEFAULT_SOCIAL_AI_REPLY_CONFIG,
  SocialAiDraftResult,
  SocialAiReplyConfig,
  SocialChannel,
  SocialConversation,
  SocialConversationAiMode,
  SocialConversationAiOverride,
  SocialMessage,
} from '@/types/social-inbox';
import {
  findSocialConversationById,
  queryConversationMessages,
  upsertSocialConversationRow,
} from '@/lib/social-inbox-internal';
import { dispatchOutboundSocialMessageInternal } from '@/lib/social-dispatch';
import { isLiveMessagingDisabled } from '@/lib/messaging-env-guard';
import { loadModelRoutingConfig, loadResolvedGeminiApiKey, loadResolvedOpenAiApiKey } from './model-routing';
import { isOpenAiModel } from './model-options';
import { runOpenAiChatCompletion } from './openai';

function parseAiJsonObject(raw: string): any {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('AI response is not valid JSON');
  }
}

const AI_REPLY_CONFIG_KEY = 'social_ai_reply_config_v1';
const AI_CONV_OVERRIDES_KEY = 'social_ai_conv_overrides_v1';
const AI_HANDOFF_TAG = 'ai_handoff';

// In-memory lock to prevent concurrent duplicate auto-replies on rapid bursts
const inFlightAutoReplyByConv = new Set<string>();

function sanitizeConfig(raw: any): SocialAiReplyConfig {
  const base = DEFAULT_SOCIAL_AI_REPLY_CONFIG;
  if (!raw || typeof raw !== 'object') return { ...base, channels: { ...base.channels }, afterHoursSchedule: { ...base.afterHoursSchedule }, handoffKeywords: [...base.handoffKeywords] };

  const mode =
    raw.mode === 'auto_reply' || raw.mode === 'after_hours_only' || raw.mode === 'draft_only'
      ? raw.mode
      : base.mode;

  const channels: Record<SocialChannel, boolean> = {
    whatsapp: typeof raw.channels?.whatsapp === 'boolean' ? raw.channels.whatsapp : base.channels.whatsapp,
    line: typeof raw.channels?.line === 'boolean' ? raw.channels.line : base.channels.line,
    email: typeof raw.channels?.email === 'boolean' ? raw.channels.email : base.channels.email,
    facebook: typeof raw.channels?.facebook === 'boolean' ? raw.channels.facebook : base.channels.facebook,
    instagram: typeof raw.channels?.instagram === 'boolean' ? raw.channels.instagram : base.channels.instagram,
    telegram: typeof raw.channels?.telegram === 'boolean' ? raw.channels.telegram : base.channels.telegram,
    wechat: typeof raw.channels?.wechat === 'boolean' ? raw.channels.wechat : base.channels.wechat,
  };

  const timeRe = /^\d{2}:\d{2}$/;
  const openTime = timeRe.test(String(raw.afterHoursSchedule?.openTime || ''))
    ? String(raw.afterHoursSchedule.openTime)
    : base.afterHoursSchedule.openTime;
  const closeTime = timeRe.test(String(raw.afterHoursSchedule?.closeTime || ''))
    ? String(raw.afterHoursSchedule.closeTime)
    : base.afterHoursSchedule.closeTime;
  const activeDays = Array.isArray(raw.afterHoursSchedule?.activeDays)
    ? raw.afterHoursSchedule.activeDays
        .map((d: any) => Number(d))
        .filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6)
    : [...base.afterHoursSchedule.activeDays];

  const handoffKeywords = Array.isArray(raw.handoffKeywords)
    ? raw.handoffKeywords
        .map((k: any) => String(k || '').trim())
        .filter(Boolean)
        .slice(0, 60)
    : [...base.handoffKeywords];

  return {
    enabled: Boolean(raw.enabled),
    mode,
    channels,
    afterHoursSchedule: {
      timezone: String(raw.afterHoursSchedule?.timezone || base.afterHoursSchedule.timezone),
      openTime,
      closeTime,
      activeDays,
    },
    senderDisplayName:
      String(raw.senderDisplayName || base.senderDisplayName).trim().slice(0, 40) ||
      base.senderDisplayName,
    brandPersona:
      String(raw.brandPersona ?? base.brandPersona).trim().slice(0, 1500) ||
      base.brandPersona,
    handoffKeywords,
    sendHandoffHoldingMessage:
      typeof raw.sendHandoffHoldingMessage === 'boolean'
        ? raw.sendHandoffHoldingMessage
        : base.sendHandoffHoldingMessage,
    pauseOnStaffReplyMinutes: Math.max(
      0,
      Math.min(1440, Number(raw.pauseOnStaffReplyMinutes ?? base.pauseOnStaffReplyMinutes) || 0)
    ),
    skipGroupChats:
      typeof raw.skipGroupChats === 'boolean' ? raw.skipGroupChats : base.skipGroupChats,
    maxAutoRepliesPerHourPerChat: Math.max(
      1,
      Math.min(50, Number(raw.maxAutoRepliesPerHourPerChat ?? base.maxAutoRepliesPerHourPerChat) || 8)
    ),
    minConfidenceToAutoSend: Math.max(
      0.3,
      Math.min(0.95, Number(raw.minConfidenceToAutoSend ?? base.minConfidenceToAutoSend) || 0.7)
    ),
  };
}

export async function loadSocialAiReplyConfig(): Promise<SocialAiReplyConfig> {
  try {
    const row = await prisma.setting.findUnique({
      where: { key: AI_REPLY_CONFIG_KEY },
      select: { value: true },
    });
    if (!row?.value) return sanitizeConfig(null);
    return sanitizeConfig(JSON.parse(row.value));
  } catch {
    return sanitizeConfig(null);
  }
}

export async function saveSocialAiReplyConfig(
  input: Partial<SocialAiReplyConfig>
): Promise<SocialAiReplyConfig> {
  const current = await loadSocialAiReplyConfig();
  const merged = sanitizeConfig({
    ...current,
    ...input,
    channels: { ...current.channels, ...(input.channels || {}) },
    afterHoursSchedule: {
      ...current.afterHoursSchedule,
      ...(input.afterHoursSchedule || {}),
    },
  });
  await prisma.setting.upsert({
    where: { key: AI_REPLY_CONFIG_KEY },
    create: { key: AI_REPLY_CONFIG_KEY, value: JSON.stringify(merged) },
    update: { value: JSON.stringify(merged) },
  });
  return merged;
}

export async function loadSocialConversationAiOverrides(): Promise<
  Record<string, SocialConversationAiOverride>
> {
  try {
    const row = await prisma.setting.findUnique({
      where: { key: AI_CONV_OVERRIDES_KEY },
      select: { value: true },
    });
    if (!row?.value) return {};
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function setSocialConversationAiOverride(params: {
  conversationId: string;
  mode: SocialConversationAiMode;
  handoffReason?: string;
  handoffAt?: string;
  clearHandoff?: boolean;
  updatedByName?: string;
}): Promise<Record<string, SocialConversationAiOverride>> {
  const map = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${AI_CONV_OVERRIDES_KEY}))`;
    const row = await tx.setting.findUnique({
      where: { key: AI_CONV_OVERRIDES_KEY },
      select: { value: true },
    });
    let currentMap: Record<string, SocialConversationAiOverride> = {};
    if (row?.value) {
      try {
        const parsed = JSON.parse(row.value);
        if (parsed && typeof parsed === 'object') currentMap = parsed;
      } catch {}
    }

    const prev = currentMap[params.conversationId];
    const nextEntry: SocialConversationAiOverride = {
      mode: params.mode,
      handoffReason: params.clearHandoff
        ? undefined
        : params.handoffReason !== undefined
        ? params.handoffReason
        : prev?.handoffReason,
      handoffAt: params.clearHandoff
        ? undefined
        : params.handoffAt !== undefined
        ? params.handoffAt
        : prev?.handoffAt,
      updatedAt: new Date().toISOString(),
      updatedByName: params.updatedByName,
    };

    if (nextEntry.mode === 'inherit' && !nextEntry.handoffReason) {
      delete currentMap[params.conversationId];
    } else {
      currentMap[params.conversationId] = nextEntry;
    }

    // Keep map tidy (cap at 1000 most recent overrides)
    const keys = Object.keys(currentMap);
    if (keys.length > 1000) {
      const sorted = keys.sort(
        (a, b) =>
          new Date(currentMap[b]?.updatedAt || 0).getTime() -
          new Date(currentMap[a]?.updatedAt || 0).getTime()
      );
      for (const oldKey of sorted.slice(1000)) {
        delete currentMap[oldKey];
      }
    }

    await tx.setting.upsert({
      where: { key: AI_CONV_OVERRIDES_KEY },
      create: { key: AI_CONV_OVERRIDES_KEY, value: JSON.stringify(currentMap) },
      update: { value: JSON.stringify(currentMap) },
    });

    return currentMap;
  });

  // Sync the `ai_handoff` tag on the conversation row for instant visibility in inbox lists
  const persistedEntry = map[params.conversationId];
  try {
    const conv = await findSocialConversationById(params.conversationId);
    if (conv) {
      const existingTags = Array.isArray(conv.tags) ? conv.tags : [];
      const hasTag = existingTags.includes(AI_HANDOFF_TAG);
      const shouldHaveTag = Boolean(persistedEntry?.handoffReason);
      if (hasTag !== shouldHaveTag) {
        const nextTags = shouldHaveTag
          ? [...existingTags, AI_HANDOFF_TAG]
          : existingTags.filter((t) => t !== AI_HANDOFF_TAG);
        const updatedConv: SocialConversation = {
          ...conv,
          tags: nextTags,
          updatedAt: new Date().toISOString(),
        };
        await upsertSocialConversationRow(updatedConv);
        try {
          const { publishOrderEvent } = await import('@/lib/realtime-bus');
          await publishOrderEvent({
            type: 'social.updated',
            jobId: `__SOCIAL_AI_${conv.id}_${Date.now()}`,
            updatedAt: new Date(),
          });
        } catch {}
      }
    }
  } catch {}

  return map;
}

/**
 * Returns true if the current local time in `schedule.timezone` is OUTSIDE business open hours.
 */
export function isCurrentlyAfterHours(
  schedule: SocialAiReplyConfig['afterHoursSchedule'],
  now: Date = new Date()
): boolean {
  try {
    const tz = schedule.timezone || 'Asia/Bangkok';
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const weekdayStr = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    const dayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    const dayNum = dayMap[weekdayStr] ?? 1;
    if (!schedule.activeDays.includes(dayNum)) {
      return true; // Closed all day -> after hours
    }

    const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    const nowMinutes = hour * 60 + minute;

    const [openH, openM] = (schedule.openTime || '09:00').split(':').map(Number);
    const [closeH, closeM] = (schedule.closeTime || '20:00').split(':').map(Number);
    const openMinutes = (openH || 0) * 60 + (openM || 0);
    const closeMinutes = (closeH || 0) * 60 + (closeM || 0);

    if (closeMinutes === openMinutes) {
      return false; // 24-hour open schedule
    }
    if (closeMinutes === 0) {
      // Closing at 00:00 (midnight)
      return nowMinutes < openMinutes;
    }
    if (closeMinutes > openMinutes) {
      return nowMinutes < openMinutes || nowMinutes >= closeMinutes;
    }
    // Overnight schedule (e.g. open 18:00, close 02:00) -> closed between closeMinutes and openMinutes
    return nowMinutes >= closeMinutes && nowMinutes < openMinutes;
  } catch {
    return false;
  }
}

async function loadActiveBusinessMemories(): Promise<
  Array<{ category: string; title: string; content: string }>
> {
  try {
    const rows = await prisma.$queryRawUnsafe<
      Array<{ category: string; title: string; content: string }>
    >(
      `SELECT "category", "title", "content"
       FROM "AiBrainMemory"
       WHERE "isActive" = true
       ORDER BY
         CASE WHEN "category" = 'customer_communication' THEN 0 ELSE 1 END ASC,
         "confidence" DESC,
         "updatedAt" DESC
       LIMIT 45`
    );
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

async function loadCustomerAndJobsContext(conv: SocialConversation): Promise<{
  summaryText: string;
  hasCustomerProfile: boolean;
  activeJobsCount: number;
}> {
  try {
    let customer: any = null;
    if (conv.customerId) {
      customer = await prisma.customer.findUnique({
        where: { id: conv.customerId },
        select: {
          id: true,
          name: true,
          phone: true,
          defaultAddress: true,
          creditBalance: true,
          tier: true,
          isMember: true,
          memberId: true,
          isVIP: true,
          isCorporate: true,
          companyName: true,
          language: true,
          remark: true,
        },
      });
    }

    if (!customer && conv.contactPhone) {
      const digits = conv.contactPhone.replace(/\D/g, '');
      const tail = digits.slice(-9);
      if (tail.length >= 8) {
        customer = await prisma.customer.findFirst({
          where: { phone: { contains: tail } },
          select: {
            id: true,
            name: true,
            phone: true,
            defaultAddress: true,
            creditBalance: true,
            tier: true,
            isMember: true,
            memberId: true,
            isVIP: true,
            isCorporate: true,
            companyName: true,
            language: true,
            remark: true,
          },
        });
      }
    }

    if (!customer) {
      return {
        summaryText: 'No linked CRM customer profile yet (new or unlinked contact).',
        hasCustomerProfile: false,
        activeJobsCount: 0,
      };
    }

    const recentJobs = await prisma.job.findMany({
      where: { customerId: customer.id },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        type: true,
        status: true,
        serviceType: true,
        scheduledAt: true,
        completedAt: true,
        pickupLocation: true,
        dropoffLocation: true,
        totalAmount: true,
        isPaid: true,
        paymentMethod: true,
        createdAt: true,
      },
    });

    const activeJobs = recentJobs.filter(
      (j) => !['completed', 'cancelled', 'delivered'].includes(String(j.status || '').toLowerCase())
    );

    const profileLines = [
      `Customer Name: ${customer.name}`,
      customer.memberId ? `Member ID: #${customer.memberId}` : null,
      customer.isVIP ? 'VIP Customer: Yes' : null,
      customer.isCorporate ? `Corporate: Yes (${customer.companyName || 'Corporate'})` : null,
      customer.isMember ? `Member Tier: ${customer.tier || 'Member'}` : null,
      `Wallet / Credit Balance: ฿${Number(customer.creditBalance || 0).toLocaleString()}`,
      customer.defaultAddress ? `Saved Address: ${customer.defaultAddress}` : null,
      customer.language ? `Preferred Language: ${customer.language}` : null,
      customer.remark ? `Staff Remark: ${customer.remark.slice(0, 200)}` : null,
    ].filter(Boolean);

    const jobLines =
      recentJobs.length > 0
        ? recentJobs.map((j, idx) => {
            const sched = j.scheduledAt
              ? new Date(j.scheduledAt).toLocaleString('en-GB', {
                  timeZone: 'Asia/Bangkok',
                  day: '2-digit',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : 'N/A';
            const amt =
              typeof j.totalAmount === 'number' && j.totalAmount > 0
                ? `฿${j.totalAmount.toLocaleString()} (${j.isPaid ? 'PAID' : 'UNPAID'})`
                : j.isPaid
                ? 'PAID'
                : 'Amount pending';
            return `  ${idx + 1}. [${j.type || 'job'}] Status: ${j.status} | Service: ${
              j.serviceType || 'Standard'
            } | Scheduled: ${sched} | ${amt} | Location: ${j.pickupLocation || j.dropoffLocation || '-'}`;
          })
        : ['  (No recent laundry orders found)'];

    return {
      summaryText: [...profileLines, 'Recent Laundry Orders:', ...jobLines].join('\n'),
      hasCustomerProfile: true,
      activeJobsCount: activeJobs.length,
    };
  } catch {
    return {
      summaryText: 'CRM context unavailable.',
      hasCustomerProfile: false,
      activeJobsCount: 0,
    };
  }
}

const CUSTOMER_REPLY_SCHEMA = {
  type: 'object',
  properties: {
    replyText: {
      type: 'string',
      description:
        'The ready-to-send customer reply in the customer exact language (Thai, English, etc.). Natural, warm, concise, and ready for WhatsApp/LINE/Social/Email without markdown code fences or meta commentary.',
    },
    detectedLanguage: {
      type: 'string',
      description: 'ISO-like short language code of the customer message, e.g. "th", "en", "zh", "ja".',
    },
    confidence: {
      type: 'number',
      description: 'Confidence score from 0.0 to 1.0 that this reply accurately and safely answers the customer.',
    },
    needsHumanHandoff: {
      type: 'boolean',
      description:
        'Set true if the customer has a complaint, damaged/missing garment, refund/compensation request, complex booking reschedule/cancellation, explicitly asks for a human/manager, or asks something not answerable from the provided knowledge/orders.',
    },
    handoffReason: {
      type: 'string',
      description:
        'If needsHumanHandoff is true, a short English/Thai summary (max 120 chars) telling staff why human attention is needed. Otherwise empty string.',
    },
    suggestedAction: {
      type: 'string',
      description:
        'Optional short internal tip for staff (max 120 chars), e.g. "Verify rider ETA for Order #..." or empty string.',
    },
  },
  required: [
    'replyText',
    'detectedLanguage',
    'confidence',
    'needsHumanHandoff',
    'handoffReason',
    'suggestedAction',
  ],
};

function detectKeywordHandoff(text: string, keywords: string[]): string | null {
  const lower = (text || '').toLowerCase();
  if (!lower) return null;
  for (const kw of keywords) {
    const clean = kw.trim().toLowerCase();
    if (clean && lower.includes(clean)) {
      return `Matched handoff keyword: "${kw.trim()}"`;
    }
  }
  return null;
}

export async function generateAiCustomerReplyDraft(params: {
  conversationId: string;
  instruction?: string;
  tone?: 'friendly' | 'concise' | 'formal';
}): Promise<{ success: boolean; draft?: SocialAiDraftResult; error?: string }> {
  try {
    const [conv, config, keyInfo, openAiKeyInfo, routing, memories] = await Promise.all([
      findSocialConversationById(params.conversationId),
      loadSocialAiReplyConfig(),
      loadResolvedGeminiApiKey(),
      loadResolvedOpenAiApiKey(),
      loadModelRoutingConfig(),
      loadActiveBusinessMemories(),
    ]);

    if (!conv) {
      return { success: false, error: 'Conversation not found.' };
    }

    const primaryModel = routing.chat || 'gemini-2.5-flash';
    const fallbackModel = routing.fallback || 'gemini-2.5-flash';
    const needsOpenAi = isOpenAiModel(primaryModel) && isOpenAiModel(fallbackModel);
    const needsGemini = !isOpenAiModel(primaryModel) && !isOpenAiModel(fallbackModel);

    if (needsOpenAi && !openAiKeyInfo.apiKey) {
      return {
        success: false,
        error: 'OpenAI (ChatGPT) API key is not configured. Please add it in AI Brain -> Models.',
      };
    }
    if (needsGemini && !keyInfo.apiKey) {
      return {
        success: false,
        error: 'Gemini API key is not configured. Please add it in AI Brain -> Models or .env.',
      };
    }
    if (!keyInfo.apiKey && !openAiKeyInfo.apiKey) {
      return {
        success: false,
        error: 'No AI API key is configured. Please add an OpenAI (ChatGPT) or Gemini API key in AI Brain -> Models.',
      };
    }

    const [recentMessages, crmCtx] = await Promise.all([
      queryConversationMessages(conv.id, 18),
      loadCustomerAndJobsContext(conv),
    ]);

    const sortedMsgs = [...recentMessages].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );

    const transcript =
      sortedMsgs.length > 0
        ? sortedMsgs
            .map((m) => {
              const who =
                m.direction === 'inbound'
                  ? `Customer (${m.senderName || conv.contactName})`
                  : m.senderRole === 'ai'
                  ? `AI Assistant`
                  : `Staff (${m.senderName || 'Team'})`;
              const attInfo =
                m.attachments && m.attachments.length > 0
                  ? ` [Attachments: ${m.attachments.map((a) => a.type).join(', ')}]`
                  : '';
              return `[${m.createdAt}] ${who}: ${m.text || ''}${attInfo}`;
            })
            .join('\n')
        : '(No prior messages in thread)';

    const memoryBlock =
      memories.length > 0
        ? memories
            .map((m) => `- [${m.category}] ${m.title}: ${m.content}`)
            .join('\n')
        : '- Brand: That Laundry Shop / Noname Laundry (Bangkok laundry, dry cleaning, wash & fold, ironing, pickup & delivery service).';

    const brandLabel =
      conv.brand === 'noname_laundry' ? 'Noname Laundry' : 'That Laundry Shop';
    const toneGuide =
      params.tone === 'concise'
        ? 'Keep the reply ultra-short (1-2 sentences max).'
        : params.tone === 'formal'
        ? 'Use a polished, formal customer service tone.'
        : 'Use a warm, friendly, helpful concierge tone (concise, easy to read on mobile chat).';

    const nowBangkok = new Date().toLocaleString('en-GB', {
      timeZone: 'Asia/Bangkok',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const systemInstruction = `You are the live customer support AI responder for ${brandLabel} on ${conv.channel.toUpperCase()}.
Current Bangkok Time: ${nowBangkok}.

PERSONA & STYLE:
${config.brandPersona}
${toneGuide}

STRICT RULES:
1. LANGUAGE MATCHING: Always reply in the SAME language the customer used in their latest message (if Thai, use polite Thai ending with ค่ะ/นะคะ; if English, natural polite English; if another language, match it).
2. ACCURACY FIRST: Only state prices, opening hours, pickup/delivery rules, or order details that appear in the BUSINESS KNOWLEDGE or CUSTOMER CRM & ORDERS below. NEVER fabricate prices, rider ETAs, or promo codes.
3. CHANNEL FORMATTING: Write plain chat text suitable for ${conv.channel} (short paragraphs, light emoji okay for WhatsApp/LINE, professional greeting/sign-off for Email). Do NOT use markdown bold (**text**) on WhatsApp/LINE unless appropriate.
4. SMART HANDOFF: Set needsHumanHandoff=true if the customer:
   - Reports a complaint, damaged/stained/missing garment, or requests a refund/compensation
   - Requests a complex booking cancellation, urgent rider reroute, or special exception
   - Explicitly asks to talk to a human, staff member, or manager
   - Asks a specific operational question (like exact rider location or custom stain quote) that is NOT in the provided context
   Even when needsHumanHandoff=true, still provide a polite, reassuring draft replyText in the customer's language (e.g. acknowledging their concern and letting them know our team is checking right away).
5. Return ONLY valid JSON matching the schema.`;

    const userPrompt = `=== BUSINESS KNOWLEDGE (AI BRAIN MEMORIES) ===
${memoryBlock}

=== CUSTOMER CRM & ACTIVE ORDERS ===
Channel: ${conv.channel}
Contact Name: ${conv.contactName}
${crmCtx.summaryText}

=== RECENT CONVERSATION TRANSCRIPT ===
${transcript}
${
  params.instruction?.trim()
    ? `\n=== STAFF INSTRUCTION FOR THIS DRAFT ===\n${params.instruction.trim()}`
    : ''
}

Generate the best next reply to the customer.`;

    const geminiClient = keyInfo.apiKey ? new GoogleGenAI({ apiKey: keyInfo.apiKey }) : null;

    const callModel = async (modelName: string) => {
      if (isOpenAiModel(modelName)) {
        if (!openAiKeyInfo.apiKey) {
          throw new Error(`OpenAI API key is not configured for "${modelName}".`);
        }
        const res = await runOpenAiChatCompletion({
          apiKey: openAiKeyInfo.apiKey,
          model: modelName,
          systemInstruction: `${systemInstruction}\n\nIMPORTANT: Return ONLY a valid JSON object matching this exact schema:\n${JSON.stringify(CUSTOMER_REPLY_SCHEMA)}`,
          userText: userPrompt,
          jsonMode: true,
        });
        if (!res?.outputText) return null;
        return { text: res.outputText, modelUsed: res.modelUsed };
      }

      if (!geminiClient) {
        throw new Error(`Gemini API key is not configured for "${modelName}".`);
      }
      const interaction = await geminiClient.interactions.create({
        model: modelName,
        system_instruction: systemInstruction,
        input: userPrompt,
        response_format: CUSTOMER_REPLY_SCHEMA,
        store: false,
      });
      const text = interaction.output_text?.trim() || '';
      if (!text) return null;
      return { text, modelUsed: modelName };
    };

    let rawResult: { text: string; modelUsed: string } | null = null;
    try {
      rawResult = await callModel(primaryModel);
    } catch (err) {
      if (fallbackModel && fallbackModel !== primaryModel) {
        console.warn(
          `[SocialAiResponder] Primary model "${primaryModel}" failed; retrying "${fallbackModel}":`,
          err instanceof Error ? err.message : err
        );
        rawResult = await callModel(fallbackModel);
      } else {
        throw err;
      }
    }

    if (!rawResult?.text) {
      return { success: false, error: 'AI returned an empty response.' };
    }

    const parsed = parseAiJsonObject(rawResult.text);
    const latestInbound = [...sortedMsgs].reverse().find((m) => m.direction === 'inbound');
    const keywordHit = latestInbound
      ? detectKeywordHandoff(latestInbound.text, config.handoffKeywords)
      : null;

    const needsHumanHandoff = Boolean(parsed.needsHumanHandoff) || Boolean(keywordHit);
    const handoffReason =
      String(parsed.handoffReason || '').trim() || keywordHit || undefined;

    const draft: SocialAiDraftResult = {
      replyText: String(parsed.replyText || '').trim(),
      detectedLanguage: String(parsed.detectedLanguage || 'en').trim().slice(0, 10),
      confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0.8))),
      needsHumanHandoff,
      handoffReason,
      suggestedAction: String(parsed.suggestedAction || '').trim() || undefined,
      modelUsed: rawResult.modelUsed,
      contextUsed: {
        memoriesCount: memories.length,
        recentMessagesCount: sortedMsgs.length,
        hasCustomerProfile: crmCtx.hasCustomerProfile,
        activeJobsCount: crmCtx.activeJobsCount,
      },
    };

    if (!draft.replyText) {
      return { success: false, error: 'AI did not produce a reply text.' };
    }

    return { success: true, draft };
  } catch (err: any) {
    console.error('[generateAiCustomerReplyDraft] Error:', err);
    return {
      success: false,
      error: err?.message || 'Failed to generate AI reply draft.',
    };
  }
}

/**
 * Background hook invoked after a fresh live inbound customer message is saved.
 * Never throws and never blocks webhook responses.
 */
export async function maybeAutoReplyToInboundMessage(params: {
  conversation: SocialConversation;
  message: SocialMessage;
  isHistorySync?: boolean;
}): Promise<void> {
  const { conversation, message, isHistorySync } = params;

  try {
    if (isLiveMessagingDisabled()) return;
    if (isHistorySync) return;
    if (message.direction !== 'inbound') return;

    // Ignore stale/replayed messages older than 5 minutes
    const msgAgeMs = Date.now() - new Date(message.createdAt).getTime();
    if (Number.isFinite(msgAgeMs) && msgAgeMs > 5 * 60 * 1000) return;

    // Require meaningful text (avoid replying blindly to empty sticker/receipt webhooks)
    const cleanText = (message.text || '').trim();
    if (!cleanText || cleanText.length < 2) return;

    if (inFlightAutoReplyByConv.has(conversation.id)) return;

    const [config, overrides] = await Promise.all([
      loadSocialAiReplyConfig(),
      loadSocialConversationAiOverrides(),
    ]);

    const convOverride = overrides[conversation.id];

    // If explicitly paused (e.g. staff paused or previous smart handoff), do not auto-reply
    if (convOverride?.mode === 'paused') return;

    // Skip LINE and WhatsApp group chats if configured
    if (config.skipGroupChats) {
      if (
        conversation.channel === 'line' &&
        /^[CR][0-9a-f]{32}$/i.test(conversation.externalContactId || '')
      ) {
        return;
      }
      if (
        conversation.channel === 'whatsapp' &&
        (/@g\.us$/i.test(conversation.externalContactId || '') ||
          (Array.isArray(conversation.tags) && conversation.tags.includes('WhatsApp Group')))
      ) {
        return;
      }
    }

    // Determine if auto-reply is active for this conversation
    const forcedOnForConv = convOverride?.mode === 'on';
    if (!forcedOnForConv) {
      if (!config.enabled) return;
      if (config.mode === 'draft_only') return;
      if (!config.channels[conversation.channel]) return;
      if (
        config.mode === 'after_hours_only' &&
        !isCurrentlyAfterHours(config.afterHoursSchedule)
      ) {
        return;
      }
    }

    // Check recent thread activity: staff cooldown + hourly AI rate limit
    const recentMsgs = await queryConversationMessages(conversation.id, 25);
    const nowMs = Date.now();
    const inboundTsMs = new Date(message.createdAt).getTime();

    // Cross-instance DB dedup: skip if an AI reply already exists at/after this inbound message or within the last 15s
    const alreadyRepliedByAi = recentMsgs.some((m) => {
      if (m.direction !== 'outbound' || m.senderRole !== 'ai') return false;
      const mTs = new Date(m.createdAt).getTime();
      if (Number.isFinite(inboundTsMs) && mTs >= inboundTsMs) return true;
      return nowMs - mTs < 15_000;
    });
    if (alreadyRepliedByAi) return;

    if (config.pauseOnStaffReplyMinutes > 0) {
      const cooldownMs = config.pauseOnStaffReplyMinutes * 60 * 1000;
      const recentHumanStaffMsg = recentMsgs.find(
        (m) =>
          m.direction === 'outbound' &&
          m.senderRole !== 'ai' &&
          nowMs - new Date(m.createdAt).getTime() < cooldownMs
      );
      if (recentHumanStaffMsg) return;
    }

    const oneHourAgoMs = nowMs - 60 * 60 * 1000;
    const recentAiCount = recentMsgs.filter(
      (m) =>
        m.direction === 'outbound' &&
        m.senderRole === 'ai' &&
        new Date(m.createdAt).getTime() >= oneHourAgoMs
    ).length;
    if (recentAiCount >= config.maxAutoRepliesPerHourPerChat) return;

    inFlightAutoReplyByConv.add(conversation.id);
    try {
      const result = await generateAiCustomerReplyDraft({
        conversationId: conversation.id,
      });
      if (!result.success || !result.draft) return;

      const { draft } = result;
      const shouldHandoff =
        draft.needsHumanHandoff || draft.confidence < config.minConfidenceToAutoSend;

      if (shouldHandoff) {
        const reason =
          draft.handoffReason ||
          `Low AI confidence (${Math.round(draft.confidence * 100)}%) — needs staff review`;

        await setSocialConversationAiOverride({
          conversationId: conversation.id,
          mode: 'paused',
          handoffReason: reason,
          handoffAt: new Date().toISOString(),
          updatedByName: 'AI Smart Handoff',
        });

        if (config.sendHandoffHoldingMessage) {
          const isThai =
            draft.detectedLanguage.toLowerCase().startsWith('th') ||
            /[\u0E00-\u0E7F]/.test(cleanText);
          const holdingText = isThai
            ? 'รับทราบเรื่องแล้วค่ะ ขอส่งต่อให้เจ้าหน้าที่ดูแลและตรวจสอบให้คุณลูกค้าโดยด่วนนะคะ 🙏'
            : 'Thank you for letting us know! I am connecting you with our team right away so a staff member can assist you directly. 🙏';

          await dispatchOutboundSocialMessageInternal({
            conversationId: conversation.id,
            text: holdingText,
            senderName: config.senderDisplayName || 'AI Assistant',
            senderId: 'ai_auto_reply',
            senderRole: 'ai',
            preserveUnreadCount: true, // Keep unread so staff definitely see the handoff!
          });
        }
        return;
      }

      // Safe & confident -> send live reply!
      await dispatchOutboundSocialMessageInternal({
        conversationId: conversation.id,
        text: draft.replyText,
        senderName: config.senderDisplayName || 'AI Assistant',
        senderId: 'ai_auto_reply',
        senderRole: 'ai',
      });
    } finally {
      inFlightAutoReplyByConv.delete(conversation.id);
    }
  } catch (err) {
    console.error('[maybeAutoReplyToInboundMessage] Error:', err);
  }
}
