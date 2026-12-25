'use server';

import { prisma } from '@/lib/prisma';
import { assertServerActionAuthorized } from '@/lib/server-auth';
import {
  type MaskedTelegramAuthConfig,
  type StaffTelegramLinkRecord,
  createTelegramLinkChallenge,
  getAllStaffTelegramLinks,
  getStaffTelegramLink,
  getTelegramAuthConfig,
  getTelegramAuthWebhookInfo,
  maskTelegramAuthConfig,
  pollTelegramUpdatesForLink,
  registerTelegramAuthWebhook,
  saveTelegramAuthConfig,
  sendTelegramAuthMessage,
  setStaffTelegramLink,
  toggleStaffTwoFactor,
  unlinkStaffTelegram,
  verifyTelegramAuthBotToken,
} from '@/lib/telegram-auth';

export async function getTelegramAuthSettingsAction(): Promise<{
  success: boolean;
  config?: MaskedTelegramAuthConfig;
  linkedStaffCount?: number;
  totalActiveStaffCount?: number;
  webhookInfo?: {
    ok: boolean;
    url?: string;
    pendingUpdateCount?: number;
    lastErrorMessage?: string;
  };
  myLink?: StaffTelegramLinkRecord | null;
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ requireAdmin: true });
    const [cfg, links, activeStaffCount] = await Promise.all([
      getTelegramAuthConfig(),
      getAllStaffTelegramLinks(),
      prisma.adminUser.count({ where: { isActive: true } }),
    ]);

    const webhookInfo = cfg.botToken
      ? await getTelegramAuthWebhookInfo(cfg.botToken)
      : undefined;

    return {
      success: true,
      config: maskTelegramAuthConfig(cfg),
      linkedStaffCount: Object.keys(links).length,
      totalActiveStaffCount: activeStaffCount,
      webhookInfo,
      myLink: links[authUser.id] || null,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to load Telegram Auth settings' };
  }
}

export async function saveTelegramAuthSettingsAction(input: {
  enabled?: boolean;
  requireAllUsers?: boolean;
  requireBindingOnLogin?: boolean;
  trustDeviceDays?: number;
  botToken?: string;
  botUsername?: string;
}): Promise<{
  success: boolean;
  config?: MaskedTelegramAuthConfig;
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
    const current = await getTelegramAuthConfig();
    const rawToken = typeof input.botToken === 'string' ? input.botToken.trim() : '';
    const hasNewToken = Boolean(rawToken && !rawToken.includes('••••'));
    const effectiveToken = hasNewToken ? rawToken : current.botToken;

    let resolvedUsername =
      typeof input.botUsername === 'string'
        ? input.botUsername.trim().replace(/^@/, '')
        : current.botUsername;

    if (hasNewToken || (effectiveToken && !resolvedUsername)) {
      const check = await verifyTelegramAuthBotToken(effectiveToken);
      if (!check.ok) {
        return { success: false, error: check.error || 'Telegram Bot Token ไม่ถูกต้อง' };
      }
      if (check.username) {
        resolvedUsername = check.username;
      }
    }

    if (input.enabled && !effectiveToken) {
      return {
        success: false,
        error: 'กรุณาระบุ Telegram Bot Token ก่อนเปิดใช้งาน 2FA',
      };
    }

    const saved = await saveTelegramAuthConfig({
      enabled: input.enabled,
      requireAllUsers: input.requireAllUsers,
      requireBindingOnLogin: input.requireBindingOnLogin,
      trustDeviceDays: input.trustDeviceDays,
      botToken: hasNewToken ? rawToken : undefined,
      botUsername: resolvedUsername,
    });

    return {
      success: true,
      config: maskTelegramAuthConfig(saved),
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to save Telegram Auth settings' };
  }
}

export async function testTelegramAuthBotAction(
  customToken?: string,
  testChatId?: string
): Promise<{
  success: boolean;
  bot?: { id?: number; username?: string; firstName?: string };
  sentTestMessage?: boolean;
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({ requireAdmin: true });
    const cfg = await getTelegramAuthConfig();
    const raw = (customToken || '').trim();
    const token = raw && !raw.includes('••••') ? raw : cfg.botToken;
    if (!token) {
      return { success: false, error: 'กรุณากรอก Telegram Bot Token ก่อนทดสอบ' };
    }

    const me = await verifyTelegramAuthBotToken(token);
    if (!me.ok) {
      return { success: false, error: me.error || 'Bot Token ไม่ถูกต้อง' };
    }

    let sentTestMessage = false;
    const cleanChatId = (testChatId || '').trim();
    if (cleanChatId) {
      const sendRes = await sendTelegramAuthMessage(
        token,
        cleanChatId,
        `✅ ทดสอบการเชื่อมต่อ TLS Auth Bot (@${me.username || 'bot'}) สำเร็จครับ!`
      );
      if (!sendRes.ok) {
        return {
          success: false,
          error: `เชื่อมต่อ Bot ได้ (@${me.username}) แต่ส่งข้อความไม่สำเร็จ: ${sendRes.error}`,
        };
      }
      sentTestMessage = true;
    }

    return {
      success: true,
      bot: { id: me.id, username: me.username, firstName: me.firstName },
      sentTestMessage,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to test Telegram bot' };
  }
}

