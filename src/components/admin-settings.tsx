import { useState, useEffect, useRef, useCallback, useSyncExternalStore, useMemo } from "react";
import { Save, Copy, Edit3, Trash2, Settings2, Store, MapPin, Plus, Key, Coins, QrCode, Printer, CreditCard, RotateCcw, Building, Search, Tag, Sparkles, Banknote, CheckCircle2, AlertCircle, Usb, RefreshCw, Ticket, Clock, ShieldCheck, Eye, EyeOff, SlidersHorizontal, Compass, Percent, Shield, ArrowRight, Check, X, Layers, Cpu, CreditCard as CardIcon, Send, ExternalLink, Lock } from "lucide-react";
import { priceListStore, serviceStore, shopStore, settingsStore, type PriceList, type PriceListItem, type ShopLocation } from "@/lib/store";
import { 
  type PaymentChannelItem, 
  type PaymentChannelType, 
  getPaymentChannels, 
  PAYMENT_TYPE_LABELS, 
  DEFAULT_PAYMENT_CHANNELS 
} from "@/lib/payment-channels";
import { 
  getCashDrawerStatus, 
  pairCashDrawer, 
  kickCashDrawer, 
  type CashDrawerStatus 
} from "@/lib/cash-drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { LocationInput } from "@/components/location-input";
import { getWiseLiveBalancesAction, getWiseRecentTransactionsAction, testWiseApiConnectionAction, saveWiseApiCredentialsAction } from "@/actions/wise";
import type { WiseBalanceItem, WiseActivityItem } from "@/lib/wise";
import { testLineOaConnectionAction, saveLineOaSettingsAction, getLineOaContactsAction, syncLineOaFollowersAction } from "@/actions/line";
import type { LineContactRecord } from "@/lib/line";
import { getSupplyPermissionsAction, saveSupplyPermissionsAction } from "@/actions/db";
import {
  getTelegramAuthSettingsAction,
  saveTelegramAuthSettingsAction,
  testTelegramAuthBotAction,
  registerTelegramAuthWebhookAction,
  createMyTelegramLinkAction,
  pollMyTelegramLinkAction,
} from "@/actions/telegram-auth";
import type { StaffTelegramLinkRecord } from "@/lib/telegram-auth";
import {
  SUPPLY_PERMISSION_ROLES,
  DEFAULT_SUPPLY_ROLE_PERMISSIONS,
  normalizeSupplyPermissionsMap,
  type SupplyPermissionsMap,
  type SupplyRolePermissionEntry,
} from "@/types/supply-order";

