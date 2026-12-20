import { prisma } from '@/lib/prisma';
import {
  SocialConversation,
  SocialMessage,
  SocialMessageAttachment,
  SocialMessageReplyRef,
} from '@/types/social-inbox';
import {
  formatPhoneForWhatsApp,
  buildWhatsAppUrl,
  buildWhatsAppWebUrl,
  buildWhatsAppProtocolUrl,
} from '@/lib/social-helpers';
import {
  isValidLineTargetId,
  LineMessageObject,
} from '@/lib/line';
import {
  getStoredLineOaSettings,
  sendLineMessageSavingQuota,
} from '@/lib/line-internal';
import { sendGmailReply } from '@/lib/gmail-inbox';
import {
  isSafeExternalHttpUrl,
  resolvePublicHttpsMediaUrl as resolvePublicHttpsImageUrl,
  loadSocialChannelConfig,
  findSocialConversationById,
  insertSocialMessageAndTouchConversation,
} from '@/lib/social-inbox-internal';
import {
  getWhatsAppQrStatusAsync,
  sendDirectWhatsAppQrMessage,
} from '@/lib/whatsapp-qr-manager';
import {
  isWhatsAppBsuid,
  isWhatsAppLidId,
  isWhatsAppNonPhoneId,
  resolveWhatsAppCloudCredentials,
  sendWhatsAppCloudApiMessage,
} from '@/lib/whatsapp-cloud-api';
import {
  isLiveMessagingDisabled,
  getLiveMessagingDisabledReason,
} from '@/lib/messaging-env-guard';

export interface DispatchOutboundSocialMessageInput {
  conversationId: string;
  text: string;
  attachments?: SocialMessageAttachment[];
  replyTo?: SocialMessageReplyRef;
  emailSubject?: string;
  senderName: string;
  senderId?: string;
  senderRole?: string;
  /** Keep existing unreadCount (e.g. if AI handoff wants staff to still see unread) */
  preserveUnreadCount?: boolean;
}

export type DispatchOutboundSocialMessageResult =
  | {
      success: true;
      message: SocialMessage;
      conversation: SocialConversation;
      whatsappUrl?: string;
      whatsappWebUrl?: string;
      whatsappProtocolUrl?: string;
    }
  | {
      success: false;
      error: string;
    };

