import { SocialChannel } from '@/types/social-inbox';

/**
 * Matches Meta WhatsApp Business-Scoped User IDs (BSUIDs) such as
 * `BD.13491208655302741918` or parent BSUIDs like `US.ENT.1234567890`.
 */
export function isWhatsAppBsuid(val?: string | null): boolean {
  const trimmed = String(val || '').trim();
  return /^[A-Z]{2}\.[A-Za-z0-9._-]{6,}$/.test(trimmed);
}

/**
 * Matches internal WhatsApp Linked Identity IDs stored as `lid:<digits>` or `<digits>(:<dev>)?@lid`.
 */
export function isWhatsAppLidId(val?: string | null): boolean {
  const trimmed = String(val || '').trim();
  return /^lid:\d{6,}$/i.test(trimmed) || /^\d{6,}(?::\d+)?@lid$/i.test(trimmed);
}

export function isWhatsAppNonPhoneId(val?: string | null): boolean {
  return isWhatsAppBsuid(val) || isWhatsAppLidId(val);
}

export function extractWhatsAppLidDigits(val?: string | null): string {
  const trimmed = String(val || '').trim();
  if (!trimmed) return '';
  return trimmed
    .replace(/^lid:/i, '')
    .split('@')[0]
    .split(':')[0]
    .replace(/\D/g, '');
}

export function normalizeWhatsAppLidContactId(val?: string | null): string {
  const digits = extractWhatsAppLidDigits(val);
  return digits.length >= 6 ? `lid:${digits}` : '';
}

/**
 * Formats a phone number into clean international E.164 digits (without '+') suitable for WhatsApp (wa.me / Cloud API).
 * Example:
 *  - ("081-234-5678", "66") -> "66812345678"
 *  - ("+65 9123 4567", "66") -> "6591234567"
 *  - ("66891112222", "66") -> "66891112222"
 */
export function formatPhoneForWhatsApp(rawPhone: string, defaultCountryCode = '66'): string {
  if (!rawPhone) return '';
  const trimmed = rawPhone.trim();
  const hasPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';

  const cleanCountry = (defaultCountryCode || '66').replace(/\D/g, '') || '66';

  // Auto-heal previously double-prefixed 10-digit international numbers (e.g., +6665xxxxxxxx -> 65xxxxxxxx)
  if (digits.startsWith(`${cleanCountry}65`) && digits.length === cleanCountry.length + 10) {
    digits = digits.slice(cleanCountry.length);
  }

  // If user explicitly started with '+' (e.g. +6591234567 or +660812345678)
  if (hasPlus) {
    if (digits.startsWith(`${cleanCountry}0`)) {
      return `${cleanCountry}${digits.slice(cleanCountry.length + 1)}`;
    }
    return digits;
  }

  // If starts with '00' international prefix
  if (digits.startsWith('00') && digits.length > 9) {
    return digits.slice(2);
  }

  // If local number starting with '0' (e.g., Thai 0812345678 -> 10 digits, or 021234567 -> 9 digits)
  if (digits.startsWith('0')) {
    return `${cleanCountry}${digits.replace(/^0+/, '')}`;
  }

  // If already starts with country code and has full international length
  if (digits.startsWith(cleanCountry) && digits.length >= 10) {
    return digits;
  }

  // If 7-9 digits without leading 0, prepend default country code (10+ digits without leading 0 are already international E.164 when default is 66, e.g. 65xxxxxxxx)
  if (digits.length >= 7 && digits.length <= 9) {
    return `${cleanCountry}${digits}`;
  }

  // When a non-Thai country code is explicitly selected (e.g. +1 US/CA, +44 UK, +91 IN, +86 CN) and user enters a 10-11 digit local number without leading 0 or country code
  if (
    cleanCountry !== '66' &&
    digits.length >= 10 &&
    digits.length <= 11 &&
    !digits.startsWith(cleanCountry) &&
    cleanCountry.length + digits.length <= 15
  ) {
    return `${cleanCountry}${digits}`;
  }

  return digits;
}

/**
 * Formats an E.164 digit string into a human-readable international display string.
 * Example: "66812345678" -> "+66 81 234 5678"
 */
export function formatDisplayPhone(rawPhone?: string | null, defaultCountryCode = '66'): string {
  if (!rawPhone || isWhatsAppNonPhoneId(rawPhone)) return '';
  const e164 = formatPhoneForWhatsApp(rawPhone, defaultCountryCode);
  if (!e164) return rawPhone;

  if (e164.startsWith('66') && e164.length === 11) {
    const p1 = e164.slice(2, 4);
    const p2 = e164.slice(4, 7);
    const p3 = e164.slice(7);
    return `+66 ${p1} ${p2} ${p3}`;
  }

  return `+${e164}`;
}

/**
 * Builds an official WhatsApp click-to-chat URL (`https://wa.me/<e164>?text=...`)
 */
export function buildWhatsAppUrl(
  rawPhone: string,
  messageText?: string,
  defaultCountryCode = '66'
): string {
  if (isWhatsAppNonPhoneId(rawPhone)) return 'https://web.whatsapp.com/';
  const e164 = formatPhoneForWhatsApp(rawPhone, defaultCountryCode);
  if (!e164) return 'https://web.whatsapp.com/';
  const baseUrl = `https://wa.me/${e164}`;
  if (messageText && messageText.trim()) {
    return `${baseUrl}?text=${encodeURIComponent(messageText.trim())}`;
  }
  return baseUrl;
}