export function AdminSettings() {
  const priceLists = useSyncExternalStore(priceListStore.subscribe, priceListStore.getSnapshot, priceListStore.getSnapshot);
  const services = useSyncExternalStore(serviceStore.subscribe, serviceStore.getSnapshot, serviceStore.getSnapshot);
  const shopLocations = useSyncExternalStore(shopStore.subscribe, shopStore.getSnapshot, shopStore.getSnapshot);
  const systemSettings = useSyncExternalStore(settingsStore.subscribe, settingsStore.getSnapshot, settingsStore.getSnapshot);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingList, setEditingList] = useState<PriceList | null>(null);
  const [name, setName] = useState("");
  const [servicePrices, setServicePrices] = useState<Record<string, number>>({});
  const [isCorporateCatalog, setIsCorporateCatalog] = useState(true);
  const [customItems, setCustomItems] = useState<PriceListItem[]>([]);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [showGoogleApiKey, setShowGoogleApiKey] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState<"all" | "pricing" | "branches" | "payments" | "pos" | "permissions" | "system">("all");
  const [settingsSearch, setSettingsSearch] = useState("");

  // Order Supplies Role Permissions State
  const [supplyPermissions, setSupplyPermissions] = useState<SupplyPermissionsMap>(DEFAULT_SUPPLY_ROLE_PERMISSIONS);
  const [savingSupplyPerms, setSavingSupplyPerms] = useState(false);

  const [isShopModalOpen, setIsShopModalOpen] = useState(false);
  const [editingShop, setEditingShop] = useState<ShopLocation | null>(null);
  const [shopName, setShopName] = useState("");
  const [shopAddress, setShopAddress] = useState("");
  const [shopCoords, setShopCoords] = useState({ lat: 13.736717, lng: 100.523186 });
  const [shopNoCommission, setShopNoCommission] = useState(false);
  const [shopIsPosEnabled, setShopIsPosEnabled] = useState(false);
  const [shopArea, setShopArea] = useState("BKK");
  const [shopLogoUrl, setShopLogoUrl] = useState("");
  const [shopPhone, setShopPhone] = useState("");
  const [shopTaxId, setShopTaxId] = useState("");
  const [shopAddressFull, setShopAddressFull] = useState("");
  const [shopProformaQrUrl, setShopProformaQrUrl] = useState("");
  const [isUploadingQr, setIsUploadingQr] = useState(false);
  const qrFileInputRef = useRef<HTMLInputElement>(null);

  const [receiptPaperSize, setReceiptPaperSize] = useState("80mm");
  const [currentLanguage, setCurrentLanguage] = useState("th");

  // Cash Drawer Settings
  const [cashDrawerAutoOpenOnPay, setCashDrawerAutoOpenOnPay] = useState(true);
  const [cashDrawerAutoOpenOnPrint, setCashDrawerAutoOpenOnPrint] = useState(true);
  const [cashDrawerShowManualButton, setCashDrawerShowManualButton] = useState(true);
  const [posAutoApplyVoucher, setPosAutoApplyVoucher] = useState(false);
  const [drawerStatus, setDrawerStatus] = useState<CashDrawerStatus>({ supported: true, isPaired: false });
  const [isPairingDrawer, setIsPairingDrawer] = useState(false);
  const [isTestingDrawer, setIsTestingDrawer] = useState(false);

  const [googleApiKey, setGoogleApiKey] = useState("");
  const [enableGoogleApi, setEnableGoogleApi] = useState(false);
  const [commissionRateInput, setCommissionRateInput] = useState("2");
  const [enablePromptPay, setEnablePromptPay] = useState(false);
  const [ppSettings, setPpSettings] = useState<Record<string, string>>({});

  const [vatTypeInput, setVatTypeInput] = useState("none");
  const [vatRateInput, setVatRateInput] = useState("7");
  const [sessionTimeoutInput, setSessionTimeoutInput] = useState("20");
  const [enableCustomerPortal, setEnableCustomerPortal] = useState(false);
  const [enableItemCountQc, setEnableItemCountQc] = useState(true);
  const [enableWise, setEnableWise] = useState(true);
  const [wiseTag, setWiseTag] = useState("");
  const [wiseEmail, setWiseEmail] = useState("");
  const [wiseAccountName, setWiseAccountName] = useState("");
  const [wiseQrUrl, setWiseQrUrl] = useState("");
  const [wiseBankDetails, setWiseBankDetails] = useState("");
  const [wiseInstructions, setWiseInstructions] = useState("");
  const [isUploadingWiseQr, setIsUploadingWiseQr] = useState(false);
  const [wiseApiToken, setWiseApiToken] = useState("");
  const [wiseProfileId, setWiseProfileId] = useState("47558107");
  const [wiseConnectedName, setWiseConnectedName] = useState("THAT LAUNDRY SHOP CO., LTD");
  const [wiseBalances, setWiseBalances] = useState<WiseBalanceItem[]>([]);
  const [wiseActivities, setWiseActivities] = useState<WiseActivityItem[]>([]);
  const [isLoadingWiseApi, setIsLoadingWiseApi] = useState(false);
  const [showWiseToken, setShowWiseToken] = useState(false);
  const wiseQrInputRef = useRef<HTMLInputElement>(null);

  // LINE Official Account (LINE OA) Integration State
  const [enableLineOa, setEnableLineOa] = useState(true);
  const [lineChannelAccessToken, setLineChannelAccessToken] = useState("");
  const [lineChannelSecret, setLineChannelSecret] = useState("");
  const [lineBasicId, setLineBasicId] = useState("@thatlaundryshop");
  const [lineBotName, setLineBotName] = useState("ThatLaundryShop");
  const [lineAutoSendDeliveryPhoto, setLineAutoSendDeliveryPhoto] = useState(true);
  const [showLineToken, setShowLineToken] = useState(false);
  const [isLoadingLineApi, setIsLoadingLineApi] = useState(false);
  const [lineContacts, setLineContacts] = useState<LineContactRecord[]>([]);

  // Telegram 2FA & Forgot Password Auth State
  const [tgAuthEnabled, setTgAuthEnabled] = useState(false);
  const [tgRequireAllUsers, setTgRequireAllUsers] = useState(true);
  const [tgRequireBindingOnLogin, setTgRequireBindingOnLogin] = useState(true);
  const [tgTrustDeviceDays, setTgTrustDeviceDays] = useState("30");
  const [tgBotToken, setTgBotToken] = useState("");
  const [tgBotUsername, setTgBotUsername] = useState("");
  const [tgHasBotToken, setTgHasBotToken] = useState(false);
  const [showTgBotToken, setShowTgBotToken] = useState(false);
  const [tgLinkedCount, setTgLinkedCount] = useState(0);
  const [tgTotalStaffCount, setTgTotalStaffCount] = useState(0);
  const [tgWebhookUrl, setTgWebhookUrl] = useState("");
  const [tgMyLink, setTgMyLink] = useState<StaffTelegramLinkRecord | null>(null);
  const [tgQuickLinkUrl, setTgQuickLinkUrl] = useState("");
  const [isLoadingTgAuth, setIsLoadingTgAuth] = useState(false);
  const [isTestingTgAuth, setIsTestingTgAuth] = useState(false);
  const [tgAuthLoaded, setTgAuthLoaded] = useState(false);

  const loadTelegramAuthSettings = useCallback(async () => {
    try {
      const res = await getTelegramAuthSettingsAction();
      if (res.success && res.config) {
        setTgAuthEnabled(res.config.enabled);
        setTgRequireAllUsers(res.config.requireAllUsers);
        setTgRequireBindingOnLogin(res.config.requireBindingOnLogin);
        setTgTrustDeviceDays(String(res.config.trustDeviceDays));
        setTgHasBotToken(res.config.hasBotToken);
        if (res.config.botTokenMasked) {
          setTgBotToken(res.config.botTokenMasked);
        }
        setTgBotUsername(res.config.botUsername || "");
        setTgLinkedCount(res.linkedStaffCount ?? 0);
        setTgTotalStaffCount(res.totalActiveStaffCount ?? 0);
        setTgWebhookUrl(res.webhookInfo?.url || "");
        setTgMyLink(res.myLink ?? null);
        setTgAuthLoaded(true);
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (tgAuthLoaded) return;
    if (activeSettingsTab === "all" || activeSettingsTab === "system") {
      loadTelegramAuthSettings();
    }
  }, [activeSettingsTab, tgAuthLoaded, loadTelegramAuthSettings]);

  useEffect(() => {
    if (!tgQuickLinkUrl || tgMyLink) return;
    const interval = setInterval(async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const res = await pollMyTelegramLinkAction();
      if (res.success && res.link) {
        setTgMyLink(res.link);
        setTgQuickLinkUrl("");
        setTgLinkedCount((c) => c + 1);
        toast.success(`ผูกบัญชี Telegram (${res.link.telegramUsername ? "@" + res.link.telegramUsername : res.link.telegramChatId}) สำเร็จ!`);
      }
    }, 2500);
    return () => clearInterval(interval);
  }, [tgQuickLinkUrl, tgMyLink]);

  const handleTestTgAuthBot = async () => {
    setIsTestingTgAuth(true);
    try {
      const res = await testTelegramAuthBotAction(tgBotToken, tgMyLink?.telegramChatId);
      if (res.success && res.bot) {
        if (res.bot.username) setTgBotUsername(res.bot.username);
        toast.success(
          `เชื่อมต่อ Telegram Bot @${res.bot.username} สำเร็จ!${res.sentTestMessage ? " (ส่งข้อความทดสอบเข้าแชทแล้ว)" : ""}`
        );
      } else {
        toast.error(res.error || "ทดสอบเชื่อมต่อ Telegram Bot ไม่สำเร็จ");
      }
    } catch (err: any) {
      toast.error(err?.message || "Telegram Bot test failed");
    } finally {
      setIsTestingTgAuth(false);
    }
  };

  const handleSaveTgAuthSettings = async () => {
    setIsLoadingTgAuth(true);
    try {
      const res = await saveTelegramAuthSettingsAction({
        enabled: tgAuthEnabled,
        requireAllUsers: tgRequireAllUsers,
        requireBindingOnLogin: tgRequireBindingOnLogin,
        trustDeviceDays: Number(tgTrustDeviceDays) || 0,
        botToken: tgBotToken,
        botUsername: tgBotUsername,
      });
      if (res.success && res.config) {
        setTgAuthEnabled(res.config.enabled);
        setTgHasBotToken(res.config.hasBotToken);
        if (res.config.botTokenMasked) setTgBotToken(res.config.botTokenMasked);
        setTgBotUsername(res.config.botUsername || "");
        toast.success("บันทึกการตั้งค่า Telegram 2FA & Forgot Password เรียบร้อยแล้ว!");
      } else {
        toast.error(res.error || "บันทึกการตั้งค่า Telegram 2FA ไม่สำเร็จ");
      }
    } catch (err: any) {
      toast.error(err?.message || "Save failed");
    } finally {
      setIsLoadingTgAuth(false);
    }
  };

  const handleRegisterTgAuthWebhook = async () => {
    if (typeof window === "undefined") return;
    setIsLoadingTgAuth(true);
    try {
      const res = await registerTelegramAuthWebhookAction(window.location.origin);
      if (res.success && res.webhookUrl) {
        setTgWebhookUrl(res.webhookUrl);
        toast.success(`ตั้งค่า Webhook สำเร็จ: ${res.webhookUrl}`);
      } else {
        toast.error(res.error || "ตั้งค่า Webhook ไม่สำเร็จ");
      }
    } catch (err: any) {
      toast.error(err?.message || "Webhook registration failed");
    } finally {
      setIsLoadingTgAuth(false);
    }
  };

  const handleGenerateMyTgLink = async () => {
    const res = await createMyTelegramLinkAction();
    if (res.success && res.deepLinkUrl) {
      setTgQuickLinkUrl(res.deepLinkUrl);
      toast.info("กดปุ่ม 'เปิด Telegram' หรือสแกน QR แล้วกด Start เพื่อผูกบัญชี");
    } else {
      toast.error(res.error || "กรุณาบันทึก Bot Token ก่อนสร้างลิงก์ผูกบัญชี");
    }
  };

  const handleToggleCustomerPortal = async (nextVal: boolean) => {
    setEnableCustomerPortal(nextVal);
    try {
      await settingsStore.updateSetting("enableCustomerPortal", nextVal ? "true" : "false");
      toast.success(
        nextVal
          ? "เปิดใช้งาน Customer Portal (/portal) สำหรับลูกค้าทั่วไปเรียบร้อยแล้ว"
          : "ปิด Customer Portal แล้ว (ผู้ที่เข้า /portal จะถูกดีดไปหน้า /login ทันที — ทีมงานยังเข้าผ่านปุ่ม Preview ได้)"
      );
    } catch (err) {
      toast.error("Failed to save setting: " + (err instanceof Error ? err.message : "Unknown error"));
    }
  };

  const handleToggleItemCountQc = async (nextVal: boolean) => {
    setEnableItemCountQc(nextVal);
    try {
      await settingsStore.updateSetting("enableItemCountQc", nextVal ? "true" : "false");
      toast.success(
        nextVal
          ? "Activated Laundry Item Count & Department QC System (เปิดระบบตรวจนับผ้าแยกแผนกเรียบร้อยแล้ว)"
          : "Deactivated Laundry Item Count & Department QC System (ปิดระบบตรวจนับผ้าแยกแผนกแล้ว)"
      );
    } catch (err) {
      toast.error("Failed to save setting: " + (err instanceof Error ? err.message : "Unknown error"));
    }
  };

  const handleSaveSessionTimeout = async (valStr?: string) => {
    const raw = (valStr !== undefined ? valStr : sessionTimeoutInput).trim();
    const num = Number(raw);
    if (raw === "" || isNaN(num) || num < 0) {
      toast.error("กรุณาระบุจำนวนนาทีที่ถูกต้อง (0 = ปิดใช้งาน)");
      return;
    }
    const cleanVal = String(Math.floor(num));
    setSessionTimeoutInput(cleanVal);
    try {
      await settingsStore.updateSetting("sessionTimeoutMinutes", cleanVal);
      if (typeof window !== "undefined") {
        localStorage.setItem("tls_session_timeout_mins", cleanVal);
      }
      toast.success(
        cleanVal === "0"
          ? "ปิดระบบตัด Session อัตโนมัติเรียบร้อยแล้ว"
          : `ตั้งเวลา Idle Session Timeout เป็น ${cleanVal} นาที เรียบร้อยแล้ว`
      );
    } catch (err) {
      toast.error("Failed to save setting: " + (err instanceof Error ? err.message : "Unknown error"));
    }
  };

  const handleSaveVatSetting = async (key: string, value: string) => {
    try {
      await settingsStore.updateSetting(key, value);
      toast.success("VAT setting updated successfully");
    } catch (err) {
      toast.error("Failed to save setting: " + (err instanceof Error ? err.message : "Unknown error"));
    }
  };

  // Payment Channels State
  const paymentChannels = getPaymentChannels(systemSettings);
  const [isChannelModalOpen, setIsChannelModalOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<PaymentChannelItem | null>(null);
  const [channelName, setChannelName] = useState("");
  const [channelType, setChannelType] = useState<PaymentChannelType>("transfer");
  const [channelEnabled, setChannelEnabled] = useState(true);
  const [channelRequiresMember, setChannelRequiresMember] = useState(false);
  const [deletingChannel, setDeletingChannel] = useState<PaymentChannelItem | null>(null);

  const handleSavePaymentChannels = async (newChannels: PaymentChannelItem[]) => {
    try {
      await settingsStore.updateSetting("paymentChannels", JSON.stringify(newChannels));
      toast.success("บันทึกช่องทางการชำระเงินเรียบร้อยแล้ว");
    } catch (err) {
      toast.error("บันทึกล้มเหลว: " + (err instanceof Error ? err.message : "Unknown error"));
    }
  };

  const handleOpenAddChannel = () => {
    setEditingChannel(null);
    setChannelName("");
    setChannelType("transfer");
    setChannelEnabled(true);
    setChannelRequiresMember(false);
    setIsChannelModalOpen(true);
  };

  const handleOpenEditChannel = (ch: PaymentChannelItem) => {
    setEditingChannel(ch);
    setChannelName(ch.name);
    setChannelType(ch.type);
    setChannelEnabled(ch.enabled);
    setChannelRequiresMember(!!ch.requiresMember);
    setIsChannelModalOpen(true);
  };

  const handleToggleChannel = async (id: string) => {
    const updated = paymentChannels.map((c) =>
      c.id === id ? { ...c, enabled: !c.enabled } : c
    );
    await handleSavePaymentChannels(updated);
  };

  const handleSubmitChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!channelName.trim()) {
      toast.error("กรุณาระบุชื่อช่องทางการชำระเงิน");
      return;
    }

    let updated: PaymentChannelItem[];
    if (editingChannel) {
      updated = paymentChannels.map((c) =>
        c.id === editingChannel.id
          ? {
              ...c,
              name: channelName.trim(),
              type: channelType,
              enabled: channelEnabled,
              requiresMember: channelRequiresMember,
            }
          : c
      );
    } else {
      if (paymentChannels.some((c) => c.name.toLowerCase() === channelName.trim().toLowerCase())) {
        toast.error("มีชื่อช่องทางการชำระเงินนี้อยู่แล้ว");
        return;
      }
      const newId = "channel_" + Date.now();
      const newChannel: PaymentChannelItem = {
        id: newId,
        name: channelName.trim(),
        type: channelType,
        enabled: channelEnabled,
        requiresMember: channelRequiresMember,
        isSystem: false,
      };
      updated = [...paymentChannels, newChannel];
    }

    await handleSavePaymentChannels(updated);
    setIsChannelModalOpen(false);
  };

  const handleConfirmDeleteChannel = async () => {
    if (!deletingChannel) return;
    const updated = paymentChannels.filter((c) => c.id !== deletingChannel.id);
    await handleSavePaymentChannels(updated);
    setDeletingChannel(null);
    toast.success(`ลบช่องทาง "${deletingChannel.name}" เรียบร้อยแล้ว`);
  };

  const handleResetDefaultChannels = async () => {
    if (confirm("ต้องการรีเซ็ตช่องทางการชำระเงินกลับเป็นค่าเริ่มต้น 7 ช่องทางใช่หรือไม่?")) {
      await handleSavePaymentChannels(DEFAULT_PAYMENT_CHANNELS);
    }
  };
  
  useEffect(() => {
    if (systemSettings) {
      setGoogleApiKey(systemSettings.googleMapsApiKey || "");
      setEnableGoogleApi(systemSettings.enableGoogleApi === "true");
      setCommissionRateInput(systemSettings.riderCommissionPerKm || "2");
      setEnablePromptPay(systemSettings.enablePromptPay === "true");
      setReceiptPaperSize(systemSettings.receiptPaperSize || "80mm");
      setCurrentLanguage(systemSettings.language || "th");
      setVatTypeInput(systemSettings.vatType || "none");
      setVatRateInput(systemSettings.vatRate || "7");
      setSessionTimeoutInput(systemSettings.sessionTimeoutMinutes ?? "20");
      setEnableCustomerPortal(systemSettings.enableCustomerPortal === "true");
      setEnableItemCountQc(systemSettings.enableItemCountQc !== "false");
      setEnableWise(systemSettings.enableWise !== "false");
      setWiseTag(systemSettings.wiseTag || "");
      setWiseEmail(systemSettings.wiseEmail || "");
      setWiseAccountName(systemSettings.wiseAccountName || "");
      setWiseQrUrl(systemSettings.wiseQrUrl || "");
      setWiseBankDetails(systemSettings.wiseBankDetails || "");
      setWiseInstructions(systemSettings.wiseInstructions || "");

      // LINE OA settings (secrets stay on server; inputs only send replacement values)
      setEnableLineOa(systemSettings.enableLineOa !== "false");
      setLineBasicId(systemSettings.lineBasicId || "@thatlaundryshop");
      setLineBotName(systemSettings.lineBotName || "ThatLaundryShop");
      setLineAutoSendDeliveryPhoto(systemSettings.lineAutoSendDeliveryPhoto !== "false");

      // Cash drawer settings
      setCashDrawerAutoOpenOnPay(systemSettings.cashDrawerAutoOpenOnPay !== "false");
      setCashDrawerAutoOpenOnPrint(systemSettings.cashDrawerAutoOpenOnPrint !== "false");
      setCashDrawerShowManualButton(systemSettings.cashDrawerShowManualButton !== "false");
      setPosAutoApplyVoucher(systemSettings.posAutoApplyVoucher === "true");
      
      const pp: Record<string, string> = {};
      pp["global_id"] = systemSettings.promptpayId_global || "";
      pp["global_name"] = systemSettings.promptpayName_global || "";
      shopLocations.forEach(shop => {
        pp[`id_${shop.id}`] = systemSettings[`promptpayId_${shop.id}`] || "";
        pp[`name_${shop.id}`] = systemSettings[`promptpayName_${shop.id}`] || "";
      });
      setPpSettings(pp);
    }
  }, [systemSettings, shopLocations]);

  // Initial check of cash drawer hardware pairing & supply permissions on component mount
  useEffect(() => {
    getCashDrawerStatus().then(status => {
      setDrawerStatus(status);
    }).catch(() => {});

    getSupplyPermissionsAction().then(res => {
      if (res?.permissions) {
        setSupplyPermissions(normalizeSupplyPermissionsMap(res.permissions));
      }
    }).catch(() => {});
  }, []);

  const handleToggleSupplyPermission = (
    roleKey: string,
    field: keyof SupplyRolePermissionEntry
  ) => {
    setSupplyPermissions(prev => {
      const current = prev[roleKey] || {
        canProcessOrder: false,
        canCreateItem: false,
        canMakeOrder: false,
        canRequestOrder: false,
      };
      return {
        ...prev,
        [roleKey]: {
          ...current,
          [field]: !current[field],
        },
      };
    });
  };

  const handleSaveSupplyPermissions = async () => {
    setSavingSupplyPerms(true);
    try {
      const res = await saveSupplyPermissionsAction(supplyPermissions);
      if (res.success && res.permissions) {
        setSupplyPermissions(res.permissions);
        toast.success("บันทึกการตั้งค่า Permission สำหรับเมนู Order Supplies เรียบร้อยแล้ว");
      } else {
        toast.error(res.error || "บันทึกการตั้งค่า Permission ไม่สำเร็จ");
      }
    } catch (err: any) {
      toast.error("เกิดข้อผิดพลาด: " + (err?.message || "Unknown error"));
    } finally {
      setSavingSupplyPerms(false);
    }
  };

  const handleResetDefaultSupplyPermissions = async () => {
    const defaults = normalizeSupplyPermissionsMap(DEFAULT_SUPPLY_ROLE_PERMISSIONS);
    setSupplyPermissions(defaults);
    setSavingSupplyPerms(true);
    try {
      const res = await saveSupplyPermissionsAction(defaults);
      if (res.success) {
        toast.success("รีเซ็ตสิทธิ์ Order Supplies เป็นค่ามาตรฐาน (CSO=Processing, Marketing=Create Item, Branch Manager=Make & Request Order) เรียบร้อยแล้ว");
      }
    } catch {} finally {
      setSavingSupplyPerms(false);
    }
  };

  const handlePairDrawer = async () => {
    setIsPairingDrawer(true);
    try {
      const res = await pairCashDrawer();
      if (res.success) {
        toast.success(`Cash drawer connected: ${res.portInfo || ""}`);
        const status = await getCashDrawerStatus();
        setDrawerStatus(status);
      } else if (res.error && res.error !== "User cancelled device pairing.") {
        toast.error(res.error);
      }
    } finally {
      setIsPairingDrawer(false);
    }
  };

  const handleTestKick = async () => {
    setIsTestingDrawer(true);
    try {
      const res = await kickCashDrawer();
      if (res.success) {
        toast.success("Cash drawer test kick signal sent successfully!");
      } else {
        toast.error(res.error || "Failed to trigger cash drawer. Please check device pairing.");
      }
    } finally {
      setIsTestingDrawer(false);
    }
  };

  const [isVerifyingKey, setIsVerifyingKey] = useState(false);

  const handleSaveApiSettings = async () => {
    if (enableGoogleApi && googleApiKey) {
      setIsVerifyingKey(true);
      try {
        // Test the API key by making a simple request
        const { authFetch } = await import("@/lib/api");
        const res = await authFetch(`/api/places?query=test&key=${encodeURIComponent(googleApiKey.trim())}`);
        const data = await res.json();
        
        if (!res.ok || data.error) {
          toast.error("Invalid API Key or API is not enabled on Google Cloud");
          setIsVerifyingKey(false);
          return;
        }
      } catch {
        toast.error("Failed to verify API Key. Please check your connection.");
        setIsVerifyingKey(false);
        return;
      }
      setIsVerifyingKey(false);
    }

    try {
      const apiUpdates: Record<string, string> = {
        enableGoogleApi: enableGoogleApi ? "true" : "false",
      };
      if (googleApiKey.trim() && !googleApiKey.includes("••••")) {
        apiUpdates.googleMapsApiKey = googleApiKey.trim();
      }
      await settingsStore.updateSettingsBatch(apiUpdates);
      toast.success("API Settings saved successfully");
    } catch (err) {
      toast.error("Failed to save API settings: " + (err instanceof Error ? err.message : "Unknown error"));
    }
  };

  const handleSaveCommissionSettings = async () => {
    const val = parseFloat(commissionRateInput);
    if (isNaN(val) || val < 0) {
      toast.error("Please enter a valid commission rate");
      return;
    }
    try {
      await settingsStore.updateSetting("riderCommissionPerKm", commissionRateInput);
      toast.success("Rider Commission Rate updated successfully");
    } catch (err) {
      toast.error("Failed to save setting: " + (err instanceof Error ? err.message : "Unknown error"));
    }
  };

  const handleSavePromptPaySettings = async () => {
    try {
      const batchUpdates: Record<string, string> = {
        enablePromptPay: enablePromptPay ? "true" : "false",
        promptpayId_global: ppSettings["global_id"] || "",
        promptpayName_global: ppSettings["global_name"] || "",
      };
      for (const shop of shopLocations) {
        batchUpdates[`promptpayId_${shop.id}`] = ppSettings[`id_${shop.id}`] || "";
        batchUpdates[`promptpayName_${shop.id}`] = ppSettings[`name_${shop.id}`] || "";
      }
      await settingsStore.updateSettingsBatch(batchUpdates);
      toast.success("PromptPay settings saved successfully");
    } catch (err) {
      toast.error("Failed to save PromptPay settings: " + (err instanceof Error ? err.message : "Unknown error"));
    }
  };

  const handleWiseQrUpload = async (file: File) => {
    if (!file) return;
    setIsUploadingWiseQr(true);
    try {
      let publicUrl = "";
      try {
        const res = await fetch("/api/upload-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entityType: "system",
            entityId: "wise_qr",
            fileName: file.name,
            mimeType: file.type,
            fileSize: file.size,
          }),
        });
        if (res.ok) {
          const { uploadUrl, publicUrl: gcsUrl } = await res.json();
          await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
          publicUrl = gcsUrl;
        }
      } catch {
        // GCS unavailable - fallback to local
      }

      if (!publicUrl) {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("subType", "wise_qr");
        const res = await fetch("/api/upload-local", { method: "POST", body: formData });
        const data = await res.json();
        publicUrl = data.publicUrl || "";
      }

      if (publicUrl) {
        setWiseQrUrl(publicUrl);
        toast.success("Wise QR Code uploaded successfully");
      } else {
        toast.error("Upload failed");
      }
    } catch (err: any) {
      toast.error("Upload error: " + (err instanceof Error ? err.message : "Unknown error"));
    } finally {
      setIsUploadingWiseQr(false);
    }
  };

  const loadWiseLiveData = useCallback(async (token?: string, profileId?: string) => {
    setIsLoadingWiseApi(true);
    try {
      const balRes = await getWiseLiveBalancesAction(token, profileId);
      if (balRes.success && balRes.balances) {
        setWiseBalances(balRes.balances);
      }
      const actRes = await getWiseRecentTransactionsAction(10);
      if (actRes.success && actRes.activities) {
        setWiseActivities(actRes.activities);
      }
    } catch {
      // ignore
    } finally {
      setIsLoadingWiseApi(false);
    }
  }, []);

  useEffect(() => {
    if (activeSettingsTab === "all" || activeSettingsTab === "payments") {
      const delayMs = activeSettingsTab === "payments" ? 0 : 500;
      const timer = setTimeout(() => {
        loadWiseLiveData();
      }, delayMs);
      return () => clearTimeout(timer);
    }
  }, [activeSettingsTab, loadWiseLiveData]);

  const handleTestWiseConnection = async () => {
    setIsLoadingWiseApi(true);
    try {
      const res = await testWiseApiConnectionAction(wiseApiToken);
      if (res.success && res.selectedProfile) {
        setWiseConnectedName(res.selectedProfile.businessName || res.selectedProfile.fullName || "Wise Account");
        setWiseProfileId(String(res.selectedProfile.id));
        toast.success("Connected to Wise: " + (res.selectedProfile.businessName || res.selectedProfile.fullName));
        await loadWiseLiveData(wiseApiToken, String(res.selectedProfile.id));
      } else {
        toast.error("Wise connection failed: " + (res.error || "Invalid token"));
      }
    } catch (err: any) {
      toast.error("Connection error: " + (err instanceof Error ? err.message : "Failed"));
    } finally {
      setIsLoadingWiseApi(false);
    }
  };

  const loadLineContacts = useCallback(async () => {
    try {
      const res = await getLineOaContactsAction();
      if (res.success) {
        setLineContacts(res.contacts || []);
        return Boolean(res.isAutoSyncing || (res.remainingUnsyncedCount ?? 0) > 0);
      }
    } catch {
      // ignore
    }
    return false;
  }, []);

  useEffect(() => {
    if (lineContacts.length > 0) return;
    if (activeSettingsTab === "all" || activeSettingsTab === "payments") {
      let cancelled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const poll = async () => {
        const stillSyncing = await loadLineContacts();
        if (!cancelled && stillSyncing) {
          timer = setTimeout(poll, 3500);
        }
      };
      const initTimer = setTimeout(poll, activeSettingsTab === "payments" ? 0 : 700);
      return () => {
        cancelled = true;
        clearTimeout(initTimer);
        if (timer) clearTimeout(timer);
      };
    }
  }, [activeSettingsTab, lineContacts.length, loadLineContacts]);

  const handleTestLineConnection = async () => {
    setIsLoadingLineApi(true);
    try {
      const res = await testLineOaConnectionAction(lineChannelAccessToken);
      if (res.success && res.botInfo) {
        setLineBotName(res.botInfo.displayName);
        if (res.botInfo.basicId || res.botInfo.premiumId) {
          setLineBasicId(res.botInfo.premiumId || res.botInfo.basicId || lineBasicId);
        }
        toast.success(`Connected to LINE OA: ${res.botInfo.displayName} (${res.botInfo.basicId || "Verified"})`);
      } else {
        toast.error("LINE OA Connection failed: " + (res.error || "Invalid Channel Access Token"));
      }
    } catch (err: any) {
      toast.error("LINE OA error: " + (err instanceof Error ? err.message : "Failed"));
    } finally {
      setIsLoadingLineApi(false);
    }
  };

  const handleSaveLineSettings = async () => {
    setIsLoadingLineApi(true);
    try {
      const res = await saveLineOaSettingsAction({
        enableLineOa,
        channelAccessToken: lineChannelAccessToken,
        channelSecret: lineChannelSecret,
        lineBasicId,
        autoSendDeliveryPhoto: lineAutoSendDeliveryPhoto,
      });
      if (res.success) {
        if (res.botInfo) {
          setLineBotName(res.botInfo.displayName);
          if (res.botInfo.basicId || res.botInfo.premiumId) {
            setLineBasicId(res.botInfo.premiumId || res.botInfo.basicId || lineBasicId);
          }
        }
        setLineChannelAccessToken("");
        setLineChannelSecret("");
        await loadLineContacts();
        toast.success(
          res.botInfo
            ? `LINE OA connected & saved (${res.botInfo.displayName})!`
            : "LINE OA settings saved!"
        );
      } else {
        toast.error(res.error || "Failed to save LINE OA settings");
      }
    } catch (err: any) {
      toast.error("Failed to save LINE OA settings: " + (err instanceof Error ? err.message : "Unknown error"));
    } finally {
      setIsLoadingLineApi(false);
    }
  };

  const handleSaveWiseSettings = async () => {
    try {
      await settingsStore.updateSettingsBatch({
        enableWise: enableWise ? "true" : "false",
        wiseTag: wiseTag.trim(),
        wiseEmail: wiseEmail.trim(),
        wiseAccountName: wiseAccountName.trim(),
        wiseQrUrl: wiseQrUrl.trim(),
        wiseBankDetails: wiseBankDetails.trim(),
        wiseInstructions: wiseInstructions.trim(),
      });
      if (wiseApiToken.trim() && !wiseApiToken.includes("••••")) {
        await saveWiseApiCredentialsAction(wiseApiToken.trim(), wiseProfileId.trim());
        setWiseApiToken("");
      }
      toast.success("บันทึกการตั้งค่า Wise (TransferWise) สำเร็จแล้ว");
    } catch (err: any) {
      toast.error("Failed to save Wise settings: " + (err instanceof Error ? err.message : "Unknown error"));
    }
  };

  const handleDuplicate = (baseList: PriceList) => {
    setName(`${baseList.name} (Copy)`);
    const isCorp = Boolean(baseList.isCorporate || (baseList.customItems && baseList.customItems.length > 0));
    setIsCorporateCatalog(isCorp);
    if (isCorp && baseList.customItems) {
      setCustomItems(baseList.customItems.map(it => ({
        ...it,
        id: `ITEM-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`
      })));
    } else {
      setCustomItems([]);
    }
    setServicePrices({ ...baseList.servicePrices });
    setEditingList(null);
    setIsModalOpen(true);
  };

  const originalPriceListRef = useRef<{
    baseName: string;
    baseIsCorporate: boolean;
    baseServicePrices: Record<string, number>;
    baseCustomItems: PriceListItem[];
  } | null>(null);

  const originalShopRef = useRef<ShopLocation | null>(null);

  const applyPriceListToForm = (list: PriceList) => {
    setEditingList(list);
    setName(list.name);
    const isCorp = Boolean(list.isCorporate || (list.customItems && list.customItems.length > 0));
    setIsCorporateCatalog(isCorp);
    const clonedItems = isCorp && list.customItems ? list.customItems.map((it) => ({ ...it })) : [];
    const clonedPrices = { ...(list.servicePrices || {}) };
    setCustomItems(clonedItems);
    setServicePrices(clonedPrices);
    originalPriceListRef.current = {
      baseName: list.name,
      baseIsCorporate: isCorp,
      baseServicePrices: { ...clonedPrices },
      baseCustomItems: clonedItems.map((it) => ({ ...it })),
    };
  };

  const handleEdit = (list: PriceList) => {
    applyPriceListToForm(list);
    setIsModalOpen(true);
  };

  const handleDelete = (id: string, name: string) => {
    if (confirm(`Are you sure you want to delete ${name}? Customers using this will revert to Regular.`)) {
      priceListStore.deletePriceList(id);
      toast.success("Price list deleted");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Please enter a name");
      return;
    }

    if (isCorporateCatalog) {
      const validItems = customItems.filter(it => it.name.trim().length > 0);
      if (validItems.length === 0) {
        toast.error("Please add at least 1 valid item to this corporate contract");
        return;
      }

      if (editingList) {
        const baseSnap = originalPriceListRef.current;
        const res = await priceListStore.updatePriceList(editingList.id, {
          name: name.trim(),
          isCorporate: true,
          customItems: validItems,
          servicePrices: {},
          baseName: baseSnap?.baseName,
          baseServicePrices: baseSnap?.baseServicePrices,
          baseCustomItems: baseSnap?.baseCustomItems,
        });
        if (res?.isConflict && res?.latestPriceList) {
          applyPriceListToForm(res.latestPriceList);
          toast.warning("This corporate catalog was recently modified by another user. Latest data has been loaded—please review before saving again.");
          return;
        }
        toast.success("Corporate B2B catalog updated");
      } else {
        await priceListStore.addPriceList({
          name: name.trim(),
          isCorporate: true,
          customItems: validItems,
          servicePrices: {},
        });
        toast.success("Corporate B2B catalog created");
      }
    } else {
      // Clean up: If override matches the base price or is obsolete/PACKAGE, remove it so it inherits naturally
      const cleanedServicePrices: Record<string, number> = {};
      for (const [serviceId, price] of Object.entries(servicePrices)) {
        const baseService = services.find(s => s.id === serviceId);
        if (!baseService || baseService.category === "PACKAGE") {
          continue;
        }
        if (baseService.price === price) {
          continue; // Inherit from base
        }
        cleanedServicePrices[serviceId] = price;
      }

      if (editingList) {
        const baseSnap = originalPriceListRef.current;
        const res = await priceListStore.updatePriceList(editingList.id, {
          name: name.trim(),
          isCorporate: false,
          customItems: undefined,
          servicePrices: cleanedServicePrices,
          baseName: baseSnap?.baseName,
          baseServicePrices: baseSnap?.baseServicePrices,
          baseCustomItems: baseSnap?.baseCustomItems,
        });
        if (res?.isConflict && res?.latestPriceList) {
          applyPriceListToForm(res.latestPriceList);
          toast.warning("This price list was recently modified by another user. Latest data has been loaded—please review before saving again.");
          return;
        }
        toast.success("Price list updated");
      } else {
        await priceListStore.addPriceList({
          name: name.trim(),
          isCorporate: false,
          customItems: undefined,
          servicePrices: cleanedServicePrices,
        });
        toast.success("Price list created");
      }
    }
    setIsModalOpen(false);
  };

  const handlePriceChange = (serviceId: string, val: string) => {
    const num = parseFloat(val);
    setServicePrices(prev => ({ ...prev, [serviceId]: isNaN(num) ? 0 : num }));
  };

  const handleUpdateReceiptSetting = async (key: string, value: string) => {
    try {
      await settingsStore.updateSetting(key, value);
      toast.success("POS Receipt settings updated");
    } catch (err) {
      toast.error("Failed to update receipt settings: " + (err instanceof Error ? err.message : "Unknown error"));
    }
  };

  const handleQrUpload = useCallback(async (file: File) => {
    setIsUploadingQr(true);
    try {
      // Try GCS signed URL first, fall back to local upload
      const shopId = editingShop?.id || "new-branch";
      let publicUrl = "";
      try {
        const res = await fetch("/api/upload-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entityType: "system",
            entityId: shopId,
            subType: "qr",
            contentType: file.type,
            fileName: file.name,
          }),
        });
        if (res.ok) {
          const { uploadUrl, publicUrl: gcsUrl } = await res.json();
          await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
          publicUrl = gcsUrl;
        }
      } catch {
        // GCS unavailable — use local upload
      }

      if (!publicUrl) {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("entityType", "system");
        formData.append("entityId", shopId);
        formData.append("subType", "qr");
        const res = await fetch("/api/upload-local", { method: "POST", body: formData });
        const data = await res.json();
        publicUrl = data.publicUrl || "";
      }

      if (publicUrl) {
        setShopProformaQrUrl(publicUrl);
        toast.success("QR Code uploaded successfully");
      } else {
        toast.error("Upload failed");
      }
    } catch (err) {
      toast.error("Upload error: " + (err instanceof Error ? err.message : "Unknown error"));
    } finally {
      setIsUploadingQr(false);
    }
  }, [editingShop?.id]);

  const handleEditShop = (shop: ShopLocation) => {
    originalShopRef.current = {
      ...shop,
      coords: shop.coords ? { ...shop.coords } : { lat: 13.736717, lng: 100.523186 },
    };
    setEditingShop(shop);
    setShopName(shop.name);
    setShopAddress(shop.address);
    setShopCoords(shop.coords);
    setShopNoCommission(shop.noCommission || false);
    setShopIsPosEnabled(shop.isPosEnabled || false);
    setShopArea(shop.area || "BKK");
    setShopLogoUrl(shop.logoUrl || "");
    setShopPhone(shop.phone || "");
    setShopTaxId(shop.taxId || "");
    setShopAddressFull(shop.addressFull || "");
    setShopProformaQrUrl(shop.proformaQrUrl || "");
    setIsShopModalOpen(true);
  };

  const handleAddShop = () => {
    originalShopRef.current = null;
    setEditingShop(null);
    setShopName("");
    setShopAddress("");
    setShopCoords({ lat: 13.736717, lng: 100.523186 });
    setShopNoCommission(false);
    setShopIsPosEnabled(false);
    setShopArea("BKK");
    setShopLogoUrl("");
    setShopPhone("");
    setShopTaxId("");
    setShopAddressFull("");
    setShopProformaQrUrl("");
    setIsShopModalOpen(true);
  };

  const handleDeleteShop = (id: string, name: string) => {
    if (confirm(`Are you sure you want to delete branch: ${name}?`)) {
      shopStore.deleteShopLocation(id);
      toast.success("Branch deleted");
    }
  };

  const handleShopSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopName.trim() || !shopAddress.trim()) {
      toast.error("Please fill in all fields");
      return;
    }
    const payload = {
      name: shopName,
      address: shopAddress,
      coords: shopCoords,
      noCommission: shopNoCommission,
      isPosEnabled: shopIsPosEnabled,
      area: shopArea,
      logoUrl: shopLogoUrl.trim() || null,
      phone: shopPhone.trim() || null,
      taxId: shopTaxId.trim() || null,
      addressFull: shopAddressFull.trim() || null,
      proformaQrUrl: shopProformaQrUrl.trim() || null,
    };
    try {
      if (editingShop) {
        const orig = originalShopRef.current;
        const dirtyPayload: Partial<ShopLocation> = {};
        if (!orig) {
          Object.assign(dirtyPayload, payload);
        } else {
          if (payload.name !== orig.name) dirtyPayload.name = payload.name;
          if (payload.address !== orig.address) dirtyPayload.address = payload.address;
          if (
            payload.coords.lat !== orig.coords?.lat ||
            payload.coords.lng !== orig.coords?.lng
          ) {
            dirtyPayload.coords = payload.coords;
          }
          if (Boolean(payload.noCommission) !== Boolean(orig.noCommission)) {
            dirtyPayload.noCommission = payload.noCommission;
          }
          if (Boolean(payload.isPosEnabled) !== Boolean(orig.isPosEnabled)) {
            dirtyPayload.isPosEnabled = payload.isPosEnabled;
          }
          if (payload.area !== (orig.area || "BKK")) dirtyPayload.area = payload.area;
          if (payload.logoUrl !== (orig.logoUrl || null)) dirtyPayload.logoUrl = payload.logoUrl;
          if (payload.phone !== (orig.phone || null)) dirtyPayload.phone = payload.phone;
          if (payload.taxId !== (orig.taxId || null)) dirtyPayload.taxId = payload.taxId;
          if (payload.addressFull !== (orig.addressFull || null)) dirtyPayload.addressFull = payload.addressFull;
          if (payload.proformaQrUrl !== (orig.proformaQrUrl || null)) dirtyPayload.proformaQrUrl = payload.proformaQrUrl;
        }
        if (Object.keys(dirtyPayload).length > 0) {
          await shopStore.updateShopLocation(editingShop.id, dirtyPayload);
        }
        toast.success("Branch updated");
      } else {
        await shopStore.addShopLocation(payload);
        toast.success("Branch added");
      }
      setIsShopModalOpen(false);
    } catch (err: any) {
      console.error("Failed to save branch:", err);
      toast.error(err?.message || "Failed to save branch");
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto w-full space-y-6 animate-in fade-in slide-in-from-bottom-3 duration-400">
      {/* 1. Modern Hero Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-white p-6 sm:p-8 shadow-xl shadow-slate-950/20 border border-slate-800/80">
        <div className="pointer-events-none absolute -right-16 -top-16 w-80 h-80 rounded-full bg-indigo-500/15 blur-3xl" />
        <div className="pointer-events-none absolute right-32 -bottom-20 w-72 h-72 rounded-full bg-emerald-500/10 blur-2xl" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black tracking-wider uppercase bg-white/10 text-indigo-200 backdrop-blur-md border border-white/15">
                <SlidersHorizontal size={12} className="text-indigo-400" />
                Workspace Settings &amp; Configuration
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight text-white">
              System Settings
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 font-medium max-w-xl leading-relaxed">
              Configure dynamic pricing catalogs, manage physical branch service hubs, payment channels, hardware integration, and platform defaults.
            </p>
          </div>

          {/* Quick Metrics & Fast Tab Jumpers */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveSettingsTab("pricing")}
              className={`p-3 rounded-2xl border text-left transition-all cursor-pointer backdrop-blur-md ${
                activeSettingsTab === "pricing" 
                  ? "bg-indigo-600/30 border-indigo-400/80 ring-2 ring-indigo-400/30" 
                  : "bg-white/5 border-white/10 hover:bg-white/10"
              }`}
            >
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                <span>Price Lists</span>
                <Settings2 size={12} className="text-indigo-400" />
              </div>
              <div className="text-lg font-black text-white mt-1 flex items-baseline gap-1.5">
                <span>{priceLists.length}</span>
                <span className="text-[10px] font-semibold text-indigo-300">Active</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveSettingsTab("branches")}
              className={`p-3 rounded-2xl border text-left transition-all cursor-pointer backdrop-blur-md ${
                activeSettingsTab === "branches" 
                  ? "bg-emerald-600/30 border-emerald-400/80 ring-2 ring-emerald-400/30" 
                  : "bg-white/5 border-white/10 hover:bg-white/10"
              }`}
            >
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                <span>Branches</span>
                <Store size={12} className="text-emerald-400" />
              </div>
              <div className="text-lg font-black text-white mt-1 flex items-baseline gap-1.5">
                <span>{shopLocations.length}</span>
                <span className="text-[10px] font-semibold text-emerald-300">Hubs</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveSettingsTab("payments")}
              className={`p-3 rounded-2xl border text-left transition-all cursor-pointer backdrop-blur-md ${
                activeSettingsTab === "payments" 
                  ? "bg-sky-600/30 border-sky-400/80 ring-2 ring-sky-400/30" 
                  : "bg-white/5 border-white/10 hover:bg-white/10"
              }`}
            >
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                <span>Payments</span>
                <CreditCard size={12} className="text-sky-400" />
              </div>
              <div className="text-lg font-black text-white mt-1 flex items-baseline gap-1.5">
                <span>{paymentChannels.length}</span>
                <span className="text-[10px] font-semibold text-sky-300">Methods</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveSettingsTab("pos")}
              className={`p-3 rounded-2xl border text-left transition-all cursor-pointer backdrop-blur-md ${
                activeSettingsTab === "pos" 
                  ? "bg-amber-600/30 border-amber-400/80 ring-2 ring-amber-400/30" 
                  : "bg-white/5 border-white/10 hover:bg-white/10"
              }`}
            >
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                <span>Hardware</span>
                <Usb size={12} className={drawerStatus.isPaired ? "text-emerald-400" : "text-amber-400"} />
              </div>
              <div className="text-lg font-black text-white mt-1 flex items-baseline gap-1.5">
                <span className={`w-2 h-2 rounded-full ${drawerStatus.isPaired ? "bg-emerald-400" : "bg-amber-400"}`} />
                <span className="text-xs font-bold">{drawerStatus.isPaired ? "Ready" : "Pairing"}</span>
              </div>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Modern Segmented Tab Bar & Search Filter */}
      <div className="bg-white/90 backdrop-blur-md p-2 rounded-2xl border border-slate-200/90 shadow-xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 sticky top-2 z-20">
        {/* Category Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar p-0.5">
          {[
            { id: "all", label: "All Overview", icon: Layers, count: null },
            { id: "pricing", label: "Price Lists", icon: Settings2, count: priceLists.length },
            { id: "branches", label: "Branches", icon: Store, count: shopLocations.length },
            { id: "payments", label: "Payments & VAT", icon: CreditCard, count: paymentChannels.length },
            { id: "pos", label: "POS & Hardware", icon: Printer, count: null },
            { id: "permissions", label: "Order Supplies Permissions", icon: ShieldCheck, count: null },
            { id: "system", label: "System & API", icon: Key, count: null },
          ].map(tab => {
            const Icon = tab.icon;
            const isActive = activeSettingsTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSettingsTab(tab.id as any)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap transition-all cursor-pointer ${
                  isActive
                    ? "bg-slate-900 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/80"
                }`}
              >
                <Icon size={14} className={isActive ? "text-indigo-400" : "text-slate-400"} />
                <span>{tab.label}</span>
                {tab.count !== null && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                    isActive ? "bg-white/20 text-white" : "bg-slate-200/80 text-slate-700"
                  }`}>
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Live Filter Input */}
        <div className="relative min-w-[220px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            value={settingsSearch}
            onChange={e => setSettingsSearch(e.target.value)}
            placeholder="Search settings..."
            className="h-9 pl-8.5 pr-8 text-xs rounded-xl bg-slate-50/80 border-slate-200 focus:bg-white focus:border-indigo-400"
          />
          {settingsSearch && (
            <button
              type="button"
              onClick={() => setSettingsSearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SECTION 1: DYNAMIC PRICE LISTS                                            */}
      {/* ========================================================================= */}
      {(activeSettingsTab === "all" || activeSettingsTab === "pricing") && (
        (!settingsSearch || "price list catalog corporate contract override default".includes(settingsSearch.toLowerCase())) && (
          <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5 animate-in fade-in duration-300">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white flex items-center justify-center shadow-md shadow-indigo-500/20">
                  <Settings2 size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">Dynamic Price Lists</h3>
                    <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                      {priceLists.length} Catalogs
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-medium">Create unlimited price lists to assign custom or corporate contract rates to customers.</p>
                </div>
              </div>

              <Button 
                onClick={() => {
                  setName("");
                  setServicePrices({});
                  setIsCorporateCatalog(true);
                  const initialItems: PriceListItem[] = services
                    .filter(s => s.isActive !== false && s.category !== 'PACKAGE')
                    .map(s => ({
                      id: s.id,
                      serviceId: s.id,
                      name: s.name,
                      nameEn: s.nameEn || null,
                      category: s.category || "GENERAL",
                      unit: s.unit || "pcs",
                      price: s.price || 0,
                    }));
                  setCustomItems(initialItems);
                  setEditingList(null);
                  setIsModalOpen(true);
                }} 
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs h-9.5 px-4 rounded-xl shadow-xs shadow-indigo-600/25 hover:shadow-md cursor-pointer transition-all gap-1.5 self-start sm:self-auto"
              >
                <Plus size={15} />
                <span>Add Price List</span>
              </Button>
            </div>
            
            <div className="grid grid-cols-1 gap-3">
              {priceLists
                .filter(l => !settingsSearch || l.name.toLowerCase().includes(settingsSearch.toLowerCase()))
                .map(list => {
                  const isCorp = Boolean(list.isCorporate || (list.customItems && list.customItems.length > 0));
                  const itemCount = isCorp ? (list.customItems?.length || 0) : Object.keys(list.servicePrices || {}).length;

                  return (
                    <div 
                      key={list.id} 
                      className="group rounded-2xl bg-slate-50/50 hover:bg-white border border-slate-200/80 hover:border-indigo-300 p-4.5 sm:p-5 shadow-2xs hover:shadow-md transition-all duration-200 flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="space-y-2 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-extrabold text-slate-900 text-base sm:text-lg tracking-tight group-hover:text-indigo-900 transition-colors">
                            {list.name}
                          </h4>

                          {list.isDefault && (
                            <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 border-none font-black uppercase text-[9.5px] tracking-wider px-2 py-0.5 rounded-md flex items-center gap-1 shadow-2xs">
                              <CheckCircle2 size={11} className="text-emerald-700" /> Default Base
                            </Badge>
                          )}

                          {isCorp && (
                            <Badge className="bg-gradient-to-r from-amber-100 to-amber-200/90 text-amber-900 border border-amber-300 font-extrabold uppercase text-[9.5px] tracking-wider px-2 py-0.5 rounded-md flex items-center gap-1 shadow-2xs">
                              <Building size={11} className="text-amber-800" /> Corporate Catalog
                            </Badge>
                          )}

                          {!list.isDefault && !isCorp && (
                            <Badge className="bg-slate-100 text-slate-700 border-slate-200 font-bold uppercase text-[9px] tracking-wider px-2 py-0.5 rounded-md">
                              Custom Special
                            </Badge>
                          )}
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg border ${
                            isCorp 
                              ? 'bg-amber-50/80 text-amber-900 border-amber-200/80' 
                              : 'bg-white text-slate-600 border-slate-200/80'
                          }`}>
                            <Tag size={12} className={isCorp ? 'text-amber-600' : 'text-slate-400'} />
                            <span>
                              <strong className="font-black text-slate-900">{itemCount}</strong> {isCorp ? 'contract items' : 'overridden prices'}
                            </span>
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
                        <Button 
                          variant="outline" 
                          size="sm" 
                          onClick={() => handleDuplicate(list)} 
                          className="h-9 px-3 gap-1.5 border-slate-200 hover:border-indigo-300 hover:text-indigo-700 hover:bg-indigo-50/70 text-xs font-bold rounded-xl transition-all cursor-pointer shadow-2xs"
                        >
                          <Copy size={13} className="text-slate-400 group-hover:text-indigo-600" />
                          <span>Duplicate</span>
                        </Button>

                        <Button 
                          variant="outline" 
                          size="sm" 
                          onClick={() => handleEdit(list)} 
                          className="h-9 px-3.5 gap-1.5 border-slate-200 hover:border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold rounded-xl transition-all cursor-pointer shadow-2xs"
                        >
                          <Edit3 size={13} className="text-slate-500" />
                          <span>Edit</span>
                        </Button>

                        {!list.isDefault && (
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            onClick={() => handleDelete(list.id, list.name)} 
                            className="h-9 w-9 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                            title="Delete price list"
                          >
                            <Trash2 size={15} />
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )
      )}

      {/* ========================================================================= */}
      {/* SECTION 2: BRANCH LOCATIONS                                               */}
      {/* ========================================================================= */}
      {(activeSettingsTab === "all" || activeSettingsTab === "branches") && (
        (!settingsSearch || "branch hub location shop store address".includes(settingsSearch.toLowerCase())) && (
          <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5 animate-in fade-in duration-300">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-700 text-white flex items-center justify-center shadow-md shadow-emerald-500/20">
                  <Store size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">Branch Locations</h3>
                    <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                      {shopLocations.length} Hubs
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-medium">Manage physical shop locations used for pickup/delivery maps, routes, and staff assignments.</p>
                </div>
              </div>

              <Button 
                onClick={handleAddShop} 
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs h-9.5 px-4 rounded-xl shadow-xs shadow-emerald-600/25 hover:shadow-md cursor-pointer transition-all gap-1.5 self-start sm:self-auto"
              >
                <Plus size={15} />
                <span>Add Branch</span>
              </Button>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {shopLocations
                .filter(s => !settingsSearch || s.name.toLowerCase().includes(settingsSearch.toLowerCase()) || s.address.toLowerCase().includes(settingsSearch.toLowerCase()))
                .map((shop, idx) => {
                  const isMainHub = (shop.name || "").toLowerCase().includes("15 sukhumvit") || (shop.name || "").toLowerCase().includes("sukhumvit 15") || idx === 0;

                  return (
                    <div 
                      key={shop.id} 
                      className="group rounded-2xl bg-slate-50/40 hover:bg-white border border-slate-200/90 hover:border-emerald-300 p-5 shadow-2xs hover:shadow-md transition-all duration-200 flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex justify-between items-start gap-2 mb-3">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-100 flex items-center justify-center shrink-0 mt-0.5">
                              <Store size={18} />
                            </div>
                            <div className="min-w-0">
                              <h4 className="font-extrabold text-slate-900 text-base leading-snug group-hover:text-emerald-950 transition-colors">
                                {shop.name}
                              </h4>
                              <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                                <span className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md border ${
                                  shop.area === "PTY"
                                    ? "bg-amber-50 text-amber-700 border-amber-200/80"
                                    : "bg-sky-50 text-sky-700 border-sky-200/80"
                                }`}>
                                  {shop.area || "BKK"}
                                </span>

                                {isMainHub && (
                                  <span className="text-[9.5px] font-extrabold px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 flex items-center gap-1">
                                    ⭐ Main Hub
                                  </span>
                                )}

                                {shop.noCommission && (
                                  <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200/80">
                                    ไม่มีค่าคอม
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <Button 
                              variant="ghost" 
                              size="icon" 
                              onClick={() => handleEditShop(shop)} 
                              className="h-8 w-8 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg cursor-pointer"
                              title="Edit branch"
                            >
                              <Edit3 size={14} />
                            </Button>
                            {shopLocations.length > 1 && (
                              <Button 
                                variant="ghost" 
                                size="icon" 
                                onClick={() => handleDeleteShop(shop.id, shop.name)} 
                                className="h-8 w-8 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                                title="Delete branch"
                              >
                                <Trash2 size={14} />
                              </Button>
                            )}
                          </div>
                        </div>

                        {/* Address Box */}
                        <div className="bg-white rounded-xl p-3 border border-slate-200/70 text-xs text-slate-600 flex items-start gap-2 leading-relaxed">
                          <MapPin size={14} className="shrink-0 text-emerald-600 mt-0.5" />
                          <span className="line-clamp-2">{shop.address}</span>
                        </div>
                      </div>

                      <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400 font-semibold">
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Active Hub
                        </span>
                        <button 
                          type="button" 
                          onClick={() => handleEditShop(shop)}
                          className="text-xs font-bold text-slate-600 hover:text-emerald-700 transition-colors cursor-pointer"
                        >
                          Edit Details →
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )
      )}

      {/* ========================================================================= */}
      {/* SECTION 3: PAYMENTS & VAT                                                 */}
      {/* ========================================================================= */}
      {(activeSettingsTab === "all" || activeSettingsTab === "payments") && (
        (!settingsSearch || "payment channel vat tax transfer cash card promptpay wise line oa official account delivery proof".includes(settingsSearch.toLowerCase())) && (
          <div className="space-y-6 animate-in fade-in duration-300">
            {/* Payment Channels Table */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center shadow-md shadow-sky-500/20">
                    <CreditCard size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">Payment Channels</h3>
                      <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-sky-50 text-sky-700 border border-sky-200/70">
                        {paymentChannels.length} Channels
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-medium">
                      Configure accepted payment methods (cash, transfers, cards, promptpay) for POS registers and dispatch orders.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 self-start sm:self-auto">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleResetDefaultChannels}
                    className="text-xs text-slate-500 hover:text-slate-800 rounded-xl h-9"
                  >
                    Reset Defaults
                  </Button>
                  <Button
                    type="button"
                    onClick={handleOpenAddChannel}
                    className="bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs h-9 px-4 rounded-xl shadow-xs shadow-sky-600/25 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={15} />
                    <span>Add Channel</span>
                  </Button>
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-slate-200/80">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm text-slate-600">
                    <thead className="bg-slate-50 text-slate-700 font-bold text-xs uppercase tracking-wider border-b border-slate-200">
                      <tr>
                        <th className="py-3.5 px-6">Channel Name</th>
                        <th className="py-3.5 px-6">Type</th>
                        <th className="py-3.5 px-6 text-center">Status</th>
                        <th className="py-3.5 px-6 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {paymentChannels
                        .filter(c => !settingsSearch || c.name.toLowerCase().includes(settingsSearch.toLowerCase()) || c.type.toLowerCase().includes(settingsSearch.toLowerCase()))
                        .map((channel) => {
                          const typeInfo = PAYMENT_TYPE_LABELS[channel.type] || PAYMENT_TYPE_LABELS.other;
                          return (
                            <tr key={channel.id} className="hover:bg-slate-50/80 transition-colors">
                              <td className="py-3.5 px-6 font-bold text-slate-900">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span>{channel.name}</span>
                                  {channel.requiresMember && (
                                    <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-700 border-amber-200">
                                      Member Only
                                    </Badge>
                                  )}
                                  {channel.isSystem && (
                                    <span className="text-[10px] text-slate-400 font-normal">
                                      (system)
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3.5 px-6">
                                <span className={`inline-flex items-center text-xs font-semibold px-2.5 py-0.5 rounded-full border ${typeInfo.color}`}>
                                  {typeInfo.label}
                                </span>
                              </td>
                              <td className="py-3.5 px-6 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleToggleChannel(channel.id)}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-all cursor-pointer ${
                                    channel.enabled
                                      ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                                      : "bg-slate-100 text-slate-400 hover:bg-slate-200"
                                  }`}
                                >
                                  <span className={`w-2 h-2 rounded-full ${channel.enabled ? "bg-emerald-500" : "bg-slate-400"}`} />
                                  {channel.enabled ? "Active" : "Disabled"}
                                </button>
                              </td>
                              <td className="py-3.5 px-6 text-right">
                                <div className="flex items-center justify-end gap-1">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleOpenEditChannel(channel)}
                                    className="h-8 w-8 p-0 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg cursor-pointer"
                                    title="Edit"
                                  >
                                    <Edit3 size={14} />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setDeletingChannel(channel)}
                                    className="h-8 w-8 p-0 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                                    title="Delete"
                                  >
                                    <Trash2 size={14} />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Wise (TransferWise) Payment Integration */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-[#163300] text-[#9FE870] flex items-center justify-center font-black text-sm shadow-md shadow-emerald-950/20">
                    W
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">Wise (TransferWise) Payment Channel</h3>
                      <Badge className="bg-[#9FE870]/30 text-[#163300] border-none font-bold text-[11px]">
                        International Transfers
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500 font-medium">
                      Configure Wise Tag, Account Email, QR Code, and Bank Details displayed in POS registers and dispatch invoices.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={() => setEnableWise(!enableWise)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-all cursor-pointer ${
                      enableWise
                        ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                        : "bg-slate-100 text-slate-400 hover:bg-slate-200"
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${enableWise ? "bg-emerald-500" : "bg-slate-400"}`} />
                    {enableWise ? "Wise Active" : "Wise Disabled"}
                  </button>

                  <Button
                    type="button"
                    onClick={handleSaveWiseSettings}
                    className="bg-[#163300] hover:bg-[#204a00] text-[#9FE870] font-black text-xs h-9 px-4 rounded-xl shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save size={14} />
                    <span>Save Wise Settings</span>
                  </Button>
                </div>
              </div>

              {/* Form Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1">
                    <span>Wise Tag / Handle</span>
                    <span className="text-slate-400 font-normal">(e.g. @thatlaundry)</span>
                  </Label>
                  <Input
                    value={wiseTag}
                    onChange={(e) => setWiseTag(e.target.value)}
                    placeholder="@thatlaundryshopcoltd"
                    className="font-bold text-sm h-11 rounded-xl border-slate-200"
                  />
                  <p className="text-[11px] text-slate-400">Wise customers can send payment instantly using this handle.</p>
                </div>

                <div className="space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1">
                    <span>Wise Registered Email</span>
                  </Label>
                  <Input
                    value={wiseEmail}
                    onChange={(e) => setWiseEmail(e.target.value)}
                    placeholder="billing@thatlaundryshop.com"
                    className="font-bold text-sm h-11 rounded-xl border-slate-200"
                  />
                  <p className="text-[11px] text-slate-400">Recipient email registered on your Wise Business account.</p>
                </div>

                <div className="space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1">
                    <span>Account Holder Name</span>
                  </Label>
                  <Input
                    value={wiseAccountName}
                    onChange={(e) => setWiseAccountName(e.target.value)}
                    placeholder="That Laundry Shop Co., Ltd."
                    className="font-bold text-sm h-11 rounded-xl border-slate-200"
                  />
                  <p className="text-[11px] text-slate-400">Official name on the Wise account for payer verification.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">
                    Bank Transfer Details / Multi-Currency Info
                  </Label>
                  <textarea
                    value={wiseBankDetails}
                    onChange={(e) => setWiseBankDetails(e.target.value)}
                    placeholder={"Bank: Kasikornbank (KBANK)\nAccount No: 123-4-56789-0\nBranch: Sukhumvit 24\nSWIFT: KASITHBK"}
                    rows={4}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-xs font-mono resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
                  />
                  <p className="text-[11px] text-slate-400">Shown in POS & payment dialogs when customers pay by bank transfer through Wise.</p>
                </div>

                <div className="space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">
                    Customer Payment Reference Instructions
                  </Label>
                  <textarea
                    value={wiseInstructions}
                    onChange={(e) => setWiseInstructions(e.target.value)}
                    placeholder={"Please include your Order ID or Phone number as payment reference. Send payment receipt/screenshot to staff for instant confirmation."}
                    rows={4}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-xs resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
                  />
                  <p className="text-[11px] text-slate-400">Guidance for international customers on how to identify their payment.</p>
                </div>
              </div>

              {/* Wise QR Code Section */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <Label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <QrCode size={14} className="text-[#163300]" />
                  <span>Wise Pay QR Code</span>
                  <span className="text-[11px] font-normal text-slate-400">(QR image from Wise app for scanning)</span>
                </Label>

                <input
                  ref={wiseQrInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleWiseQrUpload(file);
                    e.target.value = "";
                  }}
                />

                {wiseQrUrl ? (
                  <div className="flex items-center gap-4 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <img
                      src={wiseQrUrl}
                      alt="Wise QR Preview"
                      className="h-24 w-24 object-contain rounded-lg border border-slate-200 bg-white p-1 shrink-0"
                      onError={(e) => { (e.target as HTMLImageElement).style.opacity = '0.3'; }}
                    />
                    <div className="flex flex-col gap-1.5 flex-1">
                      <p className="text-xs font-bold text-slate-800">Wise QR Code พร้อมใช้งาน ✅</p>
                      <p className="text-[10px] text-slate-400 break-all font-mono leading-tight">{wiseQrUrl.split('/').pop()}</p>
                      <div className="flex gap-2 mt-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isUploadingWiseQr}
                          onClick={() => wiseQrInputRef.current?.click()}
                          className="h-7 text-[11px] px-3 border-slate-300 cursor-pointer"
                        >
                          {isUploadingWiseQr ? "กำลัง Upload..." : "Change QR Code"}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setWiseQrUrl("")}
                          className="h-7 text-[11px] px-3 text-rose-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                        >
                          Remove QR
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    tabIndex={0}
                    onClick={() => !isUploadingWiseQr && wiseQrInputRef.current?.click()}
                    onKeyDown={(e) => e.key === 'Enter' && !isUploadingWiseQr && wiseQrInputRef.current?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files?.[0];
                      if (file && !isUploadingWiseQr) handleWiseQrUpload(file);
                    }}
                    className={`flex flex-col items-center justify-center gap-2 p-5 border-2 border-dashed rounded-xl cursor-pointer transition-colors select-none ${
                      isUploadingWiseQr ? 'border-[#9FE870] bg-emerald-50' : 'border-slate-300 bg-slate-50/70 hover:border-[#163300] hover:bg-slate-100/50'
                    }`}
                  >
                    {isUploadingWiseQr ? (
                      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
                        <RefreshCw size={16} className="animate-spin" />
                        <span>Uploading Wise QR...</span>
                      </div>
                    ) : (
                      <>
                        <QrCode size={24} className="text-slate-400" />
                        <p className="text-xs font-semibold text-slate-700">Upload Wise QR Code Image</p>
                        <p className="text-[10px] text-slate-400">Click to browse or drop PNG, JPG, or WEBP from Wise app</p>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Wise Business API Live Status & Balances */}
              <div className="pt-4 border-t border-slate-100 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#163300]/5 border border-[#163300]/15 p-4 rounded-2xl">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-[#163300] text-[#9FE870] flex items-center justify-center font-black text-xs shrink-0 shadow-xs">
                      API
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-black text-slate-900 tracking-tight">Wise Business API Status:</span>
                        <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 text-[10px] font-bold gap-1 flex items-center">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          <span>Connected</span>
                        </Badge>
                      </div>
                      <p className="text-[11px] text-slate-600 font-medium">
                        Profile: <strong className="text-slate-900">{wiseConnectedName || "THAT LAUNDRY SHOP CO., LTD"}</strong> (Profile ID: {wiseProfileId || "47558107"})
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isLoadingWiseApi}
                      onClick={() => loadWiseLiveData(wiseApiToken, wiseProfileId)}
                      className="h-8 text-xs font-bold gap-1.5 rounded-xl border-slate-200 cursor-pointer shadow-2xs hover:bg-slate-50"
                    >
                      <RefreshCw size={12} className={isLoadingWiseApi ? "animate-spin" : ""} />
                      <span>Refresh Balances</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={isLoadingWiseApi}
                      onClick={handleTestWiseConnection}
                      className="h-8 text-xs font-bold gap-1.5 bg-[#163300] hover:bg-[#204a00] text-[#9FE870] rounded-xl cursor-pointer shadow-xs"
                    >
                      <ShieldCheck size={13} />
                      <span>Test Connection</span>
                    </Button>
                  </div>
                </div>

                {/* Live Currency Balance Cards */}
                <div>
                  <div className="flex items-center justify-between pb-2">
                    <Label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Coins size={14} className="text-[#163300]" />
                      <span>Wise Live Multi-Currency Balances</span>
                    </Label>
                    <span className="text-[11px] text-slate-400 font-medium">Live from api.wise.com</span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {wiseBalances.filter(b => b.amount.value > 0 || ['THB', 'SGD', 'USD', 'EUR'].includes(b.currency)).map((b) => (
                      <div key={b.id || b.currency} className="p-3 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono">
                            {b.currency === "THB" ? "🇹🇭 THB" : b.currency === "SGD" ? "🇸🇬 SGD" : b.currency === "USD" ? "🇺🇸 USD" : b.currency === "EUR" ? "🇪🇺 EUR" : b.currency}
                          </span>
                          <span className="text-[9px] font-bold text-emerald-600 bg-emerald-50 px-1 rounded">Active</span>
                        </div>
                        <p className="text-base sm:text-lg font-black font-mono text-slate-900 tracking-tight">
                          {b.currency === "THB" ? "฿" : b.currency === "SGD" ? "S$" : b.currency === "USD" ? "$" : b.currency === "EUR" ? "€" : ""}
                          {b.amount.value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Live Inbound Transfers Activity */}
                {wiseActivities.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <Label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <ArrowRight size={14} className="text-[#163300]" />
                        <span>Recent Inbound Wise Transfers (Auto-Fetched)</span>
                      </span>
                      <span className="text-[10px] font-normal text-slate-400">Latest {wiseActivities.length} transactions</span>
                    </Label>

                    <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-2xs">
                      <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                        {wiseActivities.map((act) => (
                          <div key={act.id} className="p-2.5 px-3.5 flex items-center justify-between hover:bg-slate-50/80 transition-colors">
                            <div className="min-w-0 pr-2">
                              <p className="text-xs font-bold text-slate-800 truncate">{act.senderName}</p>
                              <span className="text-[10px] text-slate-400">
                                {new Date(act.createdOn).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                              </span>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="text-xs font-black font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200/50">
                                {act.rawAmount || `+${act.amount} ${act.currency}`}
                              </span>
                              <span className="block text-[9px] font-semibold text-slate-400 uppercase tracking-wide mt-0.5">
                                {act.status}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* API Token Key Management */}
                <div className="pt-2 border-t border-slate-100 space-y-3">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Key size={13} className="text-slate-500" />
                      <span>Wise API Token Configuration</span>
                    </Label>
                    <span className="text-[10px] text-slate-400">Read-only token generated from wise.com</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="md:col-span-2 relative">
                      <Input
                        type={showWiseToken ? "text" : "password"}
                        value={wiseApiToken}
                        onChange={(e) => setWiseApiToken(e.target.value)}
                        placeholder="Configured on server (enter new Wise token only to replace)"
                        className="font-mono text-xs h-10 pr-10 rounded-xl"
                      />
                      <button
                        type="button"
                        onClick={() => setShowWiseToken(!showWiseToken)}
                        className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showWiseToken ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>

                    <div>
                      <Input
                        value={wiseProfileId}
                        onChange={(e) => setWiseProfileId(e.target.value)}
                        placeholder="Profile ID: 47558107"
                        className="font-mono text-xs h-10 rounded-xl"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* LINE Official Account (LINE OA) Integration Card */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-[#06C755] text-white flex items-center justify-center shadow-md shadow-[#06C755]/25 font-black text-xs tracking-tighter">
                    LINE
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                        LINE Official Account (LINE OA) — Auto Delivery Proof
                      </h3>
                      <Badge
                        className={
                          (enableLineOa || lineChannelAccessToken || lineBotName)
                            ? "bg-emerald-100 text-emerald-800 border-emerald-300 font-bold text-[10px]"
                            : "bg-amber-100 text-amber-800 border-amber-300 font-bold text-[10px]"
                        }
                      >
                        {(enableLineOa || lineChannelAccessToken || lineBotName)
                          ? `Connected${lineBotName ? `: ${lineBotName}` : " ✓"}`
                          : "Awaiting Channel Access Token"}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500 font-medium">
                      Automatically send rider delivery proof photos &amp; completion notifications directly to customers on LINE.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-start sm:self-auto">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isLoadingLineApi}
                    onClick={handleTestLineConnection}
                    className="h-9 px-3.5 text-xs font-bold rounded-xl border-slate-200 cursor-pointer"
                  >
                    <RefreshCw size={13} className={`mr-1.5 ${isLoadingLineApi ? "animate-spin" : ""}`} />
                    <span>Test Connection</span>
                  </Button>
                  <Button
                    type="button"
                    disabled={isLoadingLineApi}
                    onClick={handleSaveLineSettings}
                    className="h-9 px-4 text-xs font-bold bg-[#06C755] hover:bg-[#05b34c] text-white rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5"
                  >
                    <Save size={14} />
                    <span>Save LINE OA</span>
                  </Button>
                </div>
              </div>

              {/* Quick Setup Guide Banner */}
              <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 space-y-2 text-xs text-emerald-950">
                <div className="font-black flex items-center gap-1.5 text-emerald-900">
                  <Sparkles size={14} className="text-[#06C755]" />
                  <span>How to Connect Your LINE Official Account (2 Minutes):</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[11px] text-emerald-900/90 leading-relaxed">
                  <li>
                    Open{" "}
                    <a
                      href="https://manager.line.biz/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold underline text-emerald-700 hover:text-emerald-900"
                    >
                      LINE Official Account Manager (manager.line.biz)
                    </a>{" "}
                    → <strong>Settings (⚙️)</strong> → <strong>Messaging API</strong> → Click <strong>Enable Messaging API</strong>.
                  </li>
                  <li>
                    Open{" "}
                    <a
                      href="https://developers.line.biz/console/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold underline text-emerald-700 hover:text-emerald-900"
                    >
                      LINE Developers Console (developers.line.biz)
                    </a>{" "}
                    → Select your channel → Go to the <strong>Messaging API</strong> tab.
                  </li>
                  <li>
                    Scroll to the bottom under <strong>Channel access token (long-lived)</strong> → Click <strong>Issue</strong> → Copy &amp; paste it below.
                  </li>
                  <li>
                    In the same tab, set <strong>Webhook URL</strong> to{" "}
                    <code className="px-1.5 py-0.5 rounded bg-white border border-emerald-200 font-mono text-[10px] font-bold">
                      https://www.thatlaundryshop.com/api/webhooks/line
                    </code>{" "}
                    and turn ON <strong>Use webhook</strong>.
                  </li>
                </ol>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2 space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <Key size={13} className="text-[#06C755]" />
                    <span>Channel Access Token (Long-Lived)</span>
                  </Label>
                  <div className="relative">
                    <Input
                      type={showLineToken ? "text" : "password"}
                      value={lineChannelAccessToken}
                      onChange={(e) => setLineChannelAccessToken(e.target.value)}
                      placeholder="Configured on server (paste new token only to replace)"
                      className="font-mono text-xs h-11 pr-10 rounded-xl border-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLineToken(!showLineToken)}
                      className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showLineToken ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">
                    LINE Official ID (@handle)
                  </Label>
                  <Input
                    value={lineBasicId}
                    onChange={(e) => setLineBasicId(e.target.value)}
                    placeholder="@thatlaundryshop"
                    className="font-bold text-sm h-11 rounded-xl border-slate-200"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">
                    Webhook URL (Paste in LINE Developers Console)
                  </Label>
                  <div className="flex items-center gap-2">
                    <Input
                      readOnly
                      value="https://www.thatlaundryshop.com/api/webhooks/line"
                      className="font-mono text-xs h-10 bg-slate-50 rounded-xl border-slate-200"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        navigator.clipboard.writeText("https://www.thatlaundryshop.com/api/webhooks/line");
                        toast.success("Copied LINE Webhook URL!");
                      }}
                      className="h-10 px-3 rounded-xl shrink-0 cursor-pointer"
                    >
                      <Copy size={14} className="mr-1" />
                      <span className="text-xs font-bold">Copy</span>
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">
                    Channel Secret <span className="text-slate-400 font-normal">(Optional — From Basic Settings tab)</span>
                  </Label>
                  <Input
                    type={showLineToken ? "text" : "password"}
                    value={lineChannelSecret}
                    onChange={(e) => setLineChannelSecret(e.target.value)}
                    placeholder="Configured on server (paste new secret only to replace)"
                    className="font-mono text-xs h-10 rounded-xl border-slate-200"
                  />
                </div>
              </div>

              {/* Auto-Send Toggle */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lineAutoSendDeliveryPhoto}
                    onChange={(e) => setLineAutoSendDeliveryPhoto(e.target.checked)}
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-[#06C755] focus:ring-[#06C755] cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-extrabold text-slate-900 block">
                      Automatically Send Delivery Proof Photo When Rider Uploads Photo
                    </span>
                    <span className="text-[11px] text-slate-500 block leading-relaxed">
                      As soon as a rider uploads a delivery photo, the system automatically pushes the photo + delivery notification to the customer&apos;s LINE and marks the order as &ldquo;Photo Sent ✓&rdquo;.
                    </span>
                  </div>
                </label>
              </div>

              {/* Recent LINE Followers / Contacts */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Synced @thatlaundryshop Followers &amp; Contacts ({lineContacts.length})
                  </Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isLoadingLineApi}
                    onClick={async () => {
                      setIsLoadingLineApi(true);
                      try {
                        const res = await syncLineOaFollowersAction(500);
                        if (res.success) {
                          setLineContacts(res.contacts || []);
                          toast.success(
                            res.syncedCount > 0
                              ? `Synced ${res.syncedCount} new followers from @thatlaundryshop (${res.linkedCustomerCount} auto-linked to CRM)!`
                              : `All ${res.contacts.length.toLocaleString()} @thatlaundryshop followers are already synced & up to date!`
                          );
                        } else {
                          toast.error(res.error || "Sync failed");
                        }
                      } finally {
                        setIsLoadingLineApi(false);
                      }
                    }}
                    className="h-7 px-3 text-[11px] font-bold border-emerald-300 text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                  >
                    <RefreshCw size={11} className={`mr-1.5 ${isLoadingLineApi ? "animate-spin" : ""}`} />
                    <span>Sync Followers from @thatlaundryshop</span>
                  </Button>
                </div>
                {lineContacts.length > 0 && (
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-2xl bg-white">
                    {lineContacts.slice(0, 50).map((contact) => (
                      <div key={contact.userId} className="p-2.5 px-3.5 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {contact.pictureUrl ? (
                            <img
                              src={contact.pictureUrl}
                              alt={contact.displayName}
                              className="w-7 h-7 rounded-full object-cover border border-slate-200 shrink-0"
                            />
                          ) : (
                            <div className="w-7 h-7 rounded-full bg-[#06C755]/15 text-[#06C755] font-black flex items-center justify-center shrink-0 text-[11px]">
                              {contact.displayName.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 truncate">{contact.displayName}</p>
                            <p className="text-[10px] text-slate-400 font-mono truncate">{contact.userId}</p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          {contact.linkedCustomerName ? (
                            <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]">
                              Linked: {contact.linkedCustomerName}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] text-slate-500">
                              Available
                            </Badge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5">
              <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-rose-500 to-pink-600 text-white flex items-center justify-center shadow-md shadow-rose-500/20">
                  <Percent size={20} />
                </div>
                <div>
                  <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">VAT &amp; Tax Configuration</h3>
                  <p className="text-xs text-slate-500 font-medium">Configure default Value-Added Tax rules and percentages applied during invoicing.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl">
                <div className="space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">VAT Calculation Mode</Label>
                  <select
                    value={vatTypeInput}
                    onChange={e => {
                      setVatTypeInput(e.target.value);
                      handleSaveVatSetting("vatType", e.target.value);
                    }}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-900 text-sm font-bold rounded-xl focus:ring-indigo-500 focus:border-indigo-500 block p-2.5 h-11"
                  >
                    <option value="none">No VAT (ไม่มีภาษี)</option>
                    <option value="inclusive">Inclusive VAT (รวมภาษีในราคาสินค้า)</option>
                    <option value="exclusive">Exclusive VAT (คำนวณภาษีเพิ่มจากราคาสินค้า)</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">VAT Rate Percentage</Label>
                  <div className="relative">
                    <Input 
                      type="number" 
                      step="any"
                      value={vatRateInput} 
                      onChange={e => setVatRateInput(e.target.value)} 
                      onBlur={() => handleSaveVatSetting("vatRate", vatRateInput)}
                      placeholder="7" 
                      className="font-bold pr-10 h-11 rounded-xl border-slate-200"
                    />
                    <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-black text-sm">%</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )
      )}

      {/* ========================================================================= */}
      {/* SECTION 4: POS & HARDWARE                                                 */}
      {/* ========================================================================= */}
      {(activeSettingsTab === "all" || activeSettingsTab === "pos") && (
        (!settingsSearch || "pos receipt printer cash drawer kick hardware voucher bt-100u paper".includes(settingsSearch.toLowerCase())) && (
          <div className="space-y-6 animate-in fade-in duration-300">
            {/* Hardware: Cash Drawer */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 text-white flex items-center justify-center shadow-md shadow-amber-500/20">
                    <Banknote size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">Cash Drawer Hardware</h3>
                      <Badge className={drawerStatus.isPaired ? "bg-emerald-100 text-emerald-800 border-none font-bold" : "bg-amber-100 text-amber-800 border-none font-bold"}>
                        {drawerStatus.isPaired ? "Device Paired" : "Not Paired"}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500 font-medium">
                      Configure automatic drawer kick behavior and pair USB-to-RJ11 (BT-100U) triggers via Web Serial API.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handlePairDrawer}
                    disabled={isPairingDrawer}
                    className="h-9.5 px-3.5 text-xs font-bold bg-white hover:bg-slate-50 border-slate-200 text-slate-700 shadow-2xs rounded-xl cursor-pointer"
                  >
                    {isPairingDrawer ? (
                      <RefreshCw size={13} className="animate-spin mr-1.5" />
                    ) : (
                      <Usb size={13} className="mr-1.5 text-indigo-600" />
                    )}
                    {drawerStatus.isPaired ? "Re-pair USB" : "Pair BT-100U Device"}
                  </Button>

                  <Button
                    type="button"
                    onClick={handleTestKick}
                    disabled={isTestingDrawer || !drawerStatus.isPaired}
                    className="h-9.5 px-4 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white shadow-xs rounded-xl disabled:opacity-50 cursor-pointer"
                  >
                    {isTestingDrawer ? (
                      <RefreshCw size={13} className="animate-spin mr-1.5" />
                    ) : (
                      <Banknote size={13} className="mr-1.5" />
                    )}
                    Test Kick
                  </Button>
                </div>
              </div>

              {/* Trigger Checkboxes Grid */}
              <div className="space-y-3">
                <Label className="text-xs font-black text-slate-400 uppercase tracking-widest block">
                  Drawer Kick Trigger Conditions
                </Label>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <label className="flex items-start gap-3 p-4 rounded-2xl border border-slate-200/90 bg-slate-50/50 hover:bg-white cursor-pointer transition-all shadow-2xs">
                    <input
                      type="checkbox"
                      checked={cashDrawerAutoOpenOnPay}
                      onChange={e => {
                        const checked = e.target.checked;
                        setCashDrawerAutoOpenOnPay(checked);
                        handleUpdateReceiptSetting("cashDrawerAutoOpenOnPay", checked ? "true" : "false");
                      }}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                    <div className="space-y-1">
                      <span className="text-xs font-extrabold text-slate-900 block">Open on Cash Pay</span>
                      <span className="text-[11px] text-slate-500 block leading-relaxed">
                        Kicks drawer automatically when completing Cash or Split-Cash payment at register.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 p-4 rounded-2xl border border-slate-200/90 bg-slate-50/50 hover:bg-white cursor-pointer transition-all shadow-2xs">
                    <input
                      type="checkbox"
                      checked={cashDrawerAutoOpenOnPrint}
                      onChange={e => {
                        const checked = e.target.checked;
                        setCashDrawerAutoOpenOnPrint(checked);
                        handleUpdateReceiptSetting("cashDrawerAutoOpenOnPrint", checked ? "true" : "false");
                      }}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                    <div className="space-y-1">
                      <span className="text-xs font-extrabold text-slate-900 block">Open on Print Receipt</span>
                      <span className="text-[11px] text-slate-500 block leading-relaxed">
                        Kicks drawer when clicking Print in the receipt preview dialog for cash orders.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 p-4 rounded-2xl border border-slate-200/90 bg-slate-50/50 hover:bg-white cursor-pointer transition-all shadow-2xs">
                    <input
                      type="checkbox"
                      checked={cashDrawerShowManualButton}
                      onChange={e => {
                        const checked = e.target.checked;
                        setCashDrawerShowManualButton(checked);
                        handleUpdateReceiptSetting("cashDrawerShowManualButton", checked ? "true" : "false");
                      }}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                    <div className="space-y-1">
                      <span className="text-xs font-extrabold text-slate-900 block">Show Manual Kick Button</span>
                      <span className="text-[11px] text-slate-500 block leading-relaxed">
                        Display a quick-access manual [Open Drawer] button on POS header &amp; Job Table.
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            {/* POS Printer & Voucher Policies */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Receipt Printer Card */}
              <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-4">
                <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white flex items-center justify-center shadow-md shadow-indigo-500/20">
                    <Printer size={20} />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">Receipt Printing Defaults</h3>
                    <p className="text-xs text-slate-500 font-medium">Default paper sizing and print language.</p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">Receipt Paper Width</Label>
                    <select
                      value={receiptPaperSize}
                      onChange={e => {
                        setReceiptPaperSize(e.target.value);
                        handleUpdateReceiptSetting("receiptPaperSize", e.target.value);
                      }}
                      className="w-full bg-slate-50 border border-slate-200 text-slate-900 text-xs font-bold rounded-xl focus:ring-indigo-500 focus:border-indigo-500 block p-2.5 h-10"
                    >
                      <option value="80mm">80mm (Standard POS Thermal)</option>
                      <option value="58mm">58mm (Compact Mobile Thermal)</option>
                      <option value="A5">A5 (Half Letter Sheet)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">Default Receipt Language</Label>
                    <select
                      value={currentLanguage}
                      onChange={e => {
                        setCurrentLanguage(e.target.value);
                        handleUpdateReceiptSetting("language", e.target.value);
                      }}
                      className="w-full bg-slate-50 border border-slate-200 text-slate-900 text-xs font-bold rounded-xl focus:ring-indigo-500 focus:border-indigo-500 block p-2.5 h-10"
                    >
                      <option value="th">ไทย (Thai)</option>
                      <option value="en">English (EN)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Promotion & Voucher Policy */}
              <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-4">
                <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white flex items-center justify-center shadow-md shadow-amber-500/20">
                    <Ticket size={20} />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">Voucher &amp; Discounts</h3>
                    <p className="text-xs text-slate-500 font-medium">Automated coupon policies at checkout.</p>
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="flex items-start gap-3 p-4 rounded-2xl border border-amber-200/90 bg-amber-50/40 hover:bg-amber-50/70 cursor-pointer transition-all shadow-2xs">
                    <input
                      type="checkbox"
                      checked={posAutoApplyVoucher}
                      onChange={e => {
                        const checked = e.target.checked;
                        setPosAutoApplyVoucher(checked);
                        handleUpdateReceiptSetting("posAutoApplyVoucher", checked ? "true" : "false");
                      }}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 cursor-pointer"
                    />
                    <div className="space-y-1">
                      <span className="text-xs font-extrabold text-amber-950 block">
                        Auto-apply Best Voucher at POS (นำคูปองที่ดีที่สุดมาใช้ให้อัตโนมัติ)
                      </span>
                      <span className="text-[11px] text-amber-900/80 block leading-relaxed">
                        เมื่อเลือกลูกค้าที่มีคูปองในระบบ POS จะคำนวณและเลือกคูปองที่ประหยัดให้ลูกค้ามากที่สุดมาหักลดทันที
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            </div>
          </div>
        )
      )}

      {/* ========================================================================= */}
      {/* SECTION 4.5: ORDER SUPPLIES ROLE PERMISSIONS                              */}
      {/* ========================================================================= */}
      {(activeSettingsTab === "all" || activeSettingsTab === "permissions" || activeSettingsTab === "system") && (
        (!settingsSearch || "permission role order supplies detergent cso marketing branch manager processing create item make request".includes(settingsSearch.toLowerCase())) && (
          <div className="space-y-6 animate-in fade-in duration-300">
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-600 to-sky-500 text-white flex items-center justify-center shadow-md shadow-indigo-500/20">
                    <ShieldCheck size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                        Order Supplies Role Permissions (กำหนดสิทธิ์การใช้งานเมนู Order Supplies)
                      </h3>
                      <span className="text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                        Role-Based Access Control
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      กำหนดสิทธิ์แยกตามตำแหน่ง (CSO, Marketing, Branch Manager ฯลฯ) สำหรับการจัดการออเดอร์อุปกรณ์และน้ำยาซักรีด
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleResetDefaultSupplyPermissions}
                    disabled={savingSupplyPerms}
                    className="h-9 px-3 rounded-xl text-xs font-bold text-slate-600 border-slate-200 hover:bg-slate-100 gap-1.5 cursor-pointer"
                  >
                    <RotateCcw size={13} />
                    <span>ค่าเริ่มต้น (Reset Default)</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSaveSupplyPermissions}
                    disabled={savingSupplyPerms}
                    className="h-9 px-4 rounded-xl text-xs font-extrabold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm gap-1.5 cursor-pointer"
                  >
                    <Save size={14} />
                    <span>{savingSupplyPerms ? "กำลังบันทึก..." : "Save Permissions (บันทึกสิทธิ์)"}</span>
                  </Button>
                </div>
              </div>

              {/* Permission Legend Pills */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3 rounded-2xl bg-sky-50/70 border border-sky-200/80 space-y-1">
                  <div className="text-xs font-black text-sky-900 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-sky-600" />
                    <span>1. Processing Order</span>
                  </div>
                  <p className="text-[11px] text-sky-800/80 leading-relaxed">
                    อนุมัติออเดอร์ (Approve), สั่งซื้อกับซัพพลายเออร์ (Processing), จัดส่ง (Dispatched) และดูออเดอร์ทุกสาขา (เช่น <strong>CSO</strong>)
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-purple-50/70 border border-purple-200/80 space-y-1">
                  <div className="text-xs font-black text-purple-900 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-purple-600" />
                    <span>2. Create Item</span>
                  </div>
                  <p className="text-[11px] text-purple-800/80 leading-relaxed">
                    เข้าถึงแท็บ Catalog เพื่อเพิ่ม/แก้ไข/ลบรายการสินค้า และเปิด-ปิดสถานะพร้อมสั่งซื้อ (เช่น <strong>Marketing</strong>)
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 space-y-1">
                  <div className="text-xs font-black text-emerald-900 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-600" />
                    <span>3. Make Order</span>
                  </div>
                  <p className="text-[11px] text-emerald-800/80 leading-relaxed">
                    กดเลือกสั่งเบิกน้ำยาและอุปกรณ์ที่มีอยู่ใน Catalog มาตรฐานของสาขา (เช่น <strong>Branch Manager</strong>)
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200/80 space-y-1">
                  <div className="text-xs font-black text-amber-900 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-600" />
                    <span>4. Request Order</span>
                  </div>
                  <p className="text-[11px] text-amber-800/80 leading-relaxed">
                    ส่งคำขอสั่งซื้ออุปกรณ์พิเศษนอกเหนือจากใน Catalog (+ Request Custom Item) (เช่น <strong>Branch Manager</strong>)
                  </p>
                </div>
              </div>

              {/* Permissions Matrix Table */}
              <div className="overflow-x-auto rounded-2xl border border-slate-200">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-black uppercase tracking-wider text-slate-500">
                      <th className="py-3.5 px-4 min-w-[220px]">Role / ตำแหน่ง</th>
                      <th className="py-3.5 px-3 text-center min-w-[135px]">
                        <span className="text-sky-700">Processing Order</span>
                        <span className="block text-[9px] font-semibold text-slate-400 normal-case">ดำเนินการจัดซื้อ/จัดส่ง</span>
                      </th>
                      <th className="py-3.5 px-3 text-center min-w-[135px]">
                        <span className="text-purple-700">Create Item</span>
                        <span className="block text-[9px] font-semibold text-slate-400 normal-case">เพิ่ม/แก้ไขสินค้าใน Catalog</span>
                      </th>
                      <th className="py-3.5 px-3 text-center min-w-[135px]">
                        <span className="text-emerald-700">Make Order</span>
                        <span className="block text-[9px] font-semibold text-slate-400 normal-case">สั่งเบิกจาก Catalog</span>
                      </th>
                      <th className="py-3.5 px-3 text-center min-w-[135px]">
                        <span className="text-amber-700">Request Order</span>
                        <span className="block text-[9px] font-semibold text-slate-400 normal-case">ขอสั่งซื้อรายการพิเศษ</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {SUPPLY_PERMISSION_ROLES.map(roleMeta => {
                      const entry = supplyPermissions[roleMeta.role] || DEFAULT_SUPPLY_ROLE_PERMISSIONS[roleMeta.role] || {
                        canProcessOrder: false,
                        canCreateItem: false,
                        canMakeOrder: false,
                        canRequestOrder: false,
                      };
                      const isSuper = roleMeta.role === "admin";
                      return (
                        <tr key={roleMeta.role} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-2">
                              <span className="font-black text-slate-900 text-xs">{roleMeta.label}</span>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 uppercase">
                                {roleMeta.role}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 font-medium mt-0.5">{roleMeta.labelTh}</div>
                            <div className="text-[10px] text-slate-400 mt-0.5">{roleMeta.description}</div>
                          </td>

                          {(
                            [
                              { key: "canProcessOrder", activeBg: "bg-sky-600", ring: "ring-sky-500/20" },
                              { key: "canCreateItem", activeBg: "bg-purple-600", ring: "ring-purple-500/20" },
                              { key: "canMakeOrder", activeBg: "bg-emerald-600", ring: "ring-emerald-500/20" },
                              { key: "canRequestOrder", activeBg: "bg-amber-500", ring: "ring-amber-500/20" },
                            ] as const
                          ).map(col => {
                            const checked = isSuper ? true : Boolean(entry[col.key]);
                            return (
                              <td key={col.key} className="py-3.5 px-3 text-center">
                                <button
                                  type="button"
                                  disabled={isSuper}
                                  onClick={() => handleToggleSupplyPermission(roleMeta.role, col.key)}
                                  className={
                                    "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold transition-all " +
                                    (isSuper
                                      ? "bg-slate-900 text-white opacity-80 cursor-not-allowed"
                                      : checked
                                      ? col.activeBg + " text-white shadow-xs ring-4 " + col.ring + " cursor-pointer"
                                      : "bg-slate-100 text-slate-400 hover:bg-slate-200/80 hover:text-slate-600 cursor-pointer")
                                  }
                                >
                                  {checked ? <Check size={13} /> : <X size={13} />}
                                  <span>{checked ? "Allowed" : "Disabled"}</span>
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )
      )}

      {/* ========================================================================= */}
      {/* SECTION 5: SYSTEM, INTEGRATIONS & SECURITY                                */}
      {/* ========================================================================= */}
      {(activeSettingsTab === "all" || activeSettingsTab === "system") && (
        (!settingsSearch || "system api google maps rider commission rate timeout session security deploy customer portal app member item count qc checker washing ironing department checklist".includes(settingsSearch.toLowerCase())) && (
          <div className="space-y-6 animate-in fade-in duration-300">
            {/* Laundry Item Count & Department QC System Switch Card */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-md shadow-indigo-500/20">
                    <Layers size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                        Laundry Item Count &amp; Department QC System (/item-check)
                      </h3>
                      <span
                        className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full ${
                          enableItemCountQc
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {enableItemCountQc
                          ? "Active (เปิดใช้งาน)"
                          : "Disabled (ปิดใช้งาน)"}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-medium">
                      Activate or deactivate per-garment item counting, treatment routing (Wash / Iron / Dry Clean), employee ownership tracking, and dedicated department station pages.
                    </p>
                  </div>
                </div>
              </div>

              <div className="max-w-3xl space-y-4">
                <div
                  onClick={() => handleToggleItemCountQc(!enableItemCountQc)}
                  className={`flex items-start justify-between gap-4 p-4.5 rounded-2xl border transition-all cursor-pointer ${
                    enableItemCountQc
                      ? "bg-indigo-50/50 border-indigo-200/90 shadow-2xs"
                      : "bg-slate-50/80 border-slate-200/80 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        enableItemCountQc
                          ? "bg-indigo-600 text-white shadow-xs"
                          : "bg-slate-200 text-slate-500"
                      }`}
                    >
                      <Layers size={18} />
                    </div>
                    <div>
                      <span className="text-sm font-extrabold text-slate-900 block">
                        Activate Item Count &amp; Department QC Workflow (เปิดใช้งานระบบตรวจนับผ้าแยกแผนก)
                      </span>
                      <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                        When <strong>Active</strong>, staff can access the <strong>Item Count &amp; QC</strong> board in Admin, the <strong>Item Count</strong> button inside Order Dialogs, live stage &amp; employee badges on Kanban cards, and the standalone department pages (<code>/item-check/checker</code>, <code>/item-check/washing</code>, <code>/item-check/ironing</code>, <code>/item-check/delivery-prep</code>). When <strong>Disabled</strong>, all Item Count &amp; QC menus and badges are hidden.
                      </p>
                    </div>
                  </div>

                  <div
                    className={`w-11 h-6 rounded-full transition-colors relative shrink-0 mt-1 ${
                      enableItemCountQc ? "bg-indigo-600" : "bg-slate-300"
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-transform ${
                        enableItemCountQc ? "translate-x-5.5" : "translate-x-0.5"
                      }`}
                    />
                  </div>
                </div>

                {enableItemCountQc && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <a
                      href="/item-check"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-xs transition-all"
                    >
                      <span>Open All Departments Hub (/item-check)</span>
                      <ArrowRight size={13} />
                    </a>
                    <a
                      href="/item-check/checker"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 text-xs font-extrabold transition-all"
                    >
                      <span>1. Checker Page</span>
                    </a>
                    <a
                      href="/item-check/washing"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-blue-100 hover:bg-blue-200 text-blue-950 border border-blue-300 text-xs font-extrabold transition-all"
                    >
                      <span>2. Washing Page</span>
                    </a>
                    <a
                      href="/item-check/ironing"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-violet-100 hover:bg-violet-200 text-violet-950 border border-violet-300 text-xs font-extrabold transition-all"
                    >
                      <span>3. Ironing Page</span>
                    </a>
                    <a
                      href="/item-check/delivery-prep"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-teal-100 hover:bg-teal-200 text-teal-950 border border-teal-300 text-xs font-extrabold transition-all"
                    >
                      <span>4. Delivery Prep Page</span>
                    </a>
                  </div>
                )}
              </div>
            </div>

            {/* Customer Portal & Mobile App Switch Card */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center shadow-md shadow-sky-500/20">
                    <Sparkles size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                        Customer Portal &amp; Mobile Web App (/portal)
                      </h3>
                      <span
                        className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full ${
                          enableCustomerPortal
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {enableCustomerPortal
                          ? "Public Live (เปิดใช้งานจริง)"
                          : "Disabled (ปิดระบบ — ดีดไปหน้า /login)"}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-medium">
                      สวิตช์ควบคุมการเปิด-ปิดระบบสมาชิก ติดตามสถานะผ้า และจองคิวรับผ้าออนไลน์สำหรับลูกค้าทั่วไป
                    </p>
                  </div>
                </div>
              </div>

              <div className="max-w-3xl space-y-4">
                <div
                  onClick={() => handleToggleCustomerPortal(!enableCustomerPortal)}
                  className={`flex items-start justify-between gap-4 p-4.5 rounded-2xl border transition-all cursor-pointer ${
                    enableCustomerPortal
                      ? "bg-emerald-50/50 border-emerald-200/90 shadow-2xs"
                      : "bg-slate-50/80 border-slate-200/80 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        enableCustomerPortal
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "bg-slate-200 text-slate-500"
                      }`}
                    >
                      <Sparkles size={18} />
                    </div>
                    <div>
                      <span className="text-sm font-extrabold text-slate-900 block">
                        เปิดให้ลูกค้าทั่วไปเข้าใช้งาน Customer Portal (/portal)
                      </span>
                      <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                        เมื่อ<strong>ปิด</strong> ผู้ที่เข้าลิงก์ <code>/portal</code> ทั้งหมดจะถูกดีด (Redirect) ไปหน้า{" "}
                        <code>/login</code> ของพนักงานทันทีโดยไม่แสดงหน้า Customer Portal ให้เห็นเลย
                        (เฉพาะแอดมินที่กดปุ่ม Preview ด้านล่างเท่านั้นที่จะเปิดทดสอบได้)
                      </p>
                    </div>
                  </div>

                  <div
                    className={`w-11 h-6 rounded-full transition-colors relative shrink-0 mt-1 ${
                      enableCustomerPortal ? "bg-emerald-600" : "bg-slate-300"
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-transform ${
                        enableCustomerPortal ? "translate-x-5.5" : "translate-x-0.5"
                      }`}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <a
                    href="/portal?preview=tls"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-xs transition-all"
                  >
                    <Eye size={14} className="text-sky-400" />
                    <span>เปิดโหมดทดสอบสำหรับทีมงาน (/portal?preview=tls)</span>
                  </a>
                </div>
              </div>
            </div>

            {/* Google Maps API Key Card */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5">
              <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 text-white flex items-center justify-center shadow-md shadow-amber-500/20">
                  <Compass size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">Google Maps Platform &amp; Places API</h3>
                    <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                      enableGoogleApi ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                    }`}>
                      {enableGoogleApi ? 'Active' : 'Disabled'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-medium">Manage third-party search and routing services used across dispatch and map lookups.</p>
                </div>
              </div>

              <div className="max-w-2xl space-y-5">
                {/* Toggle Card */}
                <div 
                  onClick={() => setEnableGoogleApi(!enableGoogleApi)}
                  className={`flex items-start justify-between gap-4 p-4.5 rounded-2xl border transition-all cursor-pointer ${
                    enableGoogleApi
                      ? "bg-amber-50/40 border-amber-200/90 shadow-2xs"
                      : "bg-slate-50/80 border-slate-200/80 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      enableGoogleApi ? 'bg-amber-500 text-white shadow-xs' : 'bg-slate-200 text-slate-500'
                    }`}>
                      <Compass size={18} />
                    </div>
                    <div>
                      <span className="text-sm font-extrabold text-slate-900 block">Enable Google Maps Search (Fallback)</span>
                      <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                        If disabled, location lookups will strictly search within your imported local database. When enabled, Google Maps acts as a rich fallback.
                      </p>
                    </div>
                  </div>

                  <div className={`w-11 h-6 rounded-full transition-colors relative shrink-0 mt-1 ${enableGoogleApi ? 'bg-amber-500' : 'bg-slate-300'}`}>
                    <div className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-transform ${enableGoogleApi ? 'translate-x-5.5' : 'translate-x-0.5'}`} />
                  </div>
                </div>

                {/* API Key Box */}
                <div className={`space-y-2.5 transition-opacity duration-200 ${enableGoogleApi ? 'opacity-100' : 'opacity-50 pointer-events-none'}`}>
                  <div className="flex items-center justify-between">
                    <Label className="font-bold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <ShieldCheck size={14} className="text-emerald-600" />
                      <span>Google Maps API Key</span>
                    </Label>
                    <button
                      type="button"
                      onClick={() => setShowGoogleApiKey(!showGoogleApiKey)}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors inline-flex items-center gap-1 cursor-pointer"
                    >
                      {showGoogleApiKey ? <EyeOff size={13} /> : <Eye size={13} />}
                      <span>{showGoogleApiKey ? "Hide Key" : "Reveal Key"}</span>
                    </button>
                  </div>

                  <div className="relative">
                    <Input 
                      type={showGoogleApiKey ? "text" : "password"} 
                      value={googleApiKey} 
                      onChange={e => setGoogleApiKey(e.target.value)} 
                      placeholder="AIzaSy..." 
                      className="font-mono text-sm h-10.5 rounded-xl border-slate-200 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 pr-10"
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 leading-normal">
                    Requires Places API and Geocoding API to be enabled on your Google Cloud Console. Keys are encrypted and used only for location queries.
                  </p>
                </div>
                
                <Button 
                  onClick={handleSaveApiSettings} 
                  disabled={isVerifyingKey} 
                  className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs h-10 px-5 rounded-xl shadow-xs cursor-pointer transition-all gap-1.5"
                >
                  {isVerifyingKey ? (
                    <>
                      <RefreshCw size={13} className="animate-spin" />
                      <span>Verifying Key...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={14} />
                      <span>Save API Settings</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Rider Commission & Session Security 2-Column Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Rider Commission Settings */}
              <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5 flex flex-col justify-between">
                <div className="space-y-4">
                  <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                    <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white flex items-center justify-center shadow-md shadow-amber-500/20">
                      <Coins size={20} />
                    </div>
                    <div>
                      <h3 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">Rider Commission Rate</h3>
                      <p className="text-xs text-slate-500 font-medium">Payout calculation per kilometer for delivery team.</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">Commission Rate (฿ per km)</Label>
                    <div className="relative max-w-[200px]">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-black">฿</span>
                      <Input 
                        id="rider-commission-input"
                        type="number" 
                        step="0.1"
                        value={commissionRateInput} 
                        onChange={e => setCommissionRateInput(e.target.value)} 
                        placeholder="2.0" 
                        className="pl-8 font-black text-sm h-11 rounded-xl"
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 leading-normal">
                      Used to calculate pickup and delivery rider payout based on distance from branch. Default is ฿2.0 / km.
                    </p>
                  </div>
                </div>

                <Button 
                  id="save-commission-btn" 
                  onClick={handleSaveCommissionSettings} 
                  className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs h-10 px-4 rounded-xl shadow-xs self-start cursor-pointer"
                >
                  Save Commission Rate
                </Button>
              </div>

              {/* Security & Idle Session Timeout */}
              <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5 flex flex-col justify-between">
                <div className="space-y-4">
                  <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                    <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white flex items-center justify-center shadow-md shadow-indigo-500/20">
                      <Clock size={20} />
                    </div>
                    <div>
                      <h3 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">Security &amp; Session Timeout</h3>
                      <p className="text-xs text-slate-500 font-medium">Idle user auto-logout duration.</p>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">
                      Idle Timeout Duration
                    </Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative w-32">
                        <Input
                          type="number"
                          min="0"
                          step="1"
                          value={sessionTimeoutInput}
                          onChange={(e) => setSessionTimeoutInput(e.target.value)}
                          placeholder="20"
                          className="font-black pr-12 h-10 text-xs rounded-xl"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-400 font-bold">min</span>
                      </div>
                      <div className="flex items-center gap-1">
                        {["15", "20", "30", "60", "0"].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => handleSaveSessionTimeout(preset)}
                            className={`px-2 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                              sessionTimeoutInput === preset
                                ? "bg-indigo-50 border-indigo-300 text-indigo-800"
                                : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                            }`}
                          >
                            {preset === "0" ? "Off" : `${preset}m`}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600 leading-relaxed">
                    <ShieldCheck size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                    <span>
                      <strong>Force Re-login on Deploy:</strong> The system automatically logs out stale sessions whenever a new application build is deployed.
                    </span>
                  </div>
                </div>

                <Button
                  type="button"
                  onClick={() => handleSaveSessionTimeout()}
                  className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs h-10 px-4 rounded-xl shadow-xs self-start cursor-pointer"
                >
                  Save Timeout Settings
                </Button>
              </div>
            </div>

            {/* Telegram 2FA & Forgot Password Security Card */}
            <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 shadow-xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-sky-500 to-blue-600 text-white flex items-center justify-center shadow-md shadow-sky-500/20">
                    <Send size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                        Telegram 2FA &amp; Forgot Password
                      </h3>
                      <span
                        className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full ${
                          tgAuthEnabled
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {tgAuthEnabled ? "Active" : "Disabled"}
                      </span>
                      <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">
                        {tgLinkedCount} / {tgTotalStaffCount} Staff Linked
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-medium">
                      ยืนยันตัวตน 2 ชั้น (2FA) สำหรับพนักงานทุกคน และรีเซ็ตรหัสผ่านผ่าน Telegram OTP ฟรี
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={loadTelegramAuthSettings}
                  className="text-xs font-bold gap-1.5 self-start sm:self-auto cursor-pointer"
                >
                  <RefreshCw size={13} />
                  <span>Refresh Status</span>
                </Button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Left: Bot Config & Policies */}
                <div className="space-y-4">
                  {/* Master Switch */}
                  <div
                    onClick={() => setTgAuthEnabled(!tgAuthEnabled)}
                    className={`flex items-start justify-between gap-4 p-4 rounded-2xl border transition-all cursor-pointer ${
                      tgAuthEnabled
                        ? "bg-sky-50/50 border-sky-200 shadow-2xs"
                        : "bg-slate-50/80 border-slate-200/80 hover:bg-slate-50"
                    }`}
                  >
                    <div>
                      <span className="text-sm font-extrabold text-slate-900 block">
                        เปิดใช้งาน Telegram 2FA &amp; Forgot Password
                      </span>
                      <p className="text-xs text-slate-500 mt-0.5">
                        แนะนำให้ผูกบัญชี Telegram ของ Admin ให้เรียบร้อยก่อนเปิดสวิตช์นี้
                      </p>
                    </div>
                    <div
                      className={`w-11 h-6 rounded-full transition-colors relative shrink-0 mt-1 ${
                        tgAuthEnabled ? "bg-sky-600" : "bg-slate-300"
                      }`}
                    >
                      <div
                        className={`w-5 h-5 bg-white rounded-full shadow-xs absolute top-0.5 transition-transform ${
                          tgAuthEnabled ? "translate-x-5.5" : "translate-x-0.5"
                        }`}
                      />
                    </div>
                  </div>

                  {/* Policy Checkboxes */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50/50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tgRequireAllUsers}
                        onChange={(e) => setTgRequireAllUsers(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded accent-sky-600 cursor-pointer"
                      />
                      <div>
                        <span className="text-xs font-bold text-slate-800 block">บังคับ 2FA ทุกคน</span>
                        <span className="text-[11px] text-slate-500">พนักงานทุก Role ต้องยืนยัน OTP</span>
                      </div>
                    </label>
                    <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50/50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tgRequireBindingOnLogin}
                        onChange={(e) => setTgRequireBindingOnLogin(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded accent-sky-600 cursor-pointer"
                      />
                      <div>
                        <span className="text-xs font-bold text-slate-800 block">ผูกอัตโนมัติตอน Login</span>
                        <span className="text-[11px] text-slate-500">คนยังไม่ผูก จะขึ้น QR ให้กด Start</span>
                      </div>
                    </label>
                  </div>

                  {/* Bot Token & Username */}
                  <div className="space-y-2">
                    <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">
                      Telegram Auth Bot Token (จาก @BotFather)
                    </Label>
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <Input
                          type={showTgBotToken ? "text" : "password"}
                          value={tgBotToken}
                          onChange={(e) => setTgBotToken(e.target.value)}
                          placeholder="1234567890:AAH..."
                          className="pl-9 pr-9 h-10 text-xs font-mono rounded-xl"
                        />
                        <button
                          type="button"
                          onClick={() => setShowTgBotToken((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showTgBotToken ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleTestTgAuthBot}
                        disabled={isTestingTgAuth}
                        className="h-10 text-xs font-bold rounded-xl shrink-0 cursor-pointer"
                      >
                        {isTestingTgAuth ? "Testing..." : "Test Bot"}
                      </Button>
                    </div>
                    {tgBotUsername && (
                      <p className="text-[11px] text-emerald-700 font-semibold">
                        Bot Username: @{tgBotUsername} {tgHasBotToken ? "(Configured)" : ""}
                      </p>
                    )}
                  </div>

                  {/* Trust Device Days */}
                  <div className="space-y-1.5">
                    <Label className="font-bold text-xs uppercase tracking-wider text-slate-700">
                      จำอุปกรณ์ที่ยืนยันแล้ว (Trust Device)
                    </Label>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {[
                        { val: "0", label: "ถาม OTP ทุกครั้ง" },
                        { val: "7", label: "7 วัน" },
                        { val: "14", label: "14 วัน" },
                        { val: "30", label: "30 วัน" },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          onClick={() => setTgTrustDeviceDays(opt.val)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                            tgTrustDeviceDays === opt.val
                              ? "bg-sky-50 border-sky-300 text-sky-800"
                              : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      onClick={handleSaveTgAuthSettings}
                      disabled={isLoadingTgAuth}
                      className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs h-10 px-4 rounded-xl shadow-xs cursor-pointer"
                    >
                      {isLoadingTgAuth ? "Saving..." : "Save Telegram 2FA Settings"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleRegisterTgAuthWebhook}
                      disabled={isLoadingTgAuth || !tgHasBotToken}
                      className="text-xs font-bold h-10 px-3 rounded-xl cursor-pointer"
                    >
                      Register Prod Webhook
                    </Button>
                  </div>
                  {tgWebhookUrl && (
                    <p className="text-[11px] text-slate-500 font-mono truncate" title={tgWebhookUrl}>
                      Webhook: {tgWebhookUrl}
                    </p>
                  )}
                </div>

                {/* Right: Admin Quick-Link & Guide */}
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50/80 border border-slate-200/80 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-black text-slate-900">บัญชี Telegram ของคุณ (Admin)</h4>
                    {tgMyLink ? (
                      <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                        ✔ Linked
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                        Not Linked
                      </span>
                    )}
                  </div>

                  {tgMyLink ? (
                    <div className="p-3.5 rounded-xl bg-white border border-emerald-200 space-y-1 text-xs">
                      <p className="font-bold text-slate-900">
                        {tgMyLink.telegramUsername ? `@${tgMyLink.telegramUsername}` : tgMyLink.telegramFirstName || "Telegram User"}
                      </p>
                      <p className="text-slate-500 font-mono text-[11px]">
                        Chat ID: {tgMyLink.telegramChatId}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-xs text-slate-600 leading-relaxed">
                        1. บันทึก Bot Token จาก <span className="font-bold">@BotFather</span> ด้านซ้ายให้เรียบร้อยก่อน
                        <br />
                        2. กดปุ่มด้านล่างเพื่อผูกบัญชี Telegram ของ Admin ก่อนเปิดบังคับใช้ 2FA
                      </p>
                      <Button
                        type="button"
                        onClick={handleGenerateMyTgLink}
                        disabled={!tgHasBotToken || !tgBotUsername}
                        className="bg-[#229ED9] hover:bg-[#1b8cc2] text-white font-bold text-xs h-9 px-4 rounded-xl gap-1.5 cursor-pointer"
                      >
                        <Send size={14} />
                        <span>ผูกบัญชี Telegram ของฉัน</span>
                      </Button>

                      {tgQuickLinkUrl && (
                        <div className="p-3.5 rounded-xl bg-white border border-sky-200 flex flex-col sm:flex-row items-center gap-3">
                          <img
                            src={`https://api.qrserver.com/v1/create-qr-code/?size=120x120&data=${encodeURIComponent(
                              tgQuickLinkUrl
                            )}`}
                            alt="Admin Telegram Link QR"
                            width={100}
                            height={100}
                            className="rounded-lg border border-slate-200"
                          />
                          <div className="space-y-2 text-xs flex-1">
                            <p className="font-bold text-slate-800">สแกน QR หรือคลิกลิงก์แล้วกด Start</p>
                            <a
                              href={tgQuickLinkUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-sky-600 hover:text-sky-700 font-bold underline"
                            >
                              <span>เปิดลิงก์ใน Telegram</span>
                              <ExternalLink size={12} />
                            </a>
                            <p className="text-[11px] text-slate-400">ระบบกำลังตรวจสอบการกด Start อัตโนมัติ...</p>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="p-3 rounded-xl bg-white border border-slate-200/80 text-[11px] text-slate-500 leading-relaxed">
                    <strong>หมายเหตุ:</strong> สามารถดูสถานะการผูก Telegram, ส่งลิงก์ผูก หรือกดปลดล็อก/รีเซ็ต 2FA รายคนได้ที่เมนู{" "}
                    <strong className="text-slate-700">Users</strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )
      )}


      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col p-0 overflow-hidden rounded-2xl border-none shadow-2xl">
          <form onSubmit={handleSubmit} className="flex flex-col h-full max-h-[90vh]">
            <DialogHeader className="p-8 bg-slate-900 text-white shrink-0">
              <DialogTitle className="text-2xl font-black tracking-tight flex items-center gap-2.5">
                {isCorporateCatalog ? <Building className="text-amber-400" size={26} /> : <Tag className="text-indigo-400" size={26} />}
                {editingList 
                  ? (isCorporateCatalog ? "Edit Corporate B2B Catalog" : "Edit Price List") 
                  : (isCorporateCatalog ? "Create Corporate B2B Catalog" : "Create New Price List")}
              </DialogTitle>
              <DialogDescription className="text-slate-300 text-sm mt-1">
                {isCorporateCatalog 
                  ? "Define independent contract items and pricing exclusively for this corporate client. Add, remove, or customize items freely." 
                  : "Configure custom price overrides for specific services. Unmodified items will automatically inherit the standard store base price."}
              </DialogDescription>
            </DialogHeader>

            <div className="flex-1 overflow-y-auto p-8 bg-slate-50/50">
              <div className="space-y-8">
                {/* Catalog Type Switcher */}
                <div className="space-y-2">
                  <Label className="text-xs font-black text-slate-400 uppercase tracking-widest">
                    Catalog Type
                  </Label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setIsCorporateCatalog(true);
                        if (customItems.length === 0) {
                          const initialItems: PriceListItem[] = services
                            .filter(s => s.isActive !== false && s.category !== 'PACKAGE')
                            .map(s => ({
                              id: s.id,
                              serviceId: s.id,
                              name: s.name,
                              nameEn: s.nameEn || null,
                              category: s.category || "GENERAL",
                              unit: s.unit || "pcs",
                              price: servicePrices[s.id] ?? s.price ?? 0,
                            }));
                          setCustomItems(initialItems);
                        }
                      }}
                      className={`p-4 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                        isCorporateCatalog
                          ? "border-amber-400 bg-amber-50/70 shadow-sm ring-2 ring-amber-400/20"
                          : "border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-sm flex items-center gap-2 text-amber-950">
                          <Building size={16} className="text-amber-600" />
                          Corporate B2B Catalog
                        </span>
                        {isCorporateCatalog && (
                          <span className="text-[10px] font-black uppercase bg-amber-500 text-white px-2 py-0.5 rounded-full">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-amber-900/80 leading-relaxed font-medium">
                        Dedicated product catalog for this company. Freely add, remove, and set custom contract prices.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsCorporateCatalog(false)}
                      className={`p-4 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                        !isCorporateCatalog
                          ? "border-indigo-400 bg-indigo-50/70 shadow-sm ring-2 ring-indigo-400/20"
                          : "border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-sm flex items-center gap-2 text-indigo-950">
                          <Tag size={16} className="text-indigo-600" />
                          Standard Price Override
                        </span>
                        {!isCorporateCatalog && (
                          <span className="text-[10px] font-black uppercase bg-indigo-600 text-white px-2 py-0.5 rounded-full">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-indigo-900/80 leading-relaxed font-medium">
                        Uses the store's main service catalog with custom discounted overrides on selected items.
                      </p>
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  <Label className="text-xs font-black text-slate-400 uppercase tracking-widest">
                    {isCorporateCatalog ? "Company / Contract Identification" : "Price List Identification"}
                  </Label>
                  <Input 
                    required 
                    value={name} 
                    onChange={e => setName(e.target.value)} 
                    placeholder={isCorporateCatalog ? "e.g. Corporate - Hotel Marriott, Corporate - Bangkok Hospital" : "e.g. Wholesale Partners, VIP Members"} 
                    className="h-14 bg-white text-lg font-bold border-slate-200 focus-visible:ring-indigo-500 rounded-xl shadow-sm"
                  />
                </div>

                {isCorporateCatalog ? (
                  /* ======================================================== */
                  /* CORPORATE B2B CATALOG: INDEPENDENT ITEMS TABLE           */
                  /* ======================================================== */
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <Label className="text-xs font-black text-slate-400 uppercase tracking-widest block mb-1">
                          Contract Product Items
                        </Label>
                        <p className="text-xs text-slate-500 font-medium">
                          Remove unused items or add custom items exclusive to this corporate contract.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="relative">
                          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                          <Input
                            placeholder="Search items..."
                            value={catalogSearch}
                            onChange={e => setCatalogSearch(e.target.value)}
                            className="h-9 pl-8 w-44 text-xs bg-white rounded-xl"
                          />
                        </div>
                        <Button
                          type="button"
                          onClick={() => {
                            const newItem: PriceListItem = {
                              id: `ITEM-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
                              name: "",
                              nameEn: "",
                              category: "B2B",
                              unit: "pcs",
                              price: 0,
                            };
                            setCustomItems(prev => [newItem, ...prev]);
                            toast.success("New item row added. Please enter item name and price.");
                          }}
                          className="h-9 px-3 text-xs bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl gap-1.5 shadow-sm cursor-pointer shrink-0"
                        >
                          <Plus size={14} /> Add Contract Item
                        </Button>
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                      <div className="max-h-[420px] overflow-y-auto">
                        <table className="w-full text-sm text-left">
                          <thead className="bg-amber-50/70 border-b border-amber-200/60 text-[10px] uppercase font-black text-amber-950 tracking-wider sticky top-0 z-10">
                            <tr>
                              <th className="px-4 py-3 w-[45px]">#</th>
                              <th className="px-4 py-3">Item / Service Name</th>
                              <th className="px-4 py-3 w-[140px]">Category</th>
                              <th className="px-4 py-3 w-[110px]">Unit</th>
                              <th className="px-4 py-3 w-[150px]">Contract Price (฿)</th>
                              <th className="px-4 py-3 w-[60px] text-center">Delete</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {customItems.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="text-center py-10 text-slate-400 text-xs">
                                  No contract items yet. Click "+ Add Contract Item" to get started.
                                </td>
                              </tr>
                            ) : (
                              customItems
                                .map((item, index) => ({ item, index }))
                                .filter(({ item }) => {
                                  if (!catalogSearch.trim()) return true;
                                  const q = catalogSearch.toLowerCase();
                                  return (
                                    item.name.toLowerCase().includes(q) ||
                                    (item.nameEn && item.nameEn.toLowerCase().includes(q)) ||
                                    (item.category && item.category.toLowerCase().includes(q))
                                  );
                                })
                                .map(({ item, index }) => (
                                  <tr key={item.id || index} className="hover:bg-amber-50/20 transition-colors">
                                    <td className="px-4 py-2.5 text-xs font-mono text-slate-400 font-bold">
                                      {index + 1}
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <Input
                                        placeholder="Enter item/service name, e.g. Bed Sheet 350 TC"
                                        value={item.name}
                                        onChange={e => {
                                          const val = e.target.value;
                                          setCustomItems(prev => {
                                            const next = [...prev];
                                            next[index] = { ...next[index], name: val };
                                            return next;
                                          });
                                        }}
                                        className="h-9 text-xs font-bold text-slate-900 bg-white border-slate-200 rounded-xl"
                                      />
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <Input
                                        placeholder="Category"
                                        value={item.category || ""}
                                        onChange={e => {
                                          const val = e.target.value.toUpperCase();
                                          setCustomItems(prev => {
                                            const next = [...prev];
                                            next[index] = { ...next[index], category: val };
                                            return next;
                                          });
                                        }}
                                        className="h-9 text-xs font-bold uppercase text-slate-700 bg-white border-slate-200 rounded-xl"
                                      />
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <Input
                                        placeholder="e.g. pcs, kg"
                                        value={item.unit || ""}
                                        onChange={e => {
                                          const val = e.target.value;
                                          setCustomItems(prev => {
                                            const next = [...prev];
                                            next[index] = { ...next[index], unit: val };
                                            return next;
                                          });
                                        }}
                                        className="h-9 text-xs text-slate-700 bg-white border-slate-200 rounded-xl"
                                      />
                                    </td>
                                    <td className="px-4 py-2.5">
                                      <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold">฿</span>
                                        <Input
                                          type="number"
                                          step="0.01"
                                          value={item.price}
                                          onChange={e => {
                                            const val = parseFloat(e.target.value) || 0;
                                            setCustomItems(prev => {
                                              const next = [...prev];
                                              next[index] = { ...next[index], price: val };
                                              return next;
                                            });
                                          }}
                                          className="h-9 text-xs font-bold font-mono pl-7 bg-white border-amber-300 focus-visible:ring-amber-500 rounded-xl text-amber-950"
                                        />
                                      </div>
                                    </td>
                                    <td className="px-4 py-2.5 text-center">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => {
                                          setCustomItems(prev => prev.filter((_, i) => i !== index));
                                        }}
                                        className="h-8 w-8 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                                        title="Remove item from contract"
                                      >
                                        <Trash2 size={14} />
                                      </Button>
                                    </td>
                                  </tr>
                                ))
                            )}
                          </tbody>
                        </table>
                      </div>
                      <div className="p-3 bg-slate-50 border-t border-slate-200 text-xs font-bold text-slate-600 flex justify-between items-center">
                        <span>Total items in this contract: <strong className="text-amber-800">{customItems.length}</strong> items</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            const newItem: PriceListItem = {
                              id: `ITEM-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
                              name: "",
                              nameEn: "",
                              category: "B2B",
                              unit: "pcs",
                              price: 0,
                            };
                            setCustomItems(prev => [...prev, newItem]);
                          }}
                          className="h-7 text-xs border-dashed border-amber-400 text-amber-800 hover:bg-amber-100 rounded-lg cursor-pointer"
                        >
                          <Plus size={12} className="mr-1" /> Add 1 More Item
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* ======================================================== */
                  /* STANDARD PRICE OVERRIDES TABLE                           */
                  /* ======================================================== */
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <Label className="text-xs font-black text-slate-400 uppercase tracking-widest">
                        Pricing Configuration ({services.filter(s => s.category !== "PACKAGE" && servicePrices[s.id] !== undefined && servicePrices[s.id] !== s.price).length} Overrides)
                      </Label>
                      <div className="relative w-full sm:w-64">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <Input
                          placeholder="Search service name or category..."
                          value={catalogSearch}
                          onChange={e => setCatalogSearch(e.target.value)}
                          className="h-9 pl-8 text-xs rounded-xl bg-white border-slate-200"
                        />
                      </div>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                      <table className="w-full text-sm text-left">
                        <thead className="bg-slate-100/50 border-b border-slate-200 text-[10px] uppercase font-black text-slate-500 tracking-wider">
                          <tr>
                            <th className="px-6 py-4">Service Name</th>
                            <th className="px-6 py-4 w-[140px]">Base Price</th>
                            <th className="px-6 py-4 w-[280px]">Custom Override (฿)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {services
                            .filter(service => service.category !== "PACKAGE")
                            .filter(service => {
                              if (!catalogSearch.trim()) return true;
                              const q = catalogSearch.toLowerCase();
                              return (
                                service.name.toLowerCase().includes(q) ||
                                (service.nameEn || "").toLowerCase().includes(q) ||
                                (service.category || "").toLowerCase().includes(q) ||
                                service.id.toLowerCase().includes(q)
                              );
                            })
                            .map(service => (
                            <tr key={service.id} className="hover:bg-slate-50 transition-colors group">
                              <td className="px-6 py-4">
                                <div className="font-bold text-slate-900 text-base">{service.name}</div>
                                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mt-0.5">{service.category}</div>
                              </td>
                              <td className="px-6 py-4 font-semibold text-slate-500">
                                ฿{service.price.toLocaleString()}
                              </td>
                              <td className="px-6 py-4">
                                <div className="flex items-center gap-2">
                                  <div className="relative flex-1">
                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold">฿</span>
                                    <Input 
                                      type="number" 
                                      step="0.01"
                                      className={`h-11 w-full pl-8 font-bold rounded-xl transition-all ${servicePrices[service.id] !== undefined && servicePrices[service.id] !== service.price ? "border-indigo-300 bg-indigo-50 text-indigo-900 focus-visible:ring-indigo-500" : "border-slate-200 bg-slate-50 focus-visible:ring-slate-400"}`} 
                                      value={servicePrices[service.id] ?? service.price}
                                      onChange={e => handlePriceChange(service.id, e.target.value)}
                                    />
                                  </div>
                                  {servicePrices[service.id] !== undefined && servicePrices[service.id] !== service.price ? (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        setServicePrices(prev => {
                                          const next = { ...prev };
                                          delete next[service.id];
                                          return next;
                                        });
                                      }}
                                      className="h-11 px-2.5 text-xs font-semibold text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl shrink-0 cursor-pointer"
                                      title="Revert to Base Price"
                                    >
                                      <RotateCcw size={12} className="mr-1" /> Revert
                                    </Button>
                                  ) : (
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 py-1 bg-slate-100 rounded-md shrink-0">
                                      Base
                                    </span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <DialogFooter className="p-6 border-t border-slate-100 bg-white shrink-0">
              <Button type="button" variant="ghost" onClick={() => setIsModalOpen(false)} className="h-12 rounded-xl px-6 font-semibold cursor-pointer">Cancel</Button>
              <Button type="submit" className="h-12 rounded-xl px-8 bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-lg shadow-indigo-200 cursor-pointer">
                {editingList ? "Save Price List" : "Create Price List"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={isShopModalOpen} onOpenChange={setIsShopModalOpen}>
        <DialogContent className="max-w-2xl p-0 overflow-hidden rounded-2xl border-none shadow-2xl bg-white">
          <form onSubmit={handleShopSubmit}>
            <DialogHeader className="p-6 bg-slate-50 border-b border-slate-100 shrink-0">
              <DialogTitle className="text-xl font-bold text-slate-900 flex items-center gap-2">
                <Store className="text-emerald-500" />
                {editingShop ? "Edit Branch Location" : "Add New Branch"}
              </DialogTitle>
              <DialogDescription className="mt-1">
                This location will be available for pickup/delivery calculations.
              </DialogDescription>
            </DialogHeader>
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-sm font-semibold">Branch Name</Label>
                  <Input required value={shopName} onChange={e => setShopName(e.target.value)} placeholder="e.g. Sukhumvit Soi 11" className="h-10" />
                </div>
                <div className="space-y-2">
                  <Label className="text-sm font-semibold">Area Zone</Label>
                  <select 
                    value={shopArea} 
                    onChange={e => setShopArea(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 text-slate-900 text-sm font-bold rounded-lg focus:ring-emerald-500 focus:border-emerald-500 block p-2.5 h-10"
                  >
                    <option value="BKK">BKK (Bangkok)</option>
                    <option value="PTY">PTY (Pattaya)</option>
                  </select>
                </div>
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-semibold">Address & Map Location</Label>
                <LocationInput 
                  id="shop-address"
                  placeholder="Search location or enter address"
                  value={shopAddress}
                  onChange={setShopAddress}
                  onSelectLocation={(loc) => setShopCoords({ lat: loc.lat, lng: loc.lng })}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-sm font-semibold">Latitude</Label>
                  <Input 
                    type="number"
                    step="any"
                    required
                    value={shopCoords.lat}
                    onChange={e => setShopCoords(prev => ({ ...prev, lat: parseFloat(e.target.value) || 0 }))}
                    className="h-10 font-mono text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-sm font-semibold">Longitude</Label>
                  <Input 
                    type="number"
                    step="any"
                    required
                    value={shopCoords.lng}
                    onChange={e => setShopCoords(prev => ({ ...prev, lng: parseFloat(e.target.value) || 0 }))}
                    className="h-10 font-mono text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label className="text-sm font-semibold">Logo URL</Label>
                  <Input 
                    value={shopLogoUrl} 
                    onChange={e => setShopLogoUrl(e.target.value)} 
                    placeholder="https://.../logo.png" 
                    className="h-10 text-xs font-mono" 
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-sm font-semibold">Phone Number</Label>
                  <Input 
                    value={shopPhone} 
                    onChange={e => setShopPhone(e.target.value)} 
                    placeholder="02-123-4567" 
                    className="h-10 text-sm font-bold" 
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-sm font-semibold">Tax ID</Label>
                  <Input 
                    value={shopTaxId} 
                    onChange={e => setShopTaxId(e.target.value)} 
                    placeholder="13-digit Tax ID" 
                    className="h-10 text-sm font-mono" 
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-sm font-semibold flex items-center gap-1.5">
                  Full Address <span className="text-[11px] font-normal text-slate-400">(แสดงบนใบเสร็จ)</span>
                </Label>
                <textarea
                  value={shopAddressFull}
                  onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setShopAddressFull(e.target.value)}
                  placeholder={"เช่น 123/4 ถนนสุขุมวิท แขวงคลองเตย เขตคลองเตย กรุงเทพมหานคร 10110"}
                  rows={3}
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent placeholder:text-slate-400"
                />
                <p className="text-[11px] text-slate-400">ถ้าไม่กรอก จะใช้ Address &amp; Map Location แทน</p>
              </div>

              <div className="space-y-2">
                <Label className="text-sm font-semibold flex items-center gap-1.5">
                  <QrCode size={14} className="text-emerald-600" />
                  Proforma QR Code <span className="text-[11px] font-normal text-slate-400">(แสดงบน Proforma Invoice เพื่อชำระเงิน)</span>
                </Label>

                {/* Hidden file input */}
                <input
                  ref={qrFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleQrUpload(file);
                    e.target.value = "";
                  }}
                />

                {shopProformaQrUrl ? (
                  /* Preview mode — show QR image with replace/remove buttons */
                  <div className="flex items-center gap-4 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={shopProformaQrUrl}
                      alt="QR Preview"
                      className="h-24 w-24 object-contain rounded-lg border border-slate-200 bg-white p-1 shrink-0"
                      onError={(e) => { (e.target as HTMLImageElement).style.opacity = '0.3'; }}
                    />
                    <div className="flex flex-col gap-2 flex-1">
                      <p className="text-xs font-semibold text-slate-700">QR Code พร้อมใช้งานแล้ว ✅</p>
                      <p className="text-[10px] text-slate-400 break-all font-mono leading-tight">{shopProformaQrUrl.split('/').pop()}</p>
                      <div className="flex gap-2 mt-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isUploadingQr}
                          onClick={() => qrFileInputRef.current?.click()}
                          className="h-7 text-[11px] px-3 border-slate-300"
                        >
                          {isUploadingQr ? "กำลัง Upload..." : "เปลี่ยนรูป"}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setShopProformaQrUrl("")}
                          className="h-7 text-[11px] px-3 text-rose-500 hover:text-rose-700 hover:bg-rose-50"
                        >
                          ลบ QR
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Upload zone — drag & drop or click */
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => !isUploadingQr && qrFileInputRef.current?.click()}
                    onKeyDown={(e) => e.key === 'Enter' && !isUploadingQr && qrFileInputRef.current?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files?.[0];
                      if (file && !isUploadingQr) handleQrUpload(file);
                    }}
                    className={`flex flex-col items-center justify-center gap-2 p-6 border-2 border-dashed rounded-xl cursor-pointer transition-colors select-none
                      ${isUploadingQr ? 'border-emerald-300 bg-emerald-50' : 'border-slate-300 bg-slate-50 hover:border-emerald-400 hover:bg-emerald-50/50'}`}
                  >
                    {isUploadingQr ? (
                      <>
                        <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                        <p className="text-xs font-semibold text-emerald-600">กำลัง Upload...</p>
                      </>
                    ) : (
                      <>
                        <QrCode size={28} className="text-slate-400" />
                        <p className="text-xs font-semibold text-slate-600">คลิกหรือลากไฟล์รูป QR มาวาง</p>
                        <p className="text-[10px] text-slate-400">PNG, JPG, WEBP รองรับ</p>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 mt-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
                <input 
                  type="checkbox" 
                  id="shopNoCommission" 
                  checked={shopNoCommission} 
                  onChange={(e) => setShopNoCommission(e.target.checked)}
                  className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-600 cursor-pointer"
                />
                <label htmlFor="shopNoCommission" className="text-sm font-semibold text-slate-800 cursor-pointer">
                  ไม่มีค่าคอม (No Commission)
                </label>
              </div>

              <div className="flex items-center gap-2 mt-2 bg-indigo-50 border border-indigo-200 rounded-xl p-3">
                <input 
                  type="checkbox" 
                  id="shopIsPosEnabled" 
                  checked={shopIsPosEnabled} 
                  onChange={(e) => setShopIsPosEnabled(e.target.checked)}
                  className="w-4 h-4 text-indigo-600 rounded border-indigo-300 focus:ring-indigo-600 cursor-pointer"
                />
                <label htmlFor="shopIsPosEnabled" className="text-sm font-semibold text-indigo-900 cursor-pointer">
                  เปิดใช้งาน POS และระบบเปิด-ปิดกะสำหรับสาขานี้
                </label>
              </div>
            </div>
            <DialogFooter className="p-6 border-t border-slate-100 shrink-0 bg-slate-50">
              <Button type="button" variant="outline" onClick={() => setIsShopModalOpen(false)} className="h-10 font-semibold px-6">Cancel</Button>
              <Button type="submit" className="h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-8 shadow-sm">
                {editingShop ? "Save Changes" : "Create Branch"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add / Edit Payment Channel Modal */}
      <Dialog open={isChannelModalOpen} onOpenChange={setIsChannelModalOpen}>
        <DialogContent className="sm:max-w-[480px] p-0 overflow-hidden bg-white rounded-2xl">
          <DialogHeader className="p-6 pb-4 border-b border-slate-100 bg-slate-50/50">
            <DialogTitle className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <CreditCard className="text-indigo-600" size={22} />
              {editingChannel ? "แก้ไขช่องทางการชำระเงิน" : "เพิ่มช่องทางการชำระเงินใหม่"}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              กำหนดชื่อและประเภทช่องทางชำระเงินสำหรับแสดงในระบบ
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitChannel}>
            <div className="p-6 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="channelNameInput" className="text-xs font-bold text-slate-700">
                  ชื่อช่องทาง (Channel Name) <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="channelNameInput"
                  value={channelName}
                  onChange={(e) => setChannelName(e.target.value)}
                  placeholder="เช่น TrueMoney Wallet, Alipay, บัตรเครดิต"
                  className="h-10 text-sm font-semibold border-slate-200 focus:border-indigo-500"
                  required
                  autoFocus
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="channelTypeInput" className="text-xs font-bold text-slate-700">
                  ประเภทการชำระเงิน (Payment Type)
                </Label>
                <select
                  id="channelTypeInput"
                  value={channelType}
                  onChange={(e) => setChannelType(e.target.value as PaymentChannelType)}
                  className="w-full h-10 px-3 text-sm font-medium border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer text-slate-800"
                >
                  <option value="cash">เงินสด (Cash)</option>
                  <option value="transfer">โอนเงิน / QR Code (Transfer)</option>
                  <option value="card">บัตรเครดิต / เดบิต / Gateway (Card)</option>
                  <option value="wallet">วอลเล็ทสมาชิก (Wallet)</option>
                  <option value="credit">เครดิต / ค้างชำระ (Credit)</option>
                  <option value="other">อื่นๆ (Other)</option>
                </select>
              </div>

              <div className="pt-2 space-y-3 border-t border-slate-100">
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    id="channelEnabledInput"
                    checked={channelEnabled}
                    onChange={(e) => setChannelEnabled(e.target.checked)}
                    className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                  />
                  <Label htmlFor="channelEnabledInput" className="text-xs font-semibold text-slate-800 cursor-pointer">
                    เปิดใช้งานช่องทางนี้ในระบบ (Active)
                  </Label>
                </div>

                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    id="channelRequiresMemberInput"
                    checked={channelRequiresMember}
                    onChange={(e) => setChannelRequiresMember(e.target.checked)}
                    className="w-4 h-4 text-amber-600 rounded border-slate-300 focus:ring-amber-500 cursor-pointer"
                  />
                  <Label htmlFor="channelRequiresMemberInput" className="text-xs font-semibold text-slate-800 cursor-pointer">
                    เฉพาะลูกค้าที่เป็นสมาชิกเท่านั้น (Member Only / หัก Wallet)
                  </Label>
                </div>
              </div>
            </div>

            <DialogFooter className="p-4 px-6 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsChannelModalOpen(false)}
                className="h-9 px-4 font-semibold text-xs text-slate-600"
              >
                ยกเลิก
              </Button>
              <Button
                type="submit"
                className="h-9 px-6 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-sm"
              >
                {editingChannel ? "บันทึกการแก้ไข" : "เพิ่มช่องทาง"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Payment Channel Confirmation Modal */}
      <Dialog open={!!deletingChannel} onOpenChange={(open) => !open && setDeletingChannel(null)}>
        <DialogContent className="sm:max-w-[400px] p-6 bg-white rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Trash2 className="text-red-600" size={20} />
              ยืนยันการลบช่องทางการชำระเงิน
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 mt-2">
              คุณแน่ใจหรือไม่ว่าต้องการลบช่องทาง <span className="font-bold text-slate-800">"{deletingChannel?.name}"</span> ออกจากระบบ?
              บิลเก่าที่เคยใช้ช่องทางนี้จะยังคงเก็บประวัติไว้ตามเดิม
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-6 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeletingChannel(null)}
              className="h-9 px-4 text-xs font-semibold"
            >
              ยกเลิก
            </Button>
            <Button
              type="button"
              onClick={handleConfirmDeleteChannel}
              className="h-9 px-5 bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-sm"
            >
              ยืนยันลบ
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
