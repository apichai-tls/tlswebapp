"use client";

import { useState, useRef, useEffect, useMemo, useCallback, useDeferredValue } from "react";
import { format } from "date-fns";
import { motion, AnimatePresence } from "framer-motion";
import { Logo } from "@/components/logo";
import { ProtectedRoute } from "@/components/protected-route";
import { useJobs } from "@/lib/use-jobs";
import { useCustomers } from "@/lib/use-customers";
import { jobStore, customerStore, calculateFee, shopStore, serviceStore, priceListStore, poiStore, settingsStore, walletApprovalStore, realtimeStore, getClosestShopIndex, type Job, type JobStatus, type LatLng, type ServiceType, type ServiceItem, type AdminNoteLog, type Customer, type CustomerCoupon, type WalletTransactionItem, shiftStore, computeLiveShiftStats } from "@/lib/store";
import { refreshDb, ensureDbLoaded, startRealtimeConnection, api } from "@/lib/api";
import { getClosestShopByRoute } from "@/lib/map-api";
import { useSyncExternalStore } from "react";
import { FullMap, CreateJobMap } from "@/components/map-loader";
import type { MapMarker } from "@/components/map-component";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Lock as LockIcon } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cleanProformaNumber, formatProformaNumber, generateProformaBaseNumber, generateReceiptNumber, safeCeil, roundGrandTotal, isWalletExpired, getWalletStatus, isJobFullyPaid, getJobPaymentBreakdown, isValidPhoneNumber, findMatchingCustomer, formatJobDisplayId, computeCartHash, resolveCustomerPhones, isThaiPhoneNumber, isPaidTodayOrYesterday, getJobPaymentDate, matchCustomerSearch, formatBaht, calculateRiderCommission, isRewashOrNoChargeJob, getRewashFromJobId, isNoRiderCommissionJob, isSplitDeliveryJob, isSplitDeliveryChildJob, getSplitDeliveryFromJobId, getJobPackingCounts, getJobProcessingBranchId, formatReceiptCustomerPhone, getCashSuggestions, isExpressIncludedInItemPrice, computeExpressEligibleSubtotal, resolveFirstProformaIssuedAt } from "@/lib/utils";
import {
  THIRD_PARTY_VENDOR_OPTIONS,
  isThirdPartyRiderId,
  getThirdPartyVendorMeta,
  getThirdPartyDisplayName,
  parseJobThirdPartyInfo,
  normalizeThirdPartyLegInfo,
  isHttpUrl,
  type ThirdPartyLegInfo,
} from "@/lib/third-party-vendor";
import dynamic from "next/dynamic";
import { getActivePaymentChannels, getPaymentChannels, mapChannelNameToMethod } from "@/lib/payment-channels";
import { checkWiseJobPaymentStatusAction } from "@/actions/wise";
import { AutoReceiptWorker } from "@/components/auto-receipt-worker";
import { AutoRecurringWorker } from "@/components/auto-recurring-worker";
import { enqueueBackgroundCapture } from "@/lib/background-capture-queue";
import { extractTaskHandoverMode } from "@/lib/route-optimizer";
import {
  isItemMatchingCategory,
  getCategoryLabel,
  getCategoryIcon,
  resolveEffectiveCategory,
  DEFAULT_PROMOTION_CAMPAIGNS,
  calculateInstantCampaignDiscount,
  WINTER_BEDDING_PROMO_SERVICE_ID,
  WINTER_BEDDING_PROMO_PRICE,
  WINTER_BEDDING_CAMPAIGN_ID,
  isWinterBeddingPromoItem,
  cartHasWinterBeddingPromo,
  hasCustomerUsedWinterBeddingPromo,
  type PromotionCampaign,
  type InstantRuleConfig,
} from "@/lib/promotions";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PhoneInput } from "@/components/ui/phone-input";
import { LocationInput } from "@/components/location-input";
import { AdminDashboard } from "@/components/admin-dashboard";
import { DateTimePicker } from "@/components/ui/datetime-picker";
import { AdminLiveMap } from "@/components/map-loader";
import { FitScreenToggle } from "@/components/fit-screen-toggle";
import { NotificationBell } from "@/components/notification-bell";
import { JobCustomerChatPanel } from "@/components/job-customer-chat-panel";
import type { SplitPaymentLine } from "@/components/split-payment-dialog";
import type { CalculatorOrderPayload } from "@/components/admin-fee-calculator";

const TabLoadingFallback = () => (
  <div className="flex items-center justify-center py-24 text-slate-400 text-sm font-medium gap-2">
    <span className="h-4 w-4 rounded-full border-2 border-slate-300 border-t-blue-600 animate-spin" />
    <span>กำลังโหลดข้อมูล...</span>
  </div>
);

const AdminAllJobs = dynamic(() => import("@/components/admin-all-jobs").then((m) => m.AdminAllJobs), { ssr: false, loading: TabLoadingFallback });
const AdminRiders = dynamic(() => import("@/components/admin-riders").then((m) => m.AdminRiders), { ssr: false, loading: TabLoadingFallback });
const AdminPOS = dynamic(() => import("@/components/admin-pos").then((m) => m.AdminPOS), { ssr: false, loading: TabLoadingFallback });
const AdminServiceMenu = dynamic(() => import("@/components/admin-service-menu").then((m) => m.AdminServiceMenu), { ssr: false, loading: TabLoadingFallback });
const AdminPriceLists = dynamic(() => import("@/components/admin-price-lists").then((m) => m.AdminPriceLists), { ssr: false, loading: TabLoadingFallback });
const AdminCRM = dynamic(() => import("@/components/admin-crm").then((m) => m.AdminCRM), { ssr: false, loading: TabLoadingFallback });
const AdminSettings = dynamic(() => import("@/components/admin-settings").then((m) => m.AdminSettings), { ssr: false, loading: TabLoadingFallback });
const AdminRemoteDesk = dynamic(() => import("@/components/admin-remote-desk").then((m) => m.AdminRemoteDesk), { ssr: false, loading: TabLoadingFallback });
const RemoteDeskHeaderWidget = dynamic(() => import("@/components/remote-desk-header-widget").then((m) => m.RemoteDeskHeaderWidget), { ssr: false });
const AdminUsers = dynamic(() => import("@/components/admin-users").then((m) => m.AdminUsers), { ssr: false, loading: TabLoadingFallback });
const AdminDispatch = dynamic(() => import("@/components/admin-dispatch").then((m) => m.AdminDispatch), { ssr: false, loading: TabLoadingFallback });
const AdminVerify = dynamic(() => import("@/components/admin-verify").then((m) => m.AdminVerify), { ssr: false, loading: TabLoadingFallback });
const AdminLogs = dynamic(() => import("@/components/admin-logs").then((m) => m.AdminLogs), { ssr: false, loading: TabLoadingFallback });
const AdminReports = dynamic(() => import("@/components/admin-reports").then((m) => m.AdminReports), { ssr: false, loading: TabLoadingFallback });
const AdminPettyCash = dynamic(() => import("@/components/admin-petty-cash").then((m) => m.AdminPettyCash), { ssr: false, loading: TabLoadingFallback });
const AdminReconciliation = dynamic(() => import("@/components/admin-reconciliation").then((m) => m.AdminReconciliation), { ssr: false, loading: TabLoadingFallback });
const AdminBuildingReport = dynamic(() => import("@/components/admin-building-report").then((m) => m.AdminBuildingReport), { ssr: false, loading: TabLoadingFallback });
const AdminHotels = dynamic(() => import("@/components/admin-hotels").then((m) => m.AdminHotels), { ssr: false, loading: TabLoadingFallback });
const AdminMarketing = dynamic(() => import("@/components/admin-marketing").then((m) => m.AdminMarketing), { ssr: false, loading: TabLoadingFallback });
const AdminTopSpenders = dynamic(() => import("@/components/admin-top-spenders").then((m) => m.AdminTopSpenders), { ssr: false, loading: TabLoadingFallback });
const AdminTasks = dynamic(() => import("@/components/admin-tasks").then((m) => m.AdminTasks), { ssr: false, loading: TabLoadingFallback });
const AdminAiBrain = dynamic(() => import("@/components/admin-ai-brain").then((m) => m.AdminAiBrain), { ssr: false, loading: TabLoadingFallback });
const AdminAiCopilot = dynamic(() => import("@/components/admin-ai-copilot").then((m) => m.AdminAiCopilot), { ssr: false });
const AdminSuppliesOrders = dynamic(() => import("@/components/admin-supplies-orders").then((m) => m.AdminSuppliesOrders), { ssr: false, loading: TabLoadingFallback });
const AdminSocialInbox = dynamic(() => import("@/components/admin-social-inbox").then((m) => m.AdminSocialInbox), { ssr: false, loading: TabLoadingFallback });
const AdminFeeCalculator = dynamic(() => import("@/components/admin-fee-calculator"), { ssr: false, loading: TabLoadingFallback });
const AdminPoiManager = dynamic(() => import("@/components/admin-poi-manager"), { ssr: false, loading: TabLoadingFallback });

const AdminCustomerDialog = dynamic(() => import("@/components/admin-customer-dialog").then((m) => m.AdminCustomerDialog), { ssr: false });
const WalkinCustomerPopup = dynamic(() => import("@/components/walkin-customer-popup").then((m) => m.WalkinCustomerPopup), { ssr: false });
const AdminCustomerProfileModal = dynamic(() => import("@/components/admin-customer-profile-modal").then((m) => m.AdminCustomerProfileModal), { ssr: false });
const AdminCustomerVouchersDialog = dynamic(() => import("@/components/admin-customer-vouchers-dialog").then((m) => m.AdminCustomerVouchersDialog), { ssr: false });
const TopUpDialog = dynamic(() => import("@/components/top-up-dialog").then((m) => m.TopUpDialog), { ssr: false });
const RefundCorrectDialog = dynamic(() => import("@/components/refund-correct-dialog").then((m) => m.RefundCorrectDialog), { ssr: false });
const SplitPaymentDialog = dynamic(() => import("@/components/split-payment-dialog").then((m) => m.SplitPaymentDialog), { ssr: false });
const WisePaymentDialog = dynamic(() => import("@/components/wise-payment-dialog").then((m) => m.WisePaymentDialog), { ssr: false });
const OnlinePaymentDialog = dynamic(() => import("@/components/online-payment-dialog").then((m) => m.OnlinePaymentDialog), { ssr: false });

import { MultiImageUploader, type MultiImageUploaderRef } from "@/components/ui/multi-image-uploader";
import { addJobLogAction, unlockPaidJobAction, getCustomerCouponsAction, getCustomerJobsAction, splitJobDeliveryAction, getPromotionCampaignsAction, getPettyCashPendingApprovalCountAction } from "@/actions/db";
import { createTaxInvoiceTaskForJobAction } from "@/actions/tasks";
import { checkJobOnlinePaymentStatusAction } from "@/actions/online-payment";
import { useRiders } from "@/lib/use-riders";
import {
  Plus,
  MapPin,
  Navigation,
  Truck,
  Package,
  Clock,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,

  LayoutDashboard,
  ArrowLeft,
  Map,
  Users,
  User,
  Phone,
  Globe,
  Eye,
  ArrowDownUp,
  Store,
  ShieldCheck,
  X,
  CreditCard,
  Tag,
  SlidersHorizontal,
  Search, UserPlus,
  ShoppingCart,
  Zap,
  LogOut,
  Settings,
  Monitor,
  CalendarClock,
  Calculator,
  BarChart3,
  Megaphone,
  ShieldAlert,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Database,
  ZoomIn,
  Camera,
  MessageSquare,
  Receipt,
  Droplets,
  Wind,
  Shirt,
  Edit,
  ClipboardList,
  ClipboardCheck,
  Paperclip,
  Maximize2,
  Trash2,
  Lock,
  Menu,
  Printer,
  Banknote,
  Scale,
  PackageOpen,
  ExternalLink,
  Wallet,
  Building,
  Save,
  FileText,
  RotateCcw,
  LockOpen,
  Sparkles,
  Check,
  Ticket,
  Split,
  Send,
  History,
  UserCheck,
  Copy,
  ChevronUp,
  ChevronDown,
  Columns,
  Image as ImageIcon,
  Brain,
} from "lucide-react";

import Link from "next/link";
import { toast } from "sonner";
import { useAuth } from "@/providers/auth-provider";
import { getUserAssignedBranchIds, getCleanBranchName } from "@/components/branch-filter-dropdown";
import { DailyBranchPickerModal } from "@/components/daily-branch-picker-modal";
import { UserSimulatorButton, UserSimulationBanner } from "@/components/admin-user-simulator";
import { ServiceItemVisual } from "@/components/service-item-visual";
import {
  LaundryChecklistDialog,
  AdminLaundryChecklistBoard,
  parseJobChecklist,
  getStageMeta,
} from "@/components/admin-laundry-checklist";

const statusConfig: Record<string, { label: string; className: string }> = {
  pending: {
    label: "Pending",
    className: "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-50",
  },
  accepted: {
    label: "Accepted",
    className: "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-50",
  },
  pickup: {
    label: "Pickup",
    className: "bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-50",
  },
  delivery: {
    label: "Delivery",
    className: "bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-50",
  },
  completed: {
    label: "Completed",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-50",
  },
  active: {
    label: "Active",
    className: "bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-50",
  },
  picked_up: {
    label: "Picked Up",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-50",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-red-50 text-red-700 border-red-200 hover:bg-red-50",
  },
};

const statusIcon: Record<string, React.ReactNode> = {
  pending: <Clock size={13} />,
  accepted: <Truck size={13} />,
  pickup: <Package size={13} />,
  delivery: <Navigation size={13} />,
  completed: <CheckCircle2 size={13} />,
  active: <Zap size={13} />,
  picked_up: <CheckCircle2 size={13} />,
  cancelled: <Clock size={13} />,
};

// Framer Motion variants
const pageVariants = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0, 0, 0.2, 1] as const } },
  exit: { opacity: 0, y: -12, transition: { duration: 0.2 } },
};

const staggerContainer = {
  animate: { transition: { staggerChildren: 0.06 } },
};



const rowVariant = {
  initial: { opacity: 0, x: -10 },
  animate: { opacity: 1, x: 0, transition: { duration: 0.3, ease: [0, 0, 0.2, 1] as const } },
};

import { formatJobToReceiptData } from "@/components/thermal-receipt-dialog";
const ThermalReceiptDialog = dynamic(() => import("@/components/thermal-receipt-dialog").then((m) => m.ThermalReceiptDialog), { ssr: false });
const A5ReceiptDialog = dynamic(() => import("@/components/a5-receipt-dialog").then((m) => m.A5ReceiptDialog), { ssr: false });
export default function AdminPage() {
  return (
    <ProtectedRoute allowedRole="non-rider">
      <AdminPageContent />
    </ProtectedRoute>
  );
}

function AdminPageContent() {
  const { user, logout, workingBranchId, setWorkingBranchId, isSimulating, simulatedUser } = useAuth();
  const jobs = useJobs();
  const riders = useRiders();
  const customers = useCustomers();
  const shopLocations = useSyncExternalStore(shopStore.subscribe, shopStore.getSnapshot, shopStore.getSnapshot);
  const services = useSyncExternalStore(serviceStore.subscribe, serviceStore.getSnapshot, serviceStore.getSnapshot);
  const priceLists = useSyncExternalStore(priceListStore.subscribe, priceListStore.getSnapshot, priceListStore.getSnapshot);
  const pois = useSyncExternalStore(poiStore.subscribe, poiStore.getSnapshot, poiStore.getSnapshot);
  const systemSettings = useSyncExternalStore(settingsStore.subscribe, settingsStore.getSnapshot, settingsStore.getSnapshot);
  const realtimeState = useSyncExternalStore(realtimeStore.subscribe, realtimeStore.getSnapshot, realtimeStore.getSnapshot);
  const [liveConflictFields, setLiveConflictFields] = useState<string[]>([]);

  // Re-bind SSE stream when authenticated user identity changes
  useEffect(() => {
    if (user?.id) {
      ensureDbLoaded();
      startRealtimeConnection(false);
    }
  }, [user?.id]);

  // Surface any background job save errors / conflicts via toast
  useEffect(() => {
    const onJobSaveError = (evt: Event) => {
      const detail = (evt as CustomEvent)?.detail;
      if (!detail) return;
      toast.error(`บันทึกออเดอร์ #${formatJobDisplayId(detail.jobId || '')} ไม่สำเร็จ: ${detail.error}`);
    };
    window.addEventListener('tls:job-save-error', onJobSaveError);
    return () => window.removeEventListener('tls:job-save-error', onJobSaveError);
  }, []);

  const localDataForSearch = useMemo(() => {
    return pois.map(p => ({
      name: p.name,
      address: p.address,
      lat: p.coords.lat,
      lng: p.coords.lng,
      placeId: p.placeId || p.id,
      isLocal: true
    }));
  }, [pois]);
  
  const washServices = useMemo(() => {
    const filtered = services.filter(s => s.name.toLowerCase().startsWith('wash'));
    return filtered.sort((a, b) => {
      const getRank = (name: string) => {
        const lower = name.toLowerCase();
        if (lower.includes('hanger')) return 3;
        if (lower.includes('iron')) return 2;
        if (lower.includes('fold')) return 1;
        return 4;
      };
      return getRank(a.name) - getRank(b.name);
    });
  }, [services]);

  const [activeTab, setActiveTab] = useState<"dashboard" | "jobs" | "dispatch" | "riders" | "map" | "pos" | "services" | "price-lists" | "customers" | "settings" | "remote-desk" | "users" | "verify" | "calculator" | "pois" | "activity-logs" | "reports" | "petty-cash" | "reconciliation" | "building-report" | "hotels" | "marketing" | "top-spenders" | "tasks" | "supplies" | "inbox" | "item-check" | "ai-brain">("dashboard");
  const [hasOpenedInbox, setHasOpenedInbox] = useState(false);
  useEffect(() => {
    if (activeTab === "inbox" && !hasOpenedInbox) {
      setHasOpenedInbox(true);
    }
  }, [activeTab, hasOpenedInbox]);
  const canAccessAiBrain = Boolean(
    user?.role === "admin" ||
    user?.role === "superadmin" ||
    user?.department === "management"
  );
  const [showChecklistModal, setShowChecklistModal] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [showTopUpDialog, setShowTopUpDialog] = useState(false);
  const [topUpCustomer, setTopUpCustomer] = useState<Customer | null>(null);
  const [refundJob, setRefundJob] = useState<Job | null>(null);
  const pendingWalletMap = useSyncExternalStore(walletApprovalStore.subscribe, walletApprovalStore.getSnapshot, walletApprovalStore.getSnapshot);
  const canApproveWallet = Boolean(user?.permissions?.includes('approve-wallet') || user?.role === 'admin');
  const canApprovePettyCash = Boolean(
    user?.role === 'admin' ||
    user?.role === 'superadmin' ||
    user?.role === 'accounting' ||
    user?.permissions?.includes('approve-petty-cash')
  );
  const [pettyCashPendingCount, setPettyCashPendingCount] = useState(0);
  const canRefund = Boolean(user?.permissions?.includes('refund-job') || user?.role === 'admin');

  useEffect(() => {
    walletApprovalStore.refreshPendingMap().catch(() => {});
  }, []);

  useEffect(() => {
    if (!canApprovePettyCash) {
      setPettyCashPendingCount(0);
      return;
    }
    let cancelled = false;
    const fetchCount = () => {
      getPettyCashPendingApprovalCountAction()
        .then((res) => {
          if (!cancelled && res?.success) {
            setPettyCashPendingCount(res.total || 0);
          }
        })
        .catch(() => {});
    };
    fetchCount();
    const timer = setInterval(fetchCount, 60000);
    const onUpdated = () => fetchCount();
    window.addEventListener("petty-cash-updated", onUpdated);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("petty-cash-updated", onUpdated);
    };
  }, [canApprovePettyCash]);

  // Restore tab from URL hash/query param, or auto-navigate to first accessible tab for this user
  useEffect(() => {
    if (user?.role === 'rider') {
      const canLiveDispatch = Boolean(user?.permissions?.includes('auto-assign-live') || user?.permissions?.includes('auto-assign-manage'));
      if (canLiveDispatch) {
        setActiveTab('dispatch');
      }
      return;
    }

    const searchParams = new URLSearchParams(window.location.search);
    const tabParam = searchParams.get("tab");
    const hash = window.location.hash.replace('#', '').split('?')[0];
    const validTabs = ["dashboard", "jobs", "dispatch", "riders", "map", "pos", "services", "price-lists", "customers", "settings", "remote-desk", "users", "verify", "calculator", "pois", "activity-logs", "reports", "petty-cash", "reconciliation", "building-report", "hotels", "marketing", "top-spenders", "tasks", "supplies", "inbox", "item-check", "ai-brain"];
    const targetTab = (tabParam && validTabs.includes(tabParam)) ? tabParam : hash;

    if (validTabs.includes(targetTab)) {
      // Honour explicit URL hash or query param (e.g. bookmarks / direct links / redirects)
      setActiveTab(targetTab as any);

      if (searchParams.get("create") === "true") {
        setDialogOpen(true);
        // Clean up query parameters in URL without reloading
        window.history.replaceState({}, '', window.location.pathname + window.location.hash);
      }
      return;
    }

    if (!user) return;

    // Admin sees dashboard by default
    if (user.role === 'admin') {
      setActiveTab('dashboard');
      return;
    }

    // For all other roles: jump to the first tab they have access to (default is dashboard)
    const tabOrder: Array<"dashboard" | "jobs" | "dispatch" | "riders" | "map" | "pos" | "services" | "price-lists" | "customers" | "settings" | "remote-desk" | "users" | "verify" | "calculator" | "pois" | "activity-logs" | "reports" | "petty-cash" | "reconciliation" | "building-report" | "marketing" | "top-spenders" | "tasks" | "supplies" | "inbox" | "item-check"> = [
      "dashboard", "jobs", "item-check", "dispatch", "pos", "customers", "inbox", "services", "map", "riders", "calculator", "tasks", "reports", "petty-cash", "marketing", "settings", "remote-desk", "users", "activity-logs", "supplies"
    ];
    const hasPermission = (key: string) => {
      if (user.role === 'rider') {
        return key === 'dispatch' && Boolean(user?.permissions?.includes('auto-assign-live') || user?.permissions?.includes('auto-assign-manage'));
      }
      if (user.role === 'admin') return true;
      if (key === 'dashboard' || key === 'tasks' || key === 'calculator' || key === 'pois' || key === 'item-check') return true;
    if (key === 'reconciliation') return Boolean(user?.role === 'accounting' || user?.department === 'accounting' || user?.department === 'management' || user?.permissions?.includes('reports') || user?.permissions?.includes('petty-cash') || user?.permissions?.includes('reconciliation'));
    if (key === 'building-report' || key === 'top-spenders') return Boolean(user?.permissions?.includes('reports') || user?.permissions?.includes('marketing') || user?.permissions?.includes('customers') || user?.permissions?.includes('building-report') || user?.permissions?.includes('top-spenders'));
      return user.permissions?.includes(key) ?? false;
    };
    const firstTab = tabOrder.find(tab => hasPermission(tab));
    if (firstTab) setActiveTab(firstTab);
  }, [user]);

  // Real-time SSE handles live order updates in <1s; AuthProvider already polls /api/version.
  // Only run a lightweight delta check when SSE is disconnected or on periodic fallback.
  useEffect(() => {
    const intervalMs = activeTab === "map" ? 20000 : 45000;

    const interval = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      if (activeTab === "map" || realtimeStore.getSnapshot().connectionStatus !== "connected") {
        api.reconcileDelta().catch(() => {});
      }
    }, intervalMs);

    return () => clearInterval(interval);
  }, [activeTab]);

  const handleTabChange = (tab: "dashboard" | "jobs" | "dispatch" | "riders" | "map" | "pos" | "services" | "price-lists" | "customers" | "settings" | "remote-desk" | "users" | "verify" | "calculator" | "pois" | "activity-logs" | "reports" | "petty-cash" | "reconciliation" | "building-report" | "hotels" | "marketing" | "top-spenders" | "tasks" | "supplies" | "inbox" | "item-check" | "ai-brain") => {
    setActiveTab(tab);
    window.history.replaceState(null, '', `#${tab}`);
  };
  const [laundryPrice, setLaundryPrice] = useState(0);
  const [dialogDiscountPercent, setDialogDiscountPercent] = useState<number>(0);
  const [showDialogDiscount, setShowDialogDiscount] = useState<boolean>(false);
  const [dialogVatType, setDialogVatType] = useState<"none" | "inclusive" | "exclusive">("none");
  const [dialogVatRate, setDialogVatRate] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState("unpaid");
  const [shopPaymentMethod, setShopPaymentMethod] = useState("unpaid");
  const [paymentChannel, setPaymentChannel] = useState("");
  const [showSplitPaymentDialog, setShowSplitPaymentDialog] = useState(false);
  const [splitPayments, setSplitPayments] = useState<SplitPaymentLine[]>([]);
  const [cashPlaced, setCashPlaced] = useState(false);
  const [dialogReceivedCash, setDialogReceivedCash] = useState<string>("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);
  const [walkinCustomerPopupOpen, setWalkinCustomerPopupOpen] = useState(false);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [onlinePaymentJob, setOnlinePaymentJob] = useState<Job | null>(null);
  const [wisePaymentJob, setWisePaymentJob] = useState<Job | any | null>(null);
  const [isStartingBeamPayment, setIsStartingBeamPayment] = useState(false);
  const [proformaConfirmModal, setProformaConfirmModal] = useState<{
    open: boolean;
    source: "button" | "save_changes";
    isNewRevision: boolean;
    proformaNumber: string;
    targetRevision: number;
    totalAmount: number;
    itemCount: number;
  } | null>(null);
  const [isVersionOutdated, setIsVersionOutdated] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if ((window as any).__tlsVersionOutdated) {
      setIsVersionOutdated(true);
    }
    const onVersionOutdated = () => setIsVersionOutdated(true);
    window.addEventListener("tls:version-outdated", onVersionOutdated);
    return () => window.removeEventListener("tls:version-outdated", onVersionOutdated);
  }, []);
  const [saveError, setSaveError] = useState<string | null>(null);
  const clientBuildTime = process.env.NEXT_PUBLIC_BUILD_TIME;
  const dialogOpenRef = useRef(dialogOpen);
  dialogOpenRef.current = dialogOpen;
  const editingJobIdRef = useRef(editingJobId);
  editingJobIdRef.current = editingJobId;
  const originalJobRef = useRef<Job | null>(null);
  const activeJob = editingJobId
    ? (jobs.find(j => j.id === editingJobId) ||
       jobStore.getSnapshot().find(j => j.id === editingJobId) ||
       (originalJobRef.current?.id === editingJobId ? originalJobRef.current : null))
    : null;
  const [showJobLogs, setShowJobLogs] = useState(false);
  const [modalLayoutCols, setModalLayoutCols] = useState<"5" | "4" | "2">("5");
  const [mobileEditSection, setMobileEditSection] = useState<"info" | "map" | "items" | "pay" | "chat">("info");
  const editJobScrollContainerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (dialogOpen) {
      setMobileEditSection("info");
    }
  }, [dialogOpen]);
  const [isDetailLoading, setIsDetailLoading] = useState(false);
  const [editingSubStatus, setEditingSubStatus] = useState<"billing" | "wash" | "dry" | "iron" | "ready" | null>(null);
  const [laundryTypes, setLaundryTypes] = useState<string[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerSearchQuery, setCustomerSearchQuery] = useState("");
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [selectedVIPLabel, setSelectedVIPLabel] = useState("");
  const [selectedMemberLabel, setSelectedMemberLabel] = useState("");
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [customerPriceListId, setCustomerPriceListId] = useState<string | null>(null);

  const deferredCustomerSearchQuery = useDeferredValue(customerSearchQuery);
  const deferredCustomerName = useDeferredValue(customerName);
  const deferredCustomerPhone = useDeferredValue(customerPhone);

  const filteredCustomers = useMemo(() => {
    const q = deferredCustomerSearchQuery.trim();
    if (!q) return [];
    const results: Customer[] = [];
    for (let i = 0; i < customers.length; i++) {
      if (matchCustomerSearch(customers[i], q)) {
        results.push(customers[i]);
        if (results.length >= 50) break;
      }
    }
    return results;
  }, [deferredCustomerSearchQuery, customers]);
  
  const [pickupLoc, setPickupLoc] = useState("");
  const [pickupCoords, setPickupCoords] = useState<LatLng | null>(null);
  const [pickupRoom, setPickupRoom] = useState("");
  const [deliveryLoc, setDeliveryLoc] = useState("");
  const [deliveryCoords, setDeliveryCoords] = useState<LatLng | null>(null);
  const [deliveryRoom, setDeliveryRoom] = useState("");

  const [profileOpen, setProfileOpen] = useState(false);
  const [customerVouchersModalOpen, setCustomerVouchersModalOpen] = useState(false);
  const [selectedProfileCustomer, setSelectedProfileCustomer] = useState<Customer | null>(null);
  const [dialogAvailableCoupons, setDialogAvailableCoupons] = useState<CustomerCoupon[]>([]);
  const [loadingDialogCoupons, setLoadingDialogCoupons] = useState(false);

  // Fetch active customer coupons when selectedProfileCustomer changes (only when dialog or voucher modal is open)
  useEffect(() => {
    if (!dialogOpen && !customerVouchersModalOpen) return;
    if (!selectedProfileCustomer?.id) {
      setDialogAvailableCoupons([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      if (!active) return;
      setLoadingDialogCoupons(true);
      getCustomerCouponsAction({ customerId: selectedProfileCustomer.id, status: "ACTIVE" })
        .then((res) => {
          if (active && res.success && res.coupons) {
            setDialogAvailableCoupons(res.coupons as unknown as CustomerCoupon[]);
          }
        })
        .catch((err) => {
          console.error("[AdminPage] Failed to fetch customer coupons:", err);
          if (active) setDialogAvailableCoupons([]);
        })
        .finally(() => {
          if (active) setLoadingDialogCoupons(false);
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [selectedProfileCustomer?.id, dialogOpen, customerVouchersModalOpen]);

  // Customer Past Transactions State
  const [dbCustomerJobs, setDbCustomerJobs] = useState<any[]>([]);
  const [isLoadingCustomerJobs, setIsLoadingCustomerJobs] = useState(false);
  const [pastJobIndex, setPastJobIndex] = useState(0);
  const [expandedPastJobIds, setExpandedPastJobIds] = useState<Record<string, boolean>>({});

  // Fetch full customer jobs on-demand from DB when customer changes or modal opens (debounced to avoid blocking Server Action queue)
  useEffect(() => {
    if (!dialogOpen) return;
    const custId = selectedProfileCustomer?.id;
    const custPhone = customerPhone || selectedProfileCustomer?.phone;
    const cleanPhone = (custPhone || "").replace(/\D/g, "");
    if (!custId && cleanPhone.length < 8) {
      setDbCustomerJobs([]);
      setPastJobIndex(0);
      return;
    }

    let isCancelled = false;
    const timer = setTimeout(() => {
      if (isCancelled) return;
      setIsLoadingCustomerJobs(true);
      getCustomerJobsAction(custId || "", custPhone)
        .then((resJobs) => {
          if (!isCancelled && Array.isArray(resJobs)) {
            setDbCustomerJobs(resJobs);
          }
        })
        .catch((err) => {
          console.error("[AdminModal] Failed to fetch customer past jobs:", err);
        })
        .finally(() => {
          if (!isCancelled) setIsLoadingCustomerJobs(false);
        });
    }, 300);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [selectedProfileCustomer?.id, selectedProfileCustomer?.phone, customerPhone, dialogOpen]);

  useEffect(() => {
    setPastJobIndex(0);
    setExpandedPastJobIds({});
  }, [selectedProfileCustomer?.id, editingJobId]);
  
  // Auto-sync selectedProfileCustomer with latest customerStore state when credit balance or member status changes
  useEffect(() => {
    if (selectedProfileCustomer && customers.length > 0) {
      const fresh = customers.find(c => {
        if (selectedProfileCustomer.id) return c.id === selectedProfileCustomer.id;
        if (isValidPhoneNumber(selectedProfileCustomer.phone)) return c.phone === selectedProfileCustomer.phone;
        return false;
      });
      if (fresh) {
        if (
          fresh.creditBalance !== selectedProfileCustomer.creditBalance ||
          fresh.isMember !== selectedProfileCustomer.isMember ||
          fresh.isVIP !== selectedProfileCustomer.isVIP ||
          fresh.name !== selectedProfileCustomer.name ||
          fresh.memberId !== selectedProfileCustomer.memberId
        ) {
          setSelectedProfileCustomer(fresh);
        }
      }
    }
  }, [customers, selectedProfileCustomer]);

  const [isPickup, setIsPickup] = useState(true);
  const [isDelivery, setIsDelivery] = useState(true);
  const [isWalkIn, setIsWalkIn] = useState(false);
  const [differentDeliveryAddress, setDifferentDeliveryAddress] = useState(false);
  const [isDeliveryDirty, setIsDeliveryDirty] = useState(false); // Track if user manually changed delivery
  const [isStuck, setIsStuck] = useState(false);

  const [pickupDist, setPickupDist] = useState(0);
  const [deliveryDist, setDeliveryDist] = useState(0);

  const assignedBranchesForUser = useMemo(() => {
    if (!user || shopLocations.length === 0) return [];
    const allowedIds = new Set(getUserAssignedBranchIds(user, shopLocations));
    return shopLocations.filter((s) => allowedIds.has(s.id));
  }, [user, shopLocations]);

  const isMultiBranchNonAdmin = useMemo(() => {
    if (!user) return false;
    const role = (user.role || "").toLowerCase();
    return role === "manager" && assignedBranchesForUser.length > 1;
  }, [user, assignedBranchesForUser.length]);

  const validWorkingBranchId = useMemo(() => {
    if (!workingBranchId) return null;
    return assignedBranchesForUser.some((b) => b.id === workingBranchId)
      ? workingBranchId
      : null;
  }, [workingBranchId, assignedBranchesForUser]);

  const needsDailyBranchSelection = !isSimulating && isMultiBranchNonAdmin && !validWorkingBranchId;

  const effectiveDefaultBranchId = useMemo(() => {
    if (validWorkingBranchId) return validWorkingBranchId;
    if (user?.branchId && shopLocations.some((s) => s.id === user.branchId)) {
      return user.branchId;
    }
    return assignedBranchesForUser[0]?.id || shopLocations[0]?.id || "";
  }, [validWorkingBranchId, user?.branchId, shopLocations, assignedBranchesForUser]);

  const isManagerRole = (user?.role || "").toLowerCase() === "manager";
  const lockedCreateJobBranchId =
    isManagerRole && !editingJobId && effectiveDefaultBranchId
      ? effectiveDefaultBranchId
      : null;

  const [isBranchSwitcherOpen, setIsBranchSwitcherOpen] = useState(false);

  const initialUserBranchIdx = user?.branchId ? shopLocations.findIndex(s => s.id === user.branchId) : -1;
  const [selectedStoreIndex, setSelectedStoreIndex] = useState(initialUserBranchIdx >= 0 ? initialUserBranchIdx : 0);

  const hasInitializedBranchRef = useRef(false);
  useEffect(() => {
    if (user && !hasInitializedBranchRef.current && shopLocations.length > 0) {
      const idx = effectiveDefaultBranchId
        ? shopLocations.findIndex((s) => s.id === effectiveDefaultBranchId)
        : -1;
      if (idx >= 0) {
        setSelectedStoreIndex(idx);
      }
      hasInitializedBranchRef.current = true;
    }
  }, [user, shopLocations, effectiveDefaultBranchId]);

  useEffect(() => {
    if ((!dialogOpen && effectiveDefaultBranchId) || (dialogOpen && lockedCreateJobBranchId)) {
      if (shopLocations.length > 0) {
        const targetBranchId = lockedCreateJobBranchId || effectiveDefaultBranchId;
        const idx = shopLocations.findIndex((s) => s.id === targetBranchId);
        if (idx >= 0) {
          setSelectedStoreIndex(idx);
        }
      }
    }
  }, [effectiveDefaultBranchId, lockedCreateJobBranchId, shopLocations, dialogOpen]);

  const isRealCustomerCoords = (coords: LatLng | null | undefined, addr?: string | null) => {
    const t = (addr || "").trim();
    if (t === "--" || t === "-") return false;
    if (!coords || !coords.lat || !coords.lng) return false;
    if (Math.abs(Number(coords.lat) - 13.736717) < 0.00001 && Math.abs(Number(coords.lng) - 100.523186) < 0.00001) return false;
    return true;
  };

  const updateClosestStoreAsync = async (coords: LatLng | null | undefined, address?: string, fallbackBranchId?: string | null) => {
    if (lockedCreateJobBranchId) {
      const lockedIdx = shopLocations.findIndex((s) => s.id === lockedCreateJobBranchId);
      if (lockedIdx >= 0) {
        setSelectedStoreIndex(lockedIdx);
      }
      return;
    }
    if (!isRealCustomerCoords(coords, address) || !coords) {
      if (fallbackBranchId && String(fallbackBranchId).trim().toUpperCase() !== "ONLINE") {
        const fbIdx = shopLocations.findIndex(s => s.id === fallbackBranchId);
        if (fbIdx >= 0) {
          setSelectedStoreIndex(fbIdx);
        }
      }
      return;
    }
    try {
      const closestId = await getClosestShopByRoute(coords, shopLocations, address);
      if (closestId) {
        const idx = shopLocations.findIndex(s => s.id === closestId);
        if (idx >= 0) {
          setSelectedStoreIndex(idx);
          return;
        }
      }
    } catch (e) {
      console.warn("Failed to get closest route, fallback to index");
    }
    setSelectedStoreIndex(getClosestShopIndex(coords, shopLocations));
  };
  const [serviceType, setServiceType] = useState<string>("");
  const roundToNearest30 = (date: Date) => {
    const ms = 1000 * 60 * 30;
    const rounded = new Date(Math.round(date.getTime() / ms) * ms);
    let hours = rounded.getHours();
    if (hours < 10) {
      rounded.setHours(10, 0, 0, 0);
    } else if (hours > 19 || (hours === 19 && rounded.getMinutes() > 0)) {
      rounded.setHours(19, 0, 0, 0);
    }
    return rounded;
  };

  const [pickupScheduledTime, setPickupScheduledTime] = useState(format(roundToNearest30(new Date()), "yyyy-MM-dd'T'HH:mm"));
  const [deliveryScheduledTime, setDeliveryScheduledTime] = useState(format(roundToNearest30(new Date(Date.now() + 86400000)), "yyyy-MM-dd'T'HH:mm"));
  const [pickupRiderId, setPickupRiderId] = useState("");
  const [deliveryRiderId, setDeliveryRiderId] = useState("");
  const emptyThirdPartyLeg = { vendorName: "", trackingUrl: "", cost: "" };
  const [pickupThirdParty, setPickupThirdParty] = useState(emptyThirdPartyLeg);
  const [deliveryThirdParty, setDeliveryThirdParty] = useState(emptyThirdPartyLeg);
  const [bagImageUrls, setBagImageUrls] = useState<string[]>([]);
  const [billImageUrls, setBillImageUrls] = useState<string[]>([]);
  const [pickupProofImageUrls, setPickupProofImageUrls] = useState<string[]>([]);
  const [deliveryProofImageUrls, setDeliveryProofImageUrls] = useState<string[]>([]);
  const [origBagImageUrls, setOrigBagImageUrls] = useState<string[]>([]);
  const [origBillImageUrls, setOrigBillImageUrls] = useState<string[]>([]);
  const [origPickupProofImageUrls, setOrigPickupProofImageUrls] = useState<string[]>([]);
  const [origDeliveryProofImageUrls, setOrigDeliveryProofImageUrls] = useState<string[]>([]);
  const [isFreeDelivery, setIsFreeDelivery] = useState(false);
  const [adminNote, setAdminNote] = useState("");
  const [showAdminNote, setShowAdminNote] = useState(false);
  const [adminLogs, setAdminLogs] = useState<AdminNoteLog[]>([]);
  const [adminNoteInput, setAdminNoteInput] = useState("");
  const [showNoteUploader, setShowNoteUploader] = useState(false);
  const [isUploadingNote, setIsUploadingNote] = useState(false);
  const noteUploaderRef = useRef<MultiImageUploaderRef>(null);
  const [noteLogsModalOpen, setNoteLogsModalOpen] = useState(false);
  const [previewAdminNoteImage, setPreviewAdminNoteImage] = useState<string | null>(null);

  const adminLogsEndRef = useRef<HTMLDivElement>(null);
  const expandedLogsEndRef = useRef<HTMLDivElement>(null);
  const expandedNoteInputRef = useRef<HTMLInputElement>(null);

  // Focus the input cursor when the expanded notes dialog opens
  useEffect(() => {
    if (noteLogsModalOpen) {
      const timer = setTimeout(() => {
        expandedNoteInputRef.current?.focus();
      }, 150); // Wait for modal transition to settle
      return () => clearTimeout(timer);
    }
  }, [noteLogsModalOpen]);

  // Scroll admin notes list to the bottom
  useEffect(() => {
    if (dialogOpen) {
      const timer = setTimeout(() => {
        if (adminLogsEndRef.current) {
          adminLogsEndRef.current.scrollIntoView({ behavior: "smooth" });
        }
      }, 150); // Wait for drawer/modal animation to settle
      return () => clearTimeout(timer);
    }
  }, [dialogOpen, adminLogs]);

  // Scroll the expanded dialog list when it opens or logs change
  useEffect(() => {
    if (noteLogsModalOpen) {
      const timer = setTimeout(() => {
        if (expandedLogsEndRef.current) {
          expandedLogsEndRef.current.scrollIntoView({ behavior: "smooth" });
        }
      }, 150); // Wait for dialog animation to settle
      return () => clearTimeout(timer);
    }
  }, [noteLogsModalOpen, adminLogs]);

  const prevJobIdForNotesRef = useRef<string | null>(null);

  // Sync adminLogs and non-conflicting fields with real-time updates in the background without disrupting unsaved edits
  useEffect(() => {
    if (!editingJobId) {
      if (prevJobIdForNotesRef.current !== null) {
        prevJobIdForNotesRef.current = null;
        setAdminLogs(prev => prev.length > 0 ? [] : prev);
        setAdminNoteInput(prev => prev ? "" : prev);
        setLiveConflictFields(prev => prev.length > 0 ? [] : prev);
      }
      return;
    }

    const freshJob = jobs.find(j => j.id === editingJobId);
    if (!freshJob) return;

    let freshNotes: AdminNoteLog[] = [];
    try {
      if (freshJob.adminNotesJson) {
        const parsed = JSON.parse(freshJob.adminNotesJson);
        if (Array.isArray(parsed)) {
          freshNotes = parsed;
        } else if (parsed && typeof parsed === "object" && Array.isArray(parsed.notes)) {
          freshNotes = parsed.notes;
        }
      }
    } catch {}

    // When switching to a different job, ALWAYS load fresh notes from the target job and clear input
    if (prevJobIdForNotesRef.current !== editingJobId) {
      prevJobIdForNotesRef.current = editingJobId;
      setAdminLogs(freshNotes.map((log: any) => ({ ...log, isNew: false })));
      setAdminNoteInput("");
      setLiveConflictFields([]);
      return;
    }

    // While on the SAME job: Check if there is a pending local note that hasn't synced to server yet
    setAdminLogs(currentLogs => {
      const hasPendingLocalNote = Array.isArray(currentLogs) && currentLogs.length > 0 &&
        currentLogs[currentLogs.length - 1].userId === (user?.id || "unknown") &&
        !freshNotes.some(fn => fn.id === currentLogs[currentLogs.length - 1].id);

      if (!hasPendingLocalNote || freshNotes.length > (Array.isArray(currentLogs) ? currentLogs.length : 0)) {
        if (JSON.stringify(freshNotes) !== JSON.stringify(currentLogs)) {
          return freshNotes;
        }
      }
      return currentLogs;
    });
  }, [jobs, editingJobId, user?.id]);




  const isSendingNoteRef = useRef(false);

  const handleAddAdminLog = async (text: string, isSystem = false, imageUrls?: string[]) => {
    const trimmedText = text.trim();
    if (!trimmedText && (!imageUrls || imageUrls.length === 0)) return;
    const newLog: AdminNoteLog = {
      id: Math.random().toString(36).substring(7),
      userId: isSystem ? "system" : (user?.id || "unknown"),
      userName: isSystem ? "System (CRM)" : ((user as any)?.name || user?.email || "Admin"),
      text: trimmedText,
      imageUrls: imageUrls || [],
      timestamp: new Date().toISOString(),
      isNew: !isSystem
    };
    
    // Add locally for instant UI update (deduplicating if an identical note was just added within 10s)
    setAdminLogs(prev => {
      const nowMs = Date.now();
      const isDuplicate = prev.some(
        (existing) =>
          existing.text === trimmedText &&
          existing.userId === newLog.userId &&
          JSON.stringify(existing.imageUrls || []) === JSON.stringify(newLog.imageUrls || []) &&
          Math.abs(nowMs - new Date(existing.timestamp || 0).getTime()) < 10000
      );
      return isDuplicate ? prev : [...prev, newLog];
    });
    setAdminNoteInput("");

    // Save instantly to DB if editing an existing job
    if (editingJobId) {
      try {
        const { isNew: _ignoreIsNew, ...cleanNewLog } = newLog as any;
        const updated = await addJobLogAction(editingJobId, cleanNewLog, user?.id, user?.name || user?.email);
        if (updated) {
          if (originalJobRef.current && originalJobRef.current.id === editingJobId) {
            (originalJobRef.current as any).adminNotesJson = updated.adminNotesJson;
            (originalJobRef.current as any).updatedAt = updated.updatedAt;
          }
          api.applyServerJob(updated, undefined, { clearSaveState: true });
          jobStore.notify();
        }
      } catch (err) {
        console.error("Failed to instantly save admin log:", err);
      }
    }
  };

  const handleDeleteAdminLog = async (logId: string) => {
    const filteredLogs = adminLogs.filter(log => log.id !== logId);
    setAdminLogs(filteredLogs);

    if (editingJobId) {
      try {
        const existingJob = jobs.find(j => j.id === editingJobId);
        let parsedObj: Record<string, any> | null = null;
        if (existingJob?.adminNotesJson) {
          try {
            const parsed = JSON.parse(existingJob.adminNotesJson);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              parsedObj = { ...parsed };
            }
          } catch {}
        }

        let updatedJson: string | undefined = undefined;
        if (parsedObj) {
          updatedJson = JSON.stringify({ ...parsedObj, notes: filteredLogs });
        } else if (filteredLogs.length > 0) {
          updatedJson = JSON.stringify(filteredLogs);
        }

        const updated = await jobStore.updateJobDetails(editingJobId, {
          adminNotesJson: updatedJson,
          actorId: user?.id,
          actorName: user?.name || user?.email,
          actorRole: user?.role
        });
        if (updated && originalJobRef.current && originalJobRef.current.id === editingJobId) {
          (originalJobRef.current as any).adminNotesJson = (updated as any).adminNotesJson ?? updatedJson;
          if ((updated as any).updatedAt) {
            (originalJobRef.current as any).updatedAt = (updated as any).updatedAt;
          }
        }
      } catch (err) {
        console.error("Failed to delete admin log:", err);
        toast.error("Failed to delete admin log");
      }
    }
  };


  const handlePasteAdminNoteImage = (e: React.ClipboardEvent) => {
    if (isUploadingNote) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image") !== -1) {
        const file = items[i].getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      setShowNoteUploader(true);
      setTimeout(() => {
        noteUploaderRef.current?.addFiles?.(imageFiles);
      }, 20);
    }
  };

  const handleSendAdminLog = async () => {
    if (isSendingNoteRef.current) return;
    const hasPendingImages = noteUploaderRef.current && noteUploaderRef.current.getPendingFilesCount() > 0;
    const textToSend = adminNoteInput.trim();
    if (!textToSend && !hasPendingImages) return;

    isSendingNoteRef.current = true;
    setAdminNoteInput("");
    setIsUploadingNote(true);
    let uploadedUrls: string[] = [];
    try {
      if (noteUploaderRef.current && hasPendingImages) {
         uploadedUrls = await noteUploaderRef.current.startUpload();
      }
      await handleAddAdminLog(textToSend, false, uploadedUrls);
      setShowNoteUploader(false);
      if (noteUploaderRef.current) {
        noteUploaderRef.current.reset();
      }
    } catch (err) {
      console.error("Failed to upload note images:", err);
    } finally {
      isSendingNoteRef.current = false;
      setIsUploadingNote(false);
    }
  };
  const [isPickupLobby, setIsPickupLobby] = useState(true);
  const [isPickupMeet, setIsPickupMeet] = useState(false);
  const [isDeliveryLobby, setIsDeliveryLobby] = useState(true);
  const [isDeliveryMeet, setIsDeliveryMeet] = useState(false);
  const [hasHanger, setHasHanger] = useState(false);
  const [hangerCount, setHangerCount] = useState<number>(0);
  const [hasFolded, setHasFolded] = useState(false);
  const [foldedCount, setFoldedCount] = useState<number>(0);
  const [processingBranchId, setProcessingBranchId] = useState<string>("");
  const packingSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persistProcessingBranchToDb = useCallback(
    async (nextProcBranchId: string) => {
      if (!editingJobId) return;
      try {
        const existingJob = jobs.find(j => j.id === editingJobId) || originalJobRef.current;
        const originBranchId = shopLocations[selectedStoreIndex]?.id || existingJob?.branchId || "";
        const effectiveId = nextProcBranchId && nextProcBranchId !== originBranchId ? nextProcBranchId : null;

        let parsedObj: Record<string, any> = { notes: adminLogs.map(({ isNew, ...rest }) => rest) };
        if (existingJob?.adminNotesJson) {
          try {
            const parsed = JSON.parse(existingJob.adminNotesJson);
            if (Array.isArray(parsed)) {
              parsedObj = { notes: parsed };
            } else if (parsed && typeof parsed === "object") {
              parsedObj = { ...parsed };
            }
          } catch {}
        }
        parsedObj.processingBranchId = effectiveId;
        const updatedJson = JSON.stringify(parsedObj);

        const updated = await jobStore.updateJobDetails(editingJobId, {
          adminNotesJson: updatedJson,
          actorId: user?.id,
          actorName: user?.name || user?.email,
          actorRole: user?.role,
        });
        if (originalJobRef.current && originalJobRef.current.id === editingJobId) {
          (originalJobRef.current as any).adminNotesJson = (updated as any)?.adminNotesJson ?? updatedJson;
          if ((updated as any)?.updatedAt) {
            (originalJobRef.current as any).updatedAt = (updated as any).updatedAt;
          }
        }
      } catch (err) {
        console.error("Failed to save processing branch:", err);
      }
    },
    [editingJobId, jobs, shopLocations, selectedStoreIndex, adminLogs, user]
  );

  const persistPackingCountsToDb = useCallback(
    (nextHasHanger: boolean, nextHanger: number, nextHasFolded: boolean, nextFolded: number) => {
      if (!editingJobId) return;
      if (packingSaveTimerRef.current) clearTimeout(packingSaveTimerRef.current);
      packingSaveTimerRef.current = setTimeout(async () => {
        try {
          const existingJob = jobs.find(j => j.id === editingJobId) || originalJobRef.current;
          let parsedObj: Record<string, any> = { notes: adminLogs.map(({ isNew, ...rest }) => rest) };
          if (existingJob?.adminNotesJson) {
            try {
              const parsed = JSON.parse(existingJob.adminNotesJson);
              if (Array.isArray(parsed)) {
                parsedObj = { notes: parsed };
              } else if (parsed && typeof parsed === "object") {
                parsedObj = { ...parsed };
              }
            } catch {}
          }
          parsedObj.hangerCount = nextHasHanger ? Math.max(0, Number(nextHanger) || 0) : 0;
          parsedObj.foldedCount = nextHasFolded ? Math.max(0, Number(nextFolded) || 0) : 0;
          const updatedJson = JSON.stringify(parsedObj);

          const updated = await jobStore.updateJobDetails(editingJobId, {
            adminNotesJson: updatedJson,
            actorId: user?.id,
            actorName: user?.name || user?.email,
            actorRole: user?.role,
          });
          if (originalJobRef.current && originalJobRef.current.id === editingJobId) {
            (originalJobRef.current as any).adminNotesJson = (updated as any)?.adminNotesJson ?? updatedJson;
            if ((updated as any)?.updatedAt) {
              (originalJobRef.current as any).updatedAt = (updated as any).updatedAt;
            }
          }
        } catch (err) {
          console.error("Failed to save packing counts:", err);
        }
      }, 450);
    },
    [editingJobId, jobs, adminLogs, user]
  );
  const [isRewashJob, setIsRewashJob] = useState(false);
  const [rewashFromJobId, setRewashFromJobId] = useState<string | null>(null);
  const [noRiderCommission, setNoRiderCommission] = useState(false);
  const [splitDeliveryModalOpen, setSplitDeliveryModalOpen] = useState(false);
  const [splitTargetJob, setSplitTargetJob] = useState<Job | null>(null);
  const [splitItemSelections, setSplitItemSelections] = useState<Record<string, number>>({});
  const [splitScheduledTime, setSplitScheduledTime] = useState("");
  const [splitRiderId, setSplitRiderId] = useState("");
  const [splitGiveCommission, setSplitGiveCommission] = useState(true);
  const [splitNotes, setSplitNotes] = useState("");
  const [isSplittingDelivery, setIsSplittingDelivery] = useState(false);
  const [customSplitItems, setCustomSplitItems] = useState<Array<{ id: string; name: string; quantity: number; unit: string }>>([]);
  const [newCustomName, setNewCustomName] = useState("");
  const [newCustomQty, setNewCustomQty] = useState(1);
  const [newCustomUnit, setNewCustomUnit] = useState("ชิ้น");
  const [showAddCustomRow, setShowAddCustomRow] = useState(false);
  const [serviceSpeed, setServiceSpeed] = useState<"standard" | "express_50" | "express_100">("standard");
  const [clothingItems, setClothingItems] = useState<Record<string, { selected: boolean; quantity: number }>>({
    polo: { selected: false, quantity: 1 },
    tshirt: { selected: false, quantity: 1 },
    pants: { selected: false, quantity: 1 },
    dress: { selected: false, quantity: 1 },
    bedsheet: { selected: false, quantity: 1 },
    other: { selected: false, quantity: 1 },
  });
  const [otherClothingName, setOtherClothingName] = useState("");
  const [otherClothingPrice, setOtherClothingPrice] = useState<number>(0);
  const [billNo, setBillNo] = useState("");
  const [isTaxInvoiceRequested, setIsTaxInvoiceRequested] = useState(false);
  const isOtherClothingSelected = Boolean(clothingItems?.other?.selected);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(isSubmitting);
  isSubmittingRef.current = isSubmitting;
  const isSubmittingLockRef = useRef(false);
  const draftJobRequestIdRef = useRef<string>("");

  const stripRoomSuffix = useCallback((loc: string) => {
    return (loc || "").replace(/(?:\s*\(Room\s*(?:[^()]|\([^)]*\))*\))+$/i, "").trim();
  }, []);

  // Persist in-flight job updates to sessionStorage so clicking Refresh during a slow save never loses edits
  const savePendingJobToSession = useCallback((jobId: string, payload: Record<string, any>) => {
    try {
      const raw = sessionStorage.getItem("tls_pending_job_saves");
      const map = raw ? JSON.parse(raw) : {};
      map[jobId] = { payload, timestamp: Date.now() };
      sessionStorage.setItem("tls_pending_job_saves", JSON.stringify(map));
    } catch {}
  }, []);

  const clearPendingJobFromSession = useCallback((jobId: string) => {
    try {
      const raw = sessionStorage.getItem("tls_pending_job_saves");
      if (!raw) return;
      const map = JSON.parse(raw);
      if (jobId in map) {
        delete map[jobId];
        sessionStorage.setItem("tls_pending_job_saves", JSON.stringify(map));
      }
    } catch {}
  }, []);

  // Replay any interrupted in-flight job saves on page reload
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("tls_pending_job_saves");
      if (!raw) return;
      const map = JSON.parse(raw);
      const now = Date.now();
      const entries = Object.entries(map || {});
      if (entries.length === 0) return;
      for (const [jobId, item] of entries as [string, any][]) {
        if (!item?.payload || now - (item.timestamp || 0) > 120000) {
          clearPendingJobFromSession(jobId);
          continue;
        }
        api.optimisticUpdate(jobId, item.payload);
        jobStore.notify();
        api.updateJob(jobId, item.payload)
          .then(() => {
            clearPendingJobFromSession(jobId);
            jobStore.notify();
          })
          .catch(() => {
            clearPendingJobFromSession(jobId);
          });
      }
    } catch {}
  }, [clearPendingJobFromSession]);

  // Warn user if they attempt to refresh while a save is actively in flight
  useEffect(() => {
    if (!isSubmitting) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isSubmittingRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isSubmitting]);

  const [serviceWeight, setServiceWeight] = useState(2);
  
  const getServicePrice = useCallback((service: ServiceItem, customer: Customer | null = selectedProfileCustomer, plId: string | null = customerPriceListId) => {
    if (isWinterBeddingPromoItem(service)) {
      return WINTER_BEDDING_PROMO_PRICE;
    }
    const targetPlId = plId || customer?.priceListId;
    if (targetPlId && targetPlId !== "regular") {
      const customPl = priceLists.find(pl => pl.id === targetPlId);
      if (customPl && (customPl.isCorporate || (customPl.customItems && customPl.customItems.length > 0)) && customPl.customItems) {
        const found = customPl.customItems.find(it => it.id === service.id || it.serviceId === service.id);
        if (found) return found.price;
      }
      if (customPl && customPl.servicePrices && customPl.servicePrices[service.id] !== undefined) {
        return customPl.servicePrices[service.id];
      }
    }
    if (customer?.isMember && (!targetPlId || targetPlId === "regular")) {
      const memberPl = priceLists.find(pl => pl.id === "PL-MP56NWKW" || pl.name.toLowerCase().includes("member"));
      if (memberPl?.servicePrices && memberPl.servicePrices[service.id] !== undefined) {
        return memberPl.servicePrices[service.id];
      }
    }
    return service.price;
  }, [selectedProfileCustomer, customerPriceListId, priceLists]);

  const handleServiceOrSpeedChange = (newServiceId: string, newSpeed: "standard" | "express_50" | "express_100", newWeight: number, priceListId: string | null = customerPriceListId, customer: Customer | null = selectedProfileCustomer) => {
    setServiceType(newServiceId);
    setServiceSpeed(newSpeed);
    setServiceWeight(newWeight);

    if (!dialogCart || dialogCart.length === 0) {
      setLaundryPrice(0);
      return;
    }

    const targetPlId = priceListId || customer?.priceListId;
    const customPl = targetPlId ? priceLists.find(pl => pl.id === targetPlId) : null;
    const corpItem = customPl?.customItems?.find(it => it.id === newServiceId);
    const baseService: ServiceItem | undefined = corpItem ? {
      id: corpItem.id,
      name: corpItem.name,
      nameEn: corpItem.nameEn || corpItem.name,
      price: corpItem.price,
      memberPrice: corpItem.price,
      category: corpItem.category || "B2B",
      unit: corpItem.unit || "ชิ้น",
      isActive: true,
    } : services.find(s => s.id === newServiceId);
    let pricePerKg = baseService ? getServicePrice(baseService, customer, priceListId) : 110;

    if (newServiceId === "other") {
      if (serviceType !== "other") {
        setLaundryPrice(0);
      }
      return;
    }

    setLaundryPrice(safeCeil(pricePerKg * newWeight));

  };
  const [editingFeeLock, setEditingFeeLock] = useState<number | null>(null);
  const uploaderRef = useRef<MultiImageUploaderRef>(null);
  const billUploaderRef = useRef<MultiImageUploaderRef>(null);
  const pickupUploaderRef = useRef<MultiImageUploaderRef>(null);
  const deliveryUploaderRef = useRef<MultiImageUploaderRef>(null);

  const handleLogout = async () => {
    await logout();
    window.location.href = "/login";
  };

  const [remoteDeskAllowed, setRemoteDeskAllowed] = useState<boolean>(true);
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    const accessUrl =
      isSimulating && simulatedUser?.id
        ? `/api/remote-desk/access?targetUserId=${encodeURIComponent(simulatedUser.id)}`
        : "/api/remote-desk/access";
    fetch(accessUrl, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data.allowed === "boolean") {
          setRemoteDeskAllowed(data.allowed);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user?.id, activeTab, isSimulating, simulatedUser?.id]);

  const hasAccess = (key: string) => {
    if (key === 'remote-desk') {
      if (user?.role === 'admin' || (user?.role as string) === 'superadmin') return true;
      return remoteDeskAllowed;
    }
    if (user?.role === 'rider') {
      return key === 'dispatch' && Boolean(user?.permissions?.includes('auto-assign-live') || user?.permissions?.includes('auto-assign-manage'));
    }
    if (user?.role === 'admin' || (user?.role as string) === 'superadmin') return true;
    if (key === 'dashboard' || key === 'tasks' || key === 'calculator' || key === 'pois' || key === 'supplies' || key === 'inbox') return true;
    if (key === 'reconciliation') return Boolean(user?.role === 'accounting' || user?.department === 'accounting' || user?.department === 'management' || user?.permissions?.includes('reports') || user?.permissions?.includes('petty-cash') || user?.permissions?.includes('reconciliation'));
    if (key === 'building-report' || key === 'top-spenders') return Boolean(user?.permissions?.includes('reports') || user?.permissions?.includes('marketing') || user?.permissions?.includes('customers') || user?.permissions?.includes('building-report') || user?.permissions?.includes('top-spenders'));
    return user?.permissions?.includes(key) ?? false;
  };

  useEffect(() => {
    if (!simulatedUser?.id) return;
    if (!hasAccess(activeTab)) {
      const candidates = [
        "jobs",
        "dashboard",
        "pos",
        "dispatch",
        "customers",
        "reports",
        "petty-cash",
        "tasks",
        "inbox",
        "calculator",
        "item-check",
        "settings",
      ] as const;
      const fallback = candidates.find((tab) => hasAccess(tab)) || "dashboard";
      setActiveTab(fallback);
      if (typeof window !== "undefined") {
        window.location.hash = fallback;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simulatedUser?.id]);

  const parseTime = (timeStr: string) => {
    if (timeStr.includes("T")) {
      return new Date(timeStr);
    }
    const [hours, minutes] = timeStr.split(":").map(Number);
    const date = new Date();
    date.setHours(hours, minutes, 0, 0);
    return date;
  };

  // Fee calculation using the latest tuned formula (roundHalfUp)
  const roundHalfUp = (val: number) => Math.ceil(val * 2) / 2;
  
  const calculateTotalFee = () => {
    if (!isPickup && !isDelivery) return 0;
    const isCorpFixedFee =
      Boolean(selectedProfileCustomer?.isCorporate || selectedProfileCustomer?.tier === "corporate") &&
      !selectedProfileCustomer?.isFreeDelivery &&
      selectedProfileCustomer?.corporateDeliveryFee != null &&
      !Number.isNaN(Number(selectedProfileCustomer.corporateDeliveryFee)) &&
      Number(selectedProfileCustomer.corporateDeliveryFee) >= 0;
    if (isCorpFixedFee) {
      return Number(selectedProfileCustomer!.corporateDeliveryFee);
    }
    let total = 0;
    const ratePerKm = selectedVIPLabel ? 4 : 10;
    if (isPickup) {
      total += roundHalfUp(pickupDist * 2) * ratePerKm;
    }
    if (isDelivery) {
      total += roundHalfUp(deliveryDist) * ratePerKm;
    }
    return Math.max(30, total);
  };



  const pendingCount = useMemo(
    () => jobs.reduce((acc, j) => (j.status === "pending" ? acc + 1 : acc), 0),
    [jobs]
  );
  const completedCount = useMemo(
    () => jobs.reduce((acc, j) => (j.status === "completed" ? acc + 1 : acc), 0),
    [jobs]
  );

  // Map markers from active jobs (computed ONLY when map tab is open to avoid keystroke re-allocations)
  const mapMarkers: MapMarker[] = useMemo(() => {
    if (activeTab !== "map") return [];
    return jobs
      .filter((j) => j.status !== "completed")
      .map((j) => ({
        id: j.id,
        label: j.id,
        pickup: j.pickupCoords,
        dropoff: j.dropoffCoords,
        pickupLabel: j.pickupLocation,
        dropoffLabel: j.dropoffLocation,
        status: j.status,
      }));
  }, [jobs, activeTab]);


  const isPaidJob = editingJobId ? (() => {
    const j = activeJob;
    if (isRewashJob || isRewashOrNoChargeJob(j)) return false;
    return isJobFullyPaid(j);
  })() : false;
  const isCancelledJob = Boolean(editingJobId && (() => {
    const j = activeJob;
    return j?.status === "cancel" || (j?.status as string) === "cancelled";
  })());
  const isPricingLocked = isPaidJob;
  const isCartLocked = isPaidJob;
  const isLogisticsLocked = isPaidJob;

  // --- POS/Cashier Shift Enhancements ---
  const [dialogCart, setDialogCart] = useState<any[]>([]);
  const [dialogContactChannel, setDialogContactChannel] = useState<"line" | "whatsapp" | null>(null);
  const [dialogLineProfileId, setDialogLineProfileId] = useState<string>("");
  const [dialogWhatsappId, setDialogWhatsappId] = useState<string>("");
  const prevProfileCustIdRef = useRef<string | null>(null);
  const pendingSocialPrefillRef = useRef<{
    channel: "line" | "whatsapp" | null;
    lineId: string;
    waId: string;
  } | null>(null);

  const isRealContactValue = (val?: string | null): boolean => {
    const trimmed = String(val || "").trim();
    if (!trimmed) return false;
    const lower = trimmed.toLowerCase();
    return !(lower === "-" || lower === "--" || lower === "n/a" || lower === "none" || lower === "null" || lower === "undefined");
  };

  // When selecting or switching a customer on a new order, ALWAYS reset contact fields to that customer's own IDs
  // (never leak the previous customer's LINE/WhatsApp ID into the next customer!)
  useEffect(() => {
    if (editingJobId) return;
    const nextCustId = selectedProfileCustomer?.id ?? null;
    const prevCustId = prevProfileCustIdRef.current;
    if (nextCustId === prevCustId) return;
    prevProfileCustIdRef.current = nextCustId;

    const custLine = isRealContactValue(selectedProfileCustomer?.lineId)
      ? selectedProfileCustomer!.lineId!.trim()
      : "";
    const custWa = isRealContactValue(selectedProfileCustomer?.whatsappId)
      ? selectedProfileCustomer!.whatsappId!.trim()
      : selectedProfileCustomer?.isWhatsapp && isRealContactValue(selectedProfileCustomer?.phone)
        ? selectedProfileCustomer!.phone!.trim()
        : "";
    const pendingSocial =
      prevCustId === null && nextCustId !== null ? pendingSocialPrefillRef.current : null;
    pendingSocialPrefillRef.current = null;
    const finalLine = custLine || pendingSocial?.lineId || "";
    const finalWa = custWa || pendingSocial?.waId || "";
    setDialogLineProfileId(finalLine);
    setDialogWhatsappId(finalWa);
    setDialogContactChannel(
      pendingSocial?.channel ||
        (finalLine ? "line" : selectedProfileCustomer?.isWhatsapp || finalWa ? "whatsapp" : null)
    );
  }, [selectedProfileCustomer?.id, editingJobId]);

  // Reconcile external server changes safely without overwriting unsaved user edits
  useEffect(() => {
    if (!editingJobId) return;
    const freshJob = jobs.find(j => j.id === editingJobId);
    if (!freshJob) return;
    const orig = originalJobRef.current as any;
    if (orig && orig.id === editingJobId && !isSubmittingRef.current) {
      const freshTime = freshJob.updatedAt ? new Date(freshJob.updatedAt).getTime() : 0;
      const origTime = orig.updatedAt ? new Date(orig.updatedAt).getTime() : 0;
      if (freshTime > origTime + 50) {
        const conflicts: string[] = [];

        // 1. Always adopt confirmed payment state from server (e.g. webhook or cashier payment)
        if (Boolean(freshJob.isPaid) !== Boolean(orig.isPaid) || Boolean(freshJob.isShopPaid) !== Boolean(orig.isShopPaid)) {
          const nowPaid = Boolean(freshJob.isPaid || freshJob.isShopPaid);
          setPaymentMethod(nowPaid ? "paid" : "unpaid");
          setShopPaymentMethod(freshJob.isShopPaid ? "paid" : "unpaid");
          if (freshJob.paymentChannel) setPaymentChannel(freshJob.paymentChannel);
          orig.isPaid = freshJob.isPaid;
          orig.isShopPaid = freshJob.isShopPaid;
          orig.paymentChannel = freshJob.paymentChannel;
          orig.adminNotesJson = freshJob.adminNotesJson;
        }

        // 2. Pickup Rider
        if ((freshJob.pickupRiderId || "") !== (orig.pickupRiderId || "")) {
          if ((pickupRiderId || "") === (orig.pickupRiderId || "")) {
            setPickupRiderId(freshJob.pickupRiderId || "");
            orig.pickupRiderId = freshJob.pickupRiderId;
          } else if ((pickupRiderId || "") !== (freshJob.pickupRiderId || "")) {
            conflicts.push("Pickup Rider");
          }
        }

        // 3. Delivery Rider
        if ((freshJob.deliveryRiderId || "") !== (orig.deliveryRiderId || "")) {
          if ((deliveryRiderId || "") === (orig.deliveryRiderId || "")) {
            setDeliveryRiderId(freshJob.deliveryRiderId || "");
            orig.deliveryRiderId = freshJob.deliveryRiderId;
          } else if ((deliveryRiderId || "") !== (freshJob.deliveryRiderId || "")) {
            conflicts.push("Delivery Rider");
          }
        }

        // 4. Bill No
        if ((freshJob.billNo || "") !== (orig.billNo || "")) {
          if ((billNo || "") === (orig.billNo || "")) {
            setBillNo(freshJob.billNo || "");
            orig.billNo = freshJob.billNo;
          } else if ((billNo || "") !== (freshJob.billNo || "")) {
            conflicts.push("Bill No.");
          }
        }

        // 5. SubStatus
        if ((freshJob.subStatus || null) !== (orig.subStatus || null)) {
          if ((editingSubStatus || null) === (orig.subStatus || null)) {
            setEditingSubStatus((freshJob.subStatus as any) || null);
            orig.subStatus = freshJob.subStatus;
          } else if ((editingSubStatus || null) !== (freshJob.subStatus || null)) {
            conflicts.push("Process Stage");
          }
        }

        // 6. Customer Phone
        if ((freshJob.customerPhone || "") !== (orig.customerPhone || "")) {
          if ((customerPhone || "") === (orig.customerPhone || "")) {
            setCustomerPhone(freshJob.customerPhone || "");
            orig.customerPhone = freshJob.customerPhone;
          } else if ((customerPhone || "") !== (freshJob.customerPhone || "")) {
            conflicts.push("Phone");
          }
        }

        // 7. Items / Cart
        if (JSON.stringify(freshJob.items || []) !== JSON.stringify(orig.items || [])) {
          const currentCartSimple = dialogCart.map(i => ({ name: i.name, quantity: i.quantity, price: i.price }));
          const origCartSimple = (orig.items || []).map((i: any) => ({ name: i.name, quantity: i.quantity, price: i.price }));
          if (JSON.stringify(currentCartSimple) !== JSON.stringify(origCartSimple)) {
            conflicts.push("Order Items");
          } else {
            const freshList = Array.isArray(freshJob.items) ? freshJob.items : [];
            const mappedFreshCart = freshList.map((item: any) => ({
              id: item.serviceId || item.id || Math.random().toString(),
              name: item.name,
              nameEn: item.nameEn || item.name,
              quantity: item.quantity || 1,
              price: item.price || 0,
              basePrice: item.basePrice !== undefined ? item.basePrice : (item.price || 0),
              category: item.category || "",
              unit: item.unit || "pcs",
            }));
            setDialogCart(mappedFreshCart);
            orig.items = freshJob.items;
            orig.itemsJson = (freshJob as any).itemsJson;
            orig.totalAmount = freshJob.totalAmount;
            orig.serviceType = freshJob.serviceType;
            orig.laundryTypes = freshJob.laundryTypes;
          }
        }

        // 7b. Location & Delivery Fee
        if (
          (freshJob.pickupLocation || "") !== (orig.pickupLocation || "") ||
          (freshJob.dropoffLocation || "") !== (orig.dropoffLocation || "") ||
          Number(freshJob.fee || 0) !== Number(orig.fee || 0)
        ) {
          const parseSyncRoom = (loc: string) => {
            const match = (loc || "").match(/^(.*?)(?:\s*\(Room\s*((?:[^()]|\([^)]*\))*)\))+$/i);
            if (match) return { base: match[1].trim(), room: (match[2] || "").trim() };
            return { base: loc || "", room: "" };
          };
          const origP = parseSyncRoom(orig.pickupLocation || "");
          const isLocalAddressUnmodified =
            pickupLoc.trim() === origP.base.trim() &&
            (!origP.room || pickupRoom.trim() === origP.room.trim());
          if (isLocalAddressUnmodified) {
            const freshP = parseSyncRoom(freshJob.pickupLocation || "");
            const freshD = parseSyncRoom(freshJob.dropoffLocation || "");
            setPickupLoc(freshP.base);
            if (freshP.room) setPickupRoom(freshP.room);
            if (freshJob.pickupCoords) setPickupCoords(freshJob.pickupCoords);
            setDeliveryLoc(freshD.base);
            if (freshD.room) setDeliveryRoom(freshD.room);
            if (freshJob.dropoffCoords) setDeliveryCoords(freshJob.dropoffCoords);
            if (freshJob.pickupDistance !== undefined) setPickupDist(freshJob.pickupDistance);
            if (freshJob.deliveryDistance !== undefined) setDeliveryDist(freshJob.deliveryDistance);
            setEditingFeeLock(freshJob.fee ?? null);
            orig.pickupLocation = freshJob.pickupLocation;
            orig.dropoffLocation = freshJob.dropoffLocation;
            orig.pickupCoords = freshJob.pickupCoords;
            orig.dropoffCoords = freshJob.dropoffCoords;
            orig.pickupDistance = freshJob.pickupDistance;
            orig.deliveryDistance = freshJob.deliveryDistance;
            orig.pickupCommission = freshJob.pickupCommission;
            orig.deliveryCommission = freshJob.deliveryCommission;
            orig.fee = freshJob.fee;
            orig.totalAmount = freshJob.totalAmount;
          }
        }

        // 8. Pickup & Delivery Scheduled Time
        const toSchedStr = (val: any) => {
          if (!val) return "";
          const d = new Date(val);
          if (isNaN(d.getTime())) return "";
          return format(roundToNearest30(d), "yyyy-MM-dd'T'HH:mm");
        };
        const freshPickupStr = toSchedStr(freshJob.pickupScheduledAt || freshJob.scheduledAt);
        const origPickupStr = orig._initialPickupTimeStr || toSchedStr(orig.pickupScheduledAt || orig.scheduledAt);
        if (freshPickupStr && freshPickupStr !== origPickupStr) {
          if (!pickupScheduledTime || pickupScheduledTime === origPickupStr) {
            setPickupScheduledTime(freshPickupStr);
            orig._initialPickupTimeStr = freshPickupStr;
            orig.pickupScheduledAt = freshJob.pickupScheduledAt;
            orig.pickupScheduledEndAt = freshJob.pickupScheduledEndAt;
            orig.scheduledAt = freshJob.scheduledAt;
          } else if (pickupScheduledTime !== freshPickupStr) {
            conflicts.push("Pickup Time");
          }
        }

        const freshDeliveryStr = toSchedStr(freshJob.deliveryScheduledAt);
        const origDeliveryStr = orig._initialDeliveryTimeStr || toSchedStr(orig.deliveryScheduledAt);
        if (freshDeliveryStr && freshDeliveryStr !== origDeliveryStr) {
          if (!deliveryScheduledTime || deliveryScheduledTime === origDeliveryStr) {
            setDeliveryScheduledTime(freshDeliveryStr);
            orig._initialDeliveryTimeStr = freshDeliveryStr;
            orig.deliveryScheduledAt = freshJob.deliveryScheduledAt;
            orig.deliveryScheduledEndAt = freshJob.deliveryScheduledEndAt;
          } else if (deliveryScheduledTime !== freshDeliveryStr) {
            conflicts.push("Delivery Time");
          }
        }

        // 9. Image Proofs (Bag, Bill, Pickup Proofs, Delivery Proofs)
        const parseSyncUrls = (raw: any): string[] => {
          if (!raw) return [];
          if (Array.isArray(raw)) return raw.filter(Boolean);
          if (typeof raw === "string") {
            try {
              const parsed = JSON.parse(raw);
              return Array.isArray(parsed) ? parsed.filter(Boolean) : [raw];
            } catch {
              return [raw];
            }
          }
          return [];
        };
        if (freshJob.bagImageUrl !== orig.bagImageUrl) {
          const freshArr = parseSyncUrls(freshJob.bagImageUrl);
          if (JSON.stringify(bagImageUrls) === JSON.stringify(origBagImageUrls)) {
            setBagImageUrls(freshArr);
            setOrigBagImageUrls(freshArr);
            orig.bagImageUrl = freshJob.bagImageUrl;
          }
        }
        if (freshJob.billImageUrl !== orig.billImageUrl) {
          const freshArr = parseSyncUrls(freshJob.billImageUrl);
          if (JSON.stringify(billImageUrls) === JSON.stringify(origBillImageUrls)) {
            setBillImageUrls(freshArr);
            setOrigBillImageUrls(freshArr);
            orig.billImageUrl = freshJob.billImageUrl;
          }
        }
        if (freshJob.pickupProofImageUrl !== orig.pickupProofImageUrl) {
          const freshArr = parseSyncUrls(freshJob.pickupProofImageUrl);
          if (JSON.stringify(pickupProofImageUrls) === JSON.stringify(origPickupProofImageUrls)) {
            setPickupProofImageUrls(freshArr);
            setOrigPickupProofImageUrls(freshArr);
            orig.pickupProofImageUrl = freshJob.pickupProofImageUrl;
          }
        }
        const freshDelivRaw = freshJob.deliveryProofImageUrl || freshJob.proofImageUrl;
        const origDelivRaw = orig.deliveryProofImageUrl || orig.proofImageUrl;
        if (freshDelivRaw !== origDelivRaw) {
          const freshArr = parseSyncUrls(freshDelivRaw);
          if (JSON.stringify(deliveryProofImageUrls) === JSON.stringify(origDeliveryProofImageUrls)) {
            setDeliveryProofImageUrls(freshArr);
            setOrigDeliveryProofImageUrls(freshArr);
            orig.deliveryProofImageUrl = freshJob.deliveryProofImageUrl;
            orig.proofImageUrl = freshJob.proofImageUrl;
          }
        }

        // Always keep background status, adminNotesJson, and proforma metadata in sync on orig
        orig.status = freshJob.status;
        orig.completedAt = freshJob.completedAt;
        if (freshJob.adminNotesJson) orig.adminNotesJson = freshJob.adminNotesJson;
        if ((freshJob as any).proformaNumber !== undefined) orig.proformaNumber = (freshJob as any).proformaNumber;
        if ((freshJob as any).proformaRevision !== undefined) orig.proformaRevision = (freshJob as any).proformaRevision;
        if ((freshJob as any).proformaCartHash !== undefined) orig.proformaCartHash = (freshJob as any).proformaCartHash;

        if (conflicts.length > 0) {
          setLiveConflictFields(prev => Array.from(new Set([...prev, ...conflicts])));
        } else {
          orig.updatedAt = freshJob.updatedAt;
        }
      }
    }
  }, [jobs, editingJobId, pickupRiderId, deliveryRiderId, billNo, editingSubStatus, customerPhone, dialogCart, pickupScheduledTime, deliveryScheduledTime, bagImageUrls, origBagImageUrls, billImageUrls, origBillImageUrls, pickupProofImageUrls, origPickupProofImageUrls, deliveryProofImageUrls, origDeliveryProofImageUrls]);

  const hasPackage = dialogCart.some(item => item.category === "PACKAGE");
  const activeIsFreeDelivery = isRewashJob
    ? true
    : ((isPaidJob && activeJob)
      ? (activeJob.fee === 0 && activeJob.type !== "in_store")
      : (isFreeDelivery || hasPackage));
  const baseFee = (isPaidJob && activeJob && !isRewashJob)
    ? (activeJob.fee ?? 0)
    : (editingFeeLock !== null ? editingFeeLock : calculateTotalFee());
  const fee = isRewashJob
    ? 0
    : ((isPaidJob && activeJob)
      ? (activeJob.fee ?? 0)
      : (activeIsFreeDelivery ? 0 : baseFee));
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [categorySearch, setCategorySearch] = useState<string>("");
  
  // Cashier shift state
  const { activeShift, branchActiveShift, allOpenShifts } = useSyncExternalStore(shiftStore.subscribe, shiftStore.getSnapshot, shiftStore.getSnapshot);
  const currentLanguage = systemSettings?.language || "th";
  
  // Derived lock states
  const currentShopConfig = shopLocations[selectedStoreIndex] || shopLocations[0];
  const activeShopConfig = activeJob ? shopLocations.find(s => s.id === activeJob.branchId) : currentShopConfig;
  // Keep POS cart UI enabled in job dialog while respecting branch-level shift setting (isPosEnabled)
  const isPosEnabled = true;
  const isBranchShiftEnabled = Boolean(activeShopConfig?.isPosEnabled);
  
  useEffect(() => {
    if (user) {
      shiftStore.fetchActiveShift(user.id, activeShopConfig?.id);
      shiftStore.getOpenShifts();
    }
  }, [user, activeShopConfig?.id]);

  const getBranchOpenShift = useCallback((branchId?: string | null) => {
    if (!branchId) return null;
    if (activeShift && activeShift.branchId === branchId && activeShift.status === "open") return activeShift;
    if (branchActiveShift && branchActiveShift.branchId === branchId && branchActiveShift.status === "open") return branchActiveShift;
    return allOpenShifts.find(s => s.branchId === branchId && s.status === "open") || null;
  }, [activeShift, branchActiveShift, allOpenShifts]);

  const isShiftDateFromPreviousDay = useCallback((shift?: { openedAt?: Date | string | null } | null) => {
    if (!shift?.openedAt) return false;
    const openedDateStr = new Date(shift.openedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    const todayDateStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    return openedDateStr !== todayDateStr;
  }, []);

  const currentDialogBranchShift = useMemo(
    () => getBranchOpenShift(activeShopConfig?.id),
    [getBranchOpenShift, activeShopConfig?.id]
  );

  const isShiftFromPreviousDay = useMemo(
    () => isShiftDateFromPreviousDay(currentDialogBranchShift),
    [isShiftDateFromPreviousDay, currentDialogBranchShift]
  );

  const hasValidActiveShift = !!currentDialogBranchShift && !isShiftFromPreviousDay;

  // Fallback Open / Close Shift Modal state when activeTab !== "jobs" (e.g. Kanban / Dashboard)
  const [globalShiftModalBranchId, setGlobalShiftModalBranchId] = useState<string | null>(null);
  const [isGlobalOpenShiftOpen, setIsGlobalOpenShiftOpen] = useState(false);
  const [isGlobalCloseShiftOpen, setIsGlobalCloseShiftOpen] = useState(false);
  const [globalStartingCash, setGlobalStartingCash] = useState("");
  const [globalOpenShiftNotes, setGlobalOpenShiftNotes] = useState("");
  const [globalActualCash, setGlobalActualCash] = useState("");
  const [globalCloseShiftNotes, setGlobalCloseShiftNotes] = useState("");
  const [isGlobalShiftSubmitting, setIsGlobalShiftSubmitting] = useState(false);

  const globalTargetBranch = useMemo(() => {
    if (globalShiftModalBranchId) {
      return shopLocations.find(s => s.id === globalShiftModalBranchId) || activeShopConfig;
    }
    return activeShopConfig;
  }, [globalShiftModalBranchId, shopLocations, activeShopConfig]);

  const globalTargetShift = useMemo(
    () => getBranchOpenShift(globalTargetBranch?.id) || currentDialogBranchShift,
    [getBranchOpenShift, globalTargetBranch?.id, currentDialogBranchShift]
  );

  const globalShiftStats = useMemo(
    () => (isGlobalCloseShiftOpen ? computeLiveShiftStats(globalTargetShift, jobs) : computeLiveShiftStats(null, [])),
    [isGlobalCloseShiftOpen, globalTargetShift, jobs]
  );

  useEffect(() => {
    if (activeTab === "jobs") return;
    const handleGlobalShiftEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail) return;
      if (detail.branchId) {
        setGlobalShiftModalBranchId(detail.branchId);
      }
      if (detail.action === "open") {
        setGlobalStartingCash("");
        setGlobalOpenShiftNotes("");
        setIsGlobalOpenShiftOpen(true);
      } else if (detail.action === "close") {
        setGlobalActualCash("");
        setGlobalCloseShiftNotes("");
        setIsGlobalCloseShiftOpen(true);
      }
    };
    window.addEventListener("alljobs-shift-action", handleGlobalShiftEvent);
    return () => window.removeEventListener("alljobs-shift-action", handleGlobalShiftEvent);
  }, [activeTab]);

  const isNewCustomer = useMemo(() => {
    if (!dialogOpen) return false;
    // If no customer selected or typed, not a new customer
    if (!selectedProfileCustomer && !deferredCustomerPhone && !deferredCustomerName) return false;

    if (selectedProfileCustomer) {
      return selectedProfileCustomer.isNew === true;
    }

    const matched = findMatchingCustomer(customers, {
      customerName: deferredCustomerName,
      customerPhone: deferredCustomerPhone,
    });

    if (matched) {
      return matched.isNew === true;
    }

    // Completely new customer typed manually
    return true;
  }, [dialogOpen, selectedProfileCustomer, deferredCustomerPhone, deferredCustomerName, customers]);

  // Resolves primary / secondary / international phones for the active customer
  const phoneResolution = useMemo(() => {
    return resolveCustomerPhones({
      customerPhone,
      customer: selectedProfileCustomer,
    });
  }, [customerPhone, selectedProfileCustomer]);

  // Auto-populate customerPhone if empty but customer has international or alternate phone
  useEffect(() => {
    if ((!customerPhone || customerPhone.trim() === "-" || customerPhone.trim() === "--") && phoneResolution.primaryPhone) {
      setCustomerPhone(phoneResolution.primaryPhone);
    }
  }, [customerPhone, phoneResolution.primaryPhone]);


  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin' || Boolean(user?.permissions?.includes('admin'));
  const isAccounting = user?.role === 'accounting' || Boolean(user?.permissions?.includes('accounting'));
  const isCSO = user?.role === 'cso' || Boolean(user?.permissions?.includes('cso'));
  const isBranchManager = user?.role === 'manager' || Boolean(user?.permissions?.includes('manager') || user?.permissions?.includes('branch_manager'));
  const isCsoOrAdmin = isCSO || isAdmin;
  const canCreatePickupOrder = isCsoOrAdmin;
  const canAdvanceBilling = isAdmin || isCSO || isBranchManager;

  useEffect(() => {
    if (dialogOpen && !editingJobId && !canCreatePickupOrder && (isPickup || !isWalkIn)) {
      setIsPickup(false);
      setIsDelivery(false);
      setIsWalkIn(true);
    }
  }, [dialogOpen, editingJobId, canCreatePickupOrder, isPickup, isWalkIn]);

  const isCurrentJobBillSent = useMemo(() => {
    if (isRewashJob) return true;
    if (!editingJobId) return false;
    const currentJob = activeJob;
    if (isRewashOrNoChargeJob(currentJob)) return true;
    if (!currentJob?.adminNotesJson) return false;
    try {
      const p = JSON.parse(currentJob.adminNotesJson);
      return Boolean(p && typeof p === "object" && !Array.isArray(p) && p.isBillSent);
    } catch {
      return false;
    }
  }, [activeJob, editingJobId, isRewashJob]);

  // CSO can only unlock jobs whose payment was recorded today or yesterday (Thailand time UTC+7)
  // Admin / Superadmin / Accounting can unlock any paid job without time limit
  const canUnlockPaid = useMemo(() => {
    if (!editingJobId || !isPaidJob || activeJob?.refundId) return false;
    if (isAdmin || isAccounting) return true;
    if (isCSO) {
      const payDate = getJobPaymentDate(activeJob);
      return isPaidTodayOrYesterday(payDate);
    }
    return false;
  }, [editingJobId, isPaidJob, activeJob, isAdmin, isAccounting, isCSO]);
  const canDeleteLaundryBags = isAdmin || isCSO;
  const canDeleteBills = isAdmin;
  const canSeeTaxInvoice = isCSO || isAdmin || user?.role === 'accounting';
  const canSeeStuck = isAdmin || isCSO;
  const [dialogSelectedCategory, setDialogSelectedCategory] = useState<string | null>(null);

  // Proforma states
  const [proformaReceiptNumber, setProformaReceiptNumber] = useState<string | null>(null);
  const [proformaRevision, setProformaRevision] = useState<number | null>(null);
  const [lastProformaCartHash, setLastProformaCartHash] = useState<string | null>(null);
  // true = user pressed Proforma button at least once since opening this edit session
  // → Save Changes should NOT auto-gen a new image (user already reviewed & confirmed it)
  // false = user has NOT pressed Proforma after the most recent cart change
  // → Save Changes SHOULD auto-gen a new image (guard against user forgetting)
  const [proformaPressedSinceLastEdit, setProformaPressedSinceLastEdit] = useState<boolean>(false);
  const lastPaidProformaInfoRef = useRef<{ id: string | null; rev: number } | null>(null);
  const [isDraftPreview, setIsDraftPreview] = useState<boolean>(false);
  const [draftCreatedAt, setDraftCreatedAt] = useState<Date>(new Date());
  const [showReceipt, setShowReceipt] = useState<boolean>(false);
  const [isPaymentEvent, setIsPaymentEvent] = useState<boolean>(false);
  const [savingJobIds, setSavingJobIds] = useState<Set<string>>(new Set());
  const receiptPaperSize = systemSettings?.receiptPaperSize || "80mm";

  // Wallet Approval review context — set when opening Edit Job from Wallet Approvals table or auto-loaded for the open job
  const [reviewingWalletTx, setReviewingWalletTx] = useState<WalletTransactionItem | null>(null);
  const [jobPendingWalletTxs, setJobPendingWalletTxs] = useState<WalletTransactionItem[]>([]);
  const [walletRejectModalOpen, setWalletRejectModalOpen] = useState(false);
  const [walletRejectReason, setWalletRejectReason] = useState("");
  const [isWalletActionProcessing, setIsWalletActionProcessing] = useState(false);

  const loadJobPendingWalletTxs = useCallback((targetJobId: string | null) => {
    if (!targetJobId) {
      setJobPendingWalletTxs([]);
      return;
    }
    api.getWalletTransactions({ referenceId: targetJobId, approvalStatus: "PENDING" })
      .then((txs) => {
        const list = (txs || []) as unknown as WalletTransactionItem[];
        setJobPendingWalletTxs(list);
        setReviewingWalletTx((prev) => {
          if (prev && prev.referenceId === targetJobId && prev.approvalStatus === "PENDING") {
            const updated = list.find((t) => t.id === prev.id);
            return updated || list[0] || null;
          }
          // Prioritize UNLOCK_PAID / REFUND alerts first so Accounts immediately sees Unlock Paid issues
          const unlockOrRefund = list.find((t) => t.type === "UNLOCK_PAID" || t.type === "REFUND");
          return unlockOrRefund || list[0] || prev || null;
        });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (dialogOpen && editingJobId) {
      walletApprovalStore.refresh().catch(() => {});
      import("@/lib/a5-canvas-generator").then(({ clearReceiptCaptureLock }) => clearReceiptCaptureLock(`receipt-${editingJobId}.png`)).catch(() => {});
      loadJobPendingWalletTxs(editingJobId);
    } else if (!dialogOpen) {
      setJobPendingWalletTxs([]);
    }
  }, [dialogOpen, editingJobId, loadJobPendingWalletTxs]);

  // Unlock Paid states
  const [unlockPaidDialogOpen, setUnlockPaidDialogOpen] = useState(false);
  const [unlockPaidReason, setUnlockPaidReason] = useState("");
  const [isUnlockingPaid, setIsUnlockingPaid] = useState(false);

  // Promo Code & Campaign states
  const [promoCampaigns, setPromoCampaigns] = useState<PromotionCampaign[]>(DEFAULT_PROMOTION_CAMPAIGNS);
  const [promoCodeInput, setPromoCodeInput] = useState<string>("");
  const [appliedPromo, setAppliedPromo] = useState<{
    code: string;
    discountType: string;
    discountTarget: string;
    applicableCategory?: string | null;
    discountValue: number;
    discountAmount: number;
    netPayable: number;
    maxDiscount: number | null;
    description?: string;
    isInstantCampaign?: boolean;
    disallowMemberWallet?: boolean;
    instantRule?: InstantRuleConfig | null;
  } | null>(null);
  const [promoLoading, setPromoLoading] = useState<boolean>(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [userDismissedPromo, setUserDismissedPromo] = useState<boolean>(false);

  useEffect(() => {
    if (dialogOpen) {
      getPromotionCampaignsAction()
        .then((res) => {
          if (res.success && Array.isArray(res.campaigns) && res.campaigns.length > 0) {
            setPromoCampaigns(res.campaigns);
          }
        })
        .catch(() => {});
    }
  }, [dialogOpen]);

  const hasWinterBeddingPromoInCart = useMemo(() => cartHasWinterBeddingPromo(dialogCart), [dialogCart]);

  const isMemberWalletDisallowedByPromo = useMemo(() => {
    if (hasWinterBeddingPromoInCart) return true;
    if (!appliedPromo) return false;
    if (appliedPromo.disallowMemberWallet) return true;
    const matched = promoCampaigns.find(
      (c) => (c.instantRule?.promoCode || c.reward?.codePrefix || "").toUpperCase() === appliedPromo.code.toUpperCase()
    );
    return Boolean(matched?.conditions?.disallowMemberWallet || matched?.instantRule?.disallowMemberWallet);
  }, [hasWinterBeddingPromoInCart, appliedPromo, promoCampaigns]);

  useEffect(() => {
    if (hasWinterBeddingPromoInCart && !isPaidJob) {
      if (serviceSpeed !== "standard") {
        setServiceSpeed("standard");
      }
      if (showDialogDiscount || dialogDiscountPercent > 0) {
        setShowDialogDiscount(false);
        setDialogDiscountPercent(0);
      }
      if (appliedPromo || promoCodeInput) {
        setAppliedPromo(null);
        setPromoCodeInput("");
        setPromoError(null);
      }
    }
  }, [hasWinterBeddingPromoInCart, isPaidJob, serviceSpeed, showDialogDiscount, dialogDiscountPercent, appliedPromo, promoCodeInput]);

  const hasDialogNonPackageItems = useMemo(() => {
    if (isRewashJob) return false;
    if (!selectedProfileCustomer?.isMember) return false;
    return dialogCart.some(item =>
      item.category !== "PACKAGE" &&
      item.id !== "topup-member-item" &&
      item.id !== "delivery-pickup-service-item" &&
      item.id !== "delivery-only-service-item"
    );
  }, [selectedProfileCustomer, dialogCart, isRewashJob]);

  const isJobAutoPromoDismissed = useMemo(() => {
    if (userDismissedPromo) return true;
    if (!editingJobId) return false;
    const rawNotes = activeJob?.adminNotesJson || (originalJobRef.current as any)?.adminNotesJson;
    if (!rawNotes) return false;
    try {
      const parsed = typeof rawNotes === "string" ? JSON.parse(rawNotes) : rawNotes;
      return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.dismissedAutoPromo);
    } catch {
      return false;
    }
  }, [userDismissedPromo, editingJobId, activeJob?.adminNotesJson]);

  const hasEligibleMemberInstantPromo = useMemo(() => {
    if (isRewashJob || isPaidJob || isJobAutoPromoDismissed) return false;
    if (!selectedProfileCustomer?.isMember) return false;
    if (dialogCart.length === 0) return false;
    const nowBkkStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    const pickupDateStr = pickupScheduledTime ? pickupScheduledTime.slice(0, 10) : nowBkkStr;
    for (const c of promoCampaigns) {
      if (!c.enabled) continue;
      if (c.campaignMode !== "INSTANT_DISCOUNT" && !c.instantRule) continue;
      const rule = c.instantRule;
      if (!rule || !rule.promoCode) continue;
      const startStr = (c.startDate || "").slice(0, 10);
      const endStr = (c.endDate || "").slice(0, 10);
      const isDateActive =
        (startStr && endStr && nowBkkStr >= startStr && nowBkkStr <= endStr) ||
        (startStr && endStr && pickupDateStr >= startStr && pickupDateStr <= endStr);
      if (!isDateActive) continue;
      if (c.conditions?.excludeMember || c.conditions?.allowMember === false) continue;
      const calc = calculateInstantCampaignDiscount(dialogCart, c);
      if (calc.meetsMinQuantity && calc.discountAmount > 0) return true;
    }
    return false;
  }, [isRewashJob, isPaidJob, isJobAutoPromoDismissed, selectedProfileCustomer?.isMember, dialogCart, pickupScheduledTime, promoCampaigns]);

  const forceMemberPaymentDialog = useMemo(() => {
    if (hasEligibleMemberInstantPromo) return false;
    if (isRewashJob) return false;
    if (isMemberWalletDisallowedByPromo) return false;
    if (!selectedProfileCustomer?.isMember) return false;
    return dialogCart.some(item => 
      item.category !== "PACKAGE" && 
      item.id !== "topup-member-item" && 
      item.id !== "delivery-pickup-service-item" && 
      item.id !== "delivery-only-service-item"
    );
  }, [selectedProfileCustomer, dialogCart, isRewashJob, isMemberWalletDisallowedByPromo, hasEligibleMemberInstantPromo]);

  useEffect(() => {
    if (isMemberWalletDisallowedByPromo && !isPaidJob) {
      if (paymentChannel === "Deduct Member") {
        setPaymentChannel("");
      }
      if (splitPayments.some((sp) => sp.channel === "Deduct Member")) {
        setSplitPayments((prev) => prev.filter((sp) => sp.channel !== "Deduct Member"));
      }
    }
  }, [isMemberWalletDisallowedByPromo, isPaidJob]);

  const currentLaundryPrice = useMemo(() => {
    if (isRewashJob) return 0;
    if (isPosEnabled && dialogCart.length > 0) {
      return dialogCart.reduce((sum, item) => sum + safeCeil((item.price || 0) * (item.quantity || 0)), 0);
    }
    return safeCeil(laundryPrice || 0);
  }, [dialogCart, laundryPrice, isPosEnabled, isRewashJob]);

  const currentExpressEligiblePrice = useMemo(() => {
    if (isRewashJob) return 0;
    if (isPosEnabled && dialogCart.length > 0) {
      return computeExpressEligibleSubtotal(dialogCart);
    }
    return safeCeil(laundryPrice || 0);
  }, [dialogCart, laundryPrice, isPosEnabled, isRewashJob]);


  const isExpressPriceIncludedForDialog = useCallback(
    (overrideItems?: any[], overrideJob?: any) => {
      const targetJob = overrideJob ?? activeJob;
      return isExpressIncludedInItemPrice({
        brand:
          (targetJob as any)?.brand ||
          (!editingJobId ? (selectedProfileCustomer as any)?.brand : null),
        items: overrideItems ?? dialogCart,
        adminNotesJson: targetJob?.adminNotesJson,
      });
    },
    [activeJob, editingJobId, selectedProfileCustomer, dialogCart]
  );

  const resolveDialogExpressRate = useCallback(
    (speedVal: string = serviceSpeed, overrideItems?: any[], overrideJob?: any) => {
      if (isExpressPriceIncludedForDialog(overrideItems, overrideJob)) return 0;
      return speedVal === "express_50" ? 0.5 : speedVal === "express_100" ? 1 : 0;
    },
    [isExpressPriceIncludedForDialog, serviceSpeed]
  );

  const dialogDiscountAmount = useMemo(() => {
    // Discount applies after express surcharge is added
    const expressRate = resolveDialogExpressRate();
    const surcharge = expressRate > 0 ? safeCeil(currentExpressEligiblePrice * expressRate) : 0;
    return (currentLaundryPrice + surcharge) * (dialogDiscountPercent / 100);
  }, [currentLaundryPrice, currentExpressEligiblePrice, dialogDiscountPercent, resolveDialogExpressRate]);

  // Dynamic promo discount calculation: supports Instant Service Campaigns, DELIVERY, category-specific (SHOES, LINENS, etc.), and ALL
  const promoDiscountAmount = useMemo(() => {
    if (!appliedPromo) return 0;

    // Instant Service Campaign dynamic calculation (e.g., WIF120 -> 120 THB/Kg for WASH/IRON >= 4 Kg)
    const matchedInstantRule = appliedPromo.instantRule || promoCampaigns.find(
      (c) => (c.campaignMode === "INSTANT_DISCOUNT" || c.instantRule) &&
        (c.instantRule?.promoCode || "").toUpperCase() === appliedPromo.code.toUpperCase()
    )?.instantRule;

    if (matchedInstantRule && dialogCart.length > 0 && !isPaidJob) {
      const calc = calculateInstantCampaignDiscount(dialogCart, {
        instantRule: matchedInstantRule,
      } as any);
      return calc.meetsMinQuantity ? calc.discountAmount : 0;
    }

    if (appliedPromo.discountTarget === "DELIVERY" || appliedPromo.discountType === "FREE_DELIVERY") {
      let d = 0;
      if (appliedPromo.discountType === "PERCENTAGE") {
        d = (fee * appliedPromo.discountValue) / 100;
      } else {
        d = appliedPromo.discountValue > 0 ? Math.min(appliedPromo.discountValue, fee) : fee;
      }
      if (appliedPromo.maxDiscount != null && appliedPromo.maxDiscount > 0) {
        d = Math.min(d, appliedPromo.maxDiscount);
      }
      return Math.max(0, Math.min(d, fee));
    }
    const targetCat = appliedPromo.applicableCategory || (appliedPromo.discountTarget !== "ALL" && appliedPromo.discountTarget !== "DELIVERY" ? appliedPromo.discountTarget : null);
    if (targetCat && targetCat !== "ALL") {
      const catSubtotal = dialogCart
        .filter(it => isItemMatchingCategory(it, targetCat))
        .reduce((sum, it) => sum + ((Number(it.price) || 0) * (Number(it.quantity) || 1)), 0);
      if (catSubtotal <= 0) return 0;
      if (appliedPromo.discountType === "PERCENTAGE") {
        let val = (catSubtotal * appliedPromo.discountValue) / 100;
        if (appliedPromo.maxDiscount != null && appliedPromo.maxDiscount > 0) val = Math.min(val, appliedPromo.maxDiscount);
        return Math.max(0, Math.min(val, catSubtotal));
      }
      return Math.max(0, Math.min(appliedPromo.discountValue, catSubtotal));
    }
    const expressRate = resolveDialogExpressRate();
    const surcharge = expressRate > 0 ? safeCeil(currentExpressEligiblePrice * expressRate) : 0;
    const base = Math.max(0, currentLaundryPrice + surcharge);
    if (appliedPromo.discountType === "PERCENTAGE") {
      let val = (base * appliedPromo.discountValue) / 100;
      if (appliedPromo.maxDiscount != null && appliedPromo.maxDiscount > 0) val = Math.min(val, appliedPromo.maxDiscount);
      return Math.max(0, Math.min(val, base));
    }
    return Math.max(0, Math.min(appliedPromo.discountValue, base));
  }, [appliedPromo, fee, dialogCart, currentLaundryPrice, currentExpressEligiblePrice, promoCampaigns, isPaidJob, resolveDialogExpressRate]);

  const dialogVatAmount = useMemo(() => {
    if (dialogVatType === "none" || dialogVatRate <= 0) return 0;
    const expressRate = resolveDialogExpressRate();
    const surcharge = expressRate > 0 ? safeCeil(currentExpressEligiblePrice * expressRate) : 0;
    const promoDisc = promoDiscountAmount;
    // VAT base = (subtotal + surcharge) - % discount - promo discount + fee
    const baseForVat = currentLaundryPrice + surcharge - dialogDiscountAmount - promoDisc + fee;
    if (dialogVatType === "inclusive") {
      return baseForVat * (dialogVatRate / (100 + dialogVatRate));
    } else {
      return baseForVat * (dialogVatRate / 100);
    }
  }, [dialogVatType, dialogVatRate, currentLaundryPrice, currentExpressEligiblePrice, dialogDiscountAmount, fee, promoDiscountAmount, resolveDialogExpressRate]);

  const dialogTotal = useMemo(() => {
    const expressRate = resolveDialogExpressRate();
    const surcharge = expressRate > 0 ? safeCeil(currentExpressEligiblePrice * expressRate) : 0;
    const promoDisc = promoDiscountAmount;
    // Formula: (subtotal + surcharge) - % discount - promo discount + fee + VAT
    const baseTotal = currentLaundryPrice + surcharge - dialogDiscountAmount - promoDisc + fee;
    const vat = dialogVatType === "exclusive" ? (baseTotal * (dialogVatRate / 100)) : 0;
    return roundGrandTotal(Math.max(0, baseTotal + vat), dialogVatType);
  }, [currentLaundryPrice, currentExpressEligiblePrice, dialogDiscountAmount, fee, dialogVatType, dialogVatRate, promoDiscountAmount, resolveDialogExpressRate]);


  const activePaymentChannels = useMemo(() => {
    const channels = getActivePaymentChannels(systemSettings, !!selectedProfileCustomer?.isMember);
    if (false && isMemberWalletDisallowedByPromo) {
      return channels.filter((c) => c.name !== "Deduct Member");
    }
    return channels;
  }, [systemSettings, selectedProfileCustomer?.isMember, isMemberWalletDisallowedByPromo]);

  const splitMemberDeductAmt = useMemo(() => {
    if (paymentChannel !== "Split Payment" || splitPayments.length < 2) return 0;
    return splitPayments
      .filter((s) => s.channel === "Deduct Member")
      .reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
  }, [paymentChannel, splitPayments]);

  const isSplitAmountInvalid = useMemo(() => {
    if (paymentChannel !== "Split Payment") return false;
    if (splitPayments.length < 2) return true;
    const splitTotal = Math.round(splitPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0) * 100) / 100;
    return Math.abs(splitTotal - Math.round(dialogTotal * 100) / 100) > 0.01;
  }, [paymentChannel, splitPayments, dialogTotal]);

  const isCustomerWalletExpired = isWalletExpired(selectedProfileCustomer);
  const isWalletInsufficient = !isPaidJob && (
    (paymentChannel === "Deduct Member" && ((selectedProfileCustomer?.creditBalance || 0) < dialogTotal)) ||
    (paymentChannel === "Split Payment" && splitMemberDeductAmt > 0 && ((selectedProfileCustomer?.creditBalance || 0) < splitMemberDeductAmt))
  );
  const isWalletBlocked = !isPaidJob && (
    (paymentChannel === "Deduct Member" && (isWalletInsufficient || isCustomerWalletExpired)) ||
    (paymentChannel === "Split Payment" && splitMemberDeductAmt > 0 && (isWalletInsufficient || isCustomerWalletExpired))
  );

  const isDialogCashChannel = useMemo(() => {
    if (isPaidJob || isRewashJob) return false;
    if (paymentChannel === "Split Payment") {
      return splitPayments.some((sp) => (sp.channel || "").toLowerCase().includes("cash"));
    }
    return Boolean(paymentChannel && paymentChannel.toLowerCase().includes("cash"));
  }, [isPaidJob, isRewashJob, paymentChannel, splitPayments]);

  const dialogCashTargetAmount = useMemo(() => {
    if (!isDialogCashChannel) return 0;
    if (paymentChannel === "Split Payment") {
      return Math.round(
        splitPayments
          .filter((sp) => (sp.channel || "").toLowerCase().includes("cash"))
          .reduce((s, sp) => s + (Number(sp.amount) || 0), 0) * 100
      ) / 100;
    }
    const existingJobObj = editingJobId ? activeJob : null;
    const existingPaid = existingJobObj ? getJobPaymentBreakdown(existingJobObj).totalPaid : 0;
    return Math.max(0, Math.round((dialogTotal - existingPaid) * 100) / 100);
  }, [isDialogCashChannel, paymentChannel, splitPayments, dialogTotal, editingJobId, activeJob]);

  const parsedDialogCashReceived = useMemo(() => {
    if (!dialogReceivedCash || !dialogReceivedCash.trim()) return NaN;
    return parseFloat(dialogReceivedCash);
  }, [dialogReceivedCash]);

  const isDialogCashInsufficient = Boolean(
    isDialogCashChannel &&
    dialogCashTargetAmount > 0 &&
    dialogReceivedCash.trim() !== "" &&
    (isNaN(parsedDialogCashReceived) || parsedDialogCashReceived < dialogCashTargetAmount - 0.01)
  );

  const paidJobCashInfo = useMemo(() => {
    if (!editingJobId) return null;
    const j = activeJob;
    if (!j?.adminNotesJson) return null;
    try {
      const parsed = JSON.parse(j.adminNotesJson);
      if (parsed && Array.isArray(parsed.payments)) {
        const cashEntry = [...parsed.payments].reverse().find(
          (p: any) =>
            p &&
            ((p.method || "").toLowerCase() === "cash" || (p.channel || "").toLowerCase().includes("cash")) &&
            p.received != null &&
            Number(p.received) > 0
        );
        if (cashEntry) {
          return {
            amount: Number(cashEntry.amount) || 0,
            received: Number(cashEntry.received) || 0,
            change: Number(cashEntry.change) || 0,
          };
        }
      }
    } catch {}
    return null;
  }, [editingJobId, jobs]);

  useEffect(() => {
    if (isWalletBlocked && !isPaidJob) {
      if (paymentMethod === 'paid') setPaymentMethod('unpaid');
      if (shopPaymentMethod === 'paid') setShopPaymentMethod('unpaid');
    }
  }, [isWalletBlocked, isPaidJob, paymentMethod, shopPaymentMethod]);


  useEffect(() => {
    if (forceMemberPaymentDialog) {
      // Auto-select "Deduct Member" as payment channel for Member customers
      // But do NOT auto-set isPaid=true — user must confirm by pressing Paid themselves
      setPaymentChannel("Deduct Member");
    } else if (hasDialogNonPackageItems && !appliedPromo && !isMemberWalletDisallowedByPromo && !paymentChannel) {
      setPaymentChannel("Deduct Member");
    }
  }, [forceMemberPaymentDialog, hasDialogNonPackageItems, appliedPromo, isMemberWalletDisallowedByPromo]);


  useEffect(() => {
    // Only apply global or customer VAT settings when NOT editing an existing job.
    // When editing a job, VAT is already restored from job.remark in handleEditFullJob.
    if (editingJobId) return;
    const rate = parseFloat(systemSettings?.vatRate || "7") || 7;
    setDialogVatRate(rate);

    if (selectedProfileCustomer?.vatType && selectedProfileCustomer.vatType !== "default") {
      setDialogVatType(selectedProfileCustomer.vatType as any);
      if (selectedProfileCustomer.vatType === "exclusive") {
        toast.info(currentLanguage === "en" ? `Customer contract: Exclude VAT (+${rate}%)` : `ลูกค้ามีข้อตกลง: แยกภาษีมูลค่าเพิ่ม (+${rate}%)`);
      } else if (selectedProfileCustomer.vatType === "inclusive") {
        toast.info(currentLanguage === "en" ? `Customer contract: Include VAT (${rate}%)` : `ลูกค้ามีข้อตกลง: รวมภาษีมูลค่าเพิ่ม (${rate}%)`);
      } else if (selectedProfileCustomer.vatType === "none") {
        toast.info(currentLanguage === "en" ? "Customer contract: No VAT" : "ลูกค้ามีข้อตกลง: ไม่คิดภาษีมูลค่าเพิ่ม");
      }
    } else if (systemSettings?.vatType) {
      setDialogVatType(systemSettings.vatType as any);
    } else {
      setDialogVatType("none");
    }

    if (!isRewashJob) {
      const isSelectedCorp = Boolean(
        selectedProfileCustomer?.isCorporate || selectedProfileCustomer?.tier === "corporate"
      );
      if (isSelectedCorp && selectedProfileCustomer?.isFreeDelivery) {
        setIsFreeDelivery(true);
        toast.info(currentLanguage === "en" ? "Corporate contract: Free Delivery applied" : "ลูกค้าองค์กร: ติ๊ก Free Delivery ให้อัตโนมัติแล้ว");
      } else {
        setIsFreeDelivery(false);
        if (
          !editingJobId &&
          isSelectedCorp &&
          selectedProfileCustomer?.corporateDeliveryFee != null &&
          !Number.isNaN(Number(selectedProfileCustomer.corporateDeliveryFee)) &&
          Number(selectedProfileCustomer.corporateDeliveryFee) >= 0
        ) {
          toast.info(
            currentLanguage === "en"
              ? `Corporate contract: Fixed delivery fee ฿${Number(selectedProfileCustomer.corporateDeliveryFee).toLocaleString()} applied`
              : `ลูกค้าองค์กร: ใช้ค่ารับ-ส่งแบบ Fix ฿${Number(selectedProfileCustomer.corporateDeliveryFee).toLocaleString()} อัตโนมัติ`
          );
        }
      }
    }
  }, [systemSettings?.vatType, systemSettings?.vatRate, selectedProfileCustomer?.id, selectedProfileCustomer?.vatType, selectedProfileCustomer?.isCorporate, selectedProfileCustomer?.tier, selectedProfileCustomer?.isFreeDelivery, selectedProfileCustomer?.corporateDeliveryFee, editingJobId, isRewashJob, currentLanguage]);

  const [showAllStoreServicesInDialog, setShowAllStoreServicesInDialog] = useState(false);

  // Corporate B2B contract detection for Create/Edit Job dialog
  const activeDialogCorpPriceList = useMemo(() => {
    const targetPlId = customerPriceListId || selectedProfileCustomer?.priceListId;
    if (!targetPlId) return null;
    const pl = priceLists.find(p => p.id === targetPlId);
    if (pl && (pl.isCorporate || (pl.customItems && pl.customItems.length > 0)) && pl.customItems && pl.customItems.length > 0) {
      return pl;
    }
    return null;
  }, [customerPriceListId, selectedProfileCustomer?.priceListId, priceLists]);

  const dialogCorporateServices = useMemo<ServiceItem[]>(() => {
    if (!activeDialogCorpPriceList?.customItems) return [];
    return activeDialogCorpPriceList.customItems.map(item => ({
      id: item.id,
      name: item.name,
      nameEn: item.nameEn || item.name,
      price: item.price,
      memberPrice: item.price,
      category: item.category || "B2B",
      unit: item.unit || "ชิ้น",
      isActive: true,
    }));
  }, [activeDialogCorpPriceList]);

  const dialogActiveServices = useMemo(() => {
    if (activeDialogCorpPriceList && !showAllStoreServicesInDialog) {
      return dialogCorporateServices;
    }
    return services;
  }, [activeDialogCorpPriceList, showAllStoreServicesInDialog, dialogCorporateServices, services]);

  // Reset dialog contract toggle and category when customer switches
  useEffect(() => {
    setShowAllStoreServicesInDialog(false);
    setDialogSelectedCategory(null);
  }, [selectedProfileCustomer?.id, customerPriceListId]);

  // Auto-recalculate dialogCart prices when selected customer or price list changes
  useEffect(() => {
    if (editingJobId) return; // Do not overwrite existing job custom prices when editing
    setDialogCart(prev => {
      if (prev.length === 0) return prev;
      let hasChanges = false;
      const updated = prev.map(item => {
        if (item.category === "PACKAGE" || item.id === "other" || (item as any).isCustomPrice || (item.basePrice !== undefined && item.price !== item.basePrice)) return item;
        const svc = services.find(s => s.id === item.id) || dialogCorporateServices.find(s => s.id === item.id);
        if (!svc) return item;
        const newPrice = getServicePrice(svc, selectedProfileCustomer, customerPriceListId);
        if (newPrice !== item.price) {
          hasChanges = true;
          return { ...item, price: newPrice, basePrice: newPrice };
        }
        return item;
      });
      const totalSum = updated.reduce((acc, it) => acc + Math.ceil((it.price || 0) * (it.quantity || 0)), 0);
      setLaundryPrice(totalSum);

      return updated;
    });
  }, [selectedProfileCustomer, customerPriceListId, services, dialogCorporateServices, getServicePrice, editingJobId]);

  const activeShop = useMemo(() => {
    return shopLocations[selectedStoreIndex] || shopLocations[0];
  }, [shopLocations, selectedStoreIndex]);

  // Derived category list (excluding PACKAGE since top-up has its own dialog)
  const categories = useMemo(() => {
    const sourceServices = (activeDialogCorpPriceList && !showAllStoreServicesInDialog) ? dialogCorporateServices : services;
    const activeServices = sourceServices.filter(s => s.isActive !== false && s.category !== 'PACKAGE');
    return Array.from(new Set(activeServices.map(s => s.category).filter(Boolean))).sort((a, b) =>
      String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true })
    );
  }, [services, dialogCorporateServices, activeDialogCorpPriceList, showAllStoreServicesInDialog]);

  const visibleCategories = useMemo(() => {
    return categories.filter(cat => cat !== 'PACKAGE');
  }, [categories]);

  const serviceItemImages = useMemo<Record<string, string>>(() => {
    try {
      const raw = systemSettings?.service_item_images;
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }, [systemSettings?.service_item_images]);

  const categoryReferenceImages = useMemo<Record<string, string[]>>(() => {
    try {
      const raw = systemSettings?.service_category_reference_images;
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }, [systemSettings?.service_category_reference_images]);

  const [isEditingRefImages, setIsEditingRefImages] = useState(false);
  const [zoomedRefImage, setZoomedRefImage] = useState<{ url: string; label: string } | null>(null);

  // Merged Customer Past Transactions (DB + in-memory store) — computed ONLY when dialog is open
  const customerPastJobs = useMemo<any[]>(() => {
    if (!dialogOpen) return [];
    const targetId = selectedProfileCustomer?.id || (editingJobId && activeJob?.customerId);
    const targetPhone = (deferredCustomerPhone || selectedProfileCustomer?.phone || activeJob?.customerPhone || "").trim();
    const targetName = (deferredCustomerName || selectedProfileCustomer?.name || activeJob?.customerName || "").trim();
    const cleanTargetPhone = targetPhone.replace(/\D/g, "");

    if (!targetId && cleanTargetPhone.length < 8 && !targetName) return [];

    const jobMap: Record<string, any> = {};

    // 1. Add DB-fetched customer jobs
    dbCustomerJobs.forEach((j: any) => {
      if (editingJobId && j.id === editingJobId) return;
      jobMap[j.id] = j;
    });

    // 2. Add in-memory store jobs (fresher or uncommitted)
    const targetNameLower = targetName.length > 2 ? targetName.toLowerCase() : "";
    for (let i = 0; i < jobs.length; i++) {
      const j: any = jobs[i];
      if (editingJobId && j.id === editingJobId) continue;
      let matched = false;
      if (targetId && j.customerId && j.customerId === targetId) {
        matched = true;
      } else if (cleanTargetPhone.length >= 8 && j.customerPhone) {
        const cleanJ = j.customerPhone.replace(/\D/g, "");
        if (cleanJ === cleanTargetPhone || (cleanJ.length >= 8 && cleanTargetPhone.endsWith(cleanJ)) || (cleanTargetPhone.length >= 8 && cleanJ.endsWith(cleanTargetPhone))) {
          matched = true;
        }
      } else if (targetNameLower && j.customerName && j.customerName.trim().toLowerCase() === targetNameLower) {
        matched = true;
      }
      if (matched) {
        jobMap[j.id] = j;
      }
    }

    return (Object.values(jobMap) as any[]).sort((a: any, b: any) => {
      const timeA = new Date(a.createdAt || a.scheduledAt || a.date || 0).getTime();
      const timeB = new Date(b.createdAt || b.scheduledAt || b.date || 0).getTime();
      return timeB - timeA;
    });
  }, [dialogOpen, dbCustomerJobs, jobs, editingJobId, activeJob, selectedProfileCustomer, deferredCustomerPhone, deferredCustomerName]);

  const currentPastJob: any = customerPastJobs[pastJobIndex] || customerPastJobs[0] || null;

  const pastItems = useMemo(() => {
    if (!currentPastJob) return [];
    if (Array.isArray(currentPastJob.items) && currentPastJob.items.length > 0) {
      return currentPastJob.items;
    }
    if (currentPastJob.itemsJson) {
      try {
        const parsed = JSON.parse(currentPastJob.itemsJson);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        return [];
      }
    }
    return [];
  }, [currentPastJob]);

  const handleCopyPastItems = (itemsToCopy: any[], pastJob: any) => {
    if (isPaidJob || isCartLocked) {
      toast.error(currentLanguage === "en" ? "Cannot modify items on a paid/locked order" : "ไม่สามารถแก้ไขรายการของออเดอร์ที่ชำระเงินแล้ว");
      return;
    }
    if (!itemsToCopy || itemsToCopy.length === 0) {
      toast.error(currentLanguage === "en" ? "No items found in this past transaction" : "ไม่พบรายการสินค้าในประวัติคำสั่งนี้");
      return;
    }

    const mappedNewItems: any[] = itemsToCopy.map((pi: any, idx: number) => {
      const catalogItem = services.find(si => 
        (pi.serviceId && si.id === pi.serviceId) ||
        (si.name && pi.name && si.name.trim().toLowerCase() === pi.name.trim().toLowerCase())
      ) || dialogCorporateServices.find(si => 
        (pi.serviceId && si.id === pi.serviceId) ||
        (si.name && pi.name && si.name.trim().toLowerCase() === pi.name.trim().toLowerCase())
      );

      const price = typeof pi.price === 'number' ? pi.price : (catalogItem ? getServicePrice(catalogItem, selectedProfileCustomer, customerPriceListId) : 0);
      const quantity = typeof pi.quantity === 'number' && pi.quantity > 0 ? pi.quantity : 1;

      return {
        id: catalogItem?.id || pi.serviceId || `copied-${Date.now()}-${idx}`,
        name: pi.name || catalogItem?.name || "Laundry Item",
        price,
        quantity,
        unit: pi.unit || catalogItem?.unit || "piece",
        category: pi.category || catalogItem?.category || "Wash & Fold",
        basePrice: catalogItem?.price || price,
      };
    });

    setDialogCart(mappedNewItems);
    const totalSum = mappedNewItems.reduce((acc, it) => acc + safeCeil((it.price || 0) * (it.quantity || 0)), 0);
    setLaundryPrice(totalSum);

    if (pastJob.serviceSpeed && (pastJob.serviceSpeed === "standard" || pastJob.serviceSpeed === "express_50" || pastJob.serviceSpeed === "express_100")) {
      handleServiceOrSpeedChange(serviceType, pastJob.serviceSpeed as any, serviceWeight);
    }

    toast.success(
      currentLanguage === "en" 
        ? `Copied ${mappedNewItems.length} items from past order #${formatJobDisplayId(pastJob.id)}` 
        : `คัดลอก ${mappedNewItems.length} รายการจากออเดอร์ #${formatJobDisplayId(pastJob.id)} สำเร็จ`
    );
  };
  // Clean up isNew flags when the Edit Job dialog closes without saving
  useEffect(() => {
    if (!dialogOpen && editingJobId && !showReceipt && !isSubmitting) {
      const stripNewNotes = async () => {
        const currentJob = jobs.find(j => j.id === editingJobId);
        if (currentJob && currentJob.adminNotesJson) {
          try {
            const parsed = JSON.parse(currentJob.adminNotesJson);
            let notesArr: any[] = [];
            const isObj = Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed));

            if (Array.isArray(parsed)) {
              notesArr = parsed;
            } else if (isObj && Array.isArray(parsed.notes)) {
              notesArr = parsed.notes;
            }

            // Only update if at least one note actually had the temporary `isNew` flag
            const hasNewFlag = notesArr.some((n: any) => Boolean(n && n.isNew));
            if (!hasNewFlag) return;

            const cleaned = notesArr.map((n: any) => {
              const { isNew, ...rest } = n;
              return rest;
            });

            const updatedJson = isObj
              ? JSON.stringify({ ...parsed, notes: cleaned })
              : JSON.stringify(cleaned);

            if (currentJob.adminNotesJson !== updatedJson) {
              await jobStore.updateJobDetails(editingJobId, { 
                adminNotesJson: updatedJson,
                actorId: user?.id,
                actorName: user?.name || user?.email,
                actorRole: user?.role
              });
              refreshDb();
            }
          } catch {}
        }
      };

      stripNewNotes();
      editingJobIdRef.current = null;
      setEditingJobId(null);
      setAdminLogs([]);
    }
  }, [dialogOpen, editingJobId, jobs, showReceipt, isSubmitting]);


  const resetDialogStates = () => {
    setPickupLoc("");
    setPickupRoom("");
    setDeliveryLoc("");
    setDeliveryRoom("");
    setDifferentDeliveryAddress(false);
    setIsDeliveryDirty(false);
    setIsFreeDelivery(false);
    setIsRewashJob(false);
    setRewashFromJobId(null);
    setNoRiderCommission(false);
    setIsStuck(false);
    setPickupScheduledTime(format(roundToNearest30(new Date()), "yyyy-MM-dd'T'HH:mm"));
    setDeliveryScheduledTime(format(roundToNearest30(new Date(Date.now() + 86400000)), "yyyy-MM-dd'T'HH:mm"));
    setPaymentMethod("unpaid");
    setShopPaymentMethod("unpaid");
    setPaymentChannel("");
    setSelectedProfileCustomer(null);
    setCustomerName("");
    setCustomerPhone("");
    setPickupRiderId("");
    setDeliveryRiderId("");
    setPickupThirdParty(emptyThirdPartyLeg);
    setDeliveryThirdParty(emptyThirdPartyLeg);
    setBagImageUrls([]);
    setBillImageUrls([]);
    setPickupProofImageUrls([]);
    setDeliveryProofImageUrls([]);
    setOrigBagImageUrls([]);
    setOrigBillImageUrls([]);
    setOrigPickupProofImageUrls([]);
    setOrigDeliveryProofImageUrls([]);
    setServiceType("wash_fold");
    setLaundryTypes([]);
    setServiceSpeed("standard");
    setSelectedVIPLabel("");
    setSelectedMemberLabel("");
    setSelectedMemberId("");
    setBillNo("");
    setIsTaxInvoiceRequested(false);
    setAdminNote("");
    setAdminNoteInput("");
    setShowAdminNote(false);
    editingJobIdRef.current = null;
    setEditingJobId(null);
    setNoteLogsModalOpen(false);
    setPreviewAdminNoteImage(null);
    setShowJobLogs(false);
    setPromoCodeInput("");
    setAppliedPromo(null);
    setPromoError(null);
    setUserDismissedPromo(false);
    setShowDialogDiscount(false);
    setDialogDiscountPercent(0);
    setDbCustomerJobs([]);
    setPastJobIndex(0);
    prevProfileCustIdRef.current = null;
    pendingSocialPrefillRef.current = null;
    setDialogContactChannel(null);
    setDialogLineProfileId("");
    setDialogWhatsappId("");
  };

  const resetDialogForm = () => {
    originalJobRef.current = null;
    editingJobIdRef.current = null;
    setEditingJobId(null);
    prevProfileCustIdRef.current = null;
    pendingSocialPrefillRef.current = null;
    setDialogContactChannel(null);
    setDialogLineProfileId("");
    setDialogWhatsappId("");
    setBagImageUrls([]);
    setBillImageUrls([]);
    setPickupProofImageUrls([]);
    setDeliveryProofImageUrls([]);
    setOrigBagImageUrls([]);
    setOrigBillImageUrls([]);
    setOrigPickupProofImageUrls([]);
    setOrigDeliveryProofImageUrls([]);
    setReviewingWalletTx(null);
    setBillNo("");
    setIsTaxInvoiceRequested(false);
    setDialogSelectedCategory(null);
    setDialogCart([]);

    setProformaReceiptNumber(null);
    setPaymentChannel("");
    setSplitPayments([]);
    setShowSplitPaymentDialog(false);
    setPaymentMethod("unpaid");
    setShopPaymentMethod("unpaid");
    setSelectedProfileCustomer(null);
    setCustomerName("");
    setCustomerPhone("");
    setProformaRevision(null);
    setLastProformaCartHash(null);
    setProformaPressedSinceLastEdit(false);
    setIsDraftPreview(false);
    setDraftCreatedAt(new Date());
    setShowReceipt(false);
    setShowJobLogs(false);
    setIsDetailLoading(false);
    setEditingSubStatus(null);
    setCustomerName("");
    setDbCustomerJobs([]);
    setPastJobIndex(0);
    setCustomerPhone("");
    setCustomerSearchQuery("");
    setSelectedProfileCustomer(null);
    setCustomerPriceListId(null);
    setPickupLoc("");
    setPickupRoom("");
    setPickupCoords(null);
    setDeliveryLoc("");
    setDeliveryRoom("");
    setDeliveryCoords(null);
    setDifferentDeliveryAddress(false);
    if (canCreatePickupOrder) {
      setIsPickup(true);
      setIsDelivery(true);
      setIsWalkIn(false);
    } else {
      setIsPickup(false);
      setIsDelivery(false);
      setIsWalkIn(true);
    }
    const userBranchIdx = effectiveDefaultBranchId
      ? shopLocations.findIndex((s) => s.id === effectiveDefaultBranchId)
      : 0;
    setSelectedStoreIndex(userBranchIdx >= 0 ? userBranchIdx : 0);
    const firstWash = washServices.length > 0 ? washServices[0].id : "";
    setServiceSpeed("standard");
    setDeliveryScheduledTime("");
    setPaymentMethod("unpaid");
    setPaymentChannel("");
    setCashPlaced(false);
    setDialogReceivedCash("");
    setServiceType("wash_fold");
    setServiceWeight(2);
    setLaundryTypes([]); // H3 Fix: clear laundryTypes to prevent data bleeding from previous Edit Job
    setOtherClothingName("");
    setClothingItems({
      polo: { selected: false, quantity: 1 },
      tshirt: { selected: false, quantity: 1 },
      pants: { selected: false, quantity: 1 },
      dress: { selected: false, quantity: 1 },
      bedsheet: { selected: false, quantity: 1 },
      other: { selected: false, quantity: 1 },
    });
    if (firstWash) {
      handleServiceOrSpeedChange(firstWash, "standard", 2, null);
    } else {
      setLaundryPrice(0);
    }
    setDialogDiscountPercent(0);
    setShowDialogDiscount(false);
    setPromoCodeInput("");
    setAppliedPromo(null);
    setPromoError(null);
    setUserDismissedPromo(false);
    const defaultVatType = (systemSettings?.vatType as any) || "none";
    const defaultVatRate = parseFloat(systemSettings?.vatRate || "7") || 7;
    setDialogVatType(defaultVatType);
    setDialogVatRate(defaultVatRate);
    setEditingFeeLock(null);
    setSelectedVIPLabel("");
    setSelectedMemberLabel("");
    setSelectedMemberId("");
    setAdminNote("");
    setBagImageUrls([]);
    setBillImageUrls([]);
    setPickupProofImageUrls([]);
    setDeliveryProofImageUrls([]);
    setOrigBagImageUrls([]);
    setOrigBillImageUrls([]);
    setOrigPickupProofImageUrls([]);
    setOrigDeliveryProofImageUrls([]);
    setIsPickupLobby(true);
    setIsPickupMeet(false);
    setIsDeliveryLobby(true);
    setIsDeliveryMeet(false);
    setHasHanger(false);
    setHangerCount(0);
    setHasFolded(false);
    setFoldedCount(0);
    setProcessingBranchId("");
    setIsFreeDelivery(false);
    setIsRewashJob(false);
    setRewashFromJobId(null);
    setNoRiderCommission(false);
    setAdminNote("");
    setAdminLogs([]);
    setAdminNoteInput("");
    setNoteLogsModalOpen(false);
    setPreviewAdminNoteImage(null);
    setPickupRiderId("");
    setDeliveryRiderId("");
    setPickupThirdParty(emptyThirdPartyLeg);
    setDeliveryThirdParty(emptyThirdPartyLeg);
    setPickupDist(0);
    setDeliveryDist(0);
    setIsStuck(false);
    setSaveError(null);
    draftJobRequestIdRef.current = typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `req-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    setPickupScheduledTime(format(roundToNearest30(new Date()), "yyyy-MM-dd'T'HH:mm"));
    setDeliveryScheduledTime(format(roundToNearest30(new Date(Date.now() + 86400000)), "yyyy-MM-dd'T'HH:mm"));
  };

  const handleCreateNewJob = () => {
    resetDialogForm();
    setDialogOpen(true);
  };

  const handleCreateOrderFromCalculator = (payload: CalculatorOrderPayload) => {
    const targetBranchIdx = payload.branchId ? shopLocations.findIndex(s => s.id === payload.branchId) : -1;
    const userBranchIdx = effectiveDefaultBranchId
      ? shopLocations.findIndex((s) => s.id === effectiveDefaultBranchId)
      : -1;
    const effectiveIdx =
      isManagerRole && userBranchIdx >= 0
        ? userBranchIdx
        : targetBranchIdx >= 0
        ? targetBranchIdx
        : userBranchIdx >= 0
        ? userBranchIdx
        : selectedStoreIndex;

    resetDialogForm();
    if (effectiveIdx >= 0) {
      setSelectedStoreIndex(effectiveIdx);
    }

    const c = payload.customer || null;
    if (c) {
      const resolvedPhones = resolveCustomerPhones({ customer: c });
      setCustomerName(c.name || payload.contactName || "");
      setCustomerPhone(resolvedPhones.primaryPhone || payload.contactPhone || c.phone || "");
      setSelectedProfileCustomer(c);

      const custRoomVal = (
        c.roomNo ||
        (c.secondaryAddress ? c.secondaryAddress.replace(/^Room\s*/i, "") : "") ||
        ""
      ).trim();
      setPickupRoom(custRoomVal);
      setDeliveryRoom(custRoomVal);

      if (c.isMember) {
        setSelectedMemberLabel("Member");
        setSelectedMemberId(c.memberId || "");
        setPaymentChannel("Deduct Member");
      } else {
        setSelectedMemberLabel("");
        setSelectedMemberId(c.memberId || "");
      }
      const resolvedSavedPl =
        !c.isMember && !c.isVIP && !c.isCorporate && c.priceListId === "PL-MP56NWKW"
          ? "regular"
          : c.priceListId || null;
      setCustomerPriceListId(resolvedSavedPl);
      handleServiceOrSpeedChange(serviceType, serviceSpeed, serviceWeight, resolvedSavedPl);

      if (c.remark && c.remark.trim() !== "") {
        handleAddAdminLog(`CRM Remark: ${c.remark}`, true);
      }
    } else {
      if (payload.contactName) setCustomerName(payload.contactName);
      if (payload.contactPhone) setCustomerPhone(payload.contactPhone);
    }

    const prefillLineId = isRealContactValue(payload.customerLineId)
      ? payload.customerLineId!.trim()
      : isRealContactValue(c?.lineId)
        ? c!.lineId!.trim()
        : "";
    const prefillWaId = isRealContactValue(payload.customerWhatsappId)
      ? payload.customerWhatsappId!.trim()
      : isRealContactValue(c?.whatsappId)
        ? c!.whatsappId!.trim()
        : c?.isWhatsapp && isRealContactValue(c?.phone)
          ? c!.phone!.trim()
          : "";
    const prefillChannel: "line" | "whatsapp" | null =
      payload.contactChannel === "line" || payload.contactChannel === "whatsapp"
        ? payload.contactChannel
        : prefillLineId
          ? "line"
          : c?.isWhatsapp || prefillWaId
            ? "whatsapp"
            : null;

    prevProfileCustIdRef.current = c?.id ?? null;
    pendingSocialPrefillRef.current =
      !c && (prefillChannel || prefillLineId || prefillWaId)
        ? { channel: prefillChannel, lineId: prefillLineId, waId: prefillWaId }
        : null;
    setDialogContactChannel(prefillChannel);
    setDialogLineProfileId(prefillLineId);
    setDialogWhatsappId(prefillWaId);

    const effectiveIsPickup = canCreatePickupOrder ? payload.isPickup : false;
    const effectiveIsDelivery = payload.isDelivery;
    const effectiveIsWalkIn = canCreatePickupOrder ? !payload.isPickup : true;
    const droppedPickupFromCalc = !canCreatePickupOrder && Boolean(payload.isPickup);

    setIsPickup(effectiveIsPickup);
    setIsDelivery(effectiveIsDelivery);
    setIsWalkIn(effectiveIsWalkIn);

    const fallbackCustAddr =
      c?.defaultAddress && c.defaultAddress.trim() !== "--" && c.defaultAddress.trim() !== "-"
        ? stripRoomSuffix(c.defaultAddress)
        : "";
    const fallbackCustCoords =
      c && isRealCustomerCoords(c.defaultCoords, c.defaultAddress) ? c.defaultCoords : null;

    const pName = payload.pickupLoc?.name || fallbackCustAddr || "";
    const dName = payload.deliveryLoc?.name || fallbackCustAddr || "";
    const pCoords = payload.pickupLoc?.coords || fallbackCustCoords || null;
    const dCoords = payload.deliveryLoc?.coords || fallbackCustCoords || null;

    setPickupLoc(effectiveIsPickup ? pName : "");
    setPickupCoords(effectiveIsPickup ? pCoords : null);
    setPickupDist(effectiveIsPickup ? (payload.pickupDist || 0) : 0);

    setDeliveryLoc(effectiveIsDelivery ? dName : "");
    setDeliveryCoords(effectiveIsDelivery ? dCoords : null);
    setDeliveryDist(effectiveIsDelivery ? (payload.deliveryDist || 0) : 0);

    setDifferentDeliveryAddress(Boolean(payload.isDeliveryDirty));
    setIsDeliveryDirty(Boolean(payload.isDeliveryDirty));
    const effectiveVip = Boolean(payload.isVip || c?.isVIP);
    setSelectedVIPLabel(effectiveVip ? "VIP" : "");
    const isCorpCust = Boolean(c?.isCorporate || c?.tier === "corporate");
    const hasCorpDeliveryRule =
      isCorpCust &&
      (Boolean(c?.isFreeDelivery) ||
        (c?.corporateDeliveryFee != null &&
          !Number.isNaN(Number(c.corporateDeliveryFee)) &&
          Number(c.corporateDeliveryFee) >= 0));
    setIsFreeDelivery(Boolean(isCorpCust && c?.isFreeDelivery));

    const hasAppliedLockedFee =
      !droppedPickupFromCalc &&
      !hasCorpDeliveryRule &&
      payload.lockedFee > 0 &&
      Boolean(payload.pickupLoc || payload.deliveryLoc);

    if (hasAppliedLockedFee) {
      setEditingFeeLock(payload.lockedFee);
    } else {
      if (hasCorpDeliveryRule) {
        setEditingFeeLock(null);
      }
      if (fallbackCustCoords && fallbackCustAddr) {
        updateClosestStoreAsync(fallbackCustCoords, fallbackCustAddr);
      }
    }

    setDialogOpen(true);
    toast.success(
      droppedPickupFromCalc
        ? currentLanguage === "en"
          ? `Order opened as Walk-In for ${c?.name || payload.contactName || "Customer"} (Pickup leg removed; delivery fee recalculated)`
          : `เปิดบิลเป็น Walk-In เรียบร้อยแล้ว (ตัดขา Pickup ออกและคำนวณค่าส่งใหม่เฉพาะขา Delivery)`
        : currentLanguage === "en"
        ? hasAppliedLockedFee
          ? `Order opened for ${c?.name || payload.contactName || "Customer"} with locked delivery fee ฿${payload.lockedFee}`
          : `Order opened for ${c?.name || payload.contactName || "Customer"}`
        : hasAppliedLockedFee
        ? `เปิดบิลพร้อมข้อมูลลูกค้าและล็อกค่ารับ-ส่ง ฿${payload.lockedFee} เรียบร้อยแล้ว`
        : `เปิดบิลพร้อมข้อมูลลูกค้าเรียบร้อยแล้ว`
    );
  };

  const handleToggleRewash = (nextVal: boolean) => {
    setIsRewashJob(nextVal);
    if (nextVal) {
      setNoRiderCommission(true);
      setIsFreeDelivery(true);
      setPaymentChannel("Rewash / No Charge");
      setPaymentMethod("paid");
      setShopPaymentMethod("paid");
      setSplitPayments([]);
      setAppliedPromo(null);
      setPromoCodeInput("");
      setPromoError(null);
      setShowDialogDiscount(false);
      setDialogDiscountPercent(0);
      setDialogCart(prev => prev.map(item => ({
        ...item,
        price: 0,
        isCustomPrice: true,
      })));
      setLaundryPrice(0);
    } else {
      setRewashFromJobId(null);
      setNoRiderCommission(false);
      setIsFreeDelivery(false);
      if (paymentChannel === "Rewash / No Charge") {
        setPaymentChannel("");
      }
      setPaymentMethod("unpaid");
      setShopPaymentMethod("unpaid");
      setDialogCart(prev => {
        const updated = prev.map(item => {
          const svc = services.find(s => s.id === item.id) || dialogCorporateServices.find(s => s.id === item.id);
          const restoredPrice = item.basePrice !== undefined && item.basePrice > 0
            ? item.basePrice
            : (svc ? getServicePrice(svc, selectedProfileCustomer, customerPriceListId) : 0);
          return {
            ...item,
            price: restoredPrice,
            basePrice: restoredPrice,
            isCustomPrice: false,
          };
        });
        const totalSum = updated.reduce((acc, it) => acc + safeCeil((it.price || 0) * (it.quantity || 0)), 0);
        setLaundryPrice(totalSum);
        return updated;
      });
    }
  };

  const handleStartRewashFromJob = (sourceJob: any) => {
    if (!sourceJob) return;
    const sourceDisplayId = formatJobDisplayId(sourceJob.id);
    const foundCustomer = findMatchingCustomer(customers, {
      customerId: sourceJob.customerId,
      customerName: sourceJob.customerName,
      customerPhone: sourceJob.customerPhone,
    }) || selectedProfileCustomer;

    const rawItems = Array.isArray(sourceJob.items) && sourceJob.items.length > 0
      ? sourceJob.items
      : (sourceJob.itemsJson ? (() => { try { return JSON.parse(sourceJob.itemsJson); } catch { return []; } })() : []);

    resetDialogForm();

    setSelectedProfileCustomer(foundCustomer || null);
    const resolvedPhones = resolveCustomerPhones({
      customerPhone: sourceJob.customerPhone,
      customer: foundCustomer,
    });
    setCustomerName(sourceJob.customerName || foundCustomer?.name || "");
    setCustomerPhone(resolvedPhones.primaryPhone || sourceJob.customerPhone || "");
    setSelectedVIPLabel(foundCustomer?.isVIP ? "VIP" : "");
    setSelectedMemberLabel(foundCustomer?.isMember ? "Member" : "");
    setSelectedMemberId(foundCustomer?.memberId || "");
    setCustomerPriceListId(foundCustomer?.priceListId || null);

    const targetDupBranchId =
      isManagerRole && effectiveDefaultBranchId
        ? effectiveDefaultBranchId
        : sourceJob.branchId;
    const branchIndex = shopLocations.findIndex((s) => s.id === targetDupBranchId);
    setSelectedStoreIndex(branchIndex >= 0 ? branchIndex : 0);

    const isPickupService = !!sourceJob.pickupLocation && !shopLocations.some(s => s.address === sourceJob.pickupLocation || s.name === sourceJob.pickupLocation || (sourceJob.pickupLocation && sourceJob.pickupLocation.includes("POS Counter")));
    const isDeliveryService = !!sourceJob.dropoffLocation && !shopLocations.some(s => s.address === sourceJob.dropoffLocation || s.name === sourceJob.dropoffLocation);
    const parseRoom = (loc: string) => {
      const match = loc.match(/^(.*?)(?:\s*\(Room\s*((?:[^()]|\([^)]*\))*)\))+$/i);
      if (match) return { base: match[1].trim(), room: (match[2] || "").trim() };
      return { base: loc, room: "" };
    };
    const custRoom = (foundCustomer?.roomNo || (foundCustomer?.secondaryAddress ? foundCustomer.secondaryAddress.replace(/^Room\s*/i, '') : '') || '').trim();
    const p = isPickupService ? parseRoom(sourceJob.pickupLocation || "") : { base: "", room: "" };
    const d = isDeliveryService ? parseRoom(sourceJob.dropoffLocation || "") : { base: "", room: "" };

    const cleanCustAddr = foundCustomer?.defaultAddress && foundCustomer.defaultAddress.trim() !== "--" && foundCustomer.defaultAddress.trim() !== "-" ? foundCustomer.defaultAddress : "";
    const hasSourceJobAddr = Boolean(p.base || d.base);
    const fallbackAddr = p.base || d.base || cleanCustAddr || "";
    const fallbackRoom = hasSourceJobAddr ? (p.room || d.room || "") : (custRoom || "");
    const fallbackCoords = sourceJob.pickupCoords || sourceJob.dropoffCoords || foundCustomer?.defaultCoords || null;

    const isWalkInSource = sourceJob.source === "pos" || sourceJob.type === "in_store";
    if (!canCreatePickupOrder) {
      setIsWalkIn(true);
      setIsPickup(false);
      setIsDelivery(isWalkInSource ? isDeliveryService : false);
      setPickupLoc("");
      setPickupRoom("");
      setPickupCoords(null);
      setPickupDist(0);
    } else {
      setIsWalkIn(isWalkInSource);
      setIsPickup(isWalkInSource ? false : (isPickupService || true));
      setIsDelivery(isWalkInSource ? isDeliveryService : (isDeliveryService || true));
      setPickupLoc(p.base || fallbackAddr);
      setPickupRoom(p.room || fallbackRoom);
      setPickupCoords(sourceJob.pickupCoords || fallbackCoords);
      setPickupDist(sourceJob.pickupDistance || sourceJob.distance || 0);
    }

    setDeliveryLoc(d.base || fallbackAddr);
    setDeliveryRoom(d.room || fallbackRoom);
    setDeliveryCoords(sourceJob.dropoffCoords || fallbackCoords);
    setDeliveryDist(sourceJob.deliveryDistance || sourceJob.distance || 0);

    const rewashCart = rawItems
      .filter((it: any) => it && it.category !== "PACKAGE")
      .map((it: any, idx: number) => {
        const matched = services.find(s => s.id === it.serviceId || s.name === it.name) || dialogCorporateServices.find(s => s.id === it.serviceId || s.name === it.name);
        return {
          id: it.serviceId || matched?.id || `rewash-${Date.now()}-${idx}`,
          name: it.name || matched?.name || "Laundry Item",
          nameEn: it.nameEn || matched?.nameEn || it.name || "Laundry Item",
          quantity: Number(it.quantity) || 1,
          price: 0,
          basePrice: Number(it.basePrice || it.price || matched?.price) || 0,
          isCustomPrice: true,
          category: it.category || matched?.category || "Wash & Fold",
          unit: it.unit || matched?.unit || "pcs",
        };
      });

    setDialogCart(rewashCart);
    setLaundryPrice(0);
    setIsRewashJob(true);
    setRewashFromJobId(sourceDisplayId);
    setNoRiderCommission(true);
    setIsFreeDelivery(true);
    setPaymentChannel("Rewash / No Charge");
    setPaymentMethod("paid");
    setShopPaymentMethod("paid");

    const staffName = (user as any)?.name || user?.email || "Admin";
    setAdminLogs([{
      id: Math.random().toString(36).substring(2, 9),
      userId: user?.id || "system",
      userName: staffName,
      text: `🔄 Rewash / Re-process created from Order #${sourceDisplayId} (No Charge ฿0, No Rider Commission)`,
      imageUrls: [],
      timestamp: new Date().toISOString(),
    }]);

    setDialogOpen(true);
    toast.success(
      currentLanguage === "en"
        ? `🔄 Prepared Rewash Order from #${sourceDisplayId} (฿0 No Charge & ฿0 Rider Commission)`
        : `🔄 เตรียมบิลซักซ้ำจากออเดอร์ #${sourceDisplayId} เรียบร้อย (ฟรี ฿0 และไม่คิดค่าคอมไรเดอร์)`
    );
  };

  const handleOpenSplitDelivery = (job: Job) => {
    if (!job) return;
    setSplitTargetJob(job);
    const rawItems = Array.isArray(job.items) && job.items.length > 0
      ? job.items
      : (job.itemsJson ? (() => { try { return JSON.parse(job.itemsJson); } catch { return []; } })() : dialogCart);

    const initialMap: Record<string, number> = {};
    rawItems.forEach((it: any, idx: number) => {
      const k = String(it.id || it.serviceId || it.name || `item-${idx}`);
      initialMap[k] = 0;
    });
    setSplitItemSelections(initialMap);
    setCustomSplitItems([]);
    setNewCustomName("");
    setNewCustomQty(1);
    setNewCustomUnit("ชิ้น");
    setShowAddCustomRow(false);

    const baseDate = job.deliveryScheduledAt ? new Date(job.deliveryScheduledAt) : new Date();
    const nextDate = new Date(baseDate.getTime() + 2 * 86400000);
    setSplitScheduledTime(format(roundToNearest30(nextDate), "yyyy-MM-dd'T'HH:mm"));
    setSplitRiderId(job.deliveryRiderId || "");
    setSplitGiveCommission(!isNoRiderCommissionJob(job));
    setSplitNotes("");
    setSplitDeliveryModalOpen(true);
  };

  const handleSplitPreset50 = () => {
    if (!splitTargetJob) return;
    const rawItems = Array.isArray(splitTargetJob.items) && splitTargetJob.items.length > 0
      ? splitTargetJob.items
      : (splitTargetJob.itemsJson ? (() => { try { return JSON.parse(splitTargetJob.itemsJson); } catch { return []; } })() : dialogCart);

    const nextMap: Record<string, number> = {};
    rawItems.forEach((it: any, idx: number) => {
      const k = String(it.id || it.serviceId || it.name || `item-${idx}`);
      const totalQty = Number(it.quantity) || 1;
      nextMap[k] = Math.max(1, Math.floor(totalQty / 2));
    });
    setSplitItemSelections(nextMap);
  };

  const handleSplitSelectAll = () => {
    if (!splitTargetJob) return;
    const rawItems = Array.isArray(splitTargetJob.items) && splitTargetJob.items.length > 0
      ? splitTargetJob.items
      : (splitTargetJob.itemsJson ? (() => { try { return JSON.parse(splitTargetJob.itemsJson); } catch { return []; } })() : dialogCart);

    const nextMap: Record<string, number> = {};
    rawItems.forEach((it: any, idx: number) => {
      const k = String(it.id || it.serviceId || it.name || `item-${idx}`);
      nextMap[k] = Number(it.quantity) || 1;
    });
    setSplitItemSelections(nextMap);
  };

  const handleSplitResetAll = () => {
    if (!splitTargetJob) return;
    const rawItems = Array.isArray(splitTargetJob.items) && splitTargetJob.items.length > 0
      ? splitTargetJob.items
      : (splitTargetJob.itemsJson ? (() => { try { return JSON.parse(splitTargetJob.itemsJson); } catch { return []; } })() : dialogCart);

    const nextMap: Record<string, number> = {};
    rawItems.forEach((it: any, idx: number) => {
      const k = String(it.id || it.serviceId || it.name || `item-${idx}`);
      nextMap[k] = 0;
    });
    setSplitItemSelections(nextMap);
    setCustomSplitItems([]);
  };

  const handleConfirmSplitDelivery = async () => {
    if (!splitTargetJob) return;
    const rawItems = Array.isArray(splitTargetJob.items) && splitTargetJob.items.length > 0
      ? splitTargetJob.items
      : (splitTargetJob.itemsJson ? (() => { try { return JSON.parse(splitTargetJob.itemsJson); } catch { return []; } })() : dialogCart);

    const itemsToSplit: any[] = [];
    rawItems.forEach((it: any, idx: number) => {
      const k = String(it.id || it.serviceId || it.name || `item-${idx}`);
      const qty = splitItemSelections[k] || 0;
      if (qty > 0) {
        itemsToSplit.push({
          ...it,
          quantity: Math.min(qty, Number(it.quantity) || 1),
        });
      }
    });

    customSplitItems.forEach((cit) => {
      if (cit && cit.quantity > 0 && cit.name.trim()) {
        itemsToSplit.push({
          id: cit.id || `custom-${Date.now()}`,
          name: cit.name.trim(),
          quantity: cit.quantity,
          unit: cit.unit || "ชิ้น",
          price: 0,
        });
      }
    });

    if (itemsToSplit.length === 0) {
      toast.error(currentLanguage === "en" ? "Please select or add at least 1 item to split for 2nd delivery" : "กรุณาเลือกรายการสินค้า หรือเพิ่มรายการที่ต้องการแยกส่งในรอบที่ 2");
      return;
    }

    try {
      setIsSplittingDelivery(true);
      const res = await splitJobDeliveryAction({
        originalJobId: splitTargetJob.id,
        itemsToSplit,
        deliveryScheduledAt: splitScheduledTime,
        deliveryRiderId: splitRiderId || null,
        noRiderCommission: !splitGiveCommission,
        notes: splitNotes || null,
        actorId: user?.id,
        actorName: user?.name || user?.email,
        actorRole: user?.role,
        expectedUpdatedAt: splitTargetJob.updatedAt ? new Date(splitTargetJob.updatedAt).toISOString() : undefined,
      });

      if (res?.success) {
        toast.success(
          currentLanguage === "en"
            ? `Split Delivery created! Order #${formatJobDisplayId(res.newJob.id)} scheduled for 2nd delivery.`
            : `แยกจัดส่งสำเร็จ! สร้าง Order รอบที่ 2 #${formatJobDisplayId(res.newJob.id)} เรียบร้อยแล้ว (฿0 Pre-paid)`
        );
        setSplitDeliveryModalOpen(false);
        setDialogOpen(false);
        resetDialogForm();
        refreshDb();
      } else {
        toast.error("Failed to split delivery. Please try again.");
      }
    } catch (err: any) {
      console.error("Split delivery error:", err);
      toast.error(err?.message || "Error creating split delivery");
    } finally {
      setIsSplittingDelivery(false);
    }
  };

  // ── Promo Code Helpers ───────────────────────────────────────────────────────
  // Calls are made to local Next.js proxy routes (/api/pos/promo/*)
  // which forward to the production server with the server-side API key (TLS_PROMO_API_KEY env var)

  const handleApplyPromo = async (codeOverride?: unknown) => {
    if (isPaidJob) return;
    if (hasWinterBeddingPromoInCart) {
      toast.error("โปรโมชั่น Winter Bedding Set ฿899 ไม่สามารถใช้ร่วมกับคูปองหรือส่วนลดอื่นได้");
      return;
    }
    const targetCode = typeof codeOverride === "string" ? codeOverride : promoCodeInput;
    const code = targetCode.trim().toUpperCase();
    if (!code) return;

    // Must have a customer selected or specified to validate 1-time per customer
    const custId = selectedProfileCustomer?.id;
    const custPhone = customerPhone?.trim();
    const custName = customerName?.trim();

    if (!custId && !custPhone && !custName) {
      setPromoError("กรุณาเลือกลูกค้าหรือระบุข้อมูลลูกค้าก่อนใช้โค้ดส่วนลด");
      toast.error("กรุณาเลือกลูกค้าหรือระบุข้อมูลลูกค้าก่อนใช้โค้ดส่วนลด");
      return;
    }

    if (typeof codeOverride === "string") {
      setPromoCodeInput(codeOverride);
      setShowDialogDiscount(true);
    }

    setPromoLoading(true);
    setPromoError(null);
    setAppliedPromo(null);
    try {
      const expressRate = resolveDialogExpressRate();
      const surcharge = expressRate > 0 ? safeCeil(currentExpressEligiblePrice * expressRate) : 0;
      // Exclude delivery fee so minimum order value evaluates strictly against laundry service amount
      const orderTotal = Math.max(0, currentLaundryPrice + surcharge - dialogDiscountAmount);
      const grandTotalBeforePromo = Math.max(0, currentLaundryPrice + surcharge + fee - dialogDiscountAmount);

      const res = await fetch(`/api/pos/promo/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          orderTotal,
          deliveryFee: fee || 0,
          customerId: custId,
          customerPhone: custPhone,
          customerName: custName,
          currentJobId: editingJobId || undefined,
          items: dialogCart,
        }),
      });
      const data = await res.json();
      if (res.ok && data.valid) {
        const isDeliveryOnly = data.discountTarget === "DELIVERY" || data.discountType === "FREE_DELIVERY";
        let calcDiscount = data.discountAmount;

        if (isDeliveryOnly) {
          // Manual Section 8: discountTarget === "DELIVERY" must be calculated from deliveryFee (fee)
          if (data.discountType === "PERCENTAGE") {
            calcDiscount = (fee * data.discountValue) / 100;
          } else {
            calcDiscount = data.discountValue > 0 ? Math.min(data.discountValue, fee) : fee;
          }
          if (data.maxDiscount != null && data.maxDiscount > 0) {
            calcDiscount = Math.min(calcDiscount, data.maxDiscount);
          }
          calcDiscount = Math.max(0, Math.min(calcDiscount, fee));

          if (fee <= 0) {
            toast.warning(`โค้ด ${data.code} เป็นส่วนลดค่าจัดส่ง (ออเดอร์นี้ไม่มีค่าจัดส่ง ฿0)`);
          } else {
            toast.success(`✅ โค้ด ${data.code} — ส่วนลดค่าจัดส่ง ฿${calcDiscount.toFixed(2)}`);
          }
        } else {
          toast.success(`✅ โค้ด ${data.code} — ลด ฿${calcDiscount.toFixed(2)}`);
        }

        const resolvedTarget = isDeliveryOnly ? "DELIVERY" : (data.applicableCategory || data.discountTarget || "ALL");
        setAppliedPromo({
          code: data.code,
          discountType: data.discountType,
          discountTarget: resolvedTarget,
          applicableCategory: data.applicableCategory ?? (resolvedTarget !== "ALL" && resolvedTarget !== "DELIVERY" ? resolvedTarget : null),
          discountValue: data.discountValue,
          discountAmount: calcDiscount,
          netPayable: Math.max(0, grandTotalBeforePromo - calcDiscount),
          maxDiscount: data.maxDiscount ?? null,
          description: data.description,
          isInstantCampaign: Boolean(data.isInstantCampaign),
          disallowMemberWallet: Boolean(data.disallowMemberWallet),
          instantRule: data.instantRule || null,
        });
      } else {
        setPromoError(data.error || "โค้ดไม่ถูกต้อง");
        toast.error(data.error || "โค้ดส่วนลดไม่ถูกต้อง");
      }
    } catch {
      setPromoError("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้");
      toast.error("ไม่สามารถตรวจสอบโค้ดได้ กรุณาลองใหม่");
    } finally {
      setPromoLoading(false);
    }
  };

  const handleRedeemPromo = async (code: string, receiptNo: string, orderTotal: number, discountAmount: number) => {
    try {
      await fetch(`/api/pos/promo/redeem`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, receiptNo, orderTotal, discountAmount }),
      });
      setDialogAvailableCoupons(prev => prev.filter(c => c.code.toUpperCase() !== code.toUpperCase()));
    } catch (e) {
      console.warn("[PromoCode] Redeem failed (non-blocking):", e);
    }
  };

  // Reset user dismissed state when modal closes or when switching customer on a new (unsaved) job
  useEffect(() => {
    if (!dialogOpen) {
      setUserDismissedPromo(false);
    } else if (!editingJobId) {
      setUserDismissedPromo(false);
    }
  }, [selectedProfileCustomer?.id, dialogOpen, editingJobId]);

  // Auto-clear Instant Service Campaign promo if cart quantity drops below minQuantity
  useEffect(() => {
    if (!dialogOpen || isPaidJob || !appliedPromo) return;
    const rule = appliedPromo.instantRule || promoCampaigns.find(
      (c) => (c.campaignMode === "INSTANT_DISCOUNT" || c.instantRule) &&
        (c.instantRule?.promoCode || "").toUpperCase() === appliedPromo.code.toUpperCase()
    )?.instantRule;
    if (!rule) return;
    const calc = calculateInstantCampaignDiscount(dialogCart, { instantRule: rule } as any);
    if (!calc.meetsMinQuantity) {
      setAppliedPromo(null);
      setPromoCodeInput("");
    }
  }, [dialogOpen, isPaidJob, appliedPromo, dialogCart, promoCampaigns]);

  // Auto-apply Instant Service Promo Campaign (e.g., 11.11 WIF120 when WASH/IRON >= 4 Kg)
  useEffect(() => {
    if (!dialogOpen || isPaidJob || isRewashJob) return;
    if (appliedPromo || promoLoading || isJobAutoPromoDismissed) return;
    if (dialogCart.length === 0) return;

    const custId = selectedProfileCustomer?.id;
    const custPhone = customerPhone?.trim();
    const custName = customerName?.trim();
    if (!custId && !custPhone && !custName) return;

    const nowBkkStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    const pickupDateStr = pickupScheduledTime ? pickupScheduledTime.slice(0, 10) : nowBkkStr;

    for (const c of promoCampaigns) {
      if (!c.enabled) continue;
      if (c.campaignMode !== "INSTANT_DISCOUNT" && !c.instantRule) continue;
      const rule = c.instantRule;
      if (!rule || !rule.autoApply || !rule.promoCode) continue;

      const startStr = (c.startDate || "").slice(0, 10);
      const endStr = (c.endDate || "").slice(0, 10);
      const isDateActive =
        (startStr && endStr && nowBkkStr >= startStr && nowBkkStr <= endStr) ||
        (startStr && endStr && pickupDateStr >= startStr && pickupDateStr <= endStr);
      if (!isDateActive) continue;

      // Customer eligibility check
      const isCorp = Boolean(selectedProfileCustomer?.isCorporate || activeDialogCorpPriceList || (selectedProfileCustomer as any)?.customerType === "corporate" || (selectedProfileCustomer as any)?.priceType === "corporate" || (selectedProfileCustomer as any)?.tier === "corporate");
      const isVIP = Boolean(selectedProfileCustomer?.isVIP);
      const isMember = Boolean(selectedProfileCustomer?.isMember);
      if (isCorp && c.conditions?.excludeCorporate && !c.conditions?.allowCorporate) continue;
      if (isVIP && (c.conditions?.excludeVIP || c.conditions?.allowVIP === false)) continue;
      if (isMember && !isVIP && (c.conditions?.excludeMember || c.conditions?.allowMember === false)) continue;
      if (!isCorp && !isVIP && !isMember && c.conditions?.allowGeneral === false) continue;

      const disallowWallet = Boolean(rule.disallowMemberWallet ?? c.conditions?.disallowMemberWallet);
      if (isMember && disallowWallet) {
        const isStillMemberWalletOrUnselected =
          !paymentChannel ||
          paymentChannel === "Deduct Member" ||
          (paymentChannel === "Split Payment" && (splitPayments.length < 2 || splitMemberDeductAmt > 0));
        if (isStillMemberWalletOrUnselected) continue;
      }

      const calc = calculateInstantCampaignDiscount(dialogCart, c);
      if (!calc.meetsMinQuantity || calc.discountAmount <= 0) continue;

      // Check local customer past jobs to avoid spamming /api/pos/promo/check if customer already used it
      const codeUpper = rule.promoCode.trim().toUpperCase();
      const alreadyUsedInLocalJobs = customerPastJobs.some((pj: any) => {
        if (!pj || pj.status === "cancel" || pj.status === "cancelled") return false;
        if (editingJobId && pj.id === editingJobId) return false;
        const rem = String(pj.remark || "").toUpperCase();
        return rem.includes(`PROMO: ${codeUpper}`);
      });
      if (alreadyUsedInLocalJobs && (c.conditions?.limitPerCustomer ?? 1) > 0) continue;

      handleApplyPromo(codeUpper);
      break;
    }
  }, [
    dialogOpen,
    isPaidJob,
    isRewashJob,
    appliedPromo,
    promoLoading,
    userDismissedPromo,
    isJobAutoPromoDismissed,
    dialogCart,
    selectedProfileCustomer,
    customerPhone,
    customerName,
    pickupScheduledTime,
    promoCampaigns,
    customerPastJobs,
    editingJobId,
    paymentChannel,
    splitPayments,
    splitMemberDeductAmt,
    activeDialogCorpPriceList,
  ]);

  useEffect(() => {
    const isAutoApply = systemSettings?.posAutoApplyVoucher === "true";
    if (!isAutoApply || isPaidJob) return;
    if (appliedPromo || promoLoading || isJobAutoPromoDismissed) return;
    if (!selectedProfileCustomer?.id || dialogAvailableCoupons.length === 0 || dialogCart.length === 0) return;

    const deliveryFee = fee || 0;
    const expressRate = resolveDialogExpressRate();
    const surcharge = expressRate > 0 ? safeCeil(currentExpressEligiblePrice * expressRate) : 0;
    const orderSubtotal = Math.max(0, currentLaundryPrice + surcharge - dialogDiscountAmount);

    let bestCoupon: CustomerCoupon | null = null;
    let highestDiscount = 0;

    for (const coupon of dialogAvailableCoupons) {
      // Never auto-apply a reward coupon onto the exact same job that issued it
      if (editingJobId && coupon.sourceJobId && coupon.sourceJobId === editingJobId) {
        continue;
      }
      // 1. Check brand match
      if (coupon.brand && selectedProfileCustomer.brand && coupon.brand !== selectedProfileCustomer.brand) {
        continue;
      }

      // 2. Check category match & applicable subtotal
      const targetCategory = resolveEffectiveCategory(coupon);
      let applicableSubtotal = orderSubtotal;

      if (targetCategory) {
        const matchingItems = dialogCart.filter((it: any) => isItemMatchingCategory(it, targetCategory));
        if (matchingItems.length === 0) continue;
        applicableSubtotal = matchingItems.reduce((sum: number, it: any) => sum + ((Number(it.price) || 0) * (Number(it.quantity) || 1)), 0);
      }

      // 3. Check minimum spend
      if (coupon.minOrderAmount && applicableSubtotal < coupon.minOrderAmount) {
        continue;
      }

      // 4. Calculate discount amount
      let disc = 0;
      if (coupon.discountType === "PERCENTAGE") {
        disc = applicableSubtotal * (coupon.discountValue / 100);
        if (coupon.maxDiscount && coupon.maxDiscount > 0) {
          disc = Math.min(disc, coupon.maxDiscount);
        }
      } else if (coupon.discountType === "FREE_DELIVERY") {
        if (deliveryFee <= 0) continue;
        disc = coupon.maxDiscount && coupon.maxDiscount > 0 ? Math.min(deliveryFee, coupon.maxDiscount) : deliveryFee;
      } else {
        // FIXED
        disc = Math.min(coupon.discountValue, applicableSubtotal);
      }

      if (disc > highestDiscount) {
        highestDiscount = disc;
        bestCoupon = coupon;
      }
    }

    if (bestCoupon && highestDiscount > 0) {
      handleApplyPromo(bestCoupon.code);
    }
  }, [
    systemSettings?.posAutoApplyVoucher,
    isPaidJob,
    editingJobId,
    appliedPromo,
    promoLoading,
    userDismissedPromo,
    isJobAutoPromoDismissed,
    selectedProfileCustomer?.id,
    dialogAvailableCoupons,
    dialogCart,
    currentLaundryPrice,
    currentExpressEligiblePrice,
    serviceSpeed,
    fee,
    dialogDiscountAmount
  ]);

  // Keep open Edit Order Dialog in sync if job becomes PAID in background (e.g. via Wise / Beam poller)
  useEffect(() => {
    if (!dialogOpen || !editingJobId || !isPaidJob) return;
    setPaymentMethod("paid");
    const latest = jobStore.getSnapshot().find((j) => j.id === editingJobId);
    if (latest) {
      if (latest.paymentChannel) setPaymentChannel(latest.paymentChannel);
      if (originalJobRef.current && originalJobRef.current.id === editingJobId) {
        originalJobRef.current = JSON.parse(JSON.stringify(latest));
      }
    }
  }, [dialogOpen, editingJobId, isPaidJob]);

  // Auto-poll Wise API while Edit Order Dialog is open with Wise selected (even if QR popup is closed)
  useEffect(() => {
    if (!dialogOpen || !editingJobId || isPaidJob || isCancelledJob) return;
    if (dialogTotal <= 0 || !paymentChannel?.toLowerCase().includes("wise")) return;
    if (wisePaymentJob) return; // WisePaymentDialog already polls every 3s while open

    let cancelled = false;
    const pollWiseForDialogJob = async () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const res = await checkWiseJobPaymentStatusAction({
          jobId: editingJobId,
          expectedAmount: dialogTotal,
        });
        if (cancelled || !res.success || !res.isPaid) return;

        const sender = res.matchedTransfer?.senderName || "Wise Customer";
        toast.success(`🎉 ยืนยันการชำระเงิน Wise สำเร็จ! (${sender})`);
        setPaymentMethod("paid");
        setPaymentChannel("Wise");
        if (res.job) {
          const { job: applied } = api.applyServerJob(res.job);
          if (originalJobRef.current && originalJobRef.current.id === editingJobId) {
            originalJobRef.current = JSON.parse(JSON.stringify(applied));
          }
        } else {
          const fetched = await api.fetchAndApplyJob(editingJobId);
          if (fetched && originalJobRef.current && originalJobRef.current.id === editingJobId) {
            originalJobRef.current = JSON.parse(JSON.stringify(fetched));
          }
        }
        jobStore.notify();
        await refreshDb();
        setIsDraftPreview(false);
        setIsPaymentEvent(true);
        setShowReceipt(true);
      } catch {}
    };

    const initialTimer = setTimeout(pollWiseForDialogJob, 1500);
    const interval = setInterval(pollWiseForDialogJob, 5000);
    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [dialogOpen, editingJobId, isPaidJob, isCancelledJob, dialogTotal, paymentChannel, wisePaymentJob]);

  // Auto-poll Beam & KBank Gateway API while Edit Order Dialog is open (even if QR popup is closed)
  const hasActiveGatewaySession = useMemo(() => {
    const rawNotes = (activeJob as any)?.adminNotesJson;
    if (!rawNotes) return false;
    try {
      const parsed = JSON.parse(rawNotes);
      return Boolean(
        parsed?.lastBeamPaymentLink?.id ||
          parsed?.lastKbankPaymentSession?.orderId ||
          parsed?.lastKbankPaymentSession?.pendingCardChargeId
      );
    } catch {
      return false;
    }
  }, [activeJob?.id, (activeJob as any)?.adminNotesJson]);

  useEffect(() => {
    if (!dialogOpen || !editingJobId || isPaidJob || isCancelledJob) return;
    if (dialogTotal <= 0 || onlinePaymentJob) return; // OnlinePaymentDialog already polls every 3s while open

    const chLower = (paymentChannel || "").toLowerCase();
    const hasGatewayChannel =
      chLower.includes("beam") ||
      chLower.includes("gateway") ||
      chLower.includes("kbank") ||
      chLower.includes("k-payment") ||
      chLower.includes("kasikorn");

    if (!hasGatewayChannel && !hasActiveGatewaySession) return;

    let cancelled = false;
    const pollGatewayForDialogJob = async () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const res = await checkJobOnlinePaymentStatusAction(editingJobId, { background: true });
        if (cancelled || !res.success || !res.isPaid) return;

        toast.success(`🎉 ยืนยันการชำระเงิน ${res.paymentChannel || "Gateway"} สำเร็จ!`);
        setPaymentMethod("paid");
        setShopPaymentMethod("paid");
        if (res.paymentChannel) setPaymentChannel(res.paymentChannel);
        const fetched = await api.fetchAndApplyJob(editingJobId).catch(() => null);
        if (fetched && originalJobRef.current && originalJobRef.current.id === editingJobId) {
          originalJobRef.current = JSON.parse(JSON.stringify(fetched));
        }
        jobStore.notify();
        await refreshDb();
        setIsDraftPreview(false);
        setIsPaymentEvent(true);
        setShowReceipt(true);
      } catch {}
    };

    const initialTimer = setTimeout(pollGatewayForDialogJob, 1500);
    const interval = setInterval(pollGatewayForDialogJob, 5000);
    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [dialogOpen, editingJobId, isPaidJob, isCancelledJob, dialogTotal, paymentChannel, hasActiveGatewaySession, onlinePaymentJob]);

  const handleEditFullJob = (job: Job) => {
    setSaveError(null);
    if (job?.id) {
      api.applyServerJob(job);
      api.fetchAndApplyJob(job.id)
        .then((fresh) => {
          if (!fresh || editingJobIdRef.current !== job.id) return;
          const orig = originalJobRef.current as any;
          if (orig) {
            const paidChanged =
              Boolean(fresh.isPaid) !== Boolean(orig.isPaid) ||
              Boolean(fresh.isShopPaid) !== Boolean(orig.isShopPaid);
            orig.isPaid = Boolean(fresh.isPaid);
            orig.isShopPaid = Boolean(fresh.isShopPaid);
            if (fresh.paymentChannel !== undefined) orig.paymentChannel = fresh.paymentChannel;
            if (fresh.adminNotesJson !== undefined) {
              orig.adminNotesJson = fresh.adminNotesJson;
              try {
                const freshParsed = fresh.adminNotesJson ? JSON.parse(fresh.adminNotesJson) : null;
                if (freshParsed && typeof freshParsed === "object" && !Array.isArray(freshParsed) && freshParsed.dismissedAutoPromo) {
                  setUserDismissedPromo(true);
                }
              } catch {}
            }
            if (fresh.billNo !== undefined) orig.billNo = fresh.billNo;
            if (paidChanged) {
              setPaymentMethod(fresh.isPaid ? "paid" : "unpaid");
              setShopPaymentMethod(fresh.isShopPaid ? "paid" : "unpaid");
              if (fresh.paymentChannel) setPaymentChannel(fresh.paymentChannel);
            }
          }
        })
        .catch(() => {});
    }
    originalJobRef.current = JSON.parse(JSON.stringify(job));
    editingJobIdRef.current = job.id;
    setEditingJobId(job.id);
    let initialDismissedAutoPromo = false;
    if (job.adminNotesJson) {
      try {
        const parsedNotes = JSON.parse(job.adminNotesJson);
        if (parsedNotes && typeof parsedNotes === "object" && !Array.isArray(parsedNotes)) {
          initialDismissedAutoPromo = Boolean(parsedNotes.dismissedAutoPromo);
        }
      } catch {}
    }
    setUserDismissedPromo(initialDismissedAutoPromo);
    setDialogDiscountPercent(job.discountPercent || 0);
    const hasDiscountOn = job.remark ? job.remark.includes("Discount: on") : false;
    const promoMatch = job.remark?.match(/Promo:\s*([^\s(|]+)(?:\s*\((ALL|DELIVERY|[A-Z_ ]+):([\d.]+)\))?/i);
    const hasValidPromo = Boolean(promoMatch && promoMatch[3] && parseFloat(promoMatch[3]) > 0);
    const hasRawPromo = Boolean(promoMatch && promoMatch[1]);
    setShowDialogDiscount(Boolean(hasDiscountOn || (job.discountPercent && job.discountPercent > 0) || hasValidPromo || hasRawPromo));
    if (promoMatch && promoMatch[1]) {
      const pCode = promoMatch[1].trim().toUpperCase();
      setPromoCodeInput(pCode);
      const matchedInstantCampaign = promoCampaigns.find(
        (c) => (c.campaignMode === "INSTANT_DISCOUNT" || c.instantRule) &&
          (c.instantRule?.promoCode || "").toUpperCase() === pCode
      );
      if (hasValidPromo) {
        const pTarget = (promoMatch[2] || "ALL").trim().toUpperCase();
        const isCatSpecific = pTarget !== "ALL" && pTarget !== "DELIVERY";
        const pAmount = parseFloat(promoMatch[3]);
        setAppliedPromo({
          code: pCode,
          discountType: "FIXED",
          discountTarget: pTarget,
          applicableCategory: isCatSpecific ? pTarget : null,
          discountValue: pAmount,
          discountAmount: pAmount,
          netPayable: Math.max(0, (job.totalAmount || 0)),
          maxDiscount: null,
          isInstantCampaign: Boolean(matchedInstantCampaign),
          disallowMemberWallet: Boolean(matchedInstantCampaign?.conditions?.disallowMemberWallet || matchedInstantCampaign?.instantRule?.disallowMemberWallet),
          instantRule: matchedInstantCampaign?.instantRule || null,
        });
      } else {
        setAppliedPromo(null);
      }
      setPromoError(null);
    } else {
      setPromoCodeInput("");
      setAppliedPromo(null);
      setPromoError(null);
    }

    const foundCustomer = findMatchingCustomer(customers, {
      customerId: job.customerId,
      customerName: job.customerName,
      customerPhone: job.customerPhone,
    });
    const fallbackVatType = ((foundCustomer?.vatType && foundCustomer.vatType !== "default"
      ? foundCustomer.vatType
      : systemSettings?.vatType) as "none" | "inclusive" | "exclusive") || "none";
    const fallbackVatRate = parseFloat(systemSettings?.vatRate || "7") || 7;

    const vatMatch = job.remark?.match(/VAT:\s*(\w+)\s*\((\d+(?:\.\d+)?)\%\)/i);
    if (vatMatch) {
      setDialogVatType(vatMatch[1].toLowerCase() as any);
      setDialogVatRate(parseFloat(vatMatch[2]));
    } else {
      setDialogVatType(fallbackVatType);
      setDialogVatRate(fallbackVatRate);
    }
    
    setShowJobLogs(false);
    setEditingSubStatus(job.subStatus || null);
    setIsStuck(job.isStuck || false);
    setDialogSelectedCategory(null);
    const itemsList = Array.isArray(job.items) 
      ? job.items 
      : (job.itemsJson 
          ? (() => { try { return JSON.parse(job.itemsJson); } catch { return []; } })() 
          : (typeof (job as any).items === "string" 
              ? (() => { try { return JSON.parse((job as any).items); } catch { return []; } })() 
              : []));
    const mappedCart = itemsList.map((item: any) => {
      // Priority 1: exact serviceId match (most reliable — prevents name collisions like Blouse IRON vs Blouse PCS)
      const matchedById = item.serviceId ? (services.find(s => s.id === item.serviceId) || dialogCorporateServices.find(s => s.id === item.serviceId)) : null;
      // Priority 2: name match (fallback for legacy items without serviceId)
      const matched = matchedById || services.find(s => s.name === item.name || s.nameEn === item.nameEn) || dialogCorporateServices.find(s => s.name === item.name || s.nameEn === item.nameEn);
      // basePrice: use stored value first, then stored item.price (DB is the truth), then catalog as last resort.
      // Using item.price prevents false-positive "custom price" toast when catalog changes since last save.
      const basePrice = item.basePrice !== undefined ? item.basePrice : (item.price || matched?.price || 0);
      return {
        id: item.serviceId || matched?.id || Math.random().toString(), // always prefer stored serviceId
        name: item.name,
        nameEn: item.nameEn || item.name,
        quantity: item.quantity || 1,
        price: item.price || 0,
        basePrice,
        category: item.category || matched?.category || "",
        unit: item.unit || matched?.unit || "pcs"
      };
    });
    // Populate dummy cart item for legacy jobs that lack cart items
    if (mappedCart.length === 0 && job.serviceType) {
      const legacyServicePrice = (job.totalAmount !== undefined && job.totalAmount !== null)
        ? Math.max(0, job.totalAmount - (job.fee || 0))
        : (job.fee || 0);

      if ((job.serviceType as any) === "other") {
        mappedCart.push({
          id: "other",
          name: "Other (Custom Price)",
          nameEn: "Other (Custom Price)",
          quantity: 1,
          price: legacyServicePrice,
          basePrice: legacyServicePrice,
          category: "other",
          unit: "piece"
        });
      } else {
        const matched = services.find(s => s.id === job.serviceType);
        if (matched) {
          mappedCart.push({
            id: matched.id,
            name: matched.name,
            nameEn: matched.nameEn || matched.name,
            quantity: 1,
            price: legacyServicePrice || matched.price,
            basePrice: matched.price,
            category: matched.category,
            unit: matched.unit || "piece"
          });
        }
      }
    }

    setDialogCart(mappedCart);

    // ── Load proforma versioning from DB fields (primary) ──────────────────────────────
    const isRfJob = Boolean(job.id && String(job.id).toUpperCase().startsWith("RF-"));

    // Priority 1: dedicated DB fields added in migration add_proforma_fields
    let loadedProformaNum: string | null = (job as any).proformaNumber || null;
    let loadedRevision: number | null = (job as any).proformaRevision !== undefined && (job as any).proformaRevision !== null ? (job as any).proformaRevision : null;
    let loadedCartHash: string | null = (job as any).proformaCartHash || null;

    // Priority 2: legacy fallback — parse from remark (old jobs before DB fields)
    if (!loadedProformaNum && !isRfJob) {
      const existingProformaMatch = job.remark?.match(/Proforma:\s*(PR-[^\s|]+)/i);
      const existingRevisionMatch = job.remark?.match(/Revision:\s*(\d+)/i);
      loadedProformaNum = cleanProformaNumber((job as any).proformaReceiptNumber || (existingProformaMatch ? existingProformaMatch[1] : null)) || null;
      if (loadedRevision === null && existingRevisionMatch) {
        loadedRevision = parseInt(existingRevisionMatch[1], 10);
      }
    }

    // Priority 3: legacy fallback — parse from billImageUrl filenames (very old jobs)
    if (!loadedProformaNum && job.billImageUrl && !isRfJob) {
      try {
        const billUrls: string[] = JSON.parse(job.billImageUrl);
        for (const url of billUrls) {
          const filename = url.split('/').pop() || '';
          const proformaFileMatch = filename.match(/^proforma-(PR-.+)-rev(\d+)\.png$/i);
          if (proformaFileMatch) {
            // Strip any trailing -R{n} suffix (e.g. "PR-TLS-00009-R1" → "PR-TLS-00009")
            const rawNum = proformaFileMatch[1].replace(/-R\d+$/i, "");
            loadedProformaNum = cleanProformaNumber(rawNum);
            if (loadedRevision === null) loadedRevision = parseInt(proformaFileMatch[2], 10);
            break;
          }
        }
      } catch {}
    }

    // If RF job, ensure proforma number matches clean original ID and revision defaults to at least 1
    if (isRfJob) {
      if (!loadedProformaNum) {
        loadedProformaNum = generateProformaBaseNumber(job.id);
      }
      if (loadedRevision === null || loadedRevision === 0) {
        loadedRevision = 1;
      }
    }

    const hasExistingProforma = Boolean(loadedProformaNum);
    const effectiveRevision: number | null = hasExistingProforma ? (loadedRevision ?? 0) : null;

    setProformaReceiptNumber(loadedProformaNum);
    setProformaRevision(effectiveRevision);

    const speedMatch = job.remark?.match(/Express\s*(\d+)%/i);
    const initialSpeed = speedMatch ? `express_${speedMatch[1]}` : "standard";
    const initialDiscountOn = Boolean(hasDiscountOn || (job.discountPercent && job.discountPercent > 0) || hasValidPromo || hasRawPromo);
    const initialDiscountPercent = initialDiscountOn ? (job.discountPercent || 0) : 0;
    const initialVatType = vatMatch ? (vatMatch[1].toLowerCase() as any) : fallbackVatType;
    const initialVatRate = vatMatch ? parseFloat(vatMatch[2]) : fallbackVatRate;

    // Initial cart hash: compute from loaded cart items and initial state so that
    // subsequent modifications are accurately detected without false positive revision bumps.
    const initialLoadedCartHash = computeCartHash({
      items: mappedCart,
      serviceSpeed: initialSpeed,
      fee: job.fee || 0,
      discountPercent: initialDiscountPercent,
      promoCode: promoMatch ? promoMatch[1] : null,
      promoDiscount: (promoMatch && promoMatch[3]) ? parseFloat(promoMatch[3]) : 0,
      vatType: initialVatType,
      vatRate: initialVatRate,
    });

    const validLoadedCartHash = loadedCartHash && loadedCartHash.includes('"speed":') ? loadedCartHash : null;
    setLastProformaCartHash(hasExistingProforma ? (validLoadedCartHash || initialLoadedCartHash) : null);
    setProformaPressedSinceLastEdit(false); // reset: user hasn't pressed Proforma yet in this edit session
    setIsDraftPreview(false);
    setShowReceipt(false);
    const rawLaundry = job.laundryTypes as any;
    setLaundryTypes(
      Array.isArray(rawLaundry) 
        ? rawLaundry 
        : (typeof rawLaundry === "string" && rawLaundry.trim() !== "")
          ? rawLaundry.split(",")
          : []
    );
    setSelectedProfileCustomer(foundCustomer || null);

    let loadedJobChannel: "line" | "whatsapp" | null = null;
    let loadedJobLineId = "";
    let loadedJobWhatsappId = "";
    if (job.adminNotesJson) {
      try {
        const parsedNotes = JSON.parse(job.adminNotesJson);
        if (parsedNotes && typeof parsedNotes === "object" && !Array.isArray(parsedNotes)) {
          if (parsedNotes.contactChannel === "line" || parsedNotes.contactChannel === "whatsapp") {
            loadedJobChannel = parsedNotes.contactChannel;
          }
          if (typeof parsedNotes.customerLineId === "string") {
            loadedJobLineId = parsedNotes.customerLineId.trim();
          }
          if (typeof parsedNotes.customerWhatsappId === "string") {
            loadedJobWhatsappId = parsedNotes.customerWhatsappId.trim();
          }
        }
      } catch {}
    }
    const effectiveLineId = isRealContactValue(loadedJobLineId)
      ? loadedJobLineId
      : isRealContactValue(foundCustomer?.lineId)
      ? foundCustomer!.lineId!.trim()
      : "";
    const effectiveWaId = isRealContactValue(loadedJobWhatsappId)
      ? loadedJobWhatsappId
      : isRealContactValue(foundCustomer?.whatsappId)
      ? foundCustomer!.whatsappId!.trim()
      : foundCustomer?.isWhatsapp && isRealContactValue(foundCustomer?.phone)
      ? foundCustomer!.phone!.trim()
      : "";
    const effectiveChannel = loadedJobChannel || (effectiveLineId ? "line" : (foundCustomer?.isWhatsapp || effectiveWaId ? "whatsapp" : null));
    setDialogContactChannel(effectiveChannel);
    setDialogLineProfileId(effectiveLineId);
    setDialogWhatsappId(effectiveWaId);
    if (originalJobRef.current) {
      (originalJobRef.current as any)._initialContactChannel = effectiveChannel || null;
      (originalJobRef.current as any)._initialLineId = effectiveLineId || null;
      (originalJobRef.current as any)._initialWhatsappId = effectiveWaId || null;
    }

    const resolvedPhones = resolveCustomerPhones({
      customerPhone: job.customerPhone,
      customer: foundCustomer,
    });
    setCustomerName(job.customerName || "");
    setCustomerPhone(resolvedPhones.primaryPhone);
    const isPickupService = !!job.pickupLocation && !shopLocations.some(s => s.address === job.pickupLocation || s.name === job.pickupLocation || (job.pickupLocation && job.pickupLocation.includes("POS Counter")));
    const isDeliveryService = !!job.dropoffLocation && !shopLocations.some(s => s.address === job.dropoffLocation || s.name === job.dropoffLocation);

    const parseRoom = (loc: string) => {
      const match = loc.match(/^(.*?)(?:\s*\(Room\s*((?:[^()]|\([^)]*\))*)\))+$/i);
      if (match) return { base: match[1].trim(), room: (match[2] || "").trim() };
      return { base: loc, room: "" };
    };

    const p = isPickupService ? parseRoom(job.pickupLocation || "") : { base: "", room: "" };
    setPickupLoc(p.base);
    setPickupRoom(p.room || "");
    setPickupCoords(isPickupService ? job.pickupCoords || null : null);
    
    const d = isDeliveryService ? parseRoom(job.dropoffLocation || "") : { base: "", room: "" };
    setDeliveryLoc(d.base);
    setDeliveryRoom(d.room || "");
    if (isDeliveryService && job.dropoffCoords) setDeliveryCoords(job.dropoffCoords);
    else setDeliveryCoords(null);
    const isDifferentAddr = Boolean(
      isPickupService && 
      isDeliveryService && 
      (p.base.trim().toLowerCase() !== d.base.trim().toLowerCase() || (p.room || "").trim() !== (d.room || "").trim())
    );
    setDifferentDeliveryAddress(isDifferentAddr);
    setIsDeliveryDirty(isDifferentAddr);
    setPickupDist(job.pickupDistance || 0);
    setDeliveryDist(job.deliveryDistance || 0);
    const isExp50 = job.remark?.includes("Express 50%");
    const isExp100 = job.remark?.includes("Express 100%");
    const parsedSpeed = isExp100 ? "express_100" : (isExp50 ? "express_50" : "standard");
    setServiceSpeed(parsedSpeed);
    
    const totalMinusFee = job.totalAmount ? job.totalAmount - (job.fee || 0) : 0;
    let basePrice = totalMinusFee;
    const discPct = job.discountPercent || 0;
    const expressRate = resolveDialogExpressRate(parsedSpeed, mappedCart, job);
    const multiplier = (1 + expressRate) * (1 - discPct / 100);
    if (multiplier > 0) {
      basePrice = Math.round(totalMinusFee / multiplier);
    }
    if (mappedCart.length > 0) {
      basePrice = mappedCart.reduce((sum: number, item: any) => sum + Math.ceil((item.price || 0) * (item.quantity || 0)), 0);
    }

    
    setLaundryPrice(basePrice);
    setPaymentMethod(job.isPaid ? 'paid' : 'unpaid');
    setShopPaymentMethod(job.isShopPaid ? 'paid' : 'unpaid');
    setCashPlaced(job.cashPlaced || false);
    setDialogReceivedCash("");
    let fallbackChannel = job.paymentChannel || "";
    if (!fallbackChannel && job.paymentMethod) {
      const pm = job.paymentMethod.toLowerCase();
      if (pm === "transfer") fallbackChannel = "Transfer";
      else if (pm === "cash") fallbackChannel = "Cash / COD";
      else if (pm === "credit" || pm === "card") fallbackChannel = "Credit Card";
    }
    if (!fallbackChannel && foundCustomer?.isMember && !hasValidPromo && !hasRawPromo) {
      fallbackChannel = "Deduct Member";
    }
    setPaymentChannel(fallbackChannel);

    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (Array.isArray(parsed?.payments) && parsed.payments.length >= 2) {
          setSplitPayments(
            parsed.payments.map((p: any) => ({
              id: p.id || `split-${Math.random()}`,
              channel: p.channel || p.method,
              amount: Number(p.amount) || 0,
              note: p.note || "",
            }))
          );
          if (!job.paymentChannel || job.paymentChannel.toLowerCase().includes("split")) {
            setPaymentChannel("Split Payment");
          }
        } else {
          setSplitPayments([]);
          if (fallbackChannel === "Split Payment") {
            setPaymentChannel("");
          }
        }
      } catch {
        setSplitPayments([]);
        if (fallbackChannel === "Split Payment") {
          setPaymentChannel("");
        }
      }
    } else {
      setSplitPayments([]);
      if (fallbackChannel === "Split Payment") {
        setPaymentChannel("");
      }
    }
    setServiceType(job.serviceType || "wash_fold");
    setEditingFeeLock(job.fee);
    const matchedCustomer = foundCustomer;
    setSelectedVIPLabel(matchedCustomer?.isVIP ? "VIP" : "");
    setSelectedMemberLabel(matchedCustomer?.isMember ? "Member" : "");
    setSelectedMemberId(matchedCustomer?.memberId || "");
    setCustomerPriceListId(matchedCustomer?.priceListId || null);
    
    setServiceWeight(2);
    const initialClothingItems: Record<string, { selected: boolean; quantity: number }> = {
      polo: { selected: false, quantity: 1 },
      tshirt: { selected: false, quantity: 1 },
      pants: { selected: false, quantity: 1 },
      dress: { selected: false, quantity: 1 },
      bedsheet: { selected: false, quantity: 1 },
      other: { selected: false, quantity: 1 },
    };
    let otherName = "";

    if (job.items && Array.isArray(job.items)) {
      const labelsReverseMap: Record<string, string> = {
        "Polo Shirt": "polo",
        "T-Shirt": "tshirt",
        "Pants": "pants",
        "Dress": "dress",
        "Bedsheet": "bedsheet"
      };

      job.items.forEach(item => {
        const standardKey = labelsReverseMap[item.name];
        if (standardKey) {
          initialClothingItems[standardKey] = { selected: true, quantity: item.quantity };
        } else {
          initialClothingItems.other = { selected: true, quantity: item.quantity };
          otherName = item.name;
        }
      });
    }

    setClothingItems(initialClothingItems);
    setOtherClothingName(otherName);

    const parseUrls = (imgUrl: any): string[] => {
      if (!imgUrl) return [];
      // Helper to resolve a single value to a full URL
      const resolveUrl = (url: string): string => {
        if (typeof url !== 'string') return '';
        const clean = url.trim().replace(/^[\"'\\]+|[\"'\\]+$/g, '');
        if (!clean || clean === 'null' || clean === 'undefined') return '';
        if (clean.startsWith('http') || clean.startsWith('/')) return clean;
        return `https://storage.googleapis.com/tls-images-test/${clean}`;
      };

      const flattenAndResolve = (val: any): string[] => {
        if (!val) return [];
        if (typeof val === 'string') {
          // Try parsing as JSON (handles nested JSON strings)
          try {
            const inner = JSON.parse(val);
            return flattenAndResolve(inner);
          } catch {
            // Plain URL string
            const resolved = resolveUrl(val);
            return resolved ? [resolved] : [];
          }
        }
        if (Array.isArray(val)) {
          return val.flatMap((item: any) => flattenAndResolve(item));
        }
        return [];
      };

      const rawList = flattenAndResolve(imgUrl).filter(Boolean);
      const byKey = new globalThis.Map<string, string>();
      for (const u of rawList) {
        const isPf = u.includes("proforma-");
        const rcMatch = !isPf ? u.match(/(receipt-[a-zA-Z0-9_-]+\.png)/i) : null;
        const key = isPf ? "pf:latest" : rcMatch ? `rc:${rcMatch[1].toLowerCase()}` : u.split("?")[0];
        const prev = byKey.get(key);
        if (!prev) {
          byKey.set(key, u);
        } else if (isPf) {
          const prevRev = parseInt((prev.match(/-rev(\d+)\.png/i) || [])[1] || "0", 10);
          const nextRev = parseInt((u.match(/-rev(\d+)\.png/i) || [])[1] || "0", 10);
          const prevV = parseInt((prev.match(/[?&]v=(\d+)/) || [])[1] || "0", 10);
          const nextV = parseInt((u.match(/[?&]v=(\d+)/) || [])[1] || "0", 10);
          if (nextRev > prevRev || (nextRev === prevRev && nextV >= prevV)) byKey.set(key, u);
        } else {
          const prevV = parseInt((prev.match(/[?&]v=(\d+)/) || [])[1] || "0", 10);
          const nextV = parseInt((u.match(/[?&]v=(\d+)/) || [])[1] || "0", 10);
          if (nextV >= prevV) byKey.set(key, u);
        }
      }
      return Array.from(byKey.values());
    };

    // 🚀 Load images INSTANTLY from the local in-memory job object
    const localBagUrls = parseUrls(job.bagImageUrl);
    const localBillUrls = parseUrls(job.billImageUrl);
    const localPickupUrls = parseUrls(job.pickupProofImageUrl);
    const localDeliveryUrls = parseUrls(job.deliveryProofImageUrl || job.proofImageUrl);

    setBagImageUrls(localBagUrls);
    setBillImageUrls(localBillUrls);
    setPickupProofImageUrls(localPickupUrls);
    setDeliveryProofImageUrls(localDeliveryUrls);
    setOrigBagImageUrls(localBagUrls);
    setOrigBillImageUrls(localBillUrls);
    setOrigPickupProofImageUrls(localPickupUrls);
    setOrigDeliveryProofImageUrls(localDeliveryUrls);

    // No need to show blocking loader because we loaded images instantly!
    setIsDetailLoading(false);

    editingJobIdRef.current = job.id;
    setEditingJobId(job.id);
    setLiveConflictFields([]);
    realtimeStore.clearExternalJobUpdate(job.id);

    // Image URLs are already included in JOB_SELECT_FIELDS and synced via SSE/delta.
    // Only fetch /details as a fallback if the job record was partially loaded.
    if (job.bagImageUrl === undefined && job.billImageUrl === undefined) {
      fetch(`/api/jobs/${job.id}/details`)
        .then(r => r.json())
        .then(data => {
          if (editingJobIdRef.current !== job.id) return;
          const remoteBagUrls = parseUrls(data.bagImageUrl);
          const remoteBillUrls = parseUrls(data.billImageUrl);
          const remotePickupUrls = parseUrls(data.pickupProofImageUrl);
          const remoteDeliveryUrls = parseUrls(data.deliveryProofImageUrl || data.proofImageUrl);

          if (JSON.stringify(remoteBagUrls) !== JSON.stringify(localBagUrls)) { setBagImageUrls(remoteBagUrls); setOrigBagImageUrls(remoteBagUrls); }
          if (JSON.stringify(remoteBillUrls) !== JSON.stringify(localBillUrls)) { setBillImageUrls(remoteBillUrls); setOrigBillImageUrls(remoteBillUrls); }
          if (JSON.stringify(remotePickupUrls) !== JSON.stringify(localPickupUrls)) { setPickupProofImageUrls(remotePickupUrls); setOrigPickupProofImageUrls(remotePickupUrls); }
          if (JSON.stringify(remoteDeliveryUrls) !== JSON.stringify(localDeliveryUrls)) { setDeliveryProofImageUrls(remoteDeliveryUrls); setOrigDeliveryProofImageUrls(remoteDeliveryUrls); }
        })
        .catch(e => console.error("Failed to fetch job details images in background", e));
    }
    
    setAdminNote(job.remark || "");
    try {
      if (job.adminNotesJson) {
        const parsed = JSON.parse(job.adminNotesJson);
        if (Array.isArray(parsed)) {
          setAdminLogs(parsed.map((log: any) => ({ ...log, isNew: false })));
        } else if (parsed && typeof parsed === "object" && Array.isArray(parsed.notes)) {
          setAdminLogs(parsed.notes.map((log: any) => ({ ...log, isNew: false })));
        } else {
          setAdminLogs([]);
        }
      } else {
        setAdminLogs([]);
      }
    } catch (e) {
      setAdminLogs([]);
    }
    const loadedPickupMeet = extractTaskHandoverMode({ job, legType: "pickup" }) === "meetup";
    const loadedDeliveryMeet = extractTaskHandoverMode({ job, legType: "delivery" }) === "meetup";
    setIsPickupMeet(loadedPickupMeet);
    setIsPickupLobby(!loadedPickupMeet);
    setIsDeliveryMeet(loadedDeliveryMeet);
    setIsDeliveryLobby(!loadedDeliveryMeet);
    const loadedPacking = getJobPackingCounts(job);
    setHasHanger(loadedPacking.hangerCount > 0);
    setHangerCount(loadedPacking.hangerCount);
    setHasFolded(loadedPacking.foldedCount > 0);
    setFoldedCount(loadedPacking.foldedCount);
    setProcessingBranchId(getJobProcessingBranchId(job) || "");
    const loadedIsRewash = isRewashOrNoChargeJob(job);
    const loadedIsSplitChild = isSplitDeliveryChildJob(job);
    const loadedRewashFrom = getRewashFromJobId(job);
    const loadedNoComm = isNoRiderCommissionJob(job);
    setIsRewashJob(loadedIsRewash);
    setRewashFromJobId(loadedRewashFrom);
    setNoRiderCommission(loadedNoComm);
    setIsFreeDelivery(Boolean((job.remark && job.remark.includes("Free Delivery")) || loadedIsRewash || loadedIsSplitChild));
    if (loadedIsRewash) {
      setPaymentChannel("Rewash / No Charge");
      setPaymentMethod("paid");
      setShopPaymentMethod("paid");
    } else if (loadedIsSplitChild) {
      setPaymentChannel("Pre-paid / Split Delivery");
      setPaymentMethod("paid");
      setShopPaymentMethod("paid");
    }
    const safeDate = (val: any, fallbackMs: number) => {
      if (!val) return new Date(fallbackMs);
      const d = new Date(val);
      return isNaN(d.getTime()) ? new Date(fallbackMs) : d;
    };
    const initialPickupTimeStr = format(roundToNearest30(safeDate(job.pickupScheduledAt || job.scheduledAt, Date.now())), "yyyy-MM-dd'T'HH:mm");
    const initialDeliveryTimeStr = format(roundToNearest30(safeDate(job.deliveryScheduledAt, Date.now() + 86400000)), "yyyy-MM-dd'T'HH:mm");
    setPickupScheduledTime(initialPickupTimeStr);
    setDeliveryScheduledTime(initialDeliveryTimeStr);
    if (originalJobRef.current) {
      (originalJobRef.current as any)._initialPickupTimeStr = initialPickupTimeStr;
      (originalJobRef.current as any)._initialDeliveryTimeStr = initialDeliveryTimeStr;
    }
    setPickupRiderId(job.pickupRiderId || "");
    setDeliveryRiderId(job.deliveryRiderId || "");
    const loadedThirdParty = parseJobThirdPartyInfo(job.adminNotesJson);
    setPickupThirdParty({
      vendorName: loadedThirdParty.pickup?.vendorName || "",
      trackingUrl: loadedThirdParty.pickup?.trackingUrl || "",
      cost: loadedThirdParty.pickup?.cost !== undefined && loadedThirdParty.pickup?.cost !== null ? String(loadedThirdParty.pickup.cost) : "",
    });
    setDeliveryThirdParty({
      vendorName: loadedThirdParty.delivery?.vendorName || "",
      trackingUrl: loadedThirdParty.delivery?.trackingUrl || "",
      cost: loadedThirdParty.delivery?.cost !== undefined && loadedThirdParty.delivery?.cost !== null ? String(loadedThirdParty.delivery.cost) : "",
    });

    setIsPickup(isPickupService);
    setIsDelivery(isDeliveryService);
    setIsWalkIn(job.source === 'pos' || (job.type as string) === 'in_store');

    const branchIndex = shopLocations.findIndex(s => s.id === job.branchId);
    setSelectedStoreIndex(branchIndex >= 0 ? branchIndex : 0);

    setBillNo(job.billNo || "");
    let isTaxReq = Boolean(job.remark && (job.remark.includes("ขอใบกำกับภาษี") || job.remark.includes("Tax Invoice") || job.remark.includes("Req Tax Inv")));
    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (parsed && typeof parsed === "object" && parsed.isTaxInvoiceRequested !== undefined) {
          isTaxReq = Boolean(parsed.isTaxInvoiceRequested);
        }
      } catch (e) {}
    }
    setIsTaxInvoiceRequested(isTaxReq);
    setAdminNoteInput("");

    setShowNoteUploader(false);
    if (noteUploaderRef.current) {
      noteUploaderRef.current.reset();
    }
    setShowJobLogs(false);
    setDialogOpen(true);
    setNoteLogsModalOpen(false);
    setPreviewAdminNoteImage(null);
  };


  async function handleCreate(isPayment: boolean = false, options?: { confirmProformaOnSave?: boolean; openGatewayOnCreate?: boolean }) {
    if (isSubmittingLockRef.current) {
      console.warn("handleCreate blocked: submit is already in progress");
      return;
    }
    isSubmittingLockRef.current = true;
    setIsSubmitting(true);

    const abortSubmit = (msg?: string) => {
      if (msg) toast.error(msg);
      isSubmittingLockRef.current = false;
      setIsSubmitting(false);
    };

    if (isPickup && !pickupLoc.trim()) {
      abortSubmit("Please fill in the pickup location.");
      return;
    }
    if (isDelivery && !deliveryLoc.trim()) {
      abortSubmit("Please fill in the delivery location.");
      return;
    }
    // No service type selected is allowed — Package/Online sale (will be set to TBA or completed)

    // Shift check disabled (CASHIER_SHIFT_ENABLED=false)
    // if (isPosEnabled && isShiftFromPreviousDay) { ... }


    if (!isRewashJob && paymentMethod === 'paid' && (!paymentChannel || !paymentChannel.trim())) {
      abortSubmit(currentLanguage === "en" ? "Please select a payment channel." : "กรุณาเลือกช่องทางการชำระเงิน (Payment Channel)");
      return;
    }

    const existingJob = editingJobId ? (jobs.find(j => String(j.id) === String(editingJobId)) || originalJobRef.current) : null;
    const isAlreadyCompleted = existingJob?.status === "completed";
    const isExistingCancelled = existingJob?.status === "cancel" || (existingJob?.status as string) === "cancelled";

    if (isPayment && !(isAdmin || isBranchManager)) {
      abortSubmit(
        currentLanguage === "en"
          ? "Only Admin or Branch Managers are allowed to process Shop Paid."
          : "เฉพาะผู้จัดการหน้าร้าน (Branch Manager) หรือ Admin เท่านั้นที่สามารถกด Pay รับชำระเงินได้"
      );
      return;
    }

    if (isPayment && isExistingCancelled) {
      abortSubmit(currentLanguage === "en" ? "Cannot process payment for a cancelled order." : "งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้");
      return;
    }
    
    const shop = shopLocations[selectedStoreIndex]
      || (editingJobId && existingJob?.branchId ? shopLocations.find(s => s.id === existingJob.branchId) : null)
      || shopLocations[0];
    const branchShift = getBranchOpenShift(shop?.id);

    // Shift Guard: When branch has shift system enabled (isPosEnabled), require an open shift from today ONLY when recording payment (Pay button)
    if (shop?.isPosEnabled && isPayment && !isRewashJob && !isSplitDeliveryChildJob(existingJob)) {
      if (branchShift && isShiftDateFromPreviousDay(branchShift)) {
        abortSubmit(
          currentLanguage === "en"
            ? `Branch "${shop.name}" has an unclosed shift from ${format(new Date(branchShift.openedAt), "dd/MM/yyyy")}. Please close the pending shift first.`
            : `สาขา "${shop.name}" มีกะค้างของวันที่ ${format(new Date(branchShift.openedAt), "dd/MM/yyyy")} กรุณาปิดกะเก่าก่อนรับชำระเงิน`
        );
        window.dispatchEvent(new CustomEvent("alljobs-shift-action", { detail: { action: "close", branchId: shop.id } }));
        return;
      }
      if (!branchShift) {
        abortSubmit(
          currentLanguage === "en"
            ? `Please open today's cashier shift for "${shop.name}" before recording payment.`
            : `สาขา "${shop.name}" ยังไม่ได้เปิดกะลิ้นชักเงินสดของวันนี้ กรุณาเปิดกะก่อนกด Pay รับชำระเงิน`
        );
        window.dispatchEvent(new CustomEvent("alljobs-shift-action", { detail: { action: "open", branchId: shop.id } }));
        return;
      }
    }

    const targetShift = shop?.isPosEnabled ? branchShift : null;
    const existingShiftId = existingJob ? (existingJob as any).shiftId : null;
    const targetShiftId = isPayment
      ? (targetShift?.id || existingShiftId || null)
      : (existingShiftId || targetShift?.id || null);

    const getValidDateOrNull = (timeStr: string): Date | null => {

      if (!timeStr) return null;
      try {
        const d = parseTime(timeStr);
        return (d instanceof Date && !isNaN(d.getTime())) ? d : null;
      } catch {
        return null;
      }
    };

    const validPickupDate = getValidDateOrNull(pickupScheduledTime);
    const validDeliveryDate = getValidDateOrNull(deliveryScheduledTime);
    const finalBagImageUrls: string[] = [...bagImageUrls];
    const finalBillImageUrls: string[] = [...billImageUrls];
    const targetEditingJobId = editingJobId;
    const isEditMode = !!targetEditingJobId;

    const oldRemarks = adminNote.split(" | ").map(r => r.trim()).filter(Boolean);
    const customRemarks = Array.from(new Set(oldRemarks.filter(r => 
      !["Free Delivery", "Rewash", "No Rider Comm", "Express 50%", "Express 100%", "Pickup: Leave at Lobby", "Pickup: Meet up", "Delivery: Leave at Lobby", "Delivery: Meet up", "ขอใบกำกับภาษี", "Tax Invoice", "Req Tax Inv"].includes(r) &&
      !r.startsWith("Rewash #") &&
      !r.startsWith("VAT:") &&
      !r.startsWith("Proforma:") &&
      !r.startsWith("Revision:") &&
      !r.startsWith("Promo:") &&
      !r.startsWith("Discount:")
    )));

    let finalAdminLogs = Array.isArray(adminLogs) ? [...adminLogs] : [];
    const pendingNoteText = adminNoteInput.trim();
    if (pendingNoteText) {
      const nowMs = Date.now();
      const alreadyAddedRecently = finalAdminLogs.some(
        (existing) =>
          existing.text === pendingNoteText &&
          existing.userId === (user?.id || "unknown") &&
          Math.abs(nowMs - new Date(existing.timestamp || 0).getTime()) < 15000
      );
      if (!alreadyAddedRecently) {
        finalAdminLogs.push({
          id: Math.random().toString(36).substring(7),
          userId: user?.id || "unknown",
          userName: (user as any)?.name || user?.email || "Admin",
          text: pendingNoteText,
          timestamp: new Date().toISOString()
        });
      }
    }

    // Business Logic Audit Log when Rewash or No Rider Commission is toggled on an existing job
    if (editingJobId && existingJob) {
      const prevWasRewash = isRewashOrNoChargeJob(existingJob);
      const prevWasNoComm = isNoRiderCommissionJob(existingJob);
      const staffActor = (user as any)?.name || user?.email || "Admin";
      if (isRewashJob !== prevWasRewash) {
        finalAdminLogs.push({
          id: Math.random().toString(36).substring(7),
          userId: user?.id || "system",
          userName: staffActor,
          text: isRewashJob
            ? `[Audit] Marked order as Rewash / Claim (฿0 No Charge, ฿0 Rider Commission)`
            : `[Audit] Unmarked Rewash / Claim status`,
          timestamp: new Date().toISOString(),
        });
      } else if (noRiderCommission !== prevWasNoComm) {
        finalAdminLogs.push({
          id: Math.random().toString(36).substring(7),
          userId: user?.id || "system",
          userName: staffActor,
          text: noRiderCommission
            ? `[Audit] Enabled No Rider Commission override (Pickup: ฿0, Delivery: ฿0)`
            : `[Audit] Disabled No Rider Commission override`,
          timestamp: new Date().toISOString(),
        });
      }
    }

    const itemsPayload = dialogCart.map(item => ({
      name: item.name,
      nameEn: item.nameEn || item.name,
      quantity: item.quantity,
      price: isRewashJob ? 0 : item.price,
      basePrice: item.basePrice,
      serviceId: item.id,
      category: item.category,
      unit: item.unit || 'pcs' // M4 Fix: include unit field so reports can distinguish kg vs pcs
    }));

    const uniqueCategories = Array.from(new Set(dialogCart.map(item => item.category).filter(Boolean)));
    const derivedLaundryTypes = uniqueCategories.length > 0 ? uniqueCategories : undefined;

    const subtotal = isRewashJob ? 0 : dialogCart.reduce((sum, item) => sum + safeCeil((item.price || 0) * (item.quantity || 0)), 0);
    const expressEligibleSubtotal = isRewashJob ? 0 : computeExpressEligibleSubtotal(dialogCart);

    const expressRate = resolveDialogExpressRate();
    const surcharge = (!isRewashJob && expressRate > 0) ? safeCeil(expressEligibleSubtotal * expressRate) : 0;

    // Discount on (subtotal + surcharge), then subtract promo discount (only if applied via Apply button), then add fee and VAT
    const discountVal = (!isRewashJob && showDialogDiscount) ? (subtotal + surcharge) * (dialogDiscountPercent / 100) : 0;
    const promoDisc = (!isRewashJob && appliedPromo) ? promoDiscountAmount : 0;
    const baseTotal = isRewashJob ? 0 : (subtotal + surcharge - discountVal - promoDisc + fee);
    const vatVal = (!isRewashJob && dialogVatType === "exclusive") ? (baseTotal * (dialogVatRate / 100)) : 0;
    const calculatedTotal = isRewashJob ? 0 : roundGrandTotal(Math.max(0, baseTotal + vatVal), dialogVatType);

    const now = new Date();
    const effectiveCreatedAt = editingJobId 
      ? (existingJob?.createdAt ? new Date(existingJob.createdAt) : now) 
      : (proformaReceiptNumber ? draftCreatedAt : now);
      
    if (!editingJobId && !proformaReceiptNumber) {
      setDraftCreatedAt(now);
    }

    if (serviceType === 'other') {
      const hasOther = itemsPayload.some(i => i.name.toLowerCase().includes('other'));
      if (!hasOther) {
        itemsPayload.push({
          name: "Other (Custom Service)",
          nameEn: "Other (Custom Service)",
          quantity: 1,
          price: laundryPrice || 0,
          basePrice: laundryPrice || 0,
          serviceId: "other",
          category: "other",
          unit: "pcs"
        });
      }
    }

    let existingPayments: any[] = [];
    let existingParsedNotes: any = {};
    if (existingJob && existingJob.adminNotesJson) {
      try {
        const parsed = JSON.parse(existingJob.adminNotesJson);
        if (parsed && typeof parsed === "object") {
          existingParsedNotes = parsed;
          if (Array.isArray(parsed.payments)) {
            existingPayments = parsed.payments;
          }
        }
      } catch (e) {}
    }

    const alreadyPaidTotal = existingPayments.reduce((s: number, p: any) => s + (p.amount || 0), 0);
    const remainingToPay = Math.max(0, calculatedTotal - alreadyPaidTotal);

    const isSplitPayment = splitPayments.length >= 2;
    const splitMemberDeductAmt = isSplitPayment 
      ? splitPayments.filter(s => s.channel === "Deduct Member").reduce((sum, s) => sum + (Number(s.amount) || 0), 0)
      : 0;

    const isAlreadyPaidJob = (isPaidJob || Boolean(existingJob?.isShopPaid)) && remainingToPay <= 0;
    const isMemberChannelSelected = paymentChannel === "Deduct Member" || splitMemberDeductAmt > 0;
    const hasCartItemsForPayment = Boolean(dialogCart && dialogCart.length > 0 && calculatedTotal > 0 && remainingToPay > 0);
    // Guarantee: If staff selected Status: Paid + Deduct Member on an unpaid order with items and clicked "Save Changes",
    // promote isPayment = true so the wallet deduction and payment entry are ALWAYS executed atomically!
    if (!isPayment && !isAlreadyPaidJob && !isExistingCancelled && paymentMethod === "paid" && isMemberChannelSelected && hasCartItemsForPayment) {
      isPayment = true;
    }
    const isNewDeduction = isMemberChannelSelected && isPayment && !isAlreadyPaidJob;
    const effectiveMemberDeduct = isSplitPayment ? splitMemberDeductAmt : remainingToPay;

    if (!isAlreadyPaidJob && (paymentChannel === "Deduct Member" || splitMemberDeductAmt > 0) && !selectedProfileCustomer?.isMember) {
      abortSubmit("Customer is not a member. Cannot use Deduct Member payment channel.");
      return;
    }

    if (!isAlreadyPaidJob && (paymentChannel === "Deduct Member" || splitMemberDeductAmt > 0) && isMemberWalletDisallowedByPromo) {
      abortSubmit(
        hasWinterBeddingPromoInCart
          ? "โปรโมชั่น Winter Bedding Set ฿899 ชำระได้เฉพาะเงินสด / โอนเงิน / บัตรเครดิต เท่านั้น (ห้ามหักเครดิต Member)"
          : `โปรโมชั่น ${appliedPromo?.code || ""} ไม่สามารถชำระด้วยเครดิตสมาชิก (Deduct Member) ได้ กรุณาเลือกชำระด้วยเงินสด โอนเงิน หรือบัตรเครดิต`
      );
      return;
    }

    if (!isAlreadyPaidJob && hasWinterBeddingPromoInCart) {
      const promoItem = dialogCart.find(isWinterBeddingPromoItem);
      if (promoItem && Number(promoItem.quantity) > 1) {
        abortSubmit("โปรโมชั่น Winter Bedding Set ฿899 จำกัด 1 สิทธิ์ (1 เซ็ต) ต่อลูกค้าตลอดรายการ");
        return;
      }
      const winterCamp = promoCampaigns.find((c) => c.id === WINTER_BEDDING_CAMPAIGN_ID);
      if (winterCamp && winterCamp.enabled === false) {
        abortSubmit("แคมเปญ Winter Bedding Set ฿899 ถูกปิดใช้งานอยู่");
        return;
      }
      const usage = hasCustomerUsedWinterBeddingPromo(
        jobs,
        selectedProfileCustomer || { name: customerName, phone: customerPhone },
        editingJobId
      );
      if (usage.used) {
        abortSubmit(`ลูกค้าท่านนี้ใช้สิทธิ์ Winter Bedding Set ฿899 ครบ 1 ครั้งแล้ว (ออเดอร์ #${usage.existingJobId})`);
        return;
      }
    }

    if (isNewDeduction) {
      if (isWalletExpired(selectedProfileCustomer)) {
        abortSubmit("Wallet ของลูกค้ารายนี้หมดอายุการใช้งานแล้ว ไม่สามารถตัดเงินได้ กรุณาให้ลูกค้า Top Up เพื่อต่ออายุ");
        return;
      }
      const currentBalance = selectedProfileCustomer?.creditBalance || 0;
      if (currentBalance < effectiveMemberDeduct) {
        abortSubmit(`ยอดเงิน Wallet ไม่เพียงพอ (มี ${formatBaht(currentBalance)}, ต้องการ ${formatBaht(effectiveMemberDeduct)})`);
        return;
      }
    }

    if (isPayment && paymentChannel === "Split Payment") {
      if (splitPayments.length < 2) {
        abortSubmit("กรุณาระบุช่องทางการแบ่งชำระอย่างน้อย 2 ช่องทาง หรือเลือกช่องทางการชำระเงินแบบเดี่ยว");
        return;
      }
      const splitTotal = Math.round(splitPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0) * 100) / 100;
      if (Math.abs(splitTotal - Math.round(remainingToPay * 100) / 100) > 0.01) {
        abortSubmit(`ยอดรวมของการแบ่งชำระ (฿${splitTotal.toFixed(2)}) ไม่ตรงกับยอดที่ต้องชำระ (฿${remainingToPay.toFixed(2)}) กรุณากดแก้ไขยอดแบ่งชำระให้ตรงกับยอดบิล`);
        return;
      }
    }

    const currentCartHash = computeCartHash({
      items: dialogCart,
      serviceSpeed,
      fee,
      discountPercent: showDialogDiscount ? dialogDiscountPercent : 0,
      promoCode: appliedPromo?.code || promoCodeInput.trim() || null,
      promoDiscount: appliedPromo ? promoDiscountAmount : 0,
      vatType: dialogVatType,
      vatRate: dialogVatRate,
    });

    // Proforma should only be preserved/used if it was explicitly generated/exists
    let existingProformaNum = (proformaReceiptNumber && proformaReceiptNumber !== "DRAFT")
      ? cleanProformaNumber(proformaReceiptNumber)
      : (existingJob ? (cleanProformaNumber((existingJob as any).proformaNumber) || null) : null);

    const isRfJob = Boolean(targetEditingJobId && targetEditingJobId.startsWith("RF-"));
    const cleanOriginalId = targetEditingJobId ? formatJobDisplayId(targetEditingJobId).replace(/^RF-/i, "") : "";

    if (targetEditingJobId && isRfJob) {
      existingProformaNum = existingProformaNum || (cleanOriginalId ? `PR-${cleanOriginalId}` : generateProformaBaseNumber(targetEditingJobId));
    }

    const isNewJobProformaRequested = !editingJobId && (proformaReceiptNumber === "DRAFT" || proformaPressedSinceLastEdit);

    const rawExistingHash = (existingJob as any)?.proformaCartHash;
    const validExistingHash = rawExistingHash && rawExistingHash.includes('"speed":') ? rawExistingHash : null;
    const baseCartHashToCompare = validExistingHash || lastProformaCartHash;
    const isCartChangedFromLastProforma = Boolean(
      baseCartHashToCompare
        ? currentCartHash !== baseCartHashToCompare
        : existingJob && (
            Math.abs((Number(existingJob.totalAmount) || 0) - calculatedTotal) > 0.01 ||
            (existingJob.itemsJson && (() => {
              try {
                const oldArr = JSON.parse(existingJob.itemsJson);
                return computeCartHash({ items: oldArr }) !== computeCartHash({ items: dialogCart });
              } catch {
                return false;
              }
            })()) ||
            Math.abs((Number(existingJob.fee) || 0) - fee) > 0.01
          )
    );
    const isProformaCurrentForCart = Boolean(
      proformaPressedSinceLastEdit && (!lastProformaCartHash || currentCartHash === lastProformaCartHash)
    );

    const hasActualItems = Boolean((itemsPayload && itemsPayload.length > 0) || (dialogCart && dialogCart.length > 0));

    // [PROFORMA EDIT GUARD - Option C]:
    // When an order already has a Proforma INV in the system, and the user modified cart items / fee / discount / total
    // without pressing the Proforma Receipt button for this new cart state, prompt confirmation before saving!
    if (
      !isPayment &&
      !options?.confirmProformaOnSave &&
      editingJobId &&
      !isAlreadyPaidJob &&
      !isExistingCancelled &&
      existingProformaNum &&
      isCartChangedFromLastProforma &&
      !isProformaCurrentForCart
    ) {
      const nextRev = (proformaRevision !== null ? proformaRevision : (isRfJob ? 1 : 0)) + 1;
      isSubmittingLockRef.current = false;
      setIsSubmitting(false);
      setProformaConfirmModal({
        open: true,
        source: "save_changes",
        isNewRevision: true,
        proformaNumber: existingProformaNum,
        targetRevision: nextRev,
        totalAmount: calculatedTotal,
        itemCount: dialogCart.length,
      });
      return;
    }

    let targetProformaNum: string | null = null;
    let effectiveProformaRevision: number | null = null;
    let effectiveProformaCartHash: string | null = null;

    if (isPayment) {
      // ── Payment flow (Pay button clicked) ───────────────────────────
      // Rule: Paid job always has a paired Proforma ONLY IF it has actual laundry items!
      // If there are NO actual items (e.g. initial booking with delivery fee only), do NOT auto-generate proforma!
      const hasPriorProforma = Boolean(existingProformaNum || (proformaPressedSinceLastEdit && proformaReceiptNumber && proformaReceiptNumber !== "DRAFT"));

      if (!hasActualItems && !proformaPressedSinceLastEdit) {
        // Guard: 0-item job (delivery fee only) must NEVER auto-generate Proforma!
        targetProformaNum = existingProformaNum || null;
        effectiveProformaRevision = proformaRevision;
        effectiveProformaCartHash = (existingJob as any)?.proformaCartHash || null;
      } else if (hasPriorProforma) {
        targetProformaNum = existingProformaNum || (proformaReceiptNumber && proformaReceiptNumber !== "DRAFT" ? cleanProformaNumber(proformaReceiptNumber) : null);
        if (!targetProformaNum && targetEditingJobId) {
          targetProformaNum = generateProformaBaseNumber(targetEditingJobId);
        }

        if (isCartChangedFromLastProforma && !isProformaCurrentForCart) {
          // Items were edited and user clicked Pay directly (or edited after pressing Proforma) -> Auto-bump revision!
          effectiveProformaRevision = (proformaRevision !== null ? proformaRevision : (isRfJob ? 1 : 0)) + 1;
          effectiveProformaCartHash = currentCartHash;
        } else {
          effectiveProformaRevision = isRfJob ? Math.max(1, proformaRevision ?? 1) : (proformaRevision ?? 0);
          effectiveProformaCartHash = currentCartHash;
        }
      } else {
        // Job NEVER had a Proforma before, but user clicked Pay with actual items:
        // Rule: Create Proforma Rev 0 paired with it!
        targetProformaNum = targetEditingJobId ? generateProformaBaseNumber(targetEditingJobId) : null;
        effectiveProformaRevision = isRfJob ? 1 : 0;
        effectiveProformaCartHash = currentCartHash;
      }

      setProformaReceiptNumber(targetProformaNum);
      setProformaRevision(effectiveProformaRevision);
      setLastProformaCartHash(effectiveProformaCartHash);
      if (lastPaidProformaInfoRef) {
        lastPaidProformaInfoRef.current = targetProformaNum ? { id: targetProformaNum, rev: effectiveProformaRevision ?? 0 } : null;
      }
    } else {
      // ── Save Changes flow (isPayment === false) ────────────────────
      // Rule: Revision stays same ONLY if user pressed Proforma AFTER the most recent cart edit.
      // If user edited items/weights AFTER pressing Proforma (or on a job that already has a Proforma), bump revision!
      if (isProformaCurrentForCart) {
        targetProformaNum = (proformaReceiptNumber && proformaReceiptNumber !== "DRAFT")
          ? cleanProformaNumber(proformaReceiptNumber)
          : (targetEditingJobId ? generateProformaBaseNumber(targetEditingJobId) : null);
        effectiveProformaRevision = isRfJob ? Math.max(1, proformaRevision ?? 1) : (proformaRevision ?? 0);
        effectiveProformaCartHash = currentCartHash;
      } else if (existingProformaNum || proformaPressedSinceLastEdit) {
        targetProformaNum = existingProformaNum || (targetEditingJobId ? generateProformaBaseNumber(targetEditingJobId) : null);
        if (isCartChangedFromLastProforma && !isAlreadyPaidJob) {
          // Smart Auto-Regen: Items / weights / fee changed on unpaid job with existing proforma -> bump revision!
          effectiveProformaRevision = (proformaRevision !== null ? proformaRevision : (isRfJob ? 1 : 0)) + 1;
          effectiveProformaCartHash = currentCartHash;
        } else {
          effectiveProformaRevision = isRfJob ? Math.max(1, proformaRevision ?? 1) : (proformaRevision ?? 0);
          effectiveProformaCartHash = (existingJob as any)?.proformaCartHash || lastProformaCartHash || currentCartHash;
        }
      } else {
        // Job had NO proforma and user did NOT press Proforma button -> keep null!
        targetProformaNum = null;
        effectiveProformaRevision = null;
        effectiveProformaCartHash = null;
      }

      setProformaReceiptNumber(targetProformaNum);
      setProformaRevision(effectiveProformaRevision);
      setLastProformaCartHash(effectiveProformaCartHash);
    }
    const cannotDeduct = !isAlreadyPaidJob && isPayment && (
      (paymentChannel === "Deduct Member" && (((selectedProfileCustomer?.creditBalance || 0) < remainingToPay) || isWalletExpired(selectedProfileCustomer))) ||
      (isSplitPayment && splitMemberDeductAmt > 0 && (((selectedProfileCustomer?.creditBalance || 0) < splitMemberDeductAmt) || isWalletExpired(selectedProfileCustomer)))
    );

    // Billing stage transition guard on save:
    // Orders in Billing stage can only advance to the next stage by CSO, Admin, or Branch Manager, with Bill Sent clicked.
    const isCurrentlyInBilling = existingJob && existingJob.status === "billing" && (!existingJob.subStatus || existingJob.subStatus === "billing");
    const isAdvancingToNextStage = false;
    if (isCurrentlyInBilling && isAdvancingToNextStage) {
      if (!canAdvanceBilling) {
        toast.error("Orders in Billing stage can only be moved to the next stage by CSO, Admin, or Branch Managers");
        setIsSubmitting(false);
        return;
      }
      let isBillSentCheck = Boolean(isRewashJob || isRewashOrNoChargeJob(existingJob) || isSplitDeliveryChildJob(existingJob));
      if (!isBillSentCheck && existingJob.adminNotesJson) {
        try {
          const p = JSON.parse(existingJob.adminNotesJson);
          if (p && typeof p === "object") isBillSentCheck = Boolean(p.isBillSent);
        } catch {}
      }
      if (!isBillSentCheck) {
        toast.error("Cannot move to next stage: Bill must be marked as Sent to Customer first (Bill Sent ✓)");
        setIsSubmitting(false);
        return;
      }
    }

    if (!editingJobId && !canCreatePickupOrder && (isPickup || !isWalkIn)) {
      toast.error("เฉพาะ Admin / CSO เท่านั้นที่สามารถเปิดงานแบบ Pickup ได้ (ผู้จัดการหน้าร้านต้องเปิดเป็น Walk-In)");
      setIsSubmitting(false);
      return;
    }

    const isSplitChildJob = Boolean(editingJobId && existingJob && isSplitDeliveryChildJob(existingJob));
    const isNoChargePrepaidJob = Boolean(isRewashJob || isSplitChildJob);

    // Trigger upload promises concurrently ONLY AFTER all early-return validation & Proforma confirmation modal checks pass
    const bagUploadPromise = uploaderRef.current ? uploaderRef.current.startUpload() : Promise.resolve(finalBagImageUrls);
    const billUploadPromise = billUploaderRef.current ? billUploaderRef.current.startUpload() : Promise.resolve(finalBillImageUrls);
    const pickupUploadPromise = (isAdmin && pickupUploaderRef.current) ? pickupUploaderRef.current.startUpload() : Promise.resolve(pickupProofImageUrls);
    const deliveryUploadPromise = (isAdmin && deliveryUploaderRef.current) ? deliveryUploaderRef.current.startUpload() : Promise.resolve(deliveryProofImageUrls);

    const newJobData: any = {


      isStuck,
      createdAt: effectiveCreatedAt,
      discount: isNoChargePrepaidJob ? 0 : (discountVal + (appliedPromo ? promoDiscountAmount : 0)),
      discountPercent: (!isNoChargePrepaidJob && showDialogDiscount) ? dialogDiscountPercent : 0,
      customerId: selectedProfileCustomer?.id || (existingJob ? existingJob.customerId : null) || null,
      items: itemsPayload,
      type: (isAlreadyPaidJob && existingJob?.type)
        ? existingJob.type
        : (isWalkIn ? (isDelivery ? "delivery" : "in_store") : ((isPickup && isDelivery) ? "full_service" : (isPickup ? "pickup" : (isDelivery ? "delivery" : "in_store")))),
      subStatus: isWalkIn && !editingSubStatus ? "billing" : editingSubStatus,
      source: isWalkIn ? "pos" : "app",
      status: (() => {
        const isNoService = !isPickup && !isDelivery && !isWalkIn;
        // Package/Online sale — no service type selected
        if (isNoService) {
          return (paymentMethod === 'paid' || isNoChargePrepaidJob) ? 'completed' : 'tba';
        }
        // Normal laundry job: when marked 'ready', move to 'delivery' status for all jobs (including Walk-In)
        // so that finished laundry waits in Delivery column for actual handover to customer
        if (!isAlreadyCompleted && editingSubStatus === 'ready') {
          return 'delivery';
        }
        // If creating a new Delivery-only job, start directly in Process (billing)
        if (!editingJobId && !isPickup && isDelivery) {
          return 'billing';
        }
        // For existing jobs, keep current status. For new jobs, let api.ts decide (tba vs pending based on creatorRole)
        return (editingJobId && existingJob) ? existingJob.status : undefined;
      })(),
      laundryTypes: derivedLaundryTypes,

      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      pickupLocation: isPickup ? (() => {
        const baseLoc = stripRoomSuffix(pickupLoc);
        const cleanRoom = (pickupRoom || "").replace(/^Room\s*/i, '').trim();
        return cleanRoom ? `${baseLoc} (Room ${cleanRoom})` : baseLoc;
      })() : shop.address,
      dropoffLocation: isDelivery ? (() => {
        const baseLoc = stripRoomSuffix(deliveryLoc);
        const cleanRoom = (deliveryRoom || "").replace(/^Room\s*/i, '').trim();
        return cleanRoom ? `${baseLoc} (Room ${cleanRoom})` : baseLoc;
      })() : shop.address,
      pickupCoords: isPickup ? pickupCoords : shop.coords,
      dropoffCoords: isDelivery ? deliveryCoords : shop.coords,
      scheduledAt: (isPickup ? validPickupDate : (isDelivery ? validDeliveryDate : null)) || new Date(),
      pickupScheduledAt: isPickup ? validPickupDate : null,
      pickupScheduledEndAt: isPickup && validPickupDate ? new Date(validPickupDate.getTime() + 30 * 60000) : null,
      deliveryScheduledAt: isDelivery ? validDeliveryDate : null,
      deliveryScheduledEndAt: isDelivery && validDeliveryDate ? new Date(validDeliveryDate.getTime() + 30 * 60000) : null,
      pickupRiderId: isPickup ? pickupRiderId || null : null,
      deliveryRiderId: isDelivery ? deliveryRiderId || null : null,
      paymentMethod: null, // paymentMethod field is legacy — use isPaid + paymentChannel instead
      isPaid: isExistingCancelled ? Boolean(existingJob?.isPaid) : (isNoChargePrepaidJob ? true : (cannotDeduct ? false : (isPaidJob || (isPayment && remainingToPay <= 0) || (isPayment && alreadyPaidTotal + remainingToPay >= calculatedTotal) || (alreadyPaidTotal >= calculatedTotal && calculatedTotal > 0) || ((isWalkIn || isMemberChannelSelected) ? false : paymentMethod === 'paid')))),
      isShopPaid: isExistingCancelled ? Boolean(existingJob?.isShopPaid) : (isNoChargePrepaidJob ? true : (cannotDeduct ? false : (isPaidJob || (isPayment && remainingToPay <= 0) || (isPayment && alreadyPaidTotal + remainingToPay >= calculatedTotal) || (alreadyPaidTotal >= calculatedTotal && calculatedTotal > 0) || (editingJobId ? Boolean(existingJob?.isShopPaid) : false)))),

      fee: isNoChargePrepaidJob ? 0 : ((isAlreadyPaidJob && existingJob && !isCartChangedFromLastProforma && !isPayment) ? (existingJob.fee ?? 0) : fee),
      totalAmount: isNoChargePrepaidJob ? 0 : ((isAlreadyPaidJob && existingJob && !isCartChangedFromLastProforma && !isPayment) ? (Number(existingJob.totalAmount) || 0) : calculatedTotal),
      billNo: billNo?.trim() || null,
      serviceType: dialogCart[0]?.id || "wash_fold",

      pickupDistance: isPickup ? pickupDist : 0,
      deliveryDistance: isDelivery ? deliveryDist : 0,
      distance: (isDelivery && deliveryDist) ? deliveryDist : (isPickup ? pickupDist : 0),
      shiftId: targetShiftId,
      pickupCommission: (isRewashJob || noRiderCommission || isSplitChildJob || isThirdPartyRiderId(pickupRiderId))
        ? 0
        : (isPickup 
          ? ((editingJobId && existingJob && (existingJob.status === 'billing' || existingJob.status === 'delivery' || existingJob.status === 'completed') && (existingJob.pickupCommission ?? 0) > 0) 
              ? (existingJob.pickupCommission ?? 0) 
              : calculateRiderCommission({
                  customer: selectedProfileCustomer || (editingJobId ? findMatchingCustomer(customers, { customerId: existingJob?.customerId, customerName: existingJob?.customerName, customerPhone: existingJob?.customerPhone }) : null),
                  isPickup,
                  pickupDist,
                  isDelivery,
                  deliveryDist,
                  systemSettings,
                  branchId: shop?.id,
                  area: shop?.area,
                  branchName: shop?.name,
                  isVIP: Boolean(selectedVIPLabel),
                  isFreeDelivery: activeIsFreeDelivery,
                  isRewash: isRewashJob,
                  noRiderCommission,
                }).pickupCommission) 
          : 0),
      deliveryCommission: (isRewashJob || noRiderCommission || isThirdPartyRiderId(deliveryRiderId))
        ? 0
        : (isDelivery 
          ? ((editingJobId && existingJob && (existingJob.status === 'completed' || existingJob.legs?.deliveryOutbound?.status === 'completed') && (existingJob.deliveryCommission ?? 0) > 0) 
              ? (existingJob.deliveryCommission ?? 0) 
              : calculateRiderCommission({
                  customer: selectedProfileCustomer || (editingJobId ? findMatchingCustomer(customers, { customerId: existingJob?.customerId, customerName: existingJob?.customerName, customerPhone: existingJob?.customerPhone }) : null),
                  isPickup,
                  pickupDist,
                  isDelivery,
                  deliveryDist,
                  systemSettings,
                  branchId: shop?.id,
                  area: shop?.area,
                  branchName: shop?.name,
                  isVIP: Boolean(selectedVIPLabel),
                  isFreeDelivery: isSplitChildJob ? false : activeIsFreeDelivery,
                  isRewash: isRewashJob,
                  noRiderCommission,
                }).deliveryCommission) 
          : 0),
      remark: Array.from(new Set([
        targetProformaNum ? `Proforma: ${cleanProformaNumber(targetProformaNum)}${effectiveProformaRevision !== null && effectiveProformaRevision > 0 ? `-R${effectiveProformaRevision}` : ""}` : "",
        isRewashJob ? (rewashFromJobId ? `Rewash #${rewashFromJobId}` : "Rewash") : "",
        (noRiderCommission || isRewashJob) ? "No Rider Comm" : "",
        ...customRemarks,
        (!isNoChargePrepaidJob && showDialogDiscount) ? "Discount: on" : "",
        activeIsFreeDelivery ? "Free Delivery" : "",
        serviceSpeed === "express_50" ? "Express 50%" : "",
        serviceSpeed === "express_100" ? "Express 100%" : "",
        isPickup ? (isPickupLobby ? "Pickup: Leave at Lobby" : (isPickupMeet ? "Pickup: Meet up" : "")) : "",
        isDelivery ? (isDeliveryLobby ? "Delivery: Leave at Lobby" : (isDeliveryMeet ? "Delivery: Meet up" : "")) : "",
        (!isNoChargePrepaidJob && dialogVatType !== "none") ? `VAT: ${dialogVatType} (${dialogVatRate}%)` : "",
        isTaxInvoiceRequested ? "Req Tax Inv" : "",
        (!isNoChargePrepaidJob && (showDialogDiscount || appliedPromo || promoCodeInput.trim())) ? (
          appliedPromo
            ? `Promo: ${appliedPromo.code} (${appliedPromo.discountTarget}:${promoDiscountAmount})`
            : (promoCodeInput.trim() ? `Promo: ${promoCodeInput.trim().toUpperCase()}` : "")
        ) : "",
      ].filter(Boolean))).join(" | ") || null,
      adminNotesJson: (() => {
        const finalPayments = [...existingPayments];

        if (isPayment && remainingToPay > 0 && !isNoChargePrepaidJob) {
          const rawCashReceived = dialogReceivedCash.trim() !== "" ? parseFloat(dialogReceivedCash) : NaN;
          if (isSplitPayment) {
            splitPayments.forEach((sp) => {
              const pMethod = mapChannelNameToMethod(sp.channel, getPaymentChannels(systemSettings));
              const spAmt = Number(sp.amount) || 0;
              const isCashLeg = pMethod === "cash" || (sp.channel || "").toLowerCase().includes("cash");
              const effReceived = isCashLeg && spAmt > 0
                ? (!isNaN(rawCashReceived) && rawCashReceived >= spAmt - 0.01 ? Math.round(rawCashReceived * 100) / 100 : spAmt)
                : undefined;
              const effChange = effReceived !== undefined ? Math.max(0, Math.round((effReceived - spAmt) * 100) / 100) : undefined;
              finalPayments.push({
                id: sp.id || (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `pay-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`),
                amount: spAmt,
                method: pMethod,
                channel: sp.channel,
                timestamp: new Date().toISOString(),
                shiftId: targetShiftId,
                paidBy: user?.name || user?.email || "Admin",
                note: sp.note || null,
                ...(effReceived !== undefined ? { received: effReceived, change: effChange } : {}),
              });
            });
          } else {
            const pMethod = mapChannelNameToMethod(paymentChannel, getPaymentChannels(systemSettings));
            const isCashLeg = pMethod === "cash" || (paymentChannel || "").toLowerCase().includes("cash");
            const effReceived = isCashLeg && remainingToPay > 0
              ? (!isNaN(rawCashReceived) && rawCashReceived >= remainingToPay - 0.01 ? Math.round(rawCashReceived * 100) / 100 : remainingToPay)
              : undefined;
            const effChange = effReceived !== undefined ? Math.max(0, Math.round((effReceived - remainingToPay) * 100) / 100) : undefined;
            finalPayments.push({
              id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `pay-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
              amount: remainingToPay,
              method: pMethod,
              channel: paymentChannel || "Cash / COD",
              timestamp: new Date().toISOString(),
              shiftId: targetShiftId,
              paidBy: user?.name || user?.email || "Admin",
              ...(effReceived !== undefined ? { received: effReceived, change: effChange } : {}),
            });
          }
        }

        const cleanLogs = finalAdminLogs.map(({ isNew, ...rest }) => rest);
        const isDismissedAutoPromoToSave = Boolean(
          !appliedPromo && !promoCodeInput.trim() && (userDismissedPromo || existingParsedNotes?.dismissedAutoPromo)
        );
        const notesObj: any = {
          ...existingParsedNotes,
          notes: cleanLogs,
          isTaxInvoiceRequested,
          isRewash: Boolean(isRewashJob),
          rewashFromJobId: isRewashJob ? (rewashFromJobId || null) : null,
          noRiderCommission: Boolean(noRiderCommission || isRewashJob),
          hangerCount: hasHanger ? Math.max(0, Number(hangerCount) || 0) : 0,
          foldedCount: hasFolded ? Math.max(0, Number(foldedCount) || 0) : 0,
          processingBranchId: (processingBranchId && processingBranchId !== shop.id) ? processingBranchId : null,
          contactChannel: dialogContactChannel || existingParsedNotes?.contactChannel || null,
          customerLineId: dialogContactChannel === "whatsapp" ? null : (isRealContactValue(dialogLineProfileId) ? dialogLineProfileId.trim() : null),
          customerWhatsappId: dialogContactChannel === "line" ? null : (isRealContactValue(dialogWhatsappId) ? dialogWhatsappId.trim() : null),
          dismissedAutoPromo: isDismissedAutoPromoToSave,
          thirdPartyPickup: (isPickup && isThirdPartyRiderId(pickupRiderId))
            ? normalizeThirdPartyLegInfo(pickupRiderId, {
                vendorName: pickupThirdParty.vendorName,
                trackingUrl: pickupThirdParty.trackingUrl,
                cost: pickupThirdParty.cost !== "" ? Number(pickupThirdParty.cost) : null,
              })
            : null,
          thirdPartyDelivery: (isDelivery && isThirdPartyRiderId(deliveryRiderId))
            ? normalizeThirdPartyLegInfo(deliveryRiderId, {
                vendorName: deliveryThirdParty.vendorName,
                trackingUrl: deliveryThirdParty.trackingUrl,
                cost: deliveryThirdParty.cost !== "" ? Number(deliveryThirdParty.cost) : null,
              })
            : null,
        };
        if (isPayment) {
          notesObj.shopPaidBy = user?.name || user?.email || "Admin";
        } else if (!existingParsedNotes?.shopPaidBy && isNoChargePrepaidJob) {
          notesObj.shopPaidBy = user?.name || user?.email || "Admin";
        }
        if (isNoChargePrepaidJob) {
          notesObj.isBillSent = true;
        }
        if (false && editingSubStatus && ['wash', 'dry', 'iron', 'ready'].includes(editingSubStatus || '')) {
          notesObj.kanbanStage = 'process';
        } else if (editingSubStatus === 'billing' && existingJob?.status !== 'delivery') {
          notesObj.kanbanStage = 'billing';
        }
        if (finalPayments.length > 0) {
          notesObj.payments = finalPayments;
        }
        return JSON.stringify(notesObj);
      })(),

      branchId: shop.id,
      paymentChannel: isRewashJob ? "Rewash / No Charge" : (isSplitChildJob ? "Pre-paid / Split Delivery" : (isSplitPayment ? "Split Payment" : (paymentChannel || null))),
      proformaReceiptNumber: (targetProformaNum && targetProformaNum !== "DRAFT") ? targetProformaNum : null,
      proformaNumber: (targetProformaNum && targetProformaNum !== "DRAFT") ? targetProformaNum : null,
      proformaRevision: targetProformaNum ? (effectiveProformaRevision !== null ? effectiveProformaRevision : 0) : null,
      proformaCartHash: targetProformaNum ? effectiveProformaCartHash : null,
      creatorRole: editingJobId && existingJob ? ((existingJob as any).creatorRole || (user?.role === 'admin' ? 'admin' : (isCSO ? 'cso' : user?.role))) : (user?.role === 'admin' ? 'admin' : (isCSO ? 'cso' : user?.role)),
      createdBy: editingJobId && existingJob ? (existingJob.createdBy || user?.name || user?.email || "Admin") : (user?.name || user?.email || "Admin"),
      cashPlaced: (paymentChannel === "Cash / COD" && paymentMethod === "unpaid") ? cashPlaced : false,
      actorId: user?.id,
      actorName: user?.name || user?.email,
      actorRole: user?.role
    };
    if (targetEditingJobId && existingJob) {
      newJobData.bagImageUrl = existingJob.bagImageUrl || null;
      newJobData.billImageUrl = existingJob.billImageUrl || null;
      newJobData.pickupProofImageUrl = existingJob.pickupProofImageUrl || null;
      newJobData.deliveryProofImageUrl = existingJob.deliveryProofImageUrl || null;
      newJobData.proofImageUrl = existingJob.proofImageUrl || null;
    }

    try {
      let savedJobId = targetEditingJobId;
      if (isEditMode && targetEditingJobId) {
        const payload: Partial<Job> = {};
        if (originalJobRef.current) {
          const orig = originalJobRef.current as any;
          const data = newJobData as any;

          // Normalize untouched derived fields so true field-level diffing ONLY sends fields the user actually modified
          const toRoundedMinStr = (val: any) => {
            if (!val) return '';
            const d = val instanceof Date ? val : new Date(val);
            if (isNaN(d.getTime())) return '';
            return format(roundToNearest30(d), "yyyy-MM-dd'T'HH:mm");
          };
          if (pickupScheduledTime === (orig._initialPickupTimeStr || toRoundedMinStr(orig.pickupScheduledAt || orig.scheduledAt))) {
            data.pickupScheduledAt = orig.pickupScheduledAt;
            data.pickupScheduledEndAt = orig.pickupScheduledEndAt;
            data.scheduledAt = orig.scheduledAt;
          }
          if (deliveryScheduledTime === (orig._initialDeliveryTimeStr || toRoundedMinStr(orig.deliveryScheduledAt))) {
            data.deliveryScheduledAt = orig.deliveryScheduledAt;
            data.deliveryScheduledEndAt = orig.deliveryScheduledEndAt;
          }

          const normItems = (arr: any) => {
            const list = Array.isArray(arr) ? arr : (typeof arr === 'string' && arr ? (() => { try { return JSON.parse(arr); } catch { return []; } })() : []);
            return JSON.stringify(list.map((i: any) => ({
              name: i.name || '',
              quantity: Number(i.quantity) || 0,
              price: Number(i.price) || 0,
              serviceId: i.serviceId || i.id || '',
            })));
          };
          if (normItems(orig.items || orig.itemsJson) === normItems(data.items)) {
            data.items = orig.items;
            data.serviceType = orig.serviceType;
          }

          const normLT = (v: any) => (Array.isArray(v) ? v : (typeof v === 'string' && v.trim() ? v.split(',') : [])).map((s: string) => s.trim()).filter(Boolean).sort().join(',');
          if (normLT(orig.laundryTypes) === normLT(data.laundryTypes)) {
            data.laundryTypes = orig.laundryTypes;
          }

          const normAdminNotes = (raw: any) => {
            if (!raw) return JSON.stringify({ notes: [], payments: [], isTaxInvoiceRequested: false, isRewash: false, rewashFromJobId: null, noRiderCommission: false, hangerCount: 0, foldedCount: 0, processingBranchId: null, dismissedAutoPromo: false });
            try {
              const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
              const notes = (Array.isArray(p) ? p : (Array.isArray(p?.notes) ? p.notes : [])).map(({ isNew, ...rest }: any) => rest);
              const payments = Array.isArray(p?.payments) ? p.payments : [];
              const isTax = Boolean(p?.isTaxInvoiceRequested);
              const isRewash = Boolean(p?.isRewash);
              const rewashFromJobId = p?.rewashFromJobId || null;
              const noRiderCommission = Boolean(p?.noRiderCommission);
              const hangerCountVal = Math.max(0, Number(p?.hangerCount) || 0);
              const foldedCountVal = Math.max(0, Number(p?.foldedCount) || 0);
              const processingBranchIdVal = p?.processingBranchId || null;
              const contactChannelVal = p && typeof p === 'object' && 'contactChannel' in p ? (p.contactChannel ?? null) : (orig._initialContactChannel ?? null);
              const customerLineIdVal = p && typeof p === 'object' && 'customerLineId' in p ? (p.customerLineId ?? null) : (orig._initialLineId ?? null);
              const customerWhatsappIdVal = p && typeof p === 'object' && 'customerWhatsappId' in p ? (p.customerWhatsappId ?? null) : (orig._initialWhatsappId ?? null);
              const dismissedAutoPromoVal = Boolean(p?.dismissedAutoPromo);
              const thirdPartyPickupVal = p?.thirdPartyPickup || null;
              const thirdPartyDeliveryVal = p?.thirdPartyDelivery || null;
              return JSON.stringify({ notes, payments, isTaxInvoiceRequested: isTax, isRewash, rewashFromJobId, noRiderCommission, hangerCount: hangerCountVal, foldedCount: foldedCountVal, processingBranchId: processingBranchIdVal, contactChannel: contactChannelVal, customerLineId: customerLineIdVal, customerWhatsappId: customerWhatsappIdVal, dismissedAutoPromo: dismissedAutoPromoVal, thirdPartyPickup: thirdPartyPickupVal, thirdPartyDelivery: thirdPartyDeliveryVal });
            } catch {
              return String(raw);
            }
          };
          if (!adminNoteInput.trim() && !isPayment && normAdminNotes(orig.adminNotesJson) === normAdminNotes(data.adminNotesJson)) {
            data.adminNotesJson = orig.adminNotesJson;
          }

          const origPCoord = orig.pickupCoords || { lat: orig.pickupLat || 0, lng: orig.pickupLng || 0 };
          if (data.pickupCoords && Math.abs(Number(origPCoord.lat || 0) - Number(data.pickupCoords.lat || 0)) < 0.00001 && Math.abs(Number(origPCoord.lng || 0) - Number(data.pickupCoords.lng || 0)) < 0.00001) {
            data.pickupCoords = orig.pickupCoords;
          }
          const origDCoord = orig.dropoffCoords || { lat: orig.dropoffLat || 0, lng: orig.dropoffLng || 0 };
          if (data.dropoffCoords && Math.abs(Number(origDCoord.lat || 0) - Number(data.dropoffCoords.lat || 0)) < 0.00001 && Math.abs(Number(origDCoord.lng || 0) - Number(data.dropoffCoords.lng || 0)) < 0.00001) {
            data.dropoffCoords = orig.dropoffCoords;
          }
          
          const fieldsToCompare = [
            'isStuck', 'customerId', 'type', 'status', 'subStatus', 'source', 'customerName', 'customerPhone',
            'pickupLocation', 'dropoffLocation', 'pickupCoords', 'dropoffCoords', 'scheduledAt',
            'pickupScheduledAt', 'pickupScheduledEndAt', 'deliveryScheduledAt', 'deliveryScheduledEndAt',
            'pickupRiderId', 'deliveryRiderId', 'isPaid', 'fee', 'totalAmount', 'discount', 'discountPercent', 'serviceType',
            'pickupDistance', 'deliveryDistance', 'pickupCommission', 'deliveryCommission',
            'remark', 'adminNotesJson', 'branchId', 'createdBy', 'cashPlaced', 'shiftId',
            'bagImageUrl', 'billImageUrl', 'pickupProofImageUrl', 'deliveryProofImageUrl', 'proofImageUrl',
            'laundryTypes', 'items', 'paymentChannel', 'isShopPaid', 'billNo',
            'proformaNumber', 'proformaRevision', 'proformaCartHash',
            'walletBalanceAfter'
          ];
          
          fieldsToCompare.forEach(f => {
            if (data[f] !== undefined) {
              const oVal = orig[f];
              const nVal = data[f];
              let isChanged = false;
              
              if (oVal instanceof Date || nVal instanceof Date) {
                const oTime = oVal instanceof Date ? oVal.getTime() : (oVal ? new Date(oVal).getTime() : 0);
                const nTime = nVal instanceof Date ? nVal.getTime() : (nVal ? new Date(nVal).getTime() : 0);
                isChanged = oTime !== nTime;
              } else if (typeof oVal === 'object' || typeof nVal === 'object') {
                isChanged = JSON.stringify(oVal) !== JSON.stringify(nVal);
              } else {
                const normO = oVal === null || oVal === undefined ? '' : String(oVal);
                const normN = nVal === null || nVal === undefined ? '' : String(nVal);
                isChanged = normO !== normN;
              }
              
              if (isChanged) {
                payload[f as keyof Job] = nVal;
              }
            }
          });

          if (Object.keys(payload).length > 0) {
            (payload as any).actorId = user?.id;
            (payload as any).actorName = user?.name || user?.email;
            (payload as any).actorRole = user?.role;
            (payload as any).updatedAt = orig.updatedAt;
            (payload as any).expectedUpdatedAt = orig.updatedAt;
          }
        } else {
          Object.assign(payload, newJobData);
        }

        // Handle wallet adjustments for job updates (BEFORE saving job, so walletBalanceAfter is saved atomically with isShopPaid!)
        // Strictly trigger on explicit Pay button click (isPayment === true) — never deduct on simple Save
        const isShopPaidNow_update = isPayment;
        const wasShopPaidBefore_update = existingJob ? !!(existingJob as any).isShopPaid : false;
        // Capture customer wallet balance BEFORE any deduction occurs in this update cycle
        const walletBalanceBeforePay = selectedProfileCustomer
          ? (selectedProfileCustomer.creditBalance ?? 0)
          : undefined;
        if (isShopPaidNow_update && (!wasShopPaidBefore_update || remainingToPay > 0) && selectedProfileCustomer) {
          const deductAmt = isSplitPayment ? splitMemberDeductAmt : remainingToPay;
          if ((paymentChannel === "Deduct Member" || (isSplitPayment && splitMemberDeductAmt > 0)) && deductAmt > 0) {
            const currentBalance = selectedProfileCustomer.creditBalance || 0;
            if (currentBalance < deductAmt) {
              toast.error(`ยอดเงิน Wallet ไม่เพียงพอ (มี ${formatBaht(currentBalance)}, ต้องการ ${formatBaht(deductAmt)})`);
              setIsSubmitting(false);
              return;
            }
          }
          let balAdj = 0;
          if (isSplitPayment) {
            if (splitMemberDeductAmt > 0) balAdj -= splitMemberDeductAmt;
          } else if (paymentChannel === "Deduct Member") {
            balAdj -= remainingToPay;
          }
          const packageItems_u = !wasShopPaidBefore_update ? dialogCart.filter(item => item.category === "PACKAGE") : [];
          if (packageItems_u.length > 0) balAdj += packageItems_u.reduce((acc, item) => acc + (item.price * item.quantity), 0);
          payload.walletBalanceAfter = (selectedProfileCustomer.isMember ? (selectedProfileCustomer.creditBalance ?? 0) : null) as any;
          if (balAdj !== 0) {
            const isDeduct = balAdj < 0;
            const refDisplay = (existingJob as any)?.billNo || targetEditingJobId;
            const upd: Partial<Customer> & Record<string, any> = { 
              creditBalanceDelta: balAdj,
              walletTxType: isDeduct ? 'DEDUCT' : 'ADJUST_ADD',
              walletRefId: targetEditingJobId,
              walletRefType: 'job',
              actorId: user?.id || null,
              actorName: user?.name || user?.email || 'Staff',
              branchId: (existingJob as any)?.branchId || activeShop?.id || null,
              reason: isDeduct ? `Order Payment #${refDisplay}` : `Package Top-Up #${refDisplay}`,
            };
            if (balAdj > 0 && !selectedProfileCustomer.isMember) {
              upd.isMember = true;
              const pls = priceListStore.getSnapshot();
              const ml = pls.find(p => p.name.toLowerCase().includes("member"));
              if (ml) upd.priceListId = ml.id;
            }
            const updatedCust = await customerStore.updateCustomer(selectedProfileCustomer.id, upd);
            const confirmedBal = updatedCust?.creditBalance ?? ((selectedProfileCustomer.creditBalance || 0) + balAdj);
            payload.walletBalanceAfter = confirmedBal;
            setSelectedProfileCustomer(prev => prev ? { ...prev, creditBalance: confirmedBal, isMember: upd.isMember ?? prev.isMember, priceListId: upd.priceListId ?? prev.priceListId } : null);
            walletApprovalStore.refresh().catch(() => {});
            toast.success(`Customer wallet updated. New balance: ${formatBaht(confirmedBal)}`);
          }
        }

        // 1. Optimistic memory update & session backup FIRST (before awaiting uploads) so clicking Refresh never loses edits!
        if (Object.keys(payload).length > 0) {
          savePendingJobToSession(targetEditingJobId, payload);
          api.optimisticUpdate(targetEditingJobId, payload);
        }

        // 2. Complete uploads concurrently (with 20s safety cap so hung uploads cannot freeze the modal)
        const [bagUrls, billUrls, pickupUrls, deliveryUrls] = await Promise.race([
          Promise.all([
            bagUploadPromise,
            billUploadPromise,
            pickupUploadPromise,
            deliveryUploadPromise
          ]),
          new Promise<[string[], string[], string[], string[]]>((resolve) =>
            setTimeout(() => resolve([bagImageUrls, billImageUrls, pickupProofImageUrls, deliveryProofImageUrls]), 20000)
          ),
        ]);

        // Defense-in-depth: Ensure unauthorized roles cannot delete existing images
        let safeBagUrls = bagUrls;
        if (!canDeleteLaundryBags && origBagImageUrls.length > 0) {
          const missingBags = origBagImageUrls.filter(url => !safeBagUrls.includes(url));
          if (missingBags.length > 0) {
            safeBagUrls = [...missingBags, ...safeBagUrls];
          }
        }

        const isBillUrlBelongingToJob = (u: string, jobId: string | null) => {
          if (typeof u !== "string" || u.includes("proforma-DRAFT") || u.includes("/DRAFT/")) return false;
          if (!jobId) {
            return !u.includes("proforma-") && !u.includes("receipt-");
          }
          const cleanId = jobId.replace(/^RF-/i, "");
          if (u.includes("proforma-") && !u.includes(jobId) && !u.includes(cleanId)) return false;
          if (u.includes("receipt-") && !u.includes(jobId) && !u.includes(cleanId)) return false;
          return true;
        };

        let safeBillUrls = billUrls.filter(u => isBillUrlBelongingToJob(u, targetEditingJobId));
        if (!isAdmin && origBillImageUrls.length > 0) {
          const cleanOrigBills = origBillImageUrls.filter(url => isBillUrlBelongingToJob(url, targetEditingJobId));
          const missingBills = cleanOrigBills.filter(url => !safeBillUrls.includes(url));
          if (missingBills.length > 0) {
            safeBillUrls = [...missingBills, ...safeBillUrls];
          }
        }

        let safePickupUrls = pickupUrls;
        if (!isAdmin && origPickupProofImageUrls.length > 0) {
          const missingPickups = origPickupProofImageUrls.filter(url => !safePickupUrls.includes(url));
          if (missingPickups.length > 0) {
            safePickupUrls = [...missingPickups, ...safePickupUrls];
          }
        }

        let safeDeliveryUrls = deliveryUrls;
        if (!isAdmin && origDeliveryProofImageUrls.length > 0) {
          const missingDeliveries = origDeliveryProofImageUrls.filter(url => !safeDeliveryUrls.includes(url));
          if (missingDeliveries.length > 0) {
            safeDeliveryUrls = [...missingDeliveries, ...safeDeliveryUrls];
          }
        }

        const stripQuery = (u: string) => String(u || "").split("?")[0];
        const hasBaseUrl = (list: string[], url: string) => {
          const targetBase = stripQuery(url);
          return list.some(item => stripQuery(item) === targetBase);
        };

        if (JSON.stringify(safeBagUrls) !== JSON.stringify(origBagImageUrls)) {
          payload.bagImageUrl = (safeBagUrls.length > 0 ? JSON.stringify(safeBagUrls) : null) as any;
          if (canDeleteLaundryBags && origBagImageUrls.some(u => !hasBaseUrl(safeBagUrls, u))) {
            (payload as any).isExplicitImageDelete = true;
          }
        }
        const isItemsOrAmountChanged = Boolean(payload.items || payload.totalAmount !== undefined);
        if (isPayment || (isItemsOrAmountChanged && existingJob?.isPaid)) {
          safeBillUrls = safeBillUrls.filter(u => typeof u === "string" && !u.includes(`receipt-${targetEditingJobId}`) && !u.includes("/receipt-"));
          payload.billImageUrl = (safeBillUrls.length > 0 ? JSON.stringify(safeBillUrls) : null) as any;
          if (isAdmin && origBillImageUrls.some(u => !u.includes(`receipt-${targetEditingJobId}`) && !u.includes("/receipt-") && !hasBaseUrl(safeBillUrls, u))) {
            (payload as any).isExplicitImageDelete = true;
          }
        } else if (JSON.stringify(safeBillUrls) !== JSON.stringify(origBillImageUrls)) {
          payload.billImageUrl = (safeBillUrls.length > 0 ? JSON.stringify(safeBillUrls) : null) as any;
          if (isAdmin && origBillImageUrls.some(u => !hasBaseUrl(safeBillUrls, u))) {
            (payload as any).isExplicitImageDelete = true;
          }
        }
        if (JSON.stringify(safePickupUrls) !== JSON.stringify(origPickupProofImageUrls)) {
          payload.pickupProofImageUrl = (safePickupUrls.length > 0 ? JSON.stringify(safePickupUrls) : null) as any;
          if (isAdmin && origPickupProofImageUrls.some(u => !hasBaseUrl(safePickupUrls, u))) {
            (payload as any).isExplicitImageDelete = true;
          }
        }
        if (JSON.stringify(safeDeliveryUrls) !== JSON.stringify(origDeliveryProofImageUrls)) {
          payload.deliveryProofImageUrl = (safeDeliveryUrls.length > 0 ? JSON.stringify(safeDeliveryUrls) : null) as any;
          payload.proofImageUrl = (safeDeliveryUrls.length > 0 ? JSON.stringify(safeDeliveryUrls) : null) as any;
          if (isAdmin && origDeliveryProofImageUrls.some(u => !hasBaseUrl(safeDeliveryUrls, u))) {
            (payload as any).isExplicitImageDelete = true;
          }
        }

        // [AUTO-PROFORMA] Capture proforma ONLY IF:
        // 1. Proforma preview was explicitly requested in this session, OR
        // 2. Shop payment occurred (isShopPaid) AND job actually has laundry items!
        const isShopPaidNow = Boolean(
          cannotDeduct ? false : (
            isPaidJob || 
            (isPayment && remainingToPay <= 0) || 
            (isPayment && alreadyPaidTotal + remainingToPay >= calculatedTotal) || 
            (alreadyPaidTotal >= calculatedTotal && calculatedTotal > 0) || 
            (editingJobId ? Boolean(existingJob?.isShopPaid) : false)
          )
        );
        const shouldCaptureProforma = Boolean(
          targetProformaNum && 
          (proformaPressedSinceLastEdit || (isShopPaidNow && hasActualItems) || Boolean(options?.confirmProformaOnSave))
        );
        let resolvedFinalProformaNum = "";
        let resolvedFinalRevision = 0;
        let resolvedFinalCartHash = effectiveProformaCartHash;
        if (targetProformaNum) {
          let finalProformaNum = targetProformaNum!;
          if (targetEditingJobId.startsWith("RF-")) {
            finalProformaNum = cleanProformaNumber(finalProformaNum) || (cleanOriginalId ? `PR-${cleanOriginalId}` : generateProformaBaseNumber(targetEditingJobId));
          } else if (!finalProformaNum) {
            finalProformaNum = generateProformaBaseNumber(targetEditingJobId);
          }
          resolvedFinalProformaNum = cleanProformaNumber(finalProformaNum);
          resolvedFinalRevision = isRfJob ? Math.max(1, effectiveProformaRevision ?? 1) : (effectiveProformaRevision ?? 0);
          resolvedFinalCartHash = effectiveProformaCartHash;

          // Merge proforma metadata into main payload ONLY IF changed so we don't send unchanged fields!
          // CRITICAL: When items, fee, or totalAmount are in payload (or Proforma was pressed in this session),
          // always include proformaNumber, proformaRevision, and proformaCartHash so the backend Auto-Bump Guard
          // knows the exact revision already determined by the frontend and never falsely bumps rev0 -> rev1!
          const origPf = originalJobRef.current as any;
          const isPricingOrItemsInPayload = Boolean(
            payload.items !== undefined ||
            payload.totalAmount !== undefined ||
            payload.fee !== undefined ||
            proformaPressedSinceLastEdit
          );
          if (isPricingOrItemsInPayload || !origPf || (origPf.proformaNumber || null) !== (resolvedFinalProformaNum || null)) {
            (payload as any).proformaNumber = resolvedFinalProformaNum;
          }
          if (isPricingOrItemsInPayload || !origPf || (origPf.proformaRevision ?? null) !== (resolvedFinalRevision ?? null)) {
            (payload as any).proformaRevision = resolvedFinalRevision;
          }
          if (isPricingOrItemsInPayload || !origPf || (origPf.proformaCartHash || null) !== (resolvedFinalCartHash || null)) {
            (payload as any).proformaCartHash = resolvedFinalCartHash;
          }
        }

        // 3. Persist to DB and await confirmation (includes walletBalanceAfter and proforma metadata in a single call!)
        if (Object.keys(payload).length > 0) {
          (payload as any).actorId = user?.id;
          (payload as any).actorName = user?.name || user?.email;
          (payload as any).actorRole = user?.role;
          if ((originalJobRef.current as any)?.updatedAt) {
            (payload as any).updatedAt = (originalJobRef.current as any).updatedAt;
            (payload as any).expectedUpdatedAt = (originalJobRef.current as any).updatedAt;
          }
          savePendingJobToSession(targetEditingJobId, payload);
          const updatePromise = api.updateJob(targetEditingJobId, payload).then((saved) => {
            clearPendingJobFromSession(targetEditingJobId);
            if ((saved as any)?.updatedAt && originalJobRef.current && editingJobIdRef.current === targetEditingJobId) {
              (originalJobRef.current as any).updatedAt = (saved as any).updatedAt;
            }
            jobStore.notify();
            return saved;
          }).catch((err) => {
            const isConflictErr =
              Boolean(err?.isConflict) ||
              String(err?.message || '').includes('409') ||
              String(err?.message || '').toLowerCase().includes('conflict');
            if (isConflictErr) {
              clearPendingJobFromSession(targetEditingJobId);
            }
            throw err;
          });

          if (!isPayment) {
            let timedOut = false;
            const savedMainJob = await Promise.race([
              updatePromise,
              new Promise<null>((resolve) =>
                setTimeout(() => {
                  timedOut = true;
                  resolve(null);
                }, 5000)
              ),
            ]);
            if (timedOut) {
              updatePromise.catch((bgErr: any) => {
                const bgMsg = bgErr?.message || "เกิดข้อผิดพลาดในการบันทึกข้อมูล";
                toast.error(`บันทึกไม่สำเร็จ: ${bgMsg}`);
                api.fetchAndApplyJob(targetEditingJobId).catch(() => {});
              });
            } else if ((savedMainJob as any)?.updatedAt && originalJobRef.current && editingJobIdRef.current === targetEditingJobId) {
              (originalJobRef.current as any).updatedAt = (savedMainJob as any).updatedAt;
            }
          } else {
            await updatePromise;
          }
          jobStore.notify();
        }

        if (shouldCaptureProforma) {
          const finalProformaNum = resolvedFinalProformaNum;
          const finalRevision = resolvedFinalRevision;
          const finalCartHash = resolvedFinalCartHash;

          setProformaReceiptNumber(finalProformaNum);
          setProformaRevision(finalRevision);
          setLastProformaCartHash(finalCartHash);
          if (lastPaidProformaInfoRef) {
            lastPaidProformaInfoRef.current = { id: finalProformaNum, rev: finalRevision };
          }
          if (existingJob) {
            (existingJob as any).proformaNumber = finalProformaNum;
            (existingJob as any).proformaRevision = finalRevision;
            (existingJob as any).proformaCartHash = finalCartHash;
          }

          // Fire background capture of Proforma image if not yet captured for this revision
          const proformaFilename = `proforma-${finalProformaNum}-rev${finalRevision}.png`;
          const existingBillUrls: string[] = (() => {
            try {
              return existingJob?.billImageUrl ? JSON.parse(existingJob.billImageUrl) : [];
            } catch { return []; }
          })();
          const alreadyHasThisRev = existingBillUrls.some(u => u.includes(proformaFilename));

          if (!alreadyHasThisRev || (isPayment && isCartChangedFromLastProforma) || (isCartChangedFromLastProforma && !isAlreadyPaidJob)) {
            const proformaAdminNotesJson = (() => {
              try {
                const raw = existingJob?.adminNotesJson || newJobData.adminNotesJson;
                if (!raw) return undefined;
                const parsed = JSON.parse(raw);
                delete parsed.payments;
                return JSON.stringify(parsed);
              } catch {
                return undefined;
              }
            })();

            const proformaCapData = {
              ...formatJobToReceiptData({
                ...existingJob,
                id: targetEditingJobId,
                items: itemsPayload,
                itemsJson: JSON.stringify(itemsPayload),
                fee: newJobData.fee !== undefined ? newJobData.fee : existingJob?.fee,
                discount: newJobData.discount !== undefined ? newJobData.discount : existingJob?.discount,
                discountPercent: newJobData.discountPercent !== undefined ? newJobData.discountPercent : existingJob?.discountPercent,
                type: newJobData.type || existingJob?.type,
                proformaNumber: finalProformaNum,
                proformaRevision: finalRevision,
                remark: (newJobData.remark !== undefined ? newJobData.remark : existingJob?.remark),
                totalAmount: calculatedTotal,
                isShopPaid: false,
                isPaid: false,
                adminNotesJson: proformaAdminNotesJson,
                billImageUrl: existingJob?.billImageUrl || (safeBillUrls.length > 0 ? JSON.stringify(safeBillUrls) : null),
                walletBalance: walletBalanceBeforePay,
                walletBalanceAfter: undefined,
                isDraft: true,
              } as any),
              items: itemsPayload,
              isDraft: true,
              isPaid: false,
              isShopPaid: false,
              adminNotesJson: proformaAdminNotesJson,
              proformaRevision: finalRevision,
              proformaId: finalProformaNum,
              jobId: targetEditingJobId,
              autoCapture: false,
              walletBalance: walletBalanceBeforePay,
              walletBalanceAfter: undefined,
            };
            const baseBillsForCapture = [...safeBillUrls];
            // Enqueue in idle serialized capture queue so Save never freezes older CPUs
            enqueueBackgroundCapture(async () => {
              const proformaFilename = `proforma-${finalProformaNum}-rev${finalRevision}.png`;
              try {
                const { generateA5ReceiptImage, markReceiptCaptureStarted, clearReceiptCaptureLock } = await import("@/lib/a5-canvas-generator");
                const { uploadReceiptImage, generateThermalReceiptImage } = await import("@/lib/thermal-canvas-generator");
                if (!markReceiptCaptureStarted(proformaFilename)) return;
                const proformaBlob = systemSettings?.receiptPaperSize === "A5"
                  ? await generateA5ReceiptImage(proformaCapData, activeShop)
                  : await generateThermalReceiptImage(proformaCapData, activeShop);
                if (!proformaBlob) {
                  clearReceiptCaptureLock(proformaFilename);
                  return;
                }
                const proformaUrl = await uploadReceiptImage(proformaBlob, targetEditingJobId, proformaFilename);
                if (!proformaUrl) {
                  clearReceiptCaptureLock(proformaFilename);
                  return;
                }
                if (proformaUrl) {
                    const capturedUrl = proformaUrl;
                    const sortBills = (arr: string[]) => {
                      arr.sort((a, b) => {
                        const aIsPf = a.includes("proforma-");
                        const bIsPf = b.includes("proforma-");
                        if (aIsPf && !bIsPf) return -1;
                        if (!aIsPf && bIsPf) return 1;
                        if (aIsPf && bIsPf) {
                          const aRev = parseInt((a.match(/-rev(\d+)\.png/i) || [])[1] || "0", 10);
                          const bRev = parseInt((b.match(/-rev(\d+)\.png/i) || [])[1] || "0", 10);
                          return bRev - aRev;
                        }
                        const aIsRc = a.includes("receipt-");
                        const bIsRc = b.includes("receipt-");
                        if (aIsRc && !bIsRc) return 1;
                        if (!aIsRc && bIsRc) return -1;
                        return 0;
                      });
                      return arr;
                    };

                    const currentTargetJob = jobStore.getSnapshot().find(j => j.id === targetEditingJobId);
                    let targetCurrentBills = baseBillsForCapture;
                    try {
                      if (currentTargetJob?.billImageUrl) {
                        const parsed = JSON.parse(currentTargetJob.billImageUrl);
                        if (Array.isArray(parsed)) targetCurrentBills = parsed;
                      }
                    } catch {}
                    const filteredTargetBills = targetCurrentBills
                      .filter(u => isBillUrlBelongingToJob(u, targetEditingJobId) && !u.includes("proforma-"));
                    const nextTargetBills = sortBills(Array.from(new Set([capturedUrl, ...filteredTargetBills])));

                    const updatedProformaJob = await jobStore.updateJobDetails(targetEditingJobId, { billImageUrl: JSON.stringify(nextTargetBills), __silentBackground: true } as any);
                    if ((updatedProformaJob as any)?.updatedAt && originalJobRef.current && editingJobIdRef.current === targetEditingJobId) {
                      (originalJobRef.current as any).updatedAt = (updatedProformaJob as any).updatedAt;
                    }

                    if (editingJobIdRef.current === targetEditingJobId) {
                      setBillImageUrls(prev => {
                        const filtered = prev.filter(u => isBillUrlBelongingToJob(u, targetEditingJobId) && !u.includes("proforma-"));
                        const next = sortBills(Array.from(new Set([capturedUrl, ...filtered])));
                        setOrigBillImageUrls(next);
                        if (originalJobRef.current) {
                          (originalJobRef.current as any).billImageUrl = JSON.stringify(next);
                        }
                        return next;
                      });
                    }
                }
              } catch (e) {
                console.warn("[AutoProforma] Background proforma capture failed:", e);
              }
            });
          }
        }

        // [AUTO-RECEIPT for EXISTING JOB] Guarantee REC image is generated in background when paid with laundry items,
        // even if the cashier closes the Receipt Dialog immediately.
        if (isPayment && isShopPaidNow && hasActualItems) {
          const receiptFilename = `receipt-${targetEditingJobId}.png`;
          const baseBillsForRec = [...safeBillUrls];
          enqueueBackgroundCapture(async () => {
            try {
              const { generateA5ReceiptImage, markReceiptCaptureStarted, clearReceiptCaptureLock } = await import("@/lib/a5-canvas-generator");
              const { generateThermalReceiptImage, uploadReceiptImage } = await import("@/lib/thermal-canvas-generator");
              clearReceiptCaptureLock(receiptFilename);
              if (!markReceiptCaptureStarted(receiptFilename)) return;

              const currentTargetJob = { ...(jobStore.getSnapshot().find(j => j.id === targetEditingJobId) || existingJob), ...newJobData, ...payload };
              if (!currentTargetJob) {
                clearReceiptCaptureLock(receiptFilename);
                return;
              }
              const recData = formatJobToReceiptData({
                ...currentTargetJob,
                id: targetEditingJobId,
                items: itemsPayload,
                itemsJson: JSON.stringify(itemsPayload),
                totalAmount: calculatedTotal,
                isPaid: true,
                isShopPaid: true,
              } as any);
              recData.isDraft = false;
              recData.isPaid = true;
              recData.autoCapture = true;
              if (appliedPromo) {
                recData.promoCode = appliedPromo.code;
                recData.promoDiscount = promoDiscountAmount;
                recData.promoTarget = appliedPromo.discountTarget;
              }

              const recBlob = systemSettings?.receiptPaperSize === "A5"
                ? await generateA5ReceiptImage(recData, activeShop)
                : await generateThermalReceiptImage(recData, activeShop);
              if (!recBlob) {
                clearReceiptCaptureLock(receiptFilename);
                return;
              }
              const recUrl = await uploadReceiptImage(recBlob, targetEditingJobId, receiptFilename);
              if (!recUrl) {
                clearReceiptCaptureLock(receiptFilename);
                return;
              }

              const latestTargetJob = jobStore.getSnapshot().find(j => j.id === targetEditingJobId);
              let targetCurrentBills = baseBillsForRec;
              try {
                if (latestTargetJob?.billImageUrl) {
                  const parsed = JSON.parse(latestTargetJob.billImageUrl);
                  if (Array.isArray(parsed)) targetCurrentBills = parsed;
                }
              } catch {}
              const filteredTargetBills = targetCurrentBills
                .filter(u => isBillUrlBelongingToJob(u, targetEditingJobId) && !u.includes(receiptFilename) && !u.includes("/receipt-"));
              const nextTargetBills = Array.from(new Set([recUrl, ...filteredTargetBills]));
              const updatedRecJob = await jobStore.updateJobDetails(targetEditingJobId, { billImageUrl: JSON.stringify(nextTargetBills), __silentBackground: true } as any);
              if ((updatedRecJob as any)?.updatedAt && originalJobRef.current && editingJobIdRef.current === targetEditingJobId) {
                (originalJobRef.current as any).updatedAt = (updatedRecJob as any).updatedAt;
              }

              if (editingJobIdRef.current === targetEditingJobId) {
                setBillImageUrls(prev => {
                  const next = prev.includes(recUrl) ? prev : [...prev, recUrl];
                  setOrigBillImageUrls(next);
                  if (originalJobRef.current) {
                    (originalJobRef.current as any).billImageUrl = JSON.stringify(next);
                  }
                  return next;
                });
              }
            } catch (e) {
              console.warn("[AutoReceipt] Background existing-job receipt capture failed:", e);
            }
          });
        }

        // 4. Close dialog ONLY AFTER DB save succeeds!
        setSavingJobIds(prev => new Set(prev).add(targetEditingJobId));
        setAdminNoteInput("");
        setSaveError(null);
        setDialogOpen(false);
        if (isPayment) {
          setIsDraftPreview(false);
          setIsPaymentEvent(true);
          setShowReceipt(true);
          // Auto kick cash drawer if payment contains cash and setting is enabled
          import("@/lib/cash-drawer").then(({ triggerCashDrawerIfEnabled }) => {
            triggerCashDrawerIfEnabled("pay", paymentChannel, splitPayments, systemSettings);
          }).catch(() => {});

          if (selectedProfileCustomer?.isNew && selectedProfileCustomer?.id) {
            customerStore.updateCustomer(selectedProfileCustomer.id, { 
              isNew: false,
              actorId: user?.id || null,
              actorName: user?.name || user?.email || 'Staff',
            });
            setSelectedProfileCustomer(prev => prev ? { ...prev, isNew: false } : null);
          }
          // Redeem promo code if applied (fire-and-forget)
          if (appliedPromo) {
            handleRedeemPromo(appliedPromo.code, targetEditingJobId, calculatedTotal + promoDiscountAmount, promoDiscountAmount);
          }
        } else if (options?.confirmProformaOnSave && resolvedFinalProformaNum) {
          setProformaReceiptNumber(resolvedFinalProformaNum);
          setProformaRevision(resolvedFinalRevision);
          setLastProformaCartHash(resolvedFinalCartHash);
          setProformaPressedSinceLastEdit(true);
          setDraftCreatedAt(new Date());
          setIsDraftPreview(true);
          setIsPaymentEvent(false);
          setShowReceipt(true);
        } else if (options?.openGatewayOnCreate) {
          const latestSavedJob = jobStore.getSnapshot().find(j => j.id === targetEditingJobId);
          if (latestSavedJob) {
            setEditingJobId(latestSavedJob.id);
            originalJobRef.current = JSON.parse(JSON.stringify(latestSavedJob));
            setOnlinePaymentJob(latestSavedJob);
          }
        } else {
          resetDialogForm();
        }

        const editCashChange = isPayment && isDialogCashChannel && !isNaN(parsedDialogCashReceived) && parsedDialogCashReceived > dialogCashTargetAmount
          ? Math.round((parsedDialogCashReceived - dialogCashTargetAmount) * 100) / 100
          : 0;
        toast.success(editCashChange > 0 ? `บันทึกรายการสำเร็จ! เงินทอนที่ต้องคืน: ฿${editCashChange.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `Job updated successfully!`);
        setDialogReceivedCash("");

      } else {
        // Upload images for NEW job (with 20s safety cap so hung uploads cannot freeze creation)
        const [bagUrls, billUrls, pickupUrls, deliveryUrls] = await Promise.race([
          Promise.all([
            bagUploadPromise,
            billUploadPromise,
            pickupUploadPromise,
            deliveryUploadPromise
          ]),
          new Promise<[string[], string[], string[], string[]]>((resolve) =>
            setTimeout(() => resolve([bagImageUrls, billImageUrls, pickupProofImageUrls, deliveryProofImageUrls]), 20000)
          ),
        ]);
        newJobData.bagImageUrl = bagUrls.length > 0 ? JSON.stringify(bagUrls) : null;
        const safeNewBillUrls = billUrls.filter(u => typeof u === "string" && !u.includes("proforma-DRAFT") && !u.includes("/DRAFT/") && !u.includes("proforma-") && !u.includes("receipt-"));
        newJobData.billImageUrl = safeNewBillUrls.length > 0 ? JSON.stringify(safeNewBillUrls) : null;
        newJobData.pickupProofImageUrl = pickupUrls.length > 0 ? JSON.stringify(pickupUrls) : null;
        newJobData.deliveryProofImageUrl = deliveryUrls.length > 0 ? JSON.stringify(deliveryUrls) : null;
        newJobData.proofImageUrl = deliveryUrls.length > 0 ? JSON.stringify(deliveryUrls) : null;
        // H2 Fix: For NEW jobs paid via "Deduct Member", deduct wallet BEFORE creating the job.
        // If deduction fails → job is never created → no money leak.
        // Strictly trigger on explicit Pay button click (isPayment === true) — never deduct on simple Create
        const isShopPaidNow_new = isPayment;
        let preDeductedBalance: number | null = null;
        let walletUpdates: (Partial<Customer> & Record<string, any>) | null = null;

        const isMemberDeductNeeded_new = isShopPaidNow_new && selectedProfileCustomer && (
          paymentChannel === "Deduct Member" || (isSplitPayment && splitMemberDeductAmt > 0)
        );
        const memberDeductAmt_new = isSplitPayment ? splitMemberDeductAmt : calculatedTotal;
        const walletBalanceBeforePay_new = selectedProfileCustomer
          ? (selectedProfileCustomer.creditBalance ?? 0)
          : undefined;

        if (isMemberDeductNeeded_new) {
          // Validate balance is sufficient before proceeding
          const currentBalance = selectedProfileCustomer.creditBalance || 0;
          if (currentBalance < memberDeductAmt_new) {
            toast.error(`ยอดเงิน Wallet ไม่เพียงพอ (มี ${formatBaht(currentBalance)}, ต้องการ ${formatBaht(memberDeductAmt_new)})`);
            setIsSubmitting(false);
            return;
          }
          preDeductedBalance = Math.max(0, currentBalance - memberDeductAmt_new);
        }

        // Also handle topup packages (balance increase — safe to do after job creation)
        const packageItems = dialogCart.filter(item => item.category === "PACKAGE");
        const packageTotal = packageItems.reduce((acc, item) => acc + (item.price * item.quantity), 0);

        const isNewJobShopPaid = isPayment && !cannotDeduct;
        const shouldAutoAssignNewJobProforma = Boolean(isNewJobProformaRequested || (isNewJobShopPaid && hasActualItems));
        const expectedWalletBalAfterTopup = (isShopPaidNow_new && selectedProfileCustomer && packageTotal > 0)
          ? ((preDeductedBalance ?? (selectedProfileCustomer.creditBalance || 0)) + packageTotal)
          : preDeductedBalance;

        // Now create the job — include walletBalanceAfter and autoAssignProforma so DB saves everything in 1 INSERT!
        if (!draftJobRequestIdRef.current) {
          draftJobRequestIdRef.current = typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : `req-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        }
        const jobDataWithWallet = {
          ...newJobData,
          clientRequestId: draftJobRequestIdRef.current,
          ...(expectedWalletBalAfterTopup !== null ? { walletBalanceAfter: expectedWalletBalAfterTopup } : {}),
          ...(shouldAutoAssignNewJobProforma ? { autoAssignProforma: true, proformaCartHash: currentCartHash } : {}),
        };

        const job = await jobStore.addJob(jobDataWithWallet as any);
        savedJobId = job.id;

        // Perform atomic wallet deduction with job reference now that job is created
        if (isMemberDeductNeeded_new && savedJobId) {
          const refDisplay = (job as any)?.billNo || savedJobId;
          walletUpdates = { 
            creditBalanceDelta: -memberDeductAmt_new,
            walletTxType: 'DEDUCT',
            walletRefId: savedJobId,
            walletRefType: 'job',
            actorId: user?.id || null,
            actorName: user?.name || user?.email || 'Staff',
            branchId: (job as any)?.branchId || activeShop?.id || null,
            reason: `Order Payment #${refDisplay}${isSplitPayment ? ' (Split Pay)' : ''}`,
          };
          const updatedCust = await customerStore.updateCustomer(selectedProfileCustomer.id, walletUpdates);
          preDeductedBalance = updatedCust?.creditBalance ?? preDeductedBalance;
          walletApprovalStore.refresh().catch(() => {});
        }

        // [AUTO-PROFORMA for NEW JOB] If previewed or shop paid WITH actual laundry items → auto-assign + capture in background
        if (savedJobId && shouldAutoAssignNewJobProforma) {
          const autoProformaNum = (job as any)?.proformaNumber || generateProformaBaseNumber(savedJobId);
          const proformaRemark = `Proforma: ${autoProformaNum}`;
          const existingRemark = (job as any)?.remark || newJobData.remark || "";
          const updatedRemark = existingRemark
            ? (existingRemark.includes("Proforma:") ? existingRemark : `${proformaRemark} | ${existingRemark}`)
            : proformaRemark;

          if ((job as any)?.proformaNumber !== autoProformaNum) {
            await jobStore.updateJobDetails(savedJobId, {
              proformaNumber: autoProformaNum,
              proformaRevision: 0,
              proformaCartHash: currentCartHash,
              remark: updatedRemark,
            } as any);
          } else {
            api.optimisticUpdate(savedJobId, {
              proformaNumber: autoProformaNum,
              proformaRevision: 0,
              proformaCartHash: currentCartHash,
              remark: updatedRemark,
            } as any);
            jobStore.notify();
          }
          setProformaReceiptNumber(autoProformaNum);
          setProformaRevision(0);
          if (lastPaidProformaInfoRef) {
            lastPaidProformaInfoRef.current = { id: autoProformaNum, rev: 0 };
          }

          const newJobProformaAdminNotesJson = (() => {
            try {
              const raw = job.adminNotesJson;
              if (!raw) return undefined;
              const parsed = JSON.parse(raw);
              delete parsed.payments;
              return JSON.stringify(parsed);
            } catch {
              return undefined;
            }
          })();

          // Fire background proforma image capture for new jobs (fire-and-forget)
          const newJobReceiptBase = formatJobToReceiptData({
            ...job,
            items: itemsPayload,
            itemsJson: JSON.stringify(itemsPayload),
            proformaNumber: autoProformaNum,
            proformaRevision: 0,
            remark: updatedRemark,
            totalAmount: calculatedTotal,
            isShopPaid: false,
            isPaid: false,
            adminNotesJson: newJobProformaAdminNotesJson,
            walletBalance: walletBalanceBeforePay_new,
            walletBalanceAfter: undefined,
            isDraft: true,
          } as any);
          const proformaCapData = {
            ...newJobReceiptBase,
            items: itemsPayload,
            isDraft: true,
            isPaid: false,
            isShopPaid: false,
            adminNotesJson: newJobProformaAdminNotesJson,
            proformaRevision: 0,
            proformaId: autoProformaNum,
            jobId: savedJobId,
            autoCapture: false,
            walletBalance: walletBalanceBeforePay_new,
            walletBalanceAfter: undefined,
          };
          const capturedSavedJobId = savedJobId;
          enqueueBackgroundCapture(async () => {
            const proformaFilename = `proforma-${autoProformaNum}-rev0.png`;
            try {
              const { generateA5ReceiptImage, markReceiptCaptureStarted, clearReceiptCaptureLock } = await import("@/lib/a5-canvas-generator");
              const { uploadReceiptImage, generateThermalReceiptImage } = await import("@/lib/thermal-canvas-generator");
              if (!markReceiptCaptureStarted(proformaFilename)) return;
              const proformaBlob = systemSettings?.receiptPaperSize === "A5"
                ? await generateA5ReceiptImage(proformaCapData, activeShop)
                : await generateThermalReceiptImage(proformaCapData, activeShop);
              if (!proformaBlob) {
                clearReceiptCaptureLock(proformaFilename);
                return;
              }
              const proformaUrl = await uploadReceiptImage(proformaBlob, capturedSavedJobId, proformaFilename);
              if (!proformaUrl) {
                clearReceiptCaptureLock(proformaFilename);
                return;
              }
              if (proformaUrl) {
                const capturedUrl = proformaUrl;
                const currentTargetJob = jobStore.getSnapshot().find(j => j.id === capturedSavedJobId);
                let targetCurrentBills = [...safeNewBillUrls];
                try {
                  if (currentTargetJob?.billImageUrl) {
                    const parsed = JSON.parse(currentTargetJob.billImageUrl);
                    if (Array.isArray(parsed)) targetCurrentBills = parsed;
                  }
                } catch {}
                const nextTargetBills = targetCurrentBills.includes(capturedUrl)
                  ? targetCurrentBills
                  : [capturedUrl, ...targetCurrentBills];
                jobStore.updateJobDetails(capturedSavedJobId, { billImageUrl: JSON.stringify(nextTargetBills), __silentBackground: true } as any).catch(() => {});

                if (editingJobIdRef.current === capturedSavedJobId) {
                  setBillImageUrls(prev => prev.includes(capturedUrl) ? prev : [capturedUrl, ...prev]);
                }
              }
            } catch (e) {
              console.warn("[AutoProforma] Background new-job proforma capture failed:", e);
            }
          });
        }

        // Update local customer state if wallet was pre-deducted
        if (preDeductedBalance !== null && selectedProfileCustomer) {
          setSelectedProfileCustomer(prev => prev ? { ...prev, creditBalance: preDeductedBalance! } : null);
          toast.success(`Customer wallet updated. New balance: ฿${preDeductedBalance!.toLocaleString()}`);
        }

        // Handle topup package wallet top-up BEFORE opening receipt dialog so REC captures updated walletBalanceAfter!
        if (isShopPaidNow_new && selectedProfileCustomer && packageTotal > 0) {
          const refDisplay = (job as any)?.billNo || savedJobId;
          const upd: Partial<Customer> & Record<string, any> = { 
            creditBalanceDelta: packageTotal,
            walletTxType: 'ADJUST_ADD',
            walletRefId: savedJobId,
            walletRefType: 'job',
            actorId: user?.id || null,
            actorName: user?.name || user?.email || 'Staff',
            branchId: (job as any)?.branchId || activeShop?.id || null,
            reason: `Package Top-Up #${refDisplay}`,
          };
          if (!selectedProfileCustomer.isMember) {
            upd.isMember = true;
            const pls = priceListStore.getSnapshot();
            const ml = pls.find(p => p.name.toLowerCase().includes("member"));
            if (ml) upd.priceListId = ml.id;
          }
          const updatedCust = await customerStore.updateCustomer(selectedProfileCustomer.id, upd);
          const currentBal = preDeductedBalance ?? (selectedProfileCustomer.creditBalance || 0);
          const confirmedBal = updatedCust?.creditBalance ?? (currentBal + packageTotal);
          if (Math.abs((expectedWalletBalAfterTopup ?? -1) - confirmedBal) > 0.001) {
            await jobStore.updateJobDetails(savedJobId, { walletBalanceAfter: confirmedBal });
          } else {
            api.optimisticUpdate(savedJobId, { walletBalanceAfter: confirmedBal } as any);
            jobStore.notify();
          }
          setSelectedProfileCustomer(prev => prev ? { ...prev, creditBalance: confirmedBal, isMember: upd.isMember ?? prev.isMember, priceListId: upd.priceListId ?? prev.priceListId } : null);
          toast.success(`Member wallet topped up. New balance: ฿${confirmedBal.toLocaleString()}`);
        }

        // [AUTO-RECEIPT for NEW JOB] Guarantee REC image is generated in background when paid with laundry items,
        // even if the cashier closes the Receipt Dialog immediately.
        if (savedJobId && isNewJobShopPaid && hasActualItems) {
          const capturedNewJobId = savedJobId;
          const receiptFilename = `receipt-${capturedNewJobId}.png`;
          const baseNewBills = [...safeNewBillUrls];
          enqueueBackgroundCapture(async () => {
            try {
              const { generateA5ReceiptImage, markReceiptCaptureStarted, clearReceiptCaptureLock } = await import("@/lib/a5-canvas-generator");
              const { generateThermalReceiptImage, uploadReceiptImage } = await import("@/lib/thermal-canvas-generator");
              clearReceiptCaptureLock(receiptFilename);
              if (!markReceiptCaptureStarted(receiptFilename)) return;

              const currentTargetJob = { ...job, ...(jobStore.getSnapshot().find(j => j.id === capturedNewJobId) || {}) };
              if (!currentTargetJob) {
                clearReceiptCaptureLock(receiptFilename);
                return;
              }
              const recData = formatJobToReceiptData({
                ...currentTargetJob,
                id: capturedNewJobId,
                items: itemsPayload,
                itemsJson: JSON.stringify(itemsPayload),
                totalAmount: calculatedTotal,
                isPaid: true,
                isShopPaid: true,
              } as any);
              recData.isDraft = false;
              recData.isPaid = true;
              recData.autoCapture = true;
              if (appliedPromo) {
                recData.promoCode = appliedPromo.code;
                recData.promoDiscount = promoDiscountAmount;
                recData.promoTarget = appliedPromo.discountTarget;
              }

              const recBlob = systemSettings?.receiptPaperSize === "A5"
                ? await generateA5ReceiptImage(recData, activeShop)
                : await generateThermalReceiptImage(recData, activeShop);
              if (!recBlob) {
                clearReceiptCaptureLock(receiptFilename);
                return;
              }
              const recUrl = await uploadReceiptImage(recBlob, capturedNewJobId, receiptFilename);
              if (!recUrl) {
                clearReceiptCaptureLock(receiptFilename);
                return;
              }

              const latestTargetJob = jobStore.getSnapshot().find(j => j.id === capturedNewJobId);
              let targetCurrentBills = baseNewBills;
              try {
                if (latestTargetJob?.billImageUrl) {
                  const parsed = JSON.parse(latestTargetJob.billImageUrl);
                  if (Array.isArray(parsed)) targetCurrentBills = parsed;
                }
              } catch {}
              const filteredTargetBills = targetCurrentBills
                .filter(u => !u.includes(receiptFilename) && !u.includes("/receipt-"));
              const nextTargetBills = Array.from(new Set([recUrl, ...filteredTargetBills]));
              await jobStore.updateJobDetails(capturedNewJobId, { billImageUrl: JSON.stringify(nextTargetBills), __silentBackground: true } as any);

              if (editingJobIdRef.current === capturedNewJobId) {
                setBillImageUrls(prev => prev.includes(recUrl) ? prev : [...prev, recUrl]);
              }
            } catch (e) {
              console.warn("[AutoReceipt] Background new-job receipt capture failed:", e);
            }
          });
        }

        // Sync pasted valid LINE Profile ID or WhatsApp ID onto the selected customer's CRM record as well
        if (selectedProfileCustomer?.id) {
          const custSyncUpdates: Record<string, any> = {};
          const trimmedLineSync = dialogLineProfileId.trim();
          const trimmedWaSync = dialogWhatsappId.trim();
          if (isRealContactValue(trimmedLineSync) && trimmedLineSync !== (selectedProfileCustomer.lineId || "")) {
            custSyncUpdates.lineId = trimmedLineSync;
          }
          if (dialogContactChannel === "whatsapp" || isRealContactValue(trimmedWaSync)) {
            if (!selectedProfileCustomer.isWhatsapp) custSyncUpdates.isWhatsapp = true;
            if (isRealContactValue(trimmedWaSync) && trimmedWaSync !== (selectedProfileCustomer.whatsappId || "")) {
              custSyncUpdates.whatsappId = trimmedWaSync;
            }
          }
          if (Object.keys(custSyncUpdates).length > 0) {
            customerStore.updateCustomer(selectedProfileCustomer.id, custSyncUpdates).catch(() => {});
          }
        }

        // Close dialog immediately — UI updates in 0ms!
        setAdminNoteInput("");
        setSaveError(null);
        setDialogOpen(false);
        if (isPayment) {
          editingJobIdRef.current = savedJobId;
          setEditingJobId(savedJobId);
          setIsDraftPreview(false);
          setIsPaymentEvent(true);
          setShowReceipt(true);
          // Auto kick cash drawer if payment contains cash and setting is enabled
          import("@/lib/cash-drawer").then(({ triggerCashDrawerIfEnabled }) => {
            triggerCashDrawerIfEnabled("pay", paymentChannel, splitPayments, systemSettings);
          }).catch(() => {});

          if (selectedProfileCustomer?.isNew && selectedProfileCustomer?.id) {
            customerStore.updateCustomer(selectedProfileCustomer.id, { 
              isNew: false,
              actorId: user?.id || null,
              actorName: user?.name || user?.email || 'Staff',
            });
            setSelectedProfileCustomer(prev => prev ? { ...prev, isNew: false } : null);
          }
          // Redeem promo code if applied (fire-and-forget)
          if (appliedPromo && savedJobId) {
            handleRedeemPromo(appliedPromo.code, savedJobId, calculatedTotal + promoDiscountAmount, promoDiscountAmount);
          }
        } else if (options?.openGatewayOnCreate) {
          setEditingJobId(job.id);
          originalJobRef.current = JSON.parse(JSON.stringify(job));
          setOnlinePaymentJob(job);
        } else {
          resetDialogForm();
        }


        const newCashChange = isPayment && isDialogCashChannel && !isNaN(parsedDialogCashReceived) && parsedDialogCashReceived > dialogCashTargetAmount
          ? Math.round((parsedDialogCashReceived - dialogCashTargetAmount) * 100) / 100
          : 0;
        toast.success(newCashChange > 0 ? `Job ${job.id} created — เงินทอนที่ต้องคืน: ฿${newCashChange.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `Job ${job.id} created — Fee ฿${job.fee.toFixed(0)} CMS${isFreeDelivery ? ' (Free)' : ''}`);
        setDialogReceivedCash("");
      }

      // Auto-create Tax Invoice Task for Accounting Team ONLY when newly requested (not on every subsequent job save)
      const wasTaxInvoiceAlreadyRequested = Boolean(
        isEditMode &&
        existingJob &&
        ((existingJob.remark && (existingJob.remark.includes("ขอใบกำกับภาษี") || existingJob.remark.includes("Tax Invoice") || existingJob.remark.includes("Req Tax Inv"))) ||
          (() => {
            try {
              const p = existingJob.adminNotesJson ? JSON.parse(existingJob.adminNotesJson) : null;
              return Boolean(p && typeof p === "object" && p.isTaxInvoiceRequested);
            } catch {
              return false;
            }
          })())
      );
      if (isTaxInvoiceRequested && !wasTaxInvoiceAlreadyRequested && savedJobId) {
        createTaxInvoiceTaskForJobAction({
          jobId: savedJobId,
          customerName: customerName || selectedProfileCustomer?.name,
          customerPhone: customerPhone || selectedProfileCustomer?.phone || selectedProfileCustomer?.secondaryPhone || undefined,
          isCorporate: selectedProfileCustomer?.isCorporate,
          totalAmount: calculatedTotal,
          paymentChannel: paymentChannel || undefined,
          branchName: shop?.name,
          createdById: user?.id,
          createdByName: user?.name || user?.email || "CSO/Admin",
        }).then((res) => {
          if (res.success && !res.alreadyExisted) {
            toast.info("📋 ส่งเรื่องออกใบกำกับภาษีไปยังฝ่ายบัญชีแล้ว");
          }
        }).catch((err) => {
          console.error("Failed to auto-create tax invoice task:", err);
        });
      }
    } catch (err: any) {
      console.error("Job Save Error:", err);
      const errMsg = err?.message || 'เกิดข้อผิดพลาดในการบันทึกข้อมูล';
      setSaveError(errMsg);
      if (
        targetEditingJobId &&
        (err?.isConflict ||
          String(errMsg).includes('409') ||
          String(errMsg).toLowerCase().includes('conflict') ||
          String(errMsg).includes('CONFLICT_ERROR'))
      ) {
        api.fetchAndApplyJob(targetEditingJobId).catch(() => {});
      }
      toast.error(`บันทึกไม่สำเร็จ: ${errMsg}`);
    } finally {
      isSubmittingLockRef.current = false;
      setIsSubmitting(false);
      if (targetEditingJobId) {
        setSavingJobIds(prev => {
          const next = new Set(prev);
          next.delete(targetEditingJobId);
          return next;
        });
      }
    }
  }

  const dialogReceiptData = useMemo(() => {
    if (showReceipt && isDraftPreview) {
      const subtotal = dialogCart.reduce((sum, item) => sum + safeCeil((item.price || 0) * (item.quantity || 0)), 0);

      const expressRate = resolveDialogExpressRate();
      const surcharge = expressRate > 0 ? safeCeil(computeExpressEligibleSubtotal(dialogCart) * expressRate) : 0;

      // Discount on (subtotal + surcharge)
      const discountVal = (subtotal + surcharge) * (dialogDiscountPercent / 100);
      const promoDisc = promoDiscountAmount;
      const baseTotal = subtotal + surcharge - discountVal - promoDisc + fee;
      const vatVal = dialogVatType === "exclusive" ? (baseTotal * (dialogVatRate / 100)) : 0;
      const calculatedTotal = roundGrandTotal(Math.max(0, baseTotal + vatVal), dialogVatType);
      
      const uniqueCategories = Array.from(new Set(dialogCart.map(item => item.category).filter(Boolean)));
      const derivedLaundryTypes = uniqueCategories.length > 0 ? uniqueCategories : undefined;
      
      const remarkParts = [
        activeIsFreeDelivery ? "Free Delivery" : "",
        serviceSpeed === "express_50" ? "Express 50%" : "",
        serviceSpeed === "express_100" ? "Express 100%" : "",
        proformaReceiptNumber ? `Proforma: ${cleanProformaNumber(proformaReceiptNumber)}` : "",
        proformaReceiptNumber ? `Revision: ${proformaRevision}` : "",
        dialogVatType !== "none" ? `VAT: ${dialogVatType} (${dialogVatRate}%)` : "",
        (showDialogDiscount || appliedPromo || promoCodeInput.trim()) ? (
          appliedPromo
            ? `Promo: ${appliedPromo.code} (${appliedPromo.discountTarget}:${promoDiscountAmount})`
            : (promoCodeInput.trim() ? `Promo: ${promoCodeInput.trim().toUpperCase()}` : "")
        ) : "",
      ].filter(Boolean);
      
      const existingJobForProforma = editingJobId ? jobs.find(j => j.id === editingJobId) : null;
      const existingJobWalletPaid = (() => {
        try {
          if (!existingJobForProforma?.adminNotesJson) return 0;
          const parsed = JSON.parse(existingJobForProforma.adminNotesJson);
          if (!Array.isArray(parsed?.payments)) return 0;
          return parsed.payments
            .filter((p: any) => {
              const m = (p.method || "").toLowerCase();
              const ch = (p.channel || "").toLowerCase();
              return m.includes("wallet") || m.includes("credit") || m === "member_wallet" || ch.includes("deduct");
            })
            .reduce((s: number, p: any) => s + (p.amount || 0), 0);
        } catch {
          return 0;
        }
      })();

      const effectiveWalletBalanceForProforma = (isPaidJob && (existingJobForProforma as any)?.walletBalanceAfter != null)
        ? (Number((existingJobForProforma as any).walletBalanceAfter) + (existingJobWalletPaid > 0 ? existingJobWalletPaid : (Number(existingJobForProforma?.totalAmount) || 0)))
        : (selectedProfileCustomer?.creditBalance !== undefined ? selectedProfileCustomer.creditBalance : undefined);

      const firstProformaIssuedDate = resolveFirstProformaIssuedAt(
        existingJobForProforma || {
          billImageUrl: billImageUrls.length > 0 ? JSON.stringify(billImageUrls) : null,
          adminNotesJson: null,
        }
      );

      const mockJob: any = {
        id: editingJobId || "DRAFT",
        customerId: selectedProfileCustomer?.id || (editingJobId ? jobs.find(j => j.id === editingJobId)?.customerId : undefined),
        createdAt: firstProformaIssuedDate || (existingJobForProforma?.createdAt ? new Date(existingJobForProforma.createdAt) : draftCreatedAt),
        billImageUrl: existingJobForProforma?.billImageUrl || (billImageUrls.length > 0 ? JSON.stringify(billImageUrls) : null),
        customerName: customerName || "Walk-In",
        customerPhone: formatReceiptCustomerPhone({ jobPhone: customerPhone, customer: selectedProfileCustomer }),
        isMember: selectedProfileCustomer?.isMember !== undefined ? selectedProfileCustomer.isMember : (editingJobId ? (jobs.find(j => j.id === editingJobId) as any)?.isMember : undefined),
        memberId: selectedProfileCustomer?.memberId || (editingJobId ? (jobs.find(j => j.id === editingJobId) as any)?.memberId : undefined) || null,
        walletBalance: effectiveWalletBalanceForProforma,
        deliveryAddress: isDelivery ? (() => {
          const baseLoc = stripRoomSuffix(deliveryLoc);
          const cleanRoom = (deliveryRoom || "").replace(/^Room\s*/i, '').trim();
          return cleanRoom ? `${baseLoc} (Room ${cleanRoom})` : baseLoc;
        })() : (selectedProfileCustomer?.defaultAddress || null),
        dropoffLocation: isDelivery ? (() => {
          const baseLoc = stripRoomSuffix(deliveryLoc);
          const cleanRoom = (deliveryRoom || "").replace(/^Room\s*/i, '').trim();
          return cleanRoom ? `${baseLoc} (Room ${cleanRoom})` : baseLoc;
        })() : (selectedProfileCustomer?.defaultAddress || activeShop?.address || ""),
        items: dialogCart.map(item => ({
          name: item.name,
          nameEn: item.nameEn || item.name,
          quantity: item.quantity,
          price: item.price,
          category: item.category,
          unit: item.unit,
        })),
        totalAmount: calculatedTotal,
        discount: discountVal,
        discountPercent: dialogDiscountPercent,
        fee,
        isPaid: editingJobId ? isPaidJob : false,
        paymentChannel: (editingJobId && isPaidJob) ? (paymentChannel || null) : null,
        remark: remarkParts.join(" | ") || null,
        status: editingSubStatus || "billing",
        laundryTypes: derivedLaundryTypes,
        proformaReceiptNumber,
        proformaRevision: proformaRevision ?? undefined,
        vatType: dialogVatType,
        vatRate: dialogVatRate,
        deliveryScheduledAt: deliveryScheduledTime ? new Date(deliveryScheduledTime) : undefined,
        adminNotesJson: editingJobId ? (jobs.find(j => j.id === editingJobId)?.adminNotesJson || null) : null,
      };
      
      const formatted = formatJobToReceiptData(mockJob);
      formatted.isDraft = true; // Mark as draft preview
      formatted.proformaRevision = proformaRevision ?? undefined;
      formatted.isPaid = editingJobId ? isPaidJob : false;
      if (!editingJobId || !isPaidJob) {
        formatted.paymentChannel = undefined;
      }
      // Promo code discount
      if (appliedPromo) {
        formatted.promoCode = appliedPromo.code;
        formatted.promoDiscount = promoDiscountAmount;
        formatted.promoTarget = appliedPromo.discountTarget;
      }
      // Always pass the real jobId so capture logic can find it in jobStore
      if (editingJobId) {
        formatted.jobId = editingJobId;
      }
      return formatted;
    } else if (activeJob) {
      const formatted = formatJobToReceiptData(activeJob);
      formatted.autoCapture = isPaymentEvent;
      if (isPaymentEvent) {
        formatted.isPaid = true;
        formatted.isDraft = false;
      }
      const targetProforma = lastPaidProformaInfoRef.current?.id || (proformaReceiptNumber && proformaReceiptNumber !== "DRAFT" ? cleanProformaNumber(proformaReceiptNumber) : null) || (activeJob as any)?.proformaNumber;
      const targetRevision = lastPaidProformaInfoRef.current ? lastPaidProformaInfoRef.current.rev : proformaRevision;
      if (targetProforma) {
        formatted.proformaId = cleanProformaNumber(targetProforma);
        formatted.proformaRevision = targetRevision ?? undefined;
      }
      // Pass promo info for payment receipts too
      if (appliedPromo) {
        formatted.promoCode = appliedPromo.code;
        formatted.promoDiscount = promoDiscountAmount;
        formatted.promoTarget = appliedPromo.discountTarget;
      }
      return formatted;
    }
    return null;
  }, [showReceipt, isDraftPreview, dialogCart, serviceSpeed, fee, isFreeDelivery, proformaReceiptNumber, proformaRevision, editingJobId, customerName, customerPhone, isDelivery, deliveryLoc, deliveryRoom, selectedProfileCustomer, paymentMethod, paymentChannel, editingSubStatus, activeJob, dialogDiscountPercent, dialogDiscountAmount, isPaymentEvent, draftCreatedAt, deliveryScheduledTime, appliedPromo, promoDiscountAmount]);


  const handleEditFullJobRef = useRef(handleEditFullJob);
  handleEditFullJobRef.current = handleEditFullJob;
  const stableHandleEditFullJob = useCallback((job: Job, walletTx?: any) => {
    setReviewingWalletTx(walletTx || null);
    handleEditFullJobRef.current(job);
  }, []);

  const handleApproveFromJobDialog = async (targetTx?: WalletTransactionItem) => {
    const txToApprove = targetTx || reviewingWalletTx;
    if (!txToApprove) return;
    setIsWalletActionProcessing(true);
    try {
      await walletApprovalStore.approve(
        txToApprove.id,
        user?.id || "system",
        user?.name || user?.email || "Admin"
      );
      toast.success(`Approved ${txToApprove.type} ฿${txToApprove.amount.toLocaleString()} สำเร็จ`);
      const remaining = jobPendingWalletTxs.filter((t) => t.id !== txToApprove.id);
      setJobPendingWalletTxs(remaining);
      setReviewingWalletTx(remaining[0] || null);
    } catch (e: any) {
      toast.error("ไม่สามารถอนุมัติได้: " + e.message);
    } finally {
      setIsWalletActionProcessing(false);
    }
  };

  const handleConfirmWalletReject = async () => {
    if (!reviewingWalletTx || !walletRejectReason.trim()) return;
    setIsWalletActionProcessing(true);
    try {
      await walletApprovalStore.reject(
        reviewingWalletTx.id,
        user?.id || "system",
        user?.name || user?.email || "Admin",
        walletRejectReason.trim()
      );
      toast.success(`Rejected #${reviewingWalletTx.id.slice(0, 8)} สำเร็จ`);
      const remaining = jobPendingWalletTxs.filter((t) => t.id !== reviewingWalletTx.id);
      setJobPendingWalletTxs(remaining);
      setReviewingWalletTx(remaining[0] || null);
      setWalletRejectModalOpen(false);
      setWalletRejectReason("");
    } catch (e: any) {
      toast.error("ไม่สามารถปฏิเสธได้: " + e.message);
    } finally {
      setIsWalletActionProcessing(false);
    }
  };

  const handleUnlockPaid = async () => {
    if (!editingJobId || !unlockPaidReason.trim() || !canUnlockPaid) return;
    setIsUnlockingPaid(true);
    try {
      const result = await unlockPaidJobAction({
        jobId: editingJobId,
        reason: unlockPaidReason.trim(),
        actorId: user?.id,
        actorName: user?.name || user?.email,
        actorRole: user?.role,
      });

      if (!result.success) {
        toast.error(result.error || "ไม่สามารถ Unlock ได้");
        return;
      }

      // 1. Reset dialog payment states immediately
      setPaymentMethod("unpaid");
      setShopPaymentMethod("unpaid");

      // Clear old receipt proofs from local edit state so saving doesn't restore old receipts
      const cleanReceiptUrls = (urls: string[]) => 
        urls.filter(u => typeof u === "string" && !u.includes("/receipt-") && !u.includes(`receipt-${editingJobId}`));
      setBillImageUrls(prev => cleanReceiptUrls(prev));
      setOrigBillImageUrls(prev => cleanReceiptUrls(prev));

      // 2. Update originalJobRef.current so OCC (field-level diffing) doesn't re-save stale isPaid: true or stale receipts
      if (originalJobRef.current) {
        originalJobRef.current.isPaid = false;
        originalJobRef.current.isShopPaid = false;
        originalJobRef.current.shopPaidAt = null;
        originalJobRef.current.csoPaidAt = null;
        originalJobRef.current.walletBalanceAfter = null;
        originalJobRef.current.adminNotesJson = result.updatedJob?.adminNotesJson;
        if (result.updatedJob?.billImageUrl !== undefined) {
          originalJobRef.current.billImageUrl = result.updatedJob.billImageUrl;
        }
      }

      // 3. Update in-memory job store (Kanban & Edit Dialog unlock immediately)
      api.optimisticUpdate(editingJobId, {
        isPaid: false,
        isShopPaid: false,
        shopPaidAt: null,
        csoPaidAt: null,
        adminNotesJson: result.updatedJob?.adminNotesJson,
        walletBalanceAfter: null,
        billImageUrl: result.updatedJob?.billImageUrl ?? null,
      } as any);
      jobStore.notify();

      // 4. Update in-memory customer wallet & dialog customer badge if refund occurred
      if (result.walletRefundAmount && result.walletRefundAmount > 0 && selectedProfileCustomer) {
        const newBal = (selectedProfileCustomer.creditBalance || 0) + result.walletRefundAmount;
        setSelectedProfileCustomer(prev => prev ? { ...prev, creditBalance: newBal } : null);
        api.optimisticUpdateCustomer(selectedProfileCustomer.id, {
          creditBalance: newBal,
        });
        customerStore.notify();
      }

      // 5. Notify Accounts Pending Approvals store & load pending banner for this job immediately
      walletApprovalStore.refresh().catch(() => {});
      walletApprovalStore.refresh().catch(() => {});
      import("@/lib/a5-canvas-generator").then(({ clearReceiptCaptureLock }) => clearReceiptCaptureLock(`receipt-${editingJobId}.png`)).catch(() => {});
      loadJobPendingWalletTxs(editingJobId);

      toast.success(
        `🔓 ปลดล็อค Job สำเร็จ${result.walletRefundAmount && result.walletRefundAmount > 0 
          ? ` — คืน Wallet ฿${result.walletRefundAmount.toLocaleString()}` 
          : ""}`
      );

      setUnlockPaidDialogOpen(false);
      setUnlockPaidReason("");
    } catch (err: any) {
      toast.error(err?.message || "เกิดข้อผิดพลาดในการปลดล็อค");
    } finally {
      setIsUnlockingPaid(false);
    }
  };
  const handleOpenWisePaymentFromDialog = async () => {
    if (!editingJobId) return;
    try {
      const current = jobs.find((j) => j.id === editingJobId) || activeJob;
      if (!current) return;
      if (current.status === "cancel" || (current.status as string) === "cancelled") {
        toast.error(currentLanguage === "en" ? "Cannot process payment for a cancelled order." : "งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้");
        return;
      }

      const itemsPayload = dialogCart.map((item) => ({
        name: item.name,
        nameEn: item.nameEn || item.name,
        quantity: item.quantity,
        price: item.price,
        basePrice: item.basePrice,
        serviceId: item.id,
        category: item.category,
        unit: item.unit || "pcs",
      }));

      const subtotal = dialogCart.reduce(
        (sum, item) => sum + safeCeil((item.price || 0) * (item.quantity || 0)),
        0
      );
      const expressRate = resolveDialogExpressRate(serviceSpeed, dialogCart, current);
      const surcharge = expressRate > 0 ? safeCeil(computeExpressEligibleSubtotal(dialogCart) * expressRate) : 0;
      const discountVal = showDialogDiscount
        ? (subtotal + surcharge) * (dialogDiscountPercent / 100)
        : 0;

      const updatedData: Partial<Job> = {
        items: itemsPayload as any,
        totalAmount: dialogTotal,
        fee,
        discount: discountVal,
        discountPercent: showDialogDiscount ? dialogDiscountPercent : 0,
        paymentChannel: "Wise",
        serviceType: dialogCart[0]?.id || current.serviceType || "wash_fold",
      } as any;

      await jobStore.updateJobDetails(editingJobId, updatedData);
      if (originalJobRef.current && originalJobRef.current.id === editingJobId) {
        Object.assign(originalJobRef.current, updatedData);
      }

      setWisePaymentJob({
        ...current,
        ...updatedData,
        id: editingJobId,
        billNo: billNo || current.billNo,
        totalAmount: dialogTotal,
        customerName: selectedProfileCustomer?.name || current.customerName,
        customerPhone: selectedProfileCustomer?.phone || current.customerPhone,
      });
    } catch (err: any) {
      console.error("Failed to prepare Wise Payment:", err);
      toast.error("ไม่สามารถเตรียมข้อมูลชำระเงิน Wise ได้");
    }
  };

  const handleOpenBeamPaymentFromDialog = async () => {
    if (isStartingBeamPayment) return;
    if (!editingJobId) {
      setIsStartingBeamPayment(true);
      try {
        await handleCreate(false, { openGatewayOnCreate: true });
      } finally {
        setIsStartingBeamPayment(false);
      }
      return;
    }
    setIsStartingBeamPayment(true);
    try {
      const current = jobs.find((j) => j.id === editingJobId) || activeJob;
      if (!current) return;
      if (current.status === "cancel" || (current.status as string) === "cancelled") {
        toast.error(currentLanguage === "en" ? "Cannot process payment for a cancelled order." : "งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้");
        return;
      }

      const itemsPayload = dialogCart.map((item) => ({
        name: item.name,
        nameEn: item.nameEn || item.name,
        quantity: item.quantity,
        price: item.price,
        basePrice: item.basePrice,
        serviceId: item.id,
        category: item.category,
        unit: item.unit || "pcs",
      }));

      const uniqueCategories = Array.from(
        new Set(dialogCart.map((item) => item.category).filter(Boolean))
      );
      const derivedLaundryTypes =
        uniqueCategories.length > 0 ? uniqueCategories : undefined;

      const subtotal = dialogCart.reduce(
        (sum, item) => sum + safeCeil((item.price || 0) * (item.quantity || 0)),
        0
      );
      const expressRate = resolveDialogExpressRate(serviceSpeed, dialogCart, current);
      const surcharge = expressRate > 0 ? safeCeil(computeExpressEligibleSubtotal(dialogCart) * expressRate) : 0;
      const discountVal = showDialogDiscount
        ? (subtotal + surcharge) * (dialogDiscountPercent / 100)
        : 0;

      const hasActualItems = dialogCart.some(
        (item) => item.category !== "PACKAGE" && !String(item.name || "").toLowerCase().includes("package")
      );
      const currentCartHash = computeCartHash({
        items: dialogCart,
        serviceSpeed,
        fee,
        discountPercent: showDialogDiscount ? dialogDiscountPercent : 0,
        promoCode: appliedPromo?.code || promoCodeInput.trim() || null,
        promoDiscount: appliedPromo ? promoDiscountAmount : 0,
        vatType: dialogVatType,
        vatRate: dialogVatRate,
      });

      const isRfJob = editingJobId.startsWith("RF-");
      let targetPfNum: string | null = null;
      let targetPfRev: number | null = null;
      let targetPfHash: string | null = null;

      if (hasActualItems) {
        const existingPf = cleanProformaNumber(
          (current as any).proformaNumber ||
            (current as any).proformaReceiptNumber ||
            (proformaReceiptNumber && proformaReceiptNumber !== "DRAFT" ? proformaReceiptNumber : null)
        );
        if (existingPf) {
          targetPfNum = existingPf;
          const prevHash = (current as any).proformaCartHash || lastProformaCartHash;
          const isCartChanged = Boolean(prevHash && prevHash !== currentCartHash);
          const baseRev =
            (current as any).proformaRevision !== null && (current as any).proformaRevision !== undefined
              ? Number((current as any).proformaRevision)
              : proformaRevision !== null && proformaRevision !== undefined
                ? Number(proformaRevision)
                : isRfJob
                  ? 1
                  : 0;
          const isProformaCurrentForCart = Boolean(
            proformaPressedSinceLastEdit && (!lastProformaCartHash || currentCartHash === lastProformaCartHash)
          );
          targetPfRev =
            isCartChanged && !isProformaCurrentForCart && !current.isPaid && !(current as any).isShopPaid
              ? baseRev + 1
              : baseRev;
          targetPfHash = currentCartHash;
        } else {
          targetPfNum = generateProformaBaseNumber(editingJobId);
          targetPfRev = isRfJob ? 1 : 0;
          targetPfHash = currentCartHash;
        }

        setProformaReceiptNumber(targetPfNum);
        setProformaRevision(targetPfRev);
        setLastProformaCartHash(targetPfHash);
      }

      const updatedData: Partial<Job> = {
        items: itemsPayload as any,
        totalAmount: dialogTotal,
        fee,
        discount: discountVal,
        discountPercent: showDialogDiscount ? dialogDiscountPercent : 0,
        paymentChannel: paymentChannel || "Gateway",
        serviceType: dialogCart[0]?.id || current.serviceType || "wash_fold",
        ...(derivedLaundryTypes ? { laundryTypes: derivedLaundryTypes as any } : {}),
        ...(targetPfNum
          ? {
              proformaNumber: targetPfNum,
              proformaRevision: targetPfRev ?? 0,
              proformaCartHash: targetPfHash,
            }
          : {}),
      } as any;

      // Persist to store & DB immediately so the job reflects the new price and items
      await jobStore.updateJobDetails(editingJobId, updatedData);

      if (originalJobRef.current && originalJobRef.current.id === editingJobId) {
        Object.assign(originalJobRef.current, updatedData);
      }

      const updatedJob = {
        ...current,
        ...updatedData,
      };

      setOnlinePaymentJob(updatedJob);
    } catch (err: any) {
      console.error("Failed to update job before opening Beam Payment:", err);
      toast.error("ไม่สามารถอัปเดตราคาก่อนชำระเงินได้");
    } finally {
      setIsStartingBeamPayment(false);
    }
  };

  const handleCreateNewJobRef = useRef(handleCreateNewJob);
  handleCreateNewJobRef.current = handleCreateNewJob;
  const stableHandleCreateNewJob = useCallback(() => {
    handleCreateNewJobRef.current();
  }, []);

  const handleOpenSplitDeliveryRef = useRef(handleOpenSplitDelivery);
  handleOpenSplitDeliveryRef.current = handleOpenSplitDelivery;
  const stableHandleOpenSplitDelivery = useCallback((job: Job) => {
    handleOpenSplitDeliveryRef.current(job);
  }, []);

  const handleCreateOrderFromCalculatorRef = useRef(handleCreateOrderFromCalculator);
  handleCreateOrderFromCalculatorRef.current = handleCreateOrderFromCalculator;
  const stableHandleCreateOrderFromCalculator = useCallback((payload: CalculatorOrderPayload) => {
    handleCreateOrderFromCalculatorRef.current(payload);
  }, []);

  const stableHandleTopUp = useCallback((customer?: Customer | null) => {
    const validCustomer =
      customer && typeof customer === "object" && "id" in customer && typeof (customer as any).name === "string"
        ? customer
        : null;
    setTopUpCustomer(validCustomer);
    setShowTopUpDialog(true);
  }, []);

  const stableHandleNavigateToPois = useCallback(() => {
    setActiveTab("pois");
    window.history.replaceState(null, "", "#pois");
  }, []);

  const stableHandleNavigateToCalculator = useCallback(() => {
    setActiveTab("calculator");
    window.history.replaceState(null, "", "#calculator");
  }, []);

  const walkinPopupEnabledBranchIds: string[] = useMemo(() => {
    try {
      const parsed = systemSettings?.walkinCustomerPopupBranchIds
        ? JSON.parse(systemSettings.walkinCustomerPopupBranchIds)
        : [];
      return Array.isArray(parsed) ? parsed.map((id) => String(id)) : [];
    } catch {
      return [];
    }
  }, [systemSettings?.walkinCustomerPopupBranchIds]);
  const activeCreateJobBranchId =
    shopLocations[selectedStoreIndex]?.id || effectiveDefaultBranchId || "";
  const shouldUseWalkinCustomerPopup =
    (user?.role || "").toLowerCase() === "manager" &&
    Boolean(activeCreateJobBranchId) &&
    walkinPopupEnabledBranchIds.includes(activeCreateJobBranchId);

  const applySavedCustomerToJobDialog = (c: Customer) => {
    setServiceWeight(2);
    setOtherClothingName("");
    setOtherClothingPrice(0);
    setClothingItems({
      polo: { selected: false, quantity: 1 },
      tshirt: { selected: false, quantity: 1 },
      pants: { selected: false, quantity: 1 },
      dress: { selected: false, quantity: 1 },
      bedsheet: { selected: false, quantity: 1 },
      other: { selected: false, quantity: 1 },
    });
    const resolvedSavedPhones = resolveCustomerPhones({ customer: c });
    setCustomerName(c.name);
    setCustomerPhone(resolvedSavedPhones.primaryPhone || c.phone);
    setSelectedProfileCustomer(c);
    setAppliedPromo(null);
    setPromoCodeInput("");
    setPromoError(null);

    const cleanCustAddr =
      c.defaultAddress &&
      c.defaultAddress.trim() !== "--" &&
      c.defaultAddress.trim() !== "-"
        ? stripRoomSuffix(c.defaultAddress)
        : "";
    const validCustCoords = isRealCustomerCoords(c.defaultCoords, c.defaultAddress)
      ? c.defaultCoords
      : null;
    const custRoomVal = (
      c.roomNo ||
      (c.secondaryAddress ? c.secondaryAddress.replace(/^Room\s*/i, "") : "") ||
      ""
    ).trim();
    const existingDialogAddr = stripRoomSuffix(pickupLoc || deliveryLoc || "")
      .trim()
      .toLowerCase();
    const cleanIncomingAddr = cleanCustAddr.trim().toLowerCase();
    const existingDialogCoords = pickupCoords || deliveryCoords;
    const isSameCoords = Boolean(
      existingDialogCoords &&
        validCustCoords &&
        Math.abs(existingDialogCoords.lat - validCustCoords.lat) < 0.0008 &&
        Math.abs(existingDialogCoords.lng - validCustCoords.lng) < 0.0008
    );
    const isSameAddrText = Boolean(
      existingDialogAddr &&
        cleanIncomingAddr &&
        (existingDialogAddr === cleanIncomingAddr ||
          existingDialogAddr.includes(cleanIncomingAddr) ||
          cleanIncomingAddr.includes(existingDialogAddr))
    );
    const isVipTierChanged = Boolean(c.isVIP) !== Boolean(selectedVIPLabel);
    const shouldKeepLockedRoute = Boolean(
      editingFeeLock !== null &&
        !isVipTierChanged &&
        (!cleanIncomingAddr || !existingDialogAddr || isSameAddrText || isSameCoords)
    );

    if (shouldKeepLockedRoute) {
      if (!existingDialogAddr && cleanCustAddr) {
        setPickupLoc(cleanCustAddr);
        setPickupCoords(validCustCoords);
        setDeliveryLoc(cleanCustAddr);
        setDeliveryCoords(validCustCoords);
        if (isWalkIn && effectiveDefaultBranchId) {
          const idx = shopLocations.findIndex((s) => s.id === effectiveDefaultBranchId);
          if (idx >= 0) setSelectedStoreIndex(idx);
        } else {
          updateClosestStoreAsync(c.defaultCoords, c.defaultAddress, c.branchId || effectiveDefaultBranchId);
        }
      } else if (!validCustCoords && (c.branchId || effectiveDefaultBranchId)) {
        if (isWalkIn && effectiveDefaultBranchId) {
          const idx = shopLocations.findIndex((s) => s.id === effectiveDefaultBranchId);
          if (idx >= 0) setSelectedStoreIndex(idx);
        } else {
          updateClosestStoreAsync(null, undefined, c.branchId || effectiveDefaultBranchId);
        }
      }
      setPickupRoom(custRoomVal);
      setDeliveryRoom(custRoomVal);
      setIsFreeDelivery(Boolean(c.isCorporate && c.isFreeDelivery));
    } else {
      setPickupLoc(cleanCustAddr);
      setPickupRoom(custRoomVal);
      setPickupCoords(validCustCoords);

      setDeliveryLoc(cleanCustAddr);
      setDeliveryRoom(custRoomVal);
      setDeliveryCoords(validCustCoords);

      setIsDeliveryDirty(false);
      setIsFreeDelivery(Boolean(c.isCorporate && c.isFreeDelivery));
      if (isWalkIn && effectiveDefaultBranchId) {
        const idx = shopLocations.findIndex((s) => s.id === effectiveDefaultBranchId);
        if (idx >= 0) setSelectedStoreIndex(idx);
      } else {
        updateClosestStoreAsync(c.defaultCoords, c.defaultAddress, c.branchId || effectiveDefaultBranchId);
      }
      setEditingFeeLock(null);
    }

    if (c.isVIP) {
      setSelectedVIPLabel("VIP");
    } else {
      setSelectedVIPLabel("");
    }
    if (c.isMember) {
      setSelectedMemberLabel("Member");
      setSelectedMemberId(c.memberId || "");
      setPaymentChannel("Deduct Member");
    } else {
      setSelectedMemberLabel("");
      setSelectedMemberId(c.memberId || "");
      setPaymentChannel((prev) => (prev === "Deduct Member" ? "" : prev));
    }
    const resolvedSavedPl =
      !c.isMember && !c.isVIP && !c.isCorporate && c.priceListId === "PL-MP56NWKW"
        ? "regular"
        : c.priceListId || null;
    setCustomerPriceListId(resolvedSavedPl);
    handleServiceOrSpeedChange(
      serviceType,
      serviceSpeed,
      serviceWeight,
      resolvedSavedPl
    );

    setCustomerSearchQuery("");
    setShowCustomerDropdown(false);

    if (c.remark && c.remark.trim() !== "") {
      handleAddAdminLog(`CRM Remark: ${c.remark}`, true);
    }
  };

  const isNonameBrandJob =
    ((activeJob as any)?.brand || (!editingJobId ? selectedProfileCustomer?.brand : null)) === "noname_laundry";

  return (
    <>
      <AnimatePresence mode="wait">
        <motion.div
        className="flex min-h-screen bg-slate-50/70"
        variants={pageVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        key="admin-page"
      >
        {/* Sidebar */}
        <aside className={`hidden lg:flex flex-col border-r border-slate-200/80 bg-white/95 backdrop-blur-xl transition-all duration-300 sticky top-0 h-screen z-20 shadow-[1px_0_12px_-4px_rgba(15,23,42,0.04)] ${isSidebarCollapsed ? "w-[76px]" : "w-64"}`}>
          <div className="flex h-16 items-center justify-center border-b border-slate-100/90 px-4 overflow-hidden shrink-0">
            {isSidebarCollapsed ? (
              <div className="w-10 h-10 bg-gradient-to-br from-indigo-600 to-indigo-700 rounded-xl flex items-center justify-center font-black text-white text-lg shadow-sm shadow-indigo-500/20">
                T
              </div>
            ) : (
              <Logo />
            )}
          </div>
          
          <button 
            onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)} 
            className="absolute -right-3 top-5 bg-white border border-slate-200/90 rounded-full p-1 text-slate-400 hover:text-indigo-600 hover:border-indigo-200 shadow-sm z-30 transition-all cursor-pointer hover:scale-105"
            title={isSidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
          >
            {isSidebarCollapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </button>

          <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto overflow-x-hidden hide-scrollbar">
            {/* Group 1: Operations */}
            {(hasAccess("dashboard") || hasAccess("jobs") || hasAccess("pos") || hasAccess("billing") || hasAccess("tasks")) && (
              <div className="space-y-1">
                {!isSidebarCollapsed ? (
                  <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400 select-none">
                    Operations
                  </p>
                ) : (
                  <div className="mx-3 my-1 border-t border-slate-100" />
                )}

                {hasAccess("dashboard") && (
                  <motion.a
                    href="#dashboard"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("dashboard"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "dashboard"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Dashboard"
                  >
                    {activeTab === "dashboard" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <LayoutDashboard size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "dashboard" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && <span className="truncate">Dashboard</span>}
                  </motion.a>
                )}

                {hasAccess("jobs") && (
                  <motion.a
                    href="#jobs"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("jobs"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "jobs"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="All Jobs"
                  >
                    {activeTab === "jobs" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <Package size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "jobs" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && <span className="truncate">All Jobs</span>}
                  </motion.a>
                )}

                {hasAccess("pos") && (
                  <motion.a
                    href="#pos"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("pos"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "pos"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="POS Terminal"
                  >
                    {activeTab === "pos" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <CreditCard size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "pos" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && <span className="truncate">POS Terminal</span>}
                  </motion.a>
                )}

                {hasAccess("billing") && (
                  <Link 
                    href="/billing" 
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer text-slate-600 hover:text-slate-900 hover:bg-slate-100/70`}
                    title="Billing & Verification"
                  >
                    <Camera size={isSidebarCollapsed ? 20 : 17} className="shrink-0 text-slate-400 group-hover:text-slate-700 transition-colors" />
                    {!isSidebarCollapsed && <span className="truncate">Billing</span>}
                  </Link>
                )}

                {user?.role !== "rider" && systemSettings.enableItemCountQc !== "false" && (
                  <motion.a
                    href="#item-check"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("item-check"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "item-check"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Item Count & QC (ตรวจนับผ้าแยกแผนก)"
                  >
                    {activeTab === "item-check" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <Shirt size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "item-check" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && <span className="truncate">Item Count & QC</span>}
                  </motion.a>
                )}

                {hasAccess("tasks") && (
                <motion.a
                  href="#tasks"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("tasks"); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "tasks"
                      ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Tasks"
                >
                  {activeTab === "tasks" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                  )}
                  <ClipboardCheck size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "tasks" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Tasks</span>}
                </motion.a>
                )}

                {canAccessAiBrain && (
                  <motion.a
                    href="#ai-brain"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("ai-brain"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "ai-brain"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="AI Operations Brain"
                  >
                    {activeTab === "ai-brain" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <Brain size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "ai-brain" ? "text-indigo-600" : "text-indigo-400 group-hover:text-indigo-700"}`} />
                    {!isSidebarCollapsed && (
                      <span className="truncate flex items-center gap-1.5">
                        <span>AI Brain</span>
                        <span className="text-[9px] font-black uppercase bg-indigo-100 text-indigo-700 px-1.5 py-0.2 rounded-full">AI</span>
                      </span>
                    )}
                  </motion.a>
                )}
              </div>
            )}

            {/* Group 2: Sales & CRM */}
            {(hasAccess("customers") || hasAccess("services") || hasAccess("marketing") || hasAccess("top-spenders")) && (
              <div className="space-y-1">
                {!isSidebarCollapsed ? (
                  <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400 select-none">
                    Sales & CRM
                  </p>
                ) : (
                  <div className="mx-3 my-1 border-t border-slate-100" />
                )}

                {hasAccess("customers") && (
                  <motion.a
                    href="#customers"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("customers"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "customers"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Customers (CRM)"
                  >
                    {activeTab === "customers" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <div className="relative shrink-0">
                      <Users size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "customers" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                      {isSidebarCollapsed && canApproveWallet && pendingWalletMap.total > 0 && (
                        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-500 rounded-full animate-pulse border border-white" />
                      )}
                    </div>
                    {!isSidebarCollapsed && (
                      <div className="flex items-center justify-between flex-1 min-w-0">
                        <span className="truncate">Customers (CRM)</span>
                        {canApproveWallet && pendingWalletMap.total > 0 && (
                          <span className="ml-auto px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-white animate-pulse">
                            {pendingWalletMap.total}
                          </span>
                        )}
                      </div>
                    )}
                  </motion.a>
                )}

                {hasAccess("inbox") && (
                  <motion.a
                    href="#inbox"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("inbox"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "inbox"
                        ? "bg-emerald-50/90 text-emerald-700 ring-1 ring-emerald-500/20 shadow-2xs font-bold"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Omnichannel Chat (WhatsApp, LINE OA, Social)"
                  >
                    {activeTab === "inbox" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-emerald-600 rounded-r-full" />
                    )}
                    <MessageSquare size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "inbox" ? "text-emerald-600" : "text-emerald-500 group-hover:text-emerald-600"}`} />
                    {!isSidebarCollapsed && (
                      <div className="flex items-center justify-between flex-1 min-w-0">
                        <span className="truncate">Social Inbox (Chat)</span>
                        <span className="ml-auto px-1.5 py-0.2 rounded-full text-[9px] font-black bg-emerald-100 text-emerald-800">
                          WA/LINE
                        </span>
                      </div>
                    )}
                  </motion.a>
                )}

                {hasAccess("services") && (
                  <motion.a
                    href="#services"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("services"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "services"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Service Menu"
                  >
                    {activeTab === "services" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <Tag size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "services" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && <span className="truncate">Service Menu</span>}
                  </motion.a>
                )}

                {(hasAccess("settings") || hasAccess("services")) && (
                  <motion.a
                    href="#price-lists"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("price-lists"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "price-lists"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Dynamic Price Lists"
                  >
                    {activeTab === "price-lists" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <SlidersHorizontal size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "price-lists" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && (
                      <div className="flex items-center justify-between flex-1 min-w-0">
                        <span className="truncate">Price Lists</span>
                        <span className="ml-auto px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                          {priceLists.length}
                        </span>
                      </div>
                    )}
                  </motion.a>
                )}

                {hasAccess("marketing") && (
                  <motion.a
                    href="#marketing"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("marketing"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "marketing"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Marketing & Promos"
                  >
                    {activeTab === "marketing" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <Megaphone size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "marketing" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && <span className="truncate">Marketing & Promos</span>}
                  </motion.a>
                )}

                {hasAccess("top-spenders") && (
                  <motion.a
                    href="#top-spenders"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("top-spenders"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "top-spenders"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Top Spenders (฿)"
                  >
                    {activeTab === "top-spenders" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <Sparkles size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "top-spenders" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && <span className="truncate">Top Spenders (฿)</span>}
                  </motion.a>
                )}
              </div>
            )}

            {/* Group 3: Fleet & Map */}
            {(hasAccess("dispatch") || hasAccess("riders") || hasAccess("map") || hasAccess("calculator")) && (
              <div className="space-y-1">
                {!isSidebarCollapsed ? (
                  <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400 select-none">
                    Fleet & Map
                  </p>
                ) : (
                  <div className="mx-3 my-1 border-t border-slate-100" />
                )}

                {hasAccess("dispatch") && (
                  <motion.a
                    href="#dispatch"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("dispatch"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "dispatch"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Dispatch Schedule"
                  >
                    {activeTab === "dispatch" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <CalendarClock size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "dispatch" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && <span className="truncate">Dispatch Schedule</span>}
                  </motion.a>
                )}

                {hasAccess("riders") && (
                  <motion.a
                    href="#riders"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("riders"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "riders"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Riders"
                  >
                    {activeTab === "riders" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <Truck size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "riders" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && <span className="truncate">Riders</span>}
                  </motion.a>
                )}

                {hasAccess("map") && (
                  <motion.a
                    href="#map"
                    onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("map"); }}
                    whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                    className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                      activeTab === "map"
                        ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                    }`}
                    title="Live Map"
                  >
                    {activeTab === "map" && !isSidebarCollapsed && (
                      <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                    )}
                    <Map size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "map" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {!isSidebarCollapsed && <span className="truncate">Live Map</span>}
                  </motion.a>
                )}

                {hasAccess("calculator") && (
                  <button onClick={() => handleTabChange("calculator")} className="block w-full text-left">
                    <motion.div
                      whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                      className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                        activeTab === "calculator" || activeTab === "pois"
                          ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                          : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                      }`}
                      title="Distance Calculator"
                    >
                      {(activeTab === "calculator" || activeTab === "pois") && !isSidebarCollapsed && (
                        <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                      )}
                      <Calculator size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "calculator" || activeTab === "pois" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                      {!isSidebarCollapsed && <span className="truncate">Distance Calculator</span>}
                    </motion.div>
                  </button>
                )}
              </div>
            )}

            {/* Group 4: Management */}
            {(hasAccess("reports") || hasAccess("petty-cash") || hasAccess("reconciliation") || hasAccess("building-report") || hasAccess("activity-logs") || hasAccess("users") || hasAccess("settings") || hasAccess("remote-desk") || hasAccess("supplies")) && (
            <div className="space-y-1">
              {!isSidebarCollapsed ? (
                <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400 select-none">
                  Management
                </p>
              ) : (
                <div className="mx-3 my-1 border-t border-slate-100" />
              )}

              {hasAccess("reports") && (
                <motion.a
                  href="#reports"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("reports"); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "reports"
                      ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Reports & Analytics"
                >
                  {activeTab === "reports" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                  )}
                  <BarChart3 size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "reports" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Reports & Analytics</span>}
                </motion.a>
              )}

              {hasAccess("petty-cash") && (
                <motion.a
                  href="#petty-cash"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("petty-cash"); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "petty-cash"
                      ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Petty Cash Management (ระบบบริหารเงินสดย่อย)"
                >
                  {activeTab === "petty-cash" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                  )}
                  <div className="relative shrink-0 flex items-center justify-center">
                    <Wallet size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "petty-cash" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                    {isSidebarCollapsed && canApprovePettyCash && pettyCashPendingCount > 0 && (
                      <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-rose-500 rounded-full animate-pulse border border-white" />
                    )}
                  </div>
                  {!isSidebarCollapsed && (
                    <div className="flex items-center justify-between flex-1 min-w-0 gap-1.5">
                      <span className="truncate">Petty Cash</span>
                      {canApprovePettyCash && pettyCashPendingCount > 0 && (
                        <span className="ml-auto px-1.5 py-0.5 rounded-full text-[10px] font-black bg-rose-500 text-white animate-pulse shrink-0">
                          {pettyCashPendingCount}
                        </span>
                      )}
                    </div>
                  )}
                </motion.a>
              )}

              {hasAccess("reconciliation") && (
                <motion.a
                  href="#reconciliation"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("reconciliation"); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "reconciliation"
                      ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Bank & Gateway Reconciliation (กระทบยอดบัญชี)"
                >
                  {activeTab === "reconciliation" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                  )}
                  <Scale size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "reconciliation" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Bank Reconciliation</span>}
                </motion.a>
              )}

              {hasAccess("building-report") && (
                <motion.a
                  href="#building-report"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("building-report"); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "building-report"
                      ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Building BD Report"
                >
                  {activeTab === "building-report" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                  )}
                  <Building size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "building-report" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Building BD Report</span>}
                </motion.a>
              )}

              {(canAccessAiBrain || user?.department === "accounting_cso" || hasAccess("settings") || hasAccess("customers")) && (
                <motion.a
                  href="#hotels"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("hotels"); setIsMobileMenuOpen(false); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "hotels"
                      ? "bg-emerald-50/90 text-emerald-800 ring-1 ring-emerald-500/20 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Hotel Partners & QR Portal"
                >
                  {activeTab === "hotels" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-emerald-600 rounded-r-full" />
                  )}
                  <Building size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "hotels" ? "text-emerald-700" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Hotel Partners</span>}
                </motion.a>
              )}

              {hasAccess("activity-logs") && (
                <motion.a
                  href="#activity-logs"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("activity-logs"); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "activity-logs"
                      ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Activity Logs"
                >
                  {activeTab === "activity-logs" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                  )}
                  <ClipboardList size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "activity-logs" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Activity Logs</span>}
                </motion.a>
              )}

              {hasAccess("users") && (
                <motion.a
                  href="#users"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("users"); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "users"
                      ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Manage Users"
                >
                  {activeTab === "users" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                  )}
                  <ShieldCheck size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "users" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Manage Users</span>}
                </motion.a>
              )}

              {hasAccess("settings") && (
                <motion.a
                  href="#settings"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("settings"); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "settings"
                      ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Settings"
                >
                  {activeTab === "settings" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                  )}
                  <Settings size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "settings" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Settings</span>}
                </motion.a>
              )}

              {hasAccess("remote-desk") && (
                <motion.a
                  href="#remote-desk"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("remote-desk"); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "remote-desk"
                      ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Remote Desk (Branch PCs)"
                >
                  {activeTab === "remote-desk" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                  )}
                  <Monitor size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "remote-desk" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Remote Desk</span>}
                </motion.a>
              )}

              {hasAccess("supplies") && (
              <motion.a
                href="#supplies"
                onClick={(e) => {
                  e.preventDefault();
                  setActiveTab("supplies");
                  window.location.hash = "supplies";
                }}
                whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                  activeTab === "supplies"
                    ? "bg-sky-50/90 text-sky-700 ring-1 ring-sky-500/20 shadow-2xs font-bold"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                }`}
                title="Order Supplies"
              >
                {activeTab === "supplies" && !isSidebarCollapsed && (
                  <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-sky-600 rounded-r-full" />
                )}
                <Droplets size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "supplies" ? "text-sky-600" : "text-sky-500 group-hover:text-sky-600"}`} />
                {!isSidebarCollapsed && (
                  <span className="truncate flex items-center justify-between flex-1">
                    <span>Order Supplies</span>
                  </span>
                )}
              </motion.a>
              )}
            </div>
            )}
          </nav>

          {/* Sidebar User Profile & Actions Footer */}
          <div className="border-t border-slate-100 p-3 space-y-2 bg-slate-50/50">
            {!isSidebarCollapsed ? (
              <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-xl bg-white border border-slate-200/70 shadow-2xs">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-600 to-sky-500 text-white font-bold text-xs flex items-center justify-center shrink-0 uppercase shadow-2xs">
                  {(user?.name || user?.email || "U").slice(0, 2)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900 truncate leading-tight">
                    {user?.name || user?.email?.split("@")[0] || "Staff"}
                  </p>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 truncate">
                    {user?.role || "Staff"}
                  </p>
                </div>
              </div>
            ) : (
              <div
                className="w-9 h-9 mx-auto rounded-xl bg-gradient-to-br from-indigo-600 to-sky-500 text-white font-bold text-xs flex items-center justify-center uppercase shadow-2xs"
                title={`${user?.name || user?.email || "Staff"} (${user?.role || "staff"})`}
              >
                {(user?.name || user?.email || "U").slice(0, 2)}
              </div>
            )}
            <div className={`flex ${isSidebarCollapsed ? "flex-col gap-1" : "items-center gap-1"}`}>
              <Link href="/privacy" className={isSidebarCollapsed ? "w-full" : "flex-1"}>
                <Button variant="ghost" size="sm" className={`w-full h-8 gap-1.5 text-xs text-slate-500 hover:text-slate-900 hover:bg-slate-200/50 rounded-lg cursor-pointer ${isSidebarCollapsed ? 'px-0 justify-center' : 'justify-start px-2.5'}`} title="Privacy Policy">
                  <ShieldCheck size={15} className="shrink-0" />
                  {!isSidebarCollapsed && <span className="truncate">Privacy</span>}
                </Button>
              </Link>
              <Button variant="ghost" size="sm" className={`${isSidebarCollapsed ? "w-full px-0 justify-center" : "flex-1 justify-start px-2.5"} h-8 gap-1.5 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer`} onClick={handleLogout} title="Logout">
                <LogOut size={15} className="shrink-0" />
                {!isSidebarCollapsed && <span className="truncate">Logout</span>}
              </Button>
            </div>
          </div>
        </aside>

        {/* Mobile Navigation Drawer */}
        <AnimatePresence>
          {isMobileMenuOpen && (
            <>
              {/* Drawer Backdrop */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 0.4 }}
                exit={{ opacity: 0 }}
                onClick={() => setIsMobileMenuOpen(false)}
                className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-40 lg:hidden"
              />
              {/* Drawer Sidebar Menu */}
              <motion.div
                initial={{ x: "-100%" }}
                animate={{ x: 0 }}
                exit={{ x: "-100%" }}
                transition={{ type: "spring", damping: 25, stiffness: 200 }}
                className="fixed inset-y-0 left-0 w-72 bg-white shadow-2xl z-50 lg:hidden flex flex-col h-full border-r border-slate-200/80"
              >
                {/* Header logo & close action */}
                <div className="flex h-16 items-center justify-between border-b border-slate-100 px-5 shrink-0">
                  <Logo />
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="text-slate-400 hover:text-slate-700 rounded-xl"
                  >
                    <X size={18} />
                  </Button>
                </div>

                {/* Sidebar Tab Nav Items (Grouped) */}
                <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto hide-scrollbar">
                  {/* Operations */}
                  <div className="space-y-1">
                    <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">Operations</p>
                    {hasAccess("dashboard") && (
                      <a
                        href="#dashboard"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("dashboard");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "dashboard" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <LayoutDashboard size={17} className={activeTab === "dashboard" ? "text-indigo-600" : "text-slate-400"} />
                        <span>Dashboard</span>
                      </a>
                    )}
                    {hasAccess("jobs") && (
                      <a
                        href="#jobs"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("jobs");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "jobs" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <Package size={17} className={activeTab === "jobs" ? "text-indigo-600" : "text-slate-400"} />
                        <span>All Jobs</span>
                      </a>
                    )}
                    {hasAccess("pos") && (
                      <a
                        href="#pos"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("pos");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "pos" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <CreditCard size={17} className={activeTab === "pos" ? "text-indigo-600" : "text-slate-400"} />
                        <span>POS Terminal</span>
                      </a>
                    )}
                    {hasAccess("billing") && (
                      <Link
                        href="/billing"
                        onClick={() => setIsMobileMenuOpen(false)}
                        className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer text-slate-600 hover:bg-slate-100/70"
                      >
                        <Camera size={17} className="text-slate-400" />
                        <span>Billing</span>
                      </Link>
                    )}
                    {user?.role !== "rider" && systemSettings.enableItemCountQc !== "false" && (
                      <a
                        href="#item-check"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("item-check");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "item-check" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <Shirt size={17} className={activeTab === "item-check" ? "text-indigo-600" : "text-slate-400"} />
                        <span>Item Count & QC</span>
                      </a>
                    )}
                    {hasAccess("tasks") && (
                    <a
                      href="#tasks"
                      onClick={(e) => {
                        e.preventDefault();
                        handleTabChange("tasks");
                        setIsMobileMenuOpen(false);
                      }}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                        activeTab === "tasks" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                      }`}
                    >
                      <ClipboardCheck size={17} className={activeTab === "tasks" ? "text-indigo-600" : "text-slate-400"} />
                      <span>Tasks</span>
                    </a>
                    )}
                    {canAccessAiBrain && (
                      <a
                        href="#ai-brain"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("ai-brain");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "ai-brain" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <Brain size={17} className={activeTab === "ai-brain" ? "text-indigo-600" : "text-indigo-400"} />
                        <span>AI Brain</span>
                      </a>
                    )}
                  </div>

                  {/* Sales & CRM */}
                  {(hasAccess("customers") || hasAccess("services") || hasAccess("marketing") || hasAccess("top-spenders")) && (
                    <div className="space-y-1">
                      <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">Sales & CRM</p>
                      {hasAccess("customers") && (
                        <a
                          href="#customers"
                          onClick={(e) => {
                            e.preventDefault();
                            handleTabChange("customers");
                            setIsMobileMenuOpen(false);
                          }}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                            activeTab === "customers" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                          }`}
                        >
                          <Users size={17} className={activeTab === "customers" ? "text-indigo-600" : "text-slate-400"} />
                          <span className="flex-1">Customers (CRM)</span>
                          {canApproveWallet && pendingWalletMap.total > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-white animate-pulse">
                              {pendingWalletMap.total}
                            </span>
                          )}
                        </a>
                      )}
                      {hasAccess("services") && (
                        <a
                          href="#services"
                          onClick={(e) => {
                            e.preventDefault();
                            handleTabChange("services");
                            setIsMobileMenuOpen(false);
                          }}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                            activeTab === "services" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                          }`}
                        >
                          <Tag size={17} className={activeTab === "services" ? "text-indigo-600" : "text-slate-400"} />
                          <span>Service Menu</span>
                        </a>
                      )}
                      {(hasAccess("settings") || hasAccess("services")) && (
                        <a
                          href="#price-lists"
                          onClick={(e) => {
                            e.preventDefault();
                            handleTabChange("price-lists");
                            setIsMobileMenuOpen(false);
                          }}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                            activeTab === "price-lists" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                          }`}
                        >
                          <SlidersHorizontal size={17} className={activeTab === "price-lists" ? "text-indigo-600" : "text-slate-400"} />
                          <span>Price Lists</span>
                          <span className="ml-auto px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                            {priceLists.length}
                          </span>
                        </a>
                      )}
                      {hasAccess("marketing") && (
                        <a
                          href="#marketing"
                          onClick={(e) => {
                            e.preventDefault();
                            handleTabChange("marketing");
                            setIsMobileMenuOpen(false);
                          }}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                            activeTab === "marketing" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                          }`}
                        >
                          <Megaphone size={17} className={activeTab === "marketing" ? "text-indigo-600" : "text-slate-400"} />
                          <span>Marketing & Promos</span>
                        </a>
                      )}
                      {hasAccess("top-spenders") && (
                        <a
                          href="#top-spenders"
                          onClick={(e) => {
                            e.preventDefault();
                            handleTabChange("top-spenders");
                            setIsMobileMenuOpen(false);
                          }}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                            activeTab === "top-spenders" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                          }`}
                        >
                          <Sparkles size={17} className={activeTab === "top-spenders" ? "text-indigo-600" : "text-slate-400"} />
                          <span>Top Spenders (฿)</span>
                        </a>
                      )}
                    </div>
                  )}

                  {/* Fleet & Map */}
                  {(hasAccess("dispatch") || hasAccess("riders") || hasAccess("map") || hasAccess("calculator")) && (
                    <div className="space-y-1">
                      <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">Fleet & Map</p>
                      {hasAccess("dispatch") && (
                        <a
                          href="#dispatch"
                          onClick={(e) => {
                            e.preventDefault();
                            handleTabChange("dispatch");
                            setIsMobileMenuOpen(false);
                          }}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                            activeTab === "dispatch" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                          }`}
                        >
                          <CalendarClock size={17} className={activeTab === "dispatch" ? "text-indigo-600" : "text-slate-400"} />
                          <span>Dispatch Schedule</span>
                        </a>
                      )}
                      {hasAccess("riders") && (
                        <a
                          href="#riders"
                          onClick={(e) => {
                            e.preventDefault();
                            handleTabChange("riders");
                            setIsMobileMenuOpen(false);
                          }}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                            activeTab === "riders" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                          }`}
                        >
                          <Truck size={17} className={activeTab === "riders" ? "text-indigo-600" : "text-slate-400"} />
                          <span>Riders</span>
                        </a>
                      )}
                      {hasAccess("map") && (
                        <a
                          href="#map"
                          onClick={(e) => {
                            e.preventDefault();
                            handleTabChange("map");
                            setIsMobileMenuOpen(false);
                          }}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                            activeTab === "map" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                          }`}
                        >
                          <Map size={17} className={activeTab === "map" ? "text-indigo-600" : "text-slate-400"} />
                          <span>Live Map</span>
                        </a>
                      )}
                      {hasAccess("calculator") && (
                        <a
                          href="#calculator"
                          onClick={(e) => {
                            e.preventDefault();
                            handleTabChange("calculator");
                            setIsMobileMenuOpen(false);
                          }}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                            activeTab === "calculator" || activeTab === "pois" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                          }`}
                        >
                          <Calculator size={17} className={activeTab === "calculator" || activeTab === "pois" ? "text-indigo-600" : "text-slate-400"} />
                          <span>Distance Calculator</span>
                        </a>
                      )}
                    </div>
                  )}

                  {/* Management */}
                  {(hasAccess("reports") || hasAccess("petty-cash") || hasAccess("building-report") || hasAccess("activity-logs") || hasAccess("users") || hasAccess("settings") || hasAccess("inbox") || hasAccess("supplies")) && (
                  <div className="space-y-1">
                    <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">Management</p>
                    {hasAccess("reports") && (
                      <a
                        href="#reports"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("reports");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "reports" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <BarChart3 size={17} className={activeTab === "reports" ? "text-indigo-600" : "text-slate-400"} />
                        <span>Reports & Analytics</span>
                      </a>
                    )}
                    {hasAccess("petty-cash") && (
                      <a
                        href="#petty-cash"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("petty-cash");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "petty-cash" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <Wallet size={17} className={activeTab === "petty-cash" ? "text-indigo-600" : "text-slate-400"} />
                        <span className="flex-1">Petty Cash</span>
                        {canApprovePettyCash && pettyCashPendingCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-rose-500 text-white animate-pulse">
                            {pettyCashPendingCount}
                          </span>
                        )}
                      </a>
                    )}
                    {hasAccess("reconciliation") && (
                      <a
                        href="#reconciliation"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("reconciliation");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "reconciliation" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <Scale size={17} className={activeTab === "reconciliation" ? "text-indigo-600" : "text-slate-400"} />
                        <span>Bank Reconciliation</span>
                      </a>
                    )}
                    {hasAccess("building-report") && (
                <motion.a
                  href="#building-report"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("building-report"); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "building-report"
                      ? "bg-indigo-50/90 text-indigo-700 ring-1 ring-indigo-500/15 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Building BD Report"
                >
                  {activeTab === "building-report" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-indigo-600 rounded-r-full" />
                  )}
                  <Building size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "building-report" ? "text-indigo-600" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Building BD Report</span>}
                </motion.a>
              )}

              {(canAccessAiBrain || user?.department === "accounting_cso" || hasAccess("settings") || hasAccess("customers")) && (
                <motion.a
                  href="#hotels"
                  onClick={(e: React.MouseEvent) => { e.preventDefault(); handleTabChange("hotels"); setIsMobileMenuOpen(false); }}
                  whileHover={{ x: isSidebarCollapsed ? 0 : 2 }}
                  className={`group relative flex items-center gap-3 rounded-xl ${isSidebarCollapsed ? 'px-0 justify-center h-10 w-10 mx-auto' : 'px-3 py-2'} text-[13px] font-semibold transition-all cursor-pointer ${
                    activeTab === "hotels"
                      ? "bg-emerald-50/90 text-emerald-800 ring-1 ring-emerald-500/20 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                  }`}
                  title="Hotel Partners & QR Portal"
                >
                  {activeTab === "hotels" && !isSidebarCollapsed && (
                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-emerald-600 rounded-r-full" />
                  )}
                  <Building size={isSidebarCollapsed ? 20 : 17} className={`shrink-0 transition-colors ${activeTab === "hotels" ? "text-emerald-700" : "text-slate-400 group-hover:text-slate-700"}`} />
                  {!isSidebarCollapsed && <span className="truncate">Hotel Partners</span>}
                </motion.a>
              )}

              {hasAccess("activity-logs") && (
                      <a
                        href="#activity-logs"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("activity-logs");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "activity-logs" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <ClipboardList size={17} className={activeTab === "activity-logs" ? "text-indigo-600" : "text-slate-400"} />
                        <span>Activity Logs</span>
                      </a>
                    )}
                    {hasAccess("users") && (
                      <a
                        href="#users"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("users");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "users" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <ShieldCheck size={17} className={activeTab === "users" ? "text-indigo-600" : "text-slate-400"} />
                        <span>Manage Users</span>
                      </a>
                    )}
                    {hasAccess("settings") && (
                      <a
                        href="#settings"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("settings");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "settings" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <Settings size={17} className={activeTab === "settings" ? "text-indigo-600" : "text-slate-400"} />
                        <span>Settings</span>
                      </a>
                    )}
                    {hasAccess("remote-desk") && (
                      <a
                        href="#remote-desk"
                        onClick={(e) => {
                          e.preventDefault();
                          handleTabChange("remote-desk");
                          setIsMobileMenuOpen(false);
                        }}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                          activeTab === "remote-desk" ? "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-500/15" : "text-slate-600 hover:bg-slate-100/70"
                        }`}
                      >
                        <Monitor size={17} className={activeTab === "remote-desk" ? "text-indigo-600" : "text-slate-400"} />
                        <span>Remote Desk</span>
                      </a>
                    )}
                    {hasAccess("inbox") && (
                    <a
                      href="#inbox"
                      onClick={(e) => {
                        e.preventDefault();
                        setActiveTab("inbox");
                        window.location.hash = "inbox";
                        setIsMobileMenuOpen(false);
                      }}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                        activeTab === "inbox" ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-500/20 font-bold" : "text-slate-600 hover:bg-slate-100/70"
                      }`}
                    >
                      <MessageSquare size={17} className={activeTab === "inbox" ? "text-emerald-600" : "text-emerald-500"} />
                      <span>Social Inbox (WhatsApp & LINE)</span>
                    </a>
                    )}
                    {hasAccess("supplies") && (
                    <a
                      href="#supplies"
                      onClick={(e) => {
                        e.preventDefault();
                        setActiveTab("supplies");
                        window.location.hash = "supplies";
                        setIsMobileMenuOpen(false);
                      }}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                        activeTab === "supplies" ? "bg-sky-50 text-sky-700 ring-1 ring-sky-500/20 font-bold" : "text-slate-600 hover:bg-slate-100/70"
                      }`}
                    >
                      <Droplets size={17} className={activeTab === "supplies" ? "text-sky-600" : "text-sky-500"} />
                      <span>Order Supplies</span>
                    </a>
                    )}
                  </div>
                  )}
                </nav>

                {/* Drawer Footer Actions */}
                <div className="border-t border-slate-100 p-3 space-y-2 bg-slate-50/50">
                  <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-white border border-slate-200/70">
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-600 to-sky-500 text-white font-bold text-xs flex items-center justify-center shrink-0 uppercase">
                      {(user?.name || user?.email || "U").slice(0, 2)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 truncate">{user?.name || user?.email?.split("@")[0] || "Staff"}</p>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 truncate">{user?.role || "Staff"}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Link href="/privacy" onClick={() => setIsMobileMenuOpen(false)} className="flex-1">
                      <Button variant="ghost" size="sm" className="w-full h-8 gap-1.5 text-xs text-slate-500 hover:text-slate-900 justify-start">
                        <ShieldCheck size={15} />
                        <span>Privacy</span>
                      </Button>
                    </Link>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="flex-1 h-8 gap-1.5 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 justify-start"
                      onClick={() => {
                        handleLogout();
                        setIsMobileMenuOpen(false);
                      }}
                    >
                      <LogOut size={15} />
                      <span>Logout</span>
                    </Button>
                  </div>
                </div>
              </motion.div>
            </>
          )}
        </AnimatePresence>

        {/* Main Content */}
        <main className="flex-1 flex flex-col min-w-0 bg-slate-50/70 tls-main-content tls-zoom-active">
          {isVersionOutdated && (
            <div className="w-full bg-amber-500 text-slate-950 px-4 py-2.5 text-xs font-bold flex items-center justify-between shadow-md z-30 shrink-0">
              <div className="flex items-center gap-2">
                <AlertTriangle size={16} className="text-slate-950 shrink-0" />
                <span>ระบบมีการอัปเดตเวอร์ชันใหม่ กรุณากดรีเฟรชหน้าจอเพื่อโหลดเวอร์ชันล่าสุด</span>
              </div>
              <button 
                type="button"
                onClick={() => {
                  if (typeof window !== "undefined" && localStorage.getItem("authRememberMe") === "true") {
                    window.location.reload();
                  } else {
                    Promise.resolve(logout()).finally(() => { window.location.replace('/login?reason=new_deploy'); });
                  }
                }}
                className="bg-slate-900 text-white px-3 py-1 rounded text-xs font-bold hover:bg-slate-800 transition shrink-0 cursor-pointer"
              >
                รีเฟรชเดี๋ยวนี้ (Refresh)
              </button>
            </div>
          )}
          {/* Read-Only User Simulation Banner (Admin View As) */}
          <UserSimulationBanner shopLocations={shopLocations} />
          {/* Top bar */}
          <header className={`sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200/80 bg-white/85 backdrop-blur-md px-4 sm:px-6 lg:px-8 shrink-0 ${activeTab === 'pos' ? 'lg:hidden' : ''}`}>
            <div className="flex items-center gap-3 lg:hidden">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsMobileMenuOpen(true)}
                className="text-slate-600 hover:text-slate-900 rounded-xl"
              >
                <Menu size={20} />
              </Button>
              <Logo />
            </div>

            {(() => {
              const tabMeta: Record<string, { section: string; title: string; subtitle: string }> = {
                dashboard: { section: "Operations", title: "Command Center", subtitle: "Live orders, fleet overview & team tasks" },
                jobs: { section: "Operations", title: "All Jobs", subtitle: "Kanban board, order tracking & payment statuses" },
                "item-check": { section: "Operations", title: "Laundry Item Count & Department QC", subtitle: "Checker garment counting, Washing & Ironing counter-checks, and Final Packing verification" },
                pos: { section: "Operations", title: "POS Terminal", subtitle: "In-store walk-in & order creation" },
                tasks: { section: "Operations", title: "Task Management", subtitle: "Team assignments, checklists & SLA tracking" },
                customers: { section: "Sales & CRM", title: "Customers (CRM)", subtitle: "Profiles, corporate accounts, wallets & vouchers" },
                services: { section: "Sales & CRM", title: "Service Menu", subtitle: "Pricing tiers, laundry packages & catalog" },
                "price-lists": { section: "Sales & CRM", title: "Dynamic Price Lists", subtitle: "Corporate B2B contracts & custom customer price overrides" },
                marketing: { section: "Sales & CRM", title: "Marketing & Promos", subtitle: "Campaigns, vouchers & customer acquisition" },
                "top-spenders": { section: "Sales & CRM", title: "Top Spenders & Loyalty (฿)", subtitle: "Members, VIP & Corporate leaderboards by Baht spent, top-ups & service frequency" },
                dispatch: { section: "Fleet & Map", title: "Dispatch Schedule", subtitle: "Rider shifts, pickup & delivery routing" },
                riders: { section: "Fleet & Map", title: "Rider Fleet", subtitle: "Rider profiles, commissions & status" },
                map: { section: "Fleet & Map", title: "Live GPS Map", subtitle: "Real-time rider locations & branch hubs" },
                calculator: { section: "Fleet & Map", title: "Distance Calculator", subtitle: "Route fee estimation & POI management" },
                pois: { section: "Fleet & Map", title: "POI Locations", subtitle: "Saved buildings, condos & coordinates" },
                reports: { section: "Management", title: "Reports & Analytics", subtitle: "Revenue, payment splits & historical insights" },
                "petty-cash": { section: "Management", title: "Petty Cash Management (ระบบบริหารเงินสดย่อย)", subtitle: "Individual custodian wallets, replenishment & expense audit trail (กระเป๋าเงินสดย่อยรายบุคคล เติมเงิน และบันทึกค่าใช้จ่าย)" },
                "building-report": { section: "Management", title: "Building Sales & BD Report", subtitle: "Top condos, hotels & buildings in Bangkok & Pattaya for B2B outreach" },
                hotels: { section: "Management", title: "Hotel Partners & QR Portal", subtitle: "Hotel contracts, per-room QR codes, staff portal access & commission reporting" },
                "activity-logs": { section: "Management", title: "Activity Logs", subtitle: "System audit trail & staff actions" },
                users: { section: "Management", title: "Manage Users", subtitle: "Staff accounts, roles & branch permissions" },
                settings: { section: "Management", title: "System Settings", subtitle: "Branches, payment channels & configurations" },
                supplies: { section: "Operations", title: "Order Supplies", subtitle: "Branch supply orders, replenishment & procurement processing" },
                inbox: { section: "Sales & CRM", title: "Omnichannel Social Inbox", subtitle: "Unified customer chat across WhatsApp, LINE OA, Messenger, Instagram & Telegram" },
              };
              const currentMeta = tabMeta[activeTab] || { section: "Workspace", title: "Dashboard", subtitle: "That Laundry Shop" };
              return (
                <div className="hidden lg:flex items-center gap-3 min-w-0">
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600/90 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                        {currentMeta.section}
                      </span>
                      <span className="text-slate-300 text-xs">/</span>
                      <h1 className="text-base font-bold text-slate-900 tracking-tight truncate">
                        {currentMeta.title}
                      </h1>
                    </div>
                  </div>
                  <span className="hidden xl:inline-flex items-center gap-1.5 ml-2 px-2.5 py-1 rounded-lg bg-slate-100/80 text-slate-500 text-xs font-medium border border-slate-200/60">
                    <Clock size={12} className="text-slate-400" />
                    {format(new Date(), "EEE, dd MMM yyyy")}
                  </span>
                </div>
              );
            })()}
            
            <div className="flex items-center gap-2.5">
              {/* Working Branch Pill for multi-branch non-Admin staff */}
              {isMultiBranchNonAdmin && validWorkingBranchId && (() => {
                const workingShop = shopLocations.find((s) => s.id === validWorkingBranchId);
                return (
                  <button
                    type="button"
                    onClick={() => setIsBranchSwitcherOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200/90 text-xs font-extrabold transition-colors cursor-pointer shrink-0"
                    title="สาขาที่ประจำวันนี้ — คลิกเพื่อเปลี่ยนสาขา"
                  >
                    <Store size={13} className="text-indigo-600 shrink-0" />
                    <span className="max-w-[140px] truncate">
                      {getCleanBranchName(workingShop?.name || validWorkingBranchId)}
                    </span>
                    <ChevronDown size={12} className="text-indigo-500 shrink-0" />
                  </button>
                );
              })()}
              {/* Personal 6-Digit Remote Support ID for every allowed company staff member */}
              {user && hasAccess("remote-desk") && (
                <RemoteDeskHeaderWidget
                  userName={user.name || user.email}
                  branchName={shopLocations.find((s) => s.id === effectiveDefaultBranchId)?.name || null}
                />
              )}
              {/* Real-time Connection & Save Status Indicator */}
              {(() => {
                const saveEntries = Object.entries(realtimeState.jobSaveStates || {});
                const savingCount = saveEntries.filter(([, s]) => s.status === 'saving').length;
                const failedEntry = saveEntries.find(([, s]) => s.status === 'failed' || s.status === 'conflict');
                const conn = realtimeState.connectionStatus;

                if (savingCount > 0) {
                  return (
                    <div
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-sky-50 text-sky-700 border border-sky-200 shadow-2xs"
                      title="Saving changes to server..."
                    >
                      <span className="w-2 h-2 rounded-full bg-sky-500 animate-ping" />
                      <span>Saving{savingCount > 1 ? ` (${savingCount})` : '...'}</span>
                    </div>
                  );
                }
                if (failedEntry) {
                  const [failedJobId, failedState] = failedEntry;
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        const targetJob = jobs.find(j => j.id === failedJobId);
                        if (targetJob) {
                          handleEditFullJob(targetJob);
                          setDialogOpen(true);
                        } else {
                          realtimeStore.clearJobSaveState(failedJobId);
                        }
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer shadow-2xs"
                      title={failedState.message || "Save failed"}
                    >
                      <AlertTriangle size={12} className="text-rose-600 shrink-0" />
                      <span>{failedState.status === 'conflict' ? 'Save Conflict' : 'Save Failed'} (#{failedJobId})</span>
                    </button>
                  );
                }
                if (conn === 'connected') {
                  return (
                    <div
                      className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50/90 text-emerald-700 border border-emerald-200/80"
                      title="Real-time order updates active (SSE)"
                    >
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      <span>Live</span>
                    </div>
                  );
                }
                if (conn === 'reconnecting' || conn === 'connecting') {
                  return (
                    <div
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200"
                      title="Reconnecting to real-time stream..."
                    >
                      <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                      <span className="hidden sm:inline">Reconnecting...</span>
                    </div>
                  );
                }
                if (conn === 'fallback_polling') {
                  return (
                    <div
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-300"
                      title="Live stream unavailable — syncing automatically via lightweight fallback polling"
                    >
                      <span className="w-2 h-2 rounded-full bg-amber-500" />
                      <span className="hidden sm:inline">Fallback Sync</span>
                    </div>
                  );
                }
                return (
                  <div
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200"
                    title="Offline — changes will not save until connection is restored"
                  >
                    <span className="w-2 h-2 rounded-full bg-rose-500" />
                    <span>Disconnected</span>
                  </div>
                );
              })()}
              {canApproveWallet && pendingWalletMap.total > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    handleTabChange("customers");
                    window.dispatchEvent(new CustomEvent("open-crm-tab", { detail: { tab: "wallet_approvals" } }));
                  }}
                  className="h-9 px-3 bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 flex items-center gap-1.5 rounded-xl text-xs font-bold shadow-2xs animate-pulse cursor-pointer"
                  title="Pending wallet approvals"
                >
                  <Wallet size={14} className="text-amber-600 shrink-0" />
                  <span className="hidden sm:inline">Wallet Approvals</span>
                  <span className="px-1.5 py-0.2 bg-amber-600 text-white rounded-full text-[10px] font-black">
                    {pendingWalletMap.total}
                  </span>
                </Button>
              )}
              <UserSimulatorButton shopLocations={shopLocations} />
              <NotificationBell
                onSelectTask={(taskId) => {
                  handleTabChange("tasks");
                  window.dispatchEvent(new CustomEvent("open-task-modal", { detail: { taskId } }));
                }}
              />

              {/* Universal Fit Screen Button on Every Page */}
              <FitScreenToggle />
              <Button 
                variant="outline" 
                size="icon"
                className="lg:hidden text-rose-500 hover:text-rose-600 hover:bg-rose-50 border-rose-200 rounded-xl" 
                onClick={handleLogout}
                title="Logout"
              >
                <LogOut size={16} />
              </Button>

              {(user?.role === 'admin' || hasAccess('dashboard') || hasAccess('jobs') || (hasAccess('dispatch') && user?.role !== 'rider')) && (
                <Dialog 
                  open={dialogOpen} 
                  onOpenChange={(open, eventDetails) => {
                    if (!open && eventDetails?.reason === 'outside-press') {
                      return;
                    }
                    if (!open) {
                      resetDialogForm();
                    }
                    setDialogOpen(open);
                  }} 
                  disablePointerDismissal={true}

                >
                  <motion.div whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.98 }}>
                    <Button 
                      onClick={handleCreateNewJob}
                      className="h-9 px-4 gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-xl shadow-xs shadow-indigo-600/20 cursor-pointer border-none text-xs sm:text-sm"
                    >
                      <Plus size={16} />
                      <span className="hidden sm:inline">Create New Job</span>
                      <span className="sm:hidden">New Job</span>
                    </Button>
                  </motion.div>
                  <DialogContent className={`w-screen max-w-none h-[100dvh] rounded-none border-0 sm:w-full sm:max-w-[98vw] ${modalLayoutCols === "5" ? "2xl:max-w-[98.5vw] xl:max-w-[98vw]" : "2xl:max-w-[1740px] xl:max-w-[97vw]"} p-0 overflow-hidden bg-slate-100/80 sm:rounded-2xl sm:border sm:border-slate-200/90 shadow-2xl flex flex-col sm:h-[95vh]`}>
                    {isVersionOutdated && (
                      <div className="sticky top-0 z-50 flex items-center justify-between gap-2 px-4 py-2 bg-amber-500 text-slate-950 text-xs font-bold shadow-md shrink-0">
                        <div className="flex items-center gap-2">
                          <AlertTriangle size={15} className="text-slate-950 shrink-0" />
                          <span>ระบบมีเวอร์ชันอัปเดตใหม่ กรุณาบันทึกงานให้เรียบร้อยแล้วกดรีเฟรชหน้าจอ</span>
                        </div>
                        <button 
                          type="button"
                          onClick={() => {
                            if (typeof window !== "undefined" && localStorage.getItem("authRememberMe") === "true") {
                              window.location.reload();
                            } else {
                              Promise.resolve(logout()).finally(() => { window.location.replace('/login?reason=new_deploy'); });
                            }
                          }}
                          className="bg-slate-900 text-white px-2.5 py-1 rounded text-[11px] font-bold hover:bg-slate-800 transition shrink-0 cursor-pointer"
                        >
                          รีเฟรชหน้าจอเดี๋ยวนี้ (Refresh)
                        </button>
                      </div>
                    )}
                <DialogHeader className={`px-3 py-2 sm:px-4 sm:py-3 border-b shrink-0 flex flex-col lg:flex-row gap-2 sm:gap-3 items-start lg:items-center justify-between transition-colors ${isNonameBrandJob ? "bg-sky-100 border-sky-200/90" : "bg-white border-slate-200/90"}`}>
                  <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full lg:w-auto pr-8 lg:pr-0">
                    <DialogTitle className="flex items-center gap-2.5 text-base sm:text-lg font-extrabold text-slate-900 min-w-0 sm:shrink-0">
                      <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 shadow-2xs ${isNonameBrandJob ? "bg-sky-200/80 border-sky-300 text-sky-700" : "bg-indigo-50 border-indigo-200/80 text-indigo-600"}`}>
                        <Package size={18} />
                      </div>
                      <div className="flex flex-col">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="tracking-tight">{editingJobId ? "Edit Job" : "Create New Job"}</span>
                          {isNonameBrandJob && (
                            <Badge className="bg-sky-600 text-white border border-sky-700/30 py-0 px-2 h-5 text-[10px] font-black uppercase tracking-wider rounded-md shadow-2xs">
                              Noname
                            </Badge>
                          )}
                          {editingJobId && (
                            <span className="font-mono text-xs font-extrabold text-indigo-700 bg-indigo-50/90 px-2 py-0.5 rounded-lg border border-indigo-200/80">
                              #{formatJobDisplayId(editingJobId)}
                            </span>
                          )}
                          {editingJobId && (() => {
                            const js = realtimeState.jobSaveStates?.[editingJobId];
                            if (!js) return null;
                            if (js.status === 'saving') {
                              return (
                                <Badge className="bg-sky-50 text-sky-700 border border-sky-200 py-0 px-2 h-5 text-[10px] font-bold rounded-full flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-ping" />
                                  Saving...
                                </Badge>
                              );
                            }
                            if (js.status === 'saved') {
                              return (
                                <Badge className="bg-emerald-50 text-emerald-700 border border-emerald-200 py-0 px-2 h-5 text-[10px] font-bold rounded-full">
                                  ✓ Saved
                                </Badge>
                              );
                            }
                            if (js.status === 'conflict') {
                              return (
                                <Badge className="bg-amber-100 text-amber-900 border border-amber-300 py-0 px-2 h-5 text-[10px] font-bold rounded-full">
                                  ⚠ Conflict
                                </Badge>
                              );
                            }
                            if (js.status === 'failed') {
                              return (
                                <Badge className="bg-rose-100 text-rose-800 border border-rose-300 py-0 px-2 h-5 text-[10px] font-bold rounded-full">
                                  ✕ Save Failed
                                </Badge>
                              );
                            }
                            return null;
                          })()}
                          {isNewCustomer && (
                            <Badge className="bg-sky-50 text-sky-700 border border-sky-200/60 shadow-2xs py-0 px-1.5 h-4 text-[9px] font-black uppercase tracking-wider rounded">
                              NEW
                            </Badge>
                          )}
                          {selectedVIPLabel && (
                            <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-700 border-amber-200 font-bold">
                              VIP {selectedVIPLabel}
                            </Badge>
                          )}
                          {activeJob?.refundId && (
                            <Badge variant="outline" className="bg-rose-100 text-rose-800 border-rose-300 font-bold text-[10px]">
                              REFUNDED
                            </Badge>
                          )}
                          {activeJob?.refundedFromId && (
                            <Badge variant="outline" className="bg-purple-100 text-purple-800 border-purple-300 font-bold text-[10px]">
                              CORRECTED
                            </Badge>
                          )}
                        </div>
                      </div>
                    </DialogTitle>

                    {editingJobId && hasAccess("activity-logs") && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowJobLogs(!showJobLogs)}
                        className={`h-8 px-3 text-xs flex items-center gap-1.5 font-semibold rounded-xl shadow-2xs cursor-pointer transition-all ${
                          showJobLogs
                            ? "bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700"
                            : "border-slate-200/90 bg-slate-50/80 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        <ClipboardList size={13} className={showJobLogs ? "text-white" : "text-slate-500"} />
                        {showJobLogs ? "Back to Edit" : "Activity Logs"}
                      </Button>
                    )}

                    {/* Screen Fit / Column View Adjuster for different laptop screen sizes */}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const nextCols = modalLayoutCols === "5" ? "4" : modalLayoutCols === "4" ? "2" : "5";
                        setModalLayoutCols(nextCols);
                        toast.success(
                          nextCols === "5"
                            ? "5-Column layout active (รวมคอลัมน์แชทลูกค้า)"
                            : nextCols === "4"
                            ? "4-Column layout active (ซ่อนคอลัมน์แชท)"
                            : "2-Column layout active (เหมาะกับจอเล็ก)"
                        );
                      }}
                      className="hidden md:inline-flex h-8 px-2.5 text-xs items-center gap-1.5 font-semibold rounded-xl border-slate-200/90 bg-slate-50/80 text-slate-700 hover:bg-slate-100 shadow-2xs cursor-pointer shrink-0"
                      title="Switch between 5-Column (with Customer Chat), 4-Column, and 2-Column view"
                    >
                      <Columns size={13} className="text-slate-500" />
                      <span className="hidden sm:inline">
                        {modalLayoutCols === "5" ? "5 Cols + Chat" : modalLayoutCols === "4" ? "4 Cols" : "2 Cols"}
                      </span>
                    </Button>

                    <div className="relative w-full sm:w-auto sm:min-w-[300px] z-50">
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1 min-w-0 sm:min-w-[220px]">
                          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                          <Input
                            id="customer-search"
                            placeholder="Search customer name, phone, WA ID..."
                            value={customerSearchQuery}
                            onChange={(e) => {
                              setCustomerSearchQuery(e.target.value);
                              setShowCustomerDropdown(true);
                            }}
                            onFocus={() => {
                              if (customerSearchQuery) setShowCustomerDropdown(true);
                            }}
                            onBlur={() => {
                              setTimeout(() => setShowCustomerDropdown(false), 200);
                            }}
                            className="h-8.5 pl-8.5 text-xs bg-slate-50/90 border-slate-200/90 focus:bg-white focus-visible:ring-indigo-500 rounded-xl w-full"
                          />
                        </div>
                        <Button 
                          type="button"
                          onClick={() => {
                            setSelectedProfileCustomer(null);
                            if (shouldUseWalkinCustomerPopup) {
                              setWalkinCustomerPopupOpen(true);
                            } else {
                              setCustomerDialogOpen(true);
                            }
                          }}
                          className="h-8 px-2.5 sm:px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/90 shadow-2xs rounded-xl flex items-center gap-1.5 font-bold shrink-0 cursor-pointer"
                        >
                          <UserPlus size={13} />
                          <span className="text-xs hidden sm:inline">Add Customer</span>
                          <span className="text-xs sm:hidden">Add</span>
                        </Button>
                      </div>
                      
                      {showCustomerDropdown && customerSearchQuery && (
                        <div className="absolute z-50 w-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-60 overflow-y-auto top-[100%]">
                          {filteredCustomers.length > 0 ? (
                            filteredCustomers.map(c => (
                              <div
                                key={c.id}
                                className="px-3 py-2 text-sm cursor-pointer hover:bg-slate-50 flex items-center justify-between border-b border-slate-50 last:border-0"
                                onClick={() => {
                                  setServiceWeight(2);
                                  setOtherClothingName("");
                                  setOtherClothingPrice(0);
                                  setClothingItems({
                                    polo: { selected: false, quantity: 1 },
                                    tshirt: { selected: false, quantity: 1 },
                                    pants: { selected: false, quantity: 1 },
                                    dress: { selected: false, quantity: 1 },
                                    bedsheet: { selected: false, quantity: 1 },
                                    other: { selected: false, quantity: 1 },
                                  });
                                  const resolvedPhones = resolveCustomerPhones({ customer: c });
                                  setCustomerName(c.name);
                                  setCustomerPhone(resolvedPhones.primaryPhone);
                                  setSelectedProfileCustomer(c);
                                  setAppliedPromo(null);
                                  setPromoCodeInput("");
                                  setPromoError(null);
                                  
                                  const cleanCustAddr = c.defaultAddress && c.defaultAddress.trim() !== "--" && c.defaultAddress.trim() !== "-" ? stripRoomSuffix(c.defaultAddress) : "";
                                  const validCustCoords = isRealCustomerCoords(c.defaultCoords, c.defaultAddress) ? c.defaultCoords : null;
                                  const custRoomVal = (c.roomNo || (c.secondaryAddress ? c.secondaryAddress.replace(/^Room\s*/i, '') : '') || '').trim();
                                  const existingDialogAddr = stripRoomSuffix(pickupLoc || deliveryLoc || "").trim().toLowerCase();
                                  const cleanIncomingAddr = cleanCustAddr.trim().toLowerCase();
                                  const existingDialogCoords = pickupCoords || deliveryCoords;
                                  const isSameCoords = Boolean(
                                    existingDialogCoords &&
                                    validCustCoords &&
                                    Math.abs(existingDialogCoords.lat - validCustCoords.lat) < 0.0008 &&
                                    Math.abs(existingDialogCoords.lng - validCustCoords.lng) < 0.0008
                                  );
                                  const isSameAddrText = Boolean(
                                    existingDialogAddr &&
                                    cleanIncomingAddr &&
                                    (existingDialogAddr === cleanIncomingAddr ||
                                      existingDialogAddr.includes(cleanIncomingAddr) ||
                                      cleanIncomingAddr.includes(existingDialogAddr))
                                  );
                                  const isVipTierChanged = Boolean(c.isVIP) !== Boolean(selectedVIPLabel);
                                  const shouldKeepLockedRoute = Boolean(
                                    editingFeeLock !== null &&
                                    !isVipTierChanged &&
                                    (!cleanIncomingAddr || !existingDialogAddr || isSameAddrText || isSameCoords)
                                  );

                                  if (shouldKeepLockedRoute) {
                                    if (!existingDialogAddr && cleanCustAddr) {
                                      setPickupLoc(cleanCustAddr);
                                      setPickupCoords(validCustCoords);
                                      setDeliveryLoc(cleanCustAddr);
                                      setDeliveryCoords(validCustCoords);
                                      updateClosestStoreAsync(c.defaultCoords, c.defaultAddress, c.branchId);
                                    } else if (!validCustCoords && c.branchId) {
                                      updateClosestStoreAsync(null, undefined, c.branchId);
                                    }
                                    setPickupRoom(custRoomVal);
                                    setDeliveryRoom(custRoomVal);
                                    setIsFreeDelivery(Boolean(c.isCorporate && c.isFreeDelivery));
                                  } else {
                                    setPickupLoc(cleanCustAddr);
                                    setPickupRoom(custRoomVal);
                                    setPickupCoords(validCustCoords);
                                    setDeliveryLoc(cleanCustAddr);
                                    setDeliveryRoom(custRoomVal);
                                    setDeliveryCoords(validCustCoords);
                                    setDifferentDeliveryAddress(false);
                                    setIsDeliveryDirty(false);
                                    setIsFreeDelivery(Boolean(c.isCorporate && c.isFreeDelivery));
                                    updateClosestStoreAsync(c.defaultCoords, c.defaultAddress, c.branchId);
                                    setEditingFeeLock(null);
                                  }
                                  
                                  if (c.isVIP) {
                                    setSelectedVIPLabel("VIP");
                                  } else {
                                    setSelectedVIPLabel("");
                                  }
                                  if (c.isMember) {
                                    setSelectedMemberLabel("Member");
                                    setSelectedMemberId(c.memberId || "");
                                    setPaymentChannel("Deduct Member");
                                  } else {
                                    setSelectedMemberLabel("");
                                    setSelectedMemberId("");
                                    if (paymentChannel === "Deduct Member") setPaymentChannel("");
                                  }
                                  setCustomerPriceListId(c.priceListId || null);
                                  handleServiceOrSpeedChange(serviceType, serviceSpeed, serviceWeight, c.priceListId || null);
                                  
                                  setCustomerSearchQuery("");
                                  setShowCustomerDropdown(false);
                                  
                                  if (c.remark && c.remark.trim() !== "") {
                                    handleAddAdminLog(`CRM Remark: ${c.remark}`, true);
                                  }
                                }}
                              >
                                <div>
                                  <p className="font-semibold text-slate-800">{c.name}</p>
                                  <p className="text-xs text-slate-500 font-mono flex items-center flex-wrap gap-1">
                                    <span>
                                      {c.phone && c.phone !== "-" ? c.phone : (c.secondaryPhone || (c.whatsappId ? `WA: ${c.whatsappId}` : "-"))}
                                    </span>
                                    {c.secondaryPhone && c.phone && c.phone !== "-" && c.secondaryPhone !== c.phone && (
                                      <span className="text-[11px] text-sky-600 font-sans">({c.secondaryPhone})</span>
                                    )}
                                    {c.whatsappId && (c.phone && c.phone !== "-") && (
                                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0 rounded border border-emerald-200 font-sans">
                                        WA: {c.whatsappId}
                                      </span>
                                    )}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1">
                                  {c.isNew === true && (
                                    <Badge className="bg-sky-50 text-sky-700 border border-sky-200/60 shadow-2xs py-0 px-1.5 h-4 text-[9px] font-black uppercase tracking-wider rounded">
                                      NEW
                                    </Badge>
                                  )}
                                  {c.isVIP && (
                                    <Badge variant="outline" className="text-[10px] py-0 h-4 bg-amber-50 text-amber-700 border-amber-200 font-bold">
                                      VIP
                                    </Badge>
                                  )}
                                  {(c.isMember || c.memberId) && (
                                    <div className="flex items-center gap-1">
                                      {c.isMember ? (
                                        <Badge variant="outline" className="text-[10px] py-0 h-4 bg-blue-50 text-blue-700 border-blue-200 font-bold">
                                          {c.memberId ? `#${c.memberId}` : "Member"}
                                        </Badge>
                                      ) : (
                                        <Badge variant="outline" className="text-[10px] py-0 h-4 bg-amber-50 text-amber-800 border-amber-300 font-bold">
                                          ⬇ Ex-Member #{c.memberId} (Standard)
                                        </Badge>
                                      )}
                                      <Badge variant="outline" className={`text-[10px] py-0 px-1.5 h-4 font-bold flex items-center gap-0.5 ${(c.creditBalance || 0) < 0 ? "bg-rose-50 text-rose-700 border-rose-300" : "bg-emerald-50 text-emerald-700 border-emerald-300"}`}>
                                        <Wallet size={9} className={(c.creditBalance || 0) < 0 ? "text-rose-600" : "text-emerald-600"} />
                                        <span>{formatBaht(c.creditBalance || 0)}</span>
                                      </Badge>
                                    </div>
                                  )}
                                </div>
                              </div>
                            ))
                          ) : (
                            <div className="px-3 py-4 text-center text-sm text-slate-500 bg-slate-50">
                              No customers found. Fill details manually below.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  
                  <div className="w-full lg:w-auto flex justify-start sm:justify-end pr-0 sm:pr-8 lg:pr-10 overflow-x-auto lg:overflow-visible hide-scrollbar">
                    {editingJobId && (
                      <div className="flex flex-nowrap sm:flex-wrap gap-1.5 sm:gap-3 items-center justify-start sm:justify-end min-w-max sm:min-w-0 pb-0.5 sm:pb-0">
                        <div className="flex items-center gap-1.5">
                          <span className="hidden sm:inline text-[10px] font-bold text-slate-400 uppercase tracking-wider">Type:</span>
                          <div className="flex bg-slate-100/90 p-0.5 rounded-xl border border-slate-200/80 gap-0.5">
                            {[
                              { id: 'W', label: 'Wash' },
                              { id: 'F', label: 'Fold' },
                              { id: 'I', label: 'Iron' },
                              { id: 'H', label: 'Hanger' },
                              { id: 'D', label: 'Dryclean' },
                              { id: 'L', label: 'Linen' },
                              { id: 'P', label: 'PCS' },
                            ].map(t => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => setLaundryTypes(prev => prev.includes(t.id) ? prev.filter(x => x !== t.id) : [...prev, t.id])}
                                className={`flex flex-col items-center justify-center rounded-lg transition-all w-[26px] h-[26px] sm:w-9 sm:h-9 cursor-pointer ${
                                  laundryTypes.includes(t.id)
                                    ? 'bg-slate-900 shadow-2xs'
                                    : 'hover:bg-white text-slate-500 hover:text-slate-800'
                                }`}
                                title={t.label}
                              >
                                <span className={`text-[11px] sm:text-xs font-black leading-none flex items-center justify-center ${laundryTypes.includes(t.id) ? 'text-white' : 'text-slate-700'}`}>
                                  {t.id}
                                </span>
                                <span className={`hidden sm:inline text-[8.5px] font-bold leading-none mt-0.5 ${laundryTypes.includes(t.id) ? 'text-slate-200' : 'text-slate-500'}`}>
                                  {t.label === 'Dryclean' ? 'Dry' : t.label}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span className="hidden sm:inline text-[10px] font-bold text-slate-400 uppercase tracking-wider">Process:</span>
                          <div className="flex bg-slate-100/90 p-0.5 rounded-xl border border-slate-200/80 gap-0.5">

                            {/* Billing Issued — auto-indicator */}
                          {(() => {
                            const hasAnyBillIssued = Boolean(
                              billImageUrls.length > 0 ||
                              (billNo && billNo.trim() !== "") ||
                              (proformaReceiptNumber && proformaReceiptNumber !== "DRAFT") ||
                              dialogCart.length > 0
                            );
                            const currentJobObj = editingJobId ? jobs.find(j => j.id === editingJobId) : null;
                            let isCurrentBillSent = false;
                            if (currentJobObj?.adminNotesJson) {
                              try {
                                const p = JSON.parse(currentJobObj.adminNotesJson);
                                if (p && typeof p === "object" && !Array.isArray(p)) {
                                  isCurrentBillSent = Boolean(p.isBillSent);
                                }
                              } catch { /* ignore */ }
                            }
                            return (
                              <>
                                <div
                                  className={`flex flex-col items-center justify-center rounded-lg transition-all w-[26px] h-[26px] sm:w-9 sm:h-9 cursor-default ${
                                    hasAnyBillIssued
                                      ? 'bg-violet-600 shadow-2xs text-white'
                                      : 'text-slate-400'
                                  }`}
                                  title={hasAnyBillIssued ? 'Bill issued' : 'No bill issued yet'}
                                >
                                  <div className="flex items-center justify-center">
                                    <Receipt className="w-3.5 h-3.5" strokeWidth={2} />
                                  </div>
                                  <span className={`hidden sm:inline text-[8.5px] font-bold leading-none mt-0.5 ${hasAnyBillIssued ? 'text-white' : 'text-slate-400'}`}>Bill</span>
                                </div>

                                {editingJobId && currentJobObj && (
                                  <button
                                    type="button"
                                    disabled={!isCsoOrAdmin}
                                    onClick={async () => {
                                      if (!isCsoOrAdmin) {
                                        toast.error("Only CSO and Admin positions can update Bill Sent status");
                                        return;
                                      }
                                      const nextSent = !isCurrentBillSent;
                                      const staffName = (user as any)?.name || user?.email || "Staff";
                                      let baseObj: Record<string, any> = {};
                                      let notesArr: any[] = [];
                                      let paymentsArr: any[] = [];
                                      if (currentJobObj.adminNotesJson) {
                                        try {
                                          const parsed = JSON.parse(currentJobObj.adminNotesJson);
                                          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                                            baseObj = { ...parsed };
                                            notesArr = Array.isArray(parsed.notes) ? [...parsed.notes] : [];
                                            paymentsArr = Array.isArray(parsed.payments) ? [...parsed.payments] : [];
                                          } else if (Array.isArray(parsed)) {
                                            notesArr = [...parsed];
                                          }
                                        } catch { /* ignore */ }
                                      }
                                      notesArr.push({
                                        id: Math.random().toString(36).substring(2, 9),
                                        userId: user?.id || "unknown",
                                        userName: staffName,
                                        text: nextSent ? `Bill sent to customer by ${staffName}` : `Bill sent status unmarked by ${staffName}`,
                                        imageUrls: [],
                                        timestamp: new Date().toISOString(),
                                      });
                                      const updatedObj: Record<string, any> = {
                                        ...baseObj,
                                        isBillSent: nextSent,
                                        billSentAt: nextSent ? new Date().toISOString() : null,
                                        billSentBy: nextSent ? staffName : null,
                                        notes: notesArr,
                                      };
                                      if (paymentsArr.length > 0 || Array.isArray(baseObj.payments)) {
                                        updatedObj.payments = paymentsArr;
                                      }
                                      const updatedJson = JSON.stringify(updatedObj);
                                      const actorDetails = user ? { actorId: user.id, actorName: staffName, actorRole: user.role } : undefined;
                                      const updatedJob = await jobStore.updateJobDetails(editingJobId, { adminNotesJson: updatedJson }, actorDetails);
                                      if (originalJobRef.current) {
                                        (originalJobRef.current as any).adminNotesJson = updatedJson;
                                        if ((updatedJob as any)?.updatedAt) {
                                          (originalJobRef.current as any).updatedAt = (updatedJob as any).updatedAt;
                                        }
                                      }
                                      toast.success(nextSent ? "Marked as Bill Sent to Customer ✓" : "Marked as Bill Not Sent");
                                    }}
                                    className={`flex flex-col items-center justify-center rounded-lg transition-all w-[26px] h-[26px] sm:w-9 sm:h-9 ${
                                      !isCsoOrAdmin
                                        ? 'opacity-60 cursor-not-allowed text-slate-400'
                                        : isCurrentBillSent
                                          ? 'bg-emerald-600 shadow-2xs text-white cursor-pointer'
                                          : 'hover:bg-white text-amber-600 hover:text-amber-700 cursor-pointer'
                                    }`}
                                    title={
                                      !isCsoOrAdmin
                                        ? `Customer Bill Status: ${isCurrentBillSent ? 'Bill Sent' : 'Not Sent'} (Only CSO and Admin can change)`
                                        : isCurrentBillSent ? 'Bill sent to customer (Click to unmark)' : 'Bill not sent yet (Click to mark as Sent to Customer)'
                                    }
                                  >
                                    <div className="flex items-center justify-center">
                                      <CheckCircle2 className={`w-3.5 h-3.5 ${isCurrentBillSent ? 'text-white' : ''}`} strokeWidth={2} />
                                    </div>
                                    <span className={`hidden sm:inline text-[8.5px] font-bold leading-none mt-0.5 ${isCurrentBillSent ? 'text-white' : 'text-amber-600'}`}>Sent</span>
                                  </button>
                                )}
                              </>
                            );
                          })()}

                          {/* Wash */}
                          <button
                            type="button"
                            onClick={() => {
                              const currentJobObj = editingJobId ? jobs.find(j => j.id === editingJobId) : null;
                              const isCurrentlyInBilling = currentJobObj && currentJobObj.status === "billing" && (!currentJobObj.subStatus || currentJobObj.subStatus === "billing");
                              if (false && isCurrentlyInBilling && editingSubStatus !== 'wash') {
                                if (!canAdvanceBilling) {
                                  toast.error("Orders in Billing stage can only be moved to the next stage by CSO, Admin, or Branch Managers");
                                  return;
                                }
                                if (!isCurrentJobBillSent) {
                                  toast.error("Cannot move to next stage: Bill must be marked as Sent to Customer first (Bill Sent ✓)");
                                  return;
                                }
                              }
                              setEditingSubStatus(editingSubStatus === 'wash' ? null : 'wash');
                            }}
                            className={`flex flex-col items-center justify-center rounded-lg transition-all w-[26px] h-[26px] sm:w-9 sm:h-9 cursor-pointer ${
                              editingSubStatus === 'wash'
                                ? 'bg-blue-600 shadow-2xs text-white'
                                : 'hover:bg-white text-slate-500 hover:text-slate-800'
                            }`}
                            title="Washing"
                          >
                            <div className="flex items-center justify-center">
                              <Droplets className={`w-3.5 h-3.5 ${editingSubStatus === 'wash' ? 'text-white' : ''}`} strokeWidth={2} />
                            </div>
                            <span className={`hidden sm:inline text-[8.5px] font-bold leading-none mt-0.5 ${editingSubStatus === 'wash' ? 'text-white' : 'text-slate-500'}`}>Wash</span>
                          </button>

                          {/* Dry */}
                          <button
                            type="button"
                            onClick={() => {
                              const currentJobObj = editingJobId ? jobs.find(j => j.id === editingJobId) : null;
                              const isCurrentlyInBilling = currentJobObj && currentJobObj.status === "billing" && (!currentJobObj.subStatus || currentJobObj.subStatus === "billing");
                              if (false && isCurrentlyInBilling && editingSubStatus !== 'dry') {
                                if (!canAdvanceBilling) {
                                  toast.error("Orders in Billing stage can only be moved to the next stage by CSO, Admin, or Branch Managers");
                                  return;
                                }
                                if (!isCurrentJobBillSent) {
                                  toast.error("Cannot move to next stage: Bill must be marked as Sent to Customer first (Bill Sent ✓)");
                                  return;
                                }
                              }
                              setEditingSubStatus(editingSubStatus === 'dry' ? null : 'dry');
                            }}
                            className={`flex flex-col items-center justify-center rounded-lg transition-all w-[26px] h-[26px] sm:w-9 sm:h-9 cursor-pointer ${
                              editingSubStatus === 'dry'
                                ? 'bg-orange-600 shadow-2xs text-white'
                                : 'hover:bg-white text-slate-500 hover:text-slate-800'
                            }`}
                            title="Drying"
                          >
                            <div className="flex items-center justify-center">
                              <Wind className={`w-3.5 h-3.5 ${editingSubStatus === 'dry' ? 'text-white' : ''}`} strokeWidth={2} />
                            </div>
                            <span className={`hidden sm:inline text-[8.5px] font-bold leading-none mt-0.5 ${editingSubStatus === 'dry' ? 'text-white' : 'text-slate-500'}`}>Dry</span>
                          </button>

                          {/* Iron */}
                          <button
                            type="button"
                            onClick={() => {
                              const currentJobObj = editingJobId ? jobs.find(j => j.id === editingJobId) : null;
                              const isCurrentlyInBilling = currentJobObj && currentJobObj.status === "billing" && (!currentJobObj.subStatus || currentJobObj.subStatus === "billing");
                              if (false && isCurrentlyInBilling && editingSubStatus !== 'iron') {
                                if (!canAdvanceBilling) {
                                  toast.error("Orders in Billing stage can only be moved to the next stage by CSO, Admin, or Branch Managers");
                                  return;
                                }
                                if (!isCurrentJobBillSent) {
                                  toast.error("Cannot move to next stage: Bill must be marked as Sent to Customer first (Bill Sent ✓)");
                                  return;
                                }
                              }
                              setEditingSubStatus(editingSubStatus === 'iron' ? null : 'iron');
                            }}
                            className={`flex flex-col items-center justify-center rounded-lg transition-all w-[26px] h-[26px] sm:w-9 sm:h-9 cursor-pointer ${
                              editingSubStatus === 'iron'
                                ? 'bg-indigo-700 shadow-2xs text-white'
                                : 'hover:bg-white text-slate-500 hover:text-slate-800'
                            }`}
                            title="Ironing"
                          >
                            <div className="flex items-center justify-center">
                              <Shirt className={`w-3.5 h-3.5 ${editingSubStatus === 'iron' ? 'text-white' : ''}`} strokeWidth={2} />
                            </div>
                            <span className={`hidden sm:inline text-[8.5px] font-bold leading-none mt-0.5 ${editingSubStatus === 'iron' ? 'text-white' : 'text-slate-500'}`}>Iron</span>
                          </button>

                          {/* Ready */}
                          <button
                            type="button"
                            onClick={() => {
                              const currentJobObj = editingJobId ? jobs.find(j => j.id === editingJobId) : null;
                              const isCurrentlyInBilling = currentJobObj && currentJobObj.status === "billing" && (!currentJobObj.subStatus || currentJobObj.subStatus === "billing");
                              if (false && isCurrentlyInBilling && editingSubStatus !== 'ready') {
                                if (!canAdvanceBilling) {
                                  toast.error("Orders in Billing stage can only be moved to the next stage by CSO, Admin, or Branch Managers");
                                  return;
                                }
                                if (!isCurrentJobBillSent) {
                                  toast.error("Cannot move to next stage: Bill must be marked as Sent to Customer first (Bill Sent ✓)");
                                  return;
                                }
                              }
                              setEditingSubStatus(editingSubStatus === 'ready' ? null : 'ready');
                            }}
                            className={`flex flex-col items-center justify-center rounded-lg transition-all w-[26px] h-[26px] sm:w-9 sm:h-9 cursor-pointer ${
                              editingSubStatus === 'ready'
                                ? 'bg-emerald-600 shadow-2xs text-white'
                                : 'hover:bg-white text-slate-500 hover:text-slate-800'
                            }`}
                            title="Ready"
                          >
                            <div className="flex items-center justify-center">
                              <CheckCircle2 className={`w-3.5 h-3.5 ${editingSubStatus === 'ready' ? 'text-white' : ''}`} strokeWidth={2} />
                            </div>
                            <span className={`hidden sm:inline text-[8.5px] font-bold leading-none mt-0.5 ${editingSubStatus === 'ready' ? 'text-white' : 'text-slate-500'}`}>Ready</span>
                          </button>

                          {/* Item Count & Department QC Checklist Button */}
                          {editingJobId && systemSettings.enableItemCountQc !== "false" && (() => {
                            const currentJobObj = jobs.find(j => j.id === editingJobId) || null;
                            const chk = parseJobChecklist(currentJobObj, systemSettings);
                            const totalPcs = (chk?.items || []).reduce((sum, it) => sum + (Number(it.checkerQty) || 0), 0);
                            const isRecheck = chk?.stage === "recheck_required";
                            const stageMeta = chk ? getStageMeta(chk.stage) : null;
                            const activeStaff = chk?.activeAssignee?.staffName;
                            return (
                              <button
                                type="button"
                                onClick={() => setShowChecklistModal(true)}
                                className={`flex items-center gap-1.5 rounded-lg transition-all px-2.5 h-[26px] sm:h-9 cursor-pointer font-bold text-xs border ml-1 ${
                                  isRecheck
                                    ? "bg-rose-600 text-white border-rose-700 animate-pulse"
                                    : chk?.stage === "ready_for_delivery"
                                    ? "bg-emerald-600 text-white border-emerald-700 shadow-2xs"
                                    : chk?.stage === "packing_verify"
                                    ? "bg-teal-600 text-white border-teal-700 shadow-2xs"
                                    : totalPcs > 0 || activeStaff
                                    ? "bg-indigo-600 text-white border-indigo-700 shadow-2xs"
                                    : "bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50"
                                }`}
                                title={stageMeta ? `${stageMeta.label} (${stageMeta.labelTh})${activeStaff ? ` • Managed by: ${activeStaff}` : ""} — Click to open Item Checklist` : "Open Laundry Item Count & Department Handoff Checklist"}
                              >
                                <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                                <span className="text-[10.5px] font-extrabold whitespace-nowrap">
                                  {isRecheck
                                    ? `⚠️ Recheck (${totalPcs} pcs)`
                                    : (totalPcs > 0 || activeStaff) && stageMeta
                                    ? `${stageMeta.label} • ${totalPcs} pcs${activeStaff ? ` • 👤 ${activeStaff}` : ""}`
                                    : "Item Count"}
                                </span>
                              </button>
                            );
                          })()}

                        </div>
                      </div>
                      </div>
                    )}
                  </div>
                </DialogHeader>

                {/* Live External Update & Conflict Resolution Banner */}
                {editingJobId && (() => {
                  const extUpdate = realtimeState.externalJobUpdates?.[editingJobId];
                  const saveState = realtimeState.jobSaveStates?.[editingJobId];
                  const hasConflict = liveConflictFields.length > 0 || saveState?.status === 'conflict';
                  const hasSaveFailure = saveState?.status === 'failed';

                  if (!extUpdate && !hasConflict && !hasSaveFailure) return null;

                  if (hasConflict || hasSaveFailure) {
                    return (
                      <div className="mx-3 mt-2 px-4 py-2.5 bg-amber-50 border border-amber-300 text-amber-950 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs rounded-xl shrink-0">
                        <div className="flex items-start sm:items-center gap-2 text-xs min-w-0">
                          <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
                          <div className="min-w-0">
                            <p className="font-bold">
                              {hasConflict
                                ? `ตรวจพบการแก้ไขพร้อมกันจาก ${extUpdate?.actorName || "พนักงานท่านอื่น"}`
                                : `บันทึกไม่สำเร็จ: ${saveState?.message || "กรุณาลองใหม่อีกครั้ง"}`}
                            </p>
                            {liveConflictFields.length > 0 && (
                              <p className="text-[11px] text-amber-800">
                                ข้อมูลที่คุณกำลังพิมพ์ชนกับการอัปเดตล่าสุด ({liveConflictFields.join(", ")}) — ระบบเก็บข้อความที่คุณพิมพ์ไว้ให้แล้ว
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 bg-white hover:bg-amber-100 text-amber-900 border-amber-300 font-bold text-[11px] cursor-pointer rounded-lg"
                            onClick={async () => {
                              const freshJob = await api.fetchAndApplyJob(editingJobId);
                              const target = freshJob || jobs.find(j => j.id === editingJobId);
                              if (target) {
                                handleEditFullJob(target);
                              }
                              setLiveConflictFields([]);
                              setSaveError(null);
                              realtimeStore.clearExternalJobUpdate(editingJobId);
                              realtimeStore.clearJobSaveState(editingJobId);
                            }}
                          >
                            โหลดข้อมูลล่าสุด (Reload Server Data)
                          </Button>
                          {hasConflict && (
                            <Button
                              type="button"
                              size="sm"
                              className="h-7 px-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] cursor-pointer rounded-lg"
                              onClick={() => {
                                const latestServerJob = jobs.find(j => j.id === editingJobId);
                                if (latestServerJob && originalJobRef.current) {
                                  (originalJobRef.current as any).updatedAt = latestServerJob.updatedAt;
                                }
                                setLiveConflictFields([]);
                                setSaveError(null);
                                realtimeStore.clearExternalJobUpdate(editingJobId);
                                realtimeStore.clearJobSaveState(editingJobId);
                                toast.info("ปลดล็อกแล้ว สามารถกด Save เพื่อบันทึกข้อมูลชุดของคุณทับได้ทันที");
                              }}
                            >
                              เก็บข้อมูลที่ฉันพิมพ์ต่อ (Keep My Edits)
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div className="mx-3 mt-2 px-3.5 py-2 bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-center justify-between gap-3 rounded-xl shrink-0 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0 animate-pulse" />
                        <span className="truncate font-medium">
                          ซิงก์ข้อมูลล่าสุดอัตโนมัติจาก <strong>{extUpdate?.actorName || "ระบบ"}</strong> แล้ว (โดยไม่กระทบช่องที่คุณกำลังแก้ไข)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => realtimeStore.clearExternalJobUpdate(editingJobId)}
                        className="text-emerald-700 hover:text-emerald-950 text-[11px] font-bold shrink-0 cursor-pointer px-1.5 py-0.5 rounded hover:bg-emerald-100"
                      >
                        รับทราบ
                      </button>
                    </div>
                  );
                })()}

                {/* Wallet & Unlock Paid Approval Review Banners */}
                {(() => {
                  const bannerTxs = jobPendingWalletTxs.length > 0
                    ? jobPendingWalletTxs
                    : (reviewingWalletTx ? [reviewingWalletTx] : []);
                  if (bannerTxs.length === 0) return null;
                  return (
                    <div className="mx-3 mt-2 flex flex-col gap-1.5 shrink-0">
                      {bannerTxs.map((bTx) => {
                        const isUnlockOrRefund = bTx.type === "UNLOCK_PAID" || bTx.type === "REFUND";
                        const labelText =
                          bTx.type === "UNLOCK_PAID"
                            ? "🔓 แจ้งเตือนบัญชี (Unlock Paid — ปลดล็อคบิลที่ชำระแล้ว)"
                            : bTx.type === "REFUND"
                              ? "🔓 รออนุมัติคืนเงิน Wallet (Unlock Paid / Refund)"
                              : bTx.type === "DEDUCT"
                                ? "รออนุมัติ Wallet: ตัดเงินค่าออเดอร์"
                                : `รออนุมัติ Wallet: ${bTx.type}`;
                        return (
                          <div
                            key={bTx.id}
                            className={`px-4 py-2 ${isUnlockOrRefund ? "bg-orange-600" : "bg-amber-500"} text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 shadow-md rounded-xl`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-xs font-bold min-w-0">
                              <div className="flex items-center gap-1.5 shrink-0">
                                <ShieldCheck size={16} className="text-white shrink-0" />
                                <span>
                                  {labelText} ฿{Number(bTx.amount || 0).toLocaleString()}
                                  {bTx.createdByName && ` (โดย: ${bTx.createdByName})`}
                                </span>
                              </div>
                              {bTx.reason && (
                                <span className="text-[11px] bg-black/20 px-2 py-0.5 rounded-md font-semibold truncate max-w-[360px]" title={bTx.reason}>
                                  เหตุผล: {bTx.reason}
                                </span>
                              )}
                            </div>
                            {bTx.approvalStatus === "PENDING" && canApproveWallet && (
                              <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-7 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer shadow-xs rounded-lg gap-1"
                                  onClick={() => handleApproveFromJobDialog(bTx)}
                                  disabled={isWalletActionProcessing}
                                >
                                  <CheckCircle2 size={13} />
                                  <span>Approve (อนุมัติ)</span>
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-3 bg-rose-600 hover:bg-rose-700 text-white border-none font-bold text-xs cursor-pointer shadow-xs rounded-lg gap-1"
                                  onClick={() => {
                                    setReviewingWalletTx(bTx);
                                    setWalletRejectReason("");
                                    setWalletRejectModalOpen(true);
                                  }}
                                  disabled={isWalletActionProcessing}
                                >
                                  <X size={13} />
                                  <span>Reject (ปฏิเสธ)</span>
                                </Button>
                              </div>
                            )}
                            {bTx.approvalStatus !== "PENDING" && (
                              <Badge className={`text-xs font-bold shrink-0 ${bTx.approvalStatus === "APPROVED" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}`}>
                                {bTx.approvalStatus}
                              </Badge>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* Sticky Mobile Section Tabs (< 768px) */}
                {!showJobLogs && (
                  <div className="md:hidden shrink-0 bg-white border-b border-slate-200/90 px-2.5 py-1.5">
                    <div className="grid grid-cols-5 gap-1">
                      {[
                        { id: "info" as const, label: "Info", icon: <User size={13} className="shrink-0" /> },
                        { id: "map" as const, label: "Notes", icon: <MapPin size={13} className="shrink-0" /> },
                        { id: "items" as const, label: "Items", icon: <Package size={13} className="shrink-0" /> },
                        {
                          id: "pay" as const,
                          label: "Pay",
                          icon: <Banknote size={13} className="shrink-0" />,
                          badge: dialogCart.length > 0 ? dialogCart.length : null,
                        },
                        { id: "chat" as const, label: "Chat", icon: <MessageSquare size={13} className="shrink-0" /> },
                      ].map((tab) => {
                        const active = mobileEditSection === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => {
                              setMobileEditSection(tab.id);
                              editJobScrollContainerRef.current?.scrollTo({ top: 0 });
                            }}
                            className={`h-8 rounded-lg px-1 text-[11px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                              active
                                ? "bg-indigo-600 text-white shadow-2xs"
                                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                            }`}
                          >
                            {tab.icon}
                            <span className="truncate">{tab.label}</span>
                            {tab.badge ? (
                              <span
                                className={`px-1 rounded-full text-[9px] font-black leading-tight ${
                                  active ? "bg-white/25 text-white" : "bg-indigo-100 text-indigo-700"
                                }`}
                              >
                                {tab.badge}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Main Content Grid */}
                <div ref={editJobScrollContainerRef} className="flex-1 overflow-y-auto xl:overflow-hidden p-2.5 sm:p-3.5 min-h-0 flex flex-col">
                  {!showJobLogs ? (
                    <div className={`grid grid-cols-1 ${modalLayoutCols === "2" ? "lg:grid-cols-2" : modalLayoutCols === "5" ? "md:grid-cols-2 xl:grid-cols-5" : "md:grid-cols-2 xl:grid-cols-4"} gap-3 h-auto ${modalLayoutCols === "2" ? "flex-1 min-h-0 xl:overflow-y-auto" : "xl:h-full xl:overflow-hidden"}`}>
                    
                    {/* COL 1: Customer Profile, Origin Branch & Scheduling */}
                    <motion.div
                      className={`col-span-1 ${mobileEditSection === "info" ? "flex" : "hidden md:flex"} flex-col gap-2.5 xl:overflow-y-auto xl:pr-0.5 pb-2 min-w-0 ${modalLayoutCols !== "2" ? "xl:h-full" : ""}`}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.1, duration: 0.3 }}
                    >
                      {/* Customer Info & Logistics Card */}
                      <div className="bg-white p-3.5 rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col gap-3 shrink-0">
                        {/* Customer Name & Phone Section */}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pb-2.5 border-b border-slate-100">
                          {/* Col 1: Customer Name & Badges (7 cols) */}
                          <div className="space-y-1.5 sm:col-span-7 min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0 flex-wrap min-h-[18px]">
                              <Label htmlFor="custName" className="flex items-center gap-1 text-[11px] font-bold text-slate-600 uppercase tracking-wider shrink-0">
                                <User size={12} className="text-indigo-500 shrink-0" />
                                <span>Customer <span className="text-red-500">*</span></span>
                              </Label>

                              <div className="flex items-center gap-1 shrink-0 flex-wrap">
                                {isNewCustomer && (
                                  <Badge className="bg-sky-50 text-sky-700 border border-sky-200/60 shadow-2xs py-0 px-1.5 h-4 text-[9px] font-black uppercase tracking-wider rounded shrink-0">
                                    NEW
                                  </Badge>
                                )}
                                {selectedVIPLabel && (
                                  <Badge variant="outline" className="text-[9px] py-0 px-1.5 h-4 bg-amber-50 text-amber-700 border-amber-200 font-bold shrink-0">
                                    VIP
                                  </Badge>
                                )}
                                {selectedMemberLabel && (
                                  <Badge variant="outline" className="text-[9px] py-0 px-1.5 h-4 bg-blue-50 text-blue-700 border-blue-200 font-bold shrink-0 select-text cursor-text" style={{ userSelect: 'text' }}>
                                    {selectedMemberId ? `ID: ${selectedMemberId}` : 'Member'}
                                  </Badge>
                                )}
                                {!selectedMemberLabel && selectedProfileCustomer && !selectedProfileCustomer.isMember && selectedProfileCustomer.memberId && (
                                  <Badge
                                    variant="outline"
                                    title={`Former Member (${selectedProfileCustomer.memberId}) downgraded to Standard Tier`}
                                    className="text-[9px] py-0 px-1.5 h-4 bg-amber-50 text-amber-800 border-amber-300 font-bold shrink-0 select-text cursor-text flex items-center gap-0.5"
                                    style={{ userSelect: 'text' }}
                                  >
                                    <span>⬇ Ex-Member ID: {selectedProfileCustomer.memberId} (Standard)</span>
                                  </Badge>
                                )}
                                {selectedProfileCustomer?.isMember && (
                                  <Badge variant="outline" className={`text-[9px] py-0 px-1.5 h-4 font-bold shrink-0 flex items-center gap-0.5 shadow-2xs ${(selectedProfileCustomer.creditBalance || 0) < 0 ? "bg-rose-50 text-rose-700 border-rose-300" : "bg-emerald-50 text-emerald-700 border-emerald-300"}`} title="ยอดเงินคงเหลือใน Wallet">
                                    <Wallet size={9} className={(selectedProfileCustomer.creditBalance || 0) < 0 ? "text-rose-600" : "text-emerald-600"} />
                                    <span>{formatBaht(selectedProfileCustomer.creditBalance || 0)}</span>
                                  </Badge>
                                )}
                                {dialogAvailableCoupons.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      setCustomerVouchersModalOpen(true);
                                    }}
                                    className="h-4 px-1.5 py-0 rounded bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-300 font-bold text-[9px] flex items-center gap-1 shadow-2xs cursor-pointer transition-colors shrink-0"
                                    title="คลิกเพื่อดูและเลือก Voucher ทั้งหมดของลูกค้า"
                                  >
                                    <Ticket size={9} className="text-amber-600" />
                                    <span>Voucher ({dialogAvailableCoupons.length})</span>
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="relative flex items-center">
                              <Input
                                id="custName"
                                placeholder="Customer Name"
                                value={customerName}
                                readOnly={true}
                                className={`h-9 text-xs font-semibold bg-slate-50/90 border-slate-200/90 rounded-xl cursor-text text-slate-800 select-all ${selectedProfileCustomer ? 'pr-9' : ''}`}
                              />
                              {selectedProfileCustomer && (
                                <button
                                  type="button"
                                  className="absolute right-1.5 h-6.5 w-6.5 flex items-center justify-center bg-white hover:bg-indigo-50 text-indigo-600 rounded-lg border border-slate-200 hover:border-indigo-200 transition-colors shadow-2xs cursor-pointer"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    setCustomerDialogOpen(true);
                                  }}
                                  title="Edit Customer CRM"
                                >
                                  <Edit size={12} />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Col 2: Customer Phone (5 cols) */}
                          <div className="space-y-1.5 sm:col-span-5 min-w-0">
                            <div className="flex items-center justify-between text-xs min-h-[18px]">
                              <Label htmlFor="custPhone" className="flex items-center gap-1 text-[11px] font-bold text-slate-600 uppercase tracking-wider shrink-0">
                                <Phone size={12} className="text-slate-400 shrink-0" />
                                <span>Phone</span>
                              </Label>
                              {phoneResolution.isIntlPrimary ? (
                                <Badge variant="outline" className="text-[9px] py-0 px-1.5 h-4 bg-sky-50 text-sky-700 border-sky-200 font-bold flex items-center gap-1 shrink-0">
                                  <Globe size={9} />
                                  <span>Intl</span>
                                </Badge>
                              ) : phoneResolution.hasThaiPhone ? (
                                <span className="text-[9px] text-slate-400 font-semibold">TH Mobile</span>
                              ) : null}
                            </div>
                            <div className="relative flex items-center">
                              <Input
                                id="custPhone"
                                placeholder="08x-xxx-xxxx or WA ID"
                                value={customerPhone}
                                onChange={(e) => setCustomerPhone(e.target.value)}
                                className="h-9 text-xs bg-white text-slate-800 font-mono font-semibold border-slate-200/90 rounded-xl"
                              />
                            </div>
                            {Boolean(phoneResolution.secondaryPhone || (selectedProfileCustomer?.secondaryPhone && selectedProfileCustomer.phone)) && (() => {
                              const p1 = phoneResolution.primaryPhone || selectedProfileCustomer?.phone || "";
                              const p2 = phoneResolution.secondaryPhone || selectedProfileCustomer?.secondaryPhone || "";
                              if (!p2 || p1 === p2) return null;
                              const isCurrentlyP2 = customerPhone === p2;
                              const targetSwapPhone = isCurrentlyP2 ? p1 : p2;
                              const isTargetIntl = !isThaiPhoneNumber(targetSwapPhone);

                              return (
                                <div className="flex items-center justify-between gap-1 text-[10px] pt-0.5 text-slate-500 overflow-hidden">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      setCustomerPhone(targetSwapPhone);
                                    }}
                                    className="flex items-center gap-1 text-slate-600 hover:text-sky-700 font-mono transition-colors text-left truncate cursor-pointer group"
                                    title={`คลิกเพื่อสลับไปใช้เบอร์ ${targetSwapPhone}`}
                                  >
                                    {isTargetIntl ? <Globe size={10} className="text-sky-600 shrink-0" /> : <span className="text-[10px]">🇹🇭</span>}
                                    <span className="truncate group-hover:underline">{targetSwapPhone}</span>
                                    <span className="text-[8px] text-slate-400 font-sans shrink-0">(สลับ)</span>
                                  </button>
                                  {phoneResolution.isSecondaryWhatsapp && (
                                    <span className="text-[8px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-200 shrink-0">
                                      WhatsApp
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                            {selectedProfileCustomer && isRealContactValue(selectedProfileCustomer.whatsappId) && (
                              <div className="flex items-center justify-between gap-1 text-[10px] pt-0.5 text-emerald-700 overflow-hidden">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    const waVal = selectedProfileCustomer.whatsappId!.trim().toUpperCase().startsWith("WA:")
                                      ? selectedProfileCustomer.whatsappId!.trim()
                                      : `WA: ${selectedProfileCustomer.whatsappId!.trim()}`;
                                    setCustomerPhone(waVal);
                                  }}
                                  className="flex items-center gap-1 text-emerald-700 hover:text-emerald-800 font-mono font-semibold transition-colors text-left truncate cursor-pointer group"
                                  title="คลิกเพื่อใช้ WhatsApp ID เป็นช่องทางติดต่อของงานนี้"
                                >
                                  <span className="text-[9px] font-bold bg-emerald-50 px-1 py-0 rounded border border-emerald-200 shrink-0">WA ID</span>
                                  <span className="truncate group-hover:underline">{selectedProfileCustomer.whatsappId}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Customer Contact Channel Indicator & Copy-Paste LINE / WhatsApp Profile ID */}
                        {(() => {
                          const activeEditJob = editingJobId ? jobs.find((j) => j.id === editingJobId) : null;
                          const primaryChannel = dialogContactChannel;

                          const persistContactDetails = async (
                            nextChannel: "line" | "whatsapp" | null,
                            nextLineId: string,
                            nextWaId: string,
                            showToastMessage?: string,
                            options?: { allowClearCrm?: boolean }
                          ) => {
                            const allowClearCrm = Boolean(options?.allowClearCrm);
                            const trimmedLine = nextLineId.trim();
                            const trimmedWa = nextWaId.trim();
                            if (activeEditJob) {
                              let baseObj: Record<string, any> = {};
                              if (activeEditJob.adminNotesJson) {
                                try {
                                  const p = JSON.parse(activeEditJob.adminNotesJson);
                                  if (p && typeof p === "object" && !Array.isArray(p)) baseObj = { ...p };
                                } catch {}
                              }
                              const effectiveNextLine =
                                nextChannel === "whatsapp"
                                  ? null
                                  : isRealContactValue(trimmedLine)
                                    ? trimmedLine
                                    : null;
                              const effectiveNextWa =
                                nextChannel === "line"
                                  ? null
                                  : isRealContactValue(trimmedWa)
                                    ? trimmedWa
                                    : null;
                              baseObj.contactChannel = nextChannel;
                              baseObj.customerLineId = effectiveNextLine;
                              baseObj.customerWhatsappId = effectiveNextWa;
                              const nextJson = JSON.stringify(baseObj);
                              if (originalJobRef.current && String(originalJobRef.current.id) === String(activeEditJob.id)) {
                                originalJobRef.current.adminNotesJson = nextJson;
                                (originalJobRef.current as any)._initialContactChannel = nextChannel || null;
                                (originalJobRef.current as any)._initialLineId = effectiveNextLine;
                                (originalJobRef.current as any)._initialWhatsappId = effectiveNextWa;
                              }
                              const savedJob = await jobStore.updateJobDetails(activeEditJob.id, {
                                adminNotesJson: nextJson,
                              });
                              if (originalJobRef.current && String(originalJobRef.current.id) === String(activeEditJob.id) && (savedJob as any)?.updatedAt) {
                                (originalJobRef.current as any).updatedAt = (savedJob as any).updatedAt;
                              }
                            }
                            if (selectedProfileCustomer) {
                              const custUpdates: Record<string, any> = {};
                              if (nextChannel === "line") {
                                if (isRealContactValue(trimmedLine) && trimmedLine !== (selectedProfileCustomer.lineId || "")) {
                                  custUpdates.lineId = trimmedLine;
                                } else if (allowClearCrm && !trimmedLine && selectedProfileCustomer.lineId) {
                                  custUpdates.lineId = null;
                                }
                              }
                              if (nextChannel === "whatsapp") {
                                if (isRealContactValue(trimmedWa) && trimmedWa !== (selectedProfileCustomer.whatsappId || "")) {
                                  custUpdates.whatsappId = trimmedWa;
                                  if (!selectedProfileCustomer.isWhatsapp) custUpdates.isWhatsapp = true;
                                } else if (allowClearCrm && !trimmedWa && selectedProfileCustomer.whatsappId) {
                                  custUpdates.whatsappId = null;
                                }
                              }
                              if (Object.keys(custUpdates).length > 0) {
                                await customerStore.updateCustomer(selectedProfileCustomer.id, custUpdates);
                                setSelectedProfileCustomer((prev) => (prev ? { ...prev, ...custUpdates } : null));
                              }
                            }
                            if (showToastMessage) {
                              toast.success(showToastMessage);
                            }
                          };

                          const handleSetContactChannel = async (ch: "line" | "whatsapp") => {
                            const nextVal = dialogContactChannel === ch ? null : ch;
                            let nextLine = dialogLineProfileId;
                            let nextWa = dialogWhatsappId;
                            if (nextVal === "line" && !nextLine.trim() && isRealContactValue(selectedProfileCustomer?.lineId)) {
                              nextLine = selectedProfileCustomer!.lineId!.trim();
                              setDialogLineProfileId(nextLine);
                            }
                            if (nextVal === "whatsapp" && !nextWa.trim() && isRealContactValue(selectedProfileCustomer?.whatsappId)) {
                              nextWa = selectedProfileCustomer!.whatsappId!.trim();
                              setDialogWhatsappId(nextWa);
                            }
                            setDialogContactChannel(nextVal);
                            await persistContactDetails(
                              nextVal,
                              nextLine,
                              nextWa,
                              nextVal === "line"
                                ? "Selected LINE OA 💚 — paste customer's LINE Profile ID below"
                                : nextVal === "whatsapp"
                                  ? "Selected WhatsApp 💬 — paste customer's WhatsApp ID below"
                                  : "Cleared contact channel",
                              { allowClearCrm: false }
                            );
                          };

                          return (
                            <div className="flex flex-col gap-2 px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200/80 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10.5px] font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                                  <span>Contacted Via:</span>
                                  {primaryChannel === "line" && (
                                    <span className="text-[10px] font-black text-[#06C755]">LINE OA</span>
                                  )}
                                  {primaryChannel === "whatsapp" && (
                                    <span className="text-[10px] font-black text-teal-700">WhatsApp</span>
                                  )}
                                  {!primaryChannel && (
                                    <span className="text-[10px] text-slate-400 font-normal">Select channel</span>
                                  )}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleSetContactChannel("line")}
                                    className={`px-2 py-0.5 rounded-lg text-[10px] font-black border transition-all cursor-pointer ${
                                      primaryChannel === "line"
                                        ? "bg-[#06C755] text-white border-[#06C755] shadow-2xs"
                                        : "bg-white text-slate-600 border-slate-200 hover:border-[#06C755] hover:text-[#06C755]"
                                    }`}
                                  >
                                    💚 LINE OA {primaryChannel === "line" ? "✓" : ""}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSetContactChannel("whatsapp")}
                                    className={`px-2 py-0.5 rounded-lg text-[10px] font-black border transition-all cursor-pointer ${
                                      primaryChannel === "whatsapp"
                                        ? "bg-teal-600 text-white border-teal-600 shadow-2xs"
                                        : "bg-white text-slate-600 border-slate-200 hover:border-teal-600 hover:text-teal-700"
                                    }`}
                                  >
                                    💬 WhatsApp {primaryChannel === "whatsapp" ? "✓" : ""}
                                  </button>
                                </div>
                              </div>

                              {/* Inline Copy & Paste Input for LINE Profile ID when LINE OA is selected */}
                              {primaryChannel === "line" && (
                                <div className="flex flex-col gap-1 pt-1 border-t border-slate-200/70">
                                  <div className="flex items-center justify-between text-[10px] font-bold text-[#059642]">
                                    <span>💚 Customer LINE Profile Name / ID:</span>
                                    {dialogLineProfileId.trim() && (
                                      <span className="text-[9.5px] font-mono bg-[#06C755]/10 text-[#059642] px-1.5 py-0.2 rounded border border-[#06C755]/30 truncate max-w-[160px]">
                                        {dialogLineProfileId.trim()}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <Input
                                      value={dialogLineProfileId}
                                      onChange={(e) => setDialogLineProfileId(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          persistContactDetails(
                                            "line",
                                            dialogLineProfileId,
                                            dialogWhatsappId,
                                            `Saved LINE Profile ID: ${dialogLineProfileId.trim() || "Cleared"}`,
                                            { allowClearCrm: true }
                                          );
                                        }
                                      }}
                                      placeholder="Paste customer LINE Profile Name / ID (e.g. Jsirias)..."
                                      className="h-7.5 text-[11px] bg-white border-[#06C755]/40 focus-visible:ring-[#06C755]/30 rounded-lg font-medium flex-1 min-w-0"
                                    />
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          const clip = await navigator.clipboard.readText();
                                          if (clip && clip.trim()) {
                                            const val = clip.trim();
                                            setDialogLineProfileId(val);
                                            await persistContactDetails(
                                              "line",
                                              val,
                                              dialogWhatsappId,
                                              `Pasted & saved LINE Profile ID: ${val}`
                                            );
                                          } else {
                                            toast.info("Clipboard is empty — press Ctrl+V inside the box");
                                          }
                                        } catch {
                                          toast.info("Press Ctrl+V inside the box to paste");
                                        }
                                      }}
                                      className="h-7.5 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-[#06C755]/10 text-[#059642] border border-[#06C755]/40 shrink-0 cursor-pointer transition-colors"
                                      title="Paste LINE Profile ID from clipboard"
                                    >
                                      📋 Paste
                                    </button>
                                    {dialogLineProfileId.trim() && (
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          try {
                                            await navigator.clipboard.writeText(dialogLineProfileId.trim());
                                            toast.success(`Copied LINE ID: ${dialogLineProfileId.trim()}`);
                                          } catch {}
                                        }}
                                        className="h-7.5 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 shrink-0 cursor-pointer transition-colors"
                                        title="Copy LINE Profile ID"
                                      >
                                        Copy
                                      </button>
                                    )}
                                    {dialogLineProfileId.trim() && (
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          setDialogLineProfileId("");
                                          await persistContactDetails(
                                            "line",
                                            "",
                                            dialogWhatsappId,
                                            "Unlinked LINE Profile ID from job & customer CRM",
                                            { allowClearCrm: true }
                                          );
                                        }}
                                        className="h-7.5 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 shrink-0 cursor-pointer transition-colors"
                                        title="Unlink / Clear LINE Profile ID from this job & customer CRM"
                                      >
                                        Unlink
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        persistContactDetails(
                                          "line",
                                          dialogLineProfileId,
                                          dialogWhatsappId,
                                          `Saved LINE Profile ID: ${dialogLineProfileId.trim() || "Cleared"}`,
                                          { allowClearCrm: true }
                                        )
                                      }
                                      className="h-7.5 px-2.5 rounded-lg text-[10px] font-black bg-[#06C755] hover:bg-[#05b34c] text-white shrink-0 cursor-pointer transition-colors shadow-2xs"
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>
                              )}

                              {/* Inline Copy & Paste Input for WhatsApp ID when WhatsApp is selected */}
                              {primaryChannel === "whatsapp" && (
                                <div className="flex flex-col gap-1 pt-1 border-t border-slate-200/70">
                                  <div className="flex items-center justify-between text-[10px] font-bold text-teal-700">
                                    <span>💬 Customer WhatsApp ID / Number:</span>
                                    {dialogWhatsappId.trim() && (
                                      <span className="text-[9.5px] font-mono bg-teal-50 text-teal-800 px-1.5 py-0.2 rounded border border-teal-200 truncate max-w-[160px]">
                                        {dialogWhatsappId.trim()}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <Input
                                      value={dialogWhatsappId}
                                      onChange={(e) => setDialogWhatsappId(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          persistContactDetails(
                                            "whatsapp",
                                            dialogLineProfileId,
                                            dialogWhatsappId,
                                            `Saved WhatsApp ID: ${dialogWhatsappId.trim() || "Cleared"}`,
                                            { allowClearCrm: true }
                                          );
                                        }
                                      }}
                                      placeholder="Paste customer WhatsApp ID / Number (e.g. +65 9123 4567)..."
                                      className="h-7.5 text-[11px] bg-white border-teal-300 focus-visible:ring-teal-500/30 rounded-lg font-medium flex-1 min-w-0"
                                    />
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          const clip = await navigator.clipboard.readText();
                                          if (clip && clip.trim()) {
                                            const val = clip.trim();
                                            setDialogWhatsappId(val);
                                            await persistContactDetails(
                                              "whatsapp",
                                              dialogLineProfileId,
                                              val,
                                              `Pasted & saved WhatsApp ID: ${val}`
                                            );
                                          } else {
                                            toast.info("Clipboard is empty — press Ctrl+V inside the box");
                                          }
                                        } catch {
                                          toast.info("Press Ctrl+V inside the box to paste");
                                        }
                                      }}
                                      className="h-7.5 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-teal-50 text-teal-700 border border-teal-300 shrink-0 cursor-pointer transition-colors"
                                      title="Paste WhatsApp ID from clipboard"
                                    >
                                      📋 Paste
                                    </button>
                                    {dialogWhatsappId.trim() && (
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          try {
                                            await navigator.clipboard.writeText(dialogWhatsappId.trim());
                                            toast.success(`Copied WhatsApp ID: ${dialogWhatsappId.trim()}`);
                                          } catch {}
                                        }}
                                        className="h-7.5 px-2 rounded-lg text-[10px] font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 shrink-0 cursor-pointer transition-colors"
                                        title="Copy WhatsApp ID"
                                      >
                                        Copy
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        persistContactDetails(
                                          "whatsapp",
                                          dialogLineProfileId,
                                          dialogWhatsappId,
                                          `Saved WhatsApp ID: ${dialogWhatsappId.trim() || "Cleared"}`,
                                          { allowClearCrm: true }
                                        )
                                      }
                                      className="h-7.5 px-2.5 rounded-lg text-[10px] font-black bg-teal-600 hover:bg-teal-700 text-white shrink-0 cursor-pointer transition-colors shadow-2xs"
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* Origin Store Branch & Service Mode (Well-proportioned so Branch dropdown never squishes) */}
                        <div className="space-y-2 pb-2.5 border-b border-slate-100 shrink-0">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <Label htmlFor="store-select" className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                              <Store size={13} className="text-indigo-600" />
                              <span>Origin Branch</span>
                            </Label>

                            <div className="flex items-center gap-1.5 flex-wrap">
                              {(() => {
                                const isPickupRestricted = !canCreatePickupOrder;
                                const isWalkInForced = !editingJobId && !canCreatePickupOrder;
                                return (
                              <div className="inline-flex items-center bg-slate-100/90 p-0.5 rounded-xl border border-slate-200/80 gap-0.5">
                                <Label 
                                  className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                                    isPickup ? "bg-white text-emerald-700 shadow-2xs font-bold" : "text-slate-500"
                                  } ${isLogisticsLocked || isPickupRestricted ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                                  title={
                                    isLogisticsLocked
                                      ? "งานนี้ชำระเงินแล้ว ไม่สามารถเปลี่ยนประเภทบริการรับ-ส่งได้ (กรุณากด Unlock Paid หากต้องการแก้ไข)"
                                      : isPickupRestricted
                                      ? "เฉพาะ Admin / CSO เท่านั้นที่สามารถเปิดงานแบบ Pickup ได้ (หน้าร้านใช้ Walk-In + เลือก Delivery เพิ่มได้)"
                                      : undefined
                                  }
                                >
                                  <input 
                                    type="checkbox" 
                                    checked={isPickup}
                                    disabled={isLogisticsLocked || isPickupRestricted}
                                    onChange={(e) => {
                                      if (isLogisticsLocked || isPickupRestricted) return;
                                      setIsPickup(e.target.checked);
                                      if (e.target.checked) setIsWalkIn(false);
                                      setEditingFeeLock(null);
                                    }}
                                    className="rounded text-emerald-600 w-3 h-3 border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed"
                                  />
                                  <span>Pickup</span>
                                </Label>

                                <Label 
                                  className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                                    isDelivery ? "bg-white text-indigo-700 shadow-2xs font-bold" : "text-slate-500"
                                  } ${isLogisticsLocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                                  title={isLogisticsLocked ? "งานนี้ชำระเงินแล้ว ไม่สามารถเปลี่ยนประเภทบริการรับ-ส่งได้ (กรุณากด Unlock Paid หากต้องการแก้ไข)" : undefined}
                                >
                                  <input 
                                    type="checkbox" 
                                    checked={isDelivery}
                                    disabled={isLogisticsLocked}
                                    onChange={(e) => {
                                      if (isLogisticsLocked) return;
                                      const nextChecked = e.target.checked;
                                      setIsDelivery(nextChecked);
                                      if (nextChecked && isPickup) setIsWalkIn(false);
                                      if (nextChecked && !deliveryLoc.trim()) {
                                        const hasPickupAddr = Boolean(pickupLoc.trim());
                                        const fallbackAddr =
                                          pickupLoc.trim() ||
                                          (selectedProfileCustomer?.defaultAddress || "").replace(/\s*\(Room\s*[^)]+\)$/i, "").trim();
                                        if (fallbackAddr) {
                                          setDeliveryLoc(fallbackAddr);
                                          if (!deliveryRoom.trim()) {
                                            setDeliveryRoom(hasPickupAddr ? pickupRoom : (selectedProfileCustomer?.roomNo || ""));
                                          }
                                          if (!deliveryCoords && (pickupCoords || selectedProfileCustomer?.defaultCoords)) {
                                            setDeliveryCoords(pickupCoords || selectedProfileCustomer?.defaultCoords || null);
                                          }
                                          if (!deliveryDist && pickupDist) {
                                            setDeliveryDist(pickupDist);
                                          }
                                          setDifferentDeliveryAddress(false);
                                          setIsDeliveryDirty(false);
                                        }
                                      }
                                      setEditingFeeLock(null);
                                    }}
                                    className="rounded text-indigo-600 w-3 h-3 border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed"
                                  />
                                  <span>Delivery</span>
                                </Label>

                                <Label 
                                  className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                                    isWalkIn ? "bg-amber-50 text-amber-800 shadow-2xs font-bold" : "text-slate-500"
                                  } ${isLogisticsLocked || isWalkInForced ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                                  title={
                                    isLogisticsLocked
                                      ? "งานนี้ชำระเงินแล้ว ไม่สามารถเปลี่ยนประเภทบริการรับ-ส่งได้ (กรุณากด Unlock Paid หากต้องการแก้ไข)"
                                      : isWalkInForced
                                      ? "บังคับเป็น Walk-In สำหรับผู้จัดการหน้าร้าน (สามารถติ๊ก Delivery เพิ่มได้)"
                                      : undefined
                                  }
                                >
                                  <input 
                                    type="checkbox" 
                                    checked={isWalkIn}
                                    disabled={isLogisticsLocked || isWalkInForced}
                                    onChange={(e) => {
                                      if (isLogisticsLocked || isWalkInForced) return;
                                      setIsWalkIn(e.target.checked);
                                      if (e.target.checked) {
                                        setIsPickup(false);
                                      }
                                      setEditingFeeLock(null);
                                    }}
                                    className="rounded text-amber-500 w-3 h-3 border-slate-300 focus:ring-amber-500 disabled:opacity-50 disabled:cursor-not-allowed"
                                  />
                                  <span>Walk-In</span>
                                </Label>
                              </div>
                                );
                              })()}

                              {isLogisticsLocked && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-1 rounded-lg shadow-2xs" title="งานนี้ชำระเงินแล้ว ค่าบริการและการรับ-ส่งถูกล็อค">
                                  <LockIcon size={10} className="text-amber-600" />
                                  <span>Locked</span>
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[9.5px] font-bold text-slate-500 uppercase tracking-wider block">
                                  {currentLanguage === "en" ? "Nearest Branch (Fee Calc)" : "สาขาใกล้สุด (คิดค่าส่ง)"}
                                </span>
                                {lockedCreateJobBranchId && (
                                  <span
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[9px] font-bold shrink-0"
                                    title="ล็อคตามสาขาที่ประจำวันนี้ (เปลี่ยนได้ที่ปุ่มสาขาด้านบน)"
                                  >
                                    <LockIcon size={9} />
                                    <span>Fixed</span>
                                  </span>
                                )}
                              </div>
                              <select 
                                id="store-select"
                                disabled={isPaidJob || Boolean(lockedCreateJobBranchId)}
                                title={
                                  lockedCreateJobBranchId
                                    ? "ล็อคตามสาขาที่ประจำวันนี้ (เปลี่ยนได้ที่ปุ่มสาขาด้านบน)"
                                    : undefined
                                }
                                className="flex h-9 w-full rounded-xl border border-slate-200/90 bg-slate-50/70 hover:bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                                value={selectedStoreIndex}
                                onChange={(e) => {
                                  if (isPaidJob || lockedCreateJobBranchId) return;
                                  const nextIdx = Number(e.target.value);
                                  const prevOriginId = shopLocations[selectedStoreIndex]?.id || "";
                                  setSelectedStoreIndex(nextIdx);
                                  setEditingFeeLock(null);
                                  if (processingBranchId && processingBranchId === prevOriginId) {
                                    setProcessingBranchId("");
                                  }
                                }}
                              >
                                {shopLocations.map((shop, idx) => {
                                  const shortName = shop.name.match(/\(([^)]+)\)/)?.[1]?.trim() || shop.name.replace(/^That Laundry Shop\s*\(?/i, "").replace(/\)$/, "").trim();
                                  return (
                                    <option key={shop.id} value={idx}>{shortName}</option>
                                  );
                                })}
                              </select>
                            </div>

                            <div className="space-y-1">
                              {(() => {
                                const originId = shopLocations[selectedStoreIndex]?.id || "";
                                const effectiveProcId = processingBranchId || originId;
                                const isDifferentProc = Boolean(processingBranchId && processingBranchId !== originId);
                                return (
                                  <>
                                    <span className={`text-[9.5px] font-bold uppercase tracking-wider block ${isDifferentProc ? "text-indigo-700" : "text-slate-500"}`}>
                                      {currentLanguage === "en" ? "Processing Branch (Wash)" : "สาขาที่รับผ้า/ซัก"}
                                    </span>
                                    <select
                                      id="processing-store-select"
                                      className={`flex h-9 w-full rounded-xl border px-2.5 py-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20 transition-colors ${
                                        isDifferentProc
                                          ? "bg-indigo-50/80 border-indigo-400 text-indigo-900 font-bold"
                                          : "bg-slate-50/70 hover:bg-white border-slate-200/90 text-slate-800"
                                      }`}
                                      value={effectiveProcId}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        const nextVal = val === originId ? "" : val;
                                        setProcessingBranchId(nextVal);
                                        persistProcessingBranchToDb(nextVal);
                                      }}
                                    >
                                      {shopLocations.map((shop) => {
                                        const shortName = shop.name.match(/\(([^)]+)\)/)?.[1]?.trim() || shop.name.replace(/^That Laundry Shop\s*\(?/i, "").replace(/\)$/, "").trim();
                                        return (
                                          <option key={shop.id} value={shop.id}>
                                            {shortName}
                                          </option>
                                        );
                                      })}
                                    </select>
                                  </>
                                );
                              })()}
                            </div>
                          </div>
                        </div>

                        {/* Pickup & Delivery Address Section */}
                        <div className="flex flex-col gap-2.5 shrink-0">
                          {/* Pickup Address Field */}
                          {isPickup && (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between">
                                <Label htmlFor="pickup-location" className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                                  <span title="เปิดตำแหน่งใน Google Maps">
                                    <MapPin 
                                      size={13} 
                                      className="text-emerald-600 cursor-pointer hover:text-emerald-800 transition-colors" 
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        if (pickupLoc) {
                                          window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pickupLoc)}`, '_blank');
                                        } else if (pickupCoords && (pickupCoords.lat !== 0 || pickupCoords.lng !== 0)) {
                                          window.open(`https://www.google.com/maps/search/?api=1&query=${pickupCoords.lat},${pickupCoords.lng}`, '_blank');
                                        }
                                      }}
                                    />
                                  </span>
                                  <span>Pickup Address <span className="text-red-500">*</span></span>
                                </Label>

                                {!isDelivery && (
                                  <button
                                    type="button"
                                    disabled={isLogisticsLocked}
                                    onClick={() => {
                                      setIsDelivery(true);
                                      setDifferentDeliveryAddress(true);
                                      setIsDeliveryDirty(true);
                                      setEditingFeeLock(null);
                                      setTimeout(() => {
                                        const el = document.getElementById("delivery-location") as HTMLInputElement | null;
                                        if (el) el.focus();
                                      }, 50);
                                    }}
                                    className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2 py-0.5 rounded-lg cursor-pointer transition-colors shadow-2xs disabled:opacity-50"
                                  >
                                    + Add Delivery Address
                                  </button>
                                )}
                              </div>
                              <div className="flex gap-2">
                                <div className="flex-1">
                                  <LocationInput
                                    id="pickup-location"
                                    placeholder="Customer pickup address"
                                    value={pickupLoc}
                                    localData={localDataForSearch}
                                    onChange={(v) => {
                                      setPickupLoc(v);
                                      if (!isDeliveryDirty && !differentDeliveryAddress) {
                                        setDeliveryLoc(v);
                                      }
                                    }}
                                    onSelectLocation={(loc) => {
                                      const newCoords = { lat: loc.lat, lng: loc.lng };
                                      setPickupCoords(newCoords);
                                      updateClosestStoreAsync(newCoords, loc.name);
                                      setEditingFeeLock(null);
                                      if (!isDeliveryDirty && !differentDeliveryAddress) {
                                        setDeliveryLoc(loc.name);
                                        setDeliveryCoords(newCoords);
                                      }
                                    }}
                                  />
                                </div>
                                <div className="w-20 shrink-0">
                                  <Input
                                    placeholder="Room"
                                    value={pickupRoom}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setPickupRoom(val);
                                      if (!isDeliveryDirty && !differentDeliveryAddress) {
                                        setDeliveryRoom(val);
                                      }
                                    }}
                                    className="h-9 text-xs font-semibold px-2.5 rounded-xl border-slate-200/90"
                                  />
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Delivery Address Field */}
                          {isDelivery && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                <Label htmlFor="delivery-location" className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                                  <span title="เปิดตำแหน่งใน Google Maps">
                                    <Navigation 
                                      size={13} 
                                      className="text-rose-600 cursor-pointer hover:text-rose-800 transition-colors" 
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        if (deliveryLoc) {
                                          window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(deliveryLoc)}`, '_blank');
                                        } else if (deliveryCoords && (deliveryCoords.lat !== 0 || deliveryCoords.lng !== 0)) {
                                          window.open(`https://www.google.com/maps/search/?api=1&query=${deliveryCoords.lat},${deliveryCoords.lng}`, '_blank');
                                        }
                                      }}
                                    />
                                  </span>
                                  <span>Delivery Address <span className="text-red-500">*</span></span>
                                </Label>

                                {isPickup ? (
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <label className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-slate-100/90 hover:bg-indigo-50/70 border border-slate-200/90 cursor-pointer select-none transition-colors">
                                      <input
                                        type="checkbox"
                                        id="toggle-different-delivery"
                                        checked={differentDeliveryAddress || isDeliveryDirty}
                                        disabled={isLogisticsLocked}
                                        onChange={(e) => {
                                          const checked = e.target.checked;
                                          setDifferentDeliveryAddress(checked);
                                          setIsDeliveryDirty(checked);
                                          if (checked) {
                                            if (deliveryLoc === pickupLoc) {
                                              setDeliveryLoc("");
                                              setDeliveryRoom("");
                                              setDeliveryCoords(null);
                                            }
                                            setTimeout(() => {
                                              const el = document.getElementById("delivery-location") as HTMLInputElement | null;
                                              if (el) el.focus();
                                            }, 50);
                                          } else {
                                            setDeliveryLoc(pickupLoc);
                                            setDeliveryCoords(pickupCoords);
                                            setDeliveryRoom(pickupRoom);
                                            setEditingFeeLock(null);
                                          }
                                        }}
                                        className="rounded text-indigo-600 w-3 h-3 border-slate-300 focus:ring-indigo-500 cursor-pointer disabled:opacity-50"
                                      />
                                      <span className="text-[10px] font-bold text-slate-700">
                                        {currentLanguage === "en" ? "Different delivery address" : "ส่งคนละที่กับจุดรับผ้า"}
                                      </span>
                                    </label>

                                    {selectedProfileCustomer?.secondaryAddress && (
                                      <button
                                        type="button"
                                        disabled={isLogisticsLocked}
                                        onClick={() => {
                                          const sec = (selectedProfileCustomer.secondaryAddress || "").trim();
                                          setDifferentDeliveryAddress(true);
                                          setIsDeliveryDirty(true);
                                          setDeliveryLoc(sec);
                                          setEditingFeeLock(null);
                                        }}
                                        className="h-5.5 px-2 text-[9.5px] font-bold text-indigo-700 border border-indigo-200 bg-indigo-50/80 hover:bg-indigo-100 rounded-lg cursor-pointer transition-colors shadow-2xs disabled:opacity-50"
                                        title={`ใช้ที่อยู่สำรอง: ${selectedProfileCustomer.secondaryAddress}`}
                                      >
                                        + 2nd Addr
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isLogisticsLocked}
                                    onClick={() => {
                                      setIsPickup(true);
                                      setIsWalkIn(false);
                                      setDifferentDeliveryAddress(true);
                                      setIsDeliveryDirty(true);
                                      setEditingFeeLock(null);
                                    }}
                                    className="text-[10px] font-bold text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-lg cursor-pointer transition-colors shadow-2xs disabled:opacity-50"
                                  >
                                    + Add Pickup Location
                                  </button>
                                )}
                              </div>
                              <div className="flex gap-2">
                                <div className="flex-1">
                                  <LocationInput
                                    id="delivery-location"
                                    placeholder={isPickup && (differentDeliveryAddress || isDeliveryDirty) ? "Enter different delivery address..." : "Customer delivery address"}
                                    value={deliveryLoc}
                                    localData={localDataForSearch}
                                    onChange={(v) => {
                                      setDeliveryLoc(v);
                                      setIsDeliveryDirty(true);
                                      if (isPickup && v.trim().toLowerCase() !== pickupLoc.trim().toLowerCase()) {
                                        setDifferentDeliveryAddress(true);
                                      }
                                    }}
                                    onSelectLocation={(loc) => {
                                      const newCoords = { lat: loc.lat, lng: loc.lng };
                                      setDeliveryCoords(newCoords);
                                      setIsDeliveryDirty(true);
                                      if (isPickup && loc.name.trim().toLowerCase() !== pickupLoc.trim().toLowerCase()) {
                                        setDifferentDeliveryAddress(true);
                                      }
                                      setEditingFeeLock(null);
                                      if (!isPickup) {
                                        updateClosestStoreAsync(newCoords, loc.name);
                                      }
                                    }}
                                  />
                                </div>
                                <div className="w-20 shrink-0">
                                  <Input
                                    placeholder="Room"
                                    value={deliveryRoom}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setDeliveryRoom(val);
                                      setIsDeliveryDirty(true);
                                      if (isPickup && val.trim() !== pickupRoom.trim()) {
                                        setDifferentDeliveryAddress(true);
                                      }
                                    }}
                                    className="h-9 text-xs font-semibold px-2.5 rounded-xl border-slate-200/90"
                                  />
                                </div>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Scheduling Block */}
                        <div className="space-y-2 pt-2 border-t border-slate-100">
                          {isPickup && (
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                                <Label htmlFor="schedule-pickup" className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 uppercase tracking-wider whitespace-nowrap">
                                  <Clock size={13} className="text-amber-500 shrink-0" />
                                  <span>Pickup Time & Rider</span>
                                </Label>
                                <div className="flex items-center gap-2.5 shrink-0">
                                  <Label className="flex items-center gap-1 cursor-pointer w-fit whitespace-nowrap">
                                    <input 
                                      type="checkbox" 
                                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5"
                                      checked={isPickupMeet}
                                      onChange={(e) => {
                                        setIsPickupMeet(e.target.checked);
                                        if (e.target.checked) setIsPickupLobby(false);
                                      }}
                                    />
                                    <span className="text-[11px] text-slate-600 font-semibold">Meet up</span>
                                  </Label>
                                  <Label className="flex items-center gap-1 cursor-pointer w-fit whitespace-nowrap">
                                    <input 
                                      type="checkbox" 
                                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5"
                                      checked={isPickupLobby}
                                      onChange={(e) => {
                                        setIsPickupLobby(e.target.checked);
                                        if (e.target.checked) setIsPickupMeet(false);
                                      }}
                                    />
                                    <span className="text-[11px] text-slate-600 font-semibold">Lobby</span>
                                  </Label>
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <DateTimePicker
                                  id="schedule-pickup"
                                  value={pickupScheduledTime}
                                  onChange={setPickupScheduledTime}
                                  className="flex-[1.55_1_220px] min-w-0"
                                />
                                <select
                                  className="flex flex-[1_1_135px] min-w-[135px] h-8 rounded-lg border border-slate-200/90 bg-slate-50/70 hover:bg-white px-2 py-1 text-xs font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                                  value={pickupRiderId}
                                  onChange={(e) => {
                                    const nextRiderId = e.target.value;
                                    setPickupRiderId(nextRiderId);
                                    if (!isThirdPartyRiderId(nextRiderId)) {
                                      setPickupThirdParty(emptyThirdPartyLeg);
                                    }
                                    if (editingJobId) {
                                      const targetId = editingJobId;
                                      if (originalJobRef.current && originalJobRef.current.id === targetId) {
                                        originalJobRef.current.pickupRiderId = nextRiderId || undefined;
                                      }
                                      jobStore
                                        .updateJobDetails(targetId, {
                                          pickupRiderId: (nextRiderId || null) as any,
                                          ...(isThirdPartyRiderId(nextRiderId) ? { pickupCommission: 0 } : {}),
                                          actorId: user?.id,
                                          actorName: user?.name || user?.email,
                                          actorRole: user?.role,
                                        } as any)
                                        .then((saved) => {
                                          if (
                                            saved?.updatedAt &&
                                            originalJobRef.current &&
                                            originalJobRef.current.id === targetId
                                          ) {
                                            (originalJobRef.current as any).updatedAt = saved.updatedAt;
                                          }
                                        })
                                        .catch(() => {});
                                    }
                                  }}
                                >
                                  <option value="">-- Assign Rider --</option>
                                  <optgroup label="In-House Riders">
                                    {riders
                                      .filter(r => r.isActive !== false || (pickupRiderId && r.id === pickupRiderId))
                                      .map(r => (
                                        <option key={`p-${r.id}`} value={r.id}>
                                          {r.name}{r.isActive === false ? " (Resigned / ลาออกแล้ว)" : ""}
                                        </option>
                                      ))}
                                  </optgroup>
                                  <optgroup label="3rd-Party Vendors (No Rider Comm.)">
                                    {THIRD_PARTY_VENDOR_OPTIONS.map((v) => (
                                      <option key={`p-${v.id}`} value={v.id}>
                                        🛵 {v.label} (3rd Party)
                                      </option>
                                    ))}
                                  </optgroup>
                                </select>
                              </div>
                              {isThirdPartyRiderId(pickupRiderId) && (() => {
                                const vMeta = getThirdPartyVendorMeta(pickupRiderId);
                                return (
                                  <div className={`mt-1.5 p-2 rounded-xl border ${vMeta?.accentBgClass || "bg-emerald-50/70"} ${vMeta?.accentBorderClass || "border-emerald-200"} space-y-1.5`}>
                                    <div className="flex items-center justify-between gap-2">
                                      <span className={`text-[10px] font-extrabold uppercase tracking-wider flex items-center gap-1 ${vMeta?.accentTextClass || "text-emerald-800"}`}>
                                        🛵 3rd-Party Pickup ({getThirdPartyDisplayName(pickupRiderId, { vendor: vMeta?.key || "other", vendorName: pickupThirdParty.vendorName })})
                                      </span>
                                      <span className="text-[9.5px] font-bold text-slate-500 bg-white/80 px-1.5 py-0.5 rounded border border-slate-200/80">
                                        Rider Comm: ฿0
                                      </span>
                                    </div>
                                    {pickupRiderId === "vendor:other" && (
                                      <input
                                        type="text"
                                        placeholder="Vendor Name (e.g. LINE MAN, Bolt, Porter...)"
                                        value={pickupThirdParty.vendorName}
                                        onChange={(e) => setPickupThirdParty((prev) => ({ ...prev, vendorName: e.target.value }))}
                                        className="w-full h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                                      />
                                    )}
                                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5">
                                      <div className="sm:col-span-8 flex items-center gap-1">
                                        <input
                                          type="url"
                                          placeholder="Tracking URL (https://...)"
                                          value={pickupThirdParty.trackingUrl}
                                          onChange={(e) => setPickupThirdParty((prev) => ({ ...prev, trackingUrl: e.target.value }))}
                                          className="w-full h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                                        />
                                        {isHttpUrl(pickupThirdParty.trackingUrl) && (
                                          <a
                                            href={pickupThirdParty.trackingUrl.trim()}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title="Open Tracking Link"
                                            className="h-7 px-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-indigo-600 flex items-center justify-center shrink-0 text-[10px] font-bold"
                                          >
                                            ↗
                                          </a>
                                        )}
                                      </div>
                                      <div className="sm:col-span-4 relative">
                                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">฿</span>
                                        <input
                                          type="number"
                                          min="0"
                                          step="1"
                                          placeholder="Cost"
                                          value={pickupThirdParty.cost}
                                          onChange={(e) => setPickupThirdParty((prev) => ({ ...prev, cost: e.target.value }))}
                                          className="w-full h-7 rounded-md border border-slate-200 bg-white pl-5 pr-2 text-[11px] font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                                        />
                                      </div>
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                          )}

                          <div className={`space-y-1 ${isPickup ? 'pt-1.5 border-t border-slate-100' : ''}`}>
                            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                              <Label htmlFor="schedule-delivery" className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 uppercase tracking-wider whitespace-nowrap">
                                <CalendarClock size={13} className="text-indigo-500 shrink-0" />
                                <span>{isDelivery ? "Delivery Time & Rider" : "Est. Return Date"}</span>
                              </Label>
                              {isDelivery && (
                                <div className="flex items-center gap-2.5 shrink-0">
                                  <Label className="flex items-center gap-1 cursor-pointer w-fit whitespace-nowrap">
                                    <input 
                                      type="checkbox" 
                                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5"
                                      checked={isDeliveryMeet}
                                      onChange={(e) => {
                                        setIsDeliveryMeet(e.target.checked);
                                        if (e.target.checked) setIsDeliveryLobby(false);
                                      }}
                                    />
                                    <span className="text-[11px] text-slate-600 font-semibold">Meet up</span>
                                  </Label>
                                  <Label className="flex items-center gap-1 cursor-pointer w-fit whitespace-nowrap">
                                    <input 
                                      type="checkbox" 
                                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5"
                                      checked={isDeliveryLobby}
                                      onChange={(e) => {
                                        setIsDeliveryLobby(e.target.checked);
                                        if (e.target.checked) setIsDeliveryMeet(false);
                                      }}
                                    />
                                    <span className="text-[11px] text-slate-600 font-semibold">Lobby</span>
                                  </Label>
                                </div>
                              )}
                            </div>
                            <div className={isDelivery ? "flex flex-wrap items-center gap-1.5" : "flex flex-col gap-1"}>
                              <DateTimePicker
                                id="schedule-delivery"
                                value={deliveryScheduledTime}
                                onChange={setDeliveryScheduledTime}
                                className={isDelivery ? "flex-[1.55_1_220px] min-w-0" : undefined}
                              />
                              {isDelivery && (
                                <select
                                  className="flex flex-[1_1_135px] min-w-[135px] h-8 rounded-lg border border-slate-200/90 bg-slate-50/70 hover:bg-white px-2 py-1 text-xs font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                                  value={deliveryRiderId}
                                  onChange={(e) => {
                                    const nextRiderId = e.target.value;
                                    setDeliveryRiderId(nextRiderId);
                                    if (!isThirdPartyRiderId(nextRiderId)) {
                                      setDeliveryThirdParty(emptyThirdPartyLeg);
                                    }
                                    if (editingJobId) {
                                      const targetId = editingJobId;
                                      if (originalJobRef.current && originalJobRef.current.id === targetId) {
                                        originalJobRef.current.deliveryRiderId = nextRiderId || undefined;
                                      }
                                      jobStore
                                        .updateJobDetails(targetId, {
                                          deliveryRiderId: (nextRiderId || null) as any,
                                          ...(isThirdPartyRiderId(nextRiderId) ? { deliveryCommission: 0 } : {}),
                                          actorId: user?.id,
                                          actorName: user?.name || user?.email,
                                          actorRole: user?.role,
                                        } as any)
                                        .then((saved) => {
                                          if (
                                            saved?.updatedAt &&
                                            originalJobRef.current &&
                                            originalJobRef.current.id === targetId
                                          ) {
                                            (originalJobRef.current as any).updatedAt = saved.updatedAt;
                                          }
                                        })
                                        .catch(() => {});
                                    }
                                  }}
                                >
                                  <option value="">-- Assign Rider --</option>
                                  <optgroup label="In-House Riders">
                                    {riders
                                      .filter(r => r.isActive !== false || (deliveryRiderId && r.id === deliveryRiderId))
                                      .map(r => (
                                        <option key={`d-${r.id}`} value={r.id}>
                                          {r.name}{r.isActive === false ? " (Resigned / ลาออกแล้ว)" : ""}
                                        </option>
                                      ))}
                                  </optgroup>
                                  <optgroup label="3rd-Party Vendors (No Rider Comm.)">
                                    {THIRD_PARTY_VENDOR_OPTIONS.map((v) => (
                                      <option key={`d-${v.id}`} value={v.id}>
                                        🛵 {v.label} (3rd Party)
                                      </option>
                                    ))}
                                  </optgroup>
                                </select>
                              )}
                            </div>
                            {isDelivery && isThirdPartyRiderId(deliveryRiderId) && (() => {
                              const vMeta = getThirdPartyVendorMeta(deliveryRiderId);
                              return (
                                <div className={`mt-1.5 p-2 rounded-xl border ${vMeta?.accentBgClass || "bg-emerald-50/70"} ${vMeta?.accentBorderClass || "border-emerald-200"} space-y-1.5`}>
                                  <div className="flex items-center justify-between gap-2">
                                    <span className={`text-[10px] font-extrabold uppercase tracking-wider flex items-center gap-1 ${vMeta?.accentTextClass || "text-emerald-800"}`}>
                                      🛵 3rd-Party Delivery ({getThirdPartyDisplayName(deliveryRiderId, { vendor: vMeta?.key || "other", vendorName: deliveryThirdParty.vendorName })})
                                    </span>
                                    <span className="text-[9.5px] font-bold text-slate-500 bg-white/80 px-1.5 py-0.5 rounded border border-slate-200/80">
                                      Rider Comm: ฿0
                                    </span>
                                  </div>
                                  {deliveryRiderId === "vendor:other" && (
                                    <input
                                      type="text"
                                      placeholder="Vendor Name (e.g. LINE MAN, Bolt, Porter...)"
                                      value={deliveryThirdParty.vendorName}
                                      onChange={(e) => setDeliveryThirdParty((prev) => ({ ...prev, vendorName: e.target.value }))}
                                      className="w-full h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                                    />
                                  )}
                                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5">
                                    <div className="sm:col-span-8 flex items-center gap-1">
                                      <input
                                        type="url"
                                        placeholder="Tracking URL (https://...)"
                                        value={deliveryThirdParty.trackingUrl}
                                        onChange={(e) => setDeliveryThirdParty((prev) => ({ ...prev, trackingUrl: e.target.value }))}
                                        className="w-full h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                                      />
                                      {isHttpUrl(deliveryThirdParty.trackingUrl) && (
                                        <a
                                          href={deliveryThirdParty.trackingUrl.trim()}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          title="Open Tracking Link"
                                          className="h-7 px-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-indigo-600 flex items-center justify-center shrink-0 text-[10px] font-bold"
                                        >
                                          ↗
                                        </a>
                                      )}
                                    </div>
                                    <div className="sm:col-span-4 relative">
                                      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">฿</span>
                                      <input
                                        type="number"
                                        min="0"
                                        step="1"
                                        placeholder="Cost"
                                        value={deliveryThirdParty.cost}
                                        onChange={(e) => setDeliveryThirdParty((prev) => ({ ...prev, cost: e.target.value }))}
                                        className="w-full h-7 rounded-md border border-slate-200 bg-white pl-5 pr-2 text-[11px] font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                                      />
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      </div>

                      {/* Customer Past Orders Card (Bottom Left - Listed Downwards by Order Bills, Fills Bottom Space) */}
                      <div className="bg-white p-3 rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col gap-2 flex-1 min-h-[220px]">
                        {isLoadingCustomerJobs ? (
                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-center gap-2 text-slate-500 text-xs flex-1">
                            <Loader2 size={13} className="animate-spin text-amber-500" />
                            <span className="text-[10.5px] font-medium">Loading customer past transactions...</span>
                          </div>
                        ) : customerPastJobs.length > 0 ? (
                          <div className="flex-1 flex flex-col gap-2 min-h-0">
                            {/* Past Orders Header */}
                            <div className="flex items-center justify-between pb-1.5 border-b border-slate-100 shrink-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <History size={13} className="text-amber-500 shrink-0" />
                                <Label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider truncate">
                                  {currentLanguage === "en" ? "Customer Past Orders" : "ประวัติการสั่งของลูกค้า"}
                                </Label>
                                <span className="text-[9.5px] font-bold text-amber-700 bg-amber-50 border border-amber-200/80 px-1.5 py-0.2 rounded-full shrink-0">
                                  {customerPastJobs.length} {currentLanguage === "en" ? (customerPastJobs.length > 1 ? "orders" : "order") : "บิล"}
                                </span>
                              </div>

                              {customerPastJobs.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const anyCollapsed = customerPastJobs.some(j => expandedPastJobIds[j.id] === false);
                                    const nextState: Record<string, boolean> = {};
                                    customerPastJobs.forEach(j => { nextState[j.id] = anyCollapsed; });
                                    setExpandedPastJobIds(nextState);
                                  }}
                                  className="text-[9.5px] font-bold text-indigo-600 hover:text-indigo-800 transition-colors cursor-pointer"
                                >
                                  {customerPastJobs.some(j => expandedPastJobIds[j.id] === false)
                                    ? (currentLanguage === "en" ? "Expand All" : "ขยายทั้งหมด")
                                    : (currentLanguage === "en" ? "Collapse All" : "ย่อทั้งหมด")}
                                </button>
                              )}
                            </div>

                            {/* Downwards List of Order Bills - Fills available bottom height */}
                            <div className="space-y-2 flex-1 overflow-y-auto pr-0.5 show-scrollbar min-h-0">
                              {customerPastJobs.map((pj: any, pjIdx: number) => {
                                const isExpanded = expandedPastJobIds[pj.id] !== false;
                                const pjItems = Array.isArray(pj.items) && pj.items.length > 0
                                  ? pj.items
                                  : (pj.itemsJson ? (() => { try { return JSON.parse(pj.itemsJson); } catch { return []; } })() : []);
                                const isLatest = pjIdx === 0;

                                return (
                                  <div
                                    key={pj.id || pjIdx}
                                    className={`rounded-xl border transition-all ${
                                      isLatest
                                        ? "bg-slate-50/90 border-slate-200/90 shadow-2xs"
                                        : "bg-white/90 border-slate-200/70 hover:border-slate-300"
                                    } p-2.5 space-y-1.5`}
                                  >
                                    {/* Bill Header (Click to expand/collapse) */}
                                    <div
                                      onClick={() => {
                                        setExpandedPastJobIds(prev => ({
                                          ...prev,
                                          [pj.id]: prev[pj.id] === false ? true : false,
                                        }));
                                      }}
                                      className="flex items-center justify-between cursor-pointer select-none gap-2 pb-1 border-b border-slate-200/60"
                                    >
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span className="text-[10px] font-mono font-bold text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-1.5 py-0.2 rounded-md shadow-2xs shrink-0">
                                          #{formatJobDisplayId(pj.id)}
                                        </span>
                                        {isLatest && (
                                          <span className="text-[8.5px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded shrink-0">
                                            Latest
                                          </span>
                                        )}
                                        <span className="text-[10px] text-slate-500 truncate">
                                          {pj.createdAt ? format(new Date(pj.createdAt), "dd MMM yyyy, HH:mm") : "-"}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <span className="font-mono font-black text-amber-600 text-xs">
                                          ฿{(pj.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: (pj.totalAmount || 0) % 1 !== 0 ? 2 : 0, maximumFractionDigits: 2 })}
                                        </span>
                                        <span className="text-slate-400">
                                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                        </span>
                                      </div>
                                    </div>

                                    {/* Bill Metadata: Fulfillment, Speed, Channel */}
                                    <div className="flex items-center justify-between text-[9.5px] text-slate-500 px-0.5">
                                      <span className="flex items-center gap-1 truncate font-medium">
                                        <Truck size={10} className="text-sky-500 shrink-0" />
                                        <span className="truncate">
                                          {pj.pickupLocation && pj.dropoffLocation
                                            ? (pj.pickupLocation === pj.dropoffLocation ? "Walk-In" : "Pickup & Delivery")
                                            : (pj.deliveryAddress ? "Delivery" : "Standard Order")}
                                        </span>
                                        {pj.billNo && (
                                          <span className="text-slate-400 font-mono">({pj.billNo})</span>
                                        )}
                                      </span>
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <span className="font-medium text-slate-500">
                                          {pj.paymentChannel || (pj.isPaid ? "Paid" : "Unpaid")}
                                        </span>
                                        {pj.serviceSpeed && pj.serviceSpeed !== "standard" && (
                                          <span className="font-bold text-indigo-600">
                                            {pj.serviceSpeed === "express_50" ? "⚡ Exp 50%" : "⚡ Exp 100%"}
                                          </span>
                                        )}
                                      </div>
                                    </div>

                                    {/* Expanded Items Breakdown */}
                                    {isExpanded && pjItems.length > 0 && (
                                      <div className="space-y-1 pt-0.5">
                                        <div className="space-y-1 max-h-[120px] overflow-y-auto pr-0.5 show-scrollbar">
                                          {pjItems.map((pi: any, idx: number) => (
                                            <div key={idx} className="flex justify-between items-center text-[10.5px] bg-white hover:bg-slate-100/70 px-2 py-1 rounded-lg border border-slate-200/70 transition-colors">
                                              <span className="text-slate-700 truncate pr-1 font-semibold">{pi.name || "Item"}</span>
                                              <div className="flex items-center gap-1.5 shrink-0">
                                                <span className="text-slate-400 text-[9.5px]">×{pi.quantity || 1} {pi.unit || ""}</span>
                                                <span className="text-amber-600 font-bold text-[10.5px]">฿{safeCeil((pi.price || 0) * (pi.quantity || 1)).toLocaleString()}</span>
                                              </div>
                                            </div>
                                          ))}
                                        </div>

                                        {/* Copy Items & Rewash Buttons for this specific bill */}
                                        {!isPaidJob && !isCartLocked && (
                                          <div className="grid grid-cols-2 gap-1.5 mt-1">
                                            <button
                                              type="button"
                                              onClick={() => handleCopyPastItems(pjItems, pj)}
                                              className="py-1 px-2 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[9.5px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors shadow-2xs truncate"
                                              title="คัดลอกรายการสินค้าจากออเดอร์นี้ใส่ตะกร้าปัจจุบัน"
                                            >
                                              <Copy size={10} className="text-indigo-600 shrink-0" />
                                              <span className="truncate">{currentLanguage === "en" ? `Copy #${formatJobDisplayId(pj.id)}` : `คัดลอก #${formatJobDisplayId(pj.id)}`}</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => handleStartRewashFromJob(pj)}
                                              className="py-1 px-2 rounded-lg bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-300 text-[9.5px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors shadow-2xs truncate"
                                              title="เปิดบิลซักซ้ำ / เคลมฟรี (฿0 และไม่คิดค่าคอมไรเดอร์) จากออเดอร์นี้"
                                            >
                                              <RotateCcw size={10} className="text-cyan-700 shrink-0" />
                                              <span className="truncate">{currentLanguage === "en" ? `Rewash #${formatJobDisplayId(pj.id)}` : `ซักซ้ำฟรี #${formatJobDisplayId(pj.id)}`}</span>
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : (selectedProfileCustomer || customerPhone || customerName) ? (
                          <div className="p-3 rounded-xl bg-slate-50/80 border border-dashed border-slate-200 text-center text-slate-500 text-[10.5px] flex items-center justify-center gap-1.5 flex-1 min-h-[90px]">
                            <UserCheck size={13} className="text-slate-400" />
                            <span className="italic">{currentLanguage === "en" ? "New customer (no previous transaction history)" : "ลูกค้ารายใหม่ (ไม่มีประวัติการสั่งก่อนหน้า)"}</span>
                          </div>
                        ) : (
                          <div className="p-3 rounded-xl bg-slate-50/80 border border-dashed border-slate-200 text-center text-slate-500 text-[10.5px] flex items-center justify-center gap-1.5 flex-1 min-h-[90px]">
                            <Search size={13} className="text-slate-400" />
                            <span className="italic">{currentLanguage === "en" ? "Select a customer to view latest past transaction" : "เลือกหรือค้นหาลูกค้าเพื่อดูประวัติการสั่งล่าสุด"}</span>
                          </div>
                        )}
                      </div>
                    </motion.div>

                    {/* COL 2: Route & Map + Admin Note Logs */}
                    <motion.div
                      className={`col-span-1 ${mobileEditSection === "map" ? "flex" : "hidden md:flex"} flex-col gap-2.5 xl:overflow-y-auto xl:pr-0.5 pb-2 min-w-0`}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.15, duration: 0.3 }}
                    >
                      {/* Interactive Route & Live Map Card */}
                      <div className="bg-white p-3 rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col gap-2 shrink-0">
                        <div className="flex items-center justify-between pb-1 border-b border-slate-100">
                          <Label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                            <MapPin size={13} className="text-emerald-600" />
                            <span>Route & Location Map</span>
                          </Label>
                          {(pickupLoc || deliveryLoc) && (
                            <button
                              type="button"
                              onClick={() => {
                                const target = deliveryLoc || pickupLoc;
                                if (target) {
                                  window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target)}`, '_blank');
                                }
                              }}
                              className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 hover:underline cursor-pointer"
                            >
                              <span>Google Maps</span>
                              <ExternalLink size={10} />
                            </button>
                          )}
                        </div>

                        {/* Interactive Map (Noticeably bigger for high readability) */}
                        <div className="min-h-[200px] h-[215px] xl:h-[235px] rounded-xl overflow-hidden border border-slate-200/90 relative shadow-2xs">
                          <CreateJobMap 
                            branchCoords={shopLocations[selectedStoreIndex]?.coords || { lat: 13.7417, lng: 100.5526 }} 
                            pickupCoords={isPickup ? pickupCoords : null}
                            deliveryCoords={isDelivery ? deliveryCoords : null}
                            onMarkerDrag={(type, coords) => {
                              setEditingFeeLock(null);
                              if (type === 'pickup') {
                                setPickupCoords(coords);
                                updateClosestStoreAsync(coords);
                                if (!isDeliveryDirty) {
                                  setDeliveryCoords(coords);
                                }
                              } else if (type === 'delivery') {
                                setDeliveryCoords(coords);
                                setIsDeliveryDirty(true);
                                if (!isPickup) {
                                  updateClosestStoreAsync(coords);
                                }
                              }
                            }}
                            onDistanceCalculated={(p, d) => {
                              setPickupDist(p);
                              setDeliveryDist(d);
                            }}
                          />
                        </div>

                        {/* Route & Distance Info Strip */}
                        {(isPickup || isDelivery) && (
                          <div className="flex justify-between items-center text-[10px] bg-slate-50/90 p-2 rounded-xl border border-slate-200/70">
                            <div className="flex items-center gap-1.5 text-slate-600 font-semibold truncate">
                              <Truck size={12} className="text-indigo-600 shrink-0" />
                              {isPickup && <span>Pickup: {pickupDist} km (×2)</span>}
                              {isPickup && isDelivery && <span className="text-slate-400">/</span>}
                              {isDelivery && <span>Delivery: {deliveryDist} km</span>}
                            </div>
                            <div className="flex items-center gap-1 shrink-0 ml-1">
                              <span className="text-slate-400 font-bold">Rider Comm:</span>
                              {(() => {
                                const targetCustomer = selectedProfileCustomer || (editingJobId && activeJob ? findMatchingCustomer(customers, { customerId: activeJob.customerId, customerName: activeJob.customerName, customerPhone: activeJob.customerPhone }) : null);
                                const comm = calculateRiderCommission({
                                  customer: targetCustomer,
                                  isPickup,
                                  pickupDist,
                                  isDelivery,
                                  deliveryDist,
                                  systemSettings,
                                  branchId: (currentShopConfig || activeShopConfig)?.id,
                                  area: (currentShopConfig || activeShopConfig)?.area,
                                  branchName: (currentShopConfig || activeShopConfig)?.name,
                                  isVIP: Boolean(selectedVIPLabel),
                                  isFreeDelivery: activeIsFreeDelivery,
                                  isRewash: isRewashJob,
                                  noRiderCommission,
                                });
                                const pVal = (isRewashJob || noRiderCommission || isThirdPartyRiderId(pickupRiderId))
                                  ? 0
                                  : ((editingJobId && activeJob && (activeJob.status === 'billing' || activeJob.status === 'delivery' || activeJob.status === 'completed') && (activeJob.pickupCommission ?? 0) > 0)
                                    ? (activeJob.pickupCommission ?? 0)
                                    : comm.pickupCommission);
                                const dVal = (isRewashJob || noRiderCommission || isThirdPartyRiderId(deliveryRiderId))
                                  ? 0
                                  : ((editingJobId && activeJob && activeJob.status === 'completed' && (activeJob.deliveryCommission ?? 0) > 0)
                                    ? (activeJob.deliveryCommission ?? 0)
                                    : comm.deliveryCommission);
                                const totalComm = (isRewashJob || noRiderCommission) ? 0 : (comm.isCorporateRule ? (pVal + dVal) : (selectedVIPLabel || activeIsFreeDelivery ? 0 : (pVal + dVal)));
                                return (
                                  <span className="font-extrabold text-amber-600">฿{totalComm.toFixed(0)}</span>
                                );
                              })()}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Admin Notes & Activity Feed Card */}
                      <div
                        onPaste={handlePasteAdminNoteImage}
                        tabIndex={0}
                        className="bg-white p-3.5 rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col gap-2.5 flex-1 min-h-[250px] overflow-hidden outline-none focus-within:border-indigo-300"
                      >
                        <div className="flex items-center justify-between gap-2 shrink-0 flex-wrap">
                          <Label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5 shrink-0">
                            <MessageSquare size={15} className="text-indigo-600 shrink-0" />
                            <span>Admin Note Logs</span>
                            {adminLogs.length > 0 && (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                {adminLogs.length}
                              </span>
                            )}
                          </Label>

                          <div className="flex items-center gap-1.5 ml-auto">
                            {/* Hanger (H) */}
                            <div
                              title="จำนวนผ้าแขวน (H) แจ้ง Rider"
                              className={`flex items-center gap-1.5 px-2 py-1 rounded-xl border transition-all ${
                                hangerCount > 0
                                  ? "bg-indigo-50/80 border-indigo-400 shadow-xs"
                                  : "bg-slate-50/90 border-slate-200/90"
                              }`}
                            >
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextQty = Math.max(0, (Number(hangerCount) || 0) - 1);
                                    const nextHas = nextQty > 0;
                                    setHasHanger(nextHas);
                                    setHangerCount(nextQty);
                                    persistPackingCountsToDb(nextHas, nextQty, foldedCount > 0, foldedCount);
                                  }}
                                  className="w-6 h-6 rounded-lg bg-white hover:bg-slate-100 border border-slate-200/90 text-slate-700 font-extrabold text-sm leading-none flex items-center justify-center cursor-pointer shadow-2xs active:scale-95 transition-transform"
                                >
                                  -
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  max={999}
                                  value={hangerCount || 0}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                                    const nextHas = val > 0;
                                    setHasHanger(nextHas);
                                    setHangerCount(val);
                                    persistPackingCountsToDb(nextHas, val, foldedCount > 0, foldedCount);
                                  }}
                                  className="w-9 h-6 text-center text-[13px] font-black bg-white border border-slate-200/90 rounded-lg text-indigo-950 focus:outline-none focus:border-indigo-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextQty = Math.min(999, (Number(hangerCount) || 0) + 1);
                                    setHasHanger(true);
                                    setHangerCount(nextQty);
                                    persistPackingCountsToDb(true, nextQty, foldedCount > 0, foldedCount);
                                  }}
                                  className="w-6 h-6 rounded-lg bg-indigo-100 hover:bg-indigo-200 text-indigo-700 font-extrabold text-sm leading-none flex items-center justify-center cursor-pointer shadow-2xs active:scale-95 transition-transform"
                                >
                                  +
                                </button>
                              </div>
                              <span className="text-xs font-black text-indigo-700 leading-none select-none px-0.5">H</span>
                            </div>

                            {/* Folded (F) */}
                            <div
                              title="จำนวนผ้าพับ (F) แจ้ง Rider"
                              className={`flex items-center gap-1.5 px-2 py-1 rounded-xl border transition-all ${
                                foldedCount > 0
                                  ? "bg-emerald-50/80 border-emerald-400 shadow-xs"
                                  : "bg-slate-50/90 border-slate-200/90"
                              }`}
                            >
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextQty = Math.max(0, (Number(foldedCount) || 0) - 1);
                                    const nextHas = nextQty > 0;
                                    setHasFolded(nextHas);
                                    setFoldedCount(nextQty);
                                    persistPackingCountsToDb(hangerCount > 0, hangerCount, nextHas, nextQty);
                                  }}
                                  className="w-6 h-6 rounded-lg bg-white hover:bg-slate-100 border border-slate-200/90 text-slate-700 font-extrabold text-sm leading-none flex items-center justify-center cursor-pointer shadow-2xs active:scale-95 transition-transform"
                                >
                                  -
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  max={999}
                                  value={foldedCount || 0}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                                    const nextHas = val > 0;
                                    setHasFolded(nextHas);
                                    setFoldedCount(val);
                                    persistPackingCountsToDb(hangerCount > 0, hangerCount, nextHas, val);
                                  }}
                                  className="w-9 h-6 text-center text-[13px] font-black bg-white border border-slate-200/90 rounded-lg text-emerald-950 focus:outline-none focus:border-emerald-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextQty = Math.min(999, (Number(foldedCount) || 0) + 1);
                                    setHasFolded(true);
                                    setFoldedCount(nextQty);
                                    persistPackingCountsToDb(hangerCount > 0, hangerCount, true, nextQty);
                                  }}
                                  className="w-6 h-6 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-700 font-extrabold text-sm leading-none flex items-center justify-center cursor-pointer shadow-2xs active:scale-95 transition-transform"
                                >
                                  +
                                </button>
                              </div>
                              <span className="text-xs font-black text-emerald-700 leading-none select-none px-0.5">F</span>
                            </div>

                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 border border-transparent hover:border-indigo-200/60 rounded-xl cursor-pointer shrink-0"
                              onClick={() => setNoteLogsModalOpen(true)}
                              title="Expand Notes"
                            >
                              <Maximize2 size={15} />
                            </Button>
                          </div>
                        </div>
                        <div className="flex flex-col gap-2 flex-1 overflow-hidden">
                          {adminLogs.length > 0 ? (
                            <div 
                              className="flex-1 min-h-0 overflow-y-auto space-y-2 bg-slate-50/80 p-2.5 rounded-xl border border-slate-200/60 text-xs"
                            >
                              {adminLogs.map((log, i) => (
                                <div key={log.id || i} className="group relative p-2.5 rounded-xl bg-white border border-slate-200/70 shadow-2xs pr-6">
                                  <div className="flex justify-between items-center mb-1">
                                    <span className={`font-extrabold text-[11px] uppercase tracking-wide ${log.userId === 'system' ? 'text-indigo-600' : 'text-slate-800'}`}>
                                      {log.userName || (log as any).createdBy || "System"}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[10px] font-medium text-slate-400">
                                        {format(new Date(log.timestamp || (log as any).createdAt), "MMM d, HH:mm")}
                                      </span>
                                      {log.isNew && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleDeleteAdminLog(log.id!);
                                          }}
                                          className="text-slate-400 hover:text-rose-500 rounded p-0.5 transition-colors"
                                          title="Delete note"
                                        >
                                          <Trash2 size={11} />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">{log.text}</p>
                                  {log.imageUrls && log.imageUrls.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                                      {log.imageUrls.map((url, idx) => (
                                        <div 
                                          key={idx} 
                                          className="relative w-10 h-10 rounded-lg border border-slate-200 overflow-hidden cursor-pointer bg-slate-100 shadow-2xs"
                                          onClick={(e) => { e.stopPropagation(); setPreviewAdminNoteImage(url); }}
                                          title="Click to view full image"
                                        >
                                          <img src={url} alt={`Attachment ${idx}`} className="w-full h-full object-cover hover:scale-110 transition-transform" />
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ))}
                              <div ref={adminLogsEndRef} />
                            </div>
                          ) : (
                            <div 
                              className="text-xs text-slate-400 italic px-3 flex-1 flex flex-col items-center justify-center border border-dashed border-slate-200 bg-slate-50/60 rounded-xl gap-1"
                            >
                              <MessageSquare size={18} className="text-slate-300" />
                              <span>No notes recorded yet</span>
                            </div>
                          )}
                          <div className="flex flex-col gap-1 shrink-0">
                            <div className="flex gap-1.5 items-center">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className={`h-9 w-9 p-0 rounded-xl border shrink-0 cursor-pointer ${showNoteUploader && !noteLogsModalOpen ? 'bg-indigo-50 border-indigo-300 text-indigo-600' : 'bg-slate-50/80 border-slate-200/90 text-slate-500 hover:bg-slate-100'}`}
                                onClick={() => setShowNoteUploader(prev => !prev)}
                                disabled={isUploadingNote}
                                title="Attach images"
                              >
                                <Paperclip size={14} />
                              </Button>
                              <Input
                                placeholder="Type a note or paste image (Ctrl+V) & press Enter..."
                                value={adminNoteInput}
                                onChange={(e) => setAdminNoteInput(e.target.value)}
                                onPaste={handlePasteAdminNoteImage}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSendAdminLog();
                                  }
                                }}
                                disabled={isUploadingNote}
                                className="h-9 text-xs bg-slate-50/70 focus:bg-white border-slate-200/90 flex-1 rounded-xl"
                              />
                              <Button 
                                type="button" 
                                size="sm" 
                                disabled={isUploadingNote}
                                className="h-9 px-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-2xs cursor-pointer shrink-0"
                                onClick={handleSendAdminLog}
                              >
                                {isUploadingNote ? (
                                  <Loader2 className="animate-spin" size={14} />
                                ) : (
                                  <Send size={13} />
                                )}
                                <span className="ml-1.5">Send</span>
                              </Button>
                            </div>
                            {!noteLogsModalOpen && (
                              <div className={showNoteUploader ? "border border-slate-200 bg-white p-2 rounded-xl shadow-2xs mt-1 max-h-[160px] overflow-y-auto" : "hidden"}>
                                <MultiImageUploader
                                  ref={noteUploaderRef}
                                  entityType="job"
                                  entityId={editingJobId || "temp-note"}
                                  subType="proofs"
                                  maxFiles={3}
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </motion.div>

{isPosEnabled ? (
  <>
                    {/* COL 3: Job Photos & Service Catalog / Payment Overview */}
                    <motion.div
                      className={`col-span-1 ${mobileEditSection === "items" ? "flex" : "hidden md:flex"} flex-col gap-2.5 ${modalLayoutCols !== "2" ? "xl:h-full" : ""} min-h-0 xl:overflow-y-auto custom-scrollbar xl:pr-0.5 pb-2 min-w-0`}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.15, duration: 0.3 }}
                    >
                      {/* Job Photos Unified Section */}
                      <div className="bg-white p-3 rounded-2xl border border-slate-200/90 shadow-2xs space-y-2.5 shrink-0">
                        <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                          <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                              <Camera size={13} />
                            </div>
                            <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">Job Photos</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {(bagImageUrls.length + billImageUrls.length + pickupProofImageUrls.length + deliveryProofImageUrls.length) > 0 && (
                              <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 rounded-full">
                                {bagImageUrls.length + billImageUrls.length + pickupProofImageUrls.length + deliveryProofImageUrls.length} total
                              </span>
                            )}
                          </div>
                        </div>
                        
                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="p-2 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <Label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block">Laundry Bags</Label>
                              {bagImageUrls.length > 0 && (
                                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-indigo-100 text-indigo-700">{bagImageUrls.length}</span>
                              )}
                            </div>
                            <MultiImageUploader
                              ref={uploaderRef}
                              entityType="job"
                              entityId={editingJobId || Date.now().toString()}
                              subType="bags"
                              value={bagImageUrls}
                              onValueChange={setBagImageUrls}
                              maxFiles={5}
                              disableDelete={!canDeleteLaundryBags}
                            />
                          </div>

                          <div className="p-2 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <Label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block">Bill / Transfer</Label>
                              {billImageUrls.length > 0 && (
                                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-700">{billImageUrls.length}</span>
                              )}
                            </div>
                            <MultiImageUploader
                              ref={billUploaderRef}
                              entityType="job"
                              entityId={editingJobId || Date.now().toString()}
                              subType="bills"
                              value={billImageUrls}
                              onValueChange={setBillImageUrls}
                              maxFiles={10}
                              disableDelete={!isAdmin}
                            />
                          </div>

                          <div className="p-2 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <Label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block">Pickup Proofs</Label>
                              {pickupProofImageUrls.length > 0 && (
                                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-sky-100 text-sky-700">{pickupProofImageUrls.length}</span>
                              )}
                            </div>
                            <MultiImageUploader
                              ref={isAdmin ? pickupUploaderRef : undefined}
                              entityType="job"
                              entityId={editingJobId || Date.now().toString()}
                              subType="proofs"
                              value={pickupProofImageUrls}
                              onValueChange={isAdmin ? setPickupProofImageUrls : undefined}
                              maxFiles={isAdmin ? 5 : pickupProofImageUrls.length}
                              readOnly={!isAdmin}
                              disableDelete={!isAdmin}
                            />
                          </div>

                          <div className="p-2 rounded-xl bg-slate-50/70 border border-slate-200/70 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <Label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block">Delivery Proofs</Label>
                              {deliveryProofImageUrls.length > 0 && (
                                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-700">{deliveryProofImageUrls.length}</span>
                              )}
                            </div>
                            <MultiImageUploader
                              ref={isAdmin ? deliveryUploaderRef : undefined}
                              entityType="job"
                              entityId={editingJobId || Date.now().toString()}
                              subType="proofs"
                              value={deliveryProofImageUrls}
                              onValueChange={isAdmin ? setDeliveryProofImageUrls : undefined}
                              maxFiles={isAdmin ? 5 : deliveryProofImageUrls.length}
                              readOnly={!isAdmin}
                              disableDelete={!isAdmin}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Laundry Service Type & Speed / Paid Summary */}
                      <div className="bg-white p-3 rounded-2xl border border-slate-200/90 shadow-2xs flex-1 flex flex-col gap-2 min-h-[260px] overflow-hidden">
                        {isPaidJob ? (
                          <div className="flex-1 flex flex-col rounded-xl overflow-hidden border border-emerald-200/80 bg-gradient-to-b from-emerald-50/40 via-white to-slate-50/50">
                            {/* Paid Banner Header */}
                            <div className="p-3 bg-emerald-50/90 border-b border-emerald-200/80 flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                                  <CheckCircle2 size={16} />
                                </div>
                                <div>
                                  <h3 className="text-xs font-black text-emerald-950 uppercase tracking-wide">
                                    {currentLanguage === "en" ? "Payment Completed" : "ชำระเงินเรียบร้อยแล้ว"}
                                  </h3>
                                  <p className="text-[10px] text-emerald-700 font-medium">
                                    {currentLanguage === "en" ? "Order pricing and items are locked" : "รายการสินค้าและราคาถูกล็อคแล้ว"}
                                  </p>
                                </div>
                              </div>
                              <span className="text-sm font-black text-emerald-700 bg-white px-2.5 py-1 rounded-lg border border-emerald-200 shadow-2xs">
                                ฿{dialogTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>

                            {/* Paid Job Info Grid */}
                            <div className="p-3 space-y-3 flex-1 flex flex-col justify-between">
                              <div className="grid grid-cols-2 gap-2 text-xs">
                                <div className="p-2 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
                                  <span className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider block">Payment Channel</span>
                                  <span className="font-extrabold text-slate-800 text-xs flex items-center gap-1 mt-0.5">
                                    <CreditCard size={12} className="text-indigo-600" />
                                    {paymentChannel || "N/A"}
                                  </span>
                                </div>
                                <div className="p-2 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
                                  <span className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider block">Bill / Ref No.</span>
                                  <span className="font-extrabold text-slate-800 text-xs flex items-center gap-1 mt-0.5">
                                    <Receipt size={12} className="text-amber-600" />
                                    {billNo || proformaReceiptNumber || "-"}
                                  </span>
                                </div>
                                <div className="p-2 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
                                  <span className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider block">Fulfillment Type</span>
                                  <span className="font-extrabold text-slate-800 text-xs flex items-center gap-1 mt-0.5">
                                    <Truck size={12} className="text-sky-600" />
                                    {isWalkIn ? "Walk-In" : (isPickup && isDelivery ? "Pickup & Delivery" : isPickup ? "Pickup Only" : "Delivery Only")}
                                  </span>
                                </div>
                                <div className="p-2 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
                                  <span className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider block">Total Items</span>
                                  <span className="font-extrabold text-slate-800 text-xs flex items-center gap-1 mt-0.5">
                                    <Package size={12} className="text-purple-600" />
                                    {dialogCart.length} items ({dialogCart.reduce((sum, i) => sum + (typeof i.quantity === 'number' ? i.quantity : 1), 0)})
                                  </span>
                                </div>
                                {paidJobCashInfo && (
                                  <div className="col-span-2 p-2 rounded-xl bg-emerald-50/70 border border-emerald-200/80 flex items-center justify-between text-xs shadow-2xs">
                                    <div className="flex items-center gap-1.5">
                                      <Banknote size={13} className="text-emerald-600" />
                                      <span className="text-[10.5px] font-bold text-slate-600">
                                        {currentLanguage === "en" ? "Cash Received:" : "รับเงินสด:"}
                                      </span>
                                      <span className="font-mono font-extrabold text-slate-900">
                                        ฿{paidJobCashInfo.received.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[10.5px] font-bold text-emerald-700">
                                        {currentLanguage === "en" ? "Change:" : "เงินทอน:"}
                                      </span>
                                      <span className="font-mono font-black text-emerald-700 bg-white px-2 py-0.5 rounded-md border border-emerald-200">
                                        ฿{paidJobCashInfo.change.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </span>
                                    </div>
                                  </div>
                                )}
                              </div>

                              {/* Mini Cart Breakdown */}
                              {dialogCart.length > 0 && (
                                <div className="p-2.5 rounded-xl bg-white border border-slate-200/80 space-y-1.5 max-h-[140px] overflow-y-auto">
                                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">Items Summary</span>
                                  <div className="space-y-1">
                                    {dialogCart.map((it, idx) => (
                                      <div key={idx} className="flex justify-between items-center text-[11px] text-slate-700 py-0.5 border-b border-slate-100 last:border-0">
                                        <span className="font-medium truncate max-w-[180px]">{it.name} <span className="text-slate-400 font-normal">x{it.quantity}</span></span>
                                        <span className="font-bold text-slate-900">฿{safeCeil((it.price || 0) * (it.quantity || 0)).toLocaleString()}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {/* Unlock Paid Action Notice */}
                              {canUnlockPaid && (
                                <div className="p-2.5 rounded-xl bg-amber-50/80 border border-amber-200/90 flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 text-xs text-amber-800 font-medium">
                                    <Lock size={13} className="text-amber-600 shrink-0" />
                                    <span className="text-[11px]">Need to add items or adjust bill?</span>
                                  </div>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setUnlockPaidReason("");
                                      setUnlockPaidDialogOpen(true);
                                    }}
                                    className="h-7 px-2.5 text-[10.5px] font-bold bg-white text-amber-800 border-amber-300 hover:bg-amber-100 shadow-2xs cursor-pointer rounded-lg shrink-0 gap-1"
                                  >
                                    <LockOpen size={11} className="text-amber-600" />
                                    Unlock Paid
                                  </Button>
                                </div>
                              )}
                            </div>
                          </div>
                        ) : (

                          <div className="flex-1 flex flex-col gap-1 min-h-0 overflow-hidden">
                            {/* Corporate Contract Banner in Dialog */}
                            {activeDialogCorpPriceList && (
                              <div className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-200/80 flex items-center justify-between gap-2 shrink-0 mb-1">
                                <div className="flex items-center gap-2 min-w-0">
                                  <div className="w-7 h-7 rounded-md bg-indigo-600 text-white flex items-center justify-center shrink-0">
                                    <Building size={14} />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-xs font-black text-indigo-950 truncate">
                                        {activeDialogCorpPriceList.name}
                                      </span>
                                      <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700">
                                        {showAllStoreServicesInDialog 
                                          ? (currentLanguage === "en" ? "Store Catalog" : "สินค้าทั้งหมดของร้าน")
                                          : (currentLanguage === "en" ? `Contract (${dialogCorporateServices.length} items)` : `สัญญา (${dialogCorporateServices.length} รายการ)`)}
                                      </span>
                                      {dialogVatType !== "none" && (
                                        <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                          {dialogVatType === "exclusive" 
                                            ? (currentLanguage === "en" ? `Exclude VAT (+${dialogVatRate}%)` : `แยก VAT (+${dialogVatRate}%)`)
                                            : (currentLanguage === "en" ? `Include VAT (${dialogVatRate}%)` : `รวม VAT (${dialogVatRate}%)`)}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setShowAllStoreServicesInDialog(!showAllStoreServicesInDialog);
                                    setDialogSelectedCategory(null);
                                  }}
                                  className="shrink-0 h-6.5 text-[10.5px] font-bold px-2.5 rounded-md border-indigo-300 text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                                >
                                  {showAllStoreServicesInDialog
                                    ? (currentLanguage === "en" ? "Contract Only" : "ดูเฉพาะสินค้าสัญญา")
                                    : (currentLanguage === "en" ? "All Services" : "ดูสินค้าทั้งหมดของร้าน")}
                                </Button>
                              </div>
                            )}

                            <span className="flex items-center justify-between pb-1.5 border-b border-slate-100 shrink-0 select-none">
                              <Label className="flex items-center gap-1.5 text-xs font-bold text-slate-500 border-none pb-0">
                                <ArrowDownUp size={14} className="text-purple-600" />
                                {activeDialogCorpPriceList && !showAllStoreServicesInDialog
                                  ? (currentLanguage === "en" ? "Corporate Contract Catalog" : "รายการสินค้าตามสัญญา")
                                  : (dialogSelectedCategory ? dialogSelectedCategory : "Laundry Service Type")}
                              </Label>
                              {dialogSelectedCategory !== null && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  className="h-6 px-2 text-[10px] font-bold uppercase text-slate-500 hover:bg-slate-50 border-slate-200 rounded-md shadow-sm flex items-center gap-1 cursor-pointer"
                                  onClick={() => setDialogSelectedCategory(null)}
                                >
                                  <ArrowLeft size={9} />
                                  Back to Categories
                                </Button>
                              )}
                            </span>

                            {dialogSelectedCategory === null && (!activeDialogCorpPriceList || showAllStoreServicesInDialog || visibleCategories.length > 1) ? (
                              visibleCategories.length === 0 ? (
                                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/50 my-2">
                                  <Package size={32} className="mb-2 text-slate-300" />
                                  <p className="text-xs font-bold text-slate-600">CSO Booking Mode</p>
                                  <p className="text-[11px] text-slate-400 mt-1 max-w-[220px]">
                                    Only customer and delivery details are recorded by CSO. Item counting is handled at shop shift.
                                  </p>
                                </div>
                              ) : (
                                <div className={`grid grid-cols-2 gap-2 pt-1.5 pb-1 pr-0.5 flex-1 min-h-0 overflow-y-auto custom-scrollbar ${visibleCategories.length <= 4 ? "auto-rows-[minmax(40px,auto)]" : "auto-rows-[minmax(40px,1fr)]"}`}>
                                  {visibleCategories.map((cat) => (
                                    <Button
                                      key={cat}
                                      type="button"
                                      variant="outline"
                                      disabled={isPricingLocked}
                                      className="h-full min-h-[40px] px-2 py-1.5 text-xs font-bold uppercase justify-center text-center whitespace-normal break-words leading-snug hover:bg-indigo-50 hover:text-indigo-600 border-slate-200 rounded-lg shadow-sm"
                                      onClick={() => setDialogSelectedCategory(cat)}
                                    >
                                      {cat}
                                    </Button>
                                  ))}
                                  <Button
                                    type="button"
                                    variant="outline"
                                    disabled={isPricingLocked}
                                    className="h-full text-xs font-bold uppercase justify-center hover:bg-rose-50 hover:text-rose-600 border-slate-200 rounded-lg shadow-sm col-span-2 text-rose-600 min-h-[36px]"
                                    onClick={() => {
                                      handleServiceOrSpeedChange("other", serviceSpeed, serviceWeight);
                                      setDialogCart(prev => {
                                        if (prev.some(x => x.id === "other")) return prev;
                                        return [...prev, {
                                          id: "other",
                                          name: "Other (Custom Price)",
                                          nameEn: "Other (Custom Price)",
                                          quantity: 1,
                                          price: laundryPrice || 0,
                                          basePrice: laundryPrice || 0,
                                          category: "other",
                                          unit: "piece"
                                        }];
                                      });
                                    }}
                                  >
                                    Other (Custom Price)
                                  </Button>
                                </div>
                              )
                            ) : (
                              <div className="flex-1 flex flex-col gap-2 pt-2 min-h-0 overflow-hidden">
                                <div className="overflow-y-auto flex-1 min-h-0 pr-1 pb-1 show-scrollbar space-y-3 animate-in fade-in duration-200">
                                  <div className="grid grid-cols-2 auto-rows-max items-stretch gap-2">
                                    {(() => {
                                      const visibleItems = dialogActiveServices
                                        .filter((s) => (dialogSelectedCategory === null ? true : s.category === dialogSelectedCategory) && s.category !== 'PACKAGE')
                                        .filter((s) => {
                                          if (activeDialogCorpPriceList && !showAllStoreServicesInDialog) return true;
                                          const name = (s.name || "").toLowerCase();
                                          const en = (s.nameEn || "").toLowerCase();
                                          return !name.includes("delivery") && !en.includes("delivery") &&
                                                 !name.includes("pickup") && !en.includes("pickup") &&
                                                 !name.includes("pick up") && !en.includes("pick up") &&
                                                 !name.includes("express") && !en.includes("express") &&
                                                 !name.includes("ผ้าด่วน");
                                        })
                                        .sort((a, b) =>
                                          (a.name || "").trim().localeCompare((b.name || "").trim(), undefined, {
                                            sensitivity: "base",
                                            numeric: true,
                                          })
                                        );
                                      return visibleItems.map((s) => {
                                        const cartItem = dialogCart.find(item => item.id === s.id);
                                        const quantity = cartItem ? cartItem.quantity : 0;
                                        const resolvedPrice = getServicePrice(s, selectedProfileCustomer, customerPriceListId);
                                        const rawMenuName = (s.name || "").trim();
                                        const formattedMenuName = rawMenuName.replace(/\s*\/\s*/g, "/\u200B");
                                        const itemImg = serviceItemImages[s.id] || serviceItemImages[rawMenuName.toUpperCase()];
                                        const nameSizeClass =
                                          rawMenuName.length <= 10
                                            ? "text-[13.5px]"
                                            : rawMenuName.length <= 18
                                            ? "text-[12px]"
                                            : "text-[11px]";
                                        return (
                                          <Button
                                            key={s.id}
                                            type="button"
                                            variant={quantity > 0 ? "default" : "outline"}
                                            disabled={isPricingLocked}
                                            title={s.name}
                                            className={`relative h-full min-h-[64px] w-full ${nameSizeClass} font-bold flex flex-row items-center justify-start gap-2.5 px-2.5 py-2 rounded-xl shadow-sm transition-all whitespace-normal text-left ${
                                              quantity > 0 
                                                ? 'bg-indigo-600 text-white hover:bg-indigo-700 font-bold border-none' 
                                                : 'hover:bg-indigo-50 hover:text-indigo-600 border-slate-200'
                                            }`}
                                            onClick={() => {
                                              if (isWinterBeddingPromoItem(s)) {
                                                const winterCamp = promoCampaigns.find((c) => c.id === WINTER_BEDDING_CAMPAIGN_ID);
                                                if (winterCamp && winterCamp.enabled === false) {
                                                  toast.error("แคมเปญ Winter Bedding Set ฿899 ถูกปิดใช้งานอยู่");
                                                  return;
                                                }
                                                const nowBkkStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
                                                const endStr = (winterCamp?.endDate || "2026-11-30").slice(0, 10);
                                                if (nowBkkStr > endStr) {
                                                  toast.error(`โปรโมชั่น Winter Bedding Set ฿899 หมดเขตแล้ว (สิ้นสุด ${endStr})`);
                                                  return;
                                                }
                                                const usage = hasCustomerUsedWinterBeddingPromo(
                                                  jobs,
                                                  selectedProfileCustomer || { name: customerName, phone: customerPhone },
                                                  editingJobId
                                                );
                                                if (usage.used) {
                                                  toast.error(`ลูกค้าท่านนี้ใช้สิทธิ์ Winter Bedding Set ฿899 ครบ 1 ครั้งแล้ว (ออเดอร์ #${usage.existingJobId})`);
                                                  return;
                                                }
                                                if (dialogCart.some(isWinterBeddingPromoItem)) {
                                                  toast.error("โปรโมชั่น Winter Bedding Set ฿899 จำกัด 1 สิทธิ์ / 1 ลูกค้า / 1 ครั้ง ตลอดรายการ");
                                                  return;
                                                }
                                              }
                                              handleServiceOrSpeedChange(s.id, isWinterBeddingPromoItem(s) ? "standard" : serviceSpeed, serviceWeight);
                                              setDialogCart(prev => {
                                                const existing = prev.find(item => item.id === s.id);
                                                const isKiloService = s.unit === 'kg' || s.category?.toUpperCase().includes('KILO');
                                                let updated;
                                                if (existing) {
                                                  if (isWinterBeddingPromoItem(s)) {
                                                    return prev;
                                                  }
                                                  const step = isKiloService ? 0.5 : 1;
                                                  updated = prev.map(item => 
                                                    item.id === s.id 
                                                      ? { ...item, quantity: Math.round((item.quantity + step) * 100) / 100 }
                                                      : item
                                                  );
                                                } else {
                                                  // L1 Fix: Warn if other items in cart have custom prices that won't carry over
                                                  const hasCustomPriced = prev.some(item => item.basePrice !== undefined && item.price !== item.basePrice);
                                                  if (hasCustomPriced) {
                                                    toast(`⚠️ มีรายการที่ปรับราคาพิเศษอยู่ในตะกร้า — ราคาสินค้าใหม่จะใช้ราคาตามปกติ`, { duration: 3000 });
                                                  }
                                                  const defaultQty = isKiloService ? 2 : 1;
                                                  const effectiveItemPrice = isRewashJob ? 0 : resolvedPrice;
                                                  updated = [...prev, {
                                                    id: s.id,
                                                    name: s.name,
                                                    nameEn: s.nameEn || s.name,
                                                    quantity: defaultQty,
                                                    price: effectiveItemPrice,
                                                    basePrice: resolvedPrice,
                                                    isCustomPrice: isRewashJob,
                                                    category: s.category || "",
                                                    unit: s.unit || "piece"
                                                  }];
                                                }
                                                const totalSum = updated.reduce((acc, it) => acc + (it.price * it.quantity), 0);
                                                setLaundryPrice(totalSum);
                                                return updated;
                                              });
                                            }}
                                          >
                                            <ServiceItemVisual
                                              name={s.name}
                                              category={s.category}
                                              imageUrl={itemImg}
                                              selected={quantity > 0}
                                              sizeClass="w-10 h-10"
                                            />
                                            <div className="flex-1 min-w-0 flex flex-col items-start justify-center gap-0.5">
                                              <span className="w-full text-left text-balance whitespace-normal break-words leading-tight">{formattedMenuName}</span>
                                              <span className={`text-[11px] shrink-0 ${quantity > 0 ? "text-indigo-100" : "text-slate-500 font-bold"}`}>
                                                ฿{resolvedPrice}{s.unit ? `/${s.unit}` : ''}
                                              </span>
                                            </div>
                                            {quantity > 0 && (
                                              <span className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white text-[9px] font-black w-4.5 h-4.5 rounded-full flex items-center justify-center border border-white shadow-sm animate-in zoom-in duration-200">
                                                {quantity}
                                              </span>
                                            )}
                                          </Button>
                                        );
                                      });
                                    })()}
                                  </div>

                                  {/* Visual Reference Images Section under the Menu */}
                                  {(() => {
                                    const activeCatKey = dialogSelectedCategory || (activeDialogCorpPriceList ? `CORP_${activeDialogCorpPriceList.id}` : "ALL");
                                    const catImgs = categoryReferenceImages[activeCatKey] || [];
                                    const itemRefs = dialogActiveServices
                                      .filter((s) => (dialogSelectedCategory === null ? true : s.category === dialogSelectedCategory) && s.category !== 'PACKAGE')
                                      .map((s) => {
                                        const url = serviceItemImages[s.id] || serviceItemImages[(s.name || "").trim().toUpperCase()];
                                        return url ? { url, label: s.name, price: getServicePrice(s, selectedProfileCustomer, customerPriceListId), unit: s.unit } : null;
                                      })
                                      .filter(Boolean) as { url: string; label: string; price: number; unit?: string | null }[];
                                    const allRefCards = [
                                      ...itemRefs,
                                      ...catImgs.map((url, idx) => ({
                                        url,
                                        label: `${dialogSelectedCategory || "Menu"} Reference #${idx + 1}`,
                                        price: null as number | null,
                                        unit: null as string | null,
                                      })),
                                    ];

                                    return (
                                      <div className="pt-2.5 border-t border-slate-100 space-y-2">
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                                            <ImageIcon size={13} className="text-indigo-500" />
                                            {currentLanguage === "en" ? "Reference Images" : "รูปภาพอ้างอิงสินค้า (Reference)"}
                                          </span>
                                          {isAdmin && (
                                            <button
                                              type="button"
                                              onClick={() => setIsEditingRefImages((v) => !v)}
                                              className="text-[10.5px] font-bold px-2 py-1 rounded-md border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 transition-colors cursor-pointer"
                                            >
                                              {isEditingRefImages
                                                ? (currentLanguage === "en" ? "Done" : "เสร็จสิ้น")
                                                : (currentLanguage === "en" ? "+ Add / Edit Images" : "+ เพิ่ม/แก้ไขรูปภาพ")}
                                            </button>
                                          )}
                                        </div>

                                        {isEditingRefImages && isAdmin && (
                                          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                                            <p className="text-[10px] font-semibold text-slate-500">
                                              อัปโหลดรูปภาพอ้างอิงสำหรับหมวด {dialogSelectedCategory || "นี้"} (แสดงให้พนักงานดูประกอบการเลือกรายการ)
                                            </p>
                                            <MultiImageUploader
                                              entityType="system"
                                              entityId={`cat_ref_${activeCatKey}`}
                                              value={catImgs}
                                              maxFiles={6}
                                              onValueChange={async (urls) => {
                                                const nextMap = { ...categoryReferenceImages, [activeCatKey]: urls };
                                                if (urls.length === 0) delete nextMap[activeCatKey];
                                                await settingsStore
                                                  .updateSetting("service_category_reference_images", JSON.stringify(nextMap))
                                                  .catch(() => {});
                                              }}
                                            />
                                          </div>
                                        )}

                                        {allRefCards.length > 0 ? (
                                          <div className="grid grid-cols-2 gap-2">
                                            {allRefCards.map((refCard, idx) => (
                                              <button
                                                key={`${refCard.url}_${idx}`}
                                                type="button"
                                                onClick={() => setZoomedRefImage({ url: refCard.url, label: refCard.label })}
                                                className="group relative rounded-xl border border-slate-200 bg-slate-50/70 hover:border-indigo-300 overflow-hidden text-left transition-all shadow-2xs cursor-pointer"
                                              >
                                                <div className="aspect-[4/3] w-full bg-white overflow-hidden">
                                                  <img
                                                    src={refCard.url}
                                                    alt={refCard.label}
                                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                                  />
                                                </div>
                                                <div className="px-2 py-1.5 bg-white border-t border-slate-100">
                                                  <p className="text-[11px] font-bold text-slate-800 truncate">{refCard.label}</p>
                                                  {refCard.price !== null && (
                                                    <p className="text-[10px] font-semibold text-indigo-600">
                                                      ฿{refCard.price}{refCard.unit ? `/${refCard.unit}` : ""}
                                                    </p>
                                                  )}
                                                </div>
                                              </button>
                                            ))}
                                          </div>
                                        ) : !isEditingRefImages ? (
                                          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-center">
                                            <ImageIcon size={20} className="mx-auto text-slate-300 mb-1" />
                                            <p className="text-[11px] font-semibold text-slate-500">
                                              {currentLanguage === "en"
                                                ? "No reference images yet for this category"
                                                : "ยังไม่มีรูปภาพอ้างอิงสำหรับหมวดนี้"}
                                            </p>
                                            {isAdmin && (
                                              <p className="text-[10px] text-slate-400 mt-0.5">
                                                กดปุ่ม &quot;+ เพิ่ม/แก้ไขรูปภาพ&quot; ด้านบน หรือเพิ่มรูปได้ในหน้า Service Menu
                                              </p>
                                            )}
                                          </div>
                                        ) : null}
                                      </div>
                                    );
                                  })()}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </motion.div>

                    {/* COL 4: Order Items Cart & Financial Checkout */}
                    <motion.div
                      className={`col-span-1 ${mobileEditSection === "pay" ? "flex" : "hidden md:flex"} flex-col gap-2.5 xl:overflow-y-auto xl:pr-0.5 pb-2 min-w-0`}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.2, duration: 0.3 }}
                    >
                      {/* One Unified Consolidated Dark Card */}
                      <div className="bg-slate-900 text-white rounded-2xl p-3 shadow-lg flex-1 flex flex-col gap-2 min-h-0 border border-slate-800">
                        
                        {/* Cart / Order Items List */}
                        <div className="flex flex-col gap-2 flex-1 min-h-0">
                          <div className="flex justify-between items-center shrink-0 select-none pb-0.5 border-b border-slate-800/80">
                            <span className="flex items-center gap-1.5 text-xs font-extrabold text-slate-300 uppercase tracking-wider">
                              {isPosEnabled ? (
                                <>
                                  <Package size={14} className="text-indigo-400" />
                                  <span>Order Items Cart</span>
                                  {dialogCart.length > 0 && (
                                    <span className="text-[10px] font-bold text-indigo-300 bg-indigo-950/80 border border-indigo-700/60 px-1.5 py-0.2 rounded-full">
                                      {dialogCart.length}
                                    </span>
                                  )}
                                </>
                              ) : (
                                <>
                                  <Banknote size={14} className="text-emerald-400" />
                                  Laundry Price
                                </>
                              )}
                            </span>
                            
                            <div className="flex items-center gap-1.5 flex-wrap justify-end">
                              <Label
                                className={`flex items-center gap-1 px-1.5 py-0.5 rounded-lg border text-[9.5px] font-bold cursor-pointer select-none transition-all ${
                                  isRewashJob
                                    ? 'bg-cyan-950/90 border-cyan-500/80 text-cyan-300 shadow-xs'
                                    : 'bg-slate-800/50 border-slate-700/60 text-slate-400 hover:text-cyan-300'
                                }`}
                                title="Rewash / Claim Order (ซักซ้ำ / เคลมฟรี ฿0 — ไม่คิดเงินลูกค้า และไม่คิดค่าคอมไรเดอร์)"
                              >
                                <input
                                  type="checkbox"
                                  disabled={isPaidJob}
                                  checked={isRewashJob}
                                  onChange={(e) => handleToggleRewash(e.target.checked)}
                                  className="sr-only"
                                />
                                <RotateCcw size={10} className={isRewashJob ? "text-cyan-400" : "text-slate-400"} />
                                <span>{currentLanguage === "en" ? "Rewash ฿0" : "ซักซ้ำ ฿0"}</span>
                              </Label>
                              {canSeeTaxInvoice && (
                                <Label className={`flex items-center gap-1 px-1.5 py-0.5 rounded-lg border text-[9.5px] font-bold cursor-pointer select-none transition-all ${
                                  isTaxInvoiceRequested 
                                    ? 'bg-amber-950/70 border-amber-600/70 text-amber-300' 
                                    : 'bg-slate-800/50 border-slate-700/60 text-slate-400 hover:text-slate-300'
                                }`}>
                                  <input 
                                    type="checkbox" 
                                    checked={isTaxInvoiceRequested} 
                                    onChange={(e) => setIsTaxInvoiceRequested(e.target.checked)} 
                                    className="sr-only"
                                  />
                                  <FileText size={11} className={isTaxInvoiceRequested ? "text-amber-400" : "text-slate-400"} />
                                  <span>Tax Inv</span>
                                </Label>
                              )}
                              {canSeeStuck && (
                                <Label className={`flex items-center gap-1 px-1.5 py-0.5 rounded-lg border text-[9.5px] font-bold cursor-pointer select-none transition-all ${
                                  isStuck 
                                    ? 'bg-rose-950/80 border-rose-600/70 text-rose-300' 
                                    : 'bg-slate-800/50 border-slate-700/60 text-slate-400 hover:text-rose-400'
                                }`}>
                                  <input 
                                    type="checkbox" 
                                    checked={isStuck} 
                                    onChange={(e) => setIsStuck(e.target.checked)} 
                                    className="sr-only"
                                  />
                                  <span>Stuck</span>
                                </Label>
                              )}
                            </div>
                          </div>
                          {isRewashJob && (
                            <div className="px-2.5 py-1.5 rounded-xl bg-cyan-950/80 border border-cyan-600/60 text-cyan-200 text-[10px] font-bold flex items-center justify-between gap-2 shadow-xs">
                              <span className="flex items-center gap-1.5 truncate">
                                <RotateCcw size={12} className="text-cyan-400 shrink-0" />
                                <span className="truncate">
                                  {currentLanguage === "en"
                                    ? `REWASH / CLAIM${rewashFromJobId ? ` (#${rewashFromJobId})` : ""} • No Charge (฿0)`
                                    : `บิลซักซ้ำ / เคลมฟรี${rewashFromJobId ? ` (#${rewashFromJobId})` : ""} • ไม่คิดค่าใช้จ่าย (฿0)`}
                                </span>
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-cyan-900/90 text-cyan-300 text-[8.5px] font-black uppercase tracking-wider shrink-0 border border-cyan-700/60">
                                Rider Comm ฿0
                              </span>
                            </div>
                          )}
                          <div id="order-items-list" className="overflow-y-auto space-y-1.5 pr-0.5 show-scrollbar max-h-[40vh] xl:max-h-[26vh] shrink-0">
                            {!isPosEnabled ? (
                              <div className="flex-1 flex flex-col items-center justify-center p-4 h-full min-h-[200px]">
                                <div className="w-full max-w-[240px] space-y-4 text-center">
                                  <div className="relative">
                                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 text-xl font-bold">฿</span>
                                    <input 
                                      type="number"
                                      className="w-full h-16 pl-12 pr-4 bg-slate-900 border border-slate-700 text-white font-black text-right text-3xl rounded-xl focus:ring-indigo-500 focus:border-indigo-500 transition-all shadow-inner placeholder:text-slate-600"
                                      placeholder="0"
                                      value={laundryPrice || ""}
                                      onChange={e => setLaundryPrice(parseFloat(e.target.value) || 0)}
                                      disabled={isCartLocked}
                                    />
                                  </div>
                                </div>
                              </div>
                            ) : dialogCart.length > 0 ? (
                              dialogCart.map((item, idx) => (
                                <div key={`${item.id}_${idx}`} className="flex flex-wrap sm:flex-nowrap justify-between items-center gap-1.5 bg-slate-800/70 hover:bg-slate-800 p-2 rounded-xl border border-slate-700/60 text-[11px] transition-all">
                                  <div className="flex-1 min-w-0 pr-1.5 flex flex-col">
                                    <span className="font-bold text-white whitespace-normal break-words leading-snug text-xs">{item.name}</span>
                                    <span className="text-[9px] text-slate-400 font-bold uppercase">{item.category}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                                    <div className="flex items-center border border-slate-700 rounded-lg bg-slate-950 p-0.5">
                                      <button
                                        type="button"
                                        disabled={isCartLocked}
                                        className={`w-4 h-4 flex items-center justify-center text-slate-400 font-bold rounded ${isCartLocked ? 'opacity-40 cursor-not-allowed' : 'hover:text-rose-400 hover:bg-slate-800'}`}
                                        onClick={() => {
                                          setDialogCart(prev => {
                                            const updated = prev.map(it => {
                                              if (it.id !== item.id) return it;
                                              const isKilo = it.unit === 'kg' || it.category?.toUpperCase().includes('KILO');
                                              const step = isKilo ? 0.5 : 1;
                                              return { ...it, quantity: Math.round(Math.max(0, it.quantity - step) * 100) / 100 };
                                            }).filter(it => it.quantity > 0);
                                            const totalSum = updated.reduce((acc, it) => acc + safeCeil((it.price || 0) * (it.quantity || 0)), 0);
                                            setLaundryPrice(totalSum);
                                            return updated;
                                          });
                                        }}
                                      >
                                        -
                                      </button>
                                      <input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        disabled={isCartLocked}
                                        value={item.quantity === 0 || (item.quantity as any) === "" ? "" : item.quantity}
                                        placeholder="0"
                                        className="w-12 text-center text-[10px] font-black text-slate-200 bg-transparent border-none outline-none p-0 focus:ring-0 disabled:opacity-50 disabled:cursor-not-allowed placeholder:text-slate-600"
                                        onChange={(e) => {
                                          const valStr = e.target.value;
                                          const raw = parseFloat(valStr);
                                          setDialogCart(prev => {
                                            const updated = prev.map(it => it.id === item.id ? { ...it, quantity: valStr === "" ? ("" as any) : (!isNaN(raw) ? raw : it.quantity) } : it);
                                            setLaundryPrice(updated.reduce((acc, it) => acc + safeCeil((it.price || 0) * (typeof it.quantity === 'number' ? it.quantity : 0)), 0));
                                            return updated;
                                          });
                                        }}
                                        onBlur={(e) => {
                                          const raw = parseFloat(e.target.value);
                                          const isKilo = item.unit === 'kg' || item.category?.toUpperCase().includes('KILO');
                                          const rounded = (!isNaN(raw) && raw > 0) ? Math.round(raw * 100) / 100 : (isKilo ? 0.5 : 1);
                                          setDialogCart(prev => {
                                            const updated = prev.map(it => it.id === item.id ? { ...it, quantity: rounded } : it);
                                            setLaundryPrice(updated.reduce((acc, it) => acc + safeCeil((it.price || 0) * (it.quantity || 0)), 0));
                                            return updated;
                                          });
                                        }}
                                      />
                                      <button
                                        type="button"
                                        disabled={isCartLocked}
                                        className={`w-4 h-4 flex items-center justify-center text-slate-400 font-bold rounded ${isCartLocked ? 'opacity-40 cursor-not-allowed' : 'hover:text-indigo-400 hover:bg-slate-800'}`}
                                        onClick={() => {
                                          if (isWinterBeddingPromoItem(item) && Number(item.quantity) >= 1) {
                                            toast.error("โปรโมชั่น Winter Bedding Set ฿899 จำกัด 1 สิทธิ์ / 1 ลูกค้า ตลอดรายการ");
                                            return;
                                          }
                                          setDialogCart(prev => {
                                            const updated = prev.map(it => {
                                              if (it.id !== item.id) return it;
                                              const isKilo = it.unit === 'kg' || it.category?.toUpperCase().includes('KILO');
                                              const step = isKilo ? 0.5 : 1;
                                              return { ...it, quantity: Math.round((it.quantity + step) * 100) / 100 };
                                            });
                                            const totalSum = updated.reduce((acc, it) => acc + safeCeil((it.price || 0) * (it.quantity || 0)), 0);
                                            setLaundryPrice(totalSum);
                                            return updated;
                                          });
                                        }}
                                      >
                                        +
                                      </button>
                                    </div>
                                    <div className="flex items-center border border-slate-700 rounded-lg bg-slate-950 px-1.5 py-0.5 w-16" title="Unit price (ราคาต่อหน่วย)">
                                      <input 
                                        type="number"
                                        step="0.01"
                                        disabled={isCartLocked}
                                        value={item.price === 0 || (item.price as any) === "" ? "" : item.price}
                                        placeholder="0"
                                        className="w-full text-right text-[10px] font-black text-slate-200 bg-transparent border-none p-0 focus:ring-0 focus:outline-none placeholder:text-slate-600"
                                        onChange={e => {
                                          const valStr = e.target.value;
                                          const raw = parseFloat(valStr);
                                          setDialogCart(prev => {
                                            const updated = prev.map(it => 
                                              it.id === item.id 
                                                ? { ...it, price: valStr === "" ? ("" as any) : (!isNaN(raw) ? raw : it.price), isCustomPrice: true }
                                                : it
                                            );
                                            const totalSum = updated.reduce((acc, it) => acc + safeCeil(((typeof it.price === 'number' ? it.price : 0) || 0) * (typeof it.quantity === 'number' ? it.quantity : 0)), 0);
                                            setLaundryPrice(totalSum);
                                            return updated;
                                          });
                                        }}
                                        onBlur={e => {
                                          const raw = parseFloat(e.target.value);
                                          const finalPrice = (!isNaN(raw) && raw >= 0) ? Math.round(raw * 100) / 100 : 0;
                                          setDialogCart(prev => {
                                            const updated = prev.map(it => it.id === item.id ? { ...it, price: finalPrice, isCustomPrice: true } : it);
                                            setLaundryPrice(updated.reduce((acc, it) => acc + safeCeil((it.price || 0) * (it.quantity || 0)), 0));
                                            return updated;
                                          });
                                        }}
                                      />
                                    </div>
                                    <div className="min-w-[42px] text-right" title="Total for this item (ราคารวมรายการนี้)">
                                      <span className="text-xs font-black text-amber-400">
                                        ฿{safeCeil((item.price || 0) * (item.quantity || 0)).toLocaleString()}
                                      </span>
                                    </div>
                                    {!isCartLocked && (
                                      <button
                                        type="button"
                                        className="w-5 h-5 flex items-center justify-center text-slate-500 hover:text-red-400 transition-colors cursor-pointer shrink-0 animate-in fade-in"
                                        onClick={() => {
                                          setDialogCart(prev => {
                                            const updated = prev.filter(it => it.id !== item.id);
                                            const totalSum = updated.reduce((acc, it) => acc + safeCeil((it.price || 0) * (it.quantity || 0)), 0);
                                            setLaundryPrice(totalSum);
                                            return updated;
                                          });
                                        }}
                                      >
                                        <Trash2 size={11} />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))
                            ) : isCartLocked ? (
                                <div className="h-full flex flex-col items-center justify-center p-4 bg-slate-800/40 rounded-xl border border-dashed border-slate-700/50 text-center text-slate-400">
                                  {isPaidJob ? (
                                    <>
                                      <CheckCircle2 size={24} className="text-emerald-500 mb-1.5" />
                                      <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-300">
                                        {currentLanguage === "en" ? "Order Already Paid" : "ออเดอร์นี้ชำระเงินแล้ว"}
                                      </span>
                                    </>
                                  ) : isShiftFromPreviousDay ? (
                                    <>
                                      <ShieldAlert size={24} className="text-rose-400 mb-1.5 animate-bounce" />
                                      <span className="text-[9.5px] font-bold uppercase tracking-wider text-rose-300">
                                        {currentLanguage === "en" ? "Cross-Day Shift: Please Close First" : "มีกะค้างจากวันก่อน กรุณาปิดกะก่อน"}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <PackageOpen size={24} className="text-slate-600 mb-1.5" />
                                      <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500">
                                        {currentLanguage === "en" ? "No Active Shift" : "ไม่มีรอบกะที่รันอยู่"}
                                      </span>
                                    </>
                                  )}
                                </div>
                            ) : (
                              <div className="h-full flex flex-col items-center justify-center p-4 bg-slate-800/20 rounded-xl border border-dashed border-slate-700/30 text-center text-slate-500">
                                <PackageOpen size={20} className="mb-1" />
                                <span className="text-[10px] italic">
                                  {currentLanguage === "en" ? "No items selected" : "ไม่มีสินค้าในตะกร้า"}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Summary and Controls (Bottom Section) */}
                        <div className="border-t border-slate-800/90 pt-1.5 flex flex-col gap-1.5 shrink-0">
                          {/* Service Speed - Modern 3-Segment Pill Group */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <Label className="flex items-center gap-1 text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">
                                <Zap size={11} className="text-amber-400" />
                                Service Speed
                              </Label>
                              {serviceSpeed !== "standard" && (
                                <span className="text-[10px] font-bold text-amber-300">
                                  {isExpressPriceIncludedForDialog()
                                    ? `⚡ ${serviceSpeed === "express_100" ? "Same-Day" : "Next-Day"} (รวมในราคาสินค้า NoName แล้ว +฿0)`
                                    : `+฿${safeCeil(currentExpressEligiblePrice * (serviceSpeed === 'express_50' ? 0.5 : 1)).toFixed(0)} (${serviceSpeed === 'express_50' ? '+50%' : '+100%'})`}
                                </span>
                              )}
                            </div>
                            <div className="grid grid-cols-3 gap-1 bg-slate-950/80 p-1 rounded-xl border border-slate-800">
                              {[
                                { id: "standard", label: "Standard", extra: "" },
                                { id: "express_50", label: "Exp 50%", extra: "+50%" },
                                { id: "express_100", label: "Exp 100%", extra: "+100%" },
                              ].map(spd => (
                                <button
                                  key={spd.id}
                                  type="button"
                                  disabled={isPaidJob || (hasWinterBeddingPromoInCart && spd.id !== "standard")}
                                  title={hasWinterBeddingPromoInCart && spd.id !== "standard" ? "โปรโมชั่น Winter Bedding Set ฿899 ใช้ได้เฉพาะ Standard Wash & Dry เท่านั้น" : undefined}
                                  onClick={() => {
                                    if (hasWinterBeddingPromoInCart && spd.id !== "standard") {
                                      toast.error("โปรโมชั่น Winter Bedding Set ฿899 ใช้ได้เฉพาะบริการซักอบปกติ (Standard) เท่านั้น");
                                      return;
                                    }
                                    handleServiceOrSpeedChange(serviceType, spd.id as any, serviceWeight);
                                  }}
                                  className={`py-1 text-[10.5px] font-bold rounded-lg transition-all cursor-pointer ${
                                    serviceSpeed === spd.id
                                      ? (spd.id === "standard" ? "bg-indigo-600 text-white shadow-xs" : spd.id === "express_50" ? "bg-amber-500 text-slate-950 shadow-xs font-black" : "bg-rose-600 text-white shadow-xs font-black")
                                      : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/50"
                                  } ${(isPaidJob || (hasWinterBeddingPromoInCart && spd.id !== "standard")) ? "opacity-40 cursor-not-allowed" : ""}`}
                                >
                                  {spd.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {clothingItems.other.selected && !(isPosEnabled && dialogCart.length > 0) && (
                            <div className="flex justify-between items-center mt-1 p-2 rounded-xl bg-slate-800/70 border border-amber-500/30 animate-in fade-in duration-200">
                              <Label className="text-xs font-medium text-amber-300 flex items-center gap-1">
                                Other Price ({otherClothingName.trim() || 'Specify'})
                              </Label>
                              <div className="relative w-24">
                                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold">฿</span>
                                <Input 
                                  type="number"
                                  className="h-7 pl-6 pr-2 bg-slate-900 border-amber-500/50 text-amber-300 font-bold text-right text-xs rounded-lg focus:border-amber-400"
                                  value={otherClothingPrice || ""}
                                  onChange={e => setOtherClothingPrice(parseFloat(e.target.value) || 0)}
                                  placeholder="0"
                                />
                              </div>
                            </div>
                          )}

                          {/* Logistics & Commission Info */}
                          {(isPickup || isDelivery) && (
                            <div className="flex justify-between items-center text-[9.5px] bg-slate-950/60 p-1.5 rounded-xl border border-slate-800/80 animate-in fade-in duration-200">
                              <div className="flex items-center gap-1.5 text-slate-300">
                                <Truck size={12} className="text-sky-400" />
                                <span className="text-slate-400 font-bold">Route:</span>
                                {isPickup && <span>Pickup {pickupDist} km (×2)</span>}
                                {isPickup && isDelivery && <span className="text-slate-600">/</span>}
                                {isDelivery && <span>Delivery {deliveryDist} km</span>}
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="text-slate-400 font-bold">Rider:</span>
                                {(() => {
                                  const targetCustomer = selectedProfileCustomer || (editingJobId && activeJob ? findMatchingCustomer(customers, { customerId: activeJob.customerId, customerName: activeJob.customerName, customerPhone: activeJob.customerPhone }) : null);
                                  const comm = calculateRiderCommission({
                                    customer: targetCustomer,
                                    isPickup,
                                    pickupDist,
                                    isDelivery,
                                    deliveryDist,
                                    systemSettings,
                                    branchId: (currentShopConfig || activeShopConfig)?.id,
                                    area: (currentShopConfig || activeShopConfig)?.area,
                                    branchName: (currentShopConfig || activeShopConfig)?.name,
                                    isVIP: Boolean(selectedVIPLabel),
                                    isFreeDelivery: activeIsFreeDelivery,
                                    isRewash: isRewashJob,
                                    noRiderCommission,
                                  });
                                  const pVal = (isRewashJob || noRiderCommission || isThirdPartyRiderId(pickupRiderId))
                                    ? 0
                                    : ((editingJobId && activeJob && (activeJob.status === 'billing' || activeJob.status === 'delivery' || activeJob.status === 'completed') && (activeJob.pickupCommission ?? 0) > 0)
                                      ? (activeJob.pickupCommission ?? 0)
                                      : comm.pickupCommission);
                                  const dVal = (isRewashJob || noRiderCommission || isThirdPartyRiderId(deliveryRiderId))
                                    ? 0
                                    : ((editingJobId && activeJob && activeJob.status === 'completed' && (activeJob.deliveryCommission ?? 0) > 0)
                                      ? (activeJob.deliveryCommission ?? 0)
                                      : comm.deliveryCommission);
                                  const totalComm = (isRewashJob || noRiderCommission) ? 0 : (comm.isCorporateRule ? (pVal + dVal) : (selectedVIPLabel || activeIsFreeDelivery ? 0 : (pVal + dVal)));
                                  return (
                                    <>
                                      <span className={`font-extrabold ${(isRewashJob || noRiderCommission) ? "text-rose-400" : "text-amber-400"}`}>฿{totalComm.toFixed(0)}</span>
                                      {comm.isCorporateRule && !isRewashJob && !noRiderCommission && (
                                        <span className="text-[8px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1 rounded font-bold">
                                          Corp
                                        </span>
                                      )}
                                      {(isRewashJob || noRiderCommission) && (
                                        <span className="text-[8px] bg-rose-500/20 text-rose-300 border border-rose-500/40 px-1 rounded font-bold">
                                          No Comm
                                        </span>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>
                            </div>
                          )}

                          {/* Free Delivery & No Rider Commission Row */}
                          {(isPickup || isDelivery) && (
                            <div className="flex justify-between items-center text-[10px] px-1 py-0.5 animate-in fade-in duration-200 gap-2 flex-wrap">
                              <div className="flex items-center gap-2.5 flex-wrap">
                                 <Label className={`flex items-center gap-1 text-slate-300 select-none ${hasPackage || isPaidJob || isRewashJob ? 'opacity-75 cursor-not-allowed' : 'cursor-pointer'}`}>
                                    <input 
                                      type="checkbox" 
                                      disabled={hasPackage || isPaidJob || isRewashJob}
                                      checked={activeIsFreeDelivery} 
                                      onChange={(e) => setIsFreeDelivery(e.target.checked)} 
                                      className="rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-indigo-500 h-3 w-3 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                    />
                                    <span className="font-bold">Free Delivery</span>
                                  </Label>
                                  <Label
                                    className={`flex items-center gap-1 select-none px-1.5 py-0.2 rounded border transition-colors ${
                                      isRewashJob || noRiderCommission
                                        ? "bg-rose-950/70 border-rose-600/60 text-rose-300"
                                        : "border-slate-700/70 bg-slate-800/40 text-slate-300 hover:text-rose-300"
                                    } ${isRewashJob ? "opacity-80 cursor-not-allowed" : "cursor-pointer"}`}
                                    title="งดคิดค่าคอมมิชชั่นไรเดอร์สำหรับงานรับ-ส่งนี้ (No Rider Commission for Rewash or Other Assignments)"
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={isRewashJob}
                                      checked={Boolean(noRiderCommission || isRewashJob)}
                                      onChange={(e) => setNoRiderCommission(e.target.checked)}
                                      className="rounded border-slate-600 bg-slate-900 text-rose-500 focus:ring-rose-500 h-3 w-3 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                    />
                                    <span className="font-bold text-[9.5px]">{currentLanguage === "en" ? "No Rider Comm" : "งดค่าคอมไรเดอร์"}</span>
                                  </Label>
                              </div>
                              <div className="text-right select-none flex items-center gap-1.5">
                                {!isPaidJob && !isRewashJob && !activeIsFreeDelivery && (
                                  editingFeeLock !== null ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingFeeLock(null);
                                        toast.info(currentLanguage === "en" ? "Delivery fee unlocked (auto-calculating from route)" : "ปลดล็อกค่ารับ-ส่งแล้ว (คำนวณตามระยะทางอัตโนมัติ)");
                                      }}
                                      className="px-1.5 py-0.5 rounded bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-500/60 text-emerald-300 text-[9px] font-bold flex items-center gap-0.5 cursor-pointer transition-colors"
                                      title={currentLanguage === "en" ? "Rate is locked. Click to unlock and recalculate from distance." : "ล็อกราคาค่ารับ-ส่งไว้แล้ว (คลิกเพื่อปลดล็อกให้คำนวณตามระยะทาง)"}
                                    >
                                      <Lock size={9} />
                                      <span>Fixed</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingFeeLock(baseFee);
                                        toast.success(currentLanguage === "en" ? `Locked delivery fee at ฿${baseFee.toFixed(0)}` : `ล็อกราคาค่ารับ-ส่งที่ ฿${baseFee.toFixed(0)} เรียบร้อยแล้ว`);
                                      }}
                                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-indigo-950 border border-slate-600 hover:border-indigo-500/60 text-slate-300 hover:text-indigo-300 text-[9px] font-bold flex items-center gap-0.5 cursor-pointer transition-colors"
                                      title={currentLanguage === "en" ? "Click to lock this delivery fee so it won't change when creating customer" : "คลิกเพื่อล็อกราคาค่ารับ-ส่งนี้ไว้ (ราคาจะไม่เปลี่ยนเมื่อสร้างลูกค้าในสถานที่เดิม)"}
                                    >
                                      <Lock size={9} />
                                      <span>Fix Rate</span>
                                    </button>
                                  )
                                )}
                                {activeIsFreeDelivery && <span className="text-[9px] line-through text-slate-500 mr-0.5">฿{baseFee.toFixed(0)}</span>}
                                <span className={`text-[11px] font-black ${activeIsFreeDelivery ? 'text-emerald-400' : editingFeeLock !== null ? 'text-emerald-300' : 'text-slate-200'}`}>Fee: ฿{fee.toFixed(0)}</span>
                              </div>
                            </div>
                          )}

                          {/* Discount % Input */}
                          {showDialogDiscount && (
                            <div className="flex justify-between items-center text-xs py-1 border-t border-slate-800">
                              <span className="font-bold text-slate-300 uppercase">{currentLanguage === "en" ? "Discount (%)" : "ส่วนลด (%)"}</span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="any"
                                  placeholder="0"
                                  disabled={isPaidJob}
                                  className="h-6 w-14 text-[10px] font-bold bg-slate-800 border border-slate-650 rounded-md outline-none focus:border-indigo-500 text-center text-white disabled:opacity-50 disabled:cursor-not-allowed"
                                  value={dialogDiscountPercent || ""}
                                  onChange={(e) => {
                                    const val = parseFloat(e.target.value);
                                    if (isNaN(val)) {
                                      setDialogDiscountPercent(0);
                                    } else {
                                      setDialogDiscountPercent(Math.max(0, Math.min(100, val)));
                                    }
                                  }}
                                />
                                {dialogDiscountAmount > 0 && (
                                  <span className="font-bold text-rose-450">
                                    -฿{dialogDiscountAmount.toFixed(2)}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Promo Code Row */}
                          {showDialogDiscount && (
                            <div className="border-t border-slate-800 py-1.5 space-y-1">
                              {!isPaidJob ? (
                                <>
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide whitespace-nowrap">Promo</span>
                                    <input
                                      type="text"
                                      placeholder="กรอกโค้ดส่วนลด"
                                      value={promoCodeInput}
                                      onChange={(e) => {
                                        setPromoCodeInput(e.target.value.toUpperCase());
                                        if (appliedPromo) { setAppliedPromo(null); setPromoError(null); }
                                      }}
                                      onKeyDown={(e) => { if (e.key === "Enter") handleApplyPromo(); }}
                                      className="flex-1 h-6 text-[10px] font-bold bg-slate-800 border border-slate-650 rounded-md outline-none focus:border-amber-400 text-center text-white placeholder:text-slate-600 uppercase"
                                    />
                                    <button
                                      type="button"
                                      onClick={handleApplyPromo}
                                      disabled={promoLoading || !promoCodeInput.trim()}
                                      className="h-6 px-2 text-[9px] font-black rounded-md bg-amber-500 hover:bg-amber-400 text-black disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
                                    >
                                      {promoLoading ? "..." : "Apply"}
                                    </button>
                                    {dialogAvailableCoupons.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => setCustomerVouchersModalOpen(true)}
                                        className="h-6 px-1.5 text-[9px] font-bold rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors shadow-2xs"
                                        title="คลิกเพื่อดูและเลือก Voucher ทั้งหมดของลูกค้า"
                                      >
                                        <Ticket size={11} className="text-amber-400" />
                                        <span>Voucher ({dialogAvailableCoupons.length})</span>
                                      </button>
                                    )}
                                    {(appliedPromo || !!promoCodeInput.trim()) && (
                                      <button
                                        type="button"
                                        onClick={() => { setUserDismissedPromo(true); setAppliedPromo(null); setPromoCodeInput(""); setPromoError(null); }}
                                        className="h-6 w-6 flex items-center justify-center rounded-md bg-slate-700 hover:bg-rose-900 text-slate-400 hover:text-rose-400 transition-colors text-xs font-black cursor-pointer shrink-0"
                                        title="ลบโค้ด"
                                      >✕</button>
                                    )}
                                  </div>
                                  {appliedPromo && (
                                    <div className="flex justify-between items-center">
                                      <span className="text-[9px] text-amber-400 font-bold">
                                        🎟 {appliedPromo.code} {appliedPromo.discountTarget === "DELIVERY" ? (currentLanguage === "en" ? "(Delivery)" : "(ค่าส่ง)") : ""} {appliedPromo.discountType === "PERCENTAGE" ? `(${appliedPromo.discountValue}%${appliedPromo.maxDiscount ? ` max ฿${appliedPromo.maxDiscount}` : ""})` : ""}
                                      </span>
                                      <span className="text-[10px] font-black text-rose-400">-฿{promoDiscountAmount.toFixed(2)}</span>
                                    </div>
                                  )}
                                  {promoError && !appliedPromo && (
                                    <p className="text-[9px] text-rose-400 font-bold">{promoError}</p>
                                  )}
                                </>
                              ) : (
                                appliedPromo && (
                                  <div className="flex justify-between items-center">
                                    <span className="text-[9px] text-amber-400 font-bold">
                                      🎟 {appliedPromo.code} {appliedPromo.discountTarget === "DELIVERY" ? (currentLanguage === "en" ? "(Delivery)" : "(ค่าส่ง)") : ""}
                                    </span>
                                    <span className="text-[10px] font-black text-rose-400">-฿{promoDiscountAmount.toFixed(2)}</span>
                                  </div>
                                )
                              )}
                            </div>
                          )}

                          {/* VAT Row */}
                          {dialogVatType === "exclusive" && dialogVatRate > 0 && (
                            <div className="flex justify-between text-xs font-semibold text-slate-400 py-0.5 border-t border-slate-800">
                              <span>VAT ({dialogVatRate}%)</span>
                              <span className="font-bold text-white">+฿{dialogVatAmount.toFixed(2)}</span>
                            </div>
                          )}

                          {dialogVatType === "inclusive" && dialogVatRate > 0 && (
                            <div className="flex justify-between text-xs font-bold text-emerald-400 py-0.5 border-t border-slate-800">
                              <span>
                                {currentLanguage === "en" ? `Incl. VAT ${dialogVatRate}%` : `รวม VAT ${dialogVatRate}%`}
                              </span>
                              <span>฿{dialogVatAmount.toFixed(2)}</span>
                            </div>
                          )}

                          {/* Grand Total Box */}
                          <div className="flex justify-between items-center bg-slate-950/90 px-3 py-2 rounded-xl border border-slate-800">
                            <div className="flex items-center gap-2 select-none">
                              <span className="text-xs font-extrabold text-slate-300 uppercase tracking-wide">Grand Total</span>
                              <label className="flex items-center gap-1 cursor-pointer text-[10px] text-slate-400 hover:text-white font-bold transition-colors">
                                <input
                                  type="checkbox"
                                  disabled={isPaidJob}
                                  className="rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-indigo-500 h-3 w-3 cursor-pointer disabled:opacity-50"
                                  checked={showDialogDiscount}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setShowDialogDiscount(checked);
                                    if (!checked) {
                                      if (appliedPromo || promoCodeInput.trim()) {
                                        setUserDismissedPromo(true);
                                      }
                                      setDialogDiscountPercent(0);
                                      setAppliedPromo(null);
                                      setPromoCodeInput("");
                                      setPromoError(null);
                                    }
                                  }}
                                />
                                <span>{currentLanguage === "en" ? "Discount" : "ส่วนลด"}</span>
                              </label>
                            </div>
                            <span className="text-2xl font-black text-indigo-400">
                              ฿{dialogTotal.toLocaleString(undefined, {
                                minimumFractionDigits: dialogVatType === "exclusive" || dialogTotal % 1 !== 0 ? 2 : 0,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                          </div>

                          {/* Payment Section: Row 1 (Channel & Bill No), Row 2 (CSO & SHOP Statuses) */}
                          <div className="space-y-1.5 pt-1 border-t border-slate-800">
                            {/* Row 1: Payment Channel + Bill No. */}
                            <div className="grid grid-cols-2 gap-2">
                              {/* Col 1: Payment Channel */}
                              <div className="space-y-1">
                                <div className="flex items-center justify-between">
                                  <Label htmlFor="payment-channel" className="flex items-center gap-1 text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">
                                    <CreditCard size={11} className="text-slate-400" />
                                    Channel
                                  </Label>
                                  {!isPaidJob && !isCancelledJob && (
                                    <button
                                      type="button"
                                      onClick={() => setShowSplitPaymentDialog(true)}
                                      className="text-[9px] font-bold text-indigo-400 hover:text-indigo-300 flex items-center gap-0.5 transition-colors cursor-pointer"
                                      title="Split Payment"
                                    >
                                      <Split size={10} />
                                      <span>Split</span>
                                    </button>
                                  )}
                                </div>
                                <select
                                  id="payment-channel"
                                  disabled={forceMemberPaymentDialog || isPaidJob || isCancelledJob || isRewashJob}
                                  className="flex h-8 w-full rounded-xl border border-slate-700 bg-slate-800/90 text-white px-2.5 py-0 text-xs font-medium focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none cursor-pointer disabled:opacity-75 disabled:cursor-not-allowed"
                                  value={isRewashJob ? "Rewash / No Charge" : (forceMemberPaymentDialog ? "Deduct Member" : paymentChannel)}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    if (val === "Deduct Member" && isMemberWalletDisallowedByPromo) {
                                      setAppliedPromo(null);
                                      setPromoCodeInput("");
                                      setPromoError(null);
                                    }
                                    if (val === "Split Payment") {
                                      setPaymentChannel("Split Payment");
                                      setShowSplitPaymentDialog(true);
                                    } else {
                                      setPaymentChannel(val);
                                      setSplitPayments([]);
                                    }
                                  }}
                                >
                                  <option value="">Select Channel</option>
                                  {isRewashJob && (
                                    <option value="Rewash / No Charge">Rewash / No Charge (฿0)</option>
                                  )}
                                  {paymentChannel && paymentChannel !== "Split Payment" && !activePaymentChannels.some(c => c.name === paymentChannel) && (
                                    <option value={paymentChannel}>{paymentChannel}</option>
                                  )}
                                  {activePaymentChannels.map((c) => (
                                    <option key={c.id} value={c.name}>
                                      {c.name}
                                    </option>
                                  ))}
                                  <option value="Split Payment">Split Payment</option>
                                </select>
                                {selectedProfileCustomer?.isMember && hasEligibleMemberInstantPromo && !appliedPromo && (!paymentChannel || paymentChannel === "Deduct Member") && !isPaidJob && (
                                  <div className="mt-1 px-2 py-1 rounded-lg bg-amber-950/60 border border-amber-500/40 text-[9px] text-amber-300 font-medium leading-tight">
                                    💡 สมาชิกรับสิทธิ์โปรฯ พิเศษได้เมื่อเปลี่ยนช่องทางชำระเป็น เงินสด / โอน / บัตร
                                  </div>
                                )}
                                {paymentChannel === "Split Payment" && splitPayments.length >= 2 && (
                                  <div className="mt-1 p-1.5 rounded-lg bg-indigo-950/60 border border-indigo-500/50 text-[9px] space-y-1 shadow-sm">
                                    <div className="flex items-center justify-between text-indigo-300 font-bold border-b border-indigo-800/50 pb-0.5">
                                      <span className="flex items-center gap-1">
                                        <Split size={10} className="text-indigo-400" />
                                        แบ่งชำระ {splitPayments.length} ช่องทาง
                                      </span>
                                      {!isPaidJob && (
                                        <button
                                          type="button"
                                          onClick={() => setShowSplitPaymentDialog(true)}
                                          className="text-[8.5px] text-indigo-300 hover:text-white underline cursor-pointer"
                                        >
                                          แก้ไขยอด
                                        </button>
                                      )}
                                    </div>
                                    <div className="space-y-0.5">
                                      {splitPayments.map((sp, idx) => (
                                        <div key={sp.id || idx} className="flex justify-between items-center text-slate-300">
                                          <span className="text-[9px] text-slate-400">{sp.channel}</span>
                                          <span className="font-mono font-bold text-white text-[9.5px]">฿{Number(sp.amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                {!isPaidJob && !isCancelledJob && dialogTotal > 0 && (paymentChannel?.toLowerCase().includes("gateway") || paymentChannel?.toLowerCase().includes("beam") || paymentChannel?.toLowerCase().includes("kbank")) && (
                                  <button
                                    type="button"
                                    disabled={isStartingBeamPayment}
                                    onClick={handleOpenBeamPaymentFromDialog}
                                    className={`mt-1 w-full flex items-center justify-center gap-1 py-1 px-2 rounded-lg text-white font-bold text-[9.5px] cursor-pointer shadow-xs transition-colors disabled:opacity-50 ${
                                      paymentChannel?.toLowerCase().includes("kbank")
                                        ? "bg-[#00A950] hover:bg-[#008A40]"
                                        : "bg-indigo-600 hover:bg-indigo-700"
                                    }`}
                                    title="สร้างลิงก์ / QR Code จ่ายเงินออนไลน์ผ่าน Beam หรือ K-Payment Gateway (Kasikorn Bank)"
                                  >
                                    <Zap size={11} className="fill-white" />
                                    <span>
                                      {paymentChannel?.toLowerCase().includes("kbank")
                                        ? `KBank Payment (฿${dialogTotal.toLocaleString()})`
                                        : `Beam / KBank Payment (฿${dialogTotal.toLocaleString()})`}
                                    </span>
                                  </button>
                                )}
                                {editingJobId && !isPaidJob && !isCancelledJob && dialogTotal > 0 && paymentChannel?.toLowerCase().includes("wise") && (
                                  <button
                                    type="button"
                                    onClick={handleOpenWisePaymentFromDialog}
                                    className="mt-1 w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-[#163300] hover:bg-[#204a00] text-[#9FE870] font-black text-[10px] cursor-pointer shadow-sm transition-colors border border-[#9FE870]/40"
                                    title="สร้างลิงก์ / QR Code จ่ายเงิน Wise และตรวจจับยอดเงินอัตโนมัติ"
                                  >
                                    <span className="w-3.5 h-3.5 rounded bg-[#9FE870] text-[#163300] flex items-center justify-center text-[8px] font-black">W</span>
                                    <span>Wise Payment (฿{dialogTotal.toLocaleString()})</span>
                                  </button>
                                )}
                                {selectedProfileCustomer?.isMember && (
                                  <div className="mt-0.5 flex items-center justify-between text-[8.5px] px-1.5 py-0.5 rounded-lg bg-slate-950/80 border border-slate-700/50" title="ยอดเงินใน Wallet ปัจจุบัน">
                                    <span className="text-slate-400 flex items-center gap-0.5"><Wallet size={9} className={(selectedProfileCustomer.creditBalance || 0) < 0 ? "text-rose-400" : "text-emerald-400"} /> Wallet:</span>
                                    <span className={`font-bold ${(selectedProfileCustomer.creditBalance || 0) < 0 ? "text-rose-400 font-extrabold" : (selectedProfileCustomer.creditBalance || 0) >= dialogTotal ? "text-emerald-400" : "text-amber-400"}`}>
                                      {formatBaht(selectedProfileCustomer.creditBalance || 0)}
                                    </span>
                                  </div>
                                )}
                                {selectedProfileCustomer?.isMember && isMemberWalletDisallowedByPromo && !isPaidJob && (
                                  <div className="mt-0.5 px-1.5 py-0.5 rounded-lg bg-amber-950/80 border border-amber-600/60 text-[8.5px] text-amber-300 font-bold leading-tight">
                                    🚫 โปรฯ {appliedPromo?.code}: สมาชิกต้องชำระเงินสด/โอน/บัตร (ไม่หักเครดิต Member)
                                  </div>
                                )}
                              </div>

                              {/* Col 2: Bill No. */}
                              <div className="space-y-1">
                                <Label htmlFor="pos-bill-no" className="flex items-center gap-1 text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">
                                  <Receipt size={11} className="text-amber-400" />
                                  Bill No.
                                </Label>
                                <Input
                                  id="pos-bill-no"
                                  value={billNo}
                                  onChange={(e) => setBillNo(e.target.value)}
                                  placeholder="e.g. B-1024"
                                  className="h-8 w-full rounded-xl border-slate-700 bg-slate-800/90 text-white px-2.5 py-0 text-xs font-mono font-bold placeholder:text-slate-500 focus-visible:ring-indigo-500"
                                />
                              </div>
                            </div>

                            {/* Cash Received & Change Panel (when Cash / COD or Split Cash is selected) */}
                            {!isPaidJob && isDialogCashChannel && dialogCashTargetAmount > 0 && (
                              <div className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <Label htmlFor="dialog-cash-received" className="flex items-center gap-1 text-[9.5px] font-bold text-amber-400 uppercase tracking-wider shrink-0">
                                    <Banknote size={11} className="text-amber-400" />
                                    <span>{currentLanguage === "en" ? "Cash Received (฿)" : "รับเงินสด (฿)"}</span>
                                  </Label>
                                  <div className="relative w-32">
                                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">฿</span>
                                    <input
                                      id="dialog-cash-received"
                                      type="number"
                                      step="any"
                                      min="0"
                                      placeholder={dialogCashTargetAmount.toFixed(2)}
                                      value={dialogReceivedCash}
                                      onChange={(e) => setDialogReceivedCash(e.target.value)}
                                      className="h-7 w-full rounded-lg border border-slate-700 bg-slate-800 pl-5 pr-2 text-right font-mono text-xs font-black text-white placeholder:text-slate-500 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 outline-none"
                                    />
                                  </div>
                                </div>
                                <div className="flex flex-wrap gap-1 justify-end">
                                  {getCashSuggestions(dialogCashTargetAmount).map((sug) => (
                                    <button
                                      key={sug}
                                      type="button"
                                      onClick={() => setDialogReceivedCash(sug.toString())}
                                      className={`px-2 py-0.5 text-[9.5px] font-bold rounded-md border transition-all cursor-pointer whitespace-nowrap ${
                                        !isNaN(parsedDialogCashReceived) && Math.abs(parsedDialogCashReceived - sug) < 0.01
                                          ? "bg-emerald-600 text-white border-emerald-500 shadow-xs"
                                          : "bg-slate-800/90 text-slate-300 border-slate-700 hover:bg-slate-700 hover:text-white"
                                      }`}
                                    >
                                      {Math.abs(sug - dialogCashTargetAmount) < 0.01
                                        ? (currentLanguage === "en" ? `Exact (฿${sug.toLocaleString()})` : `พอดี (฿${sug.toLocaleString()})`)
                                        : `฿${sug.toLocaleString()}`}
                                    </button>
                                  ))}
                                </div>
                                {dialogReceivedCash.trim() !== "" && !isNaN(parsedDialogCashReceived) && (
                                  <div className="pt-1 border-t border-dashed border-slate-800 flex items-center justify-between">
                                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                                      {parsedDialogCashReceived >= dialogCashTargetAmount - 0.01
                                        ? (currentLanguage === "en" ? "Change to Return" : "เงินทอน (Change)")
                                        : (currentLanguage === "en" ? "Short Amount" : "ยอดเงินไม่พอ")}
                                    </span>
                                    {parsedDialogCashReceived >= dialogCashTargetAmount - 0.01 ? (
                                      <span className="text-xs font-black font-mono text-emerald-400">
                                        ฿{Math.max(0, parsedDialogCashReceived - dialogCashTargetAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                      </span>
                                    ) : (
                                      <span className="text-xs font-black font-mono text-rose-400">
                                        {currentLanguage === "en"
                                          ? `Short by ฿${(dialogCashTargetAmount - parsedDialogCashReceived).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                          : `ขาดอีก ฿${(dialogCashTargetAmount - parsedDialogCashReceived).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Paid Cash Summary on Right Panel */}
                            {isPaidJob && paidJobCashInfo && (
                              <div className="p-2 rounded-xl bg-slate-950/80 border border-emerald-800/60 flex items-center justify-between text-[10px]">
                                <span className="text-slate-300 font-bold flex items-center gap-1">
                                  <Banknote size={11} className="text-amber-400" />
                                  {currentLanguage === "en" ? "Cash:" : "รับเงินสด:"} <strong className="font-mono text-white">฿{paidJobCashInfo.received.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                </span>
                                <span className="text-emerald-400 font-bold">
                                  {currentLanguage === "en" ? "Change:" : "เงินทอน:"} <strong className="font-mono text-emerald-300">฿{paidJobCashInfo.change.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                </span>
                              </div>
                            )}

                            {/* Row 2: CSO Status & SHOP Status */}
                            <div className="grid grid-cols-2 gap-2 pt-1">
                              {/* Col 1: CSO Status */}
                              {!isWalkIn ? (
                                <div className="p-2 rounded-xl bg-slate-950/60 border border-slate-800 flex flex-col justify-between">
                                  <div className="flex items-center justify-between">
                                    <Label className="flex items-center gap-1 text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                                      CSO
                                    </Label>
                                    <span className={`text-[8.5px] font-black px-1.5 py-0.2 rounded border ${
                                      paymentMethod === 'paid' 
                                        ? 'bg-emerald-950/90 text-emerald-400 border-emerald-700/70 shadow-sm' 
                                        : 'bg-amber-950/90 text-amber-400 border-amber-700/70'
                                    }`}>
                                      {paymentMethod === 'paid' ? '✓ PAID' : 'UNPAID'}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 mt-1">
                                    <Label className={`flex items-center gap-1 text-[10px] ${
                                      isPaidJob 
                                        ? (paymentMethod === 'unpaid' ? 'text-amber-300 font-bold' : 'text-slate-500 opacity-40') 
                                        : (isCsoOrAdmin ? 'cursor-pointer text-slate-200' : 'cursor-not-allowed text-slate-400')
                                    }`}>
                                      <input
                                        type="radio"
                                        name="payment-status"
                                        disabled={isPaidJob}
                                        checked={paymentMethod === 'unpaid'}
                                        onChange={() => { if (isCsoOrAdmin) setPaymentMethod('unpaid'); }}
                                        onClick={(e) => { if (!isCsoOrAdmin) e.preventDefault(); }}
                                        className="w-3 h-3 text-indigo-500 focus:ring-indigo-500 bg-slate-800 border-slate-600 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                      />
                                      <span className={paymentMethod === 'unpaid' ? 'font-bold' : 'font-medium'}>Unpaid</span>
                                    </Label>
                                    <Label className={`flex items-center gap-1 text-[10px] ${
                                      isPaidJob 
                                        ? (paymentMethod === 'paid' ? 'text-emerald-400 font-black' : 'text-slate-500 opacity-40') 
                                        : (isCsoOrAdmin && !isWalletBlocked && !isCancelledJob ? 'cursor-pointer text-emerald-400 font-medium' : 'cursor-not-allowed opacity-50')
                                    }`}>
                                      <input
                                        type="radio"
                                        name="payment-status"
                                        disabled={isPaidJob || isCancelledJob || isWalletBlocked}
                                        checked={paymentMethod === 'paid'}
                                        onChange={() => { if (isCsoOrAdmin && !isWalletBlocked && !isCancelledJob) setPaymentMethod('paid'); }}
                                        onClick={(e) => { if (!isCsoOrAdmin || isWalletBlocked || isCancelledJob) e.preventDefault(); }}
                                        className="w-3 h-3 text-emerald-500 focus:ring-emerald-500 bg-slate-800 border-slate-600 disabled:cursor-not-allowed cursor-pointer"
                                      />
                                      <span className={paymentMethod === 'paid' ? 'font-black text-emerald-400' : 'font-medium text-slate-400'}>
                                        {isPaidJob && paymentMethod === 'paid' ? '✓ Paid' : 'Paid'}
                                      </span>
                                    </Label>
                                  </div>
                                </div>
                              ) : <div />}

                              {/* Col 2: Shop Status (isShopPaid) */}
                              <div className="p-2 rounded-xl bg-slate-950/60 border border-slate-800 flex flex-col justify-between">
                                <div className="flex items-center justify-between">
                                  <Label className="flex items-center gap-1 text-[9px] font-bold text-slate-400 uppercase tracking-wider">
                                    SHOP
                                  </Label>
                                  <span className={`text-[8.5px] font-black px-1.5 py-0.2 rounded border ${
                                    isRewashJob
                                      ? 'bg-cyan-950/90 text-cyan-300 border-cyan-600/70 shadow-sm'
                                      : isPaidJob || Boolean(activeJob?.isShopPaid)
                                        ? 'bg-emerald-950/90 text-emerald-400 border-emerald-700/70 shadow-sm' 
                                        : 'bg-amber-950/90 text-amber-400 border-amber-700/70'
                                  }`}>
                                    {isRewashJob ? '✓ REWASH ฿0' : (isPaidJob || Boolean(activeJob?.isShopPaid) ? '✓ PAID' : 'UNPAID')}
                                  </span>
                                </div>
                                <div className="flex items-center mt-1">
                                  <span className={`text-[10px] ${
                                    isRewashJob
                                      ? 'font-black text-cyan-300'
                                      : isPaidJob || Boolean(activeJob?.isShopPaid)
                                        ? 'font-black text-emerald-400' 
                                        : 'font-medium text-slate-400'
                                  }`}>
                                    {isRewashJob
                                      ? (currentLanguage === "en" ? "✓ No Charge (Ready to Close)" : "✓ เคลมฟรี ฿0 (ปิดงานได้ทันที)")
                                      : isPaidJob || Boolean(activeJob?.isShopPaid)
                                        ? '✓ Paid via POS' 
                                        : isCancelledJob
                                          ? (currentLanguage === "en" ? "Cancelled Order" : "งานถูกยกเลิก (Cancel)")
                                          : (currentLanguage === "en" ? "Press [Pay] to complete" : "กด [Pay] เพื่อรับเงิน")}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Wallet Expired Warning Banner */}
                          {paymentChannel === "Deduct Member" && selectedProfileCustomer?.isMember && !isPaidJob && isCustomerWalletExpired && (
                            <div className="mt-1 p-2 rounded-xl bg-rose-950/90 border border-rose-700 text-[10px] flex items-center justify-between gap-2 text-rose-200 font-bold shadow-md">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <AlertTriangle size={13} className="text-rose-400 shrink-0" />
                                <div className="min-w-0">
                                  <p className="truncate text-rose-300">
                                    ⚠️ Wallet หมดอายุแล้ว {selectedProfileCustomer.memberExpiryDate ? `(${format(new Date(selectedProfileCustomer.memberExpiryDate), "dd/MM/yyyy")})` : ""}
                                  </p>
                                  <p className="text-[9px] text-rose-400 font-normal truncate">
                                    ยอดคงเหลือ {formatBaht(selectedProfileCustomer.creditBalance || 0)} ถูกระงับชั่วคราว
                                  </p>
                                </div>
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => {
                                  setTopUpCustomer(selectedProfileCustomer);
                                  setShowTopUpDialog(true);
                                }}
                                className="h-6 px-2 text-[9px] bg-emerald-600 hover:bg-emerald-500 text-white rounded font-bold shrink-0 gap-1 shadow cursor-pointer"
                              >
                                <Wallet size={10} />
                                Top Up ต่ออายุ
                              </Button>
                            </div>
                          )}

                          {/* Wallet Insufficient Warning Banner */}
                          {paymentChannel === "Deduct Member" && selectedProfileCustomer?.isMember && !isPaidJob && !isCustomerWalletExpired && (selectedProfileCustomer.creditBalance || 0) < dialogTotal && (
                            <div className="mt-1 p-2 rounded-xl bg-rose-950/80 border border-rose-800 text-[10px] space-y-1">
                              <div className="flex items-center justify-between text-rose-300 font-bold">
                                <span className="flex items-center gap-1">
                                  <Wallet size={11} className="text-rose-400" />
                                  <span>ยอดเงินใน Wallet ไม่พอ</span>
                                </span>
                                <span className="font-mono text-rose-200">
                                  ขาดอีก ฿{(dialogTotal - (selectedProfileCustomer.creditBalance || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                              </div>
                              {(selectedProfileCustomer.creditBalance || 0) > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const walletBal = Math.max(0, selectedProfileCustomer.creditBalance || 0);
                                    const rem = Math.max(0, Math.round((dialogTotal - walletBal) * 100) / 100);
                                    setSplitPayments([
                                      { id: "split-1", channel: "Deduct Member", amount: walletBal },
                                      { id: "split-2", channel: "Transfer / QR", amount: rem },
                                    ]);
                                    setPaymentChannel("Split Payment");
                                    setShowSplitPaymentDialog(true);
                                  }}
                                  className="w-full py-1 px-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-[9px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer shadow"
                                >
                                  <Split size={10} />
                                  <span>แบ่งจ่ายทันที: Wallet (฿{(selectedProfileCustomer.creditBalance || 0).toLocaleString()}) + โอน</span>
                                </button>
                              )}
                            </div>
                          )}

                          {paymentChannel === "Split Payment" && selectedProfileCustomer?.isMember && !isPaidJob && splitMemberDeductAmt > (selectedProfileCustomer.creditBalance || 0) && (
                            <div className="mt-1 p-2 rounded-xl bg-rose-950/80 border border-rose-800 text-[10px] flex items-center justify-between text-rose-300 font-bold">
                              <span className="flex items-center gap-1">
                                <Wallet size={11} className="text-rose-400" />
                                <span>ยอดแบ่งจ่าย Wallet เกินยอดคงเหลือ</span>
                              </span>
                              <span className="font-mono text-rose-200">
                                มี {formatBaht(selectedProfileCustomer.creditBalance || 0)} (ตัด ฿{splitMemberDeductAmt.toLocaleString()})
                              </span>
                            </div>
                          )}

                          {/* Shift Warning & Quick Action inside Edit Job Dialog when shift is not open or has unclosed shift from yesterday */}
                          {isBranchShiftEnabled && !hasValidActiveShift && !isPaidJob && !isCancelledJob && !isRewashJob && !isSplitDeliveryChildJob(activeJob) && (isAdmin || isBranchManager) && (
                            <div className="mt-1 p-2 rounded-xl bg-amber-950/80 border border-amber-700/80 text-[10px] flex items-center justify-between text-amber-200 font-bold gap-2">
                              <span className="flex items-center gap-1.5 min-w-0 truncate">
                                <Banknote size={12} className="text-amber-400 shrink-0" />
                                <span className="truncate">
                                  {isShiftFromPreviousDay && currentDialogBranchShift
                                    ? `มีกะค้าง (${format(new Date(currentDialogBranchShift.openedAt), "dd/MM/yyyy")}) ต้องปิดก่อนกด Pay`
                                    : "สาขานี้ยังไม่เปิดกะวันนี้ ต้องเปิดกะก่อนกด Pay"}
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  if (!activeShopConfig?.id) return;
                                  window.dispatchEvent(
                                    new CustomEvent("alljobs-shift-action", {
                                      detail: {
                                        action: isShiftFromPreviousDay && currentDialogBranchShift ? "close" : "open",
                                        branchId: activeShopConfig.id,
                                      },
                                    })
                                  );
                                }}
                                className="px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10px] shrink-0 cursor-pointer transition-colors"
                              >
                                {isShiftFromPreviousDay && currentDialogBranchShift ? "ปิดกะค้าง" : "+ เปิดกะลิ้นชัก"}
                              </button>
                            </div>
                          )}

                          {/* Consolidated Checkout Buttons */}
                          <div className="flex flex-wrap sm:flex-nowrap gap-2 mt-1 pt-1.5 border-t border-slate-800 select-none">
                            <Button 
                              type="button"
                              variant="outline"
                              disabled={dialogCart.length === 0 && (dialogTotal || 0) <= 0}
                              onClick={() => {
                                const cartHash = computeCartHash({
                                  items: dialogCart,
                                  serviceSpeed,
                                  fee,
                                  discountPercent: showDialogDiscount ? dialogDiscountPercent : 0,
                                  promoCode: appliedPromo?.code || promoCodeInput.trim() || null,
                                  promoDiscount: appliedPromo ? promoDiscountAmount : 0,
                                  vatType: dialogVatType,
                                  vatRate: dialogVatRate,
                                });

                                const cleanOriginalId = editingJobId ? formatJobDisplayId(editingJobId).replace(/^RF-/i, "") : "";
                                let targetProformaNum = proformaReceiptNumber ? cleanProformaNumber(proformaReceiptNumber) : null;
                                if (editingJobId && editingJobId.startsWith("RF-")) {
                                  targetProformaNum = targetProformaNum || (cleanOriginalId ? `PR-${cleanOriginalId}` : generateProformaBaseNumber(editingJobId));
                                }
                                const currentEditingJob = editingJobId ? jobs.find(j => j.id === editingJobId) : null;
                                const isFirstProforma = !targetProformaNum || targetProformaNum === "DRAFT" || proformaRevision === null;

                                if (isFirstProforma) {
                                  const previewProformaNum = editingJobId ? generateProformaBaseNumber(editingJobId) : "DRAFT";
                                  const previewRev = editingJobId?.startsWith("RF-") ? 1 : 0;
                                  setProformaConfirmModal({
                                    open: true,
                                    source: "button",
                                    isNewRevision: false,
                                    proformaNumber: previewProformaNum,
                                    targetRevision: previewRev,
                                    totalAmount: dialogTotal,
                                    itemCount: dialogCart.length,
                                  });
                                  return;
                                }

                                const rawHash = (currentEditingJob as any)?.proformaCartHash;
                                const validHash = rawHash && rawHash.includes('"speed":') ? rawHash : null;
                                const baseHash = validHash || lastProformaCartHash;
                                const isCartChanged = Boolean(
                                  !isPaidJob &&
                                  !isCancelledJob &&
                                  (baseHash ? (cartHash !== baseHash) : (Math.abs((currentEditingJob?.totalAmount || 0) - dialogTotal) > 0.01))
                                );

                                if (isCartChanged) {
                                  const nextRev = (proformaRevision !== null ? proformaRevision : (editingJobId?.startsWith("RF-") ? 1 : 0)) + 1;
                                  setProformaConfirmModal({
                                    open: true,
                                    source: "button",
                                    isNewRevision: true,
                                    proformaNumber: targetProformaNum || "DRAFT",
                                    targetRevision: nextRev,
                                    totalAmount: dialogTotal,
                                    itemCount: dialogCart.length,
                                  });
                                  return;
                                }

                                // Already has a Proforma INV and cart has NOT changed -> open directly without asking!
                                if (editingJobId?.startsWith("RF-") && (proformaRevision === null || proformaRevision === 0)) {
                                  setProformaRevision(1);
                                }
                                setProformaPressedSinceLastEdit(true);
                                setDraftCreatedAt(new Date());
                                setIsDraftPreview(true);
                                setShowReceipt(true);
                              }}
                              className="flex-1 min-w-[130px] sm:min-w-0 h-9 rounded-xl text-xs font-bold border border-slate-700 bg-slate-800/90 text-slate-200 hover:bg-slate-750 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
                              title={currentLanguage === "en" ? "Preview Proforma Receipt before recording sale" : "ดูตัวอย่างใบรับเงินชั่วคราวก่อนบันทึกการขาย"}
                            >
                              <Eye size={12} />
                              <span>{currentLanguage === "en" ? "Proforma Receipt" : "ใบรับเงินชั่วคราว"}</span>
                            </Button>

                            <Button 
                              type="button"
                              disabled={
                                !(isAdmin || isBranchManager) ||
                                isSubmitting || 
                                isDetailLoading || 
                                (dialogCart.length === 0 && (dialogTotal || 0) <= 0) || 
                                isCartLocked || 
                                isPaidJob || 
                                isCancelledJob ||
                                (!isWalkIn && paymentMethod !== 'paid') || 
                                (!paymentChannel || !paymentChannel.trim()) || 
                                isWalletInsufficient || 
                                (paymentChannel === "Deduct Member" && isCustomerWalletExpired) ||
                                isSplitAmountInvalid ||
                                isDialogCashInsufficient ||
                                (paymentChannel === "Split Payment" && splitPayments.length < 2)
                              }
                              onClick={() => handleCreate(true)}
                              className={`flex-[1.4] min-w-[130px] sm:min-w-0 h-9 rounded-xl text-xs font-extrabold transition-all shadow-md border-none text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                isPaidJob || isCancelledJob || !(isAdmin || isBranchManager)
                                  ? 'bg-slate-700 text-slate-300'
                                  : isWalletInsufficient || (paymentChannel === "Deduct Member" && isCustomerWalletExpired) || isSplitAmountInvalid
                                    ? 'bg-rose-600/80 hover:bg-rose-600'
                                    : (!isWalkIn && paymentMethod !== 'paid')
                                      ? 'bg-slate-700 text-slate-400'
                                      : 'bg-emerald-600 hover:bg-emerald-500'
                              }`}
                              title={
                                !(isAdmin || isBranchManager)
                                  ? (currentLanguage === "en" ? "Only Admin or Branch Managers can press Pay" : "เฉพาะผู้จัดการหน้าร้าน (Branch Manager) หรือ Admin เท่านั้นที่สามารถกด Pay ได้")
                                  : isCancelledJob
                                    ? (currentLanguage === "en" ? "Cancelled orders cannot be paid" : "งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้")
                                    : isPaidJob
                                      ? (currentLanguage === "en" ? "Payment Completed" : "บิลนี้ชำระเงินเรียบร้อยแล้ว")
                                    : (paymentChannel === "Deduct Member" && isCustomerWalletExpired)
                                      ? "Wallet หมดอายุแล้ว"
                                      : isWalletInsufficient
                                        ? `ยอดเงินใน Wallet ไม่เพียงพอ (มี ${formatBaht(selectedProfileCustomer?.creditBalance || 0)}, ต้องการ ${formatBaht(dialogTotal)})`
                                        : isSplitAmountInvalid
                                          ? "ยอดแบ่งชำระไม่ตรงกับยอดรวม"
                                          : (paymentChannel === "Split Payment" && splitPayments.length < 2)
                                            ? "กรุณาระบุช่องทางการแบ่งชำระให้ครบ"
                                            : (!isWalkIn && paymentMethod !== 'paid')
                                              ? (currentLanguage === "en" ? "Waiting for CSO verification (CSO Paid)" : "รอ CSO ยืนยันสถานะชำระเงิน (CSO Paid)")
                                              : (!paymentChannel || !paymentChannel.trim())
                                                ? (currentLanguage === "en" ? "Please select payment channel" : "กรุณาเลือกช่องทางการชำระเงิน")
                                                : undefined
                              }
                            >
                              <Banknote size={13} />
                              <span>
                                {isCancelledJob
                                  ? (currentLanguage === "en" ? "Cancelled" : "งานถูกยกเลิก (Cancel)")
                                  : isPaidJob
                                    ? (currentLanguage === "en" ? "Paid" : "ชำระเงินแล้ว")
                                    : (paymentChannel === "Deduct Member" && isCustomerWalletExpired)
                                      ? "Wallet หมดอายุ"
                                      : isWalletInsufficient
                                        ? `Wallet ไม่พอ (฿${dialogTotal.toFixed(0)})`
                                        : isSplitAmountInvalid
                                          ? "ยอดแบ่งจ่ายไม่ครบ"
                                          : paymentChannel === "Split Payment" && splitPayments.length >= 2
                                            ? `Pay ฿${dialogTotal.toFixed(2)} (${splitPayments.length} ช่องทาง)`
                                            : `Pay ฿${dialogTotal.toFixed(2)}`}
                              </span>
                            </Button>
                          </div>


                        </div>

                      </div>
                    </motion.div>
  </>
) : (
  <>
                    {/* COL 3: Logistics & Photos */}
                    <motion.div
                      className={`col-span-1 ${mobileEditSection === "items" ? "flex" : "hidden md:flex"} flex-col gap-1.5 bg-white p-2 rounded-xl border border-slate-200 shadow-sm xl:overflow-y-auto xl:pr-0.5 pb-2 min-w-0`}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.15, duration: 0.3 }}
                    >
                      {/* Job Photos Unified Section */}
                      <div className="bg-white p-2.5 rounded-lg border border-slate-200 shadow-sm space-y-3">
                        <div className="flex items-center gap-1.5 border-b border-slate-100 pb-2">
                          <Camera size={14} className="text-indigo-600" />
                          <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">Job Photos</span>
                        </div>
                        
                        <div className="grid grid-cols-2 gap-x-3 gap-y-4">
                          <div className="space-y-1.5">
                            <Label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Laundry Bags</Label>
                            <MultiImageUploader
                              ref={uploaderRef}
                              entityType="job"
                              entityId={editingJobId || Date.now().toString()}
                              subType="bags"
                              value={bagImageUrls}
                              onValueChange={setBagImageUrls}
                              maxFiles={5}
                              disableDelete={!canDeleteLaundryBags}
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Bill / Transfer</Label>
                            <MultiImageUploader
                              ref={billUploaderRef}
                              entityType="job"
                              entityId={editingJobId || Date.now().toString()}
                              subType="bills"
                              value={billImageUrls}
                              onValueChange={setBillImageUrls}
                              maxFiles={10}
                              disableDelete={!isAdmin}
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Pickup Proofs</Label>
                            <MultiImageUploader
                              ref={isAdmin ? pickupUploaderRef : undefined}
                              entityType="job"
                              entityId={editingJobId || Date.now().toString()}
                              subType="proofs"
                              value={pickupProofImageUrls}
                              onValueChange={isAdmin ? setPickupProofImageUrls : undefined}
                              maxFiles={isAdmin ? 5 : pickupProofImageUrls.length}
                              readOnly={!isAdmin}
                              disableDelete={!isAdmin}
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">Delivery Proofs</Label>
                            <MultiImageUploader
                              ref={isAdmin ? deliveryUploaderRef : undefined}
                              entityType="job"
                              entityId={editingJobId || Date.now().toString()}
                              subType="proofs"
                              value={deliveryProofImageUrls}
                              onValueChange={isAdmin ? setDeliveryProofImageUrls : undefined}
                              maxFiles={isAdmin ? 5 : deliveryProofImageUrls.length}
                              readOnly={!isAdmin}
                              disableDelete={!isAdmin}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Laundry Service Type & Speed */}
                      <div className="bg-white p-2 rounded-lg border border-slate-200 shadow-sm space-y-1.5">
                        <div className={`grid gap-2 ${serviceType === "other" ? "grid-cols-1" : "grid-cols-[1fr_80px]"}`}>
                          <div className="space-y-1">
                            <Label htmlFor="service-select" className="flex items-center gap-1.5 text-xs font-medium">
                              <ArrowDownUp size={14} className="text-purple-600" />
                              Laundry Service Type
                            </Label>
                            <select 
                              id="service-select"
                              className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs ring-offset-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
                              value={serviceType}
                              onChange={(e) => handleServiceOrSpeedChange(e.target.value, serviceSpeed, serviceWeight)}
                            >
                              <option value="" disabled>Select a service</option>
                              {washServices.map(s => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                              ))}
                              <option value="other">Other (Custom Price)</option>
                            </select>
                          </div>
                          {serviceType !== "other" && (
                            <div className="space-y-1">
                              <Label htmlFor="service-weight" className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                                Weight (kg)
                              </Label>
                              <Input 
                                id="service-weight"
                                type="number" 
                                min="2"
                                step="0.01"
                                className="h-8 text-xs text-center px-2"
                                value={serviceWeight || ""}
                                onChange={(e) => {
                                  const val = parseFloat(e.target.value);
                                  handleServiceOrSpeedChange(serviceType, serviceSpeed, isNaN(val) ? 0 : val);
                                }}
                                onBlur={() => {
                                  if (serviceWeight < 2) {
                                    handleServiceOrSpeedChange(serviceType, serviceSpeed, 2);
                                  }
                                }}
                              />
                            </div>
                          )}
                        </div>

                        <div className="space-y-1 pt-1 border-t border-slate-100">
                          <Label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">Clothing Types</Label>
                          <div className="grid grid-cols-2 gap-1">
                            {[
                              { id: 'other', label: 'Other (Specify)' },
                              { id: 'polo', label: 'Polo Shirt' },
                              { id: 'tshirt', label: 'T-Shirt' },
                              { id: 'pants', label: 'Pants' },
                              { id: 'dress', label: 'Dress' },
                              { id: 'bedsheet', label: 'Bedsheet' },
                            ].map(item => (
                              <div key={item.id} className="flex flex-col gap-1 col-span-1">
                                <div className="flex items-center gap-2">
                                  <Label className="flex items-center gap-2 cursor-pointer w-full text-xs text-slate-700">
                                    <input 
                                      type="checkbox" 
                                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-600 h-3.5 w-3.5 shrink-0"
                                      checked={clothingItems[item.id].selected}
                                      onChange={(e) => setClothingItems(prev => ({
                                        ...prev,
                                        [item.id]: { ...prev[item.id], selected: e.target.checked }
                                      }))}
                                    />
                                    <span className="truncate">{item.label}</span>
                                  </Label>
                                  {clothingItems[item.id].selected && (
                                    <Input 
                                      type="number" 
                                      min="1"
                                      className="w-12 h-6 text-xs text-center p-1 shrink-0"
                                      value={clothingItems[item.id].quantity}
                                      onChange={(e) => setClothingItems(prev => ({
                                        ...prev,
                                        [item.id]: { ...prev[item.id], quantity: Math.max(1, parseInt(e.target.value) || 1) }
                                      }))}
                                    />
                                  )}
                                </div>
                                {item.id === 'other' && clothingItems[item.id].selected && (
                                  <Input
                                    type="text"
                                    placeholder="Specify item..."
                                    className="h-6 text-xs px-2 w-full mt-0.5"
                                    value={otherClothingName}
                                    onChange={(e) => setOtherClothingName(e.target.value)}
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                        </div>




                      </div>
                      </motion.div>

                    {/* COL 4: Fulfillment & Summary */}
                    <motion.div
                      className={`col-span-1 ${mobileEditSection === "pay" ? "flex" : "hidden md:flex"} flex-col gap-2 xl:overflow-y-auto xl:pr-0.5 pb-2 min-w-0`}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.2, duration: 0.3 }}
                    >
                      {/* Summary Card */}
                      <div className="bg-slate-900 text-white rounded-xl p-3 shadow-md shrink-0">
                        {(canSeeStuck || canSeeTaxInvoice) && (
                          <div className="flex justify-between items-center pb-2 mb-2 border-b border-slate-700/50">
                            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Job Flags</span>
                            <div className="flex items-center gap-3">
                              {canSeeTaxInvoice && (
                                <Label className={`flex items-center gap-1.5 cursor-pointer select-none transition-colors ${isTaxInvoiceRequested ? 'text-amber-300 font-bold' : 'text-slate-400 hover:text-slate-300'}`}>
                                  <input 
                                    type="checkbox" 
                                    checked={isTaxInvoiceRequested} 
                                    onChange={(e) => setIsTaxInvoiceRequested(e.target.checked)} 
                                    className="rounded border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500 h-3.5 w-3.5 cursor-pointer"
                                  />
                                  <FileText size={12} className={isTaxInvoiceRequested ? "text-amber-400" : "text-slate-400"} />
                                  <span className="text-xs font-bold">Req Tax Inv</span>
                                </Label>
                              )}
                              {canSeeStuck && (
                                <Label className="flex items-center gap-1.5 cursor-pointer text-red-400 animate-in fade-in duration-200">
                                  <input 
                                    type="checkbox" 
                                    checked={isStuck} 
                                    onChange={(e) => setIsStuck(e.target.checked)} 
                                    className="rounded border-slate-600 bg-slate-800 text-red-500 focus:ring-red-500 h-3.5 w-3.5"
                                  />
                                  <span className="text-xs font-bold">Stuck</span>
                                </Label>
                              )}
                            </div>
                          </div>
                        )}
                        <div className="flex flex-col gap-1 mb-2 pb-2 border-b border-slate-700">
                          {isPickup && (
                            <div className="flex justify-between items-center text-xs">
                              <span className="text-slate-400">Pickup Dist.</span>
                              <span className="font-medium">{pickupDist} km (×2)</span>
                            </div>
                          )}
                          {isDelivery && (
                            <div className="flex justify-between items-center text-xs">
                              <span className="text-slate-400">Delivery Dist.</span>
                              <span className="font-medium">{deliveryDist} km</span>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-col mb-3">
                          <div className="flex justify-between items-center mb-1">
                            <Label className="text-xs font-medium text-slate-300">Laundry Price</Label>
                            <div className="relative w-24">
                              <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold">฿</span>
                              <Input 
                                type="number"
                                className="h-8 pl-6 pr-2 bg-slate-800 border-slate-600 text-white font-bold text-right text-sm"
                                value={laundryPrice || ""}
                                onChange={e => setLaundryPrice(parseFloat(e.target.value) || 0)}
                              />
                            </div>
                          </div>
                          <span className="text-[10px] text-indigo-300 font-medium">
                            {(() => {
                              if (serviceType === "other") return "Custom service: Enter price manually";
                              const baseService = services.find(s => s.id === serviceType);
                              if (!baseService) return "Please select a service";
                              let pricePerKg = baseService.price;
                              if (customerPriceListId) {
                                const customPl = priceLists.find(pl => pl.id === customerPriceListId);
                                if (customPl && customPl.servicePrices[serviceType] !== undefined) pricePerKg = customPl.servicePrices[serviceType];
                              } else {
                                const defaultPl = priceLists.find(pl => pl.isDefault);
                                if (defaultPl && defaultPl.servicePrices[serviceType] !== undefined) pricePerKg = defaultPl.servicePrices[serviceType];
                              }
                              const effWeight = Math.max(2, serviceWeight);
                              return `${baseService.name} ${serviceWeight} ${baseService.unit || 'kg'} (${pricePerKg}x${effWeight} = ${Math.ceil(pricePerKg * effWeight)}฿)`;
                            })()}
                          </span>
                          {serviceSpeed !== "standard" && (
                            <div className="flex justify-between items-center mt-2">
                              <span className="text-xs text-orange-300 font-medium">
                                {isExpressPriceIncludedForDialog()
                                  ? `⚡ ${serviceSpeed === "express_100" ? "Same-Day" : "Next-Day"} (รวมในราคาสินค้า NoName แล้ว)`
                                  : `Service Speed (${serviceSpeed === 'express_50' ? '+50%' : '+100%'})`}
                              </span>
                              <span className="text-sm font-bold text-orange-300">
                                ฿{(isExpressPriceIncludedForDialog() ? 0 : serviceSpeed === 'express_50' ? Math.ceil(laundryPrice * 0.5) : laundryPrice).toFixed(0)}
                              </span>
                            </div>
                          )}

                          {clothingItems.other.selected && !(isPosEnabled && dialogCart.length > 0) && (
                            <div className="flex justify-between items-center mt-2 pt-2 border-t border-slate-700/80 animate-in fade-in duration-200">
                              <Label className="text-xs font-medium text-amber-300 flex items-center gap-1">
                                Other Price ({otherClothingName.trim() || 'Specify'})
                              </Label>
                              <div className="relative w-24">
                                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold">฿</span>
                                <Input 
                                  type="number"
                                  className="h-8 pl-6 pr-2 bg-slate-800 border-amber-500/50 text-amber-300 font-bold text-right text-sm focus:border-amber-400"
                                  value={otherClothingPrice || ""}
                                  onChange={e => setOtherClothingPrice(parseFloat(e.target.value) || 0)}
                                  placeholder="0"
                                />
                              </div>
                            </div>
                          )}

                          <div className="space-y-0.5 pt-2 mt-2 border-t border-slate-700">
                            <Label className="flex items-center gap-1 text-[10px] font-medium text-slate-400 uppercase tracking-wider">Service Speed</Label>
                            <div className="flex items-center gap-2">
                              <Label className="flex items-center gap-1 cursor-pointer">
                                <input type="radio" checked={serviceSpeed === "standard"} onChange={() => handleServiceOrSpeedChange(serviceType, "standard", serviceWeight)} className="w-3 h-3 text-indigo-500 focus:ring-indigo-500 bg-slate-800 border-slate-600" />
                                <span className="text-[11px] text-slate-200">Standard</span>
                              </Label>
                              <Label className="flex items-center gap-1 cursor-pointer">
                                <input type="radio" checked={serviceSpeed === "express_50"} onChange={() => handleServiceOrSpeedChange(serviceType, "express_50", serviceWeight)} className="w-3 h-3 text-indigo-500 focus:ring-indigo-500 bg-slate-800 border-slate-600" />
                                <span className="text-[11px] text-slate-200">Exp 50%</span>
                              </Label>
                              <Label className="flex items-center gap-1 cursor-pointer">
                                <input type="radio" checked={serviceSpeed === "express_100"} onChange={() => handleServiceOrSpeedChange(serviceType, "express_100", serviceWeight)} className="w-3 h-3 text-indigo-500 focus:ring-indigo-500 bg-slate-800 border-slate-600" />
                                <span className="text-[11px] text-slate-200">Exp 100%</span>
                              </Label>
                            </div>
                          </div>

                          {isOtherClothingSelected && (
                            <div className="space-y-1 pt-2 border-t border-slate-700">
                              <Label className="text-[10px] font-bold text-amber-400 uppercase tracking-wider block">
                                {currentLanguage === "en" ? "Other Price (฿)" : "ราคาอื่นๆ (บาท)"}
                              </Label>
                              <div className="relative w-24">
                                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-bold">฿</span>
                                <Input 
                                  type="number"
                                  className="h-8 pl-6 pr-2 bg-slate-800 border-amber-500/50 text-amber-300 font-bold text-right text-sm focus:border-amber-400"
                                  value={otherClothingPrice || ""}
                                  onChange={e => setOtherClothingPrice(parseFloat(e.target.value) || 0)}
                                  placeholder="0"
                                />
                              </div>
                            </div>
                          )}

                          <div className="flex flex-col gap-2 pt-2 mt-2 border-t border-slate-700">
                            <div className="grid grid-cols-2 gap-2">
                              <div className="space-y-0.5">
                                <Label htmlFor="payment-channel" className="flex items-center gap-1 text-[10px] font-medium text-slate-400 uppercase tracking-wider">
                                  <CreditCard size={12} className="text-slate-500" />
                                  Payment Channel
                                </Label>
                                <select
                                  id="payment-channel"
                                  className="flex h-6 w-full rounded border border-slate-600 bg-slate-800 text-white px-1.5 py-0 text-[11px] focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none"
                                  value={paymentChannel}
                                  onChange={(e) => setPaymentChannel(e.target.value)}
                                >
                                  <option value="">Select Channel</option>
                                  {paymentChannel && !activePaymentChannels.some(c => c.name === paymentChannel) && (
                                    <option value={paymentChannel}>{paymentChannel}</option>
                                  )}
                                  {activePaymentChannels.map((c) => (
                                    <option key={c.id} value={c.name}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                                {editingJobId && !isPaidJob && !isCancelledJob && dialogTotal > 0 && (paymentChannel?.toLowerCase().includes("gateway") || paymentChannel?.toLowerCase().includes("beam")) && (
                                  <button
                                    type="button"
                                    disabled={isStartingBeamPayment}
                                    onClick={handleOpenBeamPaymentFromDialog}
                                    className="mt-1 w-full flex items-center justify-center gap-1 py-1 px-2 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[9.5px] cursor-pointer shadow-xs transition-colors disabled:opacity-50"
                                    title="สร้างลิงก์ / QR Code จ่ายเงินออนไลน์ผ่าน Beam"
                                  >
                                    <Zap size={11} className="fill-white" />
                                    <span>Beam Payment (฿{dialogTotal.toLocaleString()})</span>
                                  </button>
                                )}
                                {editingJobId && !isPaidJob && !isCancelledJob && dialogTotal > 0 && paymentChannel?.toLowerCase().includes("wise") && (
                                  <button
                                    type="button"
                                    onClick={handleOpenWisePaymentFromDialog}
                                    className="mt-1 w-full flex items-center justify-center gap-1.5 py-1 px-2 rounded bg-[#163300] hover:bg-[#204a00] text-[#9FE870] font-black text-[9.5px] cursor-pointer shadow-xs transition-colors border border-[#9FE870]/30"
                                    title="สร้างลิงก์ / QR Code จ่ายเงิน Wise และตรวจจับยอดเงินอัตโนมัติ"
                                  >
                                    <span className="w-3.5 h-3.5 rounded bg-[#9FE870] text-[#163300] flex items-center justify-center text-[8px] font-black">W</span>
                                    <span>Wise Payment (฿{dialogTotal.toLocaleString()})</span>
                                  </button>
                                )}
                              </div>

                              <div className="space-y-0.5">
                                <Label htmlFor="bill-no" className="flex items-center justify-between text-[10px] font-medium text-slate-400 uppercase tracking-wider">
                                  <span className="flex items-center gap-1">
                                    <CreditCard size={12} className="text-slate-500" />
                                    BILL NO.
                                  </span>
                                </Label>
                                <Input
                                  id="bill-no"
                                  value={billNo}
                                  onChange={(e) => setBillNo(e.target.value)}
                                  placeholder="Enter Bill No."
                                  className="h-6 w-full rounded border-slate-600 bg-slate-800 text-white px-1.5 py-0 text-[11px] font-bold focus-visible:ring-indigo-500"
                                />
                              </div>
                            </div>

                            <div className="space-y-0.5">
                              <Label className="flex items-center gap-1 text-[10px] font-medium text-slate-400 uppercase tracking-wider">
                                <CreditCard size={12} className="text-slate-500" />
                                Status
                              </Label>
                              <div className="flex items-center gap-2 h-6">
                                <Label className="flex items-center gap-1 cursor-pointer text-[11px]">
                                  <input 
                                    type="radio" 
                                    name="payment-status"
                                    checked={paymentMethod === 'unpaid'} 
                                    onChange={() => setPaymentMethod('unpaid')} 
                                    className="w-3 h-3 text-indigo-500 focus:ring-indigo-500 bg-slate-800 border-slate-600" 
                                  />
                                  <span className="font-medium text-slate-200">Unpaid</span>
                                </Label>
                                <Label className={`flex items-center gap-1 text-[11px] ${isCancelledJob ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}>
                                  <input 
                                    type="radio" 
                                    name="payment-status"
                                    disabled={isCancelledJob}
                                    checked={paymentMethod === 'paid'} 
                                    onChange={() => { if (!isCancelledJob) setPaymentMethod('paid'); }} 
                                    className="w-3 h-3 text-emerald-500 focus:ring-emerald-500 bg-slate-800 border-slate-600 disabled:cursor-not-allowed" 
                                  />
                                  <span className="font-medium text-emerald-400">Paid</span>
                                </Label>
                              </div>
                            </div>
                          </div>
                        </div>
                        
                        <div className="flex justify-between items-end mb-2">
                          <div className="flex flex-col gap-0.5">
                             <Label 
                               className={`flex items-center gap-1 ${isPaidJob ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                               title={isPaidJob ? "งานนี้ชำระเงินแล้ว ไม่สามารถแก้ไขค่าจัดส่งได้" : undefined}
                             >
                                <input 
                                  type="checkbox" 
                                  checked={isFreeDelivery} 
                                  disabled={isPaidJob}
                                  onChange={(e) => { 
                                    if (isPaidJob) return;
                                    setIsFreeDelivery(e.target.checked); 
                                    if (!e.target.checked) setEditingFeeLock(null); 
                                  }} 
                                  className="disabled:opacity-50 disabled:cursor-not-allowed"
                                />
                                <span className="text-xs text-slate-300">Free Delivery</span>
                              </Label>
                              <span className="text-[10px] text-slate-400 ml-5">Fee: {selectedVIPLabel ? '4' : '10'}฿/km</span>
                          </div>
                          <div className="text-right">
                            {isFreeDelivery && <span className="text-xs line-through text-slate-500 mr-1">฿{baseFee.toFixed(0)}</span>}
                            <span className={`text-sm font-bold ${isFreeDelivery ? 'text-emerald-400' : 'text-slate-300'}`}>฿{fee.toFixed(0)}</span>
                          </div>
                        </div>
                        
                        <div className="flex justify-between items-end border-t border-slate-700 pt-2">
                          <span className="text-xs font-bold text-slate-300 uppercase">Grand Total</span>
                          <span className="text-2xl font-black text-indigo-400">฿{(laundryPrice + (isExpressPriceIncludedForDialog() ? 0 : serviceSpeed === 'express_50' ? Math.ceil(laundryPrice * 0.5) : (serviceSpeed === 'express_100' ? laundryPrice : 0)) + fee).toFixed(0)}</span>
                        </div>

                        {(isPickup || isDelivery) && (() => {
                          const targetCustomer = selectedProfileCustomer || (activeJob ? findMatchingCustomer(customers, { customerId: activeJob.customerId, customerName: activeJob.customerName, customerPhone: activeJob.customerPhone }) : null);
                          const comm = calculateRiderCommission({
                            customer: targetCustomer,
                            isPickup,
                            pickupDist,
                            isDelivery,
                            deliveryDist,
                            systemSettings,
                            branchId: (currentShopConfig || activeShopConfig)?.id,
                            area: (currentShopConfig || activeShopConfig)?.area,
                            branchName: (currentShopConfig || activeShopConfig)?.name,
                            isVIP: Boolean(selectedVIPLabel),
                            isFreeDelivery,
                            isRewash: isRewashJob,
                            noRiderCommission,
                          });
                          const pVal = (isRewashJob || noRiderCommission)
                            ? 0
                            : ((editingJobId && activeJob && (activeJob.status === 'billing' || activeJob.status === 'delivery' || activeJob.status === 'completed') && (activeJob.pickupCommission ?? 0) > 0)
                              ? (activeJob.pickupCommission ?? 0)
                              : comm.pickupCommission);
                          const dVal = (isRewashJob || noRiderCommission)
                            ? 0
                            : ((editingJobId && activeJob && activeJob.status === 'completed' && (activeJob.deliveryCommission ?? 0) > 0)
                              ? (activeJob.deliveryCommission ?? 0)
                              : comm.deliveryCommission);
                          const totalComm = (isRewashJob || noRiderCommission) ? 0 : (comm.isCorporateRule ? (pVal + dVal) : (selectedVIPLabel || isFreeDelivery ? 0 : (pVal + dVal)));

                          return (
                            <div className="flex justify-between items-end mt-3 pt-3 border-t border-slate-700/50">
                              <div className="flex flex-col gap-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs text-amber-400 font-medium">Est. Rider Commission</span>
                                  {comm.isCorporateRule && !isRewashJob && !noRiderCommission && (
                                    <span className="text-[8.5px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1 py-0.2 rounded font-bold">
                                      🏢 Corporate
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] text-slate-500">{comm.ruleLabel}</span>
                                <Label className={`flex items-center gap-1.5 text-[10px] text-slate-300 ${isRewashJob ? "opacity-75 cursor-not-allowed" : "cursor-pointer"}`}>
                                  <input
                                    type="checkbox"
                                    disabled={isRewashJob}
                                    checked={Boolean(noRiderCommission || isRewashJob)}
                                    onChange={(e) => setNoRiderCommission(e.target.checked)}
                                    className="rounded border-slate-600 bg-slate-900 text-rose-500 focus:ring-rose-500 h-3 w-3 cursor-pointer"
                                  />
                                  <span>{currentLanguage === "en" ? "No Rider Commission (฿0)" : "งดคิดค่าคอมไรเดอร์ (฿0)"}</span>
                                </Label>
                              </div>
                              <div className="text-right">
                                <span className={`text-lg font-bold ${(isRewashJob || noRiderCommission) ? "text-rose-400" : "text-amber-400"}`}>
                                  ฿{totalComm.toFixed(0)}
                                </span>
                              </div>
                            </div>
                          );
                        })()}
                      </div>



                    </motion.div>
  </>
)}
                    {/* COL 5: Customer Live Chat (WhatsApp / LINE OA / Social Inbox) */}
                    {(modalLayoutCols === "5" || mobileEditSection === "chat") && (
                      <motion.div
                        className={`col-span-1 ${
                          modalLayoutCols === "5"
                            ? mobileEditSection === "chat"
                              ? "flex"
                              : "hidden md:flex"
                            : mobileEditSection === "chat"
                              ? "flex md:hidden"
                              : "hidden"
                        } flex-col min-w-0 min-h-[320px] h-[calc(100dvh-275px)] md:h-[520px] xl:h-full xl:min-h-0 overflow-hidden`}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.22, duration: 0.3 }}
                      >
                        <JobCustomerChatPanel
                          jobId={editingJobId || null}
                          jobDisplayId={editingJobId ? formatJobDisplayId(editingJobId) : null}
                          customerId={selectedProfileCustomer?.id || activeJob?.customerId || null}
                          customerName={customerName || selectedProfileCustomer?.name || activeJob?.customerName || null}
                          customerPhone={customerPhone || selectedProfileCustomer?.phone || activeJob?.customerPhone || null}
                          secondaryPhone={selectedProfileCustomer?.secondaryPhone || null}
                          lineUserId={dialogLineProfileId.trim() || selectedProfileCustomer?.lineId || (selectedProfileCustomer as any)?.lineUserId || null}
                          whatsappId={dialogWhatsappId.trim() || selectedProfileCustomer?.whatsappId || null}
                          branchId={activeShopConfig?.id || activeJob?.branchId || null}
                          branchName={activeShopConfig?.name || null}
                          totalAmount={dialogTotal}
                          billImageUrls={billImageUrls}
                        />
                      </motion.div>
                    )}
                  </div>
                  ) : (
                    <div className="h-full w-full bg-slate-50 rounded-xl border border-slate-200 overflow-hidden flex flex-col min-h-0">
                      {hasAccess("activity-logs") ? (
                        <AdminLogs jobId={editingJobId || undefined} />
                      ) : (
                        <div className="p-6 text-center text-slate-500 font-medium">Access Restricted</div>
                      )}
                    </div>
                  )}
                </div>
                
                {!showJobLogs && (
                  <DialogFooter className="mx-0 mb-0 mt-0 px-3 py-2.5 sm:px-5 sm:py-3.5 border-t border-slate-200/90 bg-slate-50/60 shrink-0">
                    <div className="flex flex-col w-full gap-2 sm:gap-2.5">
                      {saveError && !isSubmitting && (
                        <div className="w-full p-2.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2 text-xs animate-in fade-in">
                          <AlertCircle size={16} className="text-rose-600 mt-0.5 shrink-0" />
                          <div className="flex-1">
                            <p className="font-bold text-rose-700">บันทึกไม่สำเร็จ (Save Failed)</p>
                            <p className="text-rose-600 mt-0.5 text-[11px] leading-relaxed">{saveError}</p>
                          </div>
                          <Button 
                            type="button"
                            size="sm" 
                            variant="outline" 
                            className="border-rose-300 text-rose-700 hover:bg-rose-100 h-7 text-xs font-bold shrink-0 cursor-pointer rounded-lg"
                            onClick={() => { setSaveError(null); handleCreate(false); }}
                          >
                            ลองใหม่อีกครั้ง (Retry)
                          </Button>
                        </div>
                      )}
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3 w-full">
                        {/* Left: Complete Handover, Rewash, Unlock Paid & Refund Action Buttons */}
                        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto sm:overflow-visible flex-nowrap sm:flex-wrap w-full sm:w-auto pb-0.5 sm:pb-0 hide-scrollbar empty:hidden">
                          {editingJobId && activeJob && !isRewashOrNoChargeJob(activeJob) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => handleStartRewashFromJob(activeJob)}
                              className="h-8 sm:h-9.5 px-3 sm:px-3.5 text-xs font-bold gap-1.5 rounded-xl transition-all cursor-pointer shadow-2xs border border-cyan-400 bg-cyan-50 text-cyan-800 hover:bg-cyan-100 hover:text-cyan-900 shrink-0 whitespace-nowrap"
                              title="เปิดออเดอร์ใหม่สำหรับซักซ้ำ / เคลมฟรี (฿0 ไม่คิดค่าใช้จ่ายลูกค้า และไม่คิดค่าคอมไรเดอร์) โดยคัดลอกข้อมูลลูกค้าและรายการผ้าจากออเดอร์นี้"
                            >
                              <RotateCcw size={14} className="text-cyan-700" />
                              <span>{currentLanguage === "en" ? "Rewash / Re-process (฿0)" : "เปิดบิลซักซ้ำ / เคลมฟรี (฿0)"}</span>
                            </Button>
                          )}
                          {editingJobId && activeJob && activeJob.status !== 'cancel' && !isSplitDeliveryChildJob(activeJob) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => handleOpenSplitDelivery(activeJob)}
                              className="h-8 sm:h-9.5 px-3 sm:px-3.5 text-xs font-bold gap-1.5 rounded-xl transition-all cursor-pointer shadow-2xs border border-purple-400 bg-purple-50 text-purple-800 hover:bg-purple-100 hover:text-purple-900 shrink-0 whitespace-nowrap"
                              title="แยกส่งสินค้าบางชิ้นในรอบที่ 2 (เช่น เสื้อผ้าส่งวันนี้ รองเท้าส่งอีก 2-3 วันข้างหน้า) โดยเปิดออเดอร์จัดส่งรอบที่ 2 (฿0 Pre-paid) ให้อัตโนมัติ"
                            >
                              <Split size={14} className="text-purple-700" />
                              <span>{currentLanguage === "en" ? "Split Delivery" : "แยกจัดส่ง (Split Delivery)"}</span>
                            </Button>
                          )}
                          {editingJobId && activeJob?.status === 'delivery' && (isWalkIn && !isDelivery) && (() => {
                            const isPaid = isJobFullyPaid(activeJob);
                            return (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className={`h-8 sm:h-9.5 px-3 sm:px-4 text-xs font-bold gap-1.5 rounded-xl transition-all cursor-pointer shadow-2xs border shrink-0 whitespace-nowrap ${
                                  isPaid
                                    ? "border-emerald-500 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 hover:text-emerald-800"
                                    : "border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200"
                                }`}
                                onClick={async () => {
                                  if (!isPaid) {
                                    const breakdown = getJobPaymentBreakdown(activeJob);
                                    const remainingStr = breakdown.isPartial ? ` (คงเหลือ ฿${breakdown.remaining.toLocaleString()})` : '';
                                    toast.error(`ไม่สามารถปิดงานได้: Order #${formatJobDisplayId(editingJobId)} ยังไม่ได้ชำระเงิน${remainingStr} กรุณาบันทึกการชำระเงินก่อน`);
                                    return;
                                  }
                                  try {
                                    const actorDetails = user ? { actorId: user.id, actorName: user.name || user.email, actorRole: user.role } : undefined;
                                    await jobStore.completeJob(editingJobId, undefined, "delivery", actorDetails);
                                    toast.success(`Order #${formatJobDisplayId(editingJobId)}: Customer Picked Up (Completed)`);
                                    setDialogOpen(false);
                                    resetDialogForm();
                                  } catch (e: any) {
                                    toast.error(`ไม่สามารถปิดงานได้: ${e.message}`);
                                  }
                                }}
                                title={isPaid ? "Customer Picked Up - ลูกค้ามารับผ้าแล้ว และเปลี่ยนสถานะเป็น Completed" : "ยังไม่ได้ชำระเงิน - กรุณาบันทึกการชำระเงินก่อนส่งมอบผ้า"}
                              >
                                <CheckCircle2 size={14} className={isPaid ? "text-emerald-600" : "text-slate-400"} />
                                <span>Customer Picked Up</span>
                                {!isPaid && <span className="text-[10px] font-extrabold text-rose-600 ml-0.5">(ยังไม่ชำระ)</span>}
                              </Button>
                            );
                          })()}
                          {editingJobId && activeJob?.refundId && (
                            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 text-xs font-bold border border-rose-200 shrink-0 whitespace-nowrap">
                              <span className="w-2 h-2 rounded-full bg-rose-500" />
                              <span>บิลนี้ผ่านการ Refund & Reissue แล้ว</span>
                            </div>
                          )}
                        </div>

                        {/* Right: Cancel and Save Changes */}
                        <div className="flex items-center gap-2 sm:gap-2.5 w-full sm:w-auto sm:ml-auto">
                          <Button 
                            variant="outline" 
                            className="flex-1 sm:flex-none px-5 h-9.5 rounded-xl font-bold border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer" 
                            onClick={() => { setDialogOpen(false); resetDialogForm(); }} 
                            disabled={isSubmitting}
                          >
                            Cancel
                          </Button>
                          <Button 
                            className="flex-1 sm:flex-none px-6 h-9.5 rounded-xl font-extrabold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm disabled:opacity-70 disabled:cursor-not-allowed cursor-pointer" 
                            onClick={() => handleCreate(false)}
                            disabled={isSubmitting || isDetailLoading || !customerName || (isPickup && !pickupLoc) || (isDelivery && !deliveryLoc)}
                          >
                            {isSubmitting ? (
                              <>
                                <Loader2 size={16} className="animate-spin mr-2" />
                                Uploading & Saving...
                              </>
                            ) : isDetailLoading ? (
                              <>
                                <Loader2 size={16} className="animate-spin mr-2" />
                                Loading details...
                              </>
                            ) : (
                              editingJobId ? "Save Changes" : "Create Job"
                            )}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </DialogFooter>
                )}
                </DialogContent>
              </Dialog>
            )}

            {/* Split Delivery Modal */}
            <Dialog open={splitDeliveryModalOpen} onOpenChange={(open) => {
              if (!isSplittingDelivery) {
                setSplitDeliveryModalOpen(open);
              }
            }}>
              <DialogContent className="sm:max-w-lg w-[95vw] rounded-2xl p-0 overflow-hidden border border-slate-200 shadow-2xl bg-white max-h-[90vh] flex flex-col">
                <DialogHeader className="p-4 bg-gradient-to-r from-purple-700 to-indigo-700 text-white shrink-0">
                  <DialogTitle className="flex items-center gap-2 text-base font-bold text-white">
                    <Split size={18} />
                    <span>{currentLanguage === "en" ? "Split Delivery (Multiple Batches)" : "แยกจัดส่งสินค้าตามรอบ (Split Delivery)"}</span>
                  </DialogTitle>
                  <DialogDescription className="text-purple-100 text-xs mt-0.5">
                    {currentLanguage === "en"
                      ? "Select items or laundry bags to deliver in the 2nd batch. A linked ฿0 pre-paid order will be created automatically."
                      : "เลือกสินค้าหรือถุงผ้าที่ต้องการแยกส่งในรอบที่ 2 ระบบจะสร้างออเดอร์จัดส่งรอบ 2 ให้ที่ ฿0 (Pre-paid) ให้อัตโนมัติ"}
                  </DialogDescription>
                </DialogHeader>

                <div className="p-4 space-y-4 overflow-y-auto flex-1 text-xs">
                  {/* Customer & Address Quick Info */}
                  <div className="p-3 bg-purple-50/70 border border-purple-200/80 rounded-xl space-y-1">
                    <div className="flex items-center justify-between font-bold text-purple-900">
                      <span className="flex items-center gap-1.5">
                        <User size={13} className="text-purple-600" />
                        <span>{splitTargetJob?.customerName || customerName || "Customer"}</span>
                      </span>
                      <span className="font-mono text-[11px] text-purple-700">{splitTargetJob?.customerPhone || customerPhone}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 flex items-start gap-1">
                      <MapPin size={12} className="text-purple-500 mt-0.5 shrink-0" />
                      <span className="truncate">{splitTargetJob?.dropoffLocation || deliveryLoc || "Delivery Address"}</span>
                    </div>
                  </div>

                  {/* Items list with quantity steppers & Quick Presets */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between font-bold text-slate-700 flex-wrap gap-1">
                      <span>{currentLanguage === "en" ? "Select items or quantity to deliver in Batch 2:" : "เลือกสินค้า/จำนวนที่ต้องการแยกไปส่งในรอบที่ 2:"}</span>
                      <span className="text-[11px] text-purple-600 font-semibold">
                        {currentLanguage === "en"
                          ? `(Batch 1 remains in Order #${formatJobDisplayId(splitTargetJob?.id)})`
                          : `(รอบแรกยังคงอยู่ใน Order #${formatJobDisplayId(splitTargetJob?.id)})`}
                      </span>
                    </div>

                    {/* Quick Presets & Add Custom Item Buttons */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={handleSplitPreset50}
                        className="px-2 py-1 rounded-lg bg-purple-100 hover:bg-purple-200 text-purple-800 text-[10.5px] font-bold transition-colors cursor-pointer shadow-2xs"
                        title={currentLanguage === "en" ? "Split 50% of each item to Batch 2" : "แบ่ง 50% ของแต่ละรายการไปส่งในรอบที่ 2"}
                      >
                        ⚡ {currentLanguage === "en" ? "Split 50% (แบ่งครึ่ง)" : "แบ่ง 50% (Split Half)"}
                      </button>
                      <button
                        type="button"
                        onClick={handleSplitSelectAll}
                        className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10.5px] font-bold transition-colors cursor-pointer shadow-2xs"
                      >
                        📦 {currentLanguage === "en" ? "Select All (เลือกทั้งหมด)" : "เลือกทั้งหมด (Select All)"}
                      </button>
                      <button
                        type="button"
                        onClick={handleSplitResetAll}
                        className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-500 text-[10.5px] font-bold transition-colors cursor-pointer shadow-2xs"
                      >
                        🔄 {currentLanguage === "en" ? "Reset (ล้าง)" : "ล้าง (Reset)"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddCustomRow(!showAddCustomRow)}
                        className="ml-auto px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[10.5px] font-bold transition-colors cursor-pointer flex items-center gap-1 shadow-2xs"
                        title={currentLanguage === "en" ? "Add custom bag or item name (e.g. Wash & Fold Bag 2)" : "เพิ่มถุงผ้าหรือรายการระบุเอง เช่น ผ้าซักอบพับ ถุงที่ 2 (10 kg)"}
                      >
                        <Plus size={11} />
                        <span>{currentLanguage === "en" ? (showAddCustomRow ? "Close Custom Form" : "+ Add Custom Item / Bag") : (showAddCustomRow ? "ปิดฟอร์มเพิ่มเอง" : "+ เพิ่มถุงผ้า / รายการเอง")}</span>
                      </button>
                    </div>

                    {/* Add Custom Item Inline Form */}
                    {showAddCustomRow && (
                      <div className="p-2.5 bg-purple-50/90 border border-purple-200 rounded-xl space-y-2 animate-in fade-in">
                        <p className="text-[10px] font-bold text-purple-900">
                          {currentLanguage === "en"
                            ? "Specify item name or laundry bag to deliver in 2nd batch (e.g. Wash & Fold Bag 2, 2 Pairs Shoes):"
                            : "ระบุรายการหรือถุงผ้าที่จะแยกส่งในรอบที่ 2 (เช่น ผ้าซักอบพับ ถุงที่ 2, ผ้านวม 2 ผืน):"}
                        </p>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Input
                            placeholder={currentLanguage === "en" ? "e.g. Wash & Fold Bag 2 (10 kg)" : "เช่น ผ้าซักอบพับ ถุงที่ 2 (10 kg)"}
                            value={newCustomName}
                            onChange={(e) => setNewCustomName(e.target.value)}
                            className="text-xs h-8 flex-1 min-w-[150px] bg-white"
                          />
                          <Input
                            type="number"
                            min={1}
                            value={newCustomQty}
                            onChange={(e) => setNewCustomQty(Math.max(1, parseInt(e.target.value) || 1))}
                            className="text-xs h-8 w-16 bg-white"
                          />
                          <select
                            value={newCustomUnit}
                            onChange={(e) => setNewCustomUnit(e.target.value)}
                            className="h-8 text-xs bg-white border border-slate-200 rounded-lg px-2 outline-none"
                          >
                            <option value="ชิ้น">{currentLanguage === "en" ? "pcs (ชิ้น)" : "ชิ้น (pcs)"}</option>
                            <option value="ถุง">{currentLanguage === "en" ? "bag (ถุง)" : "ถุง (bag)"}</option>
                            <option value="กก.">{currentLanguage === "en" ? "kg (กก.)" : "กก. (kg)"}</option>
                            <option value="คู่">{currentLanguage === "en" ? "pair (คู่)" : "คู่ (pair)"}</option>
                            <option value="ชุด">{currentLanguage === "en" ? "set (ชุด)" : "ชุด (set)"}</option>
                          </select>
                          <Button
                            type="button"
                            size="sm"
                            className="h-8 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs"
                            onClick={() => {
                              if (!newCustomName.trim()) return;
                              setCustomSplitItems(prev => [
                                ...prev,
                                {
                                  id: `custom-${Date.now()}`,
                                  name: newCustomName.trim(),
                                  quantity: newCustomQty,
                                  unit: newCustomUnit,
                                }
                              ]);
                              setNewCustomName("");
                              setNewCustomQty(1);
                            }}
                          >
                            {currentLanguage === "en" ? "Add (เพิ่ม)" : "เพิ่ม (Add)"}
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Custom Added Items Badges */}
                    {customSplitItems.length > 0 && (
                      <div className="p-2 bg-purple-100/60 border border-purple-200 rounded-xl space-y-1">
                        <span className="text-[10px] font-bold text-purple-900 block">
                          {currentLanguage === "en" ? "Custom items added for Batch 2:" : "รายการเพิ่มเติมที่ระบุเอง (รอบ 2):"}
                        </span>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {customSplitItems.map((cit, idx) => (
                            <span key={cit.id || idx} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-purple-300 text-purple-900 font-bold text-[10.5px] shadow-2xs">
                              <span>{cit.name} x{cit.quantity} {cit.unit}</span>
                              <button
                                type="button"
                                onClick={() => setCustomSplitItems(prev => prev.filter((_, i) => i !== idx))}
                                className="text-rose-500 hover:text-rose-700 ml-1 cursor-pointer"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-56 overflow-y-auto bg-slate-50/40">
                      {(() => {
                        const items = Array.isArray(splitTargetJob?.items) && splitTargetJob.items.length > 0
                          ? splitTargetJob.items
                          : (splitTargetJob?.itemsJson ? (() => { try { return JSON.parse(splitTargetJob.itemsJson); } catch { return []; } })() : dialogCart);
                        
                        if (!items || items.length === 0) {
                          return (
                            <div className="p-4 text-center text-slate-500 space-y-1">
                              <p className="font-bold">
                                {currentLanguage === "en" ? "This order has no item breakdown (e.g. Wash & Fold by weight)" : "ออเดอร์นี้ไม่มีรายการแยกชิ้น (เช่น งานคิดเหมารวม / ซักอบพับ)"}
                              </p>
                              <p className="text-[11px] text-slate-400">
                                {currentLanguage === "en"
                                  ? 'Click "+ Add Custom Item / Bag" above to specify what will be delivered in Batch 2.'
                                  : 'ท่านสามารถกดปุ่ม "+ เพิ่มถุงผ้า / รายการเอง" ด้านบน เพื่อระบุถุงหรือรายการที่ต้องการแยกส่งได้เลย'}
                              </p>
                            </div>
                          );
                        }

                        return items.map((it: any, idx: number) => {
                          const k = String(it.id || it.serviceId || it.name || `item-${idx}`);
                          const totalQty = Number(it.quantity) || 1;
                          const splitQty = splitItemSelections[k] || 0;
                          const remainQty = Math.max(0, totalQty - splitQty);
                          const isSelected = splitQty > 0;
                          const itemUnit = it.unit || (currentLanguage === "en" ? "pcs" : "ชิ้น");

                          return (
                            <div key={k} className={`p-2.5 flex items-center justify-between gap-3 transition-colors ${isSelected ? "bg-purple-50/80 border-l-4 border-l-purple-600" : "hover:bg-white"}`}>
                              <div className="flex-1 min-w-0">
                                <p className="font-bold text-slate-800 text-xs truncate">{it.name || "Item"}</p>
                                <p className="text-[10px] text-slate-500">
                                  {currentLanguage === "en" ? `Total in bill: ${totalQty} ${itemUnit}` : `ทั้งหมดในบิล: ${totalQty} ${itemUnit}`}
                                  {isSelected && (
                                    <span className="ml-2 font-bold text-purple-700">
                                      {currentLanguage === "en"
                                        ? `(Batch 1: ${remainQty} ${itemUnit} • Batch 2: ${splitQty} ${itemUnit})`
                                        : `(รอบ 1 ส่ง ${remainQty} ${itemUnit} • รอบ 2 ส่ง ${splitQty} ${itemUnit})`}
                                    </span>
                                  )}
                                </p>
                              </div>

                              {/* Quantity Stepper */}
                              <div className="flex items-center gap-1.5 shrink-0 bg-white border border-slate-200 rounded-lg p-0.5 shadow-2xs">
                                <button
                                  type="button"
                                  disabled={splitQty <= 0}
                                  onClick={() => setSplitItemSelections(prev => ({ ...prev, [k]: Math.max(0, (prev[k] || 0) - 1) }))}
                                  className="w-6 h-6 rounded flex items-center justify-center font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  -
                                </button>
                                <span className={`w-8 text-center font-mono font-bold text-xs ${isSelected ? "text-purple-700" : "text-slate-400"}`}>
                                  {splitQty}
                                </span>
                                <button
                                  type="button"
                                  disabled={splitQty >= totalQty}
                                  onClick={() => setSplitItemSelections(prev => ({ ...prev, [k]: Math.min(totalQty, (prev[k] || 0) + 1) }))}
                                  className="w-6 h-6 rounded flex items-center justify-center font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>

                    {/* Live Two-Batch Comparison Card */}
                    <div className="grid grid-cols-2 gap-2 p-2.5 bg-slate-100/90 rounded-xl border border-slate-200">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1 text-[11px] font-bold text-slate-700">
                          <Package size={12} className="text-slate-500" />
                          <span>{currentLanguage === "en" ? "Batch 1 (Original Order)" : "รอบที่ 1 (บิลเดิม)"}</span>
                        </div>
                        <p className="text-[10px] text-slate-600 line-clamp-2">
                          {(() => {
                            const items = Array.isArray(splitTargetJob?.items) && splitTargetJob.items.length > 0
                              ? splitTargetJob.items
                              : (splitTargetJob?.itemsJson ? (() => { try { return JSON.parse(splitTargetJob.itemsJson); } catch { return []; } })() : dialogCart);
                            const remainings = items
                              .map((it: any, idx: number) => {
                                const k = String(it.id || it.serviceId || it.name || `item-${idx}`);
                                const totalQty = Number(it.quantity) || 1;
                                const splitQty = splitItemSelections[k] || 0;
                                const rem = totalQty - splitQty;
                                const itemUnit = it.unit || (currentLanguage === "en" ? "pcs" : "ชิ้น");
                                return rem > 0 ? `${it.name} x${rem} ${itemUnit}` : null;
                              })
                              .filter(Boolean);
                            return remainings.length > 0 ? remainings.join(", ") : (currentLanguage === "en" ? "(All items moved to Batch 2)" : "(ส่งรอบที่ 2 ทั้งหมด)");
                          })()}
                        </p>
                        <p className="text-[9.5px] text-emerald-700 font-bold">
                          {currentLanguage === "en" ? "✓ Original bill payment remains 100% intact" : "✓ ยอดขายบิลเดิมยังอยู่ครบ 100%"}
                        </p>
                      </div>
                      <div className="space-y-1 border-l border-slate-200 pl-2">
                        <div className="flex items-center gap-1 text-[11px] font-bold text-purple-700">
                          <Truck size={12} className="text-purple-600" />
                          <span>{currentLanguage === "en" ? "Batch 2 (New Order)" : "รอบที่ 2 (บิลใหม่)"}</span>
                        </div>
                        <p className="text-[10px] text-purple-900 font-bold line-clamp-2">
                          {(() => {
                            const items = Array.isArray(splitTargetJob?.items) && splitTargetJob.items.length > 0
                              ? splitTargetJob.items
                              : (splitTargetJob?.itemsJson ? (() => { try { return JSON.parse(splitTargetJob.itemsJson); } catch { return []; } })() : dialogCart);
                            const splitItemsSummary = items
                              .map((it: any, idx: number) => {
                                const k = String(it.id || it.serviceId || it.name || `item-${idx}`);
                                const splitQty = splitItemSelections[k] || 0;
                                const itemUnit = it.unit || (currentLanguage === "en" ? "pcs" : "ชิ้น");
                                return splitQty > 0 ? `${it.name} x${splitQty} ${itemUnit}` : null;
                              })
                              .filter(Boolean);
                            customSplitItems.forEach(cit => {
                              splitItemsSummary.push(`${cit.name} x${cit.quantity} ${cit.unit}`);
                            });
                            return splitItemsSummary.length > 0 ? splitItemsSummary.join(", ") : (currentLanguage === "en" ? "No items selected yet" : "ยังไม่ได้เลือกรายการ");
                          })()}
                        </p>
                        <p className="text-[9.5px] text-purple-600 font-bold">
                          {currentLanguage === "en" ? "✓ New order ฿0 (Pre-paid)" : "✓ บิลใหม่ ฿0 (Pre-paid)"}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Scheduling & Rider Settings for Round 2 */}
                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    <div className="grid grid-cols-2 gap-3">
                      {/* Delivery Scheduled Time */}
                      <div className="space-y-1">
                        <Label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block">
                          {currentLanguage === "en" ? "Batch 2 Delivery Date & Time (วัน-เวลาจัดส่งรอบที่ 2)" : "วัน-เวลาจัดส่งรอบที่ 2 (DELIVERY DATE & TIME)"}
                        </Label>
                        <Input
                          type="datetime-local"
                          value={splitScheduledTime}
                          onChange={(e) => setSplitScheduledTime(e.target.value)}
                          className="text-xs h-9 bg-white"
                        />
                      </div>

                      {/* Rider Assignment */}
                      <div className="space-y-1">
                        <Label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block">
                          {currentLanguage === "en" ? "Batch 2 Delivery Rider (ไรเดอร์จัดส่งรอบที่ 2)" : "ไรเดอร์จัดส่งรอบที่ 2 (DELIVERY RIDER)"}
                        </Label>
                        <select
                          value={splitRiderId}
                          onChange={(e) => setSplitRiderId(e.target.value)}
                          className="flex h-9 w-full rounded-xl border border-slate-200 bg-white px-2 text-xs outline-none focus:ring-1 focus:ring-purple-500"
                        >
                          <option value="">{currentLanguage === "en" ? "Assign Later (ยังไม่ระบุไรเดอร์)" : "ยังไม่ระบุไรเดอร์ (Assign Later)"}</option>
                          {riders.filter((r: any) => r.isActive !== false || (splitRiderId && r.id === splitRiderId)).map((r: any) => (
                            <option key={r.id} value={r.id}>
                              {r.name || r.phone}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Rider Commission Toggle */}
                    <div className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                      <div className="space-y-0.5">
                        <span className="font-bold text-slate-700 text-xs block">
                          {currentLanguage === "en" ? "Batch 2 Rider Commission (ค่าคอมไรเดอร์)" : "ค่าคอมมิชชั่นไรเดอร์รอบที่ 2 (Rider Commission)"}
                        </span>
                        <span className="text-[10px] text-slate-500 block">
                          {splitGiveCommission 
                            ? (currentLanguage === "en" ? "Standard distance-based commission (คำนวณตามระยะทางปกติ)" : "คำนวณค่าคอมจัดส่งตามระยะทางปกติ")
                            : (currentLanguage === "en" ? "No Rider Commission (฿0 งดค่าคอม)" : "ไม่คิดค่าคอมมิชชั่น (฿0 No Rider Comm)")}
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={splitGiveCommission}
                        onChange={(e) => setSplitGiveCommission(e.target.checked)}
                        className="w-4 h-4 accent-purple-600 cursor-pointer rounded"
                      />
                    </div>

                    {/* Note */}
                    <div className="space-y-1">
                      <Label className="text-[10px] font-bold text-slate-600 uppercase tracking-wider block">
                        {currentLanguage === "en" ? "Additional Note for Batch 2 (หมายเหตุเพิ่มเติม)" : "หมายเหตุเพิ่มเติมสำหรับรอบที่ 2 (OPTIONAL NOTE)"}
                      </Label>
                      <Input
                        value={splitNotes}
                        onChange={(e) => setSplitNotes(e.target.value)}
                        placeholder={currentLanguage === "en" ? "e.g. Shoes ready Wednesday, leave at lobby" : "เช่น รองเท้าพร้อมส่งวันพุธ, ส่งห้องนิติ"}
                        className="text-xs h-8 bg-white"
                      />
                    </div>
                  </div>
                </div>

                <DialogFooter className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSplitDeliveryModalOpen(false)}
                    disabled={isSplittingDelivery}
                    className="text-xs font-bold rounded-xl cursor-pointer"
                  >
                    {currentLanguage === "en" ? "Cancel (ยกเลิก)" : "ยกเลิก (Cancel)"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={isSplittingDelivery || (Object.values(splitItemSelections).reduce((a, b) => a + b, 0) === 0 && customSplitItems.length === 0)}
                    onClick={handleConfirmSplitDelivery}
                    className="bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSplittingDelivery ? (
                      <>
                        <Loader2 size={13} className="animate-spin mr-1.5" />
                        <span>{currentLanguage === "en" ? "Creating Split Delivery..." : "กำลังแยกออเดอร์..."}</span>
                      </>
                    ) : (
                      <>
                        <Split size={13} className="mr-1.5" />
                        <span>{currentLanguage === "en" ? "Confirm Split Delivery (Create Batch 2)" : "ยืนยันแยกส่ง (Create 2nd Delivery)"}</span>
                      </>
                    )}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* Wallet Approval Reject Reason Dialog */}
            <Dialog open={walletRejectModalOpen} onOpenChange={(open) => {
              if (!isWalletActionProcessing) {
                setWalletRejectModalOpen(open);
                if (!open) setWalletRejectReason("");
              }
            }}>
              <DialogContent className="sm:max-w-md w-[95vw] rounded-2xl p-0 overflow-hidden border border-slate-200 shadow-2xl bg-white">
                <DialogHeader className="p-4 bg-rose-600 text-white">
                  <DialogTitle className="flex items-center gap-2 text-base font-bold text-white">
                    <AlertCircle size={18} />
                    <span>ระบุเหตุผลการปฏิเสธ (Reject Wallet Transaction)</span>
                  </DialogTitle>
                </DialogHeader>
                <div className="p-4 space-y-3">
                  <p className="text-xs text-slate-600">
                    กรุณาระบุเหตุผลการปฏิเสธรายการ เพื่อแจ้งเตือนและบันทึกประวัติ Task ติดตามงาน:
                  </p>
                  <Input
                    value={walletRejectReason}
                    onChange={(e) => setWalletRejectReason(e.target.value)}
                    placeholder="เช่น สลิปไม่ตรง, ยอดเงินผิด, ตะกร้าสินค้าไม่ถูกต้อง"
                    className="text-xs h-9"
                    autoFocus
                  />
                </div>
                <DialogFooter className="p-3 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setWalletRejectModalOpen(false);
                      setWalletRejectReason("");
                    }}
                    disabled={isWalletActionProcessing}
                    className="text-xs font-bold rounded-xl cursor-pointer"
                  >
                    ยกเลิก
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer"
                    onClick={handleConfirmWalletReject}
                    disabled={!walletRejectReason.trim() || isWalletActionProcessing}
                  >
                    {isWalletActionProcessing ? (
                      <>
                        <Loader2 size={13} className="animate-spin mr-1" />
                        <span>กำลังบันทึก...</span>
                      </>
                    ) : (
                      <>
                        <X size={13} className="mr-1" />
                        <span>ยืนยัน Reject</span>
                      </>
                    )}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* Unlock Paid Confirmation Dialog */}
            <Dialog open={unlockPaidDialogOpen} onOpenChange={(open) => {
              if (!isUnlockingPaid) {
                setUnlockPaidDialogOpen(open);
                if (!open) setUnlockPaidReason("");
              }
            }}>
              <DialogContent className="sm:max-w-md w-[95vw] rounded-2xl p-0 overflow-hidden border border-slate-200 shadow-2xl bg-white">
                <DialogHeader className="p-4 bg-amber-500 text-white">
                  <DialogTitle className="flex items-center gap-2 text-base font-bold text-white">
                    <LockOpen size={18} />
                    <span>ยืนยันการปลดล็อคการชำระเงิน (Unlock Paid)</span>
                  </DialogTitle>
                </DialogHeader>

                <div className="p-5 space-y-4 text-xs">
                  {/* Warning message */}
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 leading-relaxed space-y-1">
                    <div className="font-bold flex items-center gap-1.5 text-amber-800">
                      <AlertTriangle size={14} className="text-amber-600 shrink-0" />
                      <span>ข้อควรทราบในการ Unlock:</span>
                    </div>
                    <ul className="list-disc list-inside space-y-0.5 text-[11px] text-amber-800/90 pl-1">
                      <li>ประวัติการชำระเงินเดิมทั้งหมดจะถูกลบออก เพื่อให้คิดเงินและชำระใหม่เต็มยอด</li>
                      <li>ตะกร้าสินค้าและราคาจะปลดล็อคทันที สามารถเพิ่ม/ลดผ้าและแก้ไขราคาได้</li>
                    </ul>
                  </div>

                  {/* Summary of payments to be cleared */}
                  {(() => {
                    let payments: any[] = [];
                    if (activeJob?.adminNotesJson) {
                      try {
                        const parsed = JSON.parse(activeJob.adminNotesJson);
                        payments = Array.isArray(parsed.payments) ? parsed.payments : [];
                      } catch {}
                    }
                    const totalPaid = payments.length > 0 
                      ? payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
                      : (activeJob?.totalAmount || 0);

                    const walletAmount = payments
                      .filter(p => Boolean(selectedProfileCustomer?.isMember) && !(p.channel || "").toLowerCase().includes("hq") && ((p.method || "").toLowerCase() === "credit" || (p.channel || "").toLowerCase().includes("member") || (p.channel || "").toLowerCase().includes("wallet")))
                      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

                    const cashAmount = payments
                      .filter(p => (p.method || "").toLowerCase() === "cash")
                      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

                    return (
                      <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1.5">
                        <div className="flex justify-between items-center font-bold text-slate-800">
                          <span>ยอดชำระเดิมที่จะถูกล้าง:</span>
                          <span className="font-mono text-sm text-slate-900">฿{totalPaid.toLocaleString()}</span>
                        </div>
                        {walletAmount > 0 && (
                          <div className="flex justify-between items-center text-[11px] text-emerald-700 font-semibold bg-emerald-50 px-2 py-1 rounded">
                            <span>• คืนเงินเข้า Wallet ลูกค้าทันที:</span>
                            <span>+฿{walletAmount.toLocaleString()}</span>
                          </div>
                        )}
                        {cashAmount > 0 && (
                          <div className="flex justify-between items-center text-[11px] text-blue-700 font-semibold bg-blue-50 px-2 py-1 rounded">
                            <span>• ปรับลดยอดเงินสดในกะ (Shift):</span>
                            <span>-฿{cashAmount.toLocaleString()}</span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Mandatory Reason Input */}
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-700 flex items-center gap-1">
                      <span>ระบุเหตุผลในการ Unlock</span>
                      <span className="text-rose-500">*</span>
                    </label>
                    <Input
                      value={unlockPaidReason}
                      onChange={(e) => setUnlockPaidReason(e.target.value)}
                      placeholder="เช่น ลูกค้าเพิ่มผ้า 2 ชิ้น / แก้ไขยอดเงินผิด / คิดราคาผิด"
                      className="text-xs h-9"
                      autoFocus
                    />
                  </div>
                </div>

                <DialogFooter className="p-3 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setUnlockPaidDialogOpen(false);
                      setUnlockPaidReason("");
                    }}
                    disabled={isUnlockingPaid}
                    className="text-xs font-bold rounded-xl cursor-pointer"
                  >
                    ยกเลิก
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer gap-1"
                    onClick={handleUnlockPaid}
                    disabled={!unlockPaidReason.trim() || isUnlockingPaid}
                  >
                    {isUnlockingPaid ? (
                      <>
                        <Loader2 size={13} className="animate-spin mr-1" />
                        <span>กำลังปลดล็อค...</span>
                      </>
                    ) : (
                      <>
                        <LockOpen size={13} className="mr-1" />
                        <span>ยืนยัน Unlock</span>
                      </>
                    )}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* Admin Note Logs Expanded Dialog */}
            <Dialog open={noteLogsModalOpen} onOpenChange={setNoteLogsModalOpen}>
              <DialogContent
                onPaste={handlePasteAdminNoteImage}
                className="sm:max-w-lg w-[95vw] rounded-2xl mx-auto p-0 bg-white border-none shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
              >
                <DialogHeader className="p-4 bg-indigo-600 border-b border-indigo-700 sticky top-0 shrink-0 text-white">
                  <div>
                    <DialogTitle className="text-base font-bold flex items-center gap-2">
                      <MessageSquare size={18} />
                      Admin Note Logs
                    </DialogTitle>
                    <p className="text-[10px] text-indigo-200 uppercase tracking-wider mt-0.5">Job ID: {editingJobId}</p>
                  </div>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50 flex flex-col min-h-0">
                  {adminLogs.length > 0 ? (
                    <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 p-1 text-slate-700">
                      {adminLogs.map((log, i) => (
                        <div key={log.id || i} className="group relative p-3 rounded-xl bg-white border border-slate-200 shadow-sm pr-8">
                          <div className="flex justify-between items-center mb-1">
                            <span className={`font-bold text-xs uppercase ${log.userId === 'system' ? 'text-indigo-600' : 'text-slate-700'}`}>
                              {log.userName || (log as any).createdBy || "System"}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] text-slate-400">
                                {format(new Date(log.timestamp || (log as any).createdAt), "MMM d, yyyy HH:mm")}
                              </span>
                              {log.isNew && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteAdminLog(log.id!);
                                  }}
                                  className="text-slate-400 hover:text-rose-500 rounded p-1 transition-colors"
                                  title="Delete note"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap">{log.text}</p>
                          {log.imageUrls && log.imageUrls.length > 0 && (
                            <div className="flex flex-wrap gap-2 mt-2">
                              {log.imageUrls.map((url, idx) => (
                                <div 
                                  key={idx} 
                                  className="relative w-16 h-16 rounded-lg border border-slate-200 overflow-hidden cursor-pointer bg-slate-100 shadow-sm"
                                  onClick={() => setPreviewAdminNoteImage(url)}
                                  title="Click to view full image"
                                >
                                  <img src={url} alt={`Attachment ${idx}`} className="w-full h-full object-cover hover:scale-105 transition-transform" />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                      <div ref={expandedLogsEndRef} />
                    </div>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center text-slate-400 space-y-2 py-12">
                      <MessageSquare size={48} className="text-slate-300" />
                      <p className="text-sm font-medium">No notes yet</p>
                    </div>
                  )}
                </div>

                <div className="p-3 bg-white border-t border-slate-200 shrink-0 flex flex-col gap-1.5">
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className={`h-9 px-2.5 rounded-lg border ${showNoteUploader ? 'bg-indigo-50 border-indigo-300 text-indigo-600' : 'bg-white border-slate-200 text-slate-500'}`}
                      onClick={() => setShowNoteUploader(prev => !prev)}
                      disabled={isUploadingNote}
                      title="Attach images"
                    >
                      <Paperclip size={16} />
                    </Button>
                    <Input
                      ref={expandedNoteInputRef}
                      placeholder="Type a note or paste image (Ctrl+V) & press Enter..."
                      value={adminNoteInput}
                      onChange={(e) => setAdminNoteInput(e.target.value)}
                      onPaste={handlePasteAdminNoteImage}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSendAdminLog();
                        }
                      }}
                      disabled={isUploadingNote}
                      className="h-9 text-sm bg-white flex-1 rounded-lg"
                    />
                    <Button 
                      type="button" 
                      size="sm" 
                      disabled={isUploadingNote}
                      className="h-9 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg"
                      onClick={handleSendAdminLog}
                    >
                      {isUploadingNote ? (
                        <Loader2 className="animate-spin" size={16} />
                      ) : (
                        <Plus size={16} />
                      )}
                      <span className="ml-1">Send</span>
                    </Button>
                  </div>
                  {noteLogsModalOpen && (
                    <div className={showNoteUploader ? "border border-slate-200 bg-white p-2 rounded-lg shadow-sm mt-1 max-h-[160px] overflow-y-auto" : "hidden"}>
                      <MultiImageUploader
                        ref={noteUploaderRef}
                        entityType="job"
                        entityId={editingJobId || "temp-note"}
                        subType="proofs"
                        maxFiles={3}
                      />
                    </div>
                  )}
                </div>
              </DialogContent>
            </Dialog>

            {/* Admin Note Image Lightbox/Preview Modal */}
            {previewAdminNoteImage && (
              <Dialog open={!!previewAdminNoteImage} onOpenChange={(open) => !open && setPreviewAdminNoteImage(null)}>
                <DialogContent className="sm:max-w-3xl w-[95vw] rounded-2xl mx-auto p-0 bg-black/95 border-none shadow-2xl overflow-hidden flex flex-col items-center justify-center h-[70vh] sm:h-[80vh] z-[99999]">
                  <button 
                    className="absolute top-4 right-4 sm:top-6 sm:right-6 text-white hover:text-red-400 bg-black/40 hover:bg-black/60 rounded-full p-2 transition-colors z-10"
                    onClick={() => setPreviewAdminNoteImage(null)}
                  >
                    <X size={24} />
                  </button>
                  <img src={previewAdminNoteImage} className="max-w-full max-h-[80vh] object-contain rounded-xl" alt="Enlarged Note Image" />
                </DialogContent>
              </Dialog>
            )}
            </div>
          </header>

          {/* Persistent Offline / Reconnecting Alert Banner */}
          {realtimeState.connectionStatus === 'disconnected' && (
            <div className="bg-rose-500 text-white px-4 py-2 text-sm font-semibold flex items-center justify-between shadow-xs shrink-0 z-30">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-white animate-ping" />
                <span>⚠️ สัญญาณขาดการเชื่อมต่อ (Offline) — หน้าจอกำลังแสดงข้อมูลแคช การแก้ไขจะไม่ถูกบันทึกจนกว่าจะเชื่อมต่อสำเร็จ</span>
              </div>
              <button
                type="button"
                onClick={() => api.reconcileDelta().catch(() => {})}
                className="px-3 py-1 bg-white text-rose-700 rounded text-xs font-bold hover:bg-rose-50 transition cursor-pointer"
              >
                เชื่อมต่อใหม่ (Reconnect)
              </button>
            </div>
          )}
          {realtimeState.connectionStatus === 'reconnecting' && (
            <div className="bg-amber-500 text-slate-950 px-4 py-2 text-sm font-semibold flex items-center justify-between shadow-xs shrink-0 z-30">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-950 animate-pulse" />
                <span>🔄 กำลังเชื่อมต่อระบบอัปเดตแบบเรียลไทม์ใหม่ (Reconnecting...) กรุณารอสักครู่</span>
              </div>
            </div>
          )}

          {/* Dynamic Content Views */}
          {activeTab === "dashboard" && hasAccess("dashboard") && <AdminDashboard jobs={jobs} />}
          {activeTab === "jobs" && hasAccess("jobs") && (
            <AdminAllJobs 
              jobs={jobs} 
              onEditJob={stableHandleEditFullJob} 
              onCreateJob={stableHandleCreateNewJob} 
              onTopUp={stableHandleTopUp}
              onSplitDelivery={stableHandleOpenSplitDelivery}
              savingJobIds={savingJobIds} 
              isEditJobDialogOpen={dialogOpen}
            />
          )}
          {activeTab === "dispatch" && hasAccess("dispatch") && <AdminDispatch onEditJob={user?.role === "rider" ? undefined : stableHandleEditFullJob} />}
          {activeTab === "riders" && hasAccess("riders") && <AdminRiders />}
          {activeTab === "map" && hasAccess("map") && <AdminLiveMap />}
          {activeTab === "pos" && hasAccess("pos") && <AdminPOS />}
          {activeTab === "services" && hasAccess("services") && <AdminServiceMenu />}
          {activeTab === "price-lists" && (hasAccess("settings") || hasAccess("services")) && <AdminPriceLists />}
          {activeTab === "customers" && hasAccess("customers") && (
            <AdminCRM 
              onTopUp={stableHandleTopUp} 
              onViewJob={stableHandleEditFullJob}
            />
          )}
          {activeTab === "calculator" && hasAccess("calculator") && (
            <AdminFeeCalculator 
              onNavigateToPois={stableHandleNavigateToPois} 
              onCreateOrder={stableHandleCreateOrderFromCalculator}
            />
          )}
          {activeTab === "pois" && hasAccess("pois") && (
            <AdminPoiManager 
              onBack={stableHandleNavigateToCalculator} 
              initialSubTab={((typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("subtab") : "duplicates") as any) || "duplicates"}
            />
          )}
          {activeTab === "settings" && hasAccess("settings") && <AdminSettings onOpenPriceLists={() => handleTabChange("price-lists")} />}
          {activeTab === "remote-desk" && hasAccess("remote-desk") && <AdminRemoteDesk />}
          {activeTab === "users" && hasAccess("users") && <AdminUsers />}
          {activeTab === "activity-logs" && hasAccess("activity-logs") && <AdminLogs />}
          {activeTab === "reports" && hasAccess("reports") && <AdminReports onViewJob={stableHandleEditFullJob} currentUser={user} />}
          {activeTab === "petty-cash" && hasAccess("petty-cash") && <AdminPettyCash currentUser={user} />}
          {activeTab === "reconciliation" && hasAccess("reconciliation") && (
            <AdminReconciliation
              shops={shopLocations}
              onOpenJobById={(jobId) => {
                const found = jobs.find((j) => j.id === jobId);
                if (found) {
                  stableHandleEditFullJob(found);
                } else {
                  handleTabChange("jobs");
                  toast.info(`Switched to All Jobs — search #${jobId} to inspect.`);
                }
              }}
            />
          )}
          {activeTab === "building-report" && hasAccess("building-report") && <AdminBuildingReport onViewJob={stableHandleEditFullJob} />}
          {activeTab === "hotels" && (canAccessAiBrain || user?.department === "accounting_cso" || hasAccess("settings") || hasAccess("customers")) && <AdminHotels />}
          {activeTab === "marketing" && hasAccess("marketing") && <AdminMarketing onViewJob={stableHandleEditFullJob} />}
          {activeTab === "top-spenders" && hasAccess("top-spenders") && <AdminTopSpenders onViewJob={stableHandleEditFullJob} />}

          {activeTab === "tasks" && hasAccess("tasks") && <AdminTasks />}
          {activeTab === "ai-brain" && canAccessAiBrain && <AdminAiBrain />}

          {activeTab === "item-check" && user?.role !== "rider" && (
            systemSettings.enableItemCountQc !== "false" ? (
              <AdminLaundryChecklistBoard
                jobs={jobs}
                shops={shopLocations}
                actorName={user?.name || user?.email?.split("@")[0] || "Staff"}
                defaultBranchId={user?.branchId}
                onOpenOrderDialog={stableHandleEditFullJob}
              />
            ) : (
              <div className="p-8 max-w-xl mx-auto mt-10 bg-white rounded-3xl border border-slate-200 text-center space-y-3 shadow-xs">
                <ClipboardCheck size={40} className="mx-auto text-slate-300" />
                <h3 className="text-base font-black text-slate-900">
                  Item Count &amp; Department QC is Deactivated
                </h3>
                <p className="text-xs text-slate-500">
                  You can activate the Item Count &amp; Department QC workflow at any time in <strong>Settings → System</strong>.
                </p>
                <Button
                  type="button"
                  onClick={() => handleTabChange("settings")}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl"
                >
                  Open Settings to Activate
                </Button>
              </div>
            )
          )}

          {activeTab === "supplies" && hasAccess("supplies") && (
            <AdminSuppliesOrders currentUser={user} shops={shopLocations} jobs={jobs} />
          )}

          {(hasOpenedInbox || activeTab === "inbox") && hasAccess("inbox") && (
            <div className={activeTab === "inbox" ? "flex-1 flex flex-col min-h-0 h-full" : "hidden"}>
              <AdminSocialInbox
                isHidden={activeTab !== "inbox"}
                currentUser={user}
                customers={customers}
                jobs={jobs}
                shops={shopLocations}
                onEditJob={stableHandleEditFullJob}
                onCreateJobForCustomer={stableHandleCreateNewJob}
                onCreateOrderFromCalculator={stableHandleCreateOrderFromCalculator}
                onNavigateToPois={stableHandleNavigateToPois}
              />
            </div>
          )}

          {/* Fallback for no access to current tab */}
          {!hasAccess(activeTab) && (
            <div className="flex-1 flex flex-col items-center justify-center text-slate-400 p-8 h-full bg-slate-50/50">
              <ShieldAlert size={48} className="mb-4 text-slate-300" />
              <h2 className="text-xl font-bold text-slate-500 mb-2">Access Restricted</h2>
              <p className="text-sm">Please select an available menu from the sidebar.</p>
            </div>
          )}
        </main>
        
        {customerDialogOpen && (
          <AdminCustomerDialog
            open={customerDialogOpen}
            onOpenChange={setCustomerDialogOpen}
            customer={selectedProfileCustomer}
            initialAddress={dialogOpen && !selectedProfileCustomer ? stripRoomSuffix(pickupLoc || deliveryLoc || "") : undefined}
            initialCoords={dialogOpen && !selectedProfileCustomer ? (pickupCoords || deliveryCoords) : undefined}
            initialRoomNo={dialogOpen && !selectedProfileCustomer ? (pickupRoom || deliveryRoom) : undefined}
            initialBranchId={shopLocations[selectedStoreIndex]?.id || ""}
            initialIsVip={dialogOpen && !selectedProfileCustomer ? Boolean(selectedVIPLabel) : undefined}
            onTopUpCustomer={(c) => {
              setTopUpCustomer(c);
              setShowTopUpDialog(true);
            }}
            onSaved={applySavedCustomerToJobDialog}
            onSwitchToWalkinView={
              !selectedProfileCustomer
                ? () => {
                    setCustomerDialogOpen(false);
                    setWalkinCustomerPopupOpen(true);
                  }
                : undefined
            }
          />
        )}
        {walkinCustomerPopupOpen && (
          <WalkinCustomerPopup
            open={walkinCustomerPopupOpen}
            onOpenChange={setWalkinCustomerPopupOpen}
            branchId={activeCreateJobBranchId}
            branchName={shopLocations[selectedStoreIndex]?.name || null}
            initialRoomNo={dialogOpen && !selectedProfileCustomer ? (pickupRoom || deliveryRoom) : undefined}
            onSelectCustomer={applySavedCustomerToJobDialog}
            onOpenFullCrmForm={() => {
              setSelectedProfileCustomer(null);
              setWalkinCustomerPopupOpen(false);
              setCustomerDialogOpen(true);
            }}
          />
        )}
      </motion.div>
    </AnimatePresence>
    
      {profileOpen && (
        <AdminCustomerProfileModal
          open={profileOpen}
          onOpenChange={setProfileOpen}
          customer={selectedProfileCustomer}
          onEditCustomer={() => {
            setProfileOpen(false);
            setCustomerDialogOpen(true);
          }}
          onViewJob={stableHandleEditFullJob}
        />
      )}

      {customerVouchersModalOpen && (
        <AdminCustomerVouchersDialog
          open={customerVouchersModalOpen}
          onOpenChange={setCustomerVouchersModalOpen}
          customer={selectedProfileCustomer}
          coupons={dialogAvailableCoupons}
          appliedPromoCode={appliedPromo?.code || null}
          cartItems={dialogCart}
          currentLanguage={currentLanguage}
          onApplyCoupon={(code) => handleApplyPromo(code)}
          onRemoveCoupon={() => {
            setAppliedPromo(null);
            setPromoCodeInput("");
            setPromoError(null);
            setUserDismissedPromo(true);
          }}
          isLoading={promoLoading}
        />
      )}

      {/* Proforma INV Confirmation & Edit Guard Modal */}
      <Dialog
        open={Boolean(proformaConfirmModal?.open)}
        onOpenChange={(open) => {
          if (!open) setProformaConfirmModal(null);
        }}
      >
        <DialogContent className="sm:max-w-[440px] bg-white border-slate-200 text-slate-900 rounded-2xl p-6 shadow-2xl">
          <DialogHeader className="space-y-2">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                proformaConfirmModal?.source === "save_changes"
                  ? "bg-amber-50 text-amber-600 border border-amber-200"
                  : "bg-sky-50 text-sky-600 border border-sky-200"
              }`}>
                <FileText size={20} />
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-slate-900">
                  {proformaConfirmModal?.source === "save_changes"
                    ? (currentLanguage === "en" ? "Items Modified — Issue New Proforma Version?" : "มีการแก้ไขรายการสินค้า — ยืนยันออกใบ Proforma INV เวอร์ชันใหม่?")
                    : proformaConfirmModal?.isNewRevision
                      ? (currentLanguage === "en" ? "Confirm New Proforma INV Version?" : "ยืนยันการออกใบ Proforma INV เวอร์ชันใหม่?")
                      : (currentLanguage === "en" ? "Ready to Issue Proforma INV?" : "พร้อมสำหรับการออกใบ Proforma INV แล้วใช่ไหม?")}
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500 mt-0.5">
                  {proformaConfirmModal?.source === "save_changes"
                    ? (currentLanguage === "en"
                        ? "You modified items or pricing on an order that already has a Proforma INV. Confirming will save changes and generate a new Proforma INV version for review."
                        : "คุณมีการแก้ไขรายการสินค้าหรือยอดเงินหลังจากที่มีใบ Proforma INV ในระบบแล้ว เมื่อกดยืนยัน ระบบจะบันทึกข้อมูลและสร้างใบ Proforma INV เวอร์ชันใหม่ให้ตรวจสอบทันที")
                    : proformaConfirmModal?.isNewRevision
                      ? (currentLanguage === "en"
                          ? "Items or pricing have changed since the last Proforma INV. This will generate a new revision."
                          : "มีการเปลี่ยนแปลงรายการสินค้าหรือยอดเงิน ระบบจะออกใบ Proforma INV เวอร์ชันใหม่")
                      : (currentLanguage === "en"
                          ? "Please verify all items and amounts before generating the Proforma INV."
                          : "กรุณาตรวจสอบรายการสินค้าและยอดเงินให้ครบถ้วนก่อนกดยืนยันออกใบรับเงินชั่วคราว (Proforma INV)")}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {proformaConfirmModal && (
            <div className="my-3 rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">{currentLanguage === "en" ? "Proforma No." : "เลขที่ใบ Proforma INV"}</span>
                <span className="font-mono font-bold text-sky-600">
                  {proformaConfirmModal.proformaNumber}
                  {proformaConfirmModal.targetRevision > 0 ? `-R${proformaConfirmModal.targetRevision}` : ""}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">{currentLanguage === "en" ? "Laundry Items" : "จำนวนรายการสินค้า"}</span>
                <span className="font-semibold text-slate-800">
                  {proformaConfirmModal.itemCount} {currentLanguage === "en" ? "items" : "รายการ"}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1.5 border-t border-slate-200">
                <span className="text-slate-700 font-semibold">{currentLanguage === "en" ? "Total Amount" : "ยอดรวมสุทธิ"}</span>
                <span className="text-sm font-black text-emerald-600">
                  ฿{proformaConfirmModal.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          )}

          <DialogFooter className="bg-transparent border-t-0 p-0 m-0 flex gap-2 sm:justify-end pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => setProformaConfirmModal(null)}
              className="flex-1 sm:flex-none rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold h-9 cursor-pointer"
            >
              {currentLanguage === "en" ? "Cancel / Review Again" : "ยกเลิก / กลับไปตรวจสอบ"}
            </Button>
            <Button
              type="button"
              onClick={() => {
                const modalState = proformaConfirmModal;
                setProformaConfirmModal(null);
                if (!modalState) return;

                if (modalState.source === "save_changes") {
                  handleCreate(false, { confirmProformaOnSave: true });
                  return;
                }

                // Confirmed from Proforma Receipt button:
                const cartHash = computeCartHash({
                  items: dialogCart,
                  serviceSpeed,
                  fee,
                  discountPercent: showDialogDiscount ? dialogDiscountPercent : 0,
                  promoCode: appliedPromo?.code || promoCodeInput.trim() || null,
                  promoDiscount: appliedPromo ? promoDiscountAmount : 0,
                  vatType: dialogVatType,
                  vatRate: dialogVatRate,
                });

                const cleanOriginalId = editingJobId ? formatJobDisplayId(editingJobId).replace(/^RF-/i, "") : "";
                let targetProformaNum = proformaReceiptNumber ? cleanProformaNumber(proformaReceiptNumber) : null;
                if (editingJobId && editingJobId.startsWith("RF-")) {
                  targetProformaNum = targetProformaNum || (cleanOriginalId ? `PR-${cleanOriginalId}` : generateProformaBaseNumber(editingJobId));
                }
                let targetRevision = proformaRevision;
                const currentEditingJob = editingJobId ? jobs.find(j => j.id === editingJobId) : null;
                let shouldPersistProformaAndCart = false;

                if (!targetProformaNum || targetProformaNum === "DRAFT" || targetRevision === null) {
                  if (editingJobId) {
                    targetProformaNum = generateProformaBaseNumber(editingJobId);
                    targetRevision = editingJobId.startsWith("RF-") ? 1 : 0;
                    setProformaReceiptNumber(targetProformaNum);
                    setProformaRevision(targetRevision);
                    setLastProformaCartHash(cartHash);
                    shouldPersistProformaAndCart = true;
                  } else {
                    targetProformaNum = "DRAFT";
                    targetRevision = 0;
                    setProformaReceiptNumber("DRAFT");
                    setProformaRevision(0);
                    setLastProformaCartHash(cartHash);
                  }
                } else {
                  const rawHash = (currentEditingJob as any)?.proformaCartHash;
                  const validHash = rawHash && rawHash.includes('"speed":') ? rawHash : null;
                  const baseHash = validHash || lastProformaCartHash;
                  const isCartChanged = Boolean(baseHash ? (cartHash !== baseHash) : (Math.abs((currentEditingJob?.totalAmount || 0) - dialogTotal) > 0.01));
                  if (isCartChanged) {
                    targetRevision = (proformaRevision !== null ? proformaRevision : (editingJobId?.startsWith("RF-") ? 1 : 0)) + 1;
                    setProformaRevision(targetRevision);
                    setLastProformaCartHash(cartHash);
                    shouldPersistProformaAndCart = true;
                  } else if (editingJobId?.startsWith("RF-") && (targetRevision === null || targetRevision === 0)) {
                    targetRevision = 1;
                    setProformaRevision(1);
                    shouldPersistProformaAndCart = true;
                  } else if (
                    editingJobId &&
                    !isPaidJob &&
                    !isCancelledJob &&
                    dialogCart.length > 0 &&
                    (!currentEditingJob?.items ||
                      currentEditingJob.items.length === 0 ||
                      computeCartHash({ items: currentEditingJob.items as any }) !== computeCartHash({ items: dialogCart }))
                  ) {
                    shouldPersistProformaAndCart = true;
                  }
                }

                if (editingJobId && shouldPersistProformaAndCart) {
                  const proformaSavePayload: Record<string, any> = {
                    proformaNumber: targetProformaNum,
                    proformaRevision: targetRevision ?? 0,
                    proformaCartHash: cartHash,
                  };
                  if (!isPaidJob && !isCancelledJob && dialogCart.length > 0) {
                    const itemsPayload = dialogCart.map((item) => ({
                      name: item.name,
                      nameEn: item.nameEn || item.name,
                      quantity: item.quantity,
                      price: item.price,
                      basePrice: item.basePrice,
                      serviceId: item.id,
                      category: item.category,
                      unit: item.unit || "pcs",
                    }));
                    const uniqueCategories = Array.from(
                      new Set(dialogCart.map((item) => item.category).filter(Boolean))
                    );
                    const subtotalVal = dialogCart.reduce(
                      (sum, item) => sum + safeCeil((item.price || 0) * (item.quantity || 0)),
                      0
                    );
                    const expressRateVal = resolveDialogExpressRate(serviceSpeed, dialogCart, currentEditingJob);
                    const surchargeVal = expressRateVal > 0 ? safeCeil(computeExpressEligibleSubtotal(dialogCart) * expressRateVal) : 0;
                    const manualDiscountVal = showDialogDiscount
                      ? (subtotalVal + surchargeVal) * (dialogDiscountPercent / 100)
                      : 0;
                    const totalDiscountVal = manualDiscountVal + (appliedPromo ? promoDiscountAmount : 0);

                    proformaSavePayload.items = itemsPayload;
                    proformaSavePayload.totalAmount = dialogTotal;
                    proformaSavePayload.fee = fee;
                    proformaSavePayload.discount = totalDiscountVal;
                    proformaSavePayload.discountPercent = showDialogDiscount ? dialogDiscountPercent : 0;
                    proformaSavePayload.serviceType = dialogCart[0]?.id || currentEditingJob?.serviceType || "wash_fold";
                    if (uniqueCategories.length > 0) {
                      proformaSavePayload.laundryTypes = uniqueCategories;
                    }
                  }

                  if (originalJobRef.current && originalJobRef.current.id === editingJobId) {
                    Object.assign(originalJobRef.current, proformaSavePayload);
                  }

                  jobStore.updateJobDetails(editingJobId, proformaSavePayload as any).then((confirmed) => {
                    if (confirmed?.updatedAt && originalJobRef.current && originalJobRef.current.id === editingJobId) {
                      (originalJobRef.current as any).updatedAt = confirmed.updatedAt;
                    }
                  });
                }

                setProformaPressedSinceLastEdit(true);
                setDraftCreatedAt(new Date());
                setIsDraftPreview(true);
                setShowReceipt(true);
              }}
              className={`flex-1 sm:flex-none rounded-xl text-xs font-bold h-9 cursor-pointer shadow-sm ${
                proformaConfirmModal?.source === "save_changes"
                  ? "bg-amber-500 hover:bg-amber-600 text-white"
                  : "bg-sky-600 hover:bg-sky-700 text-white"
              }`}
            >
              {proformaConfirmModal?.source === "save_changes"
                ? (currentLanguage === "en" ? "Confirm & Inspect New INV" : "ยืนยันและออกใบ INV เวอร์ชันใหม่")
                : (currentLanguage === "en" ? "Confirm Issue Proforma INV" : "ยืนยันออกใบ Proforma INV")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {showReceipt && receiptPaperSize === "A5" ? (
        dialogReceiptData && (
          <A5ReceiptDialog
            open={showReceipt}
            onOpenChange={setShowReceipt}
            receiptData={dialogReceiptData}
            activeShop={activeShop}
            currentLanguage={currentLanguage}
            onCloseComplete={() => {
              lastPaidProformaInfoRef.current = null;
              setIsDraftPreview(false);
              setIsPaymentEvent(false);
              if (!dialogOpen) {
                resetDialogStates();
              }
            }}
            onBillImageUploaded={(newUrl) => {
              if (typeof newUrl !== "string" || newUrl.includes("proforma-DRAFT") || newUrl.includes("/DRAFT/")) return;
              const currentEditId = editingJobIdRef.current;
              if (!currentEditId) return;
              const cleanEditId = currentEditId.replace(/^RF-/i, "");
              if ((newUrl.includes("proforma-") || newUrl.includes("receipt-")) && !newUrl.includes(currentEditId) && !newUrl.includes(cleanEditId)) {
                return;
              }
              const pfMatch = newUrl.match(/proforma-(?:PR-)?([a-zA-Z0-9_-]+?-rev\d+\.png)/i);
              const rcMatch = !pfMatch ? newUrl.match(/(receipt-[a-zA-Z0-9_-]+\.png)/i) : null;
              setBillImageUrls(prev => {
                const filtered = prev.filter(u => {
                  if (pfMatch && u.includes("proforma-")) {
                    return false;
                  } else if (rcMatch) {
                    const m = u.match(/(receipt-[a-zA-Z0-9_-]+\.png)/i);
                    if (m && m[1].toLowerCase() === rcMatch[1].toLowerCase()) return false;
                  }
                  return u !== newUrl;
                });
                const next = [newUrl, ...filtered];
                setOrigBillImageUrls(next);
                if (originalJobRef.current && editingJobIdRef.current === currentEditId) {
                  (originalJobRef.current as any).billImageUrl = JSON.stringify(next);
                }
                return next;
              });
            }}
          />
        )
      ) : (
        showReceipt && dialogReceiptData && (
          <ThermalReceiptDialog
            open={showReceipt}
            onOpenChange={setShowReceipt}
            receiptData={dialogReceiptData}
            activeShop={activeShop}
            receiptPaperSize={receiptPaperSize}
            currentLanguage={currentLanguage}
            onCloseComplete={() => {
              lastPaidProformaInfoRef.current = null;
              setIsDraftPreview(false);
              setIsPaymentEvent(false);
              if (!dialogOpen) {
                resetDialogStates();
              }
            }}
            onBillImageUploaded={(newUrl) => {
              if (typeof newUrl !== "string" || newUrl.includes("proforma-DRAFT") || newUrl.includes("/DRAFT/")) return;
              const currentEditId = editingJobIdRef.current;
              if (!currentEditId) return;
              const cleanEditId = currentEditId.replace(/^RF-/i, "");
              if ((newUrl.includes("proforma-") || newUrl.includes("receipt-")) && !newUrl.includes(currentEditId) && !newUrl.includes(cleanEditId)) {
                return;
              }
              const pfMatch = newUrl.match(/proforma-(?:PR-)?([a-zA-Z0-9_-]+?-rev\d+\.png)/i);
              const rcMatch = !pfMatch ? newUrl.match(/(receipt-[a-zA-Z0-9_-]+\.png)/i) : null;
              setBillImageUrls(prev => {
                const filtered = prev.filter(u => {
                  if (pfMatch && u.includes("proforma-")) {
                    return false;
                  } else if (rcMatch) {
                    const m = u.match(/(receipt-[a-zA-Z0-9_-]+\.png)/i);
                    if (m && m[1].toLowerCase() === rcMatch[1].toLowerCase()) return false;
                  }
                  return u !== newUrl;
                });
                const next = [newUrl, ...filtered];
                setOrigBillImageUrls(next);
                if (originalJobRef.current && editingJobIdRef.current === currentEditId) {
                  (originalJobRef.current as any).billImageUrl = JSON.stringify(next);
                }
                return next;
              });
            }}
          />
        )
      )}
      {/* Top Up Dialog — standalone member wallet top-up */}
      {showTopUpDialog && (
        <TopUpDialog
          open={showTopUpDialog}
          preselectedCustomer={topUpCustomer}
          onClose={() => {
            setShowTopUpDialog(false);
            setTopUpCustomer(null);
            window.dispatchEvent(new CustomEvent("tls-topup-updated"));
          }}
          onSuccess={(receiptNo) => {
            console.log("[TopUp] Created receipt:", receiptNo);
            window.dispatchEvent(new CustomEvent("tls-topup-updated"));
          }}
        />
      )}

      {/* Refund & Correct Dialog */}
      {refundJob && (
        <RefundCorrectDialog
          open={!!refundJob}
          job={refundJob}
          onClose={() => setRefundJob(null)}
          onSuccess={async (result) => {
            const origRefundJobId = refundJob.id;
            setRefundJob(null);
            setDialogOpen(false);
            resetDialogForm();
            api.fetchAndApplyJob(origRefundJobId).catch(() => {});

            if (result?.duplicatedJobId) {
              setTimeout(async () => {
                try {
                  let dupJob = await api.fetchAndApplyJob(result.duplicatedJobId);
                  if (!dupJob) {
                    const allJobs = [...jobs, ...jobStore.getSnapshot()];
                    dupJob = allJobs.find(j => j.id === result.duplicatedJobId) || null;
                  }
                  if (dupJob) {
                    handleEditFullJob(dupJob);
                    toast.info(`📝 เปิด Job สำเนา #${dupJob.id} เรียบร้อย — ปลด lock รายการและราคาแล้ว สามารถแก้ไขและชำระเงินใหม่ได้ทันที`);
                  }
                } catch (err) {
                  console.error("Auto-open duplicate job error:", err);
                }
              }, 250);
            }
          }}
        />
      )}

      {/* Split Payment Dialog */}
      {showSplitPaymentDialog && (
        <SplitPaymentDialog
          open={showSplitPaymentDialog}
          onOpenChange={(isOpen) => {
            setShowSplitPaymentDialog(isOpen);
            if (!isOpen && splitPayments.length < 2 && paymentChannel === "Split Payment") {
              setPaymentChannel("");
            }
          }}
          totalAmount={dialogTotal}
          customer={selectedProfileCustomer}
          activePaymentChannels={activePaymentChannels}
          initialSplits={splitPayments}
          onConfirm={(splits) => {
            setSplitPayments(splits);
            setPaymentChannel("Split Payment");
          }}
          currentLanguage={currentLanguage}
        />
      )}

      {/* Wise International Payment Dialog */}
      {wisePaymentJob && (
        <WisePaymentDialog
          isOpen={!!wisePaymentJob}
          onClose={() => setWisePaymentJob(null)}
          job={wisePaymentJob}
          customAmount={wisePaymentJob?.totalAmount ?? undefined}
          onPaymentSuccess={async (paidInfo) => {
            if (wisePaymentJob) {
              setPaymentMethod("paid");
              setPaymentChannel("Wise");
              if (paidInfo.job) {
                const { job: applied } = api.applyServerJob(paidInfo.job);
                if (originalJobRef.current && originalJobRef.current.id === wisePaymentJob.id) {
                  originalJobRef.current = JSON.parse(JSON.stringify(applied));
                }
              } else {
                const fetched = await api.fetchAndApplyJob(wisePaymentJob.id);
                if (fetched && originalJobRef.current && originalJobRef.current.id === wisePaymentJob.id) {
                  originalJobRef.current = JSON.parse(JSON.stringify(fetched));
                }
              }
              jobStore.notify();
              const current = jobStore.getSnapshot().find(j => j.id === wisePaymentJob.id) || jobs.find(j => j.id === wisePaymentJob.id) || activeJob;
              if (current) {
                setEditingJobId(current.id);
                setIsDraftPreview(false);
                setIsPaymentEvent(true);
                setShowReceipt(true);
              }
            }
            setWisePaymentJob(null);
          }}
        />
      )}

      {/* Beam Online Payment Dialog */}
      {onlinePaymentJob && (
        <OnlinePaymentDialog
          isOpen={!!onlinePaymentJob}
          onClose={() => setOnlinePaymentJob(null)}
          job={onlinePaymentJob}
          customAmount={onlinePaymentJob?.totalAmount ?? undefined}
          onPaymentSuccess={async (paidInfo) => {
            if (onlinePaymentJob) {
              api.optimisticUpdate(onlinePaymentJob.id, {
                isPaid: true,
                isShopPaid: true,
                paymentChannel: paidInfo.channel,
              } as any);
              await api.fetchAndApplyJob(onlinePaymentJob.id).catch(() => {});
              jobStore.notify();
              const current = jobStore.getSnapshot().find(j => j.id === onlinePaymentJob.id) || jobs.find(j => j.id === onlinePaymentJob.id) || activeJob;
              if (current) {
                setEditingJobId(current.id);
                setIsDraftPreview(false);
                setIsPaymentEvent(true);
                setShowReceipt(true);
              }
            }
            setOnlinePaymentJob(null);
          }}
        />
      )}

      {/* Fallback Open / Close Cashier Shift Modals when activeTab !== "jobs" (e.g. Kanban / Dashboard) */}
      <Dialog open={isGlobalOpenShiftOpen} onOpenChange={setIsGlobalOpenShiftOpen}>
        <DialogContent className="z-[110] max-w-md p-5 bg-white border border-slate-200 shadow-2xl rounded-2xl">
          <DialogHeader className="mb-2">
            <DialogTitle className="text-base font-black text-slate-900 flex items-center gap-2">
              <Banknote className="text-emerald-600" size={18} />
              <span>เปิดรอบลิ้นชักเงินสด (Open Cashier Shift)</span>
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!user?.id || !globalTargetBranch?.id) return;
              const cashVal = parseFloat(globalStartingCash === "" ? "0" : globalStartingCash);
              if (isNaN(cashVal) || cashVal < 0) {
                toast.error("กรุณาระบุเงินทอนเริ่มต้นให้ถูกต้อง (ต้องไม่น้อยกว่า 0)");
                return;
              }
              setIsGlobalShiftSubmitting(true);
              try {
                await shiftStore.openShift(
                  user.id,
                  (user as any).name || user.email || "Staff",
                  globalTargetBranch.id,
                  cashVal,
                  globalOpenShiftNotes.trim() || undefined
                );
                await shiftStore.getOpenShifts();
                toast.success(`เปิดรอบลิ้นชักเงินสดสาขา "${globalTargetBranch.name}" สำเร็จแล้ว`);
                setGlobalStartingCash("");
                setGlobalOpenShiftNotes("");
                setIsGlobalOpenShiftOpen(false);
              } catch (err: any) {
                toast.error(err?.message || "ไม่สามารถเปิดรอบลิ้นชักเงินสดได้");
              } finally {
                setIsGlobalShiftSubmitting(false);
              }
            }}
            className="space-y-4"
          >
            {globalTargetBranch && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50/80 border border-emerald-200/80 text-xs font-bold text-emerald-900 flex items-center justify-between">
                <span>สาขา: {globalTargetBranch.name}</span>
                <span>ผู้เปิดกะ: {(user as any)?.name || user?.email}</span>
              </div>
            )}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 block">
                เงินทอนเริ่มต้นในลิ้นชัก (Starting Float ฿) *
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-slate-400">฿</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  placeholder="0.00"
                  value={globalStartingCash}
                  onChange={(e) => setGlobalStartingCash(e.target.value)}
                  className="w-full pl-7 pr-3 h-10 font-black text-base border border-slate-200 rounded-xl outline-none text-slate-900"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 block">หมายเหตุเปิดกะ (Notes)</label>
              <input
                type="text"
                placeholder="เช่น เงินทอนครบถ้วน..."
                value={globalOpenShiftNotes}
                onChange={(e) => setGlobalOpenShiftNotes(e.target.value)}
                className="w-full px-3 h-9 text-xs border border-slate-200 rounded-xl outline-none text-slate-900"
              />
            </div>
            <DialogFooter className="pt-2 border-t border-slate-100 gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setIsGlobalOpenShiftOpen(false)} className="h-9 rounded-xl text-xs font-bold cursor-pointer">
                ยกเลิก
              </Button>
              <Button type="submit" disabled={isGlobalShiftSubmitting} className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl cursor-pointer">
                ยืนยันเปิดกะลิ้นชัก
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={isGlobalCloseShiftOpen} onOpenChange={setIsGlobalCloseShiftOpen}>
        <DialogContent className="z-[110] max-w-md p-5 bg-white border border-slate-200 shadow-2xl rounded-2xl">
          <DialogHeader className="mb-2">
            <DialogTitle className="text-base font-black text-slate-900 flex items-center gap-2">
              <Banknote className="text-rose-600" size={18} />
              <span>สรุปยอดลิ้นชักและปิดกะ (Close Shift Report)</span>
            </DialogTitle>
          </DialogHeader>
          {globalTargetShift ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!globalTargetShift?.id) return;
                const cashVal = parseFloat(globalActualCash);
                if (isNaN(cashVal) || cashVal < 0) {
                  toast.error("กรุณาระบุเงินสดนับจริงในลิ้นชักให้ถูกต้อง (ต้องไม่น้อยกว่า 0)");
                  return;
                }
                setIsGlobalShiftSubmitting(true);
                try {
                  await shiftStore.closeShift(globalTargetShift.id, cashVal, globalCloseShiftNotes.trim() || undefined);
                  await shiftStore.getOpenShifts();
                  toast.success("ปิดรอบลิ้นชักเงินสดและส่งรายงานกะเรียบร้อยแล้ว");
                  setGlobalActualCash("");
                  setGlobalCloseShiftNotes("");
                  setIsGlobalCloseShiftOpen(false);
                } catch (err: any) {
                  toast.error(err?.message || "ไม่สามารถปิดรอบลิ้นชักเงินสดได้");
                } finally {
                  setIsGlobalShiftSubmitting(false);
                }
              }}
              className="space-y-4"
            >
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2 text-xs font-semibold text-slate-700">
                <div className="flex justify-between items-center text-[10.5px] text-slate-500 font-bold border-b border-slate-200 pb-1.5">
                  <span>พนักงาน: {globalTargetShift.userName}</span>
                  <span>เปิดเมื่อ: {format(new Date(globalTargetShift.openedAt), "dd/MM/yyyy HH:mm")}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">1. เงินทอนเริ่มต้น (Starting Float):</span>
                  <span className="font-bold text-slate-900">฿{globalTargetShift.startingCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">2. ยอดรับเงินสดในกะ (Cash Sales):</span>
                  <span className="font-bold text-emerald-600">+฿{globalShiftStats.cashSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between font-black border-t border-dashed border-slate-300 pt-2 text-sm text-slate-900">
                  <span>เงินสดที่ควรมีในลิ้นชัก (Expected Cash):</span>
                  <span className="text-emerald-700">฿{globalShiftStats.expectedCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-800 block">
                  เงินสดนับจริงในลิ้นชัก (Actual Cash in Drawer ฿) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-slate-400">฿</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    placeholder="0.00"
                    value={globalActualCash}
                    onChange={(e) => setGlobalActualCash(e.target.value)}
                    className="w-full pl-7 pr-3 h-10 font-black text-base border border-slate-200 rounded-xl outline-none text-slate-900"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-800 block">หมายเหตุปิดกะ (Closing Notes)</label>
                <input
                  type="text"
                  placeholder="เช่น ส่งยอดบัญชีเรียบร้อย..."
                  value={globalCloseShiftNotes}
                  onChange={(e) => setGlobalCloseShiftNotes(e.target.value)}
                  className="w-full px-3 h-9 text-xs border border-slate-200 rounded-xl outline-none text-slate-900"
                />
              </div>
              <DialogFooter className="pt-2 border-t border-slate-100 gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setIsGlobalCloseShiftOpen(false)} className="h-9 rounded-xl text-xs font-bold cursor-pointer">
                  ยกเลิก
                </Button>
                <Button type="submit" disabled={isGlobalShiftSubmitting} className="h-9 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl cursor-pointer">
                  ยืนยันปิดกะลิ้นชัก
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <div className="py-6 text-center text-xs text-slate-500">ไม่พบรอบกะที่เปิดอยู่สำหรับสาขานี้</div>
          )}
        </DialogContent>
      </Dialog>

      {/* Silent Background Auto-Receipt Worker */}
      <AutoReceiptWorker />

      {/* Zoom Preview Modal for Menu Reference Images */}
      <Dialog open={Boolean(zoomedRefImage)} onOpenChange={(open) => !open && setZoomedRefImage(null)}>
        <DialogContent className="max-w-2xl p-4 rounded-2xl bg-white">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold text-slate-900">
              {zoomedRefImage?.label || "Reference Image"}
            </DialogTitle>
          </DialogHeader>
          {zoomedRefImage && (
            <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50 flex items-center justify-center max-h-[75vh]">
              <img
                src={zoomedRefImage.url}
                alt={zoomedRefImage.label}
                className="max-w-full max-h-[72vh] object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Laundry Item Count & Department Handoff Checklist Modal */}
      <LaundryChecklistDialog
        open={showChecklistModal}
        onOpenChange={setShowChecklistModal}
        job={editingJobId ? jobs.find((j) => j.id === editingJobId) || null : null}
        actorName={user?.name || user?.email?.split("@")[0] || "Staff"}
        onSubStatusChange={setEditingSubStatus}
      />

      {/* Mandatory Daily Working Branch Picker (multi-branch non-Admin users) */}
      <DailyBranchPickerModal
        open={needsDailyBranchSelection || isBranchSwitcherOpen}
        mandatory={needsDailyBranchSelection}
        branches={assignedBranchesForUser}
        currentBranchId={validWorkingBranchId}
        userName={user?.name || user?.email}
        onSelectBranch={(branchId) => {
          setWorkingBranchId(branchId);
          const idx = shopLocations.findIndex((s) => s.id === branchId);
          if (idx >= 0 && !dialogOpen) {
            setSelectedStoreIndex(idx);
          }
          setIsBranchSwitcherOpen(false);
          const chosen = shopLocations.find((s) => s.id === branchId);
          toast.success(
            `ประจำสาขา ${getCleanBranchName(chosen?.name || branchId)} สำหรับวันนี้แล้ว`
          );
        }}
        onClose={() => setIsBranchSwitcherOpen(false)}
        onLogout={() => {
          setIsBranchSwitcherOpen(false);
          handleLogout();
        }}
      />

      {/* Silent Background Auto-Recurring Orders Worker */}
      <AutoRecurringWorker />

      {/* Always-Available Conversational TLS AI Assistant (All Staff Except Riders) */}
      <AdminAiCopilot
        currentUser={user}
        activeTab={activeTab}
        onNavigateTab={handleTabChange}
        onOpenJobById={(jobId) => {
          const found = jobs.find((j) => j.id === jobId);
          if (found) {
            stableHandleEditFullJob(found);
          } else {
            handleTabChange("jobs");
            toast.info(`Switched to All Jobs — search #${jobId} to open.`);
          }
        }}
        onOpenCreateJob={handleCreateNewJob}
      />
    </>
  );
}
