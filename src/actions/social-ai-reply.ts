'use server';

import { assertServerActionAuthorized, isAdminOrSuperadmin } from '@/lib/server-auth';
import {
  SocialAiDraftResult,
  SocialAiReplyConfig,
  SocialConversationAiMode,
  SocialConversationAiOverride,
} from '@/types/social-inbox';
import {
  generateAiCustomerReplyDraft,
  isCurrentlyAfterHours,
  loadSocialAiReplyConfig,
  loadSocialConversationAiOverrides,
  saveSocialAiReplyConfig,
  setSocialConversationAiOverride,
} from '@/lib/ai-brain/social-responder';
import { loadResolvedGeminiApiKey } from '@/lib/ai-brain/model-routing';

export async function getSocialAiReplyStateAction(): Promise<{
  success: boolean;
  config?: SocialAiReplyConfig;
  overrides?: Record<string, SocialConversationAiOverride>;
  geminiConfigured?: boolean;
  isAfterHoursNow?: boolean;
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    const [config, overrides, keyInfo] = await Promise.all([
      loadSocialAiReplyConfig(),
      loadSocialConversationAiOverrides(),
      loadResolvedGeminiApiKey(),
    ]);
    return {
      success: true,
      config,
      overrides,
      geminiConfigured: Boolean(keyInfo.apiKey),
      isAfterHoursNow: isCurrentlyAfterHours(config.afterHoursSchedule),
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to load AI reply settings' };
  }
}

export async function saveSocialAiReplyConfigAction(
  input: Partial<SocialAiReplyConfig>
): Promise<{
  success: boolean;
  config?: SocialAiReplyConfig;
  isAfterHoursNow?: boolean;
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ['rider'],
    });
    if (!isAdminOrSuperadmin(authUser) && !(authUser.permissions || []).includes('settings')) {
      return {
        success: false,
        error: 'Forbidden: Only Admin or staff with Settings permission can modify global AI Auto-Reply settings.',
      };
    }
    const config = await saveSocialAiReplyConfig(input);
    return {
      success: true,
      config,
      isAfterHoursNow: isCurrentlyAfterHours(config.afterHoursSchedule),
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to save AI reply settings' };
  }
}

export async function setConversationAiModeAction(input: {
  conversationId: string;
  mode: SocialConversationAiMode;
  clearHandoff?: boolean;
}): Promise<{
  success: boolean;
  overrides?: Record<string, SocialConversationAiOverride>;
  error?: string;
}> {
  try {
    const authUser = await assertServerActionAuthorized({
      requireWrite: true,
      forbidRoles: ['rider'],
    });
    const overrides = await setSocialConversationAiOverride({
      conversationId: input.conversationId,
      mode: input.mode,
      clearHandoff: input.clearHandoff,
      updatedByName: authUser.name || authUser.email?.split('@')[0] || 'Staff',
    });
    return { success: true, overrides };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update conversation AI mode' };
  }
}

export async function generateSocialAiDraftAction(input: {
  conversationId: string;
  instruction?: string;
  tone?: 'friendly' | 'concise' | 'formal';
}): Promise<{
  success: boolean;
  draft?: SocialAiDraftResult;
  error?: string;
}> {
  try {
    await assertServerActionAuthorized({ forbidRoles: ['rider'] });
    return await generateAiCustomerReplyDraft(input);
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to generate AI draft' };
  }
}