export async function dispatchOutboundSocialMessageInternal(
  input: DispatchOutboundSocialMessageInput
): Promise<DispatchOutboundSocialMessageResult> {
  try {
    const text = (input.text || '').trim();
    const attachments = input.attachments || [];
    if (!text && attachments.length === 0) {
      return { success: false, error: 'Message cannot be empty.' };
    }

    const [conv, config] = await Promise.all([
      findSocialConversationById(input.conversationId),
      loadSocialChannelConfig(),
    ]);

    if (!conv) {
      return { success: false, error: 'Conversation not found.' };
    }

    const nowIso = new Date().toISOString();
    const messageId = `msg_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

    // Format text with reply quote if replying to a specific message
    const outboundTextWithQuote =
      input.replyTo && text
        ? `↩️ "${input.replyTo.text.slice(0, 80)}${input.replyTo.text.length > 80 ? '...' : ''}"\n${text}`
        : text;

    const waCreds = resolveWhatsAppCloudCredentials(config.whatsapp);
    // Always check QR Linked Device status so Dual-Sync keeps Omni Chat & WhatsApp Web 100% synced in both directions!
    const waQr =
      conv.channel === 'whatsapp'
        ? await getWhatsAppQrStatusAsync(true)
        : { status: 'disconnected' as const };
    const hasQrLinked =
      conv.channel === 'whatsapp' &&
      (waQr.status === 'connected' || waQr.status === 'connecting');

    // Resolve public HTTPS URLs for any image, video & file attachments when needed by external HTTP APIs
    const resolvedImageUrls: string[] = [];
    const resolvedVideoAttachments: Array<{ url: string; previewUrl?: string; name?: string }> = [];
    const resolvedFileAttachments: Array<{ url: string; name?: string }> = [];
    if ((conv.channel !== 'whatsapp' || waCreds.isConfigured || !hasQrLinked) && attachments.length > 0) {
      for (const att of attachments) {
        if (att.type === 'image' && att.url) {
          const httpsUrl = await resolvePublicHttpsImageUrl(att.url);
          if (httpsUrl) {
            resolvedImageUrls.push(httpsUrl);
          }
        } else if (att.type === 'video' && att.url) {
          const httpsUrl = await resolvePublicHttpsImageUrl(att.url);
          const httpsPreview = att.previewUrl
            ? await resolvePublicHttpsImageUrl(att.previewUrl)
            : undefined;
          if (httpsUrl) {
            resolvedVideoAttachments.push({
              url: httpsUrl,
              previewUrl: httpsPreview || undefined,
              name: att.name,
            });
          }
        } else if (att.type === 'file' && att.url) {
          const httpsUrl = await resolvePublicHttpsImageUrl(att.url);
          if (httpsUrl) {
            resolvedFileAttachments.push({ url: httpsUrl, name: att.name });
          }
        }
      }
    }

    let deliveryMethod: SocialMessage['deliveryMethod'] = 'platform_log';
    let status: SocialMessage['status'] = 'sent';
    let externalMessageId: string | undefined;
    let externalError: string | undefined;
    let whatsappUrl: string | undefined;
    let whatsappWebUrl: string | undefined;
    let whatsappProtocolUrl: string | undefined;

    // 1. Real LINE OA API Delivery (@thatlaundryshop & @050ehvzb)
    if (conv.channel === 'line') {
      deliveryMethod = 'line_api';
      if (!isValidLineTargetId(conv.externalContactId)) {
        status = 'failed';
        externalError = 'Invalid LINE target ID';
      } else {
        const lineSettings = await getStoredLineOaSettings(conv.brand);
        if (!lineSettings.channelAccessToken) {
          status = 'failed';
          externalError = 'LINE OA Channel Access Token is not configured';
        } else {
          const lineMsgs: LineMessageObject[] = [];
          const fallbackVideoLinks = resolvedVideoAttachments
            .filter((v) => !v.previewUrl)
            .map((v) => `🎥 ${v.name || 'Video'}: ${v.url}`);
          const fileLinksText = [
            ...fallbackVideoLinks,
            ...resolvedFileAttachments.map((f) => `📎 ${f.name || 'Document'}: ${f.url}`),
          ].join('\n');
          const combinedLineText = [outboundTextWithQuote, fileLinksText]
            .filter(Boolean)
            .join('\n\n');
          if (combinedLineText) {
            lineMsgs.push({ type: 'text', text: combinedLineText });
          }
          for (const httpsImg of resolvedImageUrls.slice(0, 4)) {
            lineMsgs.push({
              type: 'image',
              originalContentUrl: httpsImg,
              previewImageUrl: httpsImg,
            });
          }
          for (const vid of resolvedVideoAttachments.filter((v) => Boolean(v.previewUrl)).slice(0, 4)) {
            lineMsgs.push({
              type: 'video',
              originalContentUrl: vid.url,
              previewImageUrl: vid.previewUrl!,
            });
          }
          if (lineMsgs.length > 0) {
            const pushRes = await sendLineMessageSavingQuota({
              channelAccessToken: lineSettings.channelAccessToken,
              to: conv.externalContactId,
              messages: lineMsgs,
            });
            if (pushRes.ok) {
              deliveryMethod = pushRes.usedReplyApi ? 'line_reply_api' : 'line_api';
              status = 'delivered';
            } else {
              status = 'failed';
              externalError = pushRes.error;
            }
          } else {
            status = 'failed';
            externalError = 'Could not resolve attachment URL for LINE delivery';
          }
        }
      }
    }
    // 2. WhatsApp Live Delivery (Cloud API, Self-Hosted/QR Gateway API, or Live Web/App Bridge)
    else if (conv.channel === 'whatsapp') {
      const targetRaw = (conv.externalContactId || conv.contactPhone || '').trim();
      const targetIsBsuid = isWhatsAppBsuid(targetRaw);
      const targetIsLid = isWhatsAppLidId(targetRaw);
      const targetIsNonPhone = isWhatsAppNonPhoneId(targetRaw);
      const cc = config.whatsapp.defaultCountryCode || '66';
      const fallbackContactPhone =
        conv.contactPhone && !isWhatsAppNonPhoneId(conv.contactPhone)
          ? formatPhoneForWhatsApp(conv.contactPhone, cc)
          : '';
      const cloudApiPhoneE164 = !targetIsNonPhone
        ? formatPhoneForWhatsApp(targetRaw, cc)
        : targetIsLid && fallbackContactPhone.length >= 7
        ? fallbackContactPhone
        : '';
      const e164 =
        cloudApiPhoneE164 || (targetIsNonPhone ? targetRaw : formatPhoneForWhatsApp(targetRaw, cc));
      const waBody =
        resolvedImageUrls.length > 0 && outboundTextWithQuote
          ? `${outboundTextWithQuote}\n\n📷 Photo: ${resolvedImageUrls.join('\n')}`
          : resolvedImageUrls.length > 0
          ? `📷 Photo: ${resolvedImageUrls.join('\n')}`
          : outboundTextWithQuote;

      if (!targetIsNonPhone || cloudApiPhoneE164.length >= 7) {
        const linkTarget = cloudApiPhoneE164 || targetRaw;
        whatsappUrl = buildWhatsAppUrl(linkTarget, waBody, cc);
        whatsappWebUrl = buildWhatsAppWebUrl(linkTarget, waBody, cc);
        whatsappProtocolUrl = buildWhatsAppProtocolUrl(linkTarget, waBody, cc);
      }

      const CLOUD_FREE_WINDOW_MS = 23 * 60 * 60 * 1000;
      const nonEmptyAttCount = attachments.filter((a) => Boolean(a?.url)).length;
      const resolvedCloudAttCount =
        resolvedImageUrls.length + resolvedVideoAttachments.length + resolvedFileAttachments.length;
      const allAttachmentsResolvedForCloud =
        nonEmptyAttCount === 0 || resolvedCloudAttCount >= nonEmptyAttCount;
      const canUseCloudApi = Boolean(
        (!targetIsLid || cloudApiPhoneE164.length >= 7) && waCreds.isConfigured
      );

      const latestInbound = await prisma.socialMessage
        .findFirst({
          where: { conversationId: conv.id, direction: 'inbound' },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        })
        .catch(() => null);
      const hasPriorInbound = Boolean(latestInbound?.createdAt);
      const isWithinFreeCloudWindow = Boolean(
        canUseCloudApi &&
          allAttachmentsResolvedForCloud &&
          latestInbound?.createdAt &&
          Date.now() - latestInbound.createdAt.getTime() < CLOUD_FREE_WINDOW_MS
      );
      const preferCloudApiFirst = Boolean(
        canUseCloudApi && allAttachmentsResolvedForCloud && isWithinFreeCloudWindow
      );

      let waQrSendUncertain = false;
      let waNotOnWhatsApp = false;
      let waDelivered = false;

      const waQrTarget =
        targetIsBsuid && fallbackContactPhone.length >= 7 ? fallbackContactPhone : targetRaw;
      const tryWaQr = async (): Promise<boolean> => {
        if (!hasQrLinked) return false;
        const qrRes = await sendDirectWhatsAppQrMessage({
          phone: waQrTarget,
          countryCode: cc,
          text: outboundTextWithQuote,
          attachments,
          messageId,
          skipOnWhatsAppCheck: hasPriorInbound,
        });
        deliveryMethod = 'whatsapp_gateway_api';
        if (qrRes.ok) {
          if (qrRes.externalMessageId) {
            externalMessageId = qrRes.externalMessageId;
          }
          externalError = undefined;
          return true;
        }
        externalError = qrRes.error || 'WhatsApp QR send failed';
        if (qrRes.uncertain) {
          waQrSendUncertain = true;
        }
        if (qrRes.notOnWhatsApp) {
          waNotOnWhatsApp = true;
        }
        return false;
      };

      const tryCloudApi = async (allowTemplateFallback: boolean): Promise<boolean> => {
        if (!canUseCloudApi) return false;
        deliveryMethod = 'whatsapp_cloud_api';
        const targetReplyMsg = input.replyTo?.messageId
          ? await prisma.socialMessage.findUnique({
              where: { id: input.replyTo.messageId },
              select: { externalMessageId: true },
            })
          : null;
        const replyWamid = targetReplyMsg?.externalMessageId?.startsWith('wamid.')
          ? targetReplyMsg.externalMessageId
          : undefined;

        const cloudSend = await sendWhatsAppCloudApiMessage({
          phoneNumberId: waCreds.phoneNumberId,
          accessToken: waCreds.accessToken,
          toPhoneE164: cloudApiPhoneE164 || e164,
          toBsuid: targetIsBsuid ? targetRaw : undefined,
          customerName: conv.customerName || conv.contactName,
          text: replyWamid ? text : outboundTextWithQuote,
          resolvedImageUrls,
          videoAttachments: resolvedVideoAttachments,
          fileAttachments: resolvedFileAttachments,
          replyToExternalMessageId: replyWamid,
          allowTemplateFallback,
        });

        if (cloudSend.delivered) {
          externalMessageId = cloudSend.externalMessageId;
          externalError = cloudSend.error || undefined;
          return true;
        }
        externalError = cloudSend.error;
        return false;
      };

      if (preferCloudApiFirst) {
        // Priority 1 (within free 24h Customer Service Window): Meta Cloud API (zero E2EE desync, auto-syncs to WA App)
        waDelivered = await tryCloudApi(false);
        const cloudErr = !waDelivered ? externalError : undefined;
        // Priority 2: Direct WhatsApp QR fallback (skip paid template: 0-Baht guarantee)
        if (!waDelivered && hasQrLinked) {
          waDelivered = await tryWaQr();
          if (!waDelivered && cloudErr && externalError && cloudErr !== externalError) {
            externalError = `Cloud API: ${cloudErr} | WA QR: ${externalError}`;
          }
        }
        if (waDelivered) {
          status = 'delivered';
        } else if (!waQrSendUncertain) {
          deliveryMethod = hasQrLinked ? 'whatsapp_gateway_api' : 'whatsapp_web_bridge';
          status = 'failed';
        }
      } else {
        // Priority 1 (outside 24h window, @lid, or unconfigured Cloud API): Built-in Direct WhatsApp QR Link
        let qrErr: string | undefined;
        if (hasQrLinked) {
          waDelivered = await tryWaQr();
          if (waDelivered) {
            status = 'delivered';
          } else {
            qrErr = externalError;
            if (!waQrSendUncertain && (!canUseCloudApi || waNotOnWhatsApp)) {
              status = 'failed';
            }
          }
        }
        // Priority 2: Official Meta WhatsApp Business Cloud API (locked 0-Baht: never auto-fire paid template)
        if (!waDelivered && !waQrSendUncertain && !waNotOnWhatsApp && canUseCloudApi) {
          waDelivered = await tryCloudApi(false);
          if (waDelivered) {
            status = 'delivered';
          } else {
            if (qrErr && externalError && qrErr !== externalError) {
              externalError = `WA QR: ${qrErr} | Cloud API: ${externalError}`;
            } else if (qrErr && !externalError) {
              externalError = qrErr;
            }
            deliveryMethod = 'whatsapp_web_bridge';
            status = 'failed';
          }
        }
      }

      // Mode B: Custom WhatsApp QR / REST Gateway API
      if (
        !preferCloudApiFirst &&
        !waDelivered &&
        !waQrSendUncertain &&
        !waNotOnWhatsApp &&
        !canUseCloudApi &&
        config.whatsapp.mode === 'gateway_api' &&
        config.whatsapp.gatewayUrl?.trim() &&
        isSafeExternalHttpUrl(config.whatsapp.gatewayUrl)
      ) {
        deliveryMethod = 'whatsapp_gateway_api';
        try {
          const gwHeaders: Record<string, string> = {
            'Content-Type': 'application/json',
          };
          if (config.whatsapp.gatewayApiKey?.trim()) {
            gwHeaders['Authorization'] = `Bearer ${config.whatsapp.gatewayApiKey.trim()}`;
            gwHeaders['X-Api-Key'] = config.whatsapp.gatewayApiKey.trim();
            gwHeaders['apikey'] = config.whatsapp.gatewayApiKey.trim();
          }
          const gwRes = await fetch(config.whatsapp.gatewayUrl.trim(), {
            method: 'POST',
            headers: gwHeaders,
            body: JSON.stringify({
              session: config.whatsapp.gatewayInstanceId || 'default',
              instanceId: config.whatsapp.gatewayInstanceId || 'default',
              phone: e164,
              chatId: `${e164}@c.us`,
              to: e164,
              text: outboundTextWithQuote || '[Image]',
              body: outboundTextWithQuote || '[Image]',
              imageUrl: resolvedImageUrls[0] || undefined,
            }),
          });
          if (gwRes.ok) {
            status = 'delivered';
          } else {
            deliveryMethod = 'whatsapp_web_bridge';
            status = externalError ? 'failed' : 'delivered';
          }
        } catch {
          deliveryMethod = 'whatsapp_web_bridge';
          status = externalError ? 'failed' : 'delivered';
        }
      }
      // Mode C: Live WhatsApp Web / Native App Bridge (no live API delivered it automatically)
      else if (!waDelivered && !hasQrLinked && !preferCloudApiFirst && !canUseCloudApi) {
        deliveryMethod = 'whatsapp_web_bridge';
        status = 'failed';
        externalError =
          externalError ||
          'WhatsApp QR และ Cloud API ไม่ได้เชื่อมต่อ (ยังไม่ได้ส่งถึงลูกค้า — กรุณาส่งผ่านปุ่ม WA)';
      }
    }
    // 3. Facebook Messenger & Instagram Direct Live Delivery via Meta Graph API
    else if (conv.channel === 'facebook' || conv.channel === 'instagram') {
      const token =
        conv.channel === 'facebook'
          ? config.facebook.pageAccessToken?.trim()
          : config.instagram.accessToken?.trim() || config.facebook.pageAccessToken?.trim();

      if (token && conv.externalContactId && !conv.externalContactId.startsWith('@')) {
        deliveryMethod = 'meta_graph_api';
        if (isLiveMessagingDisabled()) {
          status = 'failed';
          externalError = getLiveMessagingDisabledReason(conv.channel === 'facebook' ? 'Facebook' : 'Instagram');
        } else {
        try {
          const endpoint = `https://graph.facebook.com/v19.0/me/messages?access_token=${encodeURIComponent(
            token
          )}`;
          if (outboundTextWithQuote) {
            const fbRes = await fetch(endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                recipient: { id: conv.externalContactId },
                messaging_type: 'RESPONSE',
                message: { text: outboundTextWithQuote },
              }),
            });
            if (fbRes.ok) {
              status = 'delivered';
            } else {
              const errData = await fbRes.json().catch(() => ({}));
              externalError = errData?.error?.message;
            }
          }
          for (const httpsImg of resolvedImageUrls) {
            const imgRes = await fetch(endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                recipient: { id: conv.externalContactId },
                messaging_type: 'RESPONSE',
                message: {
                  attachment: {
                    type: 'image',
                    payload: { url: httpsImg, is_reusable: true },
                  },
                },
              }),
            });
            if (imgRes.ok) status = 'delivered';
          }
        } catch (err: any) {
          externalError = err?.message;
        }
        }
      } else {
        deliveryMethod = 'social_api';
        status = 'delivered';
      }
    }
    // 4. Gmail / Email Live Delivery via SMTP
    else if (conv.channel === 'email') {
      deliveryMethod = 'gmail_smtp';
      if (isLiveMessagingDisabled()) {
        status = 'failed';
        externalError = getLiveMessagingDisabledReason('Email');
      } else {
      const targetEmail = (conv.externalContactId || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
        return {
          success: false,
          error:
            'รายการ Booking นี้ไม่มีอีเมลลูกค้า กรุณาติดต่อลูกค้าทาง WhatsApp หรือโทรศัพท์แทน',
        };
      }
      const customSubj = (input.emailSubject || '').trim();
      const rawLastSubj = (conv.lastMessageText || '').match(/^📧\s+([^\n]+)/)?.[1]?.trim();
      const replySubject = customSubj
        ? customSubj
        : rawLastSubj
        ? rawLastSubj.toLowerCase().startsWith('re:')
          ? rawLastSubj
          : `Re: ${rawLastSubj}`
        : `Re: That Laundry Shop`;
      const allMailAttachments = [
        ...resolvedImageUrls.map((url, idx) => ({ url, name: `photo-${idx + 1}.jpg` })),
        ...resolvedVideoAttachments.map((v, idx) => ({
          url: v.url,
          name: v.name || `video-${idx + 1}.mp4`,
        })),
        ...resolvedFileAttachments.map((f, idx) => ({ url: f.url, name: f.name || `file-${idx + 1}` })),
      ];
      const mailRes = await sendGmailReply({
        emailCfg: config.email,
        toEmail: conv.externalContactId,
        subject: replySubject,
        text: outboundTextWithQuote || 'Please see attached.',
        attachments: allMailAttachments,
      });
      if (mailRes.ok) {
        status = 'delivered';
        externalMessageId = mailRes.externalMessageId;
      } else {
        status = 'failed';
        externalError = mailRes.error;
      }
      }
    }
    // 5. Telegram Live Delivery via Telegram Bot API
    else if (conv.channel === 'telegram') {
      const botToken = config.telegram.botToken?.trim();
      if (botToken && conv.externalContactId) {
        deliveryMethod = 'telegram_bot_api';
        if (isLiveMessagingDisabled()) {
          status = 'failed';
          externalError = getLiveMessagingDisabledReason('Telegram');
        } else {
        try {
          const chatId = conv.externalContactId;
          if (outboundTextWithQuote) {
            const tgRes = await fetch(
              `https://api.telegram.org/bot${botToken}/sendMessage`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  chat_id: chatId,
                  text: outboundTextWithQuote,
                }),
              }
            );
            if (tgRes.ok) {
              status = 'delivered';
            } else {
              const errData = await tgRes.json().catch(() => ({}));
              externalError = errData?.description;
            }
          }
          for (const httpsImg of resolvedImageUrls) {
            const photoRes = await fetch(
              `https://api.telegram.org/bot${botToken}/sendPhoto`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  chat_id: chatId,
                  photo: httpsImg,
                }),
              }
            );
            if (photoRes.ok) status = 'delivered';
          }
        } catch (err: any) {
          externalError = err?.message;
        }
        }
      } else {
        deliveryMethod = 'social_api';
        status = 'delivered';
      }
    }
    // 6. Other Social Channels
    else {
      deliveryMethod = 'social_api';
      status = 'delivered';
    }

    const newMsg: SocialMessage = {
      id: messageId,
      conversationId: conv.id,
      channel: conv.channel,
      direction: 'outbound',
      text: text || (attachments.length > 0 ? '📷 [Sent Photo / Attachment]' : ''),
      attachments: attachments.length > 0 ? attachments : undefined,
      replyTo: input.replyTo,
      senderName: input.senderName || 'Staff',
      senderId: input.senderId,
      senderRole: input.senderRole,
      status,
      deliveryMethod,
      externalMessageId,
      externalError,
      createdAt: nowIso,
    };

    const updatedConv: SocialConversation = {
      ...conv,
      lastMessageText: newMsg.text,
      lastMessageAt: nowIso,
      lastMessageDirection: 'outbound',
      unreadCount: input.preserveUnreadCount ? conv.unreadCount || 0 : 0,
      status: conv.status === 'resolved' ? 'open' : conv.status,
      updatedAt: nowIso,
    };

    const committed = await insertSocialMessageAndTouchConversation({
      message: newMsg,
      conversation: updatedConv,
      incrementUnread: false,
    });

    try {
      const { publishOrderEvent } = await import('@/lib/realtime-bus');
      await publishOrderEvent({
        type: 'social.updated',
        jobId: `__SOCIAL_OUT_${committed.message.id}`,
        updatedAt: new Date(),
        socialPayload: {
          kind: 'message',
          conversation: committed.conversation,
          message: committed.message,
          version: committed.version,
        },
      });
    } catch {}

    return {
      success: true,
      message: committed.message,
      conversation: committed.conversation,
      whatsappUrl,
      whatsappWebUrl,
      whatsappProtocolUrl,
    };
  } catch (err: any) {
    console.error('[dispatchOutboundSocialMessageInternal] Error:', err);
    return {
      success: false,
      error: err?.message || 'Failed to send message',
    };
  }
}
