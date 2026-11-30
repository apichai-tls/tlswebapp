import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { patchSettingsInCache } from '@/lib/db-cache';
import { assertSessionSecretConfigured } from '@/lib/server-auth';

export const TELEGRAM_AUTH_SETTING_KEY = 'telegramAuthConfig';
export const TRUST_DEVICE_COOKIE_NAME = 'tls_2fa_trust';
export const OTP_TTL_MINUTES = 5;
export const LINK_TTL_MINUTES = 15;

export interface TelegramAuthConfig {
  enabled: boolean;
  requireAllUsers: boolean;
  requireBindingOnLogin: boolean;
  trustDeviceDays: number;
  botToken: string;
  botUsername: string;
  webhookSecret: string;
}

export interface MaskedTelegramAuthConfig {
  enabled: boolean;
  requireAllUsers: boolean;
  requireBindingOnLogin: boolean;
  trustDeviceDays: number;
  botTokenMasked: string;
  hasBotToken: boolean;
  botUsername: string;
  hasWebhookSecret: boolean;
}

export interface StaffTelegramLinkRecord {
  userId: string;
  telegramChatId: string;
  telegramUsername: string | null;
  telegramFirstName: string | null;
  twoFactorEnabled: boolean;
  linkedAt: string;
  updatedAt: string;
}

export type TwoFactorEvalResult =
  | { status: 'bypass' }
  | {
      status: 'otp_required';
      challengeId: string;
      maskedTelegram: string;
      expiresAt: string;
      trustDeviceDays: number;
    }
  | {
      status: 'link_required';
      challengeId: string;
      deepLinkUrl: string;
      botUsername: string;
      expiresAt: string;
    }
  | {
      status: 'error';
      error: string;
    };

const globalForTelegramAuth = globalThis as typeof globalThis & {
  __tlsTelegramAuthSchemaReady?: Promise<void>;
  __tlsTelegramAuthUpdateOffset?: number;
};

/**
 * Ensures dedicated Telegram 2FA & OTP tables exist idempotently even if
 * `prisma db push` hasn't been executed on an environment yet.
 */
