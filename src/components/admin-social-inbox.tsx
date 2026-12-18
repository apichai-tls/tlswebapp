'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback, useSyncExternalStore, useDeferredValue } from 'react';
import {
  MessageSquare,
  Send,
  Plus,
  Search,
  Phone,
  CheckCheck,
  Sparkles,
  ExternalLink,
  RefreshCw,
  Settings,
  UserCheck,
  Copy,
  Trash2,
  Image as ImageIcon,
  ShoppingBag,
  ChevronRight,
  Link2,
  Unlink,
  CheckCircle2,
  MessageCircle,
  X,
  Zap,
  Paperclip,
  Smile,
  Reply,
  Volume2,
  VolumeX,
  Radio,
  AppWindow,
  Smartphone,
  Eye,
  Upload,
  QrCode,
  Calculator,
  MapPin,
  Store,
  Crown,
  RotateCcw,
  UserPlus,
  Type,
  Bot,
  ShieldAlert,
} from 'lucide-react';
import { SocialAiReplyModal } from '@/components/social-ai-reply-modal';
import { SocialQuickRepliesModal } from '@/components/social-quick-replies-modal';
import AdminFeeCalculator, { type CalculatorOrderPayload } from '@/components/admin-fee-calculator';
import { AdminCustomerDialog } from '@/components/admin-customer-dialog';
import { LocationInput } from '@/components/location-input';
import { customerStore, poiStore, shopStore, getClosestShopId, getDirectDistance, type LatLng } from '@/lib/store';
import { getRoute, getClosestShopByRoute } from '@/lib/map-api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  SocialChannel,
  SocialChannelConfig,
  SocialChannelLiveStatus,
  SocialConversation,
  SocialMessage,
  SocialMessageAttachment,
  SocialMessageReplyRef,
  SOCIAL_CHANNEL_META,
  COUNTRY_CODES_LIST,
  DEFAULT_QUICK_TEMPLATES,
  QuickReplyTemplate,
  DEFAULT_SOCIAL_AI_REPLY_CONFIG,
  SocialAiDraftResult,
  SocialAiReplyConfig,
  SocialConversationAiMode,
  SocialConversationAiOverride,
} from '@/types/social-inbox';
import {
  getSocialAiReplyStateAction,
  saveSocialAiReplyConfigAction,
  setConversationAiModeAction,
  generateSocialAiDraftAction,
} from '@/actions/social-ai-reply';
import {
  getQuickReplyTemplatesAction,
  saveQuickReplyTemplatesAction,
} from '@/actions/social-quick-replies';
import {
  formatPhoneForWhatsApp,
  buildWhatsAppUrl,
  buildWhatsAppWebUrl,
  buildWhatsAppProtocolUrl,
  normalizePhoneKey,
  getChannelColorClasses,
  isWhatsAppNonPhoneId,
  getLineReplyQuotaStatus,
} from '@/lib/social-helpers';
import {
  getSocialInboxFastAction,
  getSocialInboxDataAction,
  getConversationMessagesAction,
  searchSocialMessagesAction,
  createWhatsAppChatAction,
  createMultiChannelChatAction,
  sendSocialMessageAction,
  recordInboundSocialMessageAction,
  updateSocialConversationAction,
  markAllSocialConversationsAsReadAction,
  deleteSocialConversationAction,
  saveSocialChannelConfigAction,
  pollLiveChannelUpdatesAction,
  checkChannelsLiveStatusAction,
  startWhatsAppQrPairingAction,
  getWhatsAppQrStatusAction,
  disconnectWhatsAppQrAction,
  testWhatsAppCloudApiAction,
  testGmailConnectionAction,
  syncGmailInboxAction,
  ensureCustomerForBookingAction,
} from '@/actions/social-inbox';
import type { WhatsAppQrState } from '@/lib/whatsapp-qr-manager';
import type { WhatsAppCloudVerificationResult } from '@/lib/whatsapp-cloud-api';
import {
  extractDialCodeFromInternationalPhone,
  filterWorldCountryCodes,
  findCountryByDialCode,
} from '@/lib/world-country-codes';
import { syncLineOaFollowersAction } from '@/actions/line';

const QUICK_EMOJIS = [
  '👋',
  '🙏',
  '✨',
  '🧺',
  '👕',
  '👗',
  '🚚',
  '✅',
  '💳',
  '❤️',
  '😊',
  '👍',
  '🎉',
  '🫧',
  '🕒',
  '📍',
  '📸',
  '🧾',
  '🌟',
  '💐',
  '🔥',
  '💯',
  '🤝',
  '📞',
];