export async function registerTelegramAuthWebhookAction(baseUrl: string): Promise<{
  success: boolean;
  webhookUrl?: string;
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
    const cfg = await getTelegramAuthConfig();
    if (!cfg.botToken) {
      return { success: false, error: 'กรุณาบันทึก Telegram Bot Token ก่อนตั้งค่า Webhook' };
    }

    const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!cleanBase.startsWith('https://')) {
      return {
        success: false,
        error:
          'Telegram Webhook รองรับเฉพาะ HTTPS (บน localhost ระบบจะใช้วิธี Auto-Poll อัตโนมัติโดยไม่ต้องตั้ง Webhook)',
      };
    }

    const webhookUrl = `${cleanBase}/api/webhooks/telegram-auth`;
    const res = await registerTelegramAuthWebhook(cfg.botToken, webhookUrl, cfg.webhookSecret);
    if (!res.ok) {
      return { success: false, error: res.error || 'ตั้งค่า Webhook ไม่สำเร็จ' };
    }
    return { success: true, webhookUrl };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to register webhook' };
  }
}

export async function getAllStaffTelegramLinksAction(): Promise<{
  success: boolean;
  links: Record<string, StaffTelegramLinkRecord>;
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const links = await getAllStaffTelegramLinks();
    return { success: true, links };
  } catch (err: any) {
    return { success: false, links: {}, error: err?.message || 'Failed to load Telegram links' };
  }
}

export async function createMyTelegramLinkAction(): Promise<{
  success: boolean;
  deepLinkUrl?: string;
  botUsername?: string;
  expiresAt?: string;
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized({ requireWrite: true });
    const cfg = await getTelegramAuthConfig();
    if (!cfg.botToken || !cfg.botUsername) {
      return {
        success: false,
        error: 'ยังไม่ได้ตั้งค่า Telegram Auth Bot Token กรุณาติดต่อ Admin',
      };
    }
    const ch = await createTelegramLinkChallenge({
      userId: authUser.id,
      botUsername: cfg.botUsername,
    });
    return {
      success: true,
      deepLinkUrl: ch.deepLinkUrl,
      botUsername: ch.botUsername,
      expiresAt: ch.expiresAt,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to create Telegram link' };
  }
}

export async function pollMyTelegramLinkAction(): Promise<{
  success: boolean;
  link?: StaffTelegramLinkRecord | null;
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized();
    const cfg = await getTelegramAuthConfig();
    if (cfg.botToken) {
      await pollTelegramUpdatesForLink(cfg.botToken);
    }
    const link = await getStaffTelegramLink(authUser.id);
    return { success: true, link };
  } catch (err: any) {
    return { success: false, link: null, error: err?.message || 'Failed to poll Telegram link' };
  }
}

export async function createUserTelegramLinkAction(targetUserId: string): Promise<{
  success: boolean;
  deepLinkUrl?: string;
  botUsername?: string;
  expiresAt?: string;
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({ requireAdmin: true, requireWrite: true });
    const cfg = await getTelegramAuthConfig();
    if (!cfg.botToken || !cfg.botUsername) {
      return {
        success: false,
        error: 'ยังไม่ได้ตั้งค่า Telegram Auth Bot ใน Settings (Security)',
      };
    }
    const user = await prisma.adminUser.findUnique({
      where: { id: targetUserId },
      select: { id: true, isActive: true },
    });
    if (!user) {
      return { success: false, error: 'User not found' };
    }
    const ch = await createTelegramLinkChallenge({
      userId: user.id,
      botUsername: cfg.botUsername,
    });
    return {
      success: true,
      deepLinkUrl: ch.deepLinkUrl,
      botUsername: ch.botUsername,
      expiresAt: ch.expiresAt,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to generate user link' };
  }
}

export async function adminUpdateUserTelegramAuthAction(
  targetUserId: string,
  opts: {
    telegramChatId?: string;
    telegramUsername?: string;
    twoFactorEnabled?: boolean;
    unlink?: boolean;
  }
): Promise<{
  success: boolean;
  link?: StaffTelegramLinkRecord | null;
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({ requireWrite: true, requireAdmin: true });
    if (!targetUserId) {
      return { success: false, error: 'Target user ID is required' };
    }

    if (opts.unlink) {
      await unlinkStaffTelegram(targetUserId);
      return { success: true, link: null };
    }

    if (typeof opts.telegramChatId === 'string' && opts.telegramChatId.trim()) {
      const link = await setStaffTelegramLink({
        userId: targetUserId,
        telegramChatId: opts.telegramChatId.trim(),
        telegramUsername: opts.telegramUsername || null,
        twoFactorEnabled: opts.twoFactorEnabled !== false,
      });
      return { success: true, link };
    }

    if (typeof opts.twoFactorEnabled === 'boolean') {
      const link = await toggleStaffTwoFactor(targetUserId, opts.twoFactorEnabled);
      if (!link) {
        return { success: false, error: 'User has not linked Telegram yet' };
      }
      return { success: true, link };
    }

    const current = await getStaffTelegramLink(targetUserId);
    return { success: true, link: current };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update user Telegram 2FA' };
  }
}