export async function ensureTelegramAuthSchema(): Promise<void> {
  if (!globalForTelegramAuth.__tlsTelegramAuthSchemaReady) {
    globalForTelegramAuth.__tlsTelegramAuthSchemaReady = (async () => {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "StaffTelegramAuth" (
          "userId" TEXT NOT NULL,
          "telegramChatId" TEXT NOT NULL,
          "telegramUsername" TEXT,
          "telegramFirstName" TEXT,
          "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT true,
          "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "StaffTelegramAuth_pkey" PRIMARY KEY ("userId")
        );
      `);
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS "StaffTelegramAuth_telegramChatId_idx"
        ON "StaffTelegramAuth"("telegramChatId");
      `);
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "AuthOtpChallenge" (
          "id" TEXT NOT NULL,
          "userId" TEXT NOT NULL,
          "purpose" TEXT NOT NULL,
          "codeHash" TEXT NOT NULL,
          "linkToken" TEXT,
          "rememberMe" BOOLEAN NOT NULL DEFAULT false,
          "attempts" INTEGER NOT NULL DEFAULT 0,
          "maxAttempts" INTEGER NOT NULL DEFAULT 5,
          "expiresAt" TIMESTAMP(3) NOT NULL,
          "consumedAt" TIMESTAMP(3),
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "AuthOtpChallenge_pkey" PRIMARY KEY ("id")
        );
      `);
      await prisma.$executeRawUnsafe(`
        CREATE UNIQUE INDEX IF NOT EXISTS "AuthOtpChallenge_linkToken_key"
        ON "AuthOtpChallenge"("linkToken");
      `);
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS "AuthOtpChallenge_userId_purpose_createdAt_idx"
        ON "AuthOtpChallenge"("userId", "purpose", "createdAt" DESC);
      `);
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS "AuthOtpChallenge_expiresAt_idx"
        ON "AuthOtpChallenge"("expiresAt");
      `);
    })().catch((err) => {
      globalForTelegramAuth.__tlsTelegramAuthSchemaReady = undefined;
      throw err;
    });
  }
  return globalForTelegramAuth.__tlsTelegramAuthSchemaReady;
}

function defaultTelegramAuthConfig(): TelegramAuthConfig {
  return {
    enabled: false,
    requireAllUsers: true,
    requireBindingOnLogin: true,
    trustDeviceDays: 30,
    botToken: (process.env.TELEGRAM_AUTH_BOT_TOKEN || '').trim(),
    botUsername: (process.env.TELEGRAM_AUTH_BOT_USERNAME || '').trim().replace(/^@/, ''),
    webhookSecret: crypto
      .createHmac('sha256', assertSessionSecretConfigured())
      .update('tls_tg_auth_webhook_secret_v1')
      .digest('hex')
      .slice(0, 40),
  };
}

export async function getTelegramAuthConfig(): Promise<TelegramAuthConfig> {
  const defaults = defaultTelegramAuthConfig();
  try {
    const row = await prisma.setting.findUnique({
      where: { key: TELEGRAM_AUTH_SETTING_KEY },
    });
    if (!row?.value) return defaults;
    const parsed = JSON.parse(row.value);
    const botToken = String(parsed?.botToken || '').trim() || defaults.botToken;
    const botUsername = String(parsed?.botUsername || '').trim().replace(/^@/, '') || defaults.botUsername;
    const webhookSecret = String(parsed?.webhookSecret || '').trim() || defaults.webhookSecret;
    const trustDaysRaw = Number(parsed?.trustDeviceDays);
    return {
      enabled: Boolean(parsed?.enabled),
      requireAllUsers: parsed?.requireAllUsers !== false,
      requireBindingOnLogin: parsed?.requireBindingOnLogin !== false,
      trustDeviceDays: Number.isFinite(trustDaysRaw) ? Math.max(0, Math.min(90, Math.floor(trustDaysRaw))) : 30,
      botToken,
      botUsername,
      webhookSecret,
    };
  } catch {
    return defaults;
  }
}

export async function saveTelegramAuthConfig(
  partial: Partial<TelegramAuthConfig>
): Promise<TelegramAuthConfig> {
  const current = await getTelegramAuthConfig();
  const incomingToken = typeof partial.botToken === 'string' ? partial.botToken.trim() : '';
  const botToken =
    incomingToken && !incomingToken.includes('••••') ? incomingToken : current.botToken;

  const incomingUsername =
    typeof partial.botUsername === 'string'
      ? partial.botUsername.trim().replace(/^@/, '')
      : current.botUsername;

  const trustDaysRaw =
    partial.trustDeviceDays !== undefined ? Number(partial.trustDeviceDays) : current.trustDeviceDays;

  const next: TelegramAuthConfig = {
    enabled: partial.enabled !== undefined ? Boolean(partial.enabled) : current.enabled,
    requireAllUsers:
      partial.requireAllUsers !== undefined ? Boolean(partial.requireAllUsers) : current.requireAllUsers,
    requireBindingOnLogin:
      partial.requireBindingOnLogin !== undefined
        ? Boolean(partial.requireBindingOnLogin)
        : current.requireBindingOnLogin,
    trustDeviceDays: Number.isFinite(trustDaysRaw)
      ? Math.max(0, Math.min(90, Math.floor(trustDaysRaw)))
      : current.trustDeviceDays,
    botToken,
    botUsername: incomingUsername,
    webhookSecret: current.webhookSecret,
  };

  const serialized = JSON.stringify(next);
  await prisma.setting.upsert({
    where: { key: TELEGRAM_AUTH_SETTING_KEY },
    update: { value: serialized },
    create: { key: TELEGRAM_AUTH_SETTING_KEY, value: serialized },
  });
  patchSettingsInCache({ [TELEGRAM_AUTH_SETTING_KEY]: serialized });
  return next;
}

export function maskTelegramAuthConfig(cfg: TelegramAuthConfig): MaskedTelegramAuthConfig {
  const token = (cfg.botToken || '').trim();
  const masked =
    token.length >= 8 ? `••••••••${token.slice(-6)}` : token ? '••••••••' : '';
  return {
    enabled: cfg.enabled,
    requireAllUsers: cfg.requireAllUsers,
    requireBindingOnLogin: cfg.requireBindingOnLogin,
    trustDeviceDays: cfg.trustDeviceDays,
    botTokenMasked: masked,
    hasBotToken: Boolean(token),
    botUsername: cfg.botUsername,
    hasWebhookSecret: Boolean(cfg.webhookSecret),
  };
}

// ─── Telegram Bot API Helpers ────────────────────────────────────────────────

export async function verifyTelegramAuthBotToken(botToken: string): Promise<{
  ok: boolean;
  id?: number;
  username?: string;
  firstName?: string;
  error?: string;
}> {
  const clean = (botToken || '').trim();
  if (!clean) return { ok: false, error: 'Telegram Bot Token is required' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${clean}/getMe`, {
      method: 'GET',
      cache: 'no-store',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok || !data?.result) {
      return { ok: false, error: data?.description || `Telegram API error (${res.status})` };
    }
    return {
      ok: true,
      id: data.result.id,
      username: String(data.result.username || '').replace(/^@/, ''),
      firstName: data.result.first_name || '',
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to contact Telegram API' };
  }
}

export async function registerTelegramAuthWebhook(
  botToken: string,
  webhookUrl: string,
  secretToken: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: secretToken,
        allowed_updates: ['message'],
      }),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.description || `Telegram setWebhook error (${res.status})` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to register Telegram webhook' };
  }
}

