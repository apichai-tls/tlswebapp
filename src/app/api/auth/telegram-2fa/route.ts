import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { hashPassword } from '@/lib/crypto';
import {
  invalidateServerAuthCache,
  revokeAllUserSessions,
  signStaffSessionToken,
  resolveUserRequiresDailyRelogin,
} from '@/lib/server-auth';
import { getSecondsUntilNextBangkokMidnight } from '@/lib/daily-branch-session';
import { checkRateLimit, getRequestClientIp } from '@/lib/rate-limit';
import {
  TRUST_DEVICE_COOKIE_NAME,
  OTP_TTL_MINUTES,
  createOtpChallenge,
  ensureTelegramAuthSchema,
  getStaffTelegramLink,
  getTelegramAuthConfig,
  maskTelegramIdentity,
  pollTelegramUpdatesForLink,
  sendLoginTwoFactorOtp,
  sendTelegramAuthMessage,
  signTrustedDeviceCookie,
  verifyOtpChallenge,
} from '@/lib/telegram-auth';

export const dynamic = 'force-dynamic';

function buildSafeUserPayload(
  user: any,
  sessionToken: string,
  rememberMe: boolean,
  requiresDailyRelogin: boolean
) {
  let permissionsArray: string[] = [];
  try {
    permissionsArray = JSON.parse(user.permissions || '[]');
  } catch {
    permissionsArray = [];
  }
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    department: user.department || undefined,
    isDepartmentHead: user.isDepartmentHead ?? false,
    permissions: permissionsArray,
    area: user.area || undefined,
    branchId: user.branchId || null,
    sessionToken,
    rememberMe,
    requiresDailyRelogin,
  };
}