/**
 * Builds a direct WhatsApp Web chat URL (`https://web.whatsapp.com/send?phone=<e164>&text=...`)
 * Opens directly inside WhatsApp Web without the intermediate wa.me landing page.
 */
export function buildWhatsAppWebUrl(
  rawPhone: string,
  messageText?: string,
  defaultCountryCode = '66'
): string {
  if (isWhatsAppNonPhoneId(rawPhone)) return 'https://web.whatsapp.com/';
  const e164 = formatPhoneForWhatsApp(rawPhone, defaultCountryCode);
  if (!e164) return 'https://web.whatsapp.com/';
  const params = new URLSearchParams({ phone: e164 });
  if (messageText && messageText.trim()) {
    params.set('text', messageText.trim());
  }
  return `https://web.whatsapp.com/send?${params.toString()}`;
}

/**
 * Builds a native WhatsApp Desktop / Mobile App protocol URL (`whatsapp://send?phone=<e164>&text=...`)
 */
export function buildWhatsAppProtocolUrl(
  rawPhone: string,
  messageText?: string,
  defaultCountryCode = '66'
): string {
  if (isWhatsAppNonPhoneId(rawPhone)) return 'whatsapp://';
  const e164 = formatPhoneForWhatsApp(rawPhone, defaultCountryCode);
  if (!e164) return 'whatsapp://';
  const params = new URLSearchParams({ phone: e164 });
  if (messageText && messageText.trim()) {
    params.set('text', messageText.trim());
  }
  return `whatsapp://send?${params.toString()}`;
}

/**
 * Normalizes a phone string for loose CRM customer matching (last 8-9 digits)
 */
export function normalizePhoneKey(raw?: string | null): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 9) {
    return digits.slice(-9);
  }
  return digits;
}

export function getChannelColorClasses(channel: SocialChannel): {
  badge: string;
  dot: string;
  border: string;
  lightBg: string;
} {
  switch (channel) {
    case 'whatsapp':
      return {
        badge: 'bg-[#25D366] text-white',
        dot: 'bg-[#25D366]',
        border: 'border-emerald-300',
        lightBg: 'bg-emerald-50/70 text-emerald-800',
      };
    case 'line':
      return {
        badge: 'bg-[#06C755] text-white',
        dot: 'bg-[#06C755]',
        border: 'border-green-300',
        lightBg: 'bg-green-50/70 text-green-800',
      };
    case 'email':
      return {
        badge: 'bg-[#EA4335] text-white',
        dot: 'bg-[#EA4335]',
        border: 'border-rose-300',
        lightBg: 'bg-rose-50/70 text-rose-800',
      };
    case 'facebook':
      return {
        badge: 'bg-[#0084FF] text-white',
        dot: 'bg-[#0084FF]',
        border: 'border-blue-300',
        lightBg: 'bg-blue-50/70 text-blue-800',
      };
    case 'instagram':
      return {
        badge: 'bg-gradient-to-r from-purple-600 via-pink-600 to-orange-500 text-white',
        dot: 'bg-pink-500',
        border: 'border-pink-300',
        lightBg: 'bg-pink-50/70 text-pink-800',
      };
    case 'telegram':
      return {
        badge: 'bg-[#229ED9] text-white',
        dot: 'bg-[#229ED9]',
        border: 'border-sky-300',
        lightBg: 'bg-sky-50/70 text-sky-800',
      };
    default:
      return {
        badge: 'bg-teal-600 text-white',
        dot: 'bg-teal-500',
        border: 'border-teal-300',
        lightBg: 'bg-teal-50/70 text-teal-800',
      };
  }
}

export const LINE_REPLY_TOKEN_WINDOW_MS = 19 * 60 * 1000;

export interface LineReplyQuotaStatus {
  mode: 'free_reply' | 'paid_push';
  remainingMinutes: number;
  isGroup: boolean;
}

const FOLLOWER_ONLY_TEXTS = new Set([
  'Connected via LINE Official Account (@thatlaundryshop)',
  '[Followed LINE OA]',
]);

export function getLineReplyQuotaStatus(
  conv:
    | {
        channel?: string;
        externalContactId?: string;
        lastMessageDirection?: string;
        lastMessageAt?: string;
        lastMessageText?: string;
      }
    | null
    | undefined,
  nowMs = Date.now()
): LineReplyQuotaStatus | null {
  if (!conv || conv.channel !== 'line') return null;

  const isGroup = /^[CR][0-9a-f]{32}$/i.test(conv.externalContactId || '');
  const isInbound = conv.lastMessageDirection === 'inbound';
  const lastText = (conv.lastMessageText || '').trim();
  const isFollowerPlaceholder = FOLLOWER_ONLY_TEXTS.has(lastText);

  if (isInbound && !isFollowerPlaceholder && conv.lastMessageAt) {
    const lastAtMs = new Date(conv.lastMessageAt).getTime();
    if (!Number.isNaN(lastAtMs)) {
      const elapsedMs = nowMs - lastAtMs;
      if (elapsedMs >= -60_000 && elapsedMs < LINE_REPLY_TOKEN_WINDOW_MS) {
        const remainingMs = Math.max(1, LINE_REPLY_TOKEN_WINDOW_MS - Math.max(0, elapsedMs));
        return {
          mode: 'free_reply',
          remainingMinutes: Math.max(1, Math.ceil(remainingMs / 60_000)),
          isGroup,
        };
      }
    }
  }

  return {
    mode: 'paid_push',
    remainingMinutes: 0,
    isGroup,
  };
}