function renderHighlightedSnippet(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!text || !q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  const qLower = q.toLowerCase();
  return parts.map((part, idx) =>
    part.toLowerCase() === qLower ? (
      <mark key={idx} className="bg-amber-200/90 text-slate-950 rounded px-0.5 font-bold">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

interface AdminSocialInboxProps {
  isHidden?: boolean;
  currentUser?: any;
  customers?: any[];
  jobs?: any[];
  shops?: any[];
  onCreateJobForCustomer?: (customer: any) => void;
  onEditJob?: (job: any) => void;
  onCreateOrderFromCalculator?: (payload: CalculatorOrderPayload) => void;
  onNavigateToPois?: () => void;
}

export const AdminSocialInbox = React.memo(function AdminSocialInbox({
  isHidden = false,
  currentUser,
  customers = [],
  jobs = [],
  shops = [],
  onCreateJobForCustomer,
  onEditJob,
  onCreateOrderFromCalculator,
  onNavigateToPois,
}: AdminSocialInboxProps) {
  const [conversations, setConversations] = useState<SocialConversation[]>([]);
  const [messages, setMessages] = useState<SocialMessage[]>([]);
  const [config, setConfig] = useState<SocialChannelConfig | null>(null);
  const [liveStatuses, setLiveStatuses] = useState<Record<
    SocialChannel,
    SocialChannelLiveStatus
  > | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingLine, setSyncingLine] = useState(false);
  const [liveConnected, setLiveConnected] = useState(true);
  const [lastLiveSyncAt, setLastLiveSyncAt] = useState<string>('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [testingWaCloud, setTestingWaCloud] = useState(false);
  const [waCloudTestResult, setWaCloudTestResult] = useState<WhatsAppCloudVerificationResult | null>(null);

  // Font Size Preference (S / M / L / XL, persisted in localStorage)
  type ChatFontSizeKey = 'sm' | 'md' | 'lg' | 'xl';
  const [chatFontSize, setChatFontSize] = useState<ChatFontSizeKey>('lg');

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('tls_social_chat_font_size') as ChatFontSizeKey | null;
      if (saved && (saved === 'sm' || saved === 'md' || saved === 'lg' || saved === 'xl')) {
        setChatFontSize(saved);
      }
    } catch {}
  }, []);

  const handleChangeChatFontSize = useCallback((size: ChatFontSizeKey) => {
    setChatFontSize(size);
    try {
      window.localStorage.setItem('tls_social_chat_font_size', size);
    } catch {}
  }, []);

  const fontScale = useMemo(() => {
    const map: Record<
      ChatFontSizeKey,
      {
        convName: string;
        convPreview: string;
        convMeta: string;
        headerTitle: string;
        headerMeta: string;
        msgText: string;
        msgMeta: string;
        input: string;
      }
    > = {
      sm: {
        convName: 'text-xs',
        convPreview: 'text-[11px]',
        convMeta: 'text-[10px]',
        headerTitle: 'text-sm',
        headerMeta: 'text-[11px]',
        msgText: 'text-[12.5px] leading-relaxed',
        msgMeta: 'text-[10px]',
        input: 'text-xs',
      },
      md: {
        convName: 'text-[13px]',
        convPreview: 'text-xs',
        convMeta: 'text-[10.5px]',
        headerTitle: 'text-[15px]',
        headerMeta: 'text-xs',
        msgText: 'text-[13.5px] leading-relaxed',
        msgMeta: 'text-[11px]',
        input: 'text-[13px]',
      },
      lg: {
        convName: 'text-sm',
        convPreview: 'text-[13px]',
        convMeta: 'text-[11px]',
        headerTitle: 'text-base',
        headerMeta: 'text-xs',
        msgText: 'text-[15px] leading-relaxed',
        msgMeta: 'text-[11.5px]',
        input: 'text-sm',
      },
      xl: {
        convName: 'text-[15px]',
        convPreview: 'text-sm',
        convMeta: 'text-xs',
        headerTitle: 'text-lg',
        headerMeta: 'text-[13px]',
        msgText: 'text-[17px] leading-relaxed',
        msgMeta: 'text-xs',
        input: 'text-[15px]',
      },
    };
    return map[chatFontSize];
  }, [chatFontSize]);

  // Filters & Selection
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [channelFilter, setChannelFilter] = useState<'all' | SocialChannel>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unread' | 'open' | 'resolved'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [messageSearchHits, setMessageSearchHits] = useState<
    Map<
      string,
      {
        messageId: string;
        snippet: string;
        direction: string;
        createdAt: string;
        matchCount: number;
      }
    >
  >(new Map());
  const [isSearchingMessages, setIsSearchingMessages] = useState(false);
  const messageSearchReqIdRef = useRef(0);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [visibleConvCount, setVisibleConvCount] = useState(50);
  const [loadingThreadId, setLoadingThreadId] = useState<string | null>(null);
  const loadedFullThreadsRef = useRef<Set<string>>(new Set());
  const prefetchingThreadsRef = useRef<Set<string>>(new Set());

  // Reset sidebar window when filters or search change
  useEffect(() => {
    setVisibleConvCount(50);
  }, [channelFilter, statusFilter, deferredSearchQuery]);

  // Debounced full-chat message history search against PostgreSQL SocialMessage
  useEffect(() => {
    const q = deferredSearchQuery.trim();
    if (q.length < 2) {
      messageSearchReqIdRef.current += 1;
      setMessageSearchHits(new Map());
      setIsSearchingMessages(false);
      return;
    }

    setIsSearchingMessages(true);
    const reqId = ++messageSearchReqIdRef.current;
    const timer = setTimeout(async () => {
      try {
        const res = await searchSocialMessagesAction({
          query: q,
          channel: channelFilter,
        });
        if (reqId !== messageSearchReqIdRef.current) return;
        const map = new Map<
          string,
          {
            messageId: string;
            snippet: string;
            direction: string;
            createdAt: string;
            matchCount: number;
          }
        >();
        if (res.success && Array.isArray(res.hits)) {
          for (const hit of res.hits) {
            map.set(hit.conversationId, hit);
          }
        }
        setMessageSearchHits(map);
      } catch {
        if (reqId === messageSearchReqIdRef.current) {
          setMessageSearchHits(new Map());
        }
      } finally {
        if (reqId === messageSearchReqIdRef.current) {
          setIsSearchingMessages(false);
        }
      }
    }, 280);

    return () => clearTimeout(timer);
  }, [deferredSearchQuery, channelFilter]);

  // 0ms Instant Hydrate from localStorage (conversations + latest 80 messages)
  // so opening Omnichannel paints immediately with zero spinner AND instant recent chat history
  useEffect(() => {
    try {
      const rawConvs = window.localStorage.getItem('tls_social_conv_cache_v1');
      if (rawConvs) {
        const cached = JSON.parse(rawConvs);
        if (Array.isArray(cached) && cached.length > 0) {
          setConversations((prev) => (prev.length === 0 ? cached : prev));
          setLoading(false);
        }
      }
      const rawMsgs = window.localStorage.getItem('tls_social_msg_cache_v1');
      if (rawMsgs) {
        const cachedMsgs = JSON.parse(rawMsgs);
        if (Array.isArray(cachedMsgs) && cachedMsgs.length > 0) {
          setMessages((prev) => (prev.length === 0 ? cachedMsgs : prev));
        }
      }
    } catch {}
  }, []);

  // Debounced background save of top 120 conversations + latest 80 messages to localStorage
  useEffect(() => {
    if (conversations.length === 0) return;
    const timer = setTimeout(() => {
      try {
        window.localStorage.setItem(
          'tls_social_conv_cache_v1',
          JSON.stringify(conversations.slice(0, 120))
        );
      } catch {}
    }, 800);
    return () => clearTimeout(timer);
  }, [conversations]);

  useEffect(() => {
    if (messages.length === 0) return;
    const timer = setTimeout(() => {
      try {
        window.localStorage.setItem(
          'tls_social_msg_cache_v1',
          JSON.stringify(messages.slice(-80))
        );
      } catch {}
    }, 1000);
    return () => clearTimeout(timer);
  }, [messages]);

  // Native App Composer State
  const [composerText, setComposerText] = useState('');
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [emailReplySubject, setEmailReplySubject] = useState('');
  const [expandedEmailSigIds, setExpandedEmailSigIds] = useState<Record<string, boolean>>({});
  const [stagedAttachments, setStagedAttachments] = useState<SocialMessageAttachment[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [showAttachmentInput, setShowAttachmentInput] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [replyingTo, setReplyingTo] = useState<SocialMessageReplyRef | null>(null);
  const [showTemplatesBar, setShowTemplatesBar] = useState(true);
  const [templateLang, setTemplateLang] = useState<'en' | 'th' | 'both'>('en');
  const [quickTemplates, setQuickTemplates] = useState<QuickReplyTemplate[]>(DEFAULT_QUICK_TEMPLATES);
  const [isQuickRepliesModalOpen, setIsQuickRepliesModalOpen] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [openWaWebOnSend, setOpenWaWebOnSend] = useState(false);
  const [sendingMsg, setSendingMsg] = useState(false);
  const sendingMsgRef = useRef(false);
  const [retryingMsgId, setRetryingMsgId] = useState<string | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

  // Auto-resize composer textarea so users can always see multi-line or long messages
  useEffect(() => {
    const el = composerTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const minH = 76;
    const maxH = 220;
    const nextH = Math.min(Math.max(el.scrollHeight, minH), maxH);
    el.style.height = `${nextH}px`;
  }, [composerText, selectedConvId, chatFontSize]);

  // Modal 1: Create New WhatsApp Chat
  const [isNewWhatsAppOpen, setIsNewWhatsAppOpen] = useState(false);
  const [waCustomerSearch, setWaCustomerSearch] = useState('');
  const [waSelectedCustomerId, setWaSelectedCustomerId] = useState<string>('');
  const [waCountryCode, setWaCountryCode] = useState('66');
  const [waCountryCodeInput, setWaCountryCodeInput] = useState('+66');
  const [showCountryCodeDropdown, setShowCountryCodeDropdown] = useState(false);
  const [waPhoneInput, setWaPhoneInput] = useState('');
  const [waContactName, setWaContactName] = useState('');
  const [waInitialMessage, setWaInitialMessage] = useState(
    'Hello! 👋 Welcome to That Laundry Shop. How can we assist you with your laundry today?'
  );
  const [waCreateCrmCustomer, setWaCreateCrmCustomer] = useState(false);
  const [creatingWaChat, setCreatingWaChat] = useState(false);

  // Modal 2: Create Multi-Channel Chat (LINE OA, Messenger, Instagram, Telegram)
  const [isNewSocialOpen, setIsNewSocialOpen] = useState(false);
  const [newSocialChannel, setNewSocialChannel] = useState<SocialChannel>('line');
  const [newSocialExtId, setNewSocialExtId] = useState('');
  const [newSocialName, setNewSocialName] = useState('');
  const [newSocialPhone, setNewSocialPhone] = useState('');
  const [newSocialCustomerId, setNewSocialCustomerId] = useState('');
  const [newSocialMessage, setNewSocialMessage] = useState('');
  const [creatingSocialChat, setCreatingSocialChat] = useState(false);

  // Modal 3: Link Conversation to CRM Customer / Create New CRM Customer
  const [isLinkCustomerOpen, setIsLinkCustomerOpen] = useState(false);
  const [linkCustomerSearch, setLinkCustomerSearch] = useState('');
  const [confirmingUnlink, setConfirmingUnlink] = useState(false);
  const [isCreateCustomerOpen, setIsCreateCustomerOpen] = useState(false);

  // Modal 4: Channel Settings & Webhook Configuration
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // AI Customer Responder (Draft + Auto-Reply + Smart Handoff)
  const [isAiSettingsOpen, setIsAiSettingsOpen] = useState(false);
  const [aiConfig, setAiConfig] = useState<SocialAiReplyConfig>(DEFAULT_SOCIAL_AI_REPLY_CONFIG);
  const [aiOverrides, setAiOverrides] = useState<Record<string, SocialConversationAiOverride>>({});
  const [aiGeminiConfigured, setAiGeminiConfigured] = useState(true);
  const [aiIsAfterHoursNow, setAiIsAfterHoursNow] = useState(false);
  const [generatingAiDraft, setGeneratingAiDraft] = useState(false);
  const [lastAiDraftMeta, setLastAiDraftMeta] = useState<SocialAiDraftResult | null>(null);
  const [updatingConvAiMode, setUpdatingConvAiMode] = useState(false);

  useEffect(() => {
    let active = true;
    void getSocialAiReplyStateAction().then((res) => {
      if (!active || !res.success) return;
      if (res.config) setAiConfig(res.config);
      if (res.overrides) setAiOverrides(res.overrides);
      if (typeof res.geminiConfigured === 'boolean') setAiGeminiConfigured(res.geminiConfigured);
      if (typeof res.isAfterHoursNow === 'boolean') setAiIsAfterHoursNow(res.isAfterHoursNow);
    });
    void getQuickReplyTemplatesAction().then((res) => {
      if (!active) return;
      if (res.templates && res.templates.length > 0) {
        setQuickTemplates(res.templates);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSaveQuickTemplates = async (next: QuickReplyTemplate[]): Promise<boolean> => {
    const res = await saveQuickReplyTemplatesAction(next);
    if (res.success && res.templates) {
      setQuickTemplates(res.templates);
      toast.success('Quick replies saved to system');
      return true;
    }
    toast.error(res.error || 'Failed to save quick replies');
    return false;
  };

  // WhatsApp-style /shortcut quick reply lookup when typing "/" at start of composer
  const slashQuery = useMemo(() => {
    if (!composerText.startsWith('/')) return null;
    if (/[\s\n]/.test(composerText)) return null;
    return composerText.slice(1).toLowerCase();
  }, [composerText]);

  const slashMatches = useMemo(() => {
    if (slashQuery === null) return [];
    return quickTemplates
      .filter((t) => {
        if (!slashQuery) return true;
        return (
          (t.shortcut || '').toLowerCase().includes(slashQuery) ||
          t.title.toLowerCase().includes(slashQuery) ||
          (t.titleTh || '').toLowerCase().includes(slashQuery)
        );
      })
      .slice(0, 8);
  }, [slashQuery, quickTemplates]);

  useEffect(() => {
    setSlashActiveIndex(0);
  }, [slashQuery]);

  useEffect(() => {
    setLastAiDraftMeta(null);
  }, [selectedConvId]);

  const handleSaveAiConfig = async (next: SocialAiReplyConfig): Promise<boolean> => {
    const res = await saveSocialAiReplyConfigAction(next);
    if (res.success && res.config) {
      setAiConfig(res.config);
      if (typeof res.isAfterHoursNow === 'boolean') setAiIsAfterHoursNow(res.isAfterHoursNow);
      toast.success(
        res.config.mode === 'draft_only'
          ? 'AI Reply set to Draft Only mode'
          : res.config.mode === 'after_hours_only'
          ? 'AI After-Hours Auto-Reply saved'
          : 'AI Full Auto-Reply enabled'
      );
      return true;
    } else {
      toast.error(res.error || 'Failed to save AI settings');
      return false;
    }
  };

  const handleUpdateConvAiMode = async (
    conversationId: string,
    mode: SocialConversationAiMode,
    clearHandoff = false
  ) => {
    setUpdatingConvAiMode(true);
    try {
      const res = await setConversationAiModeAction({ conversationId, mode, clearHandoff });
      if (res.success && res.overrides) {
        setAiOverrides(res.overrides);
        if (clearHandoff) {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === conversationId
                ? { ...c, tags: (c.tags || []).filter((t) => t !== 'ai_handoff') }
                : c
            )
          );
        }
        toast.success(
          clearHandoff
            ? mode === 'paused'
              ? 'Handoff acknowledged — AI stays paused for this chat'
              : 'Handoff cleared — AI resumed for this chat'
            : mode === 'on'
            ? 'AI Auto-Reply forced ON for this chat'
            : mode === 'paused'
            ? 'AI Auto-Reply PAUSED for this chat'
            : 'Chat reset to global AI Auto-Reply setting'
        );
      } else {
        toast.error(res.error || 'Failed to update AI mode');
      }
    } finally {
      setUpdatingConvAiMode(false);
    }
  };

  const handleGenerateAiDraft = async (tone: 'friendly' | 'concise' | 'formal' = 'friendly') => {
    if (!activeConversation) return;
    setGeneratingAiDraft(true);
    try {
      const res = await generateSocialAiDraftAction({
        conversationId: activeConversation.id,
        tone,
      });
      if (res.success && res.draft) {
        setComposerText(res.draft.replyText);
        setLastAiDraftMeta(res.draft);
        setTimeout(() => {
          composerTextareaRef.current?.focus();
        }, 30);
        if (res.draft.needsHumanHandoff) {
          toast.warning(
            `AI Draft ready (review carefully — ${res.draft.handoffReason || 'needs human review'})`
          );
        } else {
          toast.success(
            `AI Draft ready (${res.draft.detectedLanguage.toUpperCase()} • ${Math.round(
              res.draft.confidence * 100
            )}% confidence)`
          );
        }
      } else {
        toast.error(res.error || 'Could not generate AI draft');
      }
    } finally {
      setGeneratingAiDraft(false);
    }
  };
  const [testingGmail, setTestingGmail] = useState(false);
  const [syncingGmail, setSyncingGmail] = useState(false);
  const [waQrState, setWaQrState] = useState<WhatsAppQrState | null>(null);
  const [loadingWaQr, setLoadingWaQr] = useState(false);
  const [isDistanceCalOpen, setIsDistanceCalOpen] = useState(false);

  // Embedded Mini Distance Calculator State (Right Sidebar)
  const storeCustomers = useSyncExternalStore(customerStore.subscribe, customerStore.getSnapshot, customerStore.getSnapshot);
  const allCustomers = useMemo(() => {
    const map = new Map<string, any>();
    for (const c of customers) {
      if (c?.id) map.set(c.id, c);
    }
    for (const c of storeCustomers) {
      if (c?.id) map.set(c.id, c);
    }
    return Array.from(map.values());
  }, [customers, storeCustomers]);
  const storePois = useSyncExternalStore(poiStore.subscribe, poiStore.getSnapshot, poiStore.getSnapshot);
  const storeShops = useSyncExternalStore(shopStore.subscribe, shopStore.getSnapshot, shopStore.getSnapshot);
  const availableShops = useMemo(
    () => (shops && shops.length > 0 ? shops : storeShops),
    [shops, storeShops]
  );
  const [miniShopId, setMiniShopId] = useState<string>('');
  const [miniAutoShop, setMiniAutoShop] = useState<boolean>(true);
  const [miniSeparateDelivery, setMiniSeparateDelivery] = useState<boolean>(false);
  const [miniTripMode, setMiniTripMode] = useState<'both' | 'pickup' | 'delivery'>('both');
  const [miniIsVip, setMiniIsVip] = useState<boolean>(false);
  const [miniPickupQuery, setMiniPickupQuery] = useState<string>('');
  const [miniDeliveryQuery, setMiniDeliveryQuery] = useState<string>('');
  const [miniPickupLoc, setMiniPickupLoc] = useState<{
    name: string;
    address: string;
    coords: LatLng;
    placeId?: string;
  } | null>(null);
  const [miniDeliveryLoc, setMiniDeliveryLoc] = useState<{
    name: string;
    address: string;
    coords: LatLng;
    placeId?: string;
  } | null>(null);
  const [miniPickupDist, setMiniPickupDist] = useState<number>(0);
  const [miniDeliveryDist, setMiniDeliveryDist] = useState<number>(0);
  const [miniCalculatingRoute, setMiniCalculatingRoute] = useState<boolean>(false);

  const activeMiniShop = useMemo(() => {
    if (miniShopId) return availableShops.find((s: any) => s.id === miniShopId) || availableShops[0];
    return availableShops[0];
  }, [availableShops, miniShopId]);

  const localPoiSearchData = useMemo(() => {
    return storePois.map((p) => ({
      name: p.name,
      address: p.address,
      lat: p.coords.lat,
      lng: p.coords.lng,
      placeId: p.placeId || p.id,
      isLocal: true,
    }));
  }, [storePois]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const prevInboundMsgCountRef = useRef<number | null>(null);
  const selectedConvIdRef = useRef<string | null>(null);
  const recentlyReadConvIdsRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    selectedConvIdRef.current = selectedConvId;
  }, [selectedConvId]);

  // Pleasant two-tone native chat chime using Web Audio API
  const playNotificationChime = useCallback(() => {
    if (!soundEnabled || typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(587.33, now); // D5
      osc1.frequency.setValueAtTime(880, now + 0.09); // A5
      gain1.gain.setValueAtTime(0.08, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.28);
    } catch {}
  }, [soundEnabled]);

  // Launch WhatsApp in Docked Companion Popup Window, Native App, or Web Tab
  const openWhatsAppBridgeWindow = useCallback(
    (phone: string, text?: string, preferredMode?: 'companion_popup' | 'native_app' | 'web_tab') => {
      if (isWhatsAppNonPhoneId(phone)) {
        toast.info('ลูกค้ารายนี้ใช้ WhatsApp ID (ซ่อนเบอร์โทร) กรุณาส่งข้อความผ่านช่องแชทนี้โดยตรง');
        return;
      }
      const mode = preferredMode || config?.whatsapp?.launchTarget || 'companion_popup';
      const cc = config?.whatsapp?.defaultCountryCode || '66';

      if (mode === 'native_app') {
        const protoUrl = buildWhatsAppProtocolUrl(phone, text, cc);
        window.location.href = protoUrl;
        return;
      }

      if (mode === 'companion_popup') {
        const webUrl = buildWhatsAppWebUrl(phone, text, cc);
        const width = 520;
        const height = 760;
        const left = Math.max(0, window.screen.width - width - 30);
        const top = Math.max(0, (window.screen.height - height) / 2);
        window.open(
          webUrl,
          'tls_whatsapp_companion',
          `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes,status=no,toolbar=no,menubar=no`
        );
        return;
      }

      const waUrl = buildWhatsAppUrl(phone, text, cc);
      window.open(waUrl, '_blank', 'noopener,noreferrer');
    },
    [config]
  );

  // Fast Instant Initial Load (<300ms) + Non-Blocking Background Channel Health
  const loadInbox = useCallback(
    async (silent = false) => {
      try {
        if (!silent) setLoading(true);
        else setRefreshing(true);

        // Fire channel health & WhatsApp QR status non-blocking so the chat list renders immediately!
        checkChannelsLiveStatusAction()
          .then((healthRes) => {
            if (healthRes?.success && healthRes.statuses) {
              setLiveStatuses(healthRes.statuses);
            }
          })
          .catch(() => {});
        getWhatsAppQrStatusAction()
          .then((qrRes) => {
            if (qrRes?.success && qrRes.state) {
              setWaQrState(qrRes.state);
            }
          })
          .catch(() => {});

        const res = await getSocialInboxFastAction();

        if (res.success) {
          const nextMsgs = res.messages || [];
          const inboundCount = nextMsgs.filter((m) => m.direction === 'inbound').length;
          prevInboundMsgCountRef.current = inboundCount;
          if (res.version) storeVersionRef.current = res.version;
          if (nextMsgs.length > 0) {
            let maxIso = nextMsgs[0].createdAt;
            let maxMs = new Date(maxIso || 0).getTime();
            for (const m of nextMsgs) {
              const t = new Date(m.createdAt || 0).getTime();
              if (t > maxMs) {
                maxMs = t;
                maxIso = m.createdAt;
              }
            }
            latestMsgTsRef.current = maxIso;
          }

          setConversations(res.conversations || []);
          setMessages((prev) => {
            if (prev.length === 0) return nextMsgs;
            const byId = new Map<string, SocialMessage>();
            for (const m of prev) byId.set(m.id, m);
            for (const m of nextMsgs) byId.set(m.id, m);
            return Array.from(byId.values()).sort(
              (a, b) =>
                new Date(a.createdAt || 0).getTime() -
                new Date(b.createdAt || 0).getTime()
            );
          });
          if (res.config) setConfig(res.config);
          setLiveConnected(true);
          setLastLiveSyncAt(
            new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })
          );
        } else {
          if (!silent) toast.error(res.error || 'Failed to load social inbox');
        }
      } catch (e: any) {
        if (!silent) toast.error('Error loading inbox: ' + e.message);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedConvId]
  );

  useEffect(() => {
    loadInbox();
  }, []);

  const isSyncingLiveRef = useRef(false);
  const pendingResyncRef = useRef(false);
  const storeVersionRef = useRef<string | undefined>(undefined);
  const latestMsgTsRef = useRef<string | undefined>(undefined);

  const syncLiveInboxNow = useCallback(async (forceFull = false) => {
    if (!forceFull && sendingMsgRef.current) {
      return;
    }
    if (isSyncingLiveRef.current) {
      pendingResyncRef.current = true;
      return;
    }
    isSyncingLiveRef.current = true;
    pendingResyncRef.current = false;
    try {
      const res: any = await pollLiveChannelUpdatesAction({
        clientVersion: forceFull ? undefined : storeVersionRef.current,
        lastMsgTimestamp: forceFull ? undefined : latestMsgTsRef.current,
        forceFull,
      });

      if (res?.success) {
        setLiveConnected(true);
        if (res.version) storeVersionRef.current = res.version;
        setLastLiveSyncAt(
          new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );

        // Ultra-fast no-op when nothing changed (zero React re-render!)
        if (res.unchanged) {
          return;
        }

        const incomingDelta: SocialMessage[] | null = Array.isArray(res.deltaMessages)
          ? res.deltaMessages
          : null;
        const incomingFull: SocialMessage[] | null = Array.isArray(res.messages)
          ? res.messages
          : null;

        let latestInboundConvId: string | null = null;
        if (incomingDelta) {
          // Merge delta messages into existing list without wiping history
          setMessages((prev) => {
            const byId = new Map<string, SocialMessage>();
            for (const m of prev) {
              if (!m.id.startsWith('optimistic_')) byId.set(m.id, m);
            }
            const newlyAddedInbound: SocialMessage[] = [];
            for (const dm of incomingDelta) {
              if (!byId.has(dm.id) && dm.direction === 'inbound') {
                newlyAddedInbound.push(dm);
              }
              byId.set(dm.id, dm);
            }
            if (newlyAddedInbound.length > 0) {
              const latest = newlyAddedInbound[newlyAddedInbound.length - 1];
              latestInboundConvId = latest.conversationId;
              recentlyReadConvIdsRef.current.delete(latest.conversationId);
              playNotificationChime();
              const chLabel =
                SOCIAL_CHANNEL_META[latest.channel]?.shortLabel || latest.channel;
              toast.success(
                `💬 New ${chLabel} message from ${latest.senderName}: "${latest.text.slice(0, 60)}"`
              );
            }
            const merged = Array.from(byId.values()).sort(
              (a, b) =>
                new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
            );
            if (merged.length > 0) {
              let maxIso = merged[merged.length - 1].createdAt;
              let maxMs = new Date(maxIso || 0).getTime();
              for (const m of merged) {
                const t = new Date(m.createdAt || 0).getTime();
                if (t > maxMs) {
                  maxMs = t;
                  maxIso = m.createdAt;
                }
              }
              latestMsgTsRef.current = maxIso;
            }
            const inFlightOptimistic = prev.filter((m) => m.id.startsWith('optimistic_'));
            return inFlightOptimistic.length > 0 ? [...merged, ...inFlightOptimistic] : merged;
          });
        } else if (incomingFull) {
          const newInboundMsgs = incomingFull.filter((m) => m.direction === 'inbound');
          if (
            prevInboundMsgCountRef.current !== null &&
            newInboundMsgs.length > prevInboundMsgCountRef.current
          ) {
            const latestInbound = newInboundMsgs[newInboundMsgs.length - 1];
            playNotificationChime();
            if (latestInbound) {
              latestInboundConvId = latestInbound.conversationId;
              recentlyReadConvIdsRef.current.delete(latestInbound.conversationId);
              const chLabel =
                SOCIAL_CHANNEL_META[latestInbound.channel]?.shortLabel || latestInbound.channel;
              toast.success(
                `💬 New ${chLabel} message from ${latestInbound.senderName}: "${latestInbound.text.slice(
                  0,
                  60
                )}"`
              );
            }
          }
          prevInboundMsgCountRef.current = newInboundMsgs.length;
          if (incomingFull.length > 0) {
            latestMsgTsRef.current = incomingFull[incomingFull.length - 1].createdAt;
          }
          setMessages((prev) => {
            const inFlightOptimistic = prev.filter((m) => m.id.startsWith('optimistic_'));
            if (inFlightOptimistic.length === 0) return incomingFull;
            return [...incomingFull, ...inFlightOptimistic];
          });
        }

        const nowMs = Date.now();
        const protectUnread = (c: SocialConversation): SocialConversation => {
          const readAt = recentlyReadConvIdsRef.current.get(c.id);
          const lastMsgMs = c.lastMessageAt ? new Date(c.lastMessageAt).getTime() : 0;
          const isReadAfterLastMsg = Boolean(
            readAt && lastMsgMs <= readAt + 2000 && nowMs - readAt < 60000
          );
          const isCurrentlyOpen = c.id === selectedConvIdRef.current;
          if (
            c.unreadCount > 0 &&
            (isReadAfterLastMsg || (isCurrentlyOpen && c.id !== latestInboundConvId))
          ) {
            return { ...c, unreadCount: 0 };
          }
          return c;
        };

        if (Array.isArray(res.conversations)) {
          setConversations(res.conversations.map(protectUnread));
        } else if (Array.isArray(res.deltaConversations) && res.deltaConversations.length > 0) {
          const protectedDelta = res.deltaConversations.map(protectUnread);
          setConversations((prev) => {
            const byId = new Map<string, SocialConversation>();
            for (const c of prev) byId.set(c.id, c);
            for (const dc of protectedDelta) byId.set(dc.id, dc);
            return Array.from(byId.values()).sort((a, b) => {
              const aUnread = (a.unreadCount || 0) > 0 ? 1 : 0;
              const bUnread = (b.unreadCount || 0) > 0 ? 1 : 0;
              if (aUnread !== bUnread) return bUnread - aUnread;
              return (
                new Date(b.lastMessageAt || 0).getTime() -
                new Date(a.lastMessageAt || 0).getTime()
              );
            });
          });
        }
      }
    } catch {
      setLiveConnected(false);
    } finally {
      isSyncingLiveRef.current = false;
      if (pendingResyncRef.current) {
        pendingResyncRef.current = false;
        setTimeout(() => {
          syncLiveInboxNow();
        }, 120);
      }
    }
  }, [playNotificationChime]);

  // SUB-50ms INSTANT REAL-TIME SYNC:
  // 1) Direct SSE payload splice (0ms React state update — zero HTTP round-trip!)
  // 2) Tab Focus Sync + 2.5s ultra-lightweight 20-byte versioned fallback poll
  useEffect(() => {
    const handleSseSocialUpdate = (evt: Event) => {
      const detail = (evt as CustomEvent)?.detail;
      const sp = detail?.socialPayload;

      if (sp?.kind === 'message' && (sp.conversation || sp.message)) {
        if (sp?.version) {
          storeVersionRef.current = sp.version;
        }
        setLiveConnected(true);
        setLastLiveSyncAt(
          new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );

        const incomingMsg: SocialMessage | undefined = sp.message;
        const incomingConv: SocialConversation | undefined = sp.conversation;

        if (incomingMsg?.id) {
          if (incomingMsg.createdAt) {
            const curMax = latestMsgTsRef.current ? new Date(latestMsgTsRef.current).getTime() : 0;
            if (new Date(incomingMsg.createdAt).getTime() > curMax) {
              latestMsgTsRef.current = incomingMsg.createdAt;
            }
          }
          setMessages((prev) => {
            const existingIdx = prev.findIndex((m) => m.id === incomingMsg.id);
            if (existingIdx >= 0) {
              // Update status/deliveryMethod/externalError/attachments in place (e.g. sent -> delivered -> read, or background GCS media ready)
              const existing = prev[existingIdx];
              const sameAttachments =
                JSON.stringify(existing.attachments || null) ===
                JSON.stringify(incomingMsg.attachments || null);
              if (
                existing.status === incomingMsg.status &&
                (existing.externalError || '') === (incomingMsg.externalError || '') &&
                existing.text === incomingMsg.text &&
                sameAttachments
              ) {
                return prev;
              }
              const next = [...prev];
              next[existingIdx] = {
                ...existing,
                ...incomingMsg,
                externalError: incomingMsg.externalError ?? undefined,
              };
              return next;
            }
            if (incomingMsg.direction === 'inbound') {
              recentlyReadConvIdsRef.current.delete(incomingMsg.conversationId);
              playNotificationChime();
              const chLabel =
                SOCIAL_CHANNEL_META[incomingMsg.channel]?.shortLabel || incomingMsg.channel;
              toast.success(
                `💬 New ${chLabel} message from ${incomingMsg.senderName}: "${incomingMsg.text.slice(0, 60)}"`
              );
            }
            return [...prev, incomingMsg];
          });

          if (sp.timing && typeof window !== 'undefined') {
            const sseReceivedAtMs = Date.now();
            window.requestAnimationFrame(() => {
              const browserDisplayedAtMs = Date.now();
              const webhookToDbMs = sp.timing.webhookReceivedAtMs
                ? sp.timing.dbSavedAtMs - sp.timing.webhookReceivedAtMs
                : null;
              const dbToBrowserDisplayMs = browserDisplayedAtMs - sp.timing.dbSavedAtMs;
              const totalWebhookToDisplayMs = sp.timing.webhookReceivedAtMs
                ? browserDisplayedAtMs - sp.timing.webhookReceivedAtMs
                : null;
              const metric = {
                msgId: incomingMsg.id,
                channel: incomingMsg.channel,
                direction: incomingMsg.direction,
                webhookToDbMs,
                sseTransitMs: sseReceivedAtMs - sp.timing.dbSavedAtMs,
                dbToBrowserDisplayMs,
                totalWebhookToDisplayMs,
              };
              (window as any).__tlsLastSocialSyncTiming = metric;
              console.info(
                '[SocialInboxTiming]',
                JSON.stringify({ stage: 'browser_displayed', ...metric })
              );
            });
          }
        }

        if (incomingConv?.id) {
          const isOutboundReply = incomingMsg?.direction === 'outbound';
          if (isOutboundReply) {
            recentlyReadConvIdsRef.current.set(incomingConv.id, Date.now());
          }
          setConversations((prev) => {
            const isCurrentlyOpen = incomingConv.id === selectedConvIdRef.current;
            const shouldZeroUnread =
              isOutboundReply || (isCurrentlyOpen && incomingMsg?.direction !== 'inbound');
            const normalizedConv: SocialConversation = shouldZeroUnread
              ? { ...incomingConv, unreadCount: 0 }
              : incomingConv;
            const rest = prev
              .filter((c) => c.id !== normalizedConv.id)
              .map((c) =>
                isOutboundReply &&
                c.channel === normalizedConv.channel &&
                c.externalContactId &&
                c.externalContactId === normalizedConv.externalContactId &&
                c.unreadCount > 0
                  ? { ...c, unreadCount: 0 }
                  : c
              );
            return [normalizedConv, ...rest];
          });
        }
        return;
      }

      if (sp?.kind === 'read' && Array.isArray(sp.readConversationIds) && sp.readConversationIds.length > 0) {
        if (sp?.version) storeVersionRef.current = sp.version;
        const readSet = new Set<string>(sp.readConversationIds);
        const nowMs = Date.now();
        for (const id of readSet) recentlyReadConvIdsRef.current.set(id, nowMs);
        setConversations((prev) =>
          prev.map((c) =>
            readSet.has(c.id)
              ? {
                  ...c,
                  unreadCount: 0,
                  lastReadById: sp.readById ?? c.lastReadById,
                  lastReadByName: sp.readByName ?? c.lastReadByName,
                  lastReadAt: sp.readAt ?? c.lastReadAt,
                }
              : c
          )
        );
        return;
      }

      if (sp?.kind === 'read_all') {
        if (sp?.version) storeVersionRef.current = sp.version;
        const ch = sp.channel || 'all';
        const nowMs = Date.now();
        setConversations((prev) =>
          prev.map((c) => {
            if ((ch === 'all' || c.channel === ch) && c.unreadCount > 0) {
              recentlyReadConvIdsRef.current.set(c.id, nowMs);
              return {
                ...c,
                unreadCount: 0,
                lastReadById: sp.readById ?? c.lastReadById,
                lastReadByName: sp.readByName ?? c.lastReadByName,
                lastReadAt: sp.readAt ?? c.lastReadAt,
              };
            }
            return c;
          })
        );
        return;
      }

      // Fallback for compact/oversized social.updated events (>7.5KB PG NOTIFY) or history_sync events
      if (sp?.kind === 'history_sync' && selectedConvIdRef.current) {
        getConversationMessagesAction(selectedConvIdRef.current)
          .then((res) => {
            if (res.success && Array.isArray(res.messages)) {
              setMessages((prev) => {
                const byId = new Map<string, SocialMessage>();
                for (const m of prev) byId.set(m.id, m);
                for (const m of res.messages) byId.set(m.id, m);
                return Array.from(byId.values()).sort(
                  (a, b) =>
                    new Date(a.createdAt || 0).getTime() -
                    new Date(b.createdAt || 0).getTime()
                );
              });
            }
          })
          .catch(() => {});
      }
      if (sp?.conversationId && sp.conversationId === selectedConvIdRef.current) {
        getConversationMessagesAction(sp.conversationId)
          .then((res) => {
            if (res.success && Array.isArray(res.messages)) {
              setMessages((prev) => {
                const byId = new Map<string, SocialMessage>();
                for (const m of prev) byId.set(m.id, m);
                for (const m of res.messages) byId.set(m.id, m);
                return Array.from(byId.values()).sort(
                  (a, b) =>
                    new Date(a.createdAt || 0).getTime() -
                    new Date(b.createdAt || 0).getTime()
                );
              });
            }
          })
          .catch(() => {});
      }
      syncLiveInboxNow(false);
    };

    const handleVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || !document.hidden) {
        syncLiveInboxNow(false);
      }
    };

    window.addEventListener('tls-social-updated', handleSseSocialUpdate);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    const interval = setInterval(() => {
      // Never fire background Server Action polls while hidden on another tab (CRM / Jobs / POS)
      // because Next.js serializes Server Actions in a single client queue!
      // SSE (tls-social-updated) still pushes live messages in <50ms while hidden.
      if (isHidden || (typeof document !== 'undefined' && document.hidden)) return;
      syncLiveInboxNow(false);
    }, 4000);

    return () => {
      window.removeEventListener('tls-social-updated', handleSseSocialUpdate);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      clearInterval(interval);
    };
  }, [isHidden, syncLiveInboxNow, playNotificationChime]);

  // Active Conversation & Messages
  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === selectedConvId) || null,
    [conversations, selectedConvId]
  );

  const [lineQuotaTickMs, setLineQuotaTickMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (activeConversation?.channel !== 'line' && activeConversation?.channel !== 'whatsapp') return;
    setLineQuotaTickMs(Date.now());
    const t = setInterval(() => setLineQuotaTickMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [activeConversation?.id, activeConversation?.channel, activeConversation?.lastMessageAt]);

  const lineQuotaStatus = useMemo(
    () => getLineReplyQuotaStatus(activeConversation, lineQuotaTickMs),
    [activeConversation, lineQuotaTickMs]
  );

  const activeMessages = useMemo(() => {
    if (!selectedConvId) return [];
    return messages
      .filter((m) => m.conversationId === selectedConvId)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }, [messages, selectedConvId]);

  const wa24hWindowStatus = useMemo(() => {
    if (activeConversation?.channel !== 'whatsapp') return null;
    let latestInboundMs = 0;
    for (let i = activeMessages.length - 1; i >= 0; i--) {
      if (activeMessages[i].direction === 'inbound') {
        latestInboundMs = new Date(activeMessages[i].createdAt).getTime();
        break;
      }
    }
    const CLOUD_WINDOW_MS = 23 * 60 * 60 * 1000;
    if (latestInboundMs > 0 && Number.isFinite(latestInboundMs)) {
      const elapsedMs = lineQuotaTickMs - latestInboundMs;
      if (elapsedMs < CLOUD_WINDOW_MS) {
        const remainingHours = Math.max(
          1,
          Math.ceil((CLOUD_WINDOW_MS - elapsedMs) / (60 * 60 * 1000))
        );
        return { mode: 'cloud_24h' as const, remainingHours };
      }
      return { mode: 'wa_qr_outside_24h' as const, neverInbound: false };
    }
    return { mode: 'wa_qr_outside_24h' as const, neverInbound: true };
  }, [activeConversation?.channel, activeMessages, lineQuotaTickMs]);

  const activeWaRetryWarnMessages = useMemo(() => {
    if (activeConversation?.channel !== 'whatsapp') return [];
    const cutoffMs = lineQuotaTickMs - 2 * 60 * 60 * 1000;
    const warned: typeof activeMessages = [];
    let latestWarnMs = 0;
    for (const m of activeMessages) {
      const ts = new Date(m.createdAt).getTime();
      if (
        m.direction === 'outbound' &&
        m.status !== 'failed' &&
        m.externalError?.startsWith('[WA_RETRY_WARN]') &&
        ts >= cutoffMs
      ) {
        warned.push(m);
        if (ts > latestWarnMs) latestWarnMs = ts;
      }
    }
    if (warned.length === 0) return [];
    const hasNewerAck = activeMessages.some((m) => {
      const ts = new Date(m.createdAt).getTime();
      if (ts <= latestWarnMs) return false;
      return (
        m.direction === 'inbound' ||
        (m.direction === 'outbound' &&
          (m.deliveryMethod === 'social_api' || m.senderName === 'Admin (WhatsApp App)'))
      );
    });
    return hasNewerAck ? [] : warned;
  }, [activeConversation?.channel, activeMessages, lineQuotaTickMs]);

  const prevScrolledConvIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedConvId) return;
    const isThreadSwitch = prevScrolledConvIdRef.current !== selectedConvId;
    prevScrolledConvIdRef.current = selectedConvId;
    // Instant jump when switching threads (0ms like WhatsApp Desktop), smooth only for live new messages
    messagesEndRef.current?.scrollIntoView({
      behavior: isThreadSwitch ? 'instant' : 'smooth',
    });
  }, [activeMessages.length, selectedConvId]);

  // Mark conversation as read helper (optimistic 0ms UI update + server persistence)
  const markConversationAsRead = useCallback((convId: string) => {
    if (!convId) return;
    recentlyReadConvIdsRef.current.set(convId, Date.now());
    setConversations((prev) =>
      prev.map((c) => (c.id === convId && c.unreadCount > 0 ? { ...c, unreadCount: 0 } : c))
    );
    updateSocialConversationAction({
      conversationId: convId,
      markAsRead: true,
    })
      .then((res: any) => {
        if (res?.version) storeVersionRef.current = res.version;
        if (res?.success && res?.conversation) {
          const updatedConv: SocialConversation = res.conversation;
          setConversations((prev) =>
            prev.map((c) =>
              c.id === updatedConv.id
                ? {
                    ...c,
                    unreadCount: 0,
                    lastReadAt: updatedConv.lastReadAt ?? c.lastReadAt,
                    lastReadById: updatedConv.lastReadById ?? c.lastReadById,
                    lastReadByName: updatedConv.lastReadByName ?? c.lastReadByName,
                  }
                : c
            )
          );
        }
        if (res.success && res.conversations) {
          const nowMs = Date.now();
          setConversations(
            res.conversations.map((c: SocialConversation) => {
              const readAt = recentlyReadConvIdsRef.current.get(c.id);
              if (c.unreadCount > 0 && (c.id === convId || (readAt && nowMs - readAt < 60000))) {
                return { ...c, unreadCount: 0 };
              }
              return c;
            })
          );
        }
      })
      .catch(() => {});
  }, []);

  // Silent hover prefetch: preloads full thread history ~150ms BEFORE user clicks for 0ms open!
  const prefetchConversationMessages = useCallback((convId: string) => {
    if (
      !convId ||
      loadedFullThreadsRef.current.has(convId) ||
      prefetchingThreadsRef.current.has(convId)
    ) {
      return;
    }
    prefetchingThreadsRef.current.add(convId);
    getConversationMessagesAction(convId)
      .then((res) => {
        loadedFullThreadsRef.current.add(convId);
        if (res?.success && Array.isArray(res.messages) && res.messages.length > 0) {
          setMessages((prev) => {
            const byId = new Map<string, SocialMessage>();
            for (const m of prev) byId.set(m.id, m);
            let added = false;
            for (const m of res.messages!) {
              if (!byId.has(m.id)) added = true;
              byId.set(m.id, m);
            }
            if (!added) return prev;
            return Array.from(byId.values()).sort(
              (a, b) =>
                new Date(a.createdAt || 0).getTime() -
                new Date(b.createdAt || 0).getTime()
            );
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        prefetchingThreadsRef.current.delete(convId);
        setLoadingThreadId((curr) => (curr === convId ? null : curr));
      });
  }, []);

  const handleSelectConversation = useCallback(
    (conv: SocialConversation) => {
      selectedConvIdRef.current = conv.id;
      setSelectedConvId(conv.id);
      if (conv.unreadCount > 0) {
        markConversationAsRead(conv.id);
      }
      // Always fetch fresh thread messages on click (only show loading spinner on first load of this thread)
      // so any external replies or backfilled messages are guaranteed 100% up-to-date!
      // Skip if an identical hover-prefetch request for this conversation is already in flight.
      const isFirstLoad = !loadedFullThreadsRef.current.has(conv.id);
      if (isFirstLoad) {
        setLoadingThreadId(conv.id);
      }
      if (prefetchingThreadsRef.current.has(conv.id)) {
        return;
      }
      prefetchingThreadsRef.current.add(conv.id);
      getConversationMessagesAction(conv.id)
        .then((res) => {
          loadedFullThreadsRef.current.add(conv.id);
          if (res?.success && Array.isArray(res.messages) && res.messages.length > 0) {
            setMessages((prev) => {
              const byId = new Map<string, SocialMessage>();
              for (const m of prev) byId.set(m.id, m);
              let changed = false;
              for (const m of res.messages!) {
                const ex = byId.get(m.id);
                if (
                  !ex ||
                  ex.status !== m.status ||
                  ex.text !== m.text ||
                  JSON.stringify(ex.attachments || null) !== JSON.stringify(m.attachments || null)
                ) {
                  changed = true;
                }
                byId.set(m.id, m);
              }
              if (!changed) return prev;
              return Array.from(byId.values()).sort(
                (a, b) =>
                  new Date(a.createdAt || 0).getTime() -
                  new Date(b.createdAt || 0).getTime()
              );
            });
          }
        })
        .catch(() => {})
        .finally(() => {
          prefetchingThreadsRef.current.delete(conv.id);
          setLoadingThreadId((curr) => (curr === conv.id ? null : curr));
        });
    },
    [markConversationAsRead]
  );

  const handleMarkAllRead = useCallback(async () => {
    const targetChannel = channelFilter;
    const nowMs = Date.now();
    const targetUnreadIds = conversations
      .filter((c) => (targetChannel === 'all' || c.channel === targetChannel) && (c.unreadCount || 0) > 0)
      .map((c) => c.id);
    if (targetUnreadIds.length === 0) return;

    setMarkingAllRead(true);
    targetUnreadIds.forEach((id) => recentlyReadConvIdsRef.current.set(id, nowMs));
    setConversations((prev) =>
      prev.map((c) =>
        (targetChannel === 'all' || c.channel === targetChannel) && (c.unreadCount || 0) > 0
          ? { ...c, unreadCount: 0 }
          : c
      )
    );

    try {
      const res = await markAllSocialConversationsAsReadAction(targetChannel);
      if (res.success && res.conversations) {
        setConversations(res.conversations);
        const label =
          targetChannel === 'all'
            ? 'all channels'
            : SOCIAL_CHANNEL_META[targetChannel]?.shortLabel || targetChannel;
        toast.success(`Marked ${res.clearedCount || targetUnreadIds.length} chat(s) as read in ${label}`);
      } else {
        toast.error(res.error || 'Failed to mark all as read');
      }
    } catch {
      toast.error('Failed to mark all as read');
    } finally {
      setMarkingAllRead(false);
    }
  }, [channelFilter, conversations]);

  // Mark conversation as read when selected or when new unread arrives on the open conversation
  useEffect(() => {
    if (activeConversation && activeConversation.unreadCount > 0) {
      markConversationAsRead(activeConversation.id);
    }
  }, [selectedConvId, activeConversation?.id, activeConversation?.unreadCount, markConversationAsRead]);

  // Upload File / Image from Device or Clipboard (`Ctrl+V`) — Uploads directly to Google Cloud Storage first
  const uploadFileToChat = async (file: File) => {
    try {
      const isVid =
        file.type.startsWith('video/') ||
        /\.(mp4|mov|webm)$/i.test(file.name || '');
      if (isVid && file.size > 16 * 1024 * 1024) {
        toast.error('ไฟล์วิดีโอใหญ่เกิน 16 MB (ขีดจำกัดของ WhatsApp) กรุณาย่อขนาดก่อนส่ง');
        return;
      }

      setUploadingFile(true);
      const entityId = activeConversation?.id
        ? activeConversation.id.replace(/[^a-zA-Z0-9_-]/g, '')
        : 'social';

      const uploadSingleToCloud = async (blob: File | Blob, fname: string, ctype: string): Promise<string> => {
        try {
          const signRes = await fetch('/api/upload-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              entityType: 'system',
              entityId,
              subType: 'chat',
              contentType: ctype,
              filename: fname,
            }),
          });
          if (signRes.ok) {
            const signData = await signRes.json();
            if (signData.uploadUrl && signData.publicUrl) {
              const putRes = await fetch(signData.uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Type': ctype },
                body: blob,
              });
              if (putRes.ok) return signData.publicUrl;
            }
          }
        } catch {}

        const fd = new FormData();
        fd.append('file', blob, fname);
        fd.append('entityType', 'system');
        fd.append('subType', 'chat');
        fd.append('entityId', entityId);
        const res = await fetch('/api/upload-local', { method: 'POST', body: fd });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.publicUrl) return data.publicUrl;
        return '';
      };

      const publicUrl = await uploadSingleToCloud(
        file,
        file.name || (isVid ? `chat-${Date.now()}.mp4` : `chat-${Date.now()}.jpg`),
        file.type || (isVid ? 'video/mp4' : 'image/jpeg')
      );
      if (!publicUrl) {
        toast.error('Failed to upload file');
        return;
      }

      // For videos, capture a lightweight JPEG poster frame so LINE renders a native playable video bubble
      let previewUrl: string | undefined;
      if (isVid && typeof document !== 'undefined') {
        try {
          const objUrl = URL.createObjectURL(file);
          const posterBlob = await new Promise<Blob | null>((resolve) => {
            const v = document.createElement('video');
            v.preload = 'metadata';
            v.muted = true;
            v.playsInline = true;
            v.src = objUrl;
            const cleanup = (b: Blob | null) => {
              URL.revokeObjectURL(objUrl);
              resolve(b);
            };
            const timer = setTimeout(() => cleanup(null), 4000);
            v.onloadeddata = () => {
              try {
                v.currentTime = Math.min(0.2, v.duration || 0);
              } catch {
                clearTimeout(timer);
                cleanup(null);
              }
            };
            v.onseeked = () => {
              clearTimeout(timer);
              try {
                const canvas = document.createElement('canvas');
                const scale = Math.min(1, 480 / Math.max(v.videoWidth || 480, 1));
                canvas.width = Math.max(160, Math.round((v.videoWidth || 320) * scale));
                canvas.height = Math.max(90, Math.round((v.videoHeight || 240) * scale));
                const ctx = canvas.getContext('2d');
                if (ctx) {
                  ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
                  canvas.toBlob((blob) => cleanup(blob), 'image/jpeg', 0.78);
                } else {
                  cleanup(null);
                }
              } catch {
                cleanup(null);
              }
            };
            v.onerror = () => {
              clearTimeout(timer);
              cleanup(null);
            };
          });
          if (posterBlob) {
            const uploadedThumb = await uploadSingleToCloud(
              posterBlob,
              `video-thumb-${Date.now()}.jpg`,
              'image/jpeg'
            );
            if (uploadedThumb) previewUrl = uploadedThumb;
          }
        } catch {}
      }

      const isImg =
        !isVid &&
        (file.type.startsWith('image/') ||
          /\.(jpg|jpeg|png|webp|gif|heic)$/i.test(file.name || ''));
      setStagedAttachments((prev) => [
        ...prev,
        {
          type: isVid ? 'video' : isImg ? 'image' : 'file',
          url: publicUrl,
          ...(previewUrl ? { previewUrl } : {}),
          name: file.name || (isVid ? 'Chat Video.mp4' : 'Chat Photo'),
        },
      ]);
      toast.success(`Attached ${file.name || (isVid ? 'video' : 'photo')} ready to send!`);
    } catch (e: any) {
      toast.error('Upload error: ' + e.message);
    } finally {
      setUploadingFile(false);
    }
  };

  // Handle Clipboard Paste (`Ctrl+V`) directly inside message composer
  const handleComposerPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.indexOf('image') !== -1) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) {
          await uploadFileToChat(file);
        }
        return;
      }
    }
  };

  // Channel Counts & Stats (keep `All` focused on live chats; `Mail (Gmail)` has its own dedicated inbox tab)
  const stats = useMemo(() => {
    const liveChatConvs = conversations.filter((c) => c.channel !== 'email');
    const unreadTotal = liveChatConvs.filter((c) => (c.unreadCount || 0) > 0).length;
    const byChannel: Record<string, number> = {
      all: liveChatConvs.length,
      whatsapp: 0,
      line: 0,
      email: 0,
      facebook: 0,
      instagram: 0,
      telegram: 0,
      wechat: 0,
    };
    const unreadByChannel: Record<string, number> = {
      all: unreadTotal,
      whatsapp: 0,
      line: 0,
      email: 0,
      facebook: 0,
      instagram: 0,
      telegram: 0,
      wechat: 0,
    };
    for (const c of conversations) {
      byChannel[c.channel] = (byChannel[c.channel] || 0) + 1;
      if ((c.unreadCount || 0) > 0) {
        unreadByChannel[c.channel] = (unreadByChannel[c.channel] || 0) + 1;
      }
    }
    return { unreadTotal, byChannel, unreadByChannel };
  }, [conversations]);

  // Filtered Conversations List — always sort unread new messages to the top first, then newest lastMessageAt first
  const filteredConversations = useMemo(() => {
    const list = conversations.filter((c) => {
      if (channelFilter === 'all' && c.channel === 'email') return false;
      if (channelFilter !== 'all' && c.channel !== channelFilter) return false;
      if (statusFilter === 'unread' && (!c.unreadCount || c.unreadCount === 0)) return false;
      if (statusFilter === 'open' && c.status !== 'open') return false;
      if (statusFilter === 'resolved' && c.status !== 'resolved') return false;

      if (deferredSearchQuery.trim()) {
        const q = deferredSearchQuery.toLowerCase().trim();
        const matchName = c.contactName?.toLowerCase().includes(q);
        const matchCust = c.customerName?.toLowerCase().includes(q);
        const matchPhone = c.contactPhone?.toLowerCase().includes(q);
        const matchExt = c.externalContactId?.toLowerCase().includes(q);
        const matchMsg = c.lastMessageText?.toLowerCase().includes(q);
        const matchMember = c.customerMemberId?.toLowerCase().includes(q);
        const matchNotes = c.notes?.toLowerCase().includes(q);
        const matchHistory = messageSearchHits.has(c.id);
        if (
          !matchName &&
          !matchCust &&
          !matchPhone &&
          !matchExt &&
          !matchMsg &&
          !matchMember &&
          !matchNotes &&
          !matchHistory
        ) {
          return false;
        }
      }
      return true;
    });

    return list.sort((a, b) => {
      const aUnread = (a.unreadCount || 0) > 0 ? 1 : 0;
      const bUnread = (b.unreadCount || 0) > 0 ? 1 : 0;
      if (aUnread !== bUnread) return bUnread - aUnread;
      return new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime();
    });
  }, [conversations, channelFilter, statusFilter, deferredSearchQuery, messageSearchHits]);

  // Open Official LINE OA Manager (chat.line.biz) in a Docked Companion Window & copy customer name for instant lookup
  const openLineOfficialChatCompanion = (contactName?: string) => {
    if (contactName && contactName !== 'LINE User') {
      try {
        navigator.clipboard.writeText(contactName);
        toast.success(`Copied "${contactName}" — paste in LINE OA Chat search to view pre-webhook history`);
      } catch {}
    }
    const width = 540;
    const height = Math.min(900, window.screen.availHeight - 40);
    const left = Math.max(0, window.screen.availWidth - width - 16);
    const top = 20;
    window.open(
      'https://chat.line.biz/',
      'tls_line_oa_companion',
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
    );
  };

  // Helper to return a phone string only if it contains real digits (hides '-' or '--' placeholders)
  const getDisplayPhone = useCallback((raw?: string | null): string => {
    if (!raw) return '';
    const cleaned = String(raw).trim();
    return /\d{6,}/.test(cleaned) ? cleaned : '';
  }, []);

  // Windowed visible conversations (cuts DOM nodes ~20x from 1,000 cards to 50 initial cards)
  const visibleConversations = useMemo(
    () => filteredConversations.slice(0, visibleConvCount),
    [filteredConversations, visibleConvCount]
  );

  const handleSidebarScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (visibleConvCount >= filteredConversations.length) return;
      const el = e.currentTarget;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 220) {
        setVisibleConvCount((prev) => Math.min(prev + 50, filteredConversations.length));
      }
    },
    [visibleConvCount, filteredConversations.length]
  );

  // Pre-indexed O(1) CRM Customer lookup maps (eliminates 4x O(N) scans on every thread switch!)
  const customerIndex = useMemo(() => {
    const byId = new Map<string, any>();
    const byLineId = new Map<string, any>();
    const byPhone = new Map<string, any>();
    const byName = new Map<string, any>();
    for (const c of allCustomers) {
      if (c.id) byId.set(c.id, c);
      const lid = (c.lineId || '').trim();
      if (lid && !byLineId.has(lid)) byLineId.set(lid, c);
      const pk = normalizePhoneKey(c.phone);
      if (pk.length >= 8 && !byPhone.has(pk)) byPhone.set(pk, c);
      const nm = c.name?.trim().toLowerCase();
      if (nm && nm.length >= 2 && !byName.has(nm)) byName.set(nm, c);
      const nick = c.nickName?.trim().toLowerCase();
      if (nick && nick.length >= 2 && !byName.has(nick)) byName.set(nick, c);
    }
    return { byId, byLineId, byPhone, byName };
  }, [allCustomers]);

  // Memoized sidebar rows — completely isolated from composerText keystrokes for 0ms typing lag!
  const memoizedConversationRows = useMemo(() => {
    const now = new Date();
    const nowY = now.getFullYear();
    const nowM = now.getMonth();
    const nowD = now.getDate();

    const activeSearchQ = deferredSearchQuery.trim();

    return visibleConversations.map((conv) => {
      const isSelected = conv.id === selectedConvId;
      const chColors = getChannelColorClasses(conv.channel);
      const validPhone = getDisplayPhone(conv.contactPhone);
      const searchHit = activeSearchQ.length >= 2 ? messageSearchHits.get(conv.id) : undefined;

      // Resolve linked CRM customer name when conversation title is just a raw phone number
      const matchedCrm =
        (conv.customerId ? customerIndex.byId.get(conv.customerId) : null) ||
        (conv.channel === 'line' && conv.externalContactId
          ? customerIndex.byLineId.get(conv.externalContactId.trim())
          : null) ||
        (() => {
          const phoneSource =
            conv.channel === 'whatsapp' && isWhatsAppNonPhoneId(conv.externalContactId)
              ? conv.contactPhone
              : conv.contactPhone || conv.externalContactId;
          const pk = normalizePhoneKey(phoneSource);
          return pk.length >= 8 ? customerIndex.byPhone.get(pk) : null;
        })();
      const isRawPhoneName = /^[+\d][\d\s-]{5,}$/.test((conv.contactName || '').trim());
      const resolvedDisplayName =
        isRawPhoneName && matchedCrm?.name
          ? matchedCrm.name
          : conv.customerName && isRawPhoneName
          ? conv.customerName
          : conv.contactName;

      let timeLabel = '';
      if (
        conv.lastMessageText === 'Connected via LINE Official Account (@thatlaundryshop)' ||
        conv.lastMessageAt === '2026-01-01T00:00:00.000Z'
      ) {
        timeLabel = 'Follower';
      } else {
        const d = new Date(conv.lastMessageAt);
        if (!isNaN(d.getTime())) {
          const isToday =
            d.getFullYear() === nowY && d.getMonth() === nowM && d.getDate() === nowD;
          timeLabel = isToday
            ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
        }
      }

      return (
        <div
          key={conv.id}
          onClick={() => handleSelectConversation(conv)}
          onMouseEnter={() => prefetchConversationMessages(conv.id)}
          className={`px-3 py-2.5 cursor-pointer transition-all relative ${
            isSelected
              ? 'bg-emerald-50/85 border-l-[3px] border-l-emerald-600'
              : conv.unreadCount > 0
              ? 'bg-sky-50/45 hover:bg-sky-50/75'
              : 'hover:bg-slate-50/90'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {/* Avatar + Channel Micro-Badge */}
            <div className="relative shrink-0 mt-0.5">
              {conv.contactAvatar ? (
                <img
                  src={conv.contactAvatar}
                  alt={resolvedDisplayName}
                  loading="lazy"
                  decoding="async"
                  className="w-10 h-10 rounded-full object-cover border border-slate-200 shadow-2xs"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-slate-700 to-slate-900 text-white font-black text-xs flex items-center justify-center shadow-2xs">
                  {(resolvedDisplayName || 'C').replace(/^[+\s]+/, '').slice(0, 2).toUpperCase()}
                </div>
              )}
              <span
                className={`absolute -bottom-0.5 -right-0.5 px-1.5 py-0.2 rounded-full text-[8px] font-black uppercase shadow-xs ring-1 ring-white ${chColors.badge}`}
              >
                {conv.channel === 'whatsapp'
                  ? 'WA'
                  : conv.channel === 'line'
                  ? 'LINE'
                  : conv.channel === 'email'
                  ? 'MAIL'
                  : conv.channel === 'facebook'
                  ? 'FB'
                  : conv.channel === 'instagram'
                  ? 'IG'
                  : 'TG'}
              </span>
            </div>

            {/* Name, Preview & Compact Metadata */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <p
                    className={`${fontScale.convName} truncate ${
                      conv.unreadCount > 0
                        ? 'font-black text-slate-950'
                        : 'font-bold text-slate-800'
                    }`}
                  >
                    {resolvedDisplayName}
                  </p>
                  {conv.channel === 'line' && /^[CR][0-9a-f]{32}$/i.test(conv.externalContactId || '') && (
                    <span className="shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                      👥 Group
                    </span>
                  )}
                </div>
                <span className={`${fontScale.convMeta} font-medium text-slate-400 shrink-0`}>
                  {timeLabel}
                </span>
              </div>

              {/* Message Preview Line (or matched chat-history snippet when searching) */}
              {searchHit ? (
                <div className="flex items-center gap-1 mt-0.5 min-w-0">
                  <p
                    className={`${fontScale.convPreview} truncate text-slate-700 flex-1 min-w-0`}
                    title={searchHit.snippet}
                  >
                    <span className="mr-1">💬</span>
                    {renderHighlightedSnippet(searchHit.snippet, activeSearchQ)}
                  </p>
                  {searchHit.matchCount > 1 && (
                    <span className="shrink-0 text-[9px] font-bold px-1 py-0 rounded bg-amber-100 text-amber-800 border border-amber-200">
                      {searchHit.matchCount} matches
                    </span>
                  )}
                </div>
              ) : (
                <p
                  className={`${fontScale.convPreview} truncate mt-0.5 ${
                    conv.unreadCount > 0 ? 'font-bold text-slate-900' : 'text-slate-500'
                  }`}
                >
                  {conv.lastMessageDirection === 'outbound' && (
                    <span className="text-emerald-600 font-bold mr-1">✓✓ You:</span>
                  )}
                  {conv.lastMessageText}
                </p>
              )}

              {/* Compact Bottom Row: Valid Phone + CRM Badge + Unread Count */}
              <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                {validPhone && (
                  <span className="text-[10px] text-emerald-700 font-mono font-bold truncate max-w-[130px]">
                    {validPhone}
                  </span>
                )}
                {(conv.customerId || matchedCrm) && (
                  <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-100">
                    {conv.customerMemberId || matchedCrm?.memberId
                      ? `#${conv.customerMemberId || matchedCrm?.memberId}`
                      : 'CRM'}
                  </span>
                )}
                {conv.status === 'resolved' && (
                  <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-slate-100 text-slate-500">
                    Resolved
                  </span>
                )}
                {conv.unreadCount === 0 && conv.lastReadByName && (
                  <span
                    className="text-[9px] font-medium px-1.5 py-0.2 rounded bg-slate-100/80 text-slate-500 truncate max-w-[115px]"
                    title={`Opened/read by ${conv.lastReadByName}${
                      conv.lastReadAt ? ` at ${new Date(conv.lastReadAt).toLocaleString()}` : ''
                    }`}
                  >
                    👁️ {conv.lastReadByName.replace(/\s*\(WhatsApp.*\)$/i, '')}
                  </span>
                )}
                {(Boolean(aiOverrides[conv.id]?.handoffReason) ||
                  conv.tags?.includes('ai_handoff')) && (
                  <span
                    className="text-[9px] font-black px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 border border-amber-300/80 shrink-0"
                    title={aiOverrides[conv.id]?.handoffReason || 'AI Smart Handoff — needs staff attention'}
                  >
                    ⚠️ Handoff
                  </span>
                )}
                {aiOverrides[conv.id]?.mode === 'on' && !aiOverrides[conv.id]?.handoffReason && (
                  <span
                    className="text-[9px] font-black px-1.5 py-0.2 rounded bg-violet-100 text-violet-700 border border-violet-200 shrink-0"
                    title="AI Auto-Reply forced ON for this chat"
                  >
                    ✨ AI
                  </span>
                )}
                {conv.unreadCount > 0 && (
                  <span className="ml-auto px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-black shadow-2xs">
                    {conv.unreadCount}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    });
  }, [visibleConversations, selectedConvId, fontScale, getDisplayPhone, handleSelectConversation, prefetchConversationMessages, messageSearchHits, deferredSearchQuery, customerIndex, aiOverrides]);

  // Linked CRM Customer & Jobs for the Right Panel — O(1) instant lookup
  const linkedCustomer = useMemo(() => {
    if (!activeConversation) return null;
    if (activeConversation.customerId) {
      const found = customerIndex.byId.get(activeConversation.customerId);
      if (found) return found;
    }
    if (!activeConversation.customerId && activeConversation.tags?.includes('crm_unlinked')) {
      return null;
    }
    if (activeConversation.channel === 'line' && activeConversation.externalContactId) {
      const byLineId = customerIndex.byLineId.get(activeConversation.externalContactId.trim());
      if (byLineId) return byLineId;
    }
    const activePhoneSource =
      activeConversation.channel === 'whatsapp' &&
      isWhatsAppNonPhoneId(activeConversation.externalContactId)
        ? activeConversation.contactPhone
        : activeConversation.contactPhone || activeConversation.externalContactId;
    const pk = normalizePhoneKey(activePhoneSource);
    if (pk.length >= 8) {
      const byPhone = customerIndex.byPhone.get(pk);
      if (byPhone) return byPhone;
    }
    if (activeConversation.channel !== 'whatsapp' && activeConversation.contactName) {
      const normName = activeConversation.contactName.trim().toLowerCase();
      if (normName.length >= 2 && normName !== 'line user') {
        const byName = customerIndex.byName.get(normName);
        if (byName) {
          const custPk = normalizePhoneKey(byName.phone);
          const hasPhoneConflict = pk.length >= 8 && custPk.length >= 8 && custPk !== pk;
          if (!hasPhoneConflict) return byName;
        }
      }
    }
    return null;
  }, [activeConversation, customerIndex]);

  // Sync VIP tier & saved customer address into Mini Distance Cal when switching chat/customer
  useEffect(() => {
    setMiniIsVip(Boolean(linkedCustomer?.isVIP));
    if (
      linkedCustomer?.defaultAddress &&
      linkedCustomer.defaultAddress !== '--' &&
      linkedCustomer.defaultAddress !== '-' &&
      linkedCustomer?.defaultCoords?.lat &&
      linkedCustomer?.defaultCoords?.lng
    ) {
      const cleanName = String(linkedCustomer.defaultAddress).replace(/^⭐\s*/, '').trim();
      const locObj = {
        name: cleanName,
        address: cleanName,
        coords: {
          lat: Number(linkedCustomer.defaultCoords.lat),
          lng: Number(linkedCustomer.defaultCoords.lng),
        },
      };
      setMiniPickupQuery(cleanName);
      setMiniPickupLoc(locObj);
      if (!miniSeparateDelivery) {
        setMiniDeliveryQuery(cleanName);
        setMiniDeliveryLoc(locObj);
      }
      if (miniAutoShop && availableShops.length > 0) {
        const closestId = getClosestShopId(locObj.coords, availableShops);
        if (closestId) setMiniShopId(closestId);
      }
    }
  }, [linkedCustomer?.id]);

  // Calculate driving distance whenever activeMiniShop, miniPickupLoc, or miniDeliveryLoc changes
  useEffect(() => {
    let cancelled = false;
    async function computeMiniDistances() {
      if (!activeMiniShop?.coords) return;
      const targetDelivLoc = miniSeparateDelivery ? miniDeliveryLoc : miniPickupLoc;
      if (!miniPickupLoc && !targetDelivLoc) {
        setMiniPickupDist(0);
        setMiniDeliveryDist(0);
        return;
      }

      setMiniCalculatingRoute(true);
      try {
        if (miniPickupLoc) {
          const directP = getDirectDistance(activeMiniShop.coords, miniPickupLoc.coords);
          setMiniPickupDist(directP);
          const routeP = await getRoute(activeMiniShop.coords, miniPickupLoc.coords);
          if (!cancelled && routeP?.distanceKm) {
            setMiniPickupDist(routeP.distanceKm);
          }
        } else {
          setMiniPickupDist(0);
        }

        if (targetDelivLoc) {
          if (!miniSeparateDelivery && miniPickupLoc) {
            // Same location as pickup — reuse route result
            const routeP = await getRoute(activeMiniShop.coords, miniPickupLoc.coords);
            if (!cancelled && routeP?.distanceKm) {
              setMiniDeliveryDist(routeP.distanceKm);
            } else if (!cancelled) {
              setMiniDeliveryDist(getDirectDistance(activeMiniShop.coords, miniPickupLoc.coords));
            }
          } else {
            const directD = getDirectDistance(activeMiniShop.coords, targetDelivLoc.coords);
            setMiniDeliveryDist(directD);
            const routeD = await getRoute(activeMiniShop.coords, targetDelivLoc.coords);
            if (!cancelled && routeD?.distanceKm) {
              setMiniDeliveryDist(routeD.distanceKm);
            }
          }
        } else {
          setMiniDeliveryDist(0);
        }
      } finally {
        if (!cancelled) setMiniCalculatingRoute(false);
      }
    }
    computeMiniDistances();
    return () => {
      cancelled = true;
    };
  }, [activeMiniShop, miniPickupLoc, miniDeliveryLoc, miniSeparateDelivery]);

  const handleSelectMiniPickup = async (loc: {
    name: string;
    address?: string;
    lat: number;
    lng: number;
    placeId?: string;
  }) => {
    const cleanName = loc.name.replace(/^⭐\s*/, '');
    setMiniPickupQuery(cleanName);
    const coords = { lat: loc.lat, lng: loc.lng };
    const nextLoc = {
      name: cleanName,
      address: loc.address || cleanName,
      coords,
      placeId: loc.placeId,
    };
    setMiniPickupLoc(nextLoc);
    if (!miniSeparateDelivery) {
      setMiniDeliveryQuery(cleanName);
      setMiniDeliveryLoc(nextLoc);
    }
    if (miniAutoShop && availableShops.length > 0) {
      const immediateClosest = getClosestShopId(coords, availableShops);
      if (immediateClosest) setMiniShopId(immediateClosest);
      try {
        const routeClosest = await getClosestShopByRoute(
          coords,
          availableShops,
          loc.address || cleanName
        );
        if (routeClosest) setMiniShopId(routeClosest);
      } catch {}
    }
  };

  const handleSelectMiniDelivery = (loc: {
    name: string;
    address?: string;
    lat: number;
    lng: number;
    placeId?: string;
  }) => {
    const cleanName = loc.name.replace(/^⭐\s*/, '');
    setMiniDeliveryQuery(cleanName);
    setMiniDeliveryLoc({
      name: cleanName,
      address: loc.address || cleanName,
      coords: { lat: loc.lat, lng: loc.lng },
      placeId: loc.placeId,
    });
  };

  const miniFeeSummary = useMemo(() => {
    const roundHalfUp = (val: number) => Math.ceil(val * 2) / 2;
    const isPickup = miniTripMode === 'both' || miniTripMode === 'pickup';
    const isDelivery = miniTripMode === 'both' || miniTripMode === 'delivery';
    const effDeliveryDist = miniSeparateDelivery ? miniDeliveryDist : miniPickupDist;

    const billablePickupKm = isPickup && miniPickupDist > 0 ? roundHalfUp(miniPickupDist * 2) : 0;
    const billableDeliveryKm =
      isDelivery && effDeliveryDist > 0 ? roundHalfUp(effDeliveryDist) : 0;
    const totalBillableKm = billablePickupKm + billableDeliveryKm;

    const hasAnyDist = (isPickup && miniPickupDist > 0) || (isDelivery && effDeliveryDist > 0);
    const standardRaw = totalBillableKm * 10;
    const vipRaw = totalBillableKm * 4;
    const standardFee = hasAnyDist ? Math.max(30, standardRaw) : 0;
    const vipFee = hasAnyDist ? Math.max(30, vipRaw) : 0;
    const activeFee = miniIsVip ? vipFee : standardFee;

    return {
      isPickup,
      isDelivery,
      effDeliveryDist,
      billablePickupKm,
      billableDeliveryKm,
      totalBillableKm,
      standardFee,
      vipFee,
      activeFee,
      hasAnyDist,
    };
  }, [miniTripMode, miniPickupDist, miniDeliveryDist, miniSeparateDelivery, miniIsVip]);

  const handleInsertMiniQuote = () => {
    const effDelivLoc = miniSeparateDelivery ? miniDeliveryLoc : miniPickupLoc;
    if (!miniPickupLoc && !effDelivLoc) {
      toast.error('Please select a pickup or delivery location first');
      return;
    }
    const lines = [
      `🧺 Delivery Fee Quote — ${activeMiniShop?.name || 'That Laundry Shop'}`,
      miniPickupLoc && miniFeeSummary.isPickup
        ? `📍 Pickup: ${miniPickupLoc.name} (${miniFeeSummary.billablePickupKm.toFixed(1)} km billable)`
        : null,
      effDelivLoc && miniFeeSummary.isDelivery
        ? `🚚 Delivery: ${effDelivLoc.name} (${miniFeeSummary.billableDeliveryKm.toFixed(1)} km billable)`
        : null,
      `📏 Total Billable Distance: ${miniFeeSummary.totalBillableKm.toFixed(1)} km`,
      `💳 Rate Tier: ${miniIsVip ? 'VIP (฿4/km)' : 'Standard (฿10/km, Min ฿30)'}`,
      `💰 Total Delivery Fee: ฿${miniFeeSummary.activeFee.toLocaleString()}`,
    ].filter(Boolean);
    const quoteText = lines.join('\n');
    setComposerText((prev) => (prev.trim() ? `${prev.trim()}\n\n${quoteText}` : quoteText));
    toast.success('Inserted delivery fee quote into chat composer!');
  };

  // Unified 1-click handler: creates a new Laundry Job pre-populated with BOTH customer/chat info AND Quick Distance Cal route & fee
  const handleCreateJobWithCustomerAndRoute = () => {
    const effDeliv = miniSeparateDelivery ? miniDeliveryLoc : miniPickupLoc;
    const resolvedPhone =
      getDisplayPhone(linkedCustomer?.phone) ||
      getDisplayPhone(activeConversation?.contactPhone) ||
      (activeConversation?.channel === 'whatsapp' &&
      !isWhatsAppNonPhoneId(activeConversation.externalContactId)
        ? getDisplayPhone(`+${activeConversation.externalContactId}`)
        : '');
    const contactChannel: 'line' | 'whatsapp' | null =
      activeConversation?.channel === 'line'
        ? 'line'
        : activeConversation?.channel === 'whatsapp'
        ? 'whatsapp'
        : linkedCustomer?.lineId
        ? 'line'
        : linkedCustomer?.isWhatsapp || linkedCustomer?.whatsappId
        ? 'whatsapp'
        : null;

    if (onCreateOrderFromCalculator) {
      onCreateOrderFromCalculator({
        branchId: activeMiniShop?.id,
        isPickup: miniFeeSummary.isPickup,
        isDelivery: miniFeeSummary.isDelivery,
        isVip: miniIsVip || Boolean(linkedCustomer?.isVIP),
        pickupLoc: miniFeeSummary.isPickup ? miniPickupLoc || effDeliv : null,
        deliveryLoc: miniFeeSummary.isDelivery ? effDeliv || miniPickupLoc : null,
        isDeliveryDirty: Boolean(
          miniSeparateDelivery &&
            miniPickupLoc &&
            miniDeliveryLoc &&
            miniPickupLoc.name !== miniDeliveryLoc.name
        ),
        pickupDist: miniFeeSummary.isPickup ? miniPickupDist : 0,
        deliveryDist: miniFeeSummary.isDelivery ? miniFeeSummary.effDeliveryDist : 0,
        lockedFee: miniFeeSummary.hasAnyDist ? miniFeeSummary.activeFee : 0,
        customer: linkedCustomer || undefined,
        contactName: linkedCustomer?.name || activeConversation?.contactName || '',
        contactPhone: resolvedPhone,
        contactChannel,
        customerLineId:
          activeConversation?.channel === 'line'
            ? activeConversation.externalContactId
            : linkedCustomer?.lineId || undefined,
        customerWhatsappId:
          activeConversation?.channel === 'whatsapp'
            ? activeConversation.externalContactId
            : linkedCustomer?.whatsappId || resolvedPhone || undefined,
      });
      return;
    }

    if (onCreateJobForCustomer) {
      onCreateJobForCustomer(linkedCustomer);
    }
  };

    // Extract structured Web Booking details from active Email conversation for header quick-action buttons
  const activeEmailBookingDetails = useMemo(() => {
    if (!activeConversation || activeConversation.channel !== 'email') return null;
    const latestInbound =
      [...activeMessages].reverse().find((m) => m.direction === 'inbound') ||
      activeMessages[activeMessages.length - 1];
    const rawText = (latestInbound?.text || activeConversation.lastMessageText || '').replace(/\r\n/g, '\n');
    const subjMatch = rawText.match(/^📧\s+([^\n]+)(?:\n\n?([\s\S]*))?$/);
    const subj = subjMatch ? subjMatch[1].trim() : '';
    const body = (subjMatch ? subjMatch[2] || '' : rawText).trim();

    const phoneMatch = body.match(/Contact:\s*([+\d][\d\s-]{6,20})/i);
    const phone = (phoneMatch?.[1] || activeConversation.contactPhone || '').trim();
    const nameMatch =
      subj.match(/\[New Booking\]\s+(.+?)\s*(?:-\s*That Laundry Shop|$)/i) ||
      body.match(/^Hi\s+([^,\n]{2,60}),/im);
    const custName = (
      nameMatch?.[1] ||
      activeConversation.contactName.replace(/^📋\s*/, '') ||
      ''
    ).trim();
    const addrMatch = body.match(
      /Pickup Address\s*\n([\s\S]+?)(?:\n(?:Room\s+[^\n]+|Delivery Address|💡|Need urgent))/i
    );
    const addr = addrMatch?.[1]?.replace(/\s*\n\s*/g, ' ').trim() || '';
    const roomMatch = body.match(/\nRoom\s+([^\n]+)/i);
    const room = roomMatch?.[1]?.trim() || '';
    const isBooking = /\[new booking\]/i.test(subj) || /BOOKING REQUEST RECEIVED/i.test(body);

    if (!isBooking && !phone) return null;
    return { phone, custName, addr, room, isBooking };
  }, [activeConversation, activeMessages]);

  const handleRetryFailedMessage = useCallback(
    async (failedMsg: SocialMessage) => {
      if (!activeConversation || sendingMsgRef.current || retryingMsgId) return;
      const attachmentsToRetry = Array.isArray(failedMsg.attachments) ? failedMsg.attachments : [];
      const syntheticTexts = new Set([
        '📷 [Sent Photo / Attachment]',
        '📷 [Sent a photo]',
        '🎥 [Sent a video]',
      ]);
      const rawText = (failedMsg.text || '').trim();
      const isSyntheticPlaceholder =
        attachmentsToRetry.length > 0 &&
        (syntheticTexts.has(rawText) || rawText.startsWith('📎 [Sent a file:'));
      const textToRetry = isSyntheticPlaceholder ? '' : rawText;

      if (!textToRetry && attachmentsToRetry.length === 0) return;

      setRetryingMsgId(failedMsg.id);
      try {
        const res = await sendSocialMessageAction({
          conversationId: activeConversation.id,
          text: textToRetry,
          attachments: attachmentsToRetry.length > 0 ? attachmentsToRetry : undefined,
        });
        if (!res.success) {
          toast.error(res.error || 'ส่งซ้ำไม่สำเร็จ');
          return;
        }
        if (res.message) {
          const savedMsg = res.message as SocialMessage;
          setMessages((prev) => {
            const withoutDup = prev.filter((m) => m.id !== savedMsg.id);
            return [...withoutDup, savedMsg];
          });
        }
        if (res.conversation) {
          const savedConv = res.conversation as SocialConversation;
          setConversations((prev) => {
            const filtered = prev.filter((c) => c.id !== savedConv.id);
            return [savedConv, ...filtered];
          });
        }
        if (res.message?.status === 'failed') {
          toast.error(
            `ส่งไม่สำเร็จ: ${res.message.externalError || 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองส่งซ้ำ'}`
          );
        } else if (res.message?.externalError) {
          toast.warning(`⚠️ ${res.message.externalError}`);
        } else {
          toast.success('ส่งข้อความซ้ำสำเร็จแล้ว');
        }
      } catch (err: any) {
        toast.error(err?.message || 'ส่งซ้ำไม่สำเร็จ');
      } finally {
        setRetryingMsgId(null);
      }
    },
    [activeConversation?.id, retryingMsgId]
  );

    // Also memoize active chat message bubbles isolated from composerText keystrokes for 0ms typing!
  const memoizedMessageBubbles = useMemo(() => {
    if (!activeConversation || activeMessages.length === 0) return null;
    return activeMessages.map((msg, msgIdx) => {
      const isOutbound = msg.direction === 'outbound';
      const msgDateObj = new Date(msg.createdAt);
      const prevDateObj =
        msgIdx > 0 ? new Date(activeMessages[msgIdx - 1].createdAt) : null;
      const showDateDivider =
        !prevDateObj ||
        msgDateObj.toDateString() !== prevDateObj.toDateString();

      const isVideoAtt = (a: SocialMessageAttachment) =>
        Boolean(a.url) &&
        (a.type === 'video' || /\.(mp4|mov|webm)(\?.*)?$/i.test(a.url || ''));
      const imageAttachments = (msg.attachments || []).filter(
        (a) => a.type === 'image' && a.url
      );
      const videoAttachments = (msg.attachments || []).filter(isVideoAtt);
      const fileAttachments = (msg.attachments || []).filter(
        (a) => a.type !== 'image' && !isVideoAtt(a) && a.url
      );

      // Dedicated Full-Width Email Reader Card for Gmail / Email threads (clean Gmail-style layout)
      if (activeConversation.channel === 'email') {
        const rawText = (msg.text || '').replace(/\r\n/g, '\n');
        const subjMatch = rawText.match(/^📧\s+([^\n]+)(?:\n\n?([\s\S]*))?$/);
        const emailSubjectLine = subjMatch ? subjMatch[1].trim() : '';
        const fullBody = (subjMatch ? subjMatch[2] || '' : rawText).trim();

        // Split email signature (e.g. "Best regards,", "Kind regards,", "--") so it collapses cleanly like Gmail's "•••"
        const sigMatch = fullBody.match(
          /\n(?:\s*(?:Best regards|Kind regards|Warm regards|Regards|Sincerely|Thank you & regards|Thanks & regards|Sent from my (?:iPhone|iPad|Android)|--\s*$)[,\s]*\n[\s\S]*)$/i
        );
        const mainBody = sigMatch ? fullBody.slice(0, sigMatch.index).trim() : fullBody;
        const signatureBody = sigMatch ? sigMatch[0].trim() : '';
        const isSigExpanded = Boolean(expandedEmailSigIds[msg.id]);

        const renderEmailInline = (line: string, lineKey: string) => {
          // Turn `Label <https://...>` into a clean clickable link, `*Bold*` into bold, and bare URLs into links
          const tokens: React.ReactNode[] = [];
          const regex = /([^<|\n]+?)\s*<(https?:\/\/[^\s>]+)>|\*([^*\n]+?)\*|(https?:\/\/[^\s<]+)/g;
          let lastIdx = 0;
          let m: RegExpExecArray | null;
          let partIdx = 0;
          while ((m = regex.exec(line)) !== null) {
            if (m.index > lastIdx) {
              tokens.push(line.slice(lastIdx, m.index));
            }
            if (m[1] && m[2]) {
              tokens.push(
                <a
                  key={`${lineKey}-l-${partIdx++}`}
                  href={m[2]}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-700 hover:text-sky-900 underline decoration-sky-300 underline-offset-2 font-semibold"
                >
                  {m[1].trim()}
                </a>
              );
            } else if (m[3]) {
              tokens.push(
                <strong key={`${lineKey}-b-${partIdx++}`} className="font-bold text-slate-900">
                  {m[3].trim()}
                </strong>
              );
            } else if (m[4]) {
              tokens.push(
                <a
                  key={`${lineKey}-u-${partIdx++}`}
                  href={m[4]}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-700 hover:text-sky-900 underline break-all"
                >
                  {m[4]}
                </a>
              );
            }
            lastIdx = regex.lastIndex;
          }
          if (lastIdx < line.length) {
            tokens.push(line.slice(lastIdx));
          }
          return tokens.length > 0 ? tokens : line;
        };

        const renderEmailParagraphs = (content: string, prefix: string) =>
          content
            .replace(/\n{3,}/g, '\n\n')
            .split('\n')
            .map((line, idx) =>
              line.trim() === '' ? (
                <div key={`${prefix}-${idx}`} className="h-2.5" />
              ) : (
                <p key={`${prefix}-${idx}`} className="text-[13px] leading-6 text-slate-700 break-words">
                  {renderEmailInline(line, `${prefix}-${idx}`)}
                </p>
              )
            );

        const senderDisplay = isOutbound
          ? msg.senderName || 'That Laundry Shop'
          : msg.senderName || activeConversation.contactName;
        const senderAddr = isOutbound
          ? config?.email?.emailAddress || 'sales@thatlaundryshop.com'
          : activeConversation.externalContactId;

        return (
          <React.Fragment key={msg.id}>
            <div className="rounded-2xl border border-slate-200/90 bg-white shadow-xs overflow-hidden">
              {/* Clean Gmail-style Header */}
              <div className="px-4 py-3 bg-slate-50/70 border-b border-slate-100 flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-black shrink-0 ${
                      isOutbound ? 'bg-emerald-600 text-white' : 'bg-[#EA4335] text-white'
                    }`}
                  >
                    {senderDisplay.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-extrabold text-slate-900 truncate">
                        {senderDisplay}
                      </span>
                      <span className="text-[11px] text-slate-500 font-mono truncate">
                        &lt;{senderAddr}&gt;
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                          isOutbound
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        {isOutbound ? 'Sent' : 'Inbox'}
                      </span>
                    </div>
                    {emailSubjectLine && (
                      <div className="text-[13px] font-bold text-slate-900 mt-0.5">
                        {emailSubjectLine}
                      </div>
                    )}
                  </div>
                </div>
                <span className="text-[11px] font-medium text-slate-400 shrink-0 whitespace-nowrap pt-0.5">
                  {msgDateObj.toLocaleString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>

              {/* Readable Email Body */}
              <div className="px-5 py-4 space-y-1">
                {mainBody && <div>{renderEmailParagraphs(mainBody, `main-${msg.id}`)}</div>}

                {signatureBody && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedEmailSigIds((prev) => ({
                          ...prev,
                          [msg.id]: !prev[msg.id],
                        }))
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 text-[11px] font-bold cursor-pointer transition-colors"
                      title={isSigExpanded ? 'Hide signature' : 'Show signature'}
                    >
                      <span>•••</span>
                      <span className="text-[10px]">
                        {isSigExpanded ? 'ซ่อนลายเซ็น' : 'ดูลายเซ็นท้ายเมล'}
                      </span>
                    </button>
                    {isSigExpanded && (
                      <div className="mt-2 pt-2 border-t border-slate-100 opacity-85">
                        {renderEmailParagraphs(signatureBody, `sig-${msg.id}`)}
                      </div>
                    )}
                  </div>
                )}

                {imageAttachments.length > 0 && (
                  <div className="pt-3 flex flex-wrap gap-2">
                    {imageAttachments.map((att, idx) => (
                      <img
                        key={idx}
                        src={att.url}
                        alt={att.name || 'Attachment'}
                        onClick={() => setLightboxImageUrl(att.url || null)}
                        className="max-h-44 rounded-xl border border-slate-200 cursor-pointer hover:opacity-90"
                      />
                    ))}
                  </div>
                )}

                {videoAttachments.length > 0 && (
                  <div className="pt-3 space-y-2">
                    {videoAttachments.map((att, idx) => (
                      <video
                        key={idx}
                        src={att.url}
                        controls
                        playsInline
                        preload="metadata"
                        className="max-h-60 rounded-xl border border-slate-200 bg-black"
                      />
                    ))}
                  </div>
                )}

                {fileAttachments.length > 0 && (
                  <div className="pt-3 flex flex-wrap gap-1.5">
                    {fileAttachments.map((att, idx) => (
                      <a
                        key={idx}
                        href={att.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-200"
                      >
                        <Paperclip size={12} />
                        <span>{att.name || 'Download Attachment'}</span>
                      </a>
                    ))}
                  </div>
                )}

                {isOutbound && msg.status === 'failed' && (
                  <div className="flex items-center gap-2 pt-2 text-[11px] font-bold text-rose-600 flex-wrap">
                    <span>
                      ⚠️ Failed to send email{msg.externalError ? `: ${msg.externalError}` : ''}
                    </span>
                    <button
                      type="button"
                      disabled={sendingMsg || Boolean(retryingMsgId)}
                      onClick={() => void handleRetryFailedMessage(msg)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300 text-[10px] font-extrabold cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw size={10} className={retryingMsgId === msg.id ? 'animate-spin' : ''} />
                      <span>ส่งซ้ำ</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </React.Fragment>
        );
      }

      const prevMsg = msgIdx > 0 ? activeMessages[msgIdx - 1] : null;
      const isGroupedWithPrev =
        !showDateDivider &&
        Boolean(prevMsg) &&
        prevMsg!.direction === msg.direction &&
        (prevMsg!.senderName || '') === (msg.senderName || '') &&
        Boolean(prevDateObj) &&
        msgDateObj.getTime() - prevDateObj!.getTime() < 5 * 60 * 1000;

      const timeStr = !isNaN(msgDateObj.getTime())
        ? msgDateObj.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })
        : '';

      return (
        <React.Fragment key={msg.id}>
          {showDateDivider && !isNaN(msgDateObj.getTime()) && (
            <div className="flex items-center justify-center my-2.5">
              <span className="px-3 py-0.5 rounded-full bg-white/85 border border-slate-200/80 text-slate-600 text-[10px] font-bold tracking-wide shadow-2xs backdrop-blur-xs">
                {msgDateObj.toLocaleDateString([], {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                })}
              </span>
            </div>
          )}

          <div
            className={`group flex flex-col ${
              isOutbound ? 'items-end' : 'items-start'
            } ${isGroupedWithPrev ? '-mt-1.5' : ''}`}
          >
            {/* Sender Header (only shown on first bubble of a consecutive group) */}
            {!isGroupedWithPrev && (
              <div className="flex items-center gap-1.5 mb-1 px-1">
                <span className={`${fontScale.msgMeta} font-bold text-slate-600 inline-flex items-center gap-1`}>
                  {isOutbound && msg.senderRole === 'ai' && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded-full bg-violet-100 text-violet-700 border border-violet-200 text-[9px] font-black">
                      <Sparkles size={9} />
                      AI
                    </span>
                  )}
                  {isOutbound
                    ? msg.senderName || 'That Laundry Shop'
                    : linkedCustomer?.name &&
                      /^[+\d][\d\s-]{5,}$/.test((msg.senderName || activeConversation.contactName || '').trim())
                    ? linkedCustomer.name
                    : msg.senderName || activeConversation.contactName}
                </span>
                <span className={`${fontScale.msgMeta} text-slate-400`}>
                  {timeStr}
                </span>
              </div>
            )}

            <div className={`flex items-center gap-1.5 max-w-[86%] sm:max-w-[75%] ${isOutbound ? 'flex-row-reverse' : 'flex-row'}`}>
              {/* Message Bubble — High-Contrast Official LINE OA / WhatsApp Styling with Inline Timestamp & Ticks */}
              <div
                className={`relative rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-2xs whitespace-pre-wrap break-words ${
                  isOutbound
                    ? activeConversation.channel === 'whatsapp'
                      ? 'bg-[#d9fdd3] text-slate-900 border border-emerald-300/70 rounded-tr-xs'
                      : activeConversation.channel === 'line'
                      ? 'bg-[#e5f9ed] text-slate-900 border border-[#a8e6c1] rounded-tr-xs'
                      : 'bg-indigo-600 text-white rounded-tr-xs'
                    : 'bg-white text-slate-900 border border-slate-200/90 rounded-tl-xs'
                }`}
              >
                {/* Quoted Reply Block if present */}
                {msg.replyTo && (() => {
                  const isEditReplyQuote = Boolean(msg.replyTo.senderName?.startsWith('✏️'));
                  return (
                    <div
                      className={`mb-2 px-2.5 py-1.5 rounded-lg border-l-4 text-[10px] ${
                        isEditReplyQuote
                          ? 'bg-amber-50/90 border-amber-400 text-amber-950'
                          : isOutbound &&
                            activeConversation.channel !== 'whatsapp' &&
                            activeConversation.channel !== 'line'
                          ? 'bg-black/15 border-white/70 text-white/90'
                          : 'bg-white/70 border-emerald-500 text-slate-600'
                      }`}
                    >
                      <p className="font-black">{msg.replyTo.senderName}</p>
                      <p className="truncate opacity-90">{msg.replyTo.text}</p>
                    </div>
                  );
                })()}

                {msg.text && (
                  msg.text.startsWith('✏️ [แก้ไขข้อความ]\n') ? (
                    <div className="space-y-1">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 border border-amber-300/80 text-amber-900 text-[10px] font-black">
                        ✏️ แก้ไขข้อความ
                      </span>
                      <div className={fontScale.msgText}>
                        {msg.text.slice('✏️ [แก้ไขข้อความ]\n'.length)}
                      </div>
                    </div>
                  ) : (
                    <div className={fontScale.msgText}>{msg.text}</div>
                  )
                )}

                {/* Clean Responsive Photo Grid for Image Attachments */}
                {imageAttachments.length > 0 && (
                  <div
                    className={`${msg.text ? 'mt-2' : ''} ${
                      imageAttachments.length >= 2
                        ? 'grid grid-cols-2 gap-1.5 max-w-md'
                        : 'inline-block'
                    }`}
                  >
                    {imageAttachments.map((att, idx) => (
                      <div
                        key={idx}
                        onClick={() => setLightboxImageUrl(att.url || null)}
                        className="relative group/img cursor-pointer overflow-hidden rounded-xl border border-black/10 bg-slate-100 shadow-2xs"
                      >
                        <img
                          src={att.url}
                          alt={att.name || 'Attachment'}
                          loading="lazy"
                          decoding="async"
                          className={
                            imageAttachments.length >= 2
                              ? 'w-full h-40 sm:h-44 object-cover transition-transform duration-200 group-hover/img:scale-[1.03]'
                              : 'max-h-60 w-auto object-cover transition-transform duration-200 group-hover/img:scale-[1.02]'
                          }
                        />
                        <span className="absolute bottom-1.5 right-1.5 bg-slate-900/75 backdrop-blur-xs text-white text-[9px] font-bold px-2 py-0.5 rounded-md opacity-0 group-hover/img:opacity-100 transition-opacity flex items-center gap-1">
                          <Eye size={10} /> View Full
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Inline Playable Video Attachments */}
                {videoAttachments.length > 0 && (
                  <div className={`${msg.text || imageAttachments.length > 0 ? 'mt-2' : ''} space-y-2`}>
                    {videoAttachments.map((att, idx) => (
                      <div
                        key={idx}
                        className="overflow-hidden rounded-xl border border-black/15 bg-black shadow-2xs max-w-sm"
                      >
                        <video
                          src={att.url}
                          poster={att.previewUrl}
                          controls
                          playsInline
                          preload="metadata"
                          className="max-h-64 w-full bg-black"
                        />
                      </div>
                    ))}
                  </div>
                )}

                {/* Other Non-Image File Attachments */}
                {fileAttachments.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {fileAttachments.map((att, idx) => (
                      <a
                        key={idx}
                        href={att.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black/5 hover:bg-black/10 text-[11px] font-bold underline"
                      >
                        <Paperclip size={12} />
                        <span>{att.name || 'Download Attachment'}</span>
                      </a>
                    ))}
                  </div>
                )}

                {/* Inline Timestamp & Delivery Ticks Footer inside Bubble */}
                <div
                  className={`flex items-center justify-end gap-1 mt-1 select-none text-[10px] leading-none ${
                    isOutbound &&
                    activeConversation.channel !== 'whatsapp' &&
                    activeConversation.channel !== 'line'
                      ? 'text-white/75'
                      : 'text-slate-500/90'
                  }`}
                >
                  <span>{timeStr}</span>
                  {isOutbound && msg.status !== 'failed' && (
                    <span
                      className="inline-flex items-center gap-0.5"
                      title={
                        msg.status === 'read'
                          ? 'Read by customer'
                          : msg.deliveryMethod === 'whatsapp_cloud_api'
                          ? 'Delivered via Official WhatsApp Cloud API'
                          : msg.deliveryMethod === 'line_reply_api'
                          ? 'Delivered FREE via LINE Reply API (0 quota)'
                          : msg.deliveryMethod === 'line_api'
                          ? 'Delivered via Official LINE OA API'
                          : 'Delivered'
                      }
                    >
                      {msg.deliveryMethod === 'line_reply_api' && (
                        <span className="px-1 rounded bg-emerald-100 text-emerald-800 border border-emerald-300/80 text-[8.5px] font-black leading-tight mr-0.5">
                          FREE
                        </span>
                      )}
                      <CheckCheck
                        size={12}
                        className={
                          msg.status === 'read'
                            ? 'text-[#0084FF]'
                            : msg.status === 'delivered'
                            ? 'text-emerald-600'
                            : 'text-slate-400'
                        }
                      />
                    </span>
                  )}
                </div>
              </div>

              {/* Hover Quick Actions beside Bubble: Reply & Copy */}
              <div className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setReplyingTo({
                      messageId: msg.id,
                      senderName: isOutbound
                        ? msg.senderName || 'Staff'
                        : activeConversation.contactName,
                      text: msg.text,
                    })
                  }
                  className="p-1 rounded-lg bg-white/80 hover:bg-white border border-slate-200/80 text-slate-500 hover:text-slate-800 shadow-2xs cursor-pointer"
                  title="Reply to this message"
                >
                  <Reply size={11} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(msg.text || '');
                    toast.success('Copied message text');
                  }}
                  className="p-1 rounded-lg bg-white/80 hover:bg-white border border-slate-200/80 text-slate-500 hover:text-slate-800 shadow-2xs cursor-pointer"
                  title="Copy message text"
                >
                  <Copy size={10} />
                </button>
              </div>
            </div>

            {isOutbound && msg.status === 'failed' && (
              <div className="flex items-center gap-2 mt-1 px-1 text-[10px] text-rose-600 font-bold flex-wrap justify-end">
                <span>⚠️ Failed{msg.externalError ? `: ${msg.externalError}` : ''}</span>
                <button
                  type="button"
                  disabled={sendingMsg || Boolean(retryingMsgId)}
                  onClick={() => void handleRetryFailedMessage(msg)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300 text-[10px] font-extrabold cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw size={9} className={retryingMsgId === msg.id ? 'animate-spin' : ''} />
                  <span>ส่งซ้ำ</span>
                </button>
              </div>
            )}
            {isOutbound && msg.status !== 'failed' && msg.externalError && (
              msg.externalError.startsWith('[WA_RETRY_WARN]') ? (
                <div className="flex items-center gap-1.5 mt-1 px-2 py-1 rounded-lg bg-amber-50 border border-amber-300/90 text-[10.5px] text-amber-900 font-bold flex-wrap justify-end max-w-[90%]">
                  <span>⚠️ {msg.externalError.replace(/^\[WA_RETRY_WARN\]\s*/, '')}</span>
                  {activeConversation.channel === 'whatsapp' &&
                    !isWhatsAppNonPhoneId(activeConversation.externalContactId) && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            openWhatsAppBridgeWindow(
                              activeConversation.externalContactId,
                              msg.text || '',
                              'native_app'
                            )
                          }
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-extrabold cursor-pointer"
                        >
                          <Smartphone size={10} />
                          <span>ส่งซ้ำผ่าน WA App</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            openWhatsAppBridgeWindow(
                              activeConversation.externalContactId,
                              msg.text || '',
                              'companion_popup'
                            )
                          }
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-extrabold cursor-pointer"
                        >
                          <AppWindow size={10} />
                          <span>WA Web</span>
                        </button>
                      </>
                    )}
                </div>
              ) : (
                <div className="flex items-center gap-1 mt-1 px-1 text-[10px] text-amber-600 font-bold">
                  ⏳ {msg.externalError}
                </div>
              )
            )}
          </div>
        </React.Fragment>
      );
    });
  }, [activeMessages, activeConversation?.id, activeConversation?.channel, activeConversation?.contactName, activeConversation?.externalContactId, linkedCustomer?.name, fontScale, expandedEmailSigIds, config?.email?.emailAddress, sendingMsg, retryingMsgId, handleRetryFailedMessage, openWhatsAppBridgeWindow]);

  // Pre-indexed O(1) Jobs lookup maps (eliminates linear scan over all jobs on every thread switch!)
  const jobsIndex = useMemo(() => {
    const byCustomerId = new Map<string, any[]>();
    const byPhone = new Map<string, any[]>();
    const byName = new Map<string, any[]>();
    for (const j of jobs) {
      if (j.customerId) {
        const arr = byCustomerId.get(j.customerId);
        if (arr) arr.push(j);
        else byCustomerId.set(j.customerId, [j]);
      }
      const pk = normalizePhoneKey(j.customerPhone);
      if (pk.length >= 8) {
        const arr = byPhone.get(pk);
        if (arr) arr.push(j);
        else byPhone.set(pk, [j]);
      }
      const nm = j.customerName?.trim().toLowerCase();
      if (nm && nm.length >= 3 && nm !== 'line user') {
        const arr = byName.get(nm);
        if (arr) arr.push(j);
        else byName.set(nm, [j]);
      }
    }
    return { byCustomerId, byPhone, byName };
  }, [jobs]);

  const customerJobs = useMemo(() => {
    if (!activeConversation) return [];
    const custId = linkedCustomer?.id || activeConversation.customerId;
    const custNameNorm = (
      linkedCustomer?.name ||
      activeConversation.customerName ||
      activeConversation.contactName ||
      ''
    )
      .trim()
      .toLowerCase();
    const pk = normalizePhoneKey(
      linkedCustomer?.phone ||
        activeConversation.contactPhone ||
        activeConversation.externalContactId
    );

    const matchedMap = new Map<string, any>();
    if (custId) {
      for (const j of jobsIndex.byCustomerId.get(custId) || []) {
        matchedMap.set(String(j.id), j);
      }
    }
    if (pk.length >= 8) {
      for (const j of jobsIndex.byPhone.get(pk) || []) {
        matchedMap.set(String(j.id), j);
      }
    }
    if (custNameNorm.length >= 3 && custNameNorm !== 'line user') {
      for (const j of jobsIndex.byName.get(custNameNorm) || []) {
        matchedMap.set(String(j.id), j);
      }
    }
    const matched = Array.from(matchedMap.values());

    const seenIds = new Set(matched.map((j) => String(j.id)));
    const synthesizedFromChat: any[] = [];

    // Also extract any orders referenced directly inside the active chat timeline (#2026xxxx)
    for (let i = activeMessages.length - 1; i >= 0; i--) {
      const msg = activeMessages[i];
      const text = msg.text || '';
      const orderMatches = Array.from(text.matchAll(/#(202\d{5,10})/g));
      for (const m of orderMatches) {
        const orderId = m[1];
        if (seenIds.has(orderId)) continue;
        seenIds.add(orderId);

        const isDelivered = /delivered/i.test(text);
        const isProcessing = /processing|picked up|in progress/i.test(text);
        const locMatch = text.match(/Location:\s*([^\n]+)/i);
        const amtMatch = text.match(/(?:฿|THB\s*)([\d,]+(?:\.\d{1,2})?)/i);
        const firstImg = msg.attachments?.find((a) => a.type === 'image' && a.url)?.url;

        synthesizedFromChat.push({
          id: orderId,
          customerId: custId || undefined,
          customerName:
            linkedCustomer?.name || activeConversation.customerName || activeConversation.contactName,
          status: isDelivered ? 'delivered' : isProcessing ? 'processing' : 'completed',
          serviceType: locMatch ? locMatch[1].trim() : 'Laundry Service',
          dropoffLocation: locMatch ? locMatch[1].trim() : undefined,
          totalPrice: amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : undefined,
          deliveryProofImageUrl: firstImg || undefined,
          createdAt: msg.createdAt,
        });
      }
    }

    return [...matched, ...synthesizedFromChat].slice(0, 8);
  }, [activeConversation, linkedCustomer, jobs, activeMessages]);

  const activeOpenCustomerJobs = useMemo(() => {
    return customerJobs.filter((j) => {
      const st = String(j.status || '').toLowerCase();
      return (
        st &&
        !['completed', 'delivered', 'cancel', 'cancelled', 'return', 'topup'].includes(st)
      );
    });
  }, [customerJobs]);

  // Filtered customers for WhatsApp modal picker
  const filteredWaCustomers = useMemo(() => {
    if (!waCustomerSearch.trim()) return customers.slice(0, 15);
    const q = waCustomerSearch.toLowerCase().trim();
    return customers
      .filter(
        (c) =>
          c.name?.toLowerCase().includes(q) ||
          c.nickName?.toLowerCase().includes(q) ||
          c.phone?.toLowerCase().includes(q) ||
          c.memberId?.toLowerCase().includes(q)
      )
      .slice(0, 15);
  }, [customers, waCustomerSearch]);

  // Select CRM Customer inside New WhatsApp Modal
  const handleSelectCustomerForWhatsApp = (cust: any) => {
    setWaSelectedCustomerId(cust.id);
    setWaContactName(cust.name || '');
    const rawPhone = String(cust.phone || '').trim();
    const extracted = extractDialCodeFromInternationalPhone(rawPhone);
    if (extracted) {
      setWaCountryCode(extracted.dialCode);
      setWaCountryCodeInput(`+${extracted.dialCode}`);
      setWaPhoneInput(extracted.localNumber);
    } else {
      setWaCountryCode('66');
      setWaCountryCodeInput('+66');
      setWaPhoneInput(rawPhone);
    }
  };

  // Start New WhatsApp Chat Handler
  const handleCreateWhatsAppChat = async (
    launchTarget?: 'none' | 'companion_popup' | 'native_app' | 'web_tab'
  ) => {
    if (!waPhoneInput.trim()) {
      toast.error('Please enter a phone number or select a customer');
      return;
    }

    const formattedTargetPhone = formatPhoneForWhatsApp(waPhoneInput, waCountryCode);
    const hasDirectApiConfigured =
      waQrState?.status === 'connected' ||
      waQrState?.status === 'connecting' ||
      (config?.whatsapp?.mode === 'cloud_api' &&
        Boolean(config?.whatsapp?.phoneNumberId?.trim() && config?.whatsapp?.accessToken?.trim())) ||
      (config?.whatsapp?.mode === 'gateway_api' && Boolean(config?.whatsapp?.gatewayUrl?.trim()));

    // Open WhatsApp window synchronously BEFORE async server call so browser popup blocker never blocks it
    if (launchTarget && launchTarget !== 'none' && formattedTargetPhone && !hasDirectApiConfigured) {
      openWhatsAppBridgeWindow(formattedTargetPhone, waInitialMessage, launchTarget);
    }

    try {
      setCreatingWaChat(true);
      const res = await createWhatsAppChatAction({
        phone: waPhoneInput,
        countryCode: waCountryCode,
        contactName: waContactName,
        customerId: waSelectedCustomerId || null,
        initialMessage: waInitialMessage,
        createCrmCustomerIfNew: waCreateCrmCustomer && !waSelectedCustomerId,
      });

      if (res.success && res.conversation) {
        if (res.conversations) setConversations(res.conversations);
        if (res.messages) setMessages(res.messages);
        setSelectedConvId(res.conversation.id);
        setChannelFilter('all');
        setIsNewWhatsAppOpen(false);

        toast.success(`WhatsApp chat ready with ${res.conversation.contactName}`);

        // Reset modal fields
        setWaCountryCode('66');
        setWaCountryCodeInput('+66');
        setShowCountryCodeDropdown(false);
        setWaPhoneInput('');
        setWaContactName('');
        setWaSelectedCustomerId('');
        setWaCreateCrmCustomer(false);
        setWaInitialMessage(
          'Hello! 👋 Welcome to That Laundry Shop. How can we assist you with your laundry today?'
        );
      } else {
        toast.error(res.error || 'Failed to create WhatsApp chat');
      }
    } catch (e: any) {
      toast.error('Error creating WhatsApp chat: ' + e.message);
    } finally {
      setCreatingWaChat(false);
    }
  };

  // Start New Multi-Channel Chat Handler
  const handleCreateMultiChannelChat = async () => {
    if (!newSocialExtId.trim() && !newSocialName.trim()) {
      toast.error('Please enter customer name or social handle/ID');
      return;
    }

    try {
      setCreatingSocialChat(true);
      const res = await createMultiChannelChatAction({
        channel: newSocialChannel,
        externalContactId: newSocialExtId,
        contactName: newSocialName,
        contactPhone: newSocialPhone,
        customerId: newSocialCustomerId || null,
        initialMessage: newSocialMessage,
      });

      if (res.success && res.conversation) {
        if (res.conversations) setConversations(res.conversations);
        if (res.messages) setMessages(res.messages);
        setSelectedConvId(res.conversation.id);
        setIsNewSocialOpen(false);
        toast.success(`Created ${SOCIAL_CHANNEL_META[newSocialChannel].shortLabel} conversation!`);
        setNewSocialExtId('');
        setNewSocialName('');
        setNewSocialPhone('');
        setNewSocialMessage('');
      } else {
        toast.error((res as any).error || 'Failed to create chat');
      }
    } catch (e: any) {
      toast.error('Error: ' + e.message);
    } finally {
      setCreatingSocialChat(false);
    }
  };

  // Send Message in Active Conversation
  const handleSendMessage = async (
    forceWhatsAppTarget?: 'companion_popup' | 'native_app' | 'web_tab'
  ) => {
    if (!activeConversation) return;

    if (
      activeConversation.channel === 'email' &&
      !String(activeConversation.externalContactId || '').includes('@')
    ) {
      toast.error(
        'รายการ Booking นี้ไม่มีอีเมลลูกค้า กรุณาติดต่อลูกค้าทาง WhatsApp หรือโทรศัพท์แทน'
      );
      return;
    }

    const allAttachments: SocialMessageAttachment[] = [...stagedAttachments];
    if (attachmentUrl.trim()) {
      allAttachments.push({ type: 'image', url: attachmentUrl.trim(), name: 'Image Link' });
    }

    if (!composerText.trim() && allAttachments.length === 0) {
      return;
    }

    const textToSend = composerText.trim();
    const replyRef = replyingTo || undefined;

    const hasDirectWaApi =
      waQrState?.status === 'connected' ||
      waQrState?.status === 'connecting' ||
      (config?.whatsapp?.mode === 'cloud_api' &&
        Boolean(config?.whatsapp?.phoneNumberId?.trim() && config?.whatsapp?.accessToken?.trim())) ||
      (config?.whatsapp?.mode === 'gateway_api' && Boolean(config?.whatsapp?.gatewayUrl?.trim()));

    // Open WhatsApp window synchronously BEFORE async server call so browser popup blocker never blocks it
    if (
      activeConversation.channel === 'whatsapp' &&
      !isWhatsAppNonPhoneId(activeConversation.externalContactId) &&
      (forceWhatsAppTarget || (!hasDirectWaApi && openWaWebOnSend))
    ) {
      openWhatsAppBridgeWindow(
        activeConversation.externalContactId || activeConversation.contactPhone || '',
        textToSend,
        forceWhatsAppTarget || config?.whatsapp?.launchTarget || 'companion_popup'
      );
    }

    const nowIso = new Date().toISOString();
    const tempMsgId = `optimistic_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const optimisticMsg: SocialMessage = {
      id: tempMsgId,
      conversationId: activeConversation.id,
      channel: activeConversation.channel,
      direction: 'outbound',
      text: textToSend || (allAttachments.length > 0 ? '📷 [Sent Photo / Attachment]' : ''),
      attachments: allAttachments.length > 0 ? allAttachments : undefined,
      replyTo: replyRef,
      senderName: currentUser?.name || 'Staff',
      senderId: currentUser?.id,
      status: 'delivered',
      deliveryMethod:
        activeConversation.channel === 'whatsapp' && hasDirectWaApi
          ? 'whatsapp_gateway_api'
          : activeConversation.channel === 'line'
          ? 'line_api'
          : 'social_api',
      createdAt: nowIso,
    };

    try {
      sendingMsgRef.current = true;
      setComposerText('');
      setStagedAttachments([]);
      setAttachmentUrl('');
      setShowAttachmentInput(false);
      setShowEmojiPicker(false);
      setReplyingTo(null);

      // Optimistic UI update: show message bubble in 0ms without waiting for server round-trip
      setMessages((prev) => [...prev, optimisticMsg]);
      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.id === activeConversation.id);
        if (idx === -1) return prev;
        const updated: SocialConversation = {
          ...prev[idx],
          lastMessageText: optimisticMsg.text,
          lastMessageAt: nowIso,
          lastMessageDirection: 'outbound',
          unreadCount: 0,
          updatedAt: nowIso,
        };
        const next = [...prev];
        next.splice(idx, 1);
        next.unshift(updated);
        return next;
      });

      const res = await sendSocialMessageAction({
        conversationId: activeConversation.id,
        text: textToSend,
        attachments: allAttachments,
        replyTo: replyRef,
        ...(activeConversation.channel === 'email' && emailReplySubject.trim()
          ? { emailSubject: emailReplySubject.trim() }
          : {}),
      });

      if (res.success) {
        if ((res as any).conversations) {
          setConversations((res as any).conversations);
        } else if (res.conversation) {
          const savedConv = res.conversation;
          setConversations((prev) => {
            const filtered = prev.filter((c) => c.id !== savedConv.id);
            return [savedConv, ...filtered];
          });
        }
        if ((res as any).messages) {
          setMessages((prev) => {
            const otherOptimistic = prev.filter(
              (m) => m.id.startsWith('optimistic_') && m.id !== tempMsgId
            );
            return [...(res as any).messages, ...otherOptimistic];
          });
        } else if (res.message) {
          const savedMsg = res.message;
          setMessages((prev) => {
            const withoutTempAndDup = prev.filter(
              (m) => m.id !== tempMsgId && m.id !== savedMsg.id
            );
            return [...withoutTempAndDup, savedMsg];
          });
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== tempMsgId));
        }

        if (res.message?.externalError) {
          toast.warning(`Saved to chat log (API note: ${res.message.externalError})`);
        }
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== tempMsgId));
        setComposerText(textToSend);
        setStagedAttachments(allAttachments);
        toast.error(res.error || 'Failed to send message');
      }
    } catch (e: any) {
      setMessages((prev) => prev.filter((m) => m.id !== tempMsgId));
      setComposerText(textToSend);
      toast.error('Error sending message: ' + e.message);
    } finally {
      sendingMsgRef.current = false;
      setSendingMsg(false);
    }
  };

  // Apply Quick Template into Composer
  const handleApplyTemplate = (tpl: QuickReplyTemplate) => {
    const custName =
      linkedCustomer?.nickName ||
      linkedCustomer?.name ||
      activeConversation?.contactName ||
      'Customer';

    const en = tpl.textEn.replace(/\{name\}/g, custName);
    const th = tpl.textTh.replace(/\{name\}/g, custName);

    let text = en;
    if (templateLang === 'th') text = th;
    else if (templateLang === 'both') text = `${th}\n\n${en}`;

    setComposerText(text);
  };

  // Insert Job Status Update (+ Proof Photo if available) into Composer
  const handleInsertJobStatus = (job: any, includePhoto = false) => {
    const custName = job.customerName || activeConversation?.contactName || 'Customer';
    const statusLabel = (job.status || 'processing').toUpperCase().replace(/_/g, ' ');
    const priceText = job.totalPrice ? `฿${Number(job.totalPrice).toLocaleString()}` : '';
    const msg = `🧺 Laundry Order Update (#${job.id})\nCustomer: ${custName}\nStatus: ${statusLabel}${
      priceText ? `\nTotal Amount: ${priceText}` : ''
    }${job.dropoffLocation ? `\nDelivery Address: ${job.dropoffLocation}` : ''}\n\nThank you for choosing That Laundry Shop! 💚`;

    setComposerText(msg);

    if (includePhoto) {
      const rawProof = job.deliveryProofImageUrl || job.proofImageUrl;
      if (rawProof) {
        let firstPhoto = '';
        const isNotBillPhoto = (u: string) => {
          const lower = u.trim().toLowerCase();
          return (
            Boolean(lower) &&
            !lower.includes('/bills/') &&
            !lower.includes('/bills-') &&
            !lower.includes('proforma-') &&
            !lower.includes('receipt-')
          );
        };
        try {
          const parsed = JSON.parse(rawProof);
          if (Array.isArray(parsed)) {
            firstPhoto = parsed.find((u) => typeof u === 'string' && isNotBillPhoto(u)) || '';
          } else if (typeof parsed === 'string' && isNotBillPhoto(parsed)) {
            firstPhoto = parsed;
          }
        } catch {
          if (typeof rawProof === 'string' && isNotBillPhoto(rawProof)) {
            firstPhoto = rawProof;
          }
        }
        if (typeof firstPhoto === 'string' && firstPhoto.trim()) {
          setStagedAttachments((prev) => [
            ...prev,
            {
              type: 'image',
              url: firstPhoto.trim(),
              name: `Order #${job.id} Photo`,
            },
          ]);
        }
      }
    }

    toast.success(`Inserted Order #${job.id} summary into chat composer`);
  };

  // Simulate Inbound Reply (for testing live notification & sound on localhost)
  const handleSimulateInboundReply = async () => {
    if (!activeConversation) return;
    const sampleReplies = [
      'Thank you! Could the rider please leave it with the condo juristic office?',
      'Got it! Here is my location pin and phone number. See you at 3 PM!',
      'สวัสดีค่ะ วันนี้ส่งซักอบพับ 1 ถุง และสูทซักแห้ง 2 ชุดนะคะ มารับได้เลยค่ะ',
      'Payment transferred via QR PromptPay! Thank you so much 🙏',
    ];
    const randomReply = sampleReplies[Math.floor(Math.random() * sampleReplies.length)];

    const res = await recordInboundSocialMessageAction({
      channel: activeConversation.channel,
      externalContactId: activeConversation.externalContactId,
      contactName: activeConversation.contactName,
      text: randomReply,
      customerId: activeConversation.customerId,
    });

    if (res.success) {
      playNotificationChime();
      if (res.conversation) {
        const savedConv = res.conversation;
        setConversations((prev) => [savedConv, ...prev.filter((c) => c.id !== savedConv.id)]);
      }
      if (res.message) {
        const savedMsg = res.message;
        setMessages((prev) => [...prev.filter((m) => m.id !== savedMsg.id), savedMsg]);
      }
      toast.success(`💬 Live message received from ${activeConversation.contactName}`);
    }
  };

  // Sync LINE OA Followers
  const handleSyncLineFollowers = async () => {
    try {
      setSyncingLine(true);
      const res = await syncLineOaFollowersAction(500);
      if (res.success) {
        toast.success(
          res.syncedCount > 0
            ? `Synced ${res.syncedCount} new LINE OA followers (${res.linkedCustomerCount} newly linked to CRM)`
            : `All ${res.contacts.length.toLocaleString()} LINE OA contacts are already synced & up to date!`
        );
        await loadInbox(true);
      } else {
        toast.error(res.error || 'Could not sync LINE followers');
      }
    } catch (e: any) {
      toast.error('LINE sync error: ' + e.message);
    } finally {
      setSyncingLine(false);
    }
  };

  // Link Conversation to CRM Customer (optimistic single-row patch — instant UI update)
  const handleLinkCustomer = async (customer: any) => {
    if (!activeConversation) return;
    const prevConv = activeConversation;
    const targetConvId = activeConversation.id;

    // 1. Immediately update UI optimistically so Customer 360° reflects the link in 0ms
    setIsLinkCustomerOpen(false);
    setConfirmingUnlink(false);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConvId
          ? {
              ...c,
              customerId: customer.id,
              customerName: customer.name || c.customerName,
              customerMemberId: customer.memberId ?? c.customerMemberId,
              customerWalletBalance: customer.creditBalance ?? c.customerWalletBalance,
              contactPhone: c.contactPhone || customer.phone || c.contactPhone,
              tags: (c.tags || []).filter((t) => t !== 'crm_unlinked'),
            }
          : c
      )
    );

    const res = await updateSocialConversationAction({
      conversationId: targetConvId,
      customerId: customer.id,
    });
    if (res.success) {
      if (res.conversation) {
        setConversations((prev) =>
          prev.map((c) => (c.id === targetConvId ? res.conversation! : c))
        );
      } else if (res.conversations) {
        setConversations(res.conversations);
      }
      toast.success(`Linked conversation to CRM customer: ${customer.name}`);
    } else {
      // Roll back optimistic patch if server rejected
      setConversations((prev) =>
        prev.map((c) => (c.id === targetConvId ? prevConv : c))
      );
      toast.error(res.error || 'Failed to link customer');
    }
  };

  // Unlink Conversation from CRM Customer
  const handleUnlinkCustomer = async () => {
    if (!activeConversation) return;
    const prevConv = activeConversation;
    const targetConvId = activeConversation.id;

    setIsLinkCustomerOpen(false);
    setConfirmingUnlink(false);
    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetConvId
          ? {
              ...c,
              customerId: null,
              customerName: null,
              customerMemberId: null,
              customerWalletBalance: 0,
              tags: Array.from(new Set([...(c.tags || []), 'crm_unlinked'])),
            }
          : c
      )
    );

    const res = await updateSocialConversationAction({
      conversationId: targetConvId,
      customerId: null,
    });
    if (res.success) {
      if (res.conversation) {
        setConversations((prev) =>
          prev.map((c) => (c.id === targetConvId ? res.conversation! : c))
        );
      } else if (res.conversations) {
        setConversations(res.conversations);
      }
      toast.success('ปลดลิงก์ลูกค้า CRM เรียบร้อยแล้ว');
    } else {
      setConversations((prev) =>
        prev.map((c) => (c.id === targetConvId ? prevConv : c))
      );
      toast.error(res.error || 'Failed to unlink customer');
    }
  };

  // Toggle Conversation Status (Open vs Resolved)
  const handleToggleResolved = async () => {
    if (!activeConversation) return;
    const prevConv = activeConversation;
    const targetConvId = activeConversation.id;
    const nextStatus = activeConversation.status === 'resolved' ? 'open' : 'resolved';

    setConversations((prev) =>
      prev.map((c) => (c.id === targetConvId ? { ...c, status: nextStatus } : c))
    );

    const res = await updateSocialConversationAction({
      conversationId: targetConvId,
      status: nextStatus,
    });
    if (res.success) {
      if (res.conversation) {
        setConversations((prev) =>
          prev.map((c) => (c.id === targetConvId ? res.conversation! : c))
        );
      } else if (res.conversations) {
        setConversations(res.conversations);
      }
      toast.success(`Marked conversation as ${nextStatus.toUpperCase()}`);
    } else {
      setConversations((prev) =>
        prev.map((c) => (c.id === targetConvId ? prevConv : c))
      );
      toast.error(res.error || 'Failed to update status');
    }
  };

  // Delete Conversation
  const handleDeleteConversation = async (convId: string) => {
    if (!window.confirm('Delete this conversation thread and its history?')) return;
    const res = await deleteSocialConversationAction(convId);
    if (res.success) {
      setConversations(res.conversations || []);
      setMessages(res.messages || []);
      if (selectedConvId === convId) {
        setSelectedConvId(null);
      }
      toast.success('Conversation deleted');
    }
  };

  // Poll WhatsApp QR Status every 2s while Settings dialog is open
  useEffect(() => {
    if (!isSettingsOpen) return;
    let cancelled = false;
    const checkQr = async () => {
      try {
        const res = await getWhatsAppQrStatusAction();
        if (!cancelled && res.success && res.state) {
          setWaQrState((prev) => {
            if (prev?.status !== 'connected' && res.state.status === 'connected') {
              toast.success(`WhatsApp Linked Successfully: ${res.state.connectedName || ''} (${res.state.connectedPhone || ''})`);
              checkChannelsLiveStatusAction().then((h) => {
                if (h?.success) setLiveStatuses(h.statuses);
              }).catch(() => {});
            }
            return res.state;
          });
        }
      } catch {}
    };
    checkQr();
    const timer = setInterval(checkQr, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isSettingsOpen]);

  // Auto-poll WhatsApp QR status outside Settings modal while connecting (or lightly every 45s to stay fresh across deploys)
  useEffect(() => {
    if (isSettingsOpen) return;
    let cancelled = false;
    const isConnecting = !waQrState || waQrState.status === 'connecting';
    const intervalMs = isConnecting ? 3000 : 45_000;
    const timer = setInterval(async () => {
      try {
        const res = await getWhatsAppQrStatusAction();
        if (!cancelled && res?.success && res.state) {
          setWaQrState(res.state);
        }
      } catch {}
    }, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isSettingsOpen, waQrState?.status]);

  const handleStartWhatsAppQr = async (resetAuth = false) => {
    try {
      setLoadingWaQr(true);
      const res = await startWhatsAppQrPairingAction(resetAuth);
      if (res.success && res.state) {
        setWaQrState(res.state);
        if (res.state.status === 'connected') {
          toast.success(`Connected to WhatsApp (${res.state.connectedPhone || ''})`);
        } else {
          toast.info('Generating WhatsApp QR Code... Scan with your phone in a moment!');
        }
      }
    } catch (e: any) {
      toast.error('Failed to start WhatsApp QR: ' + e.message);
    } finally {
      setLoadingWaQr(false);
    }
  };

  const handleDisconnectWhatsAppQr = async () => {
    if (!window.confirm('Disconnect current WhatsApp linked device?')) return;
    try {
      setLoadingWaQr(true);
      const res = await disconnectWhatsAppQrAction();
      if (res.success && res.state) {
        setWaQrState(res.state);
        toast.success('WhatsApp device disconnected');
        const healthRes = await checkChannelsLiveStatusAction().catch(() => null);
        if (healthRes?.success) setLiveStatuses(healthRes.statuses);
      }
    } catch (e: any) {
      toast.error('Disconnect failed: ' + e.message);
    } finally {
      setLoadingWaQr(false);
    }
  };

  // Save Channel Config
  const handleSaveConfig = async () => {
    if (!config) return;
    try {
      setSavingSettings(true);
      const res = await saveSocialChannelConfigAction(config);
      if (res.success) {
        toast.success('Omnichannel live settings saved!');
        setIsSettingsOpen(false);
        const healthRes = await checkChannelsLiveStatusAction().catch(() => null);
        if (healthRes?.success) setLiveStatuses(healthRes.statuses);
      } else {
        toast.error(res.error || 'Failed to save settings');
      }
    } finally {
      setSavingSettings(false);
    }
  };

  // Live preview of formatted WhatsApp E.164 in the modal
  const liveFormattedWaPhone = useMemo(() => {
    return formatPhoneForWhatsApp(waPhoneInput, waCountryCode);
  }, [waPhoneInput, waCountryCode]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden p-2.5 sm:p-3 gap-2.5 w-full">
      {/* Hidden File Input for Native Photo/Video/Document Upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.pdf,.doc,.docx"
        multiple
        className="hidden"
        onChange={async (e) => {
          const files = Array.from(e.target.files || []);
          for (const f of files) {
            await uploadFileToChat(f);
          }
          e.target.value = '';
        }}
      />

      {/* ================================================================ */}
      {/* 1. SLEEK COMPACT OMNICHANNEL TOOLBAR & CHANNEL TABS              */}
      {/* ================================================================ */}
      <div className="bg-white border border-slate-200/90 rounded-2xl px-3.5 py-2.5 shadow-2xs space-y-2 shrink-0">
        {/* Top Row: Brand Title + Live Dot + Quick Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <MessageSquare size={16} />
            </div>
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <h1 className="text-sm sm:text-base font-black tracking-tight text-slate-900">
                Omnichannel Live Chat
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  liveConnected
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-700 border-amber-200'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    liveConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                  }`}
                />
                <span>LIVE{lastLiveSyncAt ? ` • ${lastLiveSyncAt}` : ''}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setIsSettingsOpen(true);
                  if (!waQrState || waQrState.status === 'disconnected') {
                    handleStartWhatsAppQr(false);
                  }
                }}
                className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-0.5 rounded-full border cursor-pointer transition-colors ${
                  waQrState?.status === 'connected'
                    ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                    : !waQrState || waQrState.status === 'connecting'
                      ? 'bg-sky-50 hover:bg-sky-100 text-sky-800 border-sky-200'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300 animate-pulse'
                }`}
                title={
                  waQrState?.status === 'connected'
                    ? 'Dual-Sync Active: WhatsApp Mobile App, WhatsApp Web & Omnichannel Hub are 100% synced in real time'
                    : !waQrState || waQrState.status === 'connecting'
                      ? 'Reconnecting saved WhatsApp QR session automatically...'
                      : 'Click to scan QR so replies sent from external WhatsApp Web or Mobile App sync into this hub'
                }
              >
                <QrCode
                  size={11}
                  className={
                    waQrState?.status === 'connected'
                      ? 'text-[#25D366]'
                      : !waQrState || waQrState.status === 'connecting'
                        ? 'text-sky-600 animate-pulse'
                        : 'text-amber-600'
                  }
                />
                <span>
                  {waQrState?.status === 'connected'
                    ? `WA Dual-Sync (${waQrState.connectedPhone || 'Linked'})`
                    : !waQrState || waQrState.status === 'connecting'
                      ? 'กำลังเชื่อมต่อ WA QR...'
                      : '⚠️ Link WA QR (ซิงค์ข้อความที่ตอบจาก WA Web/มือถือ)'}
                </span>
              </button>
            </div>
          </div>

          {/* Right Action Controls */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsAiSettingsOpen(true)}
              className={`h-8 px-2.5 font-bold text-xs rounded-xl gap-1.5 cursor-pointer border transition-colors ${
                aiConfig.enabled && aiConfig.mode === 'auto_reply'
                  ? 'bg-violet-600 hover:bg-violet-700 text-white border-violet-600 shadow-2xs'
                  : aiConfig.enabled && aiConfig.mode === 'after_hours_only'
                  ? 'bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border-indigo-300'
                  : 'bg-violet-50/70 hover:bg-violet-100 text-violet-800 border-violet-200'
              }`}
              title="Configure AI Customer Responder (Draft, Full Auto-Reply, After-Hours, Smart Handoff)"
            >
              <Sparkles size={12} />
              <span className="hidden sm:inline">
                {aiConfig.enabled && aiConfig.mode === 'auto_reply'
                  ? 'AI Auto: ON'
                  : aiConfig.enabled && aiConfig.mode === 'after_hours_only'
                  ? aiIsAfterHoursNow
                    ? 'AI After-Hrs: ON'
                    : 'AI: After-Hrs'
                  : 'AI Reply'}
              </span>
            </Button>

            <Button
              size="sm"
              onClick={() => setIsNewWhatsAppOpen(true)}
              className="h-8 px-3 bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-black text-xs rounded-xl shadow-2xs gap-1.5 cursor-pointer"
            >
              <Phone size={12} className="fill-slate-950" />
              <span>+ WhatsApp</span>
            </Button>

            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsNewSocialOpen(true)}
              className="h-8 px-2.5 bg-white hover:bg-slate-50 border-slate-200 text-slate-700 font-bold text-xs rounded-xl gap-1 cursor-pointer"
            >
              <Plus size={13} />
              <span className="hidden sm:inline">Social Chat</span>
            </Button>

            <Button
              size="sm"
              variant="outline"
              onClick={handleSyncLineFollowers}
              disabled={syncingLine}
              className="h-8 px-2.5 bg-emerald-50/70 hover:bg-emerald-100 border-emerald-200 text-emerald-800 font-bold text-xs rounded-xl gap-1.5 cursor-pointer"
              title="Sync followers & live messages from LINE Official Account"
            >
              <RefreshCw size={12} className={syncingLine ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">Sync LINE</span>
            </Button>

            {/* Chat Font Size Switcher (S / M / L / XL) */}
            <div
              className="inline-flex items-center gap-0.5 h-8 px-1 bg-slate-100 border border-slate-200 rounded-xl"
              title="Adjust Chat Font Size"
            >
              <Type size={11} className="text-slate-500 mx-1 shrink-0" />
              {(['sm', 'md', 'lg', 'xl'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => handleChangeChatFontSize(sz)}
                  className={`px-1.5 py-0.5 rounded-lg text-[10px] font-black uppercase transition-all cursor-pointer ${
                    chatFontSize === sz
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                  }`}
                >
                  {sz === 'sm' ? 'S' : sz === 'md' ? 'M' : sz === 'lg' ? 'L' : 'XL'}
                </button>
              ))}
            </div>

            <Button
              size="sm"
              variant="outline"
              onClick={() => setSoundEnabled(!soundEnabled)}
              className="h-8 w-8 p-0 bg-white hover:bg-slate-50 border-slate-200 text-slate-700 rounded-xl cursor-pointer"
              title={soundEnabled ? 'Notification Sound ON' : 'Notification Sound Muted'}
            >
              {soundEnabled ? (
                <Volume2 size={13} className="text-emerald-600" />
              ) : (
                <VolumeX size={13} className="text-slate-400" />
              )}
            </Button>

            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsSettingsOpen(true)}
              className="h-8 px-2.5 bg-white hover:bg-slate-50 border-slate-200 text-slate-700 font-bold text-xs rounded-xl gap-1.5 cursor-pointer"
              title="Configure Live API Keys, WhatsApp Bridge & Webhooks"
            >
              <Settings size={13} />
              <span className="hidden md:inline">Channels</span>
            </Button>
          </div>
        </div>

        {/* Channel Filter Strip */}
        <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-slate-100">
          <div className="flex items-center gap-1 overflow-x-auto custom-scrollbar py-0.5">
            {(
              [
                {
                  key: 'all',
                  label: 'All',
                  count: stats.byChannel.all,
                  unread: stats.unreadByChannel.all,
                  dot: 'bg-slate-500',
                },
                {
                  key: 'whatsapp',
                  label: 'WhatsApp',
                  count: stats.byChannel.whatsapp,
                  unread: stats.unreadByChannel.whatsapp,
                  dot: 'bg-[#25D366]',
                },
                {
                  key: 'line',
                  label: 'LINE OA',
                  count: stats.byChannel.line,
                  unread: stats.unreadByChannel.line,
                  dot: 'bg-[#06C755]',
                },
                {
                  key: 'email',
                  label: 'Mail (Gmail)',
                  count: stats.byChannel.email,
                  unread: stats.unreadByChannel.email,
                  dot: 'bg-[#EA4335]',
                },
                {
                  key: 'facebook',
                  label: 'Messenger',
                  count: stats.byChannel.facebook,
                  unread: stats.unreadByChannel.facebook,
                  dot: 'bg-[#0084FF]',
                },
                {
                  key: 'instagram',
                  label: 'Instagram',
                  count: stats.byChannel.instagram,
                  unread: stats.unreadByChannel.instagram,
                  dot: 'bg-pink-500',
                },
                {
                  key: 'telegram',
                  label: 'Telegram',
                  count: stats.byChannel.telegram,
                  unread: stats.unreadByChannel.telegram,
                  dot: 'bg-[#229ED9]',
                },
              ] as const
            ).map((tab) => {
              const isActive = channelFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setChannelFilter(tab.key as any)}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap border ${
                    isActive
                      ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                      : 'bg-slate-50/80 text-slate-600 border-slate-200/80 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${tab.dot}`} />
                  <span>{tab.label}</span>
                  <span
                    className={`text-[10px] font-extrabold ${
                      isActive ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                  {tab.unread > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-black">
                      {tab.unread}
                    </span>
                  )}
                </button>
              );
            })}
            {channelFilter === 'email' && (
              <button
                type="button"
                disabled={syncingGmail}
                onClick={async () => {
                  setSyncingGmail(true);
                  try {
                    const res = await syncGmailInboxAction({ limit: 30 });
                    if (res.ok) {
                      toast.success(`ซิงค์ Gmail สำเร็จ (ดึงอีเมลใหม่ ${res.imported} ฉบับ)`);
                      await syncLiveInboxNow(true);
                    } else {
                      if ((res.error || '').toLowerCase().includes('not configured')) {
                        setIsSettingsOpen(true);
                      }
                      toast.error(res.error || 'ซิงค์ Gmail ไม่สำเร็จ');
                    }
                  } finally {
                    setSyncingGmail(false);
                  }
                }}
                className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer shrink-0 whitespace-nowrap"
              >
                {syncingGmail ? '⏳ Syncing...' : '🔄 Sync Gmail'}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => syncLiveInboxNow(true)}
            className="hidden sm:inline-flex items-center gap-1 text-[10px] font-bold text-slate-500 hover:text-emerald-700 px-2 py-1 rounded-lg hover:bg-emerald-50 transition-colors cursor-pointer shrink-0"
            title="Force full sync now (including Telegram & LINE OA)"
          >
            <RefreshCw size={11} />
            <span>Sync Now</span>
          </button>
        </div>
      </div>

      {/* ================================================================ */}
      {/* 2. UNIFIED FULL-VIEWPORT 3-PANE OMNICHANNEL WORKSPACE            */}
      {/* ================================================================ */}
      <div className="flex-1 bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden grid grid-cols-1 lg:grid-cols-12 h-[calc(100vh-145px)] min-h-[620px]">
        {/* -------------------------------------------------------------- */}
        {/* LEFT COLUMN (3 cols): CONVERSATION LIST                        */}
        {/* -------------------------------------------------------------- */}
        <div className="lg:col-span-4 xl:col-span-3 lg:border-r border-slate-200/80 flex flex-col overflow-hidden h-full">
          {/* Search & Status Tabs */}
          <div className="p-2.5 border-b border-slate-100 space-y-2 bg-slate-50/60 shrink-0">
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, phone, or chat message..."
                className={`pl-8 ${isSearchingMessages && searchQuery ? 'pr-12' : 'pr-7'} h-8.5 text-xs bg-white border-slate-200/90 rounded-xl shadow-2xs`}
              />
              {isSearchingMessages && (
                <RefreshCw
                  size={12}
                  className={`animate-spin text-emerald-600 absolute top-1/2 -translate-y-1/2 ${
                    searchQuery ? 'right-7' : 'right-2.5'
                  }`}
                />
              )}
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            {/* Clean Unclipped Status Filter Tabs */}
            <div className="grid grid-cols-4 gap-1 p-0.5 bg-slate-200/60 rounded-xl">
              {(() => {
                const activeChannelUnread =
                  channelFilter === 'all'
                    ? stats.unreadTotal
                    : stats.unreadByChannel[channelFilter] || 0;
                return (
                  [
                    { id: 'all', label: 'All', badge: 0 },
                    { id: 'unread', label: 'Unread', badge: activeChannelUnread },
                    { id: 'open', label: 'Open', badge: 0 },
                    { id: 'resolved', label: 'Done', badge: 0 },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStatusFilter(st.id)}
                    className={`py-1.5 px-1 rounded-lg text-[10px] font-extrabold transition-all cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                      statusFilter === st.id
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                    }`}
                  >
                    <span>{st.label}</span>
                    {st.badge > 0 && (
                      <span
                        className={`px-1 py-0 rounded-full text-[9px] font-black leading-tight ${
                          statusFilter === st.id
                            ? 'bg-rose-500 text-white'
                            : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        {st.badge > 999 ? '999+' : st.badge}
                      </span>
                    )}
                  </button>
                ));
              })()}
            </div>

            {/* Dedicated Unread Clear Bar (never crowds filter tabs!) */}
            {(() => {
              const channelUnreadCount =
                channelFilter === 'all'
                  ? stats.unreadTotal
                  : stats.unreadByChannel[channelFilter] || 0;
              if (channelUnreadCount === 0) return null;
              const chName =
                channelFilter === 'all'
                  ? 'All Channels'
                  : SOCIAL_CHANNEL_META[channelFilter]?.shortLabel || channelFilter;
              return (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-50/80 border border-emerald-200/80">
                  <span className="text-[10px] font-bold text-emerald-900 truncate">
                    {channelUnreadCount.toLocaleString()} unread in {chName}
                  </span>
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    disabled={markingAllRead}
                    title="Clear all unread badges in this channel"
                    className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black cursor-pointer transition-colors"
                  >
                    <CheckCheck size={11} />
                    <span>{markingAllRead ? 'Clearing...' : 'Clear All'}</span>
                  </button>
                </div>
              );
            })()}
          </div>

          {/* Conversations Scroll List (Windowed + Memoized for 0ms typing & instant render) */}
          <div
            onScroll={handleSidebarScroll}
            className="flex-1 overflow-y-auto divide-y divide-slate-100 custom-scrollbar"
          >
            {loading && conversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400 space-y-2">
                <RefreshCw size={20} className="animate-spin mx-auto text-emerald-600" />
                <p>Connecting to live social channels...</p>
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                  <MessageCircle size={24} />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-extrabold text-slate-700">No conversations found</p>
                  <p className="text-[11px] text-slate-400">
                    Start a new WhatsApp chat or sync your LINE OA followers.
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => setIsNewWhatsAppOpen(true)}
                  className="h-8 px-3 bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-black text-[11px] rounded-xl gap-1.5"
                >
                  <Phone size={12} />
                  <span>+ Start WhatsApp Chat</span>
                </Button>
              </div>
            ) : (
              <>
                {memoizedConversationRows}
                {visibleConvCount < filteredConversations.length && (
                  <div className="p-3 text-center bg-slate-50/70">
                    <button
                      type="button"
                      onClick={() =>
                        setVisibleConvCount((prev) =>
                          Math.min(prev + 100, filteredConversations.length)
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-bold text-slate-700 shadow-2xs transition-colors"
                    >
                      Load more ({filteredConversations.length - visibleConvCount} remaining)
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* -------------------------------------------------------------- */}
        {/* CENTER COLUMN (6 cols): LIVE NATIVE CHAT CONSOLE                */}
        {/* -------------------------------------------------------------- */}
        <div
          className={`${
            showRightPanel && activeConversation
              ? 'lg:col-span-5 xl:col-span-6 lg:border-r border-slate-200/80'
              : 'lg:col-span-8 xl:col-span-9'
          } flex flex-col overflow-hidden h-full`}
        >
          {!activeConversation ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-5 bg-gradient-to-b from-slate-50/40 via-white to-emerald-50/20">
              <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-100 to-teal-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shadow-xs">
                <MessageSquare size={30} />
              </div>
              <div className="space-y-1.5 max-w-md">
                <h3 className="text-base font-black text-slate-900">
                  Select a Conversation or Start a New Chat
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Pick any customer thread on the left to reply live, inspect their CRM profile &amp; active laundry orders, or start a new WhatsApp / LINE OA chat below.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2.5 w-full max-w-md pt-1">
                <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 shadow-2xs">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">WhatsApp</div>
                  <div className="text-lg font-black text-slate-900 mt-0.5">{stats.byChannel.whatsapp}</div>
                  <div className="text-[10px] font-semibold text-emerald-600">
                    {stats.unreadByChannel.whatsapp} unread
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 shadow-2xs">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">LINE OA</div>
                  <div className="text-lg font-black text-slate-900 mt-0.5">{stats.byChannel.line}</div>
                  <div className="text-[10px] font-semibold text-emerald-600">
                    {stats.unreadByChannel.line} unread
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 shadow-2xs">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Total Unread</div>
                  <div className="text-lg font-black text-rose-600 mt-0.5">{stats.unreadTotal}</div>
                  <div className="text-[10px] font-semibold text-slate-400">Across all apps</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <Button
                  size="sm"
                  onClick={() => setIsNewWhatsAppOpen(true)}
                  className="h-9 px-4 bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-black text-xs rounded-xl gap-2 cursor-pointer shadow-xs"
                >
                  <Phone size={14} />
                  <span>+ Start New WhatsApp Chat</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setIsNewSocialOpen(true)}
                  className="h-9 px-4 text-xs font-bold rounded-xl gap-1.5 cursor-pointer bg-white"
                >
                  <Plus size={14} />
                  <span>+ New LINE / Social Chat</span>
                </Button>
              </div>
            </div>
          ) : (
            <>
              {/* Active Chat Header — Clean Single-Row Toolbar */}
              <div className="px-3.5 py-2.5 border-b border-slate-200/80 bg-white flex items-center justify-between gap-2 shrink-0">
                {/* Left: Avatar + Contact Info */}
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="relative shrink-0">
                    {activeConversation.contactAvatar ? (
                      <img
                        src={activeConversation.contactAvatar}
                        alt={activeConversation.contactName}
                        className="w-9 h-9 rounded-full object-cover border border-slate-200 shadow-2xs"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-slate-900 text-white font-black text-xs flex items-center justify-center shadow-2xs">
                        {(activeConversation.contactName || 'C').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <span
                      className="w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white absolute -bottom-0.5 -right-0.5"
                      title="Live Channel Active"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h3 className={`${fontScale.headerTitle} font-black text-slate-900 truncate max-w-[180px] sm:max-w-[260px]`}>
                        {linkedCustomer?.name &&
                        /^[+\d][\d\s-]{5,}$/.test((activeConversation.contactName || '').trim())
                          ? linkedCustomer.name
                          : activeConversation.contactName}
                      </h3>
                      <span
                        className={`text-[9px] font-black px-2 py-0.5 rounded-full shrink-0 ${
                          getChannelColorClasses(activeConversation.channel).badge
                        }`}
                      >
                        {SOCIAL_CHANNEL_META[activeConversation.channel].shortLabel}
                      </span>
                      {activeConversation.channel === 'line' &&
                        /^[CR][0-9a-f]{32}$/i.test(activeConversation.externalContactId || '') && (
                          <span className="text-[9px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 shrink-0">
                            👥 LINE Group
                          </span>
                        )}
                      {(activeConversation.customerMemberId || linkedCustomer?.memberId) && (
                        <span className="font-mono text-[10px] bg-indigo-50 text-indigo-700 border border-indigo-200/70 px-1.5 py-0.2 rounded-md font-bold shrink-0">
                          #{activeConversation.customerMemberId || linkedCustomer?.memberId}
                        </span>
                      )}
                      {liveStatuses?.[activeConversation.channel] && (
                        <span className="hidden xl:inline-flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 shrink-0">
                          <Radio size={9} className="text-emerald-600 animate-pulse" />
                          <span>{liveStatuses[activeConversation.channel].modeLabel}</span>
                        </span>
                      )}
                    </div>

                    <div className={`flex items-center gap-2.5 ${fontScale.headerMeta} text-slate-500 mt-0.5 truncate`}>
                      {(() => {
                        const headerPhone =
                          getDisplayPhone(activeConversation.contactPhone) ||
                          getDisplayPhone(linkedCustomer?.phone) ||
                          (activeConversation.channel === 'whatsapp' &&
                          !isWhatsAppNonPhoneId(activeConversation.externalContactId)
                            ? getDisplayPhone(`+${activeConversation.externalContactId}`)
                            : '');
                        if (!headerPhone) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(headerPhone);
                              toast.success(`Copied ${headerPhone}`);
                            }}
                            className="inline-flex items-center gap-1 text-emerald-700 font-bold hover:underline cursor-pointer shrink-0"
                            title="Click to copy phone number"
                          >
                            <Phone size={10} />
                            <span>{headerPhone}</span>
                            <Copy size={9} />
                          </button>
                        );
                      })()}
                      {activeConversation.channel === 'whatsapp' &&
                        isWhatsAppNonPhoneId(activeConversation.externalContactId) && (
                          <button
                            type="button"
                            onClick={() => {
                              const copyVal =
                                activeConversation.contactHandle?.startsWith('@')
                                  ? activeConversation.contactHandle
                                  : activeConversation.externalContactId;
                              navigator.clipboard.writeText(copyVal);
                              toast.success(`Copied ${copyVal}`);
                            }}
                            className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/80 hover:bg-emerald-100 cursor-pointer shrink-0"
                            title="WhatsApp Username / ID (ซ่อนเบอร์โทร) — คลิกเพื่อคัดลอก"
                          >
                            <span>
                              {activeConversation.contactHandle?.startsWith('@')
                                ? activeConversation.contactHandle
                                : `WA ID: ${activeConversation.externalContactId.slice(0, 14)}…`}
                            </span>
                            <Copy size={9} />
                          </button>
                        )}
                      {activeConversation.channel === 'line' && (
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(activeConversation.externalContactId);
                            toast.success('Copied LINE ID');
                          }}
                          className="text-[10px] text-slate-400 hover:text-slate-700 font-mono truncate cursor-pointer"
                          title="Click to copy LINE User ID"
                        >
                          UID: {activeConversation.externalContactId.slice(0, 10)}…
                        </button>
                      )}
                      {activeConversation.lastReadByName && (
                        <span
                          className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-sky-50 text-sky-800 border border-sky-200/80 shrink-0"
                          title={
                            activeConversation.lastReadAt
                              ? `Read at ${new Date(activeConversation.lastReadAt).toLocaleString()}`
                              : 'Last read by staff'
                          }
                        >
                          <span>👁️ Read by {activeConversation.lastReadByName}</span>
                          {activeConversation.lastReadAt && (
                            <span className="text-sky-600 font-medium">
                              (
                              {new Date(activeConversation.lastReadAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                              )
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Compact Non-Wrapping Action Toolbar */}
                <div className="flex items-center gap-1 shrink-0">
                  {activeConversation.channel === 'email' && activeEmailBookingDetails && (
                    <>
                      {activeEmailBookingDetails.phone && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            const { phone, custName } = activeEmailBookingDetails;
                            const extracted = extractDialCodeFromInternationalPhone(phone);
                            if (extracted) {
                              setWaCountryCode(extracted.dialCode);
                              setWaCountryCodeInput(`+${extracted.dialCode}`);
                              setWaPhoneInput(extracted.localNumber);
                            } else {
                              setWaCountryCode('66');
                              setWaCountryCodeInput('+66');
                              setWaPhoneInput(phone);
                            }
                            setWaContactName(custName);
                            setWaSelectedCustomerId('');
                            setWaCreateCrmCustomer(false);
                            setWaInitialMessage(
                              `Hello ${custName || 'there'}! 👋 Thank you for your laundry booking with That Laundry Shop. We are confirming your pickup request.`
                            );
                            setIsNewWhatsAppOpen(true);
                          }}
                          className="h-7.5 px-2.5 text-[11px] font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-white rounded-lg gap-1 cursor-pointer whitespace-nowrap shadow-2xs"
                          title={`เปิดแชท WhatsApp หา ${activeEmailBookingDetails.phone}`}
                        >
                          <span>💬 ทัก WA</span>
                        </Button>
                      )}
                      {onCreateOrderFromCalculator && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={async () => {
                            const { phone, custName, addr, room } = activeEmailBookingDetails;
                            const fullPickupName = [addr, room ? `(Room ${room})` : '']
                              .filter(Boolean)
                              .join(' ');
                            let resolvedCustomer = linkedCustomer || undefined;
                            if (!resolvedCustomer) {
                              const crmRes = await ensureCustomerForBookingAction({
                                conversationId: activeConversation.id,
                                name: custName,
                                phone,
                                email: activeConversation.externalContactId.includes('@')
                                  ? activeConversation.externalContactId
                                  : undefined,
                                address: addr,
                                room,
                                branchId: activeMiniShop?.id || null,
                              });
                              if (crmRes.success && crmRes.customer) {
                                resolvedCustomer = crmRes.customer;
                                toast.success(
                                  crmRes.created
                                    ? `สร้างโปรไฟล์ลูกค้าใหม่ใน CRM แล้ว (${crmRes.customer.name})`
                                    : `พบลูกค้าเดิมใน CRM แล้ว — ผูกให้อัตโนมัติ (${crmRes.customer.name})`
                                );
                                setConversations((prev) =>
                                  prev.map((c) =>
                                    c.id === activeConversation.id
                                      ? {
                                          ...c,
                                          customerId: crmRes.customer.id,
                                          customerName: crmRes.customer.name,
                                        }
                                      : c
                                  )
                                );
                              }
                            }
                            onCreateOrderFromCalculator({
                              branchId: activeMiniShop?.id,
                              isPickup: true,
                              isDelivery: true,
                              isVip: Boolean(resolvedCustomer?.isVIP),
                              pickupLoc: fullPickupName
                                ? { name: fullPickupName, address: fullPickupName, coords: { lat: 0, lng: 0 } }
                                : null,
                              deliveryLoc: fullPickupName
                                ? { name: fullPickupName, address: fullPickupName, coords: { lat: 0, lng: 0 } }
                                : null,
                              isDeliveryDirty: false,
                              pickupDist: 0,
                              deliveryDist: 0,
                              lockedFee: 0,
                              customer: resolvedCustomer,
                              contactName: resolvedCustomer?.name || custName,
                              contactPhone: resolvedCustomer?.phone || phone,
                              contactChannel: phone ? 'whatsapp' : null,
                              customerWhatsappId: phone || undefined,
                            });
                          }}
                          className="h-7.5 px-2.5 text-[11px] font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg gap-1 cursor-pointer whitespace-nowrap shadow-2xs"
                          title="สร้าง/ผูก CRM อัตโนมัติ แล้วเปิดหน้าสร้างใบงานจากเมล Booking นี้"
                        >
                          <span>✨ เปิด Job</span>
                        </Button>
                      )}
                    </>
                  )}
                  {activeConversation.channel === 'line' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openLineOfficialChatCompanion(activeConversation.contactName)}
                      className="h-7.5 px-2.5 text-[11px] font-bold border-emerald-300 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100 rounded-lg gap-1 cursor-pointer whitespace-nowrap"
                      title="Open Official LINE OA Manager (chat.line.biz) Companion Window"
                    >
                      <AppWindow size={12} />
                      <span className="hidden sm:inline">LINE OA Chat</span>
                    </Button>
                  )}

                  {(activeConversation.channel === 'whatsapp' ||
                    Boolean(
                      getDisplayPhone(activeConversation.contactPhone) ||
                        getDisplayPhone(linkedCustomer?.phone)
                    )) && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        openWhatsAppBridgeWindow(
                          getDisplayPhone(activeConversation.contactPhone) ||
                            getDisplayPhone(linkedCustomer?.phone) ||
                            activeConversation.externalContactId,
                          composerText,
                          'companion_popup'
                        )
                      }
                      className="h-7.5 px-2.5 text-[11px] font-bold border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50 rounded-lg gap-1 cursor-pointer whitespace-nowrap"
                      title="Open Docked WhatsApp Web Companion Window"
                    >
                      <Phone size={11} />
                      <span className="hidden md:inline">WhatsApp</span>
                    </Button>
                  )}

                  <Button
                    size="sm"
                    variant="outline"
                    disabled={updatingConvAiMode}
                    onClick={() => {
                      const cur = aiOverrides[activeConversation.id]?.mode || 'inherit';
                      const next: SocialConversationAiMode =
                        cur === 'inherit' ? 'on' : cur === 'on' ? 'paused' : 'inherit';
                      handleUpdateConvAiMode(activeConversation.id, next);
                    }}
                    className={`h-7.5 px-2 text-[11px] font-bold rounded-lg gap-1 cursor-pointer whitespace-nowrap ${
                      aiOverrides[activeConversation.id]?.mode === 'on'
                        ? 'bg-violet-600 text-white border-violet-600 hover:bg-violet-700'
                        : aiOverrides[activeConversation.id]?.mode === 'paused'
                        ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                        : 'border-violet-200 bg-violet-50/60 text-violet-700 hover:bg-violet-100'
                    }`}
                    title="Click to cycle per-chat AI Auto-Reply: Default → Force ON → Paused"
                  >
                    <Bot size={12} />
                    <span className="hidden xl:inline">
                      {aiOverrides[activeConversation.id]?.mode === 'on'
                        ? 'AI: ON'
                        : aiOverrides[activeConversation.id]?.mode === 'paused'
                        ? 'AI: Paused'
                        : aiConfig.enabled && aiConfig.mode !== 'draft_only'
                        ? 'AI: Auto'
                        : 'AI: Draft'}
                    </span>
                  </Button>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleSimulateInboundReply}
                    className="h-7.5 px-2 text-[11px] font-bold border-slate-200 text-slate-600 hover:bg-slate-100 rounded-lg gap-1 cursor-pointer whitespace-nowrap"
                    title="Simulate incoming customer message"
                  >
                    <Zap size={12} className="text-amber-500" />
                    <span className="hidden 2xl:inline">Test Reply</span>
                  </Button>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleToggleResolved}
                    className={`h-7.5 px-2.5 text-[11px] font-bold rounded-lg gap-1 cursor-pointer whitespace-nowrap ${
                      activeConversation.status === 'resolved'
                        ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <CheckCircle2 size={12} />
                    <span className="hidden sm:inline">
                      {activeConversation.status === 'resolved' ? 'Resolved' : 'Resolve'}
                    </span>
                  </Button>

                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleDeleteConversation(activeConversation.id)}
                    className="h-7.5 w-7.5 p-0 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                    title="Delete conversation"
                  >
                    <Trash2 size={13} />
                  </Button>

                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowRightPanel(!showRightPanel)}
                    className="h-7.5 w-7.5 p-0 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg hidden lg:flex items-center justify-center cursor-pointer"
                    title="Toggle Customer 360° & Orders Sidebar"
                  >
                    <ChevronRight
                      size={15}
                      className={`transition-transform ${showRightPanel ? '' : 'rotate-180'}`}
                    />
                  </Button>
                </div>
              </div>

              {/* Chat Messages Timeline */}
              <div
                className={`flex-1 overflow-y-auto px-4 py-3.5 space-y-3 custom-scrollbar ${
                  activeConversation.channel === 'whatsapp'
                    ? 'bg-[#f4f1ea]'
                    : activeConversation.channel === 'line'
                    ? 'bg-gradient-to-b from-[#eef3f9] to-[#f5f7fb]'
                    : 'bg-slate-50/80'
                }`}
              >
                {activeMessages.length === 0 ? (
                  loadingThreadId === activeConversation.id ? (
                    <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-500 space-y-2.5 max-w-md mx-auto">
                      <RefreshCw size={22} className="animate-spin text-emerald-600" />
                      <p className="text-xs font-bold text-slate-600">
                        Loading chat history with {activeConversation.contactName}...
                      </p>
                    </div>
                  ) : (
                  <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-500 space-y-3 max-w-md mx-auto">
                    <div className="w-12 h-12 rounded-2xl bg-white shadow-2xs border border-slate-200/80 flex items-center justify-center text-slate-400">
                      <MessageCircle size={24} />
                    </div>
                    <p className="text-xs font-bold text-slate-700">
                      No messages recorded in this thread yet with {activeConversation.contactName}.
                    </p>
                    {activeConversation.channel === 'line' ? (
                      <div className="p-3.5 rounded-xl bg-white border border-slate-200/90 shadow-2xs text-left space-y-2 text-[11px] text-slate-600">
                        <p className="font-bold text-slate-800">
                          💡 Looking for older chat.line.biz messages?
                        </p>
                        <p className="leading-relaxed">
                          All <strong>new customer messages</strong>, <strong>replies sent from this hub</strong>, and <strong>LINE Delivery Notifications</strong> sync here live in real time. To view historical messages typed manually inside LINE&apos;s web console prior to webhook activation, open the docked companion below:
                        </p>
                        <div className="pt-1">
                          <Button
                            size="sm"
                            type="button"
                            onClick={() => openLineOfficialChatCompanion(activeConversation.contactName)}
                            className="h-8 px-3 bg-[#06C755] hover:bg-[#05b34c] text-white font-black text-[11px] rounded-lg gap-1.5 cursor-pointer"
                          >
                            <AppWindow size={13} />
                            <span>Open Official LINE OA Companion</span>
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">
                        Send a greeting, photo, or quick laundry template below to start chatting!
                      </p>
                    )}
                  </div>
                  )
                ) : (
                  memoizedMessageBubbles
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Compact Quick Laundry Templates Strip (no ugly horizontal scrollbar!) */}
              {showTemplatesBar && activeConversation.channel !== 'email' && (
                <div className="px-3.5 py-1.5 bg-slate-50/95 border-t border-slate-200/80 flex items-center gap-2 shrink-0">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1 shrink-0">
                    <Sparkles size={11} className="text-amber-500" />
                    <span className="hidden sm:inline">Templates</span>
                  </span>

                  <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 flex-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {quickTemplates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleApplyTemplate(tpl)}
                        className="px-2.5 py-1 rounded-full bg-white hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200/90 hover:border-emerald-300 text-[10px] font-bold text-slate-700 shrink-0 transition-all cursor-pointer shadow-2xs whitespace-nowrap inline-flex items-center gap-1"
                        title={tpl.shortcut ? `Type /${tpl.shortcut} or click to insert` : tpl.title}
                      >
                        {tpl.shortcut && (
                          <span className="font-mono text-[9px] text-emerald-600 font-black">
                            /{tpl.shortcut}
                          </span>
                        )}
                        <span>{tpl.title}</span>
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsQuickRepliesModalOpen(true)}
                    className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                    title="Create, edit, or delete saved Quick Replies (WhatsApp /shortcut templates)"
                  >
                    <Plus size={11} />
                    <span className="hidden sm:inline">Manage</span>
                  </button>

                  <div className="flex items-center gap-0.5 bg-slate-200/70 p-0.5 rounded-lg shrink-0">
                    {(['en', 'th', 'both'] as const).map((lng) => (
                      <button
                        key={lng}
                        type="button"
                        onClick={() => setTemplateLang(lng)}
                        className={`px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase cursor-pointer ${
                          templateLang === lng
                            ? 'bg-slate-900 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {lng === 'both' ? 'TH+EN' : lng.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Replying-To Quote Preview Bar */}
              {replyingTo && (
                <div className="px-3.5 py-1.5 bg-emerald-50/90 border-t border-emerald-200 flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <Reply size={13} className="text-emerald-600 shrink-0" />
                    <div className="text-xs min-w-0">
                      <span className="font-black text-emerald-900 mr-1.5">
                        Replying to {replyingTo.senderName}:
                      </span>
                      <span className="text-slate-600 truncate inline-block max-w-md align-bottom">
                        {replyingTo.text}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
                    className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}

              {/* Staged Uploaded Photos / Attachments Preview Bar */}
              {stagedAttachments.length > 0 && (
                <div className="px-3.5 py-2 bg-indigo-50/70 border-t border-indigo-200 flex items-center gap-2 overflow-x-auto shrink-0">
                  {stagedAttachments.map((att, idx) => (
                    <div
                      key={idx}
                      className="relative group rounded-xl border border-indigo-200 bg-white p-1.5 flex items-center gap-2 shrink-0 shadow-2xs"
                    >
                      {att.type === 'image' && att.url ? (
                        <img
                          src={att.url}
                          alt={att.name || 'Preview'}
                          className="w-10 h-10 rounded-lg object-cover"
                        />
                      ) : att.type === 'video' && att.url ? (
                        <video
                          src={att.url}
                          poster={att.previewUrl}
                          muted
                          playsInline
                          preload="metadata"
                          className="w-12 h-10 rounded-lg object-cover bg-black"
                        />
                      ) : (
                        <Paperclip size={15} className="text-indigo-600" />
                      )}
                      <span className="text-[11px] font-bold text-slate-700 max-w-[120px] truncate">
                        {att.name || 'Photo'}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setStagedAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-0.5 rounded-full bg-rose-500 text-white hover:bg-rose-600 cursor-pointer"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Optional Image URL Input Strip */}
              {showAttachmentInput && (
                <div className="px-3.5 py-1.5 bg-sky-50/70 border-t border-sky-200 flex items-center gap-2 shrink-0">
                  <ImageIcon size={14} className="text-sky-600 shrink-0" />
                  <Input
                    value={attachmentUrl}
                    onChange={(e) => setAttachmentUrl(e.target.value)}
                    placeholder="Paste an image URL (https://...)..."
                    className="h-7.5 text-xs bg-white rounded-lg flex-1"
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setAttachmentUrl('');
                      setShowAttachmentInput(false);
                    }}
                    className="h-7 w-7 p-0 text-slate-400"
                  >
                    <X size={13} />
                  </Button>
                </div>
              )}

              {/* Emoji Picker Popover Strip */}
              {showEmojiPicker && (
                <div className="px-3.5 py-1.5 bg-white border-t border-slate-200 flex flex-wrap items-center gap-1 shrink-0">
                  {QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setComposerText((prev) => `${prev}${em}`)}
                      className="w-7.5 h-7.5 rounded-lg hover:bg-slate-100 text-base flex items-center justify-center transition-transform hover:scale-110 cursor-pointer"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}

              {/* Unified Full-Width Modern Message Composer Card */}
              <div className="p-2.5 bg-white border-t border-slate-200/90 space-y-1.5 shrink-0">
                {activeConversation.channel === 'email' &&
                !String(activeConversation.externalContactId || '').includes('@') ? (
                  (() => {
                    const bookingPhoneRaw =
                      activeConversation.contactPhone ||
                      (activeConversation.externalContactId?.startsWith('booking:')
                        ? activeConversation.externalContactId.slice('booking:'.length)
                        : '');
                    const bookingPhoneDigits = String(bookingPhoneRaw || '').replace(/\D/g, '');
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs">
                        <div className="text-amber-900 font-semibold">
                          📋 อีเมลแจ้ง Booking นี้ไม่มีที่อยู่อีเมลของลูกค้า — ไม่สามารถตอบกลับทางอีเมลได้
                          {bookingPhoneRaw ? ` (เบอร์ลูกค้า: ${bookingPhoneRaw})` : ''}
                        </div>
                        {bookingPhoneDigits.length >= 7 && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={creatingWaChat}
                            onClick={async () => {
                              try {
                                setCreatingWaChat(true);
                                const cleanName = (activeConversation.contactName || '')
                                  .replace(/^📋\s*/, '')
                                  .trim();
                                const res = await createWhatsAppChatAction({
                                  phone: bookingPhoneRaw,
                                  countryCode: config?.whatsapp?.defaultCountryCode || '66',
                                  contactName: cleanName || undefined,
                                  customerId: linkedCustomer?.id || activeConversation.customerId || null,
                                });
                                if (res.success && res.conversation) {
                                  if (res.conversations) setConversations(res.conversations);
                                  if (res.messages) setMessages(res.messages);
                                  setSelectedConvId(res.conversation.id);
                                  setChannelFilter('all');
                                  toast.success(
                                    `เปิดห้องแชท WhatsApp ของ ${res.conversation.contactName} แล้ว`
                                  );
                                } else {
                                  toast.error(res.error || 'ไม่สามารถเปิดแชท WhatsApp ได้');
                                }
                              } catch (err: any) {
                                toast.error(err?.message || 'เปิดแชท WhatsApp ไม่สำเร็จ');
                              } finally {
                                setCreatingWaChat(false);
                              }
                            }}
                            className="h-7 px-3 bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-bold text-xs rounded-lg gap-1.5 cursor-pointer shrink-0"
                          >
                            <MessageCircle size={13} />
                            <span>เปิดแชท WhatsApp ลูกค้า</span>
                          </Button>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  <>
                {activeConversation.channel === 'email' && (
                  <div className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-xl bg-rose-50/70 border border-rose-200/80 text-xs">
                    <span className="font-bold text-rose-800 shrink-0">
                      To: <span className="font-mono font-semibold text-slate-800">{activeConversation.externalContactId}</span>
                    </span>
                    <span className="text-rose-300">|</span>
                    <div className="flex items-center gap-1.5 flex-1 min-w-[180px]">
                      <span className="font-bold text-rose-800 shrink-0">Subject:</span>
                      <input
                        type="text"
                        value={emailReplySubject}
                        onChange={(e) => setEmailReplySubject(e.target.value)}
                        placeholder={(() => {
                          const subj = (activeConversation.lastMessageText || '').match(/^📧\s+([^\n]+)/)?.[1]?.trim();
                          return subj ? (subj.toLowerCase().startsWith('re:') ? subj : `Re: ${subj}`) : 'Re: That Laundry Shop';
                        })()}
                        className="flex-1 bg-white/90 border border-rose-200 rounded-lg px-2 py-0.5 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-1 focus:ring-rose-400"
                      />
                    </div>
                  </div>
                )}

                <div className="rounded-2xl border border-slate-200/95 bg-slate-50/75 focus-within:bg-white focus-within:border-emerald-500/80 focus-within:ring-3 focus-within:ring-emerald-500/12 shadow-2xs transition-all overflow-hidden">
                  {/* WA QR Retry-Storm Alert Banner (when customer's phone keeps failing E2EE decrypt) */}
                  {activeConversation.channel === 'whatsapp' &&
                    activeWaRetryWarnMessages.length > 0 && (
                      <div className="m-2 mb-0 px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <ShieldAlert size={15} className="text-amber-600 shrink-0" />
                          <span className="font-bold text-amber-950">
                            ⚠️ พบ {activeWaRetryWarnMessages.length} ข้อความล่าสุดที่มือถือลูกค้าอาจยังถอดรหัสไม่ผ่าน (ติด Waiting)
                          </span>
                        </div>
                        {!isWhatsAppNonPhoneId(activeConversation.externalContactId) && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                const combinedText = activeWaRetryWarnMessages
                                  .map((m) => (m.text || '').trim())
                                  .filter(Boolean)
                                  .join('\n');
                                openWhatsAppBridgeWindow(
                                  activeConversation.externalContactId,
                                  combinedText,
                                  'native_app'
                                );
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer"
                            >
                              <Smartphone size={11} />
                              <span>ส่งซ้ำทั้งหมดผ่าน WA App</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const combinedText = activeWaRetryWarnMessages
                                  .map((m) => (m.text || '').trim())
                                  .filter(Boolean)
                                  .join('\n');
                                openWhatsAppBridgeWindow(
                                  activeConversation.externalContactId,
                                  combinedText,
                                  'companion_popup'
                                );
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold cursor-pointer"
                            >
                              <AppWindow size={11} />
                              <span>WA Web</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                  {/* Smart Handoff Alert Banner (when AI paused and requested staff attention) */}
                  {(Boolean(aiOverrides[activeConversation.id]?.handoffReason) ||
                    activeConversation.tags?.includes('ai_handoff')) && (
                    <div className="mb-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <ShieldAlert size={15} className="text-amber-600 shrink-0" />
                        <div className="min-w-0">
                          <span className="font-black">AI Smart Handoff: </span>
                          <span className="text-amber-900">
                            {aiOverrides[activeConversation.id]?.handoffReason ||
                              'AI paused and flagged this thread for human staff review.'}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={updatingConvAiMode}
                          onClick={() =>
                            handleUpdateConvAiMode(activeConversation.id, 'paused', true)
                          }
                          className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Take Over (Clear Alert)
                        </button>
                        <button
                          type="button"
                          disabled={updatingConvAiMode}
                          onClick={() =>
                            handleUpdateConvAiMode(activeConversation.id, 'inherit', true)
                          }
                          className="px-2.5 py-1 rounded-lg bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold cursor-pointer"
                        >
                          Resume AI
                        </button>
                      </div>
                    </div>
                  )}

                  {/* AI Draft Feedback Strip */}
                  {lastAiDraftMeta && (
                    <div className="mb-1.5 px-3 py-1.5 rounded-xl bg-violet-50/90 border border-violet-200/90 text-[11px] text-violet-950 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className="inline-flex items-center gap-1 font-black text-violet-700">
                          <Sparkles size={11} />
                          AI Draft
                        </span>
                        <span className="px-1.5 py-0.2 rounded bg-white border border-violet-200 font-bold text-[10px] uppercase">
                          {lastAiDraftMeta.detectedLanguage}
                        </span>
                        <span className="text-violet-700 font-semibold">
                          {Math.round(lastAiDraftMeta.confidence * 100)}% conf
                        </span>
                        {lastAiDraftMeta.contextUsed.activeJobsCount > 0 && (
                          <span className="text-emerald-700 font-semibold">
                            • {lastAiDraftMeta.contextUsed.activeJobsCount} active order(s)
                          </span>
                        )}
                        {lastAiDraftMeta.suggestedAction && (
                          <span className="text-slate-600 truncate">
                            • 💡 {lastAiDraftMeta.suggestedAction}
                          </span>
                        )}
                        {lastAiDraftMeta.needsHumanHandoff && (
                          <span className="text-amber-700 font-bold">
                            • ⚠️ {lastAiDraftMeta.handoffReason || 'Review before sending'}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={generatingAiDraft}
                          onClick={() => handleGenerateAiDraft('concise')}
                          className="px-2 py-0.5 rounded-md bg-white hover:bg-violet-100 border border-violet-200 text-[10px] font-bold text-violet-700 cursor-pointer"
                        >
                          Shorter
                        </button>
                        <button
                          type="button"
                          disabled={generatingAiDraft}
                          onClick={() => handleGenerateAiDraft('formal')}
                          className="px-2 py-0.5 rounded-md bg-white hover:bg-violet-100 border border-violet-200 text-[10px] font-bold text-violet-700 cursor-pointer"
                        >
                          Formal
                        </button>
                        <button
                          type="button"
                          onClick={() => setLastAiDraftMeta(null)}
                          className="p-0.5 text-violet-400 hover:text-violet-700 cursor-pointer"
                          title="Dismiss AI Draft info"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* WhatsApp-Style /shortcut Quick Reply Autocomplete Popup */}
                  {slashQuery !== null && (
                    <div className="mb-1.5 rounded-xl bg-white border border-emerald-200 shadow-lg overflow-hidden">
                      <div className="px-3 py-1.5 bg-emerald-50/90 border-b border-emerald-100 flex items-center justify-between text-[10px]">
                        <span className="font-black text-emerald-800 flex items-center gap-1">
                          <Zap size={11} />
                          Quick Replies {slashQuery ? `(matching "/${slashQuery}")` : '(type shortcut or pick below)'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsQuickRepliesModalOpen(true)}
                          className="font-bold text-emerald-700 hover:underline cursor-pointer"
                        >
                          + Create / Manage
                        </button>
                      </div>
                      {slashMatches.length === 0 ? (
                        <div className="px-3 py-2.5 text-[11px] text-slate-500 flex items-center justify-between">
                          <span>No quick reply matches &quot;/{slashQuery}&quot;.</span>
                          <button
                            type="button"
                            onClick={() => setIsQuickRepliesModalOpen(true)}
                            className="text-emerald-700 font-bold hover:underline cursor-pointer"
                          >
                            Create new →
                          </button>
                        </div>
                      ) : (
                        <div className="max-h-52 overflow-y-auto divide-y divide-slate-100">
                          {slashMatches.map((tpl, idx) => (
                            <button
                              key={tpl.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleApplyTemplate(tpl);
                              }}
                              className={`w-full px-3 py-2 text-left transition-colors cursor-pointer flex items-start gap-2.5 ${
                                idx === slashActiveIndex
                                  ? 'bg-emerald-50'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              <span className="font-mono text-[11px] font-black px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 shrink-0">
                                /{tpl.shortcut || tpl.title.toLowerCase().replace(/\s+/g, '')}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-bold text-slate-900 truncate">
                                  {tpl.title}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {templateLang === 'th' ? tpl.textTh : tpl.textEn}
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <textarea
                    ref={composerTextareaRef}
                    value={composerText}
                    onChange={(e) => setComposerText(e.target.value)}
                    onPaste={handleComposerPaste}
                    onKeyDown={(e) => {
                      if (slashMatches.length > 0) {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setSlashActiveIndex((prev) => (prev + 1) % slashMatches.length);
                          return;
                        }
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setSlashActiveIndex((prev) =>
                            prev === 0 ? slashMatches.length - 1 : prev - 1
                          );
                          return;
                        }
                        if (e.key === 'Enter' || e.key === 'Tab') {
                          e.preventDefault();
                          const picked = slashMatches[slashActiveIndex] || slashMatches[0];
                          if (picked) handleApplyTemplate(picked);
                          return;
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          setComposerText('');
                          return;
                        }
                      }
                      if (activeConversation.channel === 'email') {
                        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                          e.preventDefault();
                          handleSendMessage();
                        }
                        return;
                      }
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendMessage();
                      }
                    }}
                    rows={3}
                    placeholder={
                      activeConversation.channel === 'email'
                        ? `พิมพ์อีเมลตอบกลับถึง ${activeConversation.externalContactId}... (Enter ขึ้นบรรทัดใหม่ • Ctrl+Enter เพื่อส่ง)`
                        : activeConversation.channel === 'line' &&
                          /^[CR][0-9a-f]{32}$/i.test(activeConversation.externalContactId || '')
                        ? `ตอบเข้ากลุ่ม ${activeConversation.contactName} (LINE Group — ทุกคนในกลุ่มจะเห็น • Shift+Enter ขึ้นบรรทัดใหม่)...`
                        : `Message ${
                            linkedCustomer?.name &&
                            /^[+\d][\d\s-]{5,}$/.test((activeConversation.contactName || '').trim())
                              ? linkedCustomer.name
                              : activeConversation.contactName
                          } via ${
                            SOCIAL_CHANNEL_META[activeConversation.channel].shortLabel
                          }... (Enter to send • Shift+Enter for new line • Ctrl+V to paste photo)`
                    }
                    className={`w-full min-h-[76px] max-h-[220px] ${
                      composerText.length > 0 ? 'overflow-y-auto' : 'overflow-y-hidden'
                    } bg-transparent px-3.5 pt-2.5 pb-1.5 ${fontScale.input} leading-relaxed text-slate-800 placeholder:text-slate-400 focus:outline-none resize-y block`}
                  />

                  {/* Integrated Bottom Action Toolbar inside Composer Card */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-100/75 border-t border-slate-200/80">
                    {/* Left: Attachment / Emoji Tools + Compact Channel Sync Status */}
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <Button
                        type="button"
                        size="sm"
                        disabled={generatingAiDraft}
                        onClick={() => handleGenerateAiDraft('friendly')}
                        className="h-7.5 px-2.5 rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white text-[11px] font-bold gap-1.5 shrink-0 cursor-pointer shadow-2xs"
                        title="Generate context-aware AI reply draft using chat history, AI Brain knowledge, and customer orders"
                      >
                        {generatingAiDraft ? (
                          <RefreshCw size={12} className="animate-spin" />
                        ) : (
                          <Sparkles size={12} />
                        )}
                        <span>{generatingAiDraft ? 'Drafting...' : 'AI Draft'}</span>
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={uploadingFile}
                        onClick={() => fileInputRef.current?.click()}
                        className="h-7.5 px-2.5 rounded-lg bg-white border-slate-200 text-slate-700 hover:text-emerald-700 hover:border-emerald-300 text-[11px] font-bold gap-1.5 shrink-0 cursor-pointer shadow-2xs"
                        title="Upload photo, video, or slip from computer (or paste screenshot with Ctrl+V)"
                      >
                        {uploadingFile ? (
                          <RefreshCw size={13} className="animate-spin text-emerald-600" />
                        ) : (
                          <Upload size={13} />
                        )}
                        <span>Photo / File</span>
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                        className={`h-7.5 w-7.5 p-0 rounded-lg border-slate-200 shrink-0 cursor-pointer shadow-2xs ${
                          showEmojiPicker
                            ? 'bg-amber-50 border-amber-300 text-amber-600'
                            : 'bg-white text-slate-500 hover:text-slate-800'
                        }`}
                        title="Insert Emoji"
                      >
                        <Smile size={14} />
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setShowAttachmentInput(!showAttachmentInput)}
                        className={`h-7.5 w-7.5 p-0 rounded-lg border-slate-200 shrink-0 cursor-pointer hidden sm:flex shadow-2xs ${
                          showAttachmentInput
                            ? 'bg-sky-50 border-sky-300 text-sky-600'
                            : 'bg-white text-slate-500 hover:text-slate-800'
                        }`}
                        title="Attach image via URL"
                      >
                        <ImageIcon size={14} />
                      </Button>

                      {activeConversation.channel === 'whatsapp' && (
                        <div className="hidden md:flex items-center gap-2 pl-1.5 ml-0.5 border-l border-slate-200/90 text-[10px] text-slate-500">
                          {waQrState?.status === 'connected' ? (
                            <span
                              className="inline-flex items-center gap-1 text-emerald-700 font-bold"
                              title="Dual-Sync Active: Web Hub, WhatsApp Web & Mobile App are 100% synced"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              <span>Dual-Sync ({waQrState.connectedPhone || 'Linked'})</span>
                            </span>
                          ) : !waQrState || waQrState.status === 'connecting' ? (
                            <span
                              className="inline-flex items-center gap-1 text-sky-700 font-bold"
                              title="Reconnecting saved WhatsApp QR session automatically..."
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse" />
                              <span>Reconnecting WA QR...</span>
                            </span>
                          ) : config?.whatsapp?.mode === 'cloud_api' &&
                            Boolean(config?.whatsapp?.phoneNumberId) ? (
                            <button
                              type="button"
                              onClick={() => {
                                setIsSettingsOpen(true);
                                handleStartWhatsAppQr(false);
                              }}
                              className="inline-flex items-center gap-1 text-amber-700 hover:text-emerald-700 font-bold cursor-pointer"
                              title="Click to scan QR so external WhatsApp Web / Mobile replies also sync"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                              <span className="underline">Cloud API • Link WA QR</span>
                            </button>
                          ) : (
                            <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={openWaWebOnSend}
                                onChange={(e) => setOpenWaWebOnSend(e.target.checked)}
                                className="rounded border-slate-300"
                              />
                              <span>Auto-open WA Companion</span>
                            </label>
                          )}
                          <span className="text-slate-300">•</span>
                          <button
                            type="button"
                            onClick={() =>
                              openWhatsAppBridgeWindow(
                                activeConversation.externalContactId,
                                composerText,
                                'companion_popup'
                              )
                            }
                            className="text-emerald-700 font-bold hover:underline cursor-pointer"
                          >
                            Companion Popup
                          </button>
                          <span className="text-slate-300">•</span>
                          <button
                            type="button"
                            onClick={() =>
                              openWhatsAppBridgeWindow(
                                activeConversation.externalContactId,
                                composerText,
                                'native_app'
                              )
                            }
                            className="text-emerald-700 font-bold hover:underline cursor-pointer"
                          >
                            Desktop/Mobile App
                          </button>
                          {wa24hWindowStatus && (
                            wa24hWindowStatus.mode === 'cloud_24h' ? (
                              <span
                                className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10.5px] font-bold shrink-0"
                                title="ลูกค้าเพิ่งทักเข้ามาใน 24 ชม. — ส่งผ่าน Official Cloud API อัตโนมัติ (ฟรี & ไม่ติด Waiting)"
                              >
                                <span>🟢 ใน 24 ชม. (Cloud API ~{wa24hWindowStatus.remainingHours}ชม.)</span>
                              </span>
                            ) : (
                              <span
                                className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10.5px] font-bold shrink-0"
                                title="ลูกค้านอกหน้าต่าง 24 ชม. (0 บาท: ไม่ส่ง Template เสียเงิน) — ระบบจะส่งผ่าน WA QR หรือกดส่งผ่าน WA App/Web ได้ทันที"
                              >
                                <span>
                                  🟠 {wa24hWindowStatus.neverInbound ? 'แชทใหม่' : 'เกิน 24 ชม.'} (ส่งผ่าน WA QR)
                                </span>
                              </span>
                            )
                          )}
                        </div>
                      )}

                      {activeConversation.channel === 'line' && lineQuotaStatus && (
                        lineQuotaStatus.mode === 'free_reply' ? (
                          <div
                            className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10.5px] font-bold shrink-0"
                            title="ตอบกลับได้ฟรี (0 โควต้า LINE) ด้วย Reply Token ที่เพิ่งได้รับจากลูกค้า — แนบรูปและข้อความรวมส่งได้สูงสุด 5 ชิ้นในรอบเดียว"
                          >
                            <span>🟢 ตอบฟรี (~{lineQuotaStatus.remainingMinutes}น. • ส่งรวมได้ 5 ชิ้น)</span>
                          </div>
                        ) : (
                          <div
                            className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10.5px] font-bold shrink-0"
                            title="Reply Token หมดอายุหรือส่งเป็นฝ่ายทักก่อน — ระบบจะส่งแบบ Push (เสียโควต้า LINE) แนะนำให้พิมพ์ข้อความและแนบรูปรวมส่งในครั้งเดียวเพื่อไม่เสียโควต้าซ้ำ"
                          >
                            <span>⚡ Push 1 โควต้า{lineQuotaStatus.isGroup ? '×สมาชิกกลุ่ม' : ''} • รวมรูปส่งทีเดียว</span>
                          </div>
                        )
                      )}
                    </div>

                    {/* Right: Keyboard Hint + Send Actions */}
                    <div className="flex items-center gap-2 ml-auto shrink-0">
                      <span className="hidden xl:inline text-[10px] font-medium text-slate-400">
                        {activeConversation.channel === 'email'
                          ? 'Ctrl+Enter to send'
                          : 'Enter to send • Shift+Enter new line'}
                      </span>

                      {activeConversation.channel === 'whatsapp' &&
                        !isWhatsAppNonPhoneId(activeConversation.externalContactId) &&
                        waQrState?.status !== 'connected' &&
                        !(
                          config?.whatsapp?.mode === 'cloud_api' &&
                          Boolean(config?.whatsapp?.phoneNumberId)
                        ) && (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => handleSendMessage('companion_popup')}
                            disabled={
                              sendingMsg ||
                              (!composerText.trim() &&
                                stagedAttachments.length === 0 &&
                                !attachmentUrl.trim())
                            }
                            className="h-8 px-3 bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-black text-xs rounded-xl gap-1.5 shrink-0 cursor-pointer shadow-2xs"
                            title="Send & Open in Docked WhatsApp Live Window"
                          >
                            <AppWindow size={13} />
                            <span className="hidden sm:inline">Send & WA</span>
                          </Button>
                        )}

                      <Button
                        type="button"
                        size="sm"
                        onClick={() => handleSendMessage()}
                        disabled={
                          sendingMsg ||
                          (!composerText.trim() &&
                            stagedAttachments.length === 0 &&
                            !attachmentUrl.trim())
                        }
                        className="h-8 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-bold text-xs rounded-xl gap-1.5 shrink-0 cursor-pointer shadow-2xs"
                      >
                        <Send size={13} />
                        <span>Send</span>
                      </Button>
                    </div>
                  </div>
                </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>

        {/* -------------------------------------------------------------- */}
        {/* RIGHT COLUMN (3 cols): CUSTOMER 360° CRM & LAUNDRY ORDERS       */}
        {/* -------------------------------------------------------------- */}
        {showRightPanel && activeConversation && (
          <div className="lg:col-span-3 flex flex-col overflow-hidden h-full bg-slate-50/30">
            <div className="px-3.5 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between shrink-0">
              <span className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                <UserCheck size={15} className="text-indigo-600" />
                <span>Customer 360° & Orders</span>
              </span>
              {activeConversation && (
                linkedCustomer ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setIsLinkCustomerOpen(true)}
                    className="h-7 px-2 text-[10px] font-bold rounded-lg gap-1 cursor-pointer bg-white"
                  >
                    <Link2 size={11} />
                    <span>Change Link</span>
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setIsCreateCustomerOpen(true)}
                    className="h-7 px-2.5 text-[10px] font-bold rounded-lg gap-1 cursor-pointer bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200"
                  >
                    <UserPlus size={11} />
                    <span>Create Customer</span>
                  </Button>
                )
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5 custom-scrollbar">
              {!activeConversation ? (
                <p className="text-xs text-slate-400 text-center py-8">
                  Select a conversation to view customer profile and active laundry orders.
                </p>
              ) : (
                <>
                  {/* Customer Profile Card */}
                  {linkedCustomer ? (
                    <div className="rounded-xl border border-indigo-100 bg-gradient-to-br from-indigo-50/60 via-white to-indigo-50/30 p-3.5 space-y-2.5 shadow-2xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[9px] font-black uppercase tracking-wider text-indigo-600 block">
                            Verified CRM Member
                          </span>
                          <h4 className="text-sm font-black text-slate-900 truncate">
                            {linkedCustomer.name}
                          </h4>
                          {linkedCustomer.nickName && (
                            <p className="text-[11px] text-slate-500 font-semibold truncate">
                              Nickname: {linkedCustomer.nickName}
                            </p>
                          )}
                        </div>
                        {linkedCustomer.memberId && (
                          <Badge className="bg-indigo-600 text-white text-[10px] font-mono shrink-0">
                            #{linkedCustomer.memberId}
                          </Badge>
                        )}
                      </div>

                      {/* Wallet & Full Non-Truncated Phone */}
                      <div className="grid grid-cols-1 gap-1.5 pt-0.5">
                        <div className="flex items-center justify-between bg-white rounded-lg px-2.5 py-2 border border-indigo-100/80">
                          <span className="text-[10px] font-bold uppercase text-slate-400">
                            Wallet Balance
                          </span>
                          <span className="text-xs font-black text-emerald-700">
                            ฿
                            {Number(
                              linkedCustomer.creditBalance ?? linkedCustomer.walletBalance ?? 0
                            ).toLocaleString()}
                          </span>
                        </div>

                        <div className="flex items-center justify-between bg-white rounded-lg px-2.5 py-2 border border-indigo-100/80 gap-2">
                          <span className="text-[10px] font-bold uppercase text-slate-400 shrink-0">
                            Phone
                          </span>
                          {getDisplayPhone(linkedCustomer.phone) ||
                          getDisplayPhone(activeConversation.contactPhone) ? (
                            <button
                              type="button"
                              onClick={() => {
                                const ph =
                                  getDisplayPhone(linkedCustomer.phone) ||
                                  getDisplayPhone(activeConversation.contactPhone);
                                navigator.clipboard.writeText(ph);
                                toast.success(`Copied ${ph}`);
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-800 hover:text-emerald-700 cursor-pointer"
                              title="Click to copy phone"
                            >
                              <span>
                                {getDisplayPhone(linkedCustomer.phone) ||
                                  getDisplayPhone(activeConversation.contactPhone)}
                              </span>
                              <Copy size={10} className="text-slate-400" />
                            </button>
                          ) : (
                            <span className="text-[11px] font-semibold text-slate-400">
                              Not provided
                            </span>
                          )}
                        </div>
                      </div>

                      {(onCreateOrderFromCalculator || onCreateJobForCustomer) && (
                        <Button
                          size="sm"
                          onClick={handleCreateJobWithCustomerAndRoute}
                          className="w-full h-8.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] rounded-lg gap-1.5 cursor-pointer shadow-2xs"
                        >
                          <Plus size={13} />
                          <span>Create Laundry Job for Customer</span>
                        </Button>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center space-y-2 bg-slate-50/50">
                      <p className="text-xs font-bold text-slate-700">Not linked to CRM Customer</p>
                      <p className="text-[11px] text-slate-500">
                        Link this social profile to an existing customer to view their orders &
                        wallet.
                      </p>
                      <div className="flex flex-col gap-1.5 pt-0.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setIsLinkCustomerOpen(true)}
                          className="h-8 px-3 text-xs font-bold rounded-lg gap-1.5 cursor-pointer bg-white w-full"
                        >
                          <Link2 size={13} />
                          <span>Link to CRM Customer</span>
                        </Button>
                        {(onCreateOrderFromCalculator || onCreateJobForCustomer) && (
                          <Button
                            size="sm"
                            onClick={handleCreateJobWithCustomerAndRoute}
                            className="w-full h-8 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] rounded-lg gap-1.5 cursor-pointer shadow-2xs"
                          >
                            <Plus size={13} />
                            <span>Create Laundry Job for Customer</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Quick Channel Actions */}
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Tools & Live App Launchers
                    </span>
                    <div className="grid grid-cols-1 gap-1.5">
                      {activeConversation.channel === 'line' && (
                        <button
                          type="button"
                          onClick={() =>
                            openLineOfficialChatCompanion(activeConversation.contactName)
                          }
                          className="flex items-center justify-between px-3 py-2 rounded-xl border border-[#06C755]/40 bg-[#06C755]/10 hover:bg-[#06C755]/15 text-xs font-bold text-emerald-950 transition-colors cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            <AppWindow size={13} className="text-[#06C755]" />
                            <span>Official LINE OA Chat Companion</span>
                          </span>
                          <ExternalLink size={12} className="text-emerald-700" />
                        </button>
                      )}

                      {(Boolean(
                        getDisplayPhone(activeConversation.contactPhone) ||
                          getDisplayPhone(linkedCustomer?.phone)
                      ) ||
                        activeConversation.channel === 'whatsapp') && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              openWhatsAppBridgeWindow(
                                getDisplayPhone(activeConversation.contactPhone) ||
                                  getDisplayPhone(linkedCustomer?.phone) ||
                                  activeConversation.externalContactId,
                                composerText,
                                'companion_popup'
                              )
                            }
                            className="flex items-center justify-between px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/80 text-xs font-bold text-emerald-900 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <AppWindow size={13} className="text-emerald-600" />
                              <span>Docked WhatsApp Web Companion</span>
                            </span>
                            <ExternalLink size={12} />
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              openWhatsAppBridgeWindow(
                                getDisplayPhone(activeConversation.contactPhone) ||
                                  getDisplayPhone(linkedCustomer?.phone) ||
                                  activeConversation.externalContactId,
                                composerText,
                                'native_app'
                              )
                            }
                            className="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <Smartphone size={13} className="text-emerald-600" />
                              <span>Open Native WhatsApp App</span>
                            </span>
                            <ExternalLink size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* ============================================================ */}
                  {/* COMPACT MINI DISTANCE & DELIVERY FEE CALCULATOR (SIDEBAR)    */}
                  {/* ============================================================ */}
                  <div className="pt-2.5 border-t border-slate-100">
                    <div className="rounded-xl border border-indigo-200/80 bg-gradient-to-b from-indigo-50/50 via-white to-slate-50/70 p-3 space-y-2.5 shadow-2xs">
                      {/* Header Row */}
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <div className="w-6 h-6 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                            <Calculator size={12} />
                          </div>
                          <span className="text-[11px] font-black text-slate-900 truncate">
                            Quick Distance Cal
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {(miniPickupLoc || miniDeliveryLoc) && (
                            <button
                              type="button"
                              onClick={() => {
                                setMiniPickupQuery('');
                                setMiniDeliveryQuery('');
                                setMiniPickupLoc(null);
                                setMiniDeliveryLoc(null);
                                setMiniPickupDist(0);
                                setMiniDeliveryDist(0);
                              }}
                              className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              title="Reset route"
                            >
                              <RotateCcw size={11} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setIsDistanceCalOpen(true)}
                            className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline flex items-center gap-0.5 cursor-pointer"
                            title="Open Full Map Calculator"
                          >
                            <span>Full Map</span>
                            <ExternalLink size={10} />
                          </button>
                        </div>
                      </div>

                      {/* 1. Branch Selector */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-extrabold text-slate-600 flex items-center gap-1">
                            <Store size={11} className="text-indigo-600" />
                            <span>Branch</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => setMiniAutoShop(!miniAutoShop)}
                            className={`text-[9px] font-black px-1.5 py-0.2 rounded-full border transition-all cursor-pointer ${
                              miniAutoShop
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                            title="Automatically select the closest branch"
                          >
                            {miniAutoShop ? '⚡ Auto Nearest' : 'Manual'}
                          </button>
                        </div>
                        <select
                          value={activeMiniShop?.id || ''}
                          onChange={(e) => {
                            setMiniAutoShop(false);
                            setMiniShopId(e.target.value);
                          }}
                          className="w-full h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-bold text-slate-800 shadow-2xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                        >
                          {availableShops.map((shop: any) => (
                            <option key={shop.id} value={shop.id}>
                              {shop.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* 2. Pickup / Delivery Location */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-extrabold text-slate-600 flex items-center gap-1">
                            <MapPin size={11} className="text-emerald-600" />
                            <span>
                              {miniSeparateDelivery
                                ? 'Pickup Location'
                                : 'Pickup & Delivery Location'}
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              const next = !miniSeparateDelivery;
                              setMiniSeparateDelivery(next);
                              if (!next && miniPickupLoc) {
                                setMiniDeliveryQuery(miniPickupQuery);
                                setMiniDeliveryLoc(miniPickupLoc);
                              }
                            }}
                            className="text-[9px] font-bold text-indigo-600 hover:underline cursor-pointer"
                          >
                            {miniSeparateDelivery ? 'Same as Pickup' : '+ Different Drop-off'}
                          </button>
                        </div>

                        <LocationInput
                          placeholder="Search condo, hotel, or building..."
                          value={miniPickupQuery}
                          onChange={setMiniPickupQuery}
                          onSelectLocation={handleSelectMiniPickup}
                          localData={localPoiSearchData}
                          inputClassName="h-8 text-[11px] bg-white border-slate-200 rounded-lg pr-7"
                        />

                        {miniSeparateDelivery && (
                          <div className="space-y-1 pt-0.5">
                            <label className="text-[10px] font-extrabold text-slate-600 flex items-center gap-1">
                              <MapPin size={11} className="text-sky-600" />
                              <span>Delivery Location</span>
                            </label>
                            <LocationInput
                              placeholder="Search drop-off location..."
                              value={miniDeliveryQuery}
                              onChange={setMiniDeliveryQuery}
                              onSelectLocation={handleSelectMiniDelivery}
                              localData={localPoiSearchData}
                              inputClassName="h-8 text-[11px] bg-white border-slate-200 rounded-lg pr-7"
                            />
                          </div>
                        )}
                      </div>

                      {/* 3. Trip Mode & VIP Toggle */}
                      <div className="flex items-center justify-between gap-1">
                        <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-slate-200/70 rounded-lg flex-1">
                          {(
                            [
                              { id: 'both', label: 'Round Trip' },
                              { id: 'pickup', label: 'Pickup Only' },
                              { id: 'delivery', label: 'Delivery Only' },
                            ] as const
                          ).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setMiniTripMode(m.id)}
                              className={`py-1 px-1 rounded-md text-[9px] font-extrabold transition-all cursor-pointer truncate ${
                                miniTripMode === m.id
                                  ? 'bg-slate-900 text-white shadow-2xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() => setMiniIsVip(!miniIsVip)}
                          className={`h-6.5 px-2 rounded-lg text-[9px] font-black flex items-center gap-1 border transition-all cursor-pointer shrink-0 ${
                            miniIsVip
                              ? 'bg-amber-400/20 text-amber-900 border-amber-400 shadow-2xs'
                              : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                          }`}
                          title="Toggle VIP (฿4/km) vs Standard (฿10/km)"
                        >
                          <Crown
                            size={10}
                            className={miniIsVip ? 'text-amber-600 fill-amber-500' : 'text-slate-400'}
                          />
                          <span>VIP</span>
                        </button>
                      </div>

                      {/* 4. Instant Delivery Fee Result Card */}
                      <div className="rounded-xl bg-slate-900 text-white p-2.5 space-y-2 shadow-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block">
                              Delivery Fee ({miniIsVip ? 'VIP ฿4/km' : 'Standard ฿10/km'})
                            </span>
                            <div className="flex items-baseline gap-1.5 mt-0.5">
                              <span className="text-lg font-black text-emerald-400 leading-none">
                                ฿{miniFeeSummary.activeFee.toLocaleString()}
                              </span>
                              {miniFeeSummary.hasAnyDist && (
                                <span className="text-[10px] font-semibold text-slate-300">
                                  ({miniFeeSummary.totalBillableKm.toFixed(1)} km billable)
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <span className="text-[9px] text-slate-400 block">Route Dist.</span>
                            <span className="text-xs font-extrabold text-white">
                              {miniCalculatingRoute
                                ? '...'
                                : miniPickupDist > 0
                                ? `${miniPickupDist.toFixed(2)} km`
                                : '0.0 km'}
                            </span>
                          </div>
                        </div>

                        {/* Quick Tier Comparison Bar (Standard vs VIP) */}
                        {miniFeeSummary.hasAnyDist && (
                          <div className="flex items-center justify-between text-[10px] pt-1.5 border-t border-white/10 text-slate-300">
                            <span>
                              Standard:{' '}
                              <strong className="text-white">
                                ฿{miniFeeSummary.standardFee.toLocaleString()}
                              </strong>
                            </span>
                            <span>
                              VIP:{' '}
                              <strong className="text-amber-300">
                                ฿{miniFeeSummary.vipFee.toLocaleString()}
                              </strong>
                            </span>
                            <span className="text-[9px] text-slate-400">Min ฿30</span>
                          </div>
                        )}

                        {/* Action Button: Insert Quote into Chat */}
                        <div className="pt-0.5">
                          <Button
                            type="button"
                            size="sm"
                            disabled={!miniFeeSummary.hasAnyDist}
                            onClick={handleInsertMiniQuote}
                            className="w-full h-7.5 px-2 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black text-[10px] rounded-lg gap-1.5 cursor-pointer"
                          >
                            <Send size={10} />
                            <span>Insert to Chat</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Active / Open Orders (Not yet completed/closed) — Clickable to open Edit Job */}
                  {activeOpenCustomerJobs.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                          <span>Active Open Orders ({activeOpenCustomerJobs.length})</span>
                        </span>
                        <span className="text-[9.5px] font-semibold text-slate-400">
                          Click to Edit Job
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {activeOpenCustomerJobs.map((job) => {
                          const displayAmount = job.totalAmount ?? job.totalPrice;
                          return (
                            <button
                              key={`open-${job.id}`}
                              type="button"
                              onClick={() => onEditJob && onEditJob(job)}
                              className="w-full text-left p-2.5 rounded-xl border border-amber-200 bg-amber-50/60 hover:bg-amber-50 hover:border-amber-300 transition-all space-y-1 shadow-2xs cursor-pointer group"
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-mono text-xs font-black text-indigo-700 group-hover:underline truncate">
                                    #{job.id}
                                  </span>
                                  {job.billNo && job.billNo !== '--' && job.billNo !== '-' && (
                                    <span className="text-[9.5px] font-mono bg-white border border-amber-200 px-1 py-0.2 rounded text-slate-700 truncate">
                                      {job.billNo}
                                    </span>
                                  )}
                                </div>
                                <Badge
                                  variant="outline"
                                  className="text-[9px] font-bold uppercase px-1.5 py-0 bg-white text-amber-800 border-amber-300 shrink-0"
                                >
                                  {job.status}
                                  {job.subStatus ? ` · ${job.subStatus}` : ''}
                                </Badge>
                              </div>
                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-700">
                                <span className="truncate">{job.serviceType || 'Laundry'}</span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {displayAmount !== undefined && Number(displayAmount) > 0 && (
                                    <span className="font-black text-slate-900">
                                      ฿{Number(displayAmount).toLocaleString()}
                                    </span>
                                  )}
                                  <span className="text-[10px] font-bold text-indigo-600 group-hover:translate-x-0.5 transition-transform inline-flex items-center gap-0.5">
                                    Edit <ExternalLink size={10} />
                                  </span>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Customer's Laundry Orders */}
                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                        <ShoppingBag size={12} /> Recent Laundry Orders ({customerJobs.length})
                      </span>
                    </div>

                    {customerJobs.length === 0 ? (
                      <p className="text-[11px] text-slate-400 italic py-3 text-center">
                        No recent laundry orders found for this contact.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {customerJobs.map((job) => {
                          const hasProofPhoto = Boolean(
                            job.deliveryProofImageUrl || job.proofImageUrl
                          );
                          return (
                            <div
                              key={job.id}
                              className="p-2.5 rounded-xl border border-slate-200/90 bg-slate-50/70 hover:bg-white transition-all space-y-1.5 shadow-2xs"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span
                                  onClick={() => onEditJob && onEditJob(job)}
                                  className="font-mono text-xs font-black text-indigo-700 hover:underline cursor-pointer"
                                >
                                  #{job.id}
                                </span>
                                <Badge
                                  variant="outline"
                                  className={`text-[9px] font-bold uppercase px-1.5 py-0 ${
                                    job.status === 'delivered' || job.status === 'completed'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : 'bg-amber-50 text-amber-700 border-amber-200'
                                  }`}
                                >
                                  {job.status}
                                </Badge>
                              </div>
                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                                <span className="truncate">{job.serviceType || 'Laundry'}</span>
                                {job.totalPrice !== undefined && Number(job.totalPrice) > 0 && (
                                  <span className="font-black text-slate-900 shrink-0">
                                    ฿{Number(job.totalPrice).toLocaleString()}
                                  </span>
                                )}
                              </div>
                              <div className="grid grid-cols-1 gap-1 pt-0.5">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleInsertJobStatus(job, hasProofPhoto)}
                                  className="w-full h-7 text-[10px] font-bold rounded-lg gap-1 bg-white border-slate-200 hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-300 cursor-pointer"
                                >
                                  <Send size={10} />
                                  <span>
                                    {hasProofPhoto
                                      ? 'Insert Order + Proof Photo'
                                      : 'Insert Order Update'}
                                  </span>
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ================================================================ */}
      {/* FULL-SCREEN IMAGE LIGHTBOX MODAL                                 */}
      {/* ================================================================ */}
      <Dialog open={Boolean(lightboxImageUrl)} onOpenChange={() => setLightboxImageUrl(null)}>
        <DialogContent className="sm:max-w-3xl rounded-2xl p-3 bg-slate-950 border-slate-800 text-white">
          <DialogHeader>
            <DialogTitle className="text-xs font-bold text-slate-300 flex items-center justify-between">
              <span>Chat Media Preview</span>
              {lightboxImageUrl && (
                <a
                  href={lightboxImageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-400 hover:underline text-xs flex items-center gap-1 mr-6"
                >
                  <ExternalLink size={12} /> Open Original
                </a>
              )}
            </DialogTitle>
          </DialogHeader>
          {lightboxImageUrl && (
            <div className="flex items-center justify-center max-h-[75vh] overflow-auto">
              <img
                src={lightboxImageUrl}
                alt="Full preview"
                className="max-h-[70vh] w-auto rounded-xl object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ================================================================ */}
      {/* MODAL 1: START NEW WHATSAPP CHAT VIA PLATFORM                    */}
      {/* ================================================================ */}
      <Dialog
        open={isNewWhatsAppOpen}
        onOpenChange={(open) => {
          setIsNewWhatsAppOpen(open);
          if (!open) {
            setWaCreateCrmCustomer(false);
            setWaInitialMessage(
              'Hello! 👋 Welcome to That Laundry Shop. How can we assist you with your laundry today?'
            );
          }
        }}
      >
        <DialogContent className="sm:max-w-lg rounded-2xl p-0 overflow-hidden border-0 shadow-2xl">
          <DialogHeader className="bg-gradient-to-r from-[#075E54] via-[#128C7E] to-[#25D366] text-white p-5">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-white/20 backdrop-blur-xs">
                <Phone size={22} className="text-white" />
              </div>
              <div>
                <DialogTitle className="text-base font-black text-white">
                  Start New WhatsApp Chat (เปิดแชท WhatsApp ใหม่)
                </DialogTitle>
                <p className="text-xs text-emerald-50 mt-0.5">
                  Select an existing CRM customer or enter any phone number to start a live
                  WhatsApp conversation immediately.
                </p>
              </div>
            </div>
          </DialogHeader>

          <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto custom-scrollbar">
            {/* Step 1: Pick Existing CRM Customer (Optional) */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                <span>1. Select CRM Customer (ค้นหาลูกค้าจากระบบ หรือกรอกเบอร์ใหม่ด้านล่าง)</span>
                {waSelectedCustomerId && (
                  <button
                    type="button"
                    onClick={() => {
                      setWaSelectedCustomerId('');
                      setWaCreateCrmCustomer(false);
                      setWaContactName('');
                      setWaPhoneInput('');
                    }}
                    className="text-[10px] text-rose-600 font-bold hover:underline"
                  >
                    Clear Selection
                  </button>
                )}
              </label>
              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <Input
                  value={waCustomerSearch}
                  onChange={(e) => setWaCustomerSearch(e.target.value)}
                  placeholder="Search customer by name, nickname, phone, or member ID..."
                  className="pl-8 h-9 text-xs rounded-xl"
                />
              </div>
              {waCustomerSearch.trim() && (
                <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100 bg-slate-50/50">
                  {filteredWaCustomers.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        handleSelectCustomerForWhatsApp(c);
                        setWaCustomerSearch('');
                      }}
                      className="w-full px-3 py-2 text-left text-xs hover:bg-emerald-50 flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <div>
                        <span className="font-bold text-slate-900">{c.name}</span>
                        {c.nickName && (
                          <span className="text-slate-500 ml-1">({c.nickName})</span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] font-bold text-emerald-700">
                        {c.phone || 'No phone'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Step 2: Country Code & Phone Number */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200/80">
              <div className="space-y-1 relative">
                <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                  <span>Country Code</span>
                  {(() => {
                    const matched = findCountryByDialCode(waCountryCode);
                    return matched ? (
                      <span className="text-[10px] font-semibold text-emerald-700 truncate max-w-[90px]">
                        {matched.iso} • {matched.name}
                      </span>
                    ) : waCountryCode ? (
                      <span className="text-[10px] font-semibold text-slate-500">Custom</span>
                    ) : null;
                  })()}
                </label>
                <div className="relative">
                  <Input
                    value={waCountryCodeInput}
                    onFocus={() => setShowCountryCodeDropdown(true)}
                    onBlur={() => {
                      setTimeout(() => {
                        setShowCountryCodeDropdown(false);
                        setWaCountryCodeInput((curr) => {
                          const d = curr.replace(/\D/g, '').slice(0, 4);
                          if (d) {
                            setWaCountryCode(d);
                            return `+${d}`;
                          }
                          return waCountryCode ? `+${waCountryCode}` : '+66';
                        });
                      }, 150);
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      setWaCountryCodeInput(val);
                      setShowCountryCodeDropdown(true);
                      const digits = val.replace(/\D/g, '').slice(0, 4);
                      if (digits) {
                        setWaCountryCode(digits);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setShowCountryCodeDropdown(false);
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        const matches = filterWorldCountryCodes(waCountryCodeInput, 1);
                        if (matches.length > 0 && !/^\+?\d+$/.test(waCountryCodeInput.trim())) {
                          setWaCountryCode(matches[0].code);
                          setWaCountryCodeInput(`+${matches[0].code}`);
                        } else {
                          const d = waCountryCodeInput.replace(/\D/g, '').slice(0, 4) || '66';
                          setWaCountryCode(d);
                          setWaCountryCodeInput(`+${d}`);
                        }
                        setShowCountryCodeDropdown(false);
                      }
                    }}
                    placeholder="+66 or country..."
                    className="h-9 text-xs bg-white font-mono font-bold rounded-xl pr-7"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setShowCountryCodeDropdown((v) => !v);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-[10px] cursor-pointer"
                    title="Browse all world country codes"
                  >
                    ▾
                  </button>
                </div>
                {showCountryCodeDropdown && (
                  <div className="absolute left-0 right-0 sm:w-[270px] top-full mt-1 z-50 max-h-52 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
                    {(() => {
                      const matches = filterWorldCountryCodes(waCountryCodeInput, 40);
                      const typedDigits = waCountryCodeInput.replace(/\D/g, '').slice(0, 4);
                      return (
                        <>
                          {matches.map((cc) => (
                            <button
                              key={`${cc.iso}-${cc.code}`}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setWaCountryCode(cc.code);
                                setWaCountryCodeInput(`+${cc.code}`);
                                setShowCountryCodeDropdown(false);
                              }}
                              className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between gap-2 hover:bg-emerald-50 cursor-pointer ${
                                waCountryCode === cc.code ? 'bg-emerald-50/70 font-bold text-emerald-900' : 'text-slate-700'
                              }`}
                            >
                              <span className="truncate">
                                <span className="font-mono text-[10px] font-bold text-slate-400 mr-1.5">
                                  {cc.iso}
                                </span>
                                {cc.name}
                              </span>
                              <span className="font-mono text-[11px] font-bold text-emerald-700 shrink-0">
                                +{cc.code}
                              </span>
                            </button>
                          ))}
                          {typedDigits && !matches.some((m) => m.code === typedDigits) && (
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setWaCountryCode(typedDigits);
                                setWaCountryCodeInput(`+${typedDigits}`);
                                setShowCountryCodeDropdown(false);
                              }}
                              className="w-full px-2.5 py-2 text-left text-xs flex items-center justify-between bg-slate-50 hover:bg-emerald-50 text-slate-800 font-bold cursor-pointer"
                            >
                              <span>Use custom code</span>
                              <span className="font-mono text-emerald-700">+{typedDigits}</span>
                            </button>
                          )}
                          {matches.length === 0 && !typedDigits && (
                            <div className="px-3 py-2 text-[11px] text-slate-400">
                              พิมพ์รหัสประเทศ (เช่น +351, 44) หรือชื่อประเทศ
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>

              <div className="sm:col-span-2 space-y-1">
                <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                  <span>WhatsApp Phone Number *</span>
                  {liveFormattedWaPhone && (
                    <span className="font-mono text-[10px] text-emerald-700 font-bold">
                      +{liveFormattedWaPhone}
                    </span>
                  )}
                </label>
                <Input
                  value={waPhoneInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.trim().startsWith('+')) {
                      const extracted = extractDialCodeFromInternationalPhone(val);
                      if (extracted) {
                        setWaCountryCode(extracted.dialCode);
                        setWaCountryCodeInput(`+${extracted.dialCode}`);
                        setWaPhoneInput(extracted.localNumber);
                        return;
                      }
                    }
                    setWaPhoneInput(val);
                  }}
                  placeholder="e.g. 081-234-5678 or paste +351 918 421 092"
                  className="h-9 text-xs bg-white font-mono font-bold rounded-xl"
                />
              </div>

              <div className="sm:col-span-3 space-y-1">
                <label className="text-xs font-bold text-slate-700">
                  Customer / Contact Name (ชื่อลูกค้า)
                </label>
                <Input
                  value={waContactName}
                  onChange={(e) => setWaContactName(e.target.value)}
                  placeholder="e.g. Khun Mint (Room 1204)"
                  className="h-9 text-xs bg-white rounded-xl"
                />
              </div>

              {!waSelectedCustomerId && (
                <div className="sm:col-span-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={waCreateCrmCustomer}
                      onChange={(e) => setWaCreateCrmCustomer(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>
                      Automatically save as a new Customer in CRM if phone number is not registered
                    </span>
                  </label>
                </div>
              )}
            </div>

            {/* Step 3: Initial Message & Quick Templates */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">
                  Initial Message (ข้อความเริ่มต้น)
                </label>
                <span className="text-[10px] text-slate-400">Click a template to autofill</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {quickTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      const targetName = waContactName.trim() || 'Customer';
                      setWaInitialMessage(tpl.textEn.replace(/\{name\}/g, targetName));
                    }}
                    className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 border border-slate-200 text-[10px] font-bold text-slate-700 cursor-pointer"
                  >
                    {tpl.shortcut ? `/${tpl.shortcut} · ` : ''}
                    {tpl.title}
                  </button>
                ))}
              </div>
              <textarea
                value={waInitialMessage}
                onChange={(e) => setWaInitialMessage(e.target.value)}
                rows={3}
                placeholder="Type the first message to send on WhatsApp..."
                className="w-full rounded-xl border border-slate-200 p-3 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
          </div>

          <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsNewWhatsAppOpen(false)}
              className="h-9 text-xs font-bold rounded-xl"
            >
              Cancel
            </Button>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={creatingWaChat}
                onClick={() => handleCreateWhatsAppChat('none')}
                className="h-9 px-3 text-xs font-bold rounded-xl border-slate-300 cursor-pointer"
              >
                Create in Inbox
              </Button>

              <Button
                type="button"
                variant="outline"
                disabled={creatingWaChat}
                onClick={() => handleCreateWhatsAppChat('native_app')}
                className="h-9 px-3 text-xs font-bold rounded-xl border-emerald-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 gap-1 cursor-pointer"
              >
                <Smartphone size={13} />
                <span>WhatsApp App</span>
              </Button>

              <Button
                type="button"
                disabled={creatingWaChat}
                onClick={() => handleCreateWhatsAppChat('companion_popup')}
                className="h-9 px-4 bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-black text-xs rounded-xl gap-1.5 cursor-pointer shadow-md"
              >
                <AppWindow size={14} />
                <span>Start & Open Live Companion</span>
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ================================================================ */}
      {/* MODAL 2: START NEW MULTI-CHANNEL SOCIAL CHAT                     */}
      {/* ================================================================ */}
      <Dialog open={isNewSocialOpen} onOpenChange={setIsNewSocialOpen}>
        <DialogContent className="sm:max-w-md rounded-2xl p-0 overflow-hidden border-0 shadow-2xl">
          <DialogHeader className="bg-slate-900 text-white p-5">
            <DialogTitle className="text-base font-black text-white">
              Start New Social Channel Conversation
            </DialogTitle>
            <p className="text-xs text-slate-300 mt-0.5">
              Connect with a customer live via LINE OA, Facebook Messenger, Instagram Direct, or
              Telegram.
            </p>
          </DialogHeader>

          <div className="p-5 space-y-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Social Channel *</label>
              <select
                value={newSocialChannel}
                onChange={(e) => setNewSocialChannel(e.target.value as SocialChannel)}
                className="w-full h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-800"
              >
                <option value="line">LINE Official Account (@thatlaundryshop)</option>
                <option value="facebook">Facebook Messenger</option>
                <option value="instagram">Instagram Direct (@thatlaundryshop)</option>
                <option value="telegram">Telegram</option>
                <option value="wechat">WeChat</option>
                <option value="whatsapp">WhatsApp</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Customer Name *</label>
              <Input
                value={newSocialName}
                onChange={(e) => setNewSocialName(e.target.value)}
                placeholder="e.g. Khun Nat / @username"
                className="h-9 text-xs rounded-xl"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">
                {SOCIAL_CHANNEL_META[newSocialChannel].placeholderId}
              </label>
              <Input
                value={newSocialExtId}
                onChange={(e) => setNewSocialExtId(e.target.value)}
                placeholder={SOCIAL_CHANNEL_META[newSocialChannel].placeholderId}
                className="h-9 text-xs rounded-xl font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Initial Message</label>
              <textarea
                value={newSocialMessage}
                onChange={(e) => setNewSocialMessage(e.target.value)}
                rows={3}
                placeholder="Write a message..."
                className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              />
            </div>
          </div>

          <DialogFooter className="p-4 bg-slate-50 border-t border-slate-200">
            <Button
              variant="outline"
              onClick={() => setIsNewSocialOpen(false)}
              className="h-9 text-xs font-bold rounded-xl"
            >
              Cancel
            </Button>
            <Button
              disabled={creatingSocialChat}
              onClick={handleCreateMultiChannelChat}
              className="h-9 px-4 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl"
            >
              Create Conversation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ================================================================ */}
      {/* MODAL 3: LINK CONVERSATION TO CRM CUSTOMER                       */}
      {/* ================================================================ */}
      <Dialog
        open={isLinkCustomerOpen}
        onOpenChange={(open) => {
          setIsLinkCustomerOpen(open);
          if (!open) setConfirmingUnlink(false);
        }}
      >
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <div className="flex items-center justify-between pr-6">
              <DialogTitle className="text-sm font-black">
                Link Conversation to CRM Customer
              </DialogTitle>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setIsLinkCustomerOpen(false);
                  setConfirmingUnlink(false);
                  setIsCreateCustomerOpen(true);
                }}
                className="h-7 px-2.5 text-[10px] font-bold rounded-lg gap-1 cursor-pointer bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200"
              >
                <UserPlus size={11} />
                <span>Create Customer</span>
              </Button>
            </div>
          </DialogHeader>
          <div className="space-y-3">
            {linkedCustomer && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block">
                    Linked to
                  </span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-black text-slate-900 truncate">
                      {linkedCustomer.name}
                    </span>
                    {linkedCustomer.memberId && (
                      <Badge variant="outline" className="text-[9px] font-mono shrink-0">
                        #{linkedCustomer.memberId}
                      </Badge>
                    )}
                  </div>
                  {linkedCustomer.phone && (
                    <span className="text-[10px] text-slate-500 block truncate">
                      {linkedCustomer.phone}
                    </span>
                  )}
                </div>
                {!confirmingUnlink ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmingUnlink(true)}
                    className="h-7 px-2.5 text-[10px] font-bold rounded-lg gap-1 cursor-pointer border-rose-200 text-rose-600 hover:bg-rose-50 hover:text-rose-700 bg-white shrink-0"
                  >
                    <Unlink size={11} />
                    <span>Unlink</span>
                  </Button>
                ) : (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleUnlinkCustomer}
                      className="h-7 px-2.5 text-[10px] font-bold rounded-lg cursor-pointer bg-rose-600 hover:bg-rose-700 text-white"
                    >
                      ยืนยัน Unlink
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirmingUnlink(false)}
                      className="h-7 px-2 text-[10px] font-bold rounded-lg cursor-pointer bg-white"
                    >
                      ยกเลิก
                    </Button>
                  </div>
                )}
              </div>
            )}
            <Input
              value={linkCustomerSearch}
              onChange={(e) => setLinkCustomerSearch(e.target.value)}
              placeholder="Search customer by name, phone, or member ID..."
              className="h-9 text-xs rounded-xl"
            />
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {allCustomers
                .filter((c) => {
                  if (!linkCustomerSearch.trim()) return true;
                  const q = linkCustomerSearch.toLowerCase();
                  return (
                    c.name?.toLowerCase().includes(q) ||
                    c.phone?.toLowerCase().includes(q) ||
                    c.memberId?.toLowerCase().includes(q)
                  );
                })
                .slice(0, 25)
                .map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleLinkCustomer(c)}
                    className="w-full p-2.5 text-left text-xs hover:bg-indigo-50 flex items-center justify-between cursor-pointer"
                  >
                    <div>
                      <p className="font-bold text-slate-900">{c.name}</p>
                      <p className="text-[10px] text-slate-500">{c.phone || 'No phone'}</p>
                    </div>
                    {c.memberId && (
                      <Badge variant="outline" className="text-[10px] font-mono">
                        #{c.memberId}
                      </Badge>
                    )}
                  </button>
                ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ================================================================ */}
      {/* MODAL 3B: CREATE NEW CRM CUSTOMER & AUTO-LINK TO CONVERSATION    */}
      {/* ================================================================ */}
      <AdminCustomerDialog
        open={isCreateCustomerOpen}
        onOpenChange={setIsCreateCustomerOpen}
        customer={null}
        initialName={activeConversation?.contactName || ''}
        initialPhone={
          getDisplayPhone(activeConversation?.contactPhone) ||
          (activeConversation?.channel === 'whatsapp' &&
          !isWhatsAppNonPhoneId(activeConversation.externalContactId)
            ? getDisplayPhone(`+${activeConversation.externalContactId}`)
            : '')
        }
        initialLineId={
          activeConversation?.channel === 'line' ? activeConversation.externalContactId : ''
        }
        initialWhatsappId={
          activeConversation?.channel === 'whatsapp' ? activeConversation.externalContactId : ''
        }
        initialAddress={miniPickupLoc?.name || ''}
        initialCoords={miniPickupLoc?.coords || null}
        initialBranchId={activeMiniShop?.id || ''}
        initialIsVip={miniIsVip}
        onSaved={async (newCustomer) => {
          setIsCreateCustomerOpen(false);
          if (newCustomer?.id) {
            await handleLinkCustomer(newCustomer);
          }
        }}
      />

      {/* ================================================================ */}
      {/* MODAL 4: LIVE CHANNEL SETTINGS & API / BRIDGE CONFIGURATION      */}
      {/* ================================================================ */}
      <Dialog open={isSettingsOpen} onOpenChange={setIsSettingsOpen}>
        <DialogContent className="sm:max-w-2xl rounded-2xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-black flex items-center gap-2">
              <Radio size={18} className="text-emerald-600" />
              <span>Omnichannel Live App & API Configuration</span>
            </DialogTitle>
          </DialogHeader>

          {config && (
            <div className="space-y-4 text-xs">
              {/* 1. WhatsApp Live Configuration */}
              <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/40 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-black text-emerald-900 text-sm">
                    1. WhatsApp Live Integration
                  </span>
                  <Badge className="bg-[#25D366] text-slate-950 font-black">
                    {waQrState?.status === 'connected'
                      ? `QR Linked: ${waQrState.connectedPhone || 'Active'}`
                      : liveStatuses?.whatsapp?.modeLabel || 'Live Active'}
                  </Badge>
                </div>

                {/* Built-in Direct WhatsApp QR Link (Free 100% 2-Way Live Sync) */}
                <div className="p-3.5 rounded-xl bg-white border border-emerald-200 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <QrCode size={15} className="text-emerald-600" />
                        <span className="font-black text-slate-900 text-xs">
                          Direct WhatsApp QR Link (สแกน QR ผูกเบอร์ร้าน — ฟรี 100%)
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        เปิดแอป WhatsApp ในมือถือร้าน → <strong>Linked Devices (อุปกรณ์ที่เชื่อมต่อ)</strong> → <strong>Link a Device</strong> แล้วสแกน QR ด้านล่าง ข้อความเข้า-ออกและรูปภาพจะซิงค์สดอัตโนมัติ!
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {waQrState?.status === 'connected' ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={loadingWaQr}
                          onClick={handleDisconnectWhatsAppQr}
                          className="h-8 px-3 text-[11px] font-bold text-rose-600 border-rose-200 hover:bg-rose-50 rounded-lg cursor-pointer"
                        >
                          Disconnect
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          disabled={loadingWaQr}
                          onClick={() => handleStartWhatsAppQr(true)}
                          className="h-8 px-3 bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-black text-[11px] rounded-lg gap-1.5 cursor-pointer"
                        >
                          <RefreshCw size={12} className={loadingWaQr ? 'animate-spin' : ''} />
                          <span>
                            {waQrState?.status === 'qr_ready'
                              ? 'Refresh QR Code'
                              : 'Generate QR Code'}
                          </span>
                        </Button>
                      )}
                    </div>
                  </div>

                  {waQrState?.status === 'connected' && (
                    <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between text-emerald-900">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                        <div>
                          <p className="font-black text-xs">
                            Connected: {waQrState.connectedName || 'WhatsApp Business'}{' '}
                            {waQrState.connectedPhone ? `(${waQrState.connectedPhone})` : ''}
                          </p>
                          <p className="text-[10px] text-emerald-700">
                            2-Way Live Sync Active — ทั้งข้อความที่ลูกค้าทักมา และข้อความที่แอดมินตอบทั้งบนเว็บ/ในมือถือจะซิงค์เข้าหน้านี้ทันที
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  {waQrState?.status === 'connecting' && !waQrState.qrDataUrl && (
                    <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center gap-2 text-slate-600 text-xs font-bold">
                      <RefreshCw size={14} className="animate-spin text-emerald-600" />
                      <span>กำลังสร้าง QR Code สำหรับเชื่อมต่อ WhatsApp... รอสักครู่ครับ</span>
                    </div>
                  )}

                  {waQrState?.qrDataUrl && waQrState.status !== 'connected' && (
                    <div className="flex flex-col sm:flex-row items-center gap-4 p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="p-2 bg-white rounded-xl border border-slate-200 shadow-xs shrink-0">
                        <img
                          src={waQrState.qrDataUrl}
                          alt="WhatsApp Link QR Code"
                          className="w-48 h-48 object-contain"
                        />
                      </div>
                      <div className="space-y-2 text-[11px] text-slate-600">
                        <p className="font-black text-slate-900 text-xs">
                          วิธีสแกนเชื่อมต่อ (ทำครั้งเดียว):
                        </p>
                        <ol className="list-decimal list-inside space-y-1">
                          <li>เปิดแอป <strong>WhatsApp</strong> หรือ <strong>WhatsApp Business</strong> บนมือถือ</li>
                          <li>กดเมนูมุมขวาบน (หรือ Settings) → เลือก <strong>Linked Devices (อุปกรณ์ที่เชื่อมต่อ)</strong></li>
                          <li>กดปุ่ม <strong>Link a Device (เชื่อมต่ออุปกรณ์)</strong></li>
                          <li>นำกล้องมาสแกน QR Code นี้ เมื่อสแกนสำเร็จสถานะจะเปลี่ยนเป็นสีเขียวทันที!</li>
                        </ol>
                      </div>
                    </div>
                  )}

                  {waQrState?.lastError && (
                    <p className="text-[11px] text-rose-600 font-semibold">
                      ⚠️ {waQrState.lastError}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1 sm:col-span-2">
                    <label className="font-bold text-slate-700">Live Dispatch Mode</label>
                    <select
                      value={config.whatsapp.mode}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          whatsapp: {
                            ...config.whatsapp,
                            mode: e.target.value as 'web_bridge' | 'cloud_api' | 'gateway_api',
                          },
                        })
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2.5 font-bold"
                    >
                      <option value="web_bridge">
                        Live WhatsApp Companion Window / Native App Bridge
                      </option>
                      <option value="cloud_api">
                        Meta WhatsApp Business Cloud API (graph.facebook.com)
                      </option>
                      <option value="gateway_api">
                        WhatsApp QR / REST Gateway API (WAHA / Evolution / UltraMsg)
                      </option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">Default Country Code</label>
                    <Input
                      value={config.whatsapp.defaultCountryCode}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          whatsapp: { ...config.whatsapp, defaultCountryCode: e.target.value },
                        })
                      }
                      placeholder="66"
                      className="h-9 bg-white font-mono"
                    />
                  </div>
                </div>

                {config.whatsapp.mode === 'web_bridge' && (
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700">
                      Preferred WhatsApp App Launch Target
                    </label>
                    <select
                      value={config.whatsapp.launchTarget || 'companion_popup'}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          whatsapp: {
                            ...config.whatsapp,
                            launchTarget: e.target.value as
                              | 'companion_popup'
                              | 'native_app'
                              | 'web_tab',
                          },
                        })
                      }
                      className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2.5 font-bold"
                    >
                      <option value="companion_popup">
                        Docked Companion Popup Window (Side-by-Side WhatsApp Web)
                      </option>
                      <option value="native_app">
                        Installed WhatsApp Desktop / Mobile App (whatsapp:// protocol)
                      </option>
                      <option value="web_tab">New Browser Tab (wa.me)</option>
                    </select>
                  </div>
                )}

                {config.whatsapp.mode === 'cloud_api' && (
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="font-bold text-slate-700">Meta Phone Number ID *</label>
                        <Input
                          value={config.whatsapp.phoneNumberId || ''}
                          onChange={(e) =>
                            setConfig({
                              ...config,
                              whatsapp: { ...config.whatsapp, phoneNumberId: e.target.value },
                            })
                          }
                          placeholder="e.g. 105928374651234"
                          className="h-8 bg-white font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-slate-700">
                          WhatsApp Business Account ID (WABA ID)
                        </label>
                        <Input
                          value={config.whatsapp.businessAccountId || ''}
                          onChange={(e) =>
                            setConfig({
                              ...config,
                              whatsapp: { ...config.whatsapp, businessAccountId: e.target.value },
                            })
                          }
                          placeholder="e.g. 102938475610293"
                          className="h-8 bg-white font-mono"
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <label className="font-bold text-slate-700">
                          Cloud API Permanent / System User Access Token *
                        </label>
                        <Input
                          type="password"
                          value={config.whatsapp.accessToken || ''}
                          onChange={(e) =>
                            setConfig({
                              ...config,
                              whatsapp: { ...config.whatsapp, accessToken: e.target.value },
                            })
                          }
                          placeholder="EAAG..."
                          className="h-8 bg-white font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-slate-700">Webhook Verify Token</label>
                        <div className="flex items-center gap-1.5">
                          <Input
                            value={config.whatsapp.verifyToken || 'tls_whatsapp_verify_2026'}
                            onChange={(e) =>
                              setConfig({
                                ...config,
                                whatsapp: { ...config.whatsapp, verifyToken: e.target.value },
                              })
                            }
                            placeholder="tls_whatsapp_verify_2026"
                            className="h-8 bg-white font-mono"
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              navigator.clipboard.writeText(
                                config.whatsapp.verifyToken || 'tls_whatsapp_verify_2026'
                              );
                              toast.success('Copied Verify Token!');
                            }}
                            className="h-8 px-2 text-[11px] font-bold shrink-0"
                          >
                            <Copy size={12} className="mr-1" /> Copy
                          </Button>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label className="font-bold text-slate-700">
                          Meta App Secret (Optional Signature Check)
                        </label>
                        <Input
                          type="password"
                          value={config.whatsapp.appSecret || ''}
                          onChange={(e) =>
                            setConfig({
                              ...config,
                              whatsapp: { ...config.whatsapp, appSecret: e.target.value },
                            })
                          }
                          placeholder="Optional Meta App Secret..."
                          className="h-8 bg-white font-mono"
                        />
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-white border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="text-[11px] font-bold text-slate-700">
                          Meta Webhook Callback URL (Subscribe to{' '}
                          <code className="text-emerald-700">messages</code> field):
                        </div>
                        <code className="text-[11px] font-mono text-emerald-800 break-all">
                          {typeof window !== 'undefined' && !window.location.origin.includes('localhost')
                            ? `${window.location.origin}/api/webhooks/social`
                            : 'https://app.thatlaundryshop.com/api/webhooks/social'}
                        </code>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const url =
                              typeof window !== 'undefined' && !window.location.origin.includes('localhost')
                                ? `${window.location.origin}/api/webhooks/social`
                                : 'https://app.thatlaundryshop.com/api/webhooks/social';
                            navigator.clipboard.writeText(url);
                            toast.success('Copied Meta WhatsApp Webhook URL!');
                          }}
                          className="h-7 px-2.5 text-[11px] font-bold"
                        >
                          <Copy size={11} className="mr-1" /> Copy Webhook URL
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={testingWaCloud}
                          onClick={async () => {
                            try {
                              setTestingWaCloud(true);
                              setWaCloudTestResult(null);
                              const res = await testWhatsAppCloudApiAction({
                                phoneNumberId: config.whatsapp.phoneNumberId,
                                accessToken: config.whatsapp.accessToken,
                              });
                              setWaCloudTestResult(res);
                              if (res.connected) {
                                toast.success(
                                  `Verified Meta WhatsApp Cloud API: ${
                                    res.verifiedName || 'Connected'
                                  } (${res.displayPhoneNumber || res.phoneNumberId})`
                                );
                              } else {
                                toast.error(res.error || 'Meta Cloud API verification failed');
                              }
                            } catch (err: any) {
                              toast.error(err?.message || 'Failed to test Cloud API');
                            } finally {
                              setTestingWaCloud(false);
                            }
                          }}
                          className="h-7 px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                        >
                          <RefreshCw
                            size={11}
                            className={`mr-1 ${testingWaCloud ? 'animate-spin' : ''}`}
                          />
                          {testingWaCloud ? 'Verifying...' : 'Verify & Test Cloud API'}
                        </Button>
                      </div>
                    </div>

                    {waCloudTestResult && (
                      <div
                        className={`p-2.5 rounded-lg border text-[11px] ${
                          waCloudTestResult.connected
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                            : 'bg-rose-50 border-rose-300 text-rose-800'
                        }`}
                      >
                        {waCloudTestResult.connected ? (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-semibold">
                            <span className="font-black text-emerald-700">
                              ✅ Connected to Meta Graph API v21.0
                            </span>
                            {waCloudTestResult.verifiedName && (
                              <span>
                                Business: <strong>{waCloudTestResult.verifiedName}</strong>
                              </span>
                            )}
                            {waCloudTestResult.displayPhoneNumber && (
                              <span>
                                Phone: <strong>{waCloudTestResult.displayPhoneNumber}</strong>
                              </span>
                            )}
                            {waCloudTestResult.qualityRating && (
                              <span>
                                Quality Rating:{' '}
                                <strong>{waCloudTestResult.qualityRating}</strong>
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="font-bold">⚠️ {waCloudTestResult.error}</div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {config.whatsapp.mode === 'gateway_api' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <label className="font-bold text-slate-700">
                        Gateway Send Endpoint URL
                      </label>
                      <Input
                        value={config.whatsapp.gatewayUrl || ''}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            whatsapp: { ...config.whatsapp, gatewayUrl: e.target.value },
                          })
                        }
                        placeholder="https://your-waha-gateway/api/sendText"
                        className="h-8 bg-white font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-bold text-slate-700">Gateway API Key / Token</label>
                      <Input
                        type="password"
                        value={config.whatsapp.gatewayApiKey || ''}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            whatsapp: { ...config.whatsapp, gatewayApiKey: e.target.value },
                          })
                        }
                        placeholder="API Key..."
                        className="h-8 bg-white font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* 2. LINE OA Live Configuration */}
              <div className="p-4 rounded-xl border border-green-200 bg-green-50/40 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-black text-green-900 text-sm">
                    2. LINE Official Account (@thatlaundryshop & @050ehvzb)
                  </span>
                  <Badge className="bg-[#06C755] text-white font-bold">
                    {liveStatuses?.line?.accountName || 'Verified Live API'}
                  </Badge>
                </div>
                <p className="text-[11px] text-slate-600">
                  Both text messages and uploaded/pasted photos are pushed live to the
                  customer&apos;s LINE app via the LINE Messaging API. Customer replies, photos, and
                  stickers arrive automatically via{' '}
                  <code className="bg-white px-1.5 py-0.5 rounded border font-mono">
                    /api/webhooks/line
                  </code>
                  .
                </p>
              </div>

              {/* 3. Facebook Messenger & Instagram Direct Live Graph API */}
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/30 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-black text-blue-950 text-sm">
                    3. Facebook Messenger & Instagram Direct (Meta Graph API)
                  </span>
                  <Badge className="bg-[#0084FF] text-white font-bold">
                    {config.facebook.pageAccessToken ? 'Live Graph API' : 'Webhook Ready'}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600">Facebook Page Name</label>
                    <Input
                      value={config.facebook.pageName}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          facebook: { ...config.facebook, pageName: e.target.value },
                        })
                      }
                      className="h-8 text-xs bg-white"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600">
                      Page Access Token (for live outbound push)
                    </label>
                    <Input
                      type="password"
                      value={config.facebook.pageAccessToken || ''}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          facebook: { ...config.facebook, pageAccessToken: e.target.value },
                        })
                      }
                      placeholder="EAA..."
                      className="h-8 text-xs bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600">Instagram Handle</label>
                    <Input
                      value={config.instagram.accountHandle}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          instagram: { ...config.instagram, accountHandle: e.target.value },
                        })
                      }
                      className="h-8 text-xs bg-white"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600">
                      Instagram Access Token (optional if using Page Token)
                    </label>
                    <Input
                      type="password"
                      value={config.instagram.accessToken || ''}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          instagram: { ...config.instagram, accessToken: e.target.value },
                        })
                      }
                      placeholder="EAA..."
                      className="h-8 text-xs bg-white font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* 4. Telegram Bot Live Polling & Push */}
              <div className="p-4 rounded-xl border border-sky-200 bg-sky-50/40 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-black text-sky-950 text-sm">
                    4. Telegram Bot API (Live 3s Polling & Push)
                  </span>
                  <Badge className="bg-[#229ED9] text-white font-bold">
                    {config.telegram.botToken ? 'Live Polling Active' : 'Ready'}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600">Bot Username</label>
                    <Input
                      value={config.telegram.botUsername}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          telegram: { ...config.telegram, botUsername: e.target.value },
                        })
                      }
                      placeholder="@ThatLaundryShopBot"
                      className="h-8 text-xs bg-white"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600">
                      Telegram BotFather Token (works live even on localhost!)
                    </label>
                    <Input
                      type="password"
                      value={config.telegram.botToken || ''}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          telegram: { ...config.telegram, botToken: e.target.value },
                        })
                      }
                      placeholder="123456789:AAH..."
                      className="h-8 text-xs bg-white font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* 5. Gmail / Email 2-Way IMAP & SMTP Sync */}
              <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50/40 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-xs text-rose-900">
                      5. Gmail / Email Channel (2-Way IMAP &amp; SMTP Sync)
                    </span>
                    <label className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(config.email?.enabled)}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            email: {
                              emailAddress: config.email?.emailAddress || '',
                              appPassword: config.email?.appPassword || '',
                              displayName: config.email?.displayName || 'That Laundry Shop',
                              imapHost: config.email?.imapHost || 'imap.gmail.com',
                              smtpHost: config.email?.smtpHost || 'smtp.gmail.com',
                              enabled: e.target.checked,
                            },
                          })
                        }
                        className="rounded border-slate-300"
                      />
                      <span>Enable</span>
                    </label>
                    <label className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.email?.filterAutomatedEmails !== false}
                        onChange={(e) =>
                          setConfig({
                            ...config,
                            email: {
                              enabled: config.email?.enabled ?? true,
                              emailAddress: config.email?.emailAddress || '',
                              appPassword: config.email?.appPassword || '',
                              displayName: config.email?.displayName || 'That Laundry Shop',
                              imapHost: config.email?.imapHost || 'imap.gmail.com',
                              smtpHost: config.email?.smtpHost || 'smtp.gmail.com',
                              filterAutomatedEmails: e.target.checked,
                            },
                          })
                        }
                        className="rounded border-slate-300"
                      />
                      <span>กรองเมลโฆษณา / No-Reply</span>
                    </label>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      config.email?.enabled && config.email?.emailAddress && config.email?.appPassword
                        ? 'bg-emerald-600 text-white'
                        : 'bg-rose-600 text-white'
                    }`}
                  >
                    {config.email?.enabled && config.email?.emailAddress && config.email?.appPassword
                      ? 'Gmail Ready'
                      : 'Setup Required'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600">
                      Gmail Address (อีเมลร้าน)
                    </label>
                    <Input
                      value={config.email?.emailAddress || ''}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          email: {
                            enabled: config.email?.enabled ?? true,
                            appPassword: config.email?.appPassword || '',
                            displayName: config.email?.displayName || 'That Laundry Shop',
                            imapHost: config.email?.imapHost || 'imap.gmail.com',
                            smtpHost: config.email?.smtpHost || 'smtp.gmail.com',
                            emailAddress: e.target.value,
                          },
                        })
                      }
                      placeholder="info@thatlaundryshop.com or xxx@gmail.com"
                      className="h-8 text-xs bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600">
                      Sender Name (ชื่อผู้ส่งเวลาตอบกลับ)
                    </label>
                    <Input
                      value={config.email?.displayName || ''}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          email: {
                            enabled: config.email?.enabled ?? true,
                            emailAddress: config.email?.emailAddress || '',
                            appPassword: config.email?.appPassword || '',
                            imapHost: config.email?.imapHost || 'imap.gmail.com',
                            smtpHost: config.email?.smtpHost || 'smtp.gmail.com',
                            displayName: e.target.value,
                          },
                        })
                      }
                      placeholder="That Laundry Shop"
                      className="h-8 text-xs bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[10px] font-bold text-slate-600">
                      Gmail App Password (รหัสผ่านแอป 16 หลักจาก Google Account → Security → App Passwords)
                    </label>
                    <Input
                      type="password"
                      value={config.email?.appPassword || ''}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          email: {
                            enabled: config.email?.enabled ?? true,
                            emailAddress: config.email?.emailAddress || '',
                            displayName: config.email?.displayName || 'That Laundry Shop',
                            imapHost: config.email?.imapHost || 'imap.gmail.com',
                            smtpHost: config.email?.smtpHost || 'smtp.gmail.com',
                            appPassword: e.target.value,
                          },
                        })
                      }
                      placeholder="xxxx xxxx xxxx xxxx"
                      className="h-8 text-xs bg-white font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={testingGmail}
                    onClick={async () => {
                      setTestingGmail(true);
                      try {
                        const res = await testGmailConnectionAction({
                          emailAddress: config.email?.emailAddress,
                          appPassword: config.email?.appPassword,
                          imapHost: config.email?.imapHost,
                        });
                        if (res.ok) {
                          toast.success(
                            `เชื่อมต่อ Gmail สำเร็จ! พบอีเมลใน INBOX ${res.mailboxCount ?? 0} ฉบับ`
                          );
                        } else {
                          toast.error(res.error || 'เชื่อมต่อ Gmail ไม่สำเร็จ');
                        }
                      } finally {
                        setTestingGmail(false);
                      }
                    }}
                    className="h-7.5 px-3 text-[11px] font-bold rounded-lg border-rose-300 text-rose-700 hover:bg-rose-100 cursor-pointer"
                  >
                    {testingGmail ? 'Testing...' : 'Test Gmail Connection'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={syncingGmail}
                    onClick={async () => {
                      setSyncingGmail(true);
                      try {
                        const res = await syncGmailInboxAction({
                          limit: 30,
                          emailAddress: config.email?.emailAddress,
                          appPassword: config.email?.appPassword,
                          displayName: config.email?.displayName,
                          imapHost: config.email?.imapHost,
                        });
                        if (res.ok) {
                          toast.success(`ซิงค์ Gmail สำเร็จ (ดึงอีเมลใหม่ ${res.imported} ฉบับ)`);
                          await syncLiveInboxNow(true);
                        } else {
                          toast.error(res.error || 'ซิงค์ Gmail ไม่สำเร็จ');
                        }
                      } finally {
                        setSyncingGmail(false);
                      }
                    }}
                    className="h-7.5 px-3 text-[11px] font-bold rounded-lg border-emerald-300 text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                  >
                    {syncingGmail ? 'Syncing...' : 'Sync Gmail Now'}
                  </Button>
                  <span className="text-[10px] text-slate-500">
                    เปิด 2-Step Verification ใน Google → สร้าง App Password 16 หลักมาวาง แล้วกด Save
                  </span>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsSettingsOpen(false)}
              className="h-9 text-xs font-bold rounded-xl"
            >
              Close
            </Button>
            <Button
              disabled={savingSettings}
              onClick={handleSaveConfig}
              className="h-9 px-4 bg-slate-900 text-white text-xs font-bold rounded-xl"
            >
              Save Live Channel Settings
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* ================================================================ */}
      {/* MODAL 5: EMBEDDED DISTANCE & DELIVERY FEE CALCULATOR             */}
      {/* ================================================================ */}
      <Dialog open={isDistanceCalOpen} onOpenChange={setIsDistanceCalOpen}>
        <DialogContent className="sm:max-w-[95vw] lg:max-w-6xl p-0 rounded-2xl overflow-hidden border-slate-200 bg-slate-50">
          <DialogHeader className="sr-only">
            <DialogTitle>Distance & Delivery Fee Calculator</DialogTitle>
          </DialogHeader>
          {isDistanceCalOpen && (
            <AdminFeeCalculator
              embeddedModal
              onNavigateToPois={
                onNavigateToPois
                  ? () => {
                      setIsDistanceCalOpen(false);
                      onNavigateToPois();
                    }
                  : undefined
              }
              onCreateOrder={
                onCreateOrderFromCalculator
                  ? (payload) => {
                      setIsDistanceCalOpen(false);
                      onCreateOrderFromCalculator(payload);
                    }
                  : undefined
              }
              onInsertQuoteToChat={(quoteText) => {
                setComposerText((prev) => (prev.trim() ? `${prev.trim()}\n\n${quoteText}` : quoteText));
                setIsDistanceCalOpen(false);
                toast.success('Inserted delivery fee quote into chat composer!');
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <SocialAiReplyModal
        open={isAiSettingsOpen}
        onClose={() => setIsAiSettingsOpen(false)}
        config={aiConfig}
        geminiConfigured={aiGeminiConfigured}
        isAfterHoursNow={aiIsAfterHoursNow}
        onSave={handleSaveAiConfig}
      />

      <SocialQuickRepliesModal
        open={isQuickRepliesModalOpen}
        onClose={() => setIsQuickRepliesModalOpen(false)}
        templates={quickTemplates}
        onSaveTemplates={handleSaveQuickTemplates}
        onInsertTemplate={activeConversation ? handleApplyTemplate : undefined}
      />
    </div>
  );
}, (prevProps, nextProps) => {
  // When Live Chat is hidden in the background (user is on All Jobs / Dashboard / CRM),
  // skip re-rendering on background jobs/customers updates until the user switches back to Inbox.
  if (prevProps.isHidden && nextProps.isHidden) {
    return true;
  }
  return (
    prevProps.isHidden === nextProps.isHidden &&
    prevProps.currentUser === nextProps.currentUser &&
    prevProps.customers === nextProps.customers &&
    prevProps.jobs === nextProps.jobs &&
    prevProps.shops === nextProps.shops &&
    prevProps.onCreateJobForCustomer === nextProps.onCreateJobForCustomer &&
    prevProps.onEditJob === nextProps.onEditJob &&
    prevProps.onCreateOrderFromCalculator === nextProps.onCreateOrderFromCalculator &&
    prevProps.onNavigateToPois === nextProps.onNavigateToPois
  );
});