export async function POST(req: NextRequest) {
  try {
    const clientIp = getRequestClientIp(req);
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '').trim();

    if (action === 'verify_2fa') {
      const challengeId = String(body?.challengeId || '').trim();
      const code = String(body?.code || '').trim();
      const trustDevice = Boolean(body?.trustDevice);

      const ipLimit = checkRateLimit(`tg-2fa-verify:ip:${clientIp}`, 30, 15 * 60 * 1000);
      if (!ipLimit.allowed) {
        return NextResponse.json(
          { success: false, error: 'Too many verification attempts. Please wait a few minutes.' },
          { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfterSeconds) } }
        );
      }

      const verifyRes = await verifyOtpChallenge({
        challengeId,
        code,
        purpose: '2fa',
      });
      if (!verifyRes.ok || !verifyRes.userId) {
        return NextResponse.json(
          { success: false, error: verifyRes.error || 'Invalid OTP code' },
          { status: 400 }
        );
      }

      const user = await prisma.adminUser.findUnique({ where: { id: verifyRes.userId } });
      if (!user || user.isActive === false) {
        return NextResponse.json(
          { success: false, error: 'Account not found or deactivated' },
          { status: 403 }
        );
      }

      const isRememberMe = Boolean(verifyRes.rememberMe);
      const requiresDailyRelogin = await resolveUserRequiresDailyRelogin(user);
      const sessionToken = signStaffSessionToken({
        id: user.id,
        email: user.email,
        role: user.role,
        branchId: user.branchId || null,
        area: user.area || null,
        rememberMe: isRememberMe,
        requiresDailyRelogin,
      });
      invalidateServerAuthCache(user.id);

      const res = NextResponse.json({
        success: true,
        user: buildSafeUserPayload(user, sessionToken, isRememberMe, requiresDailyRelogin),
      });

      res.cookies.set('tls_session', sessionToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: requiresDailyRelogin
          ? getSecondsUntilNextBangkokMidnight()
          : isRememberMe
          ? 60 * 60 * 24 * 30
          : 60 * 60 * 18,
      });

      const cfg = await getTelegramAuthConfig();
      if (trustDevice && cfg.trustDeviceDays > 0) {
        const trustCookie = signTrustedDeviceCookie(user.id, cfg.trustDeviceDays);
        res.cookies.set(TRUST_DEVICE_COOKIE_NAME, trustCookie, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          path: '/',
          maxAge: cfg.trustDeviceDays * 24 * 60 * 60,
        });
      }

      return res;
    }

    if (action === 'resend_2fa') {
      const challengeId = String(body?.challengeId || '').trim();
      if (!challengeId) {
        return NextResponse.json({ success: false, error: 'Challenge ID required' }, { status: 400 });
      }

      const cooldown = checkRateLimit(`tg-2fa-resend:${challengeId}`, 1, 60 * 1000);
      if (!cooldown.allowed) {
        return NextResponse.json(
          {
            success: false,
            error: `กรุณารออีก ${cooldown.retryAfterSeconds} วินาทีก่อนขอรหัสใหม่`,
            retryAfterSeconds: cooldown.retryAfterSeconds,
          },
          { status: 429 }
        );
      }

      await ensureTelegramAuthSchema();
      const existing = await prisma.authOtpChallenge.findUnique({ where: { id: challengeId } });
      if (
        !existing ||
        existing.purpose !== '2fa' ||
        existing.consumedAt ||
        existing.expiresAt.getTime() <= Date.now()
      ) {
        return NextResponse.json(
          { success: false, error: 'คำขอยืนยันหมดอายุแล้ว กรุณา Sign In ใหม่อีกครั้ง' },
          { status: 400 }
        );
      }

      const [user, link, cfg] = await Promise.all([
        prisma.adminUser.findUnique({ where: { id: existing.userId } }),
        getStaffTelegramLink(existing.userId),
        getTelegramAuthConfig(),
      ]);

      if (!user || user.isActive === false || !link?.telegramChatId || !cfg.botToken) {
        return NextResponse.json(
          { success: false, error: 'ไม่สามารถส่งรหัส OTP ใหม่ได้ กรุณาติดต่อ Admin' },
          { status: 400 }
        );
      }

      const otpRes = await sendLoginTwoFactorOtp({
        user,
        link,
        botToken: cfg.botToken,
        rememberMe: existing.rememberMe,
        trustDeviceDays: cfg.trustDeviceDays,
        clientIp,
      });

      if (otpRes.status !== 'otp_required') {
        return NextResponse.json(
          { success: false, error: otpRes.status === 'error' ? otpRes.error : 'Failed to resend OTP' },
          { status: 503 }
        );
      }

      return NextResponse.json({
        success: true,
        challengeId: otpRes.challengeId,
        maskedTelegram: otpRes.maskedTelegram,
        expiresAt: otpRes.expiresAt,
      });
    }

    if (action === 'check_link') {
      const challengeId = String(body?.challengeId || '').trim();
      if (!challengeId) {
        return NextResponse.json({ success: false, error: 'Challenge ID required' }, { status: 400 });
      }

      const pollLimit = checkRateLimit(`tg-check-link:${clientIp}`, 120, 60 * 1000);
      if (!pollLimit.allowed) {
        return NextResponse.json({ success: false, error: 'Too many requests' }, { status: 429 });
      }

      await ensureTelegramAuthSchema();
      const cfg = await getTelegramAuthConfig();
      if (cfg.botToken) {
        await pollTelegramUpdatesForLink(cfg.botToken);
      }

      const linkChallenge = await prisma.authOtpChallenge.findUnique({ where: { id: challengeId } });
      if (
        !linkChallenge ||
        linkChallenge.purpose !== 'link_telegram' ||
        linkChallenge.expiresAt.getTime() <= Date.now()
      ) {
        return NextResponse.json(
          { success: false, error: 'ลิงก์ผูกบัญชีหมดอายุแล้ว กรุณากด Sign In ใหม่' },
          { status: 400 }
        );
      }

      const link = await getStaffTelegramLink(linkChallenge.userId);
      if (!link?.telegramChatId) {
        return NextResponse.json({ success: true, linked: false });
      }

      const user = await prisma.adminUser.findUnique({ where: { id: linkChallenge.userId } });
      if (!user || user.isActive === false || !cfg.botToken) {
        return NextResponse.json({ success: false, error: 'Account unavailable' }, { status: 403 });
      }

      const findActive2faChallenge = () =>
        prisma.authOtpChallenge.findFirst({
          where: {
            userId: linkChallenge.userId,
            purpose: '2fa',
            consumedAt: null,
            expiresAt: { gt: new Date() },
            createdAt: { gte: new Date(Date.now() - 60 * 1000) },
          },
          orderBy: { createdAt: 'desc' },
          select: { id: true, expiresAt: true },
        });

      // Atomic claim on this link_telegram challenge so concurrent auto-polls
      // or duplicate visibilitychange resumes NEVER dispatch multiple OTPs.
      const claimed = await prisma.authOtpChallenge.updateMany({
        where: {
          id: linkChallenge.id,
          purpose: 'link_telegram',
          attempts: 0,
        },
        data: { attempts: 1 },
      });

      if (claimed.count === 1) {
        const existingOtp = await findActive2faChallenge();
        if (existingOtp) {
          return NextResponse.json({
            success: true,
            linked: true,
            challengeId: existingOtp.id,
            maskedTelegram: maskTelegramIdentity(link),
            expiresAt: existingOtp.expiresAt.toISOString(),
            trustDeviceDays: cfg.trustDeviceDays,
          });
        }

        const otpRes = await sendLoginTwoFactorOtp({
          user,
          link,
          botToken: cfg.botToken,
          rememberMe: linkChallenge.rememberMe,
          trustDeviceDays: cfg.trustDeviceDays,
          clientIp,
        });

        if (otpRes.status !== 'otp_required') {
          await prisma.authOtpChallenge
            .updateMany({
              where: { id: linkChallenge.id, purpose: 'link_telegram', attempts: 1 },
              data: { attempts: 0 },
            })
            .catch(() => {});
          return NextResponse.json(
            { success: false, error: otpRes.status === 'error' ? otpRes.error : 'Failed to send OTP' },
            { status: 503 }
          );
        }

        return NextResponse.json({
          success: true,
          linked: true,
          challengeId: otpRes.challengeId,
          maskedTelegram: otpRes.maskedTelegram,
          expiresAt: otpRes.expiresAt,
          trustDeviceDays: otpRes.trustDeviceDays,
        });
      }

      // Another concurrent check_link request already claimed the OTP dispatch;
      // wait briefly for its newly created 2fa challenge instead of sending a duplicate.
      for (let waitIdx = 0; waitIdx < 4; waitIdx++) {
        const activeOtp = await findActive2faChallenge();
        if (activeOtp) {
          return NextResponse.json({
            success: true,
            linked: true,
            challengeId: activeOtp.id,
            maskedTelegram: maskTelegramIdentity(link),
            expiresAt: activeOtp.expiresAt.toISOString(),
            trustDeviceDays: cfg.trustDeviceDays,
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }

      return NextResponse.json({ success: true, linked: false });
    }

    if (action === 'forgot_request') {
      const targetEmail = String(body?.email || '').toLowerCase().trim();
      if (!targetEmail) {
        return NextResponse.json({ success: false, error: 'กรุณากรอกอีเมลของบัญชี' }, { status: 400 });
      }

      const ipLimit = checkRateLimit(`tg-forgot:ip:${clientIp}`, 10, 15 * 60 * 1000);
      if (!ipLimit.allowed) {
        return NextResponse.json(
          { success: false, error: 'ขอรีเซ็ตรหัสผ่านบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่' },
          { status: 429 }
        );
      }

      const emailLimit = checkRateLimit(`tg-forgot:email:${targetEmail}`, 1, 60 * 1000);
      if (!emailLimit.allowed) {
        return NextResponse.json(
          {
            success: false,
            error: `กรุณารออีก ${emailLimit.retryAfterSeconds} วินาทีก่อนขอ OTP รีเซ็ตอีกครั้ง`,
          },
          { status: 429 }
        );
      }

      const cfg = await getTelegramAuthConfig();
      if (!cfg.enabled || !cfg.botToken) {
        return NextResponse.json(
          {
            success: false,
            error: 'ระบบ Telegram OTP ยังไม่ได้เปิดใช้งาน กรุณาติดต่อ Admin เพื่อรีเซ็ตรหัสผ่าน',
          },
          { status: 400 }
        );
      }

      const user = await prisma.adminUser.findUnique({ where: { email: targetEmail } });
      if (!user || user.isActive === false) {
        return NextResponse.json(
          {
            success: false,
            error: 'ไม่พบบัญชีที่ใช้งานได้หรือยังไม่ได้ผูก Telegram กรุณาติดต่อ Admin',
          },
          { status: 404 }
        );
      }

      const link = await getStaffTelegramLink(user.id);
      if (!link?.telegramChatId) {
        return NextResponse.json(
          {
            success: false,
            error: 'บัญชีนี้ยังไม่ได้ผูก Telegram ไว้ กรุณาติดต่อ Admin เพื่อรีเซ็ตรหัสผ่าน',
          },
          { status: 400 }
        );
      }

      const { challengeId, code, expiresAt } = await createOtpChallenge({
        userId: user.id,
        purpose: 'forgot_password',
      });

      const msg =
        `🔑 Password Reset OTP (That Laundry Shop)\n\n` +
        `OTP Code: ${code}\n` +
        `👤 Account: ${user.email}\n` +
        `🌐 IP: ${clientIp}\n` +
        `⏳ Valid for ${OTP_TTL_MINUTES} minutes\n` +
        `⚠️ If you didn't request this, contact an Admin immediately.\n\n` +
        `🇹🇭 รหัส OTP รีเซ็ตรหัสผ่าน ใช้ได้ภายใน ${OTP_TTL_MINUTES} นาที (หากไม่ได้ขอรีเซ็ต กรุณาแจ้ง Admin)`;

      const sendRes = await sendTelegramAuthMessage(cfg.botToken, link.telegramChatId, msg);
      if (!sendRes.ok) {
        return NextResponse.json(
          { success: false, error: `ส่ง OTP ไปยัง Telegram ไม่สำเร็จ: ${sendRes.error}` },
          { status: 503 }
        );
      }

      return NextResponse.json({
        success: true,
        challengeId,
        maskedTelegram: maskTelegramIdentity(link),
        expiresAt,
      });
    }

    if (action === 'forgot_verify_reset') {
      const challengeId = String(body?.challengeId || '').trim();
      const code = String(body?.code || '').trim();
      const newPassword = String(body?.newPassword || '');

      const ipLimit = checkRateLimit(`tg-forgot-verify:ip:${clientIp}`, 20, 15 * 60 * 1000);
      if (!ipLimit.allowed) {
        return NextResponse.json(
          { success: false, error: 'Too many attempts. Please try again later.' },
          { status: 429 }
        );
      }

      if (newPassword.length < 6) {
        return NextResponse.json(
          { success: false, error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' },
          { status: 400 }
        );
      }

      const verifyRes = await verifyOtpChallenge({
        challengeId,
        code,
        purpose: 'forgot_password',
      });
      if (!verifyRes.ok || !verifyRes.userId) {
        return NextResponse.json(
          { success: false, error: verifyRes.error || 'รหัส OTP ไม่ถูกต้องหรือหมดอายุ' },
          { status: 400 }
        );
      }

      const user = await prisma.adminUser.findUnique({ where: { id: verifyRes.userId } });
      if (!user || user.isActive === false) {
        return NextResponse.json(
          { success: false, error: 'Account not found or deactivated' },
          { status: 403 }
        );
      }

      await prisma.adminUser.update({
        where: { id: user.id },
        data: { password: hashPassword(newPassword) },
      });

      await revokeAllUserSessions(user.id);
      invalidateServerAuthCache(user.id);

      const [cfg, link] = await Promise.all([
        getTelegramAuthConfig(),
        getStaffTelegramLink(user.id),
      ]);
      if (cfg.botToken && link?.telegramChatId) {
        await sendTelegramAuthMessage(
          cfg.botToken,
          link.telegramChatId,
          `✅ Password Updated!\n👤 Account: ${user.email}\nAll previous sessions have been signed out.\n\n🇹🇭 เปลี่ยนรหัสผ่านสำเร็จ และออกจากระบบเครื่องเก่าทั้งหมดแล้ว`
        ).catch(() => {});
      }

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    console.error('[api/auth/telegram-2fa] Error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