export async function getTelegramAuthWebhookInfo(botToken: string): Promise<{
  ok: boolean;
  url?: string;
  pendingUpdateCount?: number;
  lastErrorMessage?: string;
  error?: string;
}> {
  const clean = (botToken || '').trim();
  if (!clean) return { ok: false, error: 'Bot token not configured' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${clean}/getWebhookInfo`, {
      method: 'GET',
      cache: 'no-store',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.description || `Telegram getWebhookInfo error (${res.status})` };
    }
    return {
      ok: true,
      url: data.result?.url || '',
      pendingUpdateCount: Number(data.result?.pending_update_count || 0),
      lastErrorMessage: data.result?.last_error_message || undefined,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Failed to query Telegram webhook info' };
  }
}

export async function sendTelegramAuthMessage(
  botToken: string,
  chatId: string | number,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  const clean = (botToken || '').trim();
  const target = String(chatId || '').trim();
  if (!clean || !target) return { ok: false, error: 'Bot token and chatId are required' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${clean}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: target,
        text,
        disable_web_page_preview: true,
      }),
      cache: 'no-store',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.description || `Telegram sendMessage error (${res.status})` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error sending Telegram message' };
  }
}

// ─── Cryptographic OTP & Trusted Device Helpers ──────────────────────────────

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  if (!aHex || !bHex || aHex.length !== bHex.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'));
  } catch {
    return false;
  }
}

export function hashOtpCode(challengeId: string, code: string): string {
  const cleanCode = String(code || '').replace(/\s+/g, '');
  return crypto
    .createHmac('sha256', assertSessionSecretConfigured())
    .update(`otp:v1:${challengeId}:${cleanCode}`)
    .digest('hex');
}

export function verifyOtpCodeHash(challengeId: string, code: string, expectedHash: string): boolean {
  const computed = hashOtpCode(challengeId, code);
  return timingSafeHexEqual(computed, expectedHash);
}

export function signTrustedDeviceCookie(userId: string, days: number): string {
  const exp = Date.now() + Math.max(1, days) * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', assertSessionSecretConfigured())
    .update(`trust2fa:v1:${payload}`)
    .digest('hex');
  return `v1.${payload}.${sig}`;
}

export function verifyTrustedDeviceCookie(
  cookieVal: string | undefined | null,
  expectedUserId: string
): boolean {
  if (!cookieVal || !expectedUserId) return false;
  const parts = String(cookieVal).split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const [, payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', assertSessionSecretConfigured())
    .update(`trust2fa:v1:${payload}`)
    .digest('hex');
  if (!timingSafeHexEqual(sig, expectedSig)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || parsed.uid !== expectedUserId) return false;
    if (typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) return false;
    return true;
  } catch {
    return false;
  }
}

export function maskTelegramIdentity(link: {
  telegramUsername?: string | null;
  telegramFirstName?: string | null;
  telegramChatId: string;
}): string {
  if (link.telegramUsername) {
    const clean = link.telegramUsername.replace(/^@/, '');
    if (clean.length <= 3) return `@${clean[0] || '*'}**`;
    return `@${clean.slice(0, 2)}***${clean.slice(-2)}`;
  }
  if (link.telegramFirstName) {
    const first = link.telegramFirstName.trim();
    const idTail = link.telegramChatId.slice(-4);
    return `${first} (•••${idTail})`;
  }
  return `Telegram (•••${link.telegramChatId.slice(-4)})`;
}

// ─── Staff Telegram Link CRUD ────────────────────────────────────────────────

function mapLinkRow(row: any): StaffTelegramLinkRecord {
  return {
    userId: row.userId,
    telegramChatId: row.telegramChatId,
    telegramUsername: row.telegramUsername ?? null,
    telegramFirstName: row.telegramFirstName ?? null,
    twoFactorEnabled: row.twoFactorEnabled !== false,
    linkedAt: row.linkedAt instanceof Date ? row.linkedAt.toISOString() : String(row.linkedAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

export async function getStaffTelegramLink(userId: string): Promise<StaffTelegramLinkRecord | null> {
  await ensureTelegramAuthSchema();
  const row = await prisma.staffTelegramAuth.findUnique({ where: { userId } });
  return row ? mapLinkRow(row) : null;
}

export async function getAllStaffTelegramLinks(): Promise<Record<string, StaffTelegramLinkRecord>> {
  await ensureTelegramAuthSchema();
  const rows = await prisma.staffTelegramAuth.findMany();
  const map: Record<string, StaffTelegramLinkRecord> = {};
  for (const r of rows) {
    map[r.userId] = mapLinkRow(r);
  }
  return map;
}

export async function setStaffTelegramLink(params: {
  userId: string;
  telegramChatId: string;
  telegramUsername?: string | null;
  telegramFirstName?: string | null;
  twoFactorEnabled?: boolean;
}): Promise<StaffTelegramLinkRecord> {
  await ensureTelegramAuthSchema();
  const cleanChatId = String(params.telegramChatId || '').trim();
  const cleanUsername = params.telegramUsername
    ? String(params.telegramUsername).trim().replace(/^@/, '')
    : null;
  const cleanFirstName = params.telegramFirstName ? String(params.telegramFirstName).trim() : null;
  const twoFa = params.twoFactorEnabled !== undefined ? Boolean(params.twoFactorEnabled) : true;

  const row = await prisma.staffTelegramAuth.upsert({
    where: { userId: params.userId },
    update: {
      telegramChatId: cleanChatId,
      telegramUsername: cleanUsername,
      telegramFirstName: cleanFirstName,
      twoFactorEnabled: twoFa,
      updatedAt: new Date(),
    },
    create: {
      userId: params.userId,
      telegramChatId: cleanChatId,
      telegramUsername: cleanUsername,
      telegramFirstName: cleanFirstName,
      twoFactorEnabled: twoFa,
    },
  });
  return mapLinkRow(row);
}

export async function toggleStaffTwoFactor(
  userId: string,
  twoFactorEnabled: boolean
): Promise<StaffTelegramLinkRecord | null> {
  await ensureTelegramAuthSchema();
  const existing = await prisma.staffTelegramAuth.findUnique({ where: { userId } });
  if (!existing) return null;
  const row = await prisma.staffTelegramAuth.update({
    where: { userId },
    data: { twoFactorEnabled, updatedAt: new Date() },
  });
  return mapLinkRow(row);
}

export async function unlinkStaffTelegram(userId: string): Promise<void> {
  await ensureTelegramAuthSchema();
  await prisma.staffTelegramAuth.deleteMany({ where: { userId } });
  await prisma.authOtpChallenge.deleteMany({ where: { userId } });
}

// ─── OTP Challenges & 1-Click Telegram Deep Link ─────────────────────────────

async function cleanupOldOtpChallenges(): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await prisma.authOtpChallenge.deleteMany({
      where: { expiresAt: { lt: cutoff } },
    });
  } catch {}
}

export async function createOtpChallenge(params: {
  userId: string;
  purpose: '2fa' | 'forgot_password';
  rememberMe?: boolean;
  ttlMinutes?: number;
}): Promise<{ challengeId: string; code: string; expiresAt: string }> {
  await ensureTelegramAuthSchema();
  const challengeId = crypto.randomUUID();
  const code = String(crypto.randomInt(100000, 1000000));
  const ttlMs = (params.ttlMinutes ?? OTP_TTL_MINUTES) * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs);

  // Invalidate any older active challenges for same user & purpose
  await prisma.authOtpChallenge.updateMany({
    where: {
      userId: params.userId,
      purpose: params.purpose,
      consumedAt: null,
    },
    data: { consumedAt: new Date() },
  });

  await prisma.authOtpChallenge.create({
    data: {
      id: challengeId,
      userId: params.userId,
      purpose: params.purpose,
      codeHash: hashOtpCode(challengeId, code),
      rememberMe: Boolean(params.rememberMe),
      attempts: 0,
      maxAttempts: 5,
      expiresAt,
    },
  });

  if (Math.random() < 0.1) {
    cleanupOldOtpChallenges().catch(() => {});
  }

  return {
    challengeId,
    code,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function verifyOtpChallenge(params: {
  challengeId: string;
  code: string;
  purpose: '2fa' | 'forgot_password';
}): Promise<{
  ok: boolean;
  userId?: string;
  rememberMe?: boolean;
  error?: string;
}> {
  await ensureTelegramAuthSchema();
  const cleanId = String(params.challengeId || '').trim();
  const cleanCode = String(params.code || '').replace(/\D/g, '');
  if (!cleanId || cleanCode.length !== 6) {
    return { ok: false, error: 'กรุณากรอกรหัส OTP 6 หลักให้ถูกต้อง' };
  }

  const row = await prisma.authOtpChallenge.findUnique({ where: { id: cleanId } });
  if (!row || row.purpose !== params.purpose) {
    return { ok: false, error: 'รหัสยืนยันไม่ถูกต้องหรือหมดอายุแล้ว' };
  }
  if (row.consumedAt) {
    return { ok: false, error: 'รหัสยืนยันนี้ถูกใช้งานไปแล้ว กรุณาขอรหัสใหม่' };
  }
  if (row.expiresAt.getTime() <= Date.now()) {
    return { ok: false, error: 'รหัส OTP หมดอายุแล้ว กรุณาขอรหัสใหม่' };
  }
  if (row.attempts >= row.maxAttempts) {
    return { ok: false, error: 'กรอกรหัสผิดเกินจำนวนที่กำหนด กรุณาขอรหัส OTP ใหม่' };
  }

  const isMatch = verifyOtpCodeHash(cleanId, cleanCode, row.codeHash);
  if (!isMatch) {
    const nextAttempts = row.attempts + 1;
    await prisma.authOtpChallenge.update({
      where: { id: cleanId },
      data: {
        attempts: nextAttempts,
        ...(nextAttempts >= row.maxAttempts ? { consumedAt: new Date() } : {}),
      },
    });
    const remaining = Math.max(0, row.maxAttempts - nextAttempts);
    return {
      ok: false,
      error:
        remaining > 0
          ? `รหัส OTP ไม่ถูกต้อง (เหลือโอกาสอีก ${remaining} ครั้ง)`
          : 'กรอกรหัสผิดครบ 5 ครั้งแล้ว กรุณาขอรหัส OTP ใหม่',
    };
  }

  // Atomically consume only if still unconsumed to block concurrent replay
  const updated = await prisma.authOtpChallenge.updateMany({
    where: { id: cleanId, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (updated.count === 0) {
    return { ok: false, error: 'รหัสยืนยันนี้ถูกใช้งานไปแล้ว กรุณาขอรหัสใหม่' };
  }

  return {
    ok: true,
    userId: row.userId,
    rememberMe: row.rememberMe,
  };
}

export async function createTelegramLinkChallenge(params: {
  userId: string;
  botUsername: string;
  rememberMe?: boolean;
}): Promise<{
  challengeId: string;
  linkToken: string;
  deepLinkUrl: string;
  botUsername: string;
  expiresAt: string;
}> {
  await ensureTelegramAuthSchema();
  const challengeId = crypto.randomUUID();
  const linkToken = crypto.randomBytes(12).toString('hex'); // 24 hex chars (Telegram allows up to 64)
  const expiresAt = new Date(Date.now() + LINK_TTL_MINUTES * 60 * 1000);
  const cleanBot = params.botUsername.trim().replace(/^@/, '');

  await prisma.authOtpChallenge.create({
    data: {
      id: challengeId,
      userId: params.userId,
      purpose: 'link_telegram',
      codeHash: linkToken,
      linkToken,
      rememberMe: Boolean(params.rememberMe),
      expiresAt,
    },
  });

  return {
    challengeId,
    linkToken,
    deepLinkUrl: `https://t.me/${cleanBot}?start=${linkToken}`,
    botUsername: cleanBot,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function completeTelegramLinkFromMessage(
  message: any,
  botTokenOverride?: string
): Promise<{ linked: boolean; userId?: string }> {
  if (!message || !message.chat || message.chat.type !== 'private') {
    return { linked: false };
  }
  const text = String(message.text || '').trim();
  if (!text.startsWith('/start')) return { linked: false };

  const chatId = String(message.chat.id);
  const parts = text.split(/\s+/);
  const token = parts[1]?.trim();

  const cfg = await getTelegramAuthConfig();
  const botToken = botTokenOverride || cfg.botToken;

  if (!token) {
    if (botToken) {
      await sendTelegramAuthMessage(
        botToken,
        chatId,
        `👋 Hello! Your Telegram Chat ID is: ${chatId}\n\nPlease tap "Link Telegram" on the Login page, or send this Chat ID to an Admin.\n\n🇹🇭 กดผูกบัญชีจากหน้า Login หรือส่งเลข Chat ID นี้ให้ Admin`
      );
    }
    return { linked: false };
  }

  await ensureTelegramAuthSchema();
  const challenge = await prisma.authOtpChallenge.findUnique({
    where: { linkToken: token },
  });

  if (
    !challenge ||
    challenge.purpose !== 'link_telegram' ||
    challenge.consumedAt ||
    challenge.expiresAt.getTime() <= Date.now()
  ) {
    if (botToken) {
      await sendTelegramAuthMessage(
        botToken,
        chatId,
        `⚠️ This link has expired or was already used. Please request a new link from the Login page.\n\n🇹🇭 ลิงก์หมดอายุหรือถูกใช้งานแล้ว กรุณากดขอผูกบัญชีใหม่อีกครั้ง`
      );
    }
    return { linked: false };
  }

  const staff = await prisma.adminUser.findUnique({
    where: { id: challenge.userId },
    select: { id: true, name: true, email: true, isActive: true },
  });
  if (!staff || staff.isActive === false) {
    return { linked: false };
  }

  await setStaffTelegramLink({
    userId: staff.id,
    telegramChatId: chatId,
    telegramUsername: message.from?.username || message.chat?.username || null,
    telegramFirstName: message.from?.first_name || message.chat?.first_name || null,
    twoFactorEnabled: true,
  });

  await prisma.authOtpChallenge.update({
    where: { id: challenge.id },
    data: { consumedAt: new Date() },
  });

  if (botToken) {
    await sendTelegramAuthMessage(
      botToken,
      chatId,
      `✅ Telegram Account Linked!\n\n👤 Staff: ${staff.name}\n📧 Email: ${staff.email}\nOTP codes for 2FA & password reset will be sent here.\n\n🇹🇭 ผูกบัญชี Telegram สำเร็จ ระบบจะส่งรหัส OTP เข้าแชทนี้`
    );
  }

  return { linked: true, userId: staff.id };
}

/**
 * Localhost / non-webhook fallback: polls Telegram getUpdates to detect `/start <token>`
 * clicks when testing locally without a public HTTPS webhook.
 * Silently no-ops if a webhook is active (HTTP 409 Conflict).
 */
export async function pollTelegramUpdatesForLink(botToken: string): Promise<void> {
  const clean = (botToken || '').trim();
  if (!clean) return;
  try {
    const offset = globalForTelegramAuth.__tlsTelegramAuthUpdateOffset;
    const url = new URL(`https://api.telegram.org/bot${clean}/getUpdates`);
    url.searchParams.set('limit', '20');
    url.searchParams.set('timeout', '0');
    url.searchParams.set('allowed_updates', JSON.stringify(['message']));
    if (typeof offset === 'number') {
      url.searchParams.set('offset', String(offset));
    }

    const res = await fetch(url.toString(), { method: 'GET', cache: 'no-store' });
    if (res.status === 409) {
      // Webhook is active on this bot — webhook handler processes updates directly
      return;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok || !Array.isArray(data.result)) return;

    for (const upd of data.result) {
      if (typeof upd?.update_id === 'number') {
        globalForTelegramAuth.__tlsTelegramAuthUpdateOffset = upd.update_id + 1;
      }
      if (upd?.message) {
        await completeTelegramLinkFromMessage(upd.message, clean);
      }
    }
  } catch {
    // Best-effort local polling fallback
  }
}

export async function sendLoginTwoFactorOtp(params: {
  user: { id: string; email: string; name: string };
  link: StaffTelegramLinkRecord;
  botToken: string;
  rememberMe: boolean;
  trustDeviceDays: number;
  clientIp?: string;
}): Promise<TwoFactorEvalResult> {
  const { challengeId, code, expiresAt } = await createOtpChallenge({
    userId: params.user.id,
    purpose: '2fa',
    rememberMe: params.rememberMe,
  });

  const ipLine =
    params.clientIp && params.clientIp !== 'unknown' ? `\n🌐 IP: ${params.clientIp}` : '';
  const messageText =
    `🔐 2FA Verification Code (That Laundry Shop)\n\n` +
    `OTP Code: ${code}\n` +
    `👤 Account: ${params.user.email}` +
    ipLine +
    `\n⏳ Valid for ${OTP_TTL_MINUTES} minutes (Do not share this code)\n\n` +
    `🇹🇭 รหัส OTP ยืนยันตัวตน 2FA ใช้ได้ภายใน ${OTP_TTL_MINUTES} นาที (ห้ามแจ้งรหัสนี้แก่ผู้อื่น)`;

  const sendRes = await sendTelegramAuthMessage(
    params.botToken,
    params.link.telegramChatId,
    messageText
  );
  if (!sendRes.ok) {
    return {
      status: 'error',
      error: `ไม่สามารถส่ง OTP ไปยัง Telegram ได้: ${sendRes.error || 'Unknown error'}`,
    };
  }

  return {
    status: 'otp_required',
    challengeId,
    maskedTelegram: maskTelegramIdentity(params.link),
    expiresAt,
    trustDeviceDays: params.trustDeviceDays,
  };
}

/**
 * Evaluates whether a password-authenticated staff user requires Telegram 2FA or initial binding.
 */
export async function evaluateStaffLoginTwoFactor(
  user: { id: string; name: string; email: string; role: string },
  opts: {
    rememberMe: boolean;
    trustedDeviceCookie?: string | null;
    clientIp?: string;
  }
): Promise<TwoFactorEvalResult> {
  const config = await getTelegramAuthConfig();
  if (!config.enabled || !config.botToken) {
    return { status: 'bypass' };
  }

  const link = await getStaffTelegramLink(user.id);
  if (link?.telegramChatId) {
    if (!config.requireAllUsers && !link.twoFactorEnabled) {
      return { status: 'bypass' };
    }
    if (
      config.trustDeviceDays > 0 &&
      verifyTrustedDeviceCookie(opts.trustedDeviceCookie, user.id)
    ) {
      return { status: 'bypass' };
    }
    return sendLoginTwoFactorOtp({
      user,
      link,
      botToken: config.botToken,
      rememberMe: opts.rememberMe,
      trustDeviceDays: config.trustDeviceDays,
      clientIp: opts.clientIp,
    });
  }

  // Unlinked staff user when 2FA is enabled for all users
  if (config.requireAllUsers && config.requireBindingOnLogin && config.botUsername) {
    const linkChallenge = await createTelegramLinkChallenge({
      userId: user.id,
      botUsername: config.botUsername,
      rememberMe: opts.rememberMe,
    });
    return {
      status: 'link_required',
      challengeId: linkChallenge.challengeId,
      deepLinkUrl: linkChallenge.deepLinkUrl,
      botUsername: linkChallenge.botUsername,
      expiresAt: linkChallenge.expiresAt,
    };
  }

  return { status: 'bypass' };
}
