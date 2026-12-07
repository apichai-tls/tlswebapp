'use server';

import { prisma } from '@/lib/prisma';
import { assertServerActionAuthorized } from '@/lib/server-auth';
import {
  DEFAULT_QUICK_TEMPLATES,
  QuickReplyCategory,
  QuickReplyTemplate,
} from '@/types/social-inbox';

const QUICK_REPLIES_SETTING_KEY = 'social_quick_reply_templates_v1';

const VALID_CATEGORIES = new Set<QuickReplyCategory>([
  'greeting',
  'pickup',
  'ready',
  'delivery',
  'payment',
  'followup',
  'custom',
]);

function normalizeShortcut(raw?: string): string | undefined {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^\/+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_\-\u0E00-\u0E7F]/g, '')
    .slice(0, 28);
  return cleaned || undefined;
}

function sanitizeTemplates(
  rawList: unknown,
  actorName?: string
): QuickReplyTemplate[] {
  if (!Array.isArray(rawList)) return [...DEFAULT_QUICK_TEMPLATES];
  const nowIso = new Date().toISOString();
  const seenIds = new Set<string>();
  const seenShortcuts = new Set<string>();
  const out: QuickReplyTemplate[] = [];

  for (const item of rawList.slice(0, 100)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const title = String(obj.title || '').trim().slice(0, 80);
    const textEn = String(obj.textEn || '').trim().slice(0, 4000);
    const textTh = String(obj.textTh || '').trim().slice(0, 4000);
    if (!title || (!textEn && !textTh)) continue;

    let id = String(obj.id || '').trim().slice(0, 64);
    if (!id || seenIds.has(id)) {
      id = `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    }
    seenIds.add(id);

    let shortcut = normalizeShortcut(
      typeof obj.shortcut === 'string' ? obj.shortcut : undefined
    );
    if (shortcut && seenShortcuts.has(shortcut)) {
      shortcut = `${shortcut}_${out.length + 1}`;
    }
    if (shortcut) seenShortcuts.add(shortcut);

    const catRaw = String(obj.category || 'custom') as QuickReplyCategory;
    const category: QuickReplyCategory = VALID_CATEGORIES.has(catRaw)
      ? catRaw
      : 'custom';

    out.push({
      id,
      shortcut,
      title,
      titleTh: String(obj.titleTh || '').trim().slice(0, 80) || title,
      category,
      textEn: textEn || textTh,
      textTh: textTh || textEn,
      updatedAt:
        typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
          ? obj.updatedAt
          : nowIso,
      createdByName:
        typeof obj.createdByName === 'string' && obj.createdByName.trim()
          ? obj.createdByName
          : actorName,
    });
  }

  return out;
}

export async function getQuickReplyTemplatesAction(): Promise<{
  success: boolean;
  templates: QuickReplyTemplate[];
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const row = await prisma.setting.findUnique({
      where: { key: QUICK_REPLIES_SETTING_KEY },
      select: { value: true },
    });
    if (!row?.value) {
      return { success: true, templates: [...DEFAULT_QUICK_TEMPLATES] };
    }
    const parsed = JSON.parse(row.value);
    const templates = sanitizeTemplates(parsed);
    return {
      success: true,
      templates: templates.length > 0 ? templates : [...DEFAULT_QUICK_TEMPLATES],
    };
  } catch (err: any) {
    return {
      success: false,
      templates: [...DEFAULT_QUICK_TEMPLATES],
      error: err?.message || 'Failed to load quick replies',
    };
  }
}

export async function saveQuickReplyTemplatesAction(
  templates: QuickReplyTemplate[]
): Promise<{
  success: boolean;
  templates?: QuickReplyTemplate[];
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ['rider'],
    });
    const actorName = authUser.name || authUser.email?.split('@')[0] || 'Staff';
    const sanitized = sanitizeTemplates(templates, actorName);

    await prisma.setting.upsert({
      where: { key: QUICK_REPLIES_SETTING_KEY },
      create: {
        key: QUICK_REPLIES_SETTING_KEY,
        value: JSON.stringify(sanitized),
      },
      update: {
        value: JSON.stringify(sanitized),
      },
    });

    return { success: true, templates: sanitized };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Failed to save quick replies',
    };
  }
}
