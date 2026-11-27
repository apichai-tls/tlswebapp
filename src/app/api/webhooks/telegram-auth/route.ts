import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  completeTelegramLinkFromMessage,
  getTelegramAuthConfig,
} from '@/lib/telegram-auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    service: 'Telegram Auth Webhook',
    timestamp: new Date().toISOString(),
  });
}

function isValidTelegramWebhookSecret(provided: string, expected: string): boolean {
  if (!expected) return true;
  if (!provided || provided.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  try {
    const config = await getTelegramAuthConfig();
    const headerSecret = req.headers.get('x-telegram-bot-api-secret-token')?.trim() || '';

    if (config.webhookSecret && !isValidTelegramWebhookSecret(headerSecret, config.webhookSecret)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const update = await req.json().catch(() => null);
    if (update?.message) {
      await completeTelegramLinkFromMessage(update.message, config.botToken);
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('[telegram-auth webhook] Error:', err);
    return NextResponse.json({ ok: true });
  }
}
