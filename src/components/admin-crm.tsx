import { useState, useMemo, useEffect, useRef, useSyncExternalStore, memo, useDeferredValue } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Minimize2, Maximize2, Search, UserPlus, Users, Edit, Edit3, Trash2, MapPin, Phone, Star, ShieldCheck, Crown, Medal, Wallet, Eye, Calendar, Tag, CreditCard, Clock, ChevronDown, ChevronUp, Mail, MessageCircle, Globe, Building, FileText, Gift, Database, TrendingUp, Sparkles, Receipt, Coins, ArrowUpDown, SlidersHorizontal, Plus, Minus, ImageIcon, ExternalLink, UploadCloud, Upload, Loader2, CheckCircle2, X, Percent, ClipboardList, Printer, Download, History, Store, Package, Lock, ArrowLeft, AlertTriangle, GitMerge, ArrowRight, Check, Ticket, Copy, Ban, Truck, Layers, Archive, RefreshCw, RotateCcw, LayoutGrid, List } from "lucide-react";
import { format, subDays, startOfDay, endOfDay } from "date-fns";
import { printImageUrl } from "@/components/ui/multi-image-uploader";
import { getClientAuthHeaders } from "@/lib/client-auth";
import { useCustomers } from "@/lib/use-customers";
import { useJobs } from "@/lib/use-jobs";
import { customerStore, priceListStore, poiStore, shopStore, walletApprovalStore, type Customer, type WalletTransactionItem } from "@/lib/store";
import { toast } from "sonner";
import { useAuth } from "@/providers/auth-provider";
import { AdminCustomerDialog } from "@/components/admin-customer-dialog";
import { AdminCustomerProfileModal } from "@/components/admin-customer-profile-modal";
import { 
  getTopUpTransactionsAction, 
  updateTopUpTransactionSlipAction,
  getCustomerJobsAction,
  getCustomerJobCountsAction,
  getCustomerWalletAdjustmentsAction
} from "@/actions/db";
import dynamic from "next/dynamic";
import { getCleanBranchName } from "@/components/branch-filter-dropdown";
import { type ReceiptData } from "@/components/thermal-receipt-dialog";
import { isWalletExpired, isJobFullyPaid, isValidPhoneNumber, findMatchingCustomer, normalizePhone, matchCustomerSearch, formatBaht } from "@/lib/utils";

const A5ReceiptDialog = dynamic(() => import("@/components/a5-receipt-dialog").then((m) => m.A5ReceiptDialog), { ssr: false });
const ReportsWalletApprovals = dynamic(() => import("@/components/reports-wallet-approvals").then((m) => m.ReportsWalletApprovals), { ssr: false });
const AdminRecurringOrders = dynamic(() => import("@/components/admin-recurring-orders").then((m) => m.AdminRecurringOrders), { ssr: false });
const AdminCrmVendors = dynamic(() => import("@/components/admin-crm-vendors").then((m) => m.AdminCrmVendors), { ssr: false });

function compressImage(file: File, maxWidth = 1600, maxHeight = 1600, quality = 0.85): Promise<File> {
  return new Promise((resolve) => {
    if (!file.type.startsWith("image/")) {
      return resolve(file);
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(file);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (!blob) return resolve(file);
            const compressed = new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), {
              type: "image/jpeg",
              lastModified: Date.now(),
            });
            resolve(compressed);
          },
          "image/jpeg",
          quality
        );
      };
      img.onerror = () => resolve(file);
      img.src = e.target?.result as string;
    };
    reader.onerror = () => resolve(file);
    reader.readAsDataURL(file);
  });
}


const containerVariants = {

  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.05 }
  }
};

const itemVariants = {
  hidden: { y: 20, opacity: 0 },
  visible: { y: 0, opacity: 1, transition: { type: "spring" as const, stiffness: 300, damping: 24 } }
};

// Helper to extract initials for avatar
const getInitials = (name: string) => {
  if (!name) return "??";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return parts[0].substring(0, 2).toUpperCase();
};

// Helper to assign colors based on customer tier (Standard, Member, VIP, Corporate)
const getAvatarStyles = (customer: Customer) => {
  if (customer.isVIP) {
    return "bg-gradient-to-br from-amber-400 to-amber-500 border-amber-300 text-white shadow-amber-100 shadow-sm";
  }
  if (customer.isMember) {
    return "bg-gradient-to-br from-indigo-500 to-indigo-600 border-indigo-300 text-white shadow-indigo-150 shadow-sm";
  }
  if (customer.isCorporate || customer.tier === "corporate") {
    return "bg-gradient-to-br from-amber-600 to-amber-700 border-amber-450 text-white shadow-amber-200 shadow-sm";
  }
  // Standard
  return "bg-gradient-to-br from-slate-400 to-slate-500 border-slate-350 text-white shadow-sm";
};

// Helper to assign a small indicator badge on top right of avatar
const getAvatarBadge = (customer: Customer) => {
  if (customer.isVIP) {
    return (
      <span className="absolute -top-1 -right-1 w-4.5 h-4.5 rounded-full bg-white border border-amber-200 flex items-center justify-center shadow-sm z-10">
        <Star size={8} className="text-amber-500 fill-amber-500" />
      </span>
    );
  }
  if (customer.isMember) {
    return (
      <span className="absolute -top-1 -right-1 w-4.5 h-4.5 rounded-full bg-white border border-indigo-200 flex items-center justify-center shadow-sm z-10">
        <Crown size={8} className="text-indigo-600" />
      </span>
    );
  }
  if (customer.isCorporate || customer.tier === "corporate") {
    return (
      <span className="absolute -top-1 -right-1 w-4.5 h-4.5 rounded-full bg-white border border-amber-200 flex items-center justify-center shadow-sm z-10" title="Corporate B2B">
        <Building size={8} className="text-amber-700" />
      </span>
    );
  }
  if (!customer.isMember && !customer.isVIP && Boolean(customer.memberId && customer.memberId.trim())) {
    return (
      <span
        className="absolute -top-1 -right-1 w-4.5 h-4.5 rounded-full bg-amber-100 border border-amber-400 flex items-center justify-center shadow-sm z-10 text-[9px] font-black text-amber-800"
        title={`Downgraded from Member (${customer.memberId}) to Standard Tier`}
      >
        ↘
      </span>
    );
  }
  return null; // Standard/Retail has no badge
};

// Helper to format last active date
const getLastActiveText = (date?: Date) => {
  if (!date) return "No order history";
  try {
    const diffMs = new Date().getTime() - new Date(date).getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    if (diffDays === 0) return "Active today";
    if (diffDays === 1) return "Yesterday";
    return `${diffDays} days ago`;
  } catch {
    return "N/A";
  }
};

export const AdminCRM = memo(function AdminCRM({ 
  onTopUp, 
  onViewJob 
}: { 
  onTopUp?: (customer?: Customer) => void;
  onViewJob?: (job: any, walletTx?: any) => void;
} = {}) {
  const { user } = useAuth();
  const customers = useCustomers();
  const jobs = useJobs();
  const priceLists = useSyncExternalStore(priceListStore.subscribe, priceListStore.getSnapshot, priceListStore.getSnapshot);
  const pois = useSyncExternalStore(poiStore.subscribe, poiStore.getSnapshot, poiStore.getSnapshot);
  const shops = useSyncExternalStore(shopStore.subscribe, shopStore.getSnapshot, shopStore.getSnapshot);
  const activeShop = shops[0];

  // Role check: Strictly admin or superadmin
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin';
  const isCSO = user?.role === 'cso' || Boolean(user?.permissions?.includes('cso'));
  // Adjust Balance permission: granted via 'adjust-wallet' permission in Manage Users, or default for admin role
  const canAdjustBalance = Boolean(user?.permissions?.includes('adjust-wallet') || isAdmin);
  // Everyone except Rider can see Top Up button
  const canTopUp = user?.role !== 'rider';
  // Wallet Approval permission: Admin, or users with 'approve-wallet' permission
  const canApproveWallet = Boolean(user?.permissions?.includes('approve-wallet') || isAdmin);
  const pendingWalletMap = useSyncExternalStore(walletApprovalStore.subscribe, walletApprovalStore.getSnapshot, walletApprovalStore.getSnapshot);

  useEffect(() => {
    walletApprovalStore.refreshPendingMap();
    const handleOpenTab = (e: any) => {
      if (e.detail?.tab) {
        setActiveTab(e.detail.tab);
      }
    };
    window.addEventListener("open-crm-tab", handleOpenTab);
    return () => window.removeEventListener("open-crm-tab", handleOpenTab);
  }, []);

  // Screen Layout Fit for CRM (Fit Screen Mode)
  const [screenFit, setScreenFit] = useState<"fit" | "standard">("fit");

  // Initialize and persist screen layout preferences from localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedFit = (localStorage.getItem("tls_crm_screen_fit") || localStorage.getItem("tls_global_screen_fit")) as any;
      if (savedFit === "fit" || savedFit === "standard") {
        setScreenFit(savedFit);
      }
      const handleSync = (e: any) => {
        if (e.detail?.fit) setScreenFit(e.detail.fit);
      };
      window.addEventListener("tls-screen-fit-changed", handleSync);
      return () => window.removeEventListener("tls-screen-fit-changed", handleSync);
    }
  }, []);

  const [searchTerm, setSearchTerm] = useState("");
  const [activeTab, setActiveTab] = useState<"all" | "vip" | "member" | "corporate" | "balance" | "expired_wallets" | "topup_history" | "customer_report" | "wallet_approvals" | "duplicates" | "recurring_orders" | "vendors">("all");
  const canViewVendors = isAdmin || ["cso", "marketing", "accounting"].includes(String(user?.role || "").toLowerCase());
  const [selectedBrand, setSelectedBrand] = useState<"all" | "that_laundry_shop" | "noname_laundry">("all");
  const [selectedBranch, setSelectedBranch] = useState<string>("all");
  const [viewLayout, setViewLayout] = useState<"table" | "grid">("table");
  const [sortBy, setSortBy] = useState<"auto" | "ltv" | "balance" | "orders" | "recent">("auto");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [recurringModalCustomer, setRecurringModalCustomer] = useState<Customer | null>(null);

  // Duplicate Customer States (Strictly Admin Only)
  const [selectedPrimaryMap, setSelectedPrimaryMap] = useState<Record<string, string>>({}); // phoneKey -> primaryCustomerId
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [mergePrimaryCustomer, setMergePrimaryCustomer] = useState<(Customer & { jobsCount: number; ltv: number }) | null>(null);
  const [mergeDuplicateCustomer, setMergeDuplicateCustomer] = useState<(Customer & { jobsCount: number; ltv: number }) | null>(null);
  const [isMerging, setIsMerging] = useState(false);
  const [batchMergeModalOpen, setBatchMergeModalOpen] = useState(false);
  const [isBatchMerging, setIsBatchMerging] = useState(false);
  const [dupPage, setDupPage] = useState(1);
  const dupPageSize = 10;

  // Customer Report States
  const [customerSearchQuery, setCustomerSearchQuery] = useState("");
  const [selectedCustomerForReport, setSelectedCustomerForReport] = useState<Customer | null>(null);
  const [showOnlyTopup, setShowOnlyTopup] = useState(false);
  const [reportDateRange, setReportDateRange] = useState<"all" | "today" | "7days" | "30days" | "month" | "custom">("all");
  const [reportCustomStartDate, setReportCustomStartDate] = useState("");
  const [reportCustomEndDate, setReportCustomEndDate] = useState("");
  const [reportBranchFilter, setReportBranchFilter] = useState<string>("all");
  const [selectedJobForView, setSelectedJobForView] = useState<any | null>(null);
  const [reportCustomerJobs, setReportCustomerJobs] = useState<any[]>([]);
  const [reportCustomerAdjustments, setReportCustomerAdjustments] = useState<any[]>([]);
  const [isLoadingReportJobs, setIsLoadingReportJobs] = useState(false);
  const [selectedAdjustForView, setSelectedAdjustForView] = useState<any | null>(null);
  const [reportTypeFilter, setReportTypeFilter] = useState<"all" | "topup" | "adjust" | "order" | "wallet">("all");

  // Top-Up History State
  const [allTopUpTxs, setAllTopUpTxs] = useState<any[]>([]);
  const [isLoadingTopUps, setIsLoadingTopUps] = useState(false);
  const [topupDatePreset, setTopupDatePreset] = useState<"all" | "today" | "yesterday" | "this_week" | "this_month" | "last_month" | "custom">("all");
  const [topupStartDate, setTopupStartDate] = useState<string>("");
  const [topupEndDate, setTopupEndDate] = useState<string>("");

  const handleApplyTopupPreset = (preset: "all" | "today" | "yesterday" | "this_week" | "this_month" | "last_month" | "custom") => {
    setTopupDatePreset(preset);
    setCurrentPage(1);

    const now = new Date();
    if (preset === "all") {
      setTopupStartDate("");
      setTopupEndDate("");
    } else if (preset === "today") {
      const todayStr = format(now, "yyyy-MM-dd");
      setTopupStartDate(todayStr);
      setTopupEndDate(todayStr);
    } else if (preset === "yesterday") {
      const yest = new Date(now);
      yest.setDate(yest.getDate() - 1);
      const yestStr = format(yest, "yyyy-MM-dd");
      setTopupStartDate(yestStr);
      setTopupEndDate(yestStr);
    } else if (preset === "this_week") {
      const day = now.getDay();
      const diff = now.getDate() - day + (day === 0 ? -6 : 1); // Monday
      const monday = new Date(now);
      monday.setDate(diff);
      setTopupStartDate(format(monday, "yyyy-MM-dd"));
      setTopupEndDate(format(now, "yyyy-MM-dd"));
    } else if (preset === "this_month") {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
      setTopupStartDate(format(firstDay, "yyyy-MM-dd"));
      setTopupEndDate(format(now, "yyyy-MM-dd"));
    } else if (preset === "last_month") {
      const firstDayPrevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastDayPrevMonth = new Date(now.getFullYear(), now.getMonth(), 0);
      setTopupStartDate(format(firstDayPrevMonth, "yyyy-MM-dd"));
      setTopupEndDate(format(lastDayPrevMonth, "yyyy-MM-dd"));
    }
  };

  const isTopUpRejected = (tx: any) =>
    ["REJECTED", "VOID", "CANCELLED"].includes(String(tx?.status || "").toUpperCase());

  const cleanRejectReason = (reason: unknown) =>
    String(reason || "").replace(/\s*\[Task:\s*[^\]]+\]\s*/gi, "").trim();

  const handleExportTopupHistoryCsv = () => {
    if (filteredTopUpTxs.length === 0) {
      toast.error("ไม่มีรายการเติมเงินให้ส่งออก");
      return;
    }

    let csvContent = "data:text/csv;charset=utf-8,\uFEFF";
    csvContent += "Receipt No,Date & Time,Status,Customer Name,Member ID,Phone,Branch,Package,Paid Amount (THB),Bonus Amount (THB),Total Credit (THB),Payment Channel,Created By,Reject Reason\n";

    filteredTopUpTxs.forEach((tx) => {
      let meta: any = {};
      try { meta = JSON.parse(tx.description || "{}"); } catch {}
      const rejected = isTopUpRejected(tx);
      const statusLabel = rejected
        ? String(tx.status || "REJECTED").toUpperCase()
        : String(tx.status || "COMPLETED").toUpperCase();
      const dateStr = tx.createdAt ? format(new Date(tx.createdAt), "yyyy-MM-dd HH:mm:ss") : "";
      const receiptNo = tx.id || "";
      const custName = tx.Customer?.name || "";
      const memberId = tx.Customer?.memberId || tx.Customer?.nickName || "";
      const phone = tx.Customer?.phone || "";
      const branchId = tx.branchId || tx.Customer?.branchId;
      let branchName = "Unassigned";
      if (branchId === "ONLINE") {
        branchName = "Online";
      } else if (branchId) {
        const shop = shops.find(s => s.id === branchId);
        branchName = shop ? getCleanBranchName(shop.name) : branchId;
      }
      const packageName = meta.packageName || "Member Top-Up";
      const paid = rejected ? 0 : (tx.amount || 0);
      const bonus = rejected ? 0 : (meta.bonusAmount || 0);
      const totalCredit = rejected ? 0 : (meta.totalCredit || (Number(tx.amount || 0) + Number(meta.bonusAmount || 0)));
      const channel = meta.paymentChannel || "Transfer";
      const createdBy = meta.createdBy || "";
      const rejectReason = rejected ? cleanRejectReason(tx.rejectReason) : "";

      csvContent += `"${receiptNo}","${dateStr}","${statusLabel}","${custName.replace(/"/g, '""')}","${memberId}","${phone}","${branchName.replace(/"/g, '""')}","${packageName.replace(/"/g, '""')}",${paid},${bonus},${totalCredit},"${channel}","${createdBy.replace(/"/g, '""')}","${rejectReason.replace(/"/g, '""')}"\n`;
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    const dateRangePart = topupStartDate ? `_${topupStartDate}` : "";
    link.setAttribute("download", `topup_history${dateRangePart}_${format(new Date(), "yyyyMMdd_HHmm")}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`ส่งออกรายการเติมเงิน ${filteredTopUpTxs.length} รายการ เรียบร้อยแล้ว`);
  };

  // Receipt Preview
  const [previewReceipt, setPreviewReceipt] = useState<ReceiptData | null>(null);
  const [previewReceiptOpen, setPreviewReceiptOpen] = useState(false);

  // Slip Image Preview
  const [previewSlipModalOpen, setPreviewSlipModalOpen] = useState(false);
  const [previewSlipUrl, setPreviewSlipUrl] = useState<string | null>(null);
  const [previewSlipTitle, setPreviewSlipTitle] = useState("");

  // Retroactive Slip Upload State
  const [uploadSlipModalOpen, setUploadSlipModalOpen] = useState(false);
  const [selectedTxForUpload, setSelectedTxForUpload] = useState<{
    id: string;
    customerName: string;
    customerId: string;
    currentSlipUrl: string | null;
  } | null>(null);
  const [uploadedSlipFile, setUploadedSlipFile] = useState<File | null>(null);
  const [uploadedSlipPreviewUrl, setUploadedSlipPreviewUrl] = useState<string | null>(null);
  const [isUploadingSlip, setIsUploadingSlip] = useState(false);
  const [slipUploadProgress, setSlipUploadProgress] = useState(0);
  const slipFileInputRef = useRef<HTMLInputElement>(null);

  const openUploadSlipModal = (tx: any, customerName: string, currentSlipUrl: string | null) => {
    setSelectedTxForUpload({
      id: tx.id,
      customerName,
      customerId: tx.memberId,
      currentSlipUrl,
    });
    setUploadedSlipFile(null);
    setUploadedSlipPreviewUrl(currentSlipUrl || null);
    setIsUploadingSlip(false);
    setSlipUploadProgress(0);
    setUploadSlipModalOpen(true);
  };

  const handleSelectSlipFile = (file: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("กรุณาเลือกไฟล์รูปภาพเท่านั้น");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("ขนาดไฟล์ต้องไม่เกิน 10MB");
      return;
    }
    setUploadedSlipFile(file);
    const objectUrl = URL.createObjectURL(file);
    setUploadedSlipPreviewUrl(objectUrl);
  };

  const handleSaveRetroactiveSlip = async () => {
    if (!selectedTxForUpload) return;
    if (!uploadedSlipFile && !uploadedSlipPreviewUrl) {
      toast.error("กรุณาเลือกรูปภาพสลิป");
      return;
    }

    if (!uploadedSlipFile && uploadedSlipPreviewUrl === selectedTxForUpload.currentSlipUrl) {
      setUploadSlipModalOpen(false);
      return;
    }

    setIsUploadingSlip(true);
    setSlipUploadProgress(15);

    try {
      let finalUrl = selectedTxForUpload.currentSlipUrl || "";
      if (uploadedSlipFile) {
        const compressedFile = await compressImage(uploadedSlipFile, 1600, 1600, 0.85);
        const tempEntityId = selectedTxForUpload.customerId ? `customer-${selectedTxForUpload.customerId}` : `topup-${Date.now()}`;

        try {
          const signRes = await fetch("/api/upload-url", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
            body: JSON.stringify({
              entityType: "job",
              entityId: tempEntityId,
              subType: "proofs",
              contentType: compressedFile.type,
            }),
          });

          if (!signRes.ok) throw new Error("Failed to get upload authorization");
          const { uploadUrl, publicUrl, filePath } = await signRes.json();
          setSlipUploadProgress(50);

          const putRes = await fetch(uploadUrl, {
            method: "PUT",
            headers: { "Content-Type": compressedFile.type },
            body: compressedFile,
          });

          if (!putRes.ok) throw new Error("Cloud upload failed");
          finalUrl = publicUrl || filePath;
        } catch (gcsErr: any) {
          console.warn("GCS Upload fallback to local:", gcsErr?.message);
          setSlipUploadProgress(60);

          const formData = new FormData();
          formData.append("file", compressedFile);
          formData.append("entityType", "job");
          formData.append("entityId", tempEntityId);
          formData.append("subType", "proofs");

          const localRes = await fetch("/api/upload-local", {
            method: "POST",
            headers: { ...getClientAuthHeaders() },
            body: formData,
          });

          if (!localRes.ok) {
            const errData = await localRes.json().catch(() => ({}));
            throw new Error(errData.error || "Upload failed");
          }

          const localData = await localRes.json();
          finalUrl = localData.publicUrl;
        }
      }

      setSlipUploadProgress(90);

      await updateTopUpTransactionSlipAction({
        transactionId: selectedTxForUpload.id,
        slipImageUrl: finalUrl,
        userId: user?.id,
        userName: user?.name || "Admin",
      });

      setSlipUploadProgress(100);
      toast.success("อัปโหลดและบันทึกรูปสลิปเรียบร้อยแล้ว");
      setUploadSlipModalOpen(false);
      fetchTopUps();
    } catch (err: any) {
      console.error("Failed to upload slip:", err);
      toast.error(`เกิดข้อผิดพลาดในการอัปโหลดสลิป: ${err?.message || "Unknown error"}`);
    } finally {
      setIsUploadingSlip(false);
      setSlipUploadProgress(0);
    }
  };

  // Support Ctrl+V paste when upload slip modal is open
  useEffect(() => {
    if (!uploadSlipModalOpen) return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            handleSelectSlipFile(file);
            toast.info("วางรูปภาพจาก Clipboard เรียบร้อย");
            break;
          }
        }
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [uploadSlipModalOpen]);


  const fetchTopUps = () => {
    setIsLoadingTopUps(true);
    getTopUpTransactionsAction({ includeRejected: true })
      .then(txs => setAllTopUpTxs(txs || []))
      .catch(e => console.error("Failed to load top-up transactions:", e))
      .finally(() => setIsLoadingTopUps(false));
  };

  useEffect(() => {
    fetchTopUps();
  }, []);

  // Reset page to 1 when search, tab, or brand filters change
  useEffect(() => {
    setCurrentPage(1);
    if (activeTab === "topup_history" || activeTab === "customer_report") {
      fetchTopUps();
    }
  }, [searchTerm, activeTab, selectedBrand, selectedBranch]);
  // Fetch full customer jobs and wallet adjustments history on-demand from DB when selected in Customer Report
  useEffect(() => {
    if (!selectedCustomerForReport) {
      setReportCustomerJobs([]);
      setReportCustomerAdjustments([]);
      return;
    }
    let isCancelled = false;
    setIsLoadingReportJobs(true);
    const activeDateFrom =
      reportDateRange === "custom" && reportCustomStartDate ? reportCustomStartDate : undefined;
    Promise.all([
      getCustomerJobsAction(selectedCustomerForReport.id, selectedCustomerForReport.phone, {
        dateFrom: activeDateFrom,
      }),
      getCustomerWalletAdjustmentsAction(selectedCustomerForReport.id)
    ])
      .then(([resJobs, resAdjustments]) => {
        if (!isCancelled) {
          setReportCustomerJobs(resJobs || []);
          setReportCustomerAdjustments(resAdjustments || []);
        }
      })
      .catch((err) => {
        console.error("Failed to load customer report data:", err);
        if (!isCancelled) {
          setReportCustomerJobs([]);
          setReportCustomerAdjustments([]);
        }
      })
      .finally(() => {
        if (!isCancelled) setIsLoadingReportJobs(false);
      });

    return () => {
      isCancelled = true;
    };
  }, [selectedCustomerForReport?.id, selectedCustomerForReport?.phone, selectedCustomerForReport?.creditBalance, selectedCustomerForReport?.updatedAt, reportDateRange, reportCustomStartDate]);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);

  // Profile Dialog State
  const [profileOpen, setProfileOpen] = useState(false);
  const [selectedProfileCustomer, setSelectedProfileCustomer] = useState<Customer | null>(null);

  // Top Up / Adjust State
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [topUpCustomer, setTopUpCustomer] = useState<Customer | null>(null);
  const [adjustMode, setAdjustMode] = useState<"add" | "deduct">("add");
  const [topUpAmount, setTopUpAmount] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [adjustExpiryDate, setAdjustExpiryDate] = useState("");
  const [adjustLoading, setAdjustLoading] = useState(false);

  useEffect(() => {
    if (topUpOpen && topUpCustomer) {
      const d = topUpCustomer.memberExpiryDate
        ? new Date(topUpCustomer.memberExpiryDate).toISOString().split("T")[0]
        : "";
      setAdjustExpiryDate(d);
    }
  }, [topUpOpen, topUpCustomer]);

  const handleTopUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdjustBalance) {
      toast.error("คุณไม่มีสิทธิ์ในการปรับยอดเงิน Wallet (No permission to adjust wallet)");
      return;
    }
    if (!topUpCustomer) return;
    const rawAmount = parseFloat(topUpAmount);
    if (isNaN(rawAmount) || rawAmount === 0) {
      toast.error("กรุณาระบุจำนวนเงินที่ต้องการปรับยอด");
      return;
    }
    if (!adjustReason.trim()) {
      toast.error("กรุณาระบุเหตุผลในการปรับยอดเงิน (Reason is required)");
      return;
    }
    const currentBalance = topUpCustomer.creditBalance || 0;
    // If user explicitly typed a negative number, treat as deduction
    const delta = rawAmount < 0 
      ? rawAmount 
      : (adjustMode === "add" ? rawAmount : -rawAmount);
    const newBalance = Math.round((currentBalance + delta) * 100) / 100;
    const isAdd = delta >= 0;
    
    setAdjustLoading(true);
    try {
      const updates: any = {
        creditBalance: newBalance,
        creditBalanceDelta: delta,
        walletTxType: isAdd ? 'ADJUST_ADD' : 'ADJUST_DEDUCT',
        walletRefType: 'manual',
        adjustReason: adjustReason.trim() || undefined,
        reason: adjustReason.trim() || undefined,
        actorId: user?.id,
        actorName: user?.name || user?.email || "Admin",
        actorRole: user?.role
      };

      if (adjustExpiryDate) {
        updates.memberExpiryDate = new Date(`${adjustExpiryDate}T23:59:59`);
        if (!topUpCustomer.isMember) {
          updates.isMember = true;
        }
      } else {
        updates.memberExpiryDate = null;
      }

      await customerStore.updateCustomer(topUpCustomer.id, updates);

      const expiryInfo = adjustExpiryDate 
        ? ` (วันหมดอายุ: ${format(new Date(`${adjustExpiryDate}T23:59:59`), "dd/MM/yyyy")})` 
        : "";

      toast.success(
        `${isAdd ? "เพิ่มยอดเงิน" : "หักยอดเงิน"} ฿${Math.abs(delta).toLocaleString(undefined, { minimumFractionDigits: 2 })} — ยอดคงเหลือใหม่: ${formatBaht(newBalance)}${expiryInfo}`
      );
      setTopUpOpen(false);
      setTopUpAmount("");
      setAdjustReason("");
      setAdjustExpiryDate("");
      setAdjustMode("add");
    } catch (err: any) {
      toast.error(err?.message || "เกิดข้อผิดพลาด กรุณาลองใหม่");
    } finally {
      setAdjustLoading(false);
    }
  };



  const openForm = (customer?: Customer) => {
    setEditingCustomer(customer || null);
    setDialogOpen(true);
  };

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Are you sure you want to delete customer "${name}"?`)) return;
    try {
      await customerStore.deleteCustomer(id, { id: user?.id, name: user?.name || user?.email || "Admin" });
      toast.success(`ลบลูกค้า "${name}" เรียบร้อยแล้ว`);
    } catch (err: any) {
      console.error("Delete customer error:", err);
      toast.error(err?.message || `ไม่สามารถลบลูกค้า "${name}" ได้ (อาจมีออเดอร์หรือประวัติที่ต้องจัดการก่อน)`);
    }
  };

  // Detailed Customer Analytics (Jobs count, total spent/LTV, and Last Active date)
  const customerAnalytics = useMemo(() => {
    const analytics: Record<string, { jobsCount: number; ltv: number; lastActiveDate?: Date }> = {};
    
    // Maps for O(1) lookups
    const customerById = new Map<string, Customer>();
    const customerByPhone = new Map<string, Customer>();
    const customerByName = new Map<string, Customer>();
    
    customers.forEach(c => {
      analytics[c.id] = { jobsCount: 0, ltv: 0 };
      customerById.set(c.id, c);
      if (isValidPhoneNumber(c.phone)) customerByPhone.set(c.phone, c);
      if (c.name) customerByName.set(c.name.toUpperCase().trim(), c);
    });
    
    jobs.forEach(job => {
      let matchedCustomer: Customer | undefined;
      
      if (job.customerId) {
        matchedCustomer = customerById.get(job.customerId);
        if (matchedCustomer && job.customerName) {
          const jName = job.customerName.toUpperCase().trim();
          const cName = (matchedCustomer.name || "").toUpperCase().trim();
          if (jName && cName && jName !== cName && !jName.includes(cName) && !cName.includes(jName)) {
            const byName = customerByName.get(jName);
            if (byName) matchedCustomer = byName;
          }
        }
      }
      if (!matchedCustomer && job.customerName) {
        matchedCustomer = customerByName.get(job.customerName.toUpperCase().trim());
      }
      if (!matchedCustomer && isValidPhoneNumber(job.customerPhone)) {
        matchedCustomer = customerByPhone.get(job.customerPhone);
      }

      
      if (matchedCustomer) {
        const stats = analytics[matchedCustomer.id];
        if (stats) {
          const isPaidOrCompleted = job.status === "completed" || (job.status !== "cancel" && (isJobFullyPaid(job) || job.isShopPaid === true));
          if (isPaidOrCompleted) {
            stats.jobsCount += 1;
            stats.ltv += (job.totalAmount || job.fee || 0);
          }
          const jobDate = new Date(job.createdAt);
          if (!stats.lastActiveDate || jobDate > stats.lastActiveDate) {
            stats.lastActiveDate = jobDate;
          }
        }
      }
    });
    
    return analytics;
  }, [jobs, customers]);

  // Filtered customer subset based on active Brand & Branch filters (for summary cards & counts)
  const filteredForMetrics = useMemo(() => {
    return customers.filter(c => {
      if (selectedBrand !== "all") {
        const custBrand = c.brand || "that_laundry_shop";
        if (custBrand !== selectedBrand) return false;
      }
      if (selectedBranch !== "all") {
        if (selectedBranch === "unassigned") {
          if (c.branchId && c.branchId.trim() !== "") return false;
        } else {
          if (c.branchId !== selectedBranch) return false;
        }
      }
      return true;
    });
  }, [customers, selectedBrand, selectedBranch]);

  // Network CRM Insights calculations (single-pass over filteredForMetrics for low CPU/RAM usage)
  const {
    totalNetworkLTV,
    totalCreditBalance,
    activeCreditBalance,
    expiredCreditBalance,
    statsCount,
  } = useMemo(() => {
    let ltvSum = 0;
    let creditSum = 0;
    let activeCreditSum = 0;
    let expiredCreditSum = 0;
    let vip = 0;
    let member = 0;
    let corporate = 0;
    let activeBalance = 0;
    let expiredBalance = 0;
    let expiredMembers = 0;
    let allWalletsCount = 0;

    for (let i = 0; i < filteredForMetrics.length; i++) {
      const c = filteredForMetrics[i];
      const stats = customerAnalytics[c.id];
      if (stats) ltvSum += stats.ltv;

      const bal = c.creditBalance || 0;
      creditSum += bal;

      const expired = isWalletExpired(c);
      if (expired) {
        expiredCreditSum += bal;
        expiredMembers++;
        if (bal > 0) expiredBalance++;
      } else {
        activeCreditSum += bal;
        if (bal > 0) activeBalance++;
      }
      if (bal > 0) allWalletsCount++;

      if (c.isVIP || c.tier === "vip") vip++;
      if (c.isMember || c.tier === "member") member++;
      if (c.isCorporate || c.tier === "corporate") corporate++;
    }

    return {
      totalNetworkLTV: ltvSum,
      totalCreditBalance: creditSum,
      activeCreditBalance: activeCreditSum,
      expiredCreditBalance: expiredCreditSum,
      statsCount: {
        all: filteredForMetrics.length,
        vip,
        member,
        corporate,
        balance: activeBalance,
        activeBalance,
        expiredBalance,
        expiredMembers,
        allWalletsCount,
      },
    };
  }, [filteredForMetrics, customerAnalytics]);

  const brandStats = useMemo(() => {
    let all = 0;
    let tls = 0;
    let noname = 0;
    for (let i = 0; i < customers.length; i++) {
      const c = customers[i];
      if (selectedBranch !== "all") {
        if (selectedBranch === "unassigned") {
          if (c.branchId && c.branchId.trim() !== "") continue;
        } else if (c.branchId !== selectedBranch) {
          continue;
        }
      }
      all++;
      const brand = c.brand || "that_laundry_shop";
      if (brand === "that_laundry_shop") tls++;
      else if (brand === "noname_laundry") noname++;
    }
    return { all, tls, noname };
  }, [customers, selectedBranch]);

  // Lightweight duplicate badge count (runs only for Admin, zero object cloning or sorting)
  const duplicateGroupCount = useMemo(() => {
    if (!isAdmin) return 0;
    const counts = new Map<string, number>();
    let dupGroups = 0;
    for (let i = 0; i < customers.length; i++) {
      const norm = normalizePhone(customers[i].phone);
      if (!norm || norm.length < 8 || norm === "0000000000") continue;
      const next = (counts.get(norm) || 0) + 1;
      counts.set(norm, next);
      if (next === 2) dupGroups++;
    }
    return dupGroups;
  }, [customers, isAdmin]);

  // Group duplicate customers by normalized phone number (Admin Only, lazy-computed only on Duplicates tab)
  const duplicateGroups = useMemo(() => {
    if (!isAdmin || activeTab !== "duplicates") return [];
    const map = new Map<string, (Customer & { jobsCount: number; ltv: number })[]>();

    for (const c of customers) {
      const norm = normalizePhone(c.phone);
      if (!norm || norm.length < 8 || norm === "0000000000") continue;

      const stats = customerAnalytics[c.id] || { jobsCount: 0, ltv: 0 };
      const enriched = { ...c, jobsCount: stats.jobsCount, ltv: stats.ltv };

      const existing = map.get(norm) || [];
      existing.push(enriched);
      map.set(norm, existing);
    }

    const groups: {
      phoneKey: string;
      normalizedPhone: string;
      customers: (Customer & { jobsCount: number; ltv: number })[];
      isRapidDuplicate: boolean;
    }[] = [];

    for (const [normPhone, list] of map.entries()) {
      if (list.length > 1) {
        // Sort inside group: prioritize by most jobs, then highest balance, then older createdAt
        const sortedList = [...list].sort((a, b) => {
          if (b.jobsCount !== a.jobsCount) return b.jobsCount - a.jobsCount;
          const balA = a.creditBalance || 0;
          const balB = b.creditBalance || 0;
          if (balB !== balA) return balB - balA;
          return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
        });

        // Check if rapid double-click duplicate (exact name and created within 60s)
        let isRapid = false;
        if (list.length === 2) {
          const [c1, c2] = list;
          const n1 = (c1.name || "").trim().toUpperCase();
          const n2 = (c2.name || "").trim().toUpperCase();
          const t1 = new Date(c1.createdAt || 0).getTime();
          const t2 = new Date(c2.createdAt || 0).getTime();
          if (n1 === n2 && Math.abs(t1 - t2) <= 60000) {
            isRapid = true;
          }
        }

        groups.push({
          phoneKey: normPhone,
          normalizedPhone: normPhone,
          customers: sortedList,
          isRapidDuplicate: isRapid,
        });
      }
    }

    // Sort groups: rapid duplicates first, then groups with most records
    return groups.sort((a, b) => {
      if (a.isRapidDuplicate && !b.isRapidDuplicate) return -1;
      if (!a.isRapidDuplicate && b.isRapidDuplicate) return 1;
      return b.customers.length - a.customers.length;
    });
  }, [customers, customerAnalytics, isAdmin, activeTab]);

  const deferredSearchTerm = useDeferredValue(searchTerm);

  const filteredDuplicateGroups = useMemo(() => {
    if (!deferredSearchTerm.trim()) return duplicateGroups;
    const q = deferredSearchTerm.toLowerCase().trim();
    return duplicateGroups.filter(g => {
      if (g.normalizedPhone.includes(q)) return true;
      return g.customers.some(c => matchCustomerSearch(c, deferredSearchTerm));
    });
  }, [duplicateGroups, deferredSearchTerm]);

  const rapidDuplicateCount = useMemo(() => {
    return duplicateGroups.filter(g => g.isRapidDuplicate).length;
  }, [duplicateGroups]);

  const totalDupPages = Math.ceil(filteredDuplicateGroups.length / dupPageSize) || 1;
  const paginatedDuplicateGroups = useMemo(() => {
    const start = (dupPage - 1) * dupPageSize;
    return filteredDuplicateGroups.slice(start, start + dupPageSize);
  }, [filteredDuplicateGroups, dupPage, dupPageSize]);

  const handleOpenMergeModal = (primary: Customer & { jobsCount: number; ltv: number }, duplicate: Customer & { jobsCount: number; ltv: number }) => {
    if (!isAdmin) {
      toast.error("Only Admin has permission to merge customer accounts");
      return;
    }
    setMergePrimaryCustomer(primary);
    setMergeDuplicateCustomer(duplicate);
    setMergeModalOpen(true);

    // Fetch exact job counts from DB to display true numbers in the modal
    getCustomerJobCountsAction([primary.id, duplicate.id])
      .then((counts) => {
        if (counts[primary.id]) {
          setMergePrimaryCustomer(prev => prev && prev.id === primary.id ? { ...prev, jobsCount: Math.max(prev.jobsCount, counts[primary.id].count) } : prev);
        }
        if (counts[duplicate.id]) {
          setMergeDuplicateCustomer(prev => prev && prev.id === duplicate.id ? { ...prev, jobsCount: Math.max(prev.jobsCount, counts[duplicate.id].count) } : prev);
        }
      })
      .catch((err) => console.error("Failed to load exact job counts for merge modal:", err));
  };

  const handleConfirmMerge = async () => {
    if (!isAdmin) {
      toast.error("Only Admin has permission to merge customer accounts");
      return;
    }
    if (!mergePrimaryCustomer || !mergeDuplicateCustomer) return;
    setIsMerging(true);
    try {
      const res = await customerStore.mergeCustomer(
        mergePrimaryCustomer.id,
        mergeDuplicateCustomer.id,
        { id: user?.id, name: user?.name, role: user?.role }
      );
      if (res.success) {
        toast.success(
          `Accounts merged successfully! Transferred ${res.transferredJobsCount || 0} order(s) and ฿${(res.transferredWalletAmount || 0).toLocaleString()} wallet balance to primary account.`
        );
        setMergeModalOpen(false);
        setMergePrimaryCustomer(null);
        setMergeDuplicateCustomer(null);
      } else {
        toast.error(res.error || "Failed to merge customer accounts");
      }
    } catch (err: any) {
      console.error("Merge error:", err);
      toast.error(err?.message || "Failed to merge customer accounts");
    } finally {
      setIsMerging(false);
    }
  };

  const handleConfirmBatchMerge = async () => {
    if (!isAdmin) {
      toast.error("Only Admin has permission to merge customer accounts");
      return;
    }
    setIsBatchMerging(true);
    try {
      const res = await customerStore.batchMergeObviousDuplicates({
        id: user?.id,
        name: user?.name,
        role: user?.role,
      });
      if (res.success) {
        toast.success(`Auto-merged ${res.mergedCount} account(s) successfully!`);
        setBatchMergeModalOpen(false);
      } else {
        toast.error(res.error || "Failed to auto-merge accounts");
      }
    } catch (err: any) {
      console.error("Batch merge error:", err);
      toast.error(err?.message || "Failed to auto-merge accounts");
    } finally {
      setIsBatchMerging(false);
    }
  };

  // Combined search, brand & tag filtering
  const filteredCustomers = useMemo(() => {
    return customers.filter(c => {
      // 0. Brand filter
      if (selectedBrand !== "all") {
        const custBrand = c.brand || "that_laundry_shop";
        if (custBrand !== selectedBrand) return false;
      }

      // 0.1 Branch filter (สาขาที่ set ไว้ใน CRM)
      if (selectedBranch !== "all") {
        if (selectedBranch === "unassigned") {
          if (c.branchId && c.branchId.trim() !== "") return false;
        } else {
          if (c.branchId !== selectedBranch) return false;
        }
      }

      // 1. Search filter
      if (deferredSearchTerm.trim() && !matchCustomerSearch(c, deferredSearchTerm)) {
        return false;
      }

      // 2. Tab filter
      if (activeTab === "vip") return Boolean(c.isVIP || c.tier === "vip");
      if (activeTab === "member") return Boolean(c.isMember || c.tier === "member" || c.tier === "vip");
      if (activeTab === "corporate") return Boolean(c.isCorporate || c.tier === "corporate");
      if (activeTab === "balance") return (c.creditBalance || 0) > 0 && !isWalletExpired(c);
      if (activeTab === "expired_wallets") return (c.creditBalance || 0) > 0 && isWalletExpired(c);
      
      return true;
    });
  }, [customers, deferredSearchTerm, activeTab, selectedBrand, selectedBranch]);

  // Sort by selected criteria or default (LTV descending, or balance descending for wallet tabs),
  // with createdAt descending as a tie-breaker so newly created customers are never buried.
  const sortedCustomers = useMemo(() => {
    const getCreatedMs = (c: Customer) => {
      if (!c.createdAt) return 0;
      const ms = c.createdAt instanceof Date ? c.createdAt.getTime() : new Date(c.createdAt).getTime();
      return Number.isNaN(ms) ? 0 : ms;
    };

    return [...filteredCustomers].sort((a, b) => {
      const statsA = customerAnalytics[a.id] || { ltv: 0, jobsCount: 0, lastActiveDate: undefined };
      const statsB = customerAnalytics[b.id] || { ltv: 0, jobsCount: 0, lastActiveDate: undefined };

      if (sortBy === "balance") {
        const diff = (b.creditBalance || 0) - (a.creditBalance || 0);
        return diff !== 0 ? diff : getCreatedMs(b) - getCreatedMs(a);
      }
      if (sortBy === "orders") {
        const diff = statsB.jobsCount - statsA.jobsCount;
        return diff !== 0 ? diff : getCreatedMs(b) - getCreatedMs(a);
      }
      if (sortBy === "recent") {
        const tA = statsA.lastActiveDate ? new Date(statsA.lastActiveDate).getTime() : getCreatedMs(a);
        const tB = statsB.lastActiveDate ? new Date(statsB.lastActiveDate).getTime() : getCreatedMs(b);
        return tB - tA;
      }
      if (sortBy === "ltv") {
        const diff = statsB.ltv - statsA.ltv;
        return diff !== 0 ? diff : getCreatedMs(b) - getCreatedMs(a);
      }
      if (activeTab === "expired_wallets" || activeTab === "balance") {
        const diff = (b.creditBalance || 0) - (a.creditBalance || 0);
        return diff !== 0 ? diff : getCreatedMs(b) - getCreatedMs(a);
      }
      const diff = statsB.ltv - statsA.ltv;
      return diff !== 0 ? diff : getCreatedMs(b) - getCreatedMs(a);
    });
  }, [filteredCustomers, customerAnalytics, activeTab, sortBy]);

  const paginatedCustomers = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return sortedCustomers.slice(startIndex, startIndex + pageSize);
  }, [sortedCustomers, currentPage, pageSize]);

  // Top-Up History Filter & Pagination
  const filteredTopUpTxs = useMemo(() => {
    // Calculate start & end timestamps if filters are present
    let startTimestamp: number | null = null;
    let endTimestamp: number | null = null;

    if (topupStartDate) {
      const parts = topupStartDate.split("-").map(Number);
      if (parts.length === 3) {
        const [year, month, day] = parts;
        startTimestamp = new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
      }
    }

    if (topupEndDate) {
      const parts = topupEndDate.split("-").map(Number);
      if (parts.length === 3) {
        const [year, month, day] = parts;
        endTimestamp = new Date(year, month - 1, day, 23, 59, 59, 999).getTime();
      }
    }

    return allTopUpTxs.filter(tx => {
      // Branch filter for Top-Up transactions
      if (selectedBranch !== "all") {
        const txBranch = tx.branchId || tx.Customer?.branchId;
        if (selectedBranch === "unassigned") {
          if (txBranch && txBranch.trim() !== "") return false;
        } else {
          if (txBranch !== selectedBranch) return false;
        }
      }

      // Date Range filter
      if (startTimestamp !== null || endTimestamp !== null) {
        const txTime = new Date(tx.createdAt).getTime();
        if (isNaN(txTime)) return false;
        if (startTimestamp !== null && txTime < startTimestamp) return false;
        if (endTimestamp !== null && txTime > endTimestamp) return false;
      }

      if (!searchTerm.trim()) return true;
      const q = searchTerm.toLowerCase();
      const custName = (tx.Customer?.name || "").toLowerCase();
      const custPhone = (tx.Customer?.phone || "").toLowerCase();
      const idMatch = (tx.id || "").toLowerCase().includes(q);
      let meta: any = {};
      try { meta = JSON.parse(tx.description || "{}"); } catch {}
      const pkgMatch = (meta.packageName || "").toLowerCase().includes(q);
      const chanMatch = (meta.paymentChannel || "").toLowerCase().includes(q);
      return custName.includes(q) || custPhone.includes(q) || idMatch || pkgMatch || chanMatch;
    });
  }, [allTopUpTxs, searchTerm, selectedBranch, topupStartDate, topupEndDate]);

  // Top-Up History Summary Metrics
  const topUpSummary = useMemo(() => {
    let count = 0;
    let rejectedCount = 0;
    let totalPaid = 0;
    let totalBonus = 0;
    let totalCredit = 0;

    for (const tx of filteredTopUpTxs) {
      if (isTopUpRejected(tx)) {
        rejectedCount++;
        continue;
      }
      count++;
      totalPaid += Number(tx.amount || 0);
      let meta: any = {};
      try { meta = JSON.parse(tx.description || "{}"); } catch {}
      const bonus = Number(meta.bonusAmount || 0);
      const credit = Number(meta.totalCredit || (Number(tx.amount || 0) + bonus));
      totalBonus += bonus;
      totalCredit += credit;
    }

    return {
      count,
      rejectedCount,
      totalPaid,
      totalBonus,
      totalCredit,
    };
  }, [filteredTopUpTxs]);

  const paginatedTopUpTxs = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return filteredTopUpTxs.slice(startIndex, startIndex + pageSize);
  }, [filteredTopUpTxs, currentPage, pageSize]);

  // Customer Report Autocomplete Search
  const filteredCustomersForReport = useMemo(() => {
    if (!customerSearchQuery.trim()) return [];
    return customers.filter(c => matchCustomerSearch(c, customerSearchQuery));
  }, [customerSearchQuery, customers]);

  // Customer Report Jobs & Running Balance (merged Jobs + Top-up Transactions)
  const customerJobsForReport = useMemo(() => {
    if (!selectedCustomerForReport) return [];

    const normPhone = (p?: string | null) => (p || "").replace(/\D/g, "");
    const custId = selectedCustomerForReport.id;
    const custPhoneNorm = normPhone(selectedCustomerForReport.phone);

    // 1. Combine server-fetched on-demand customer jobs with in-memory jobs (deduplicating by id)
    const jobMap = new Map<string, any>();
    reportCustomerJobs.forEach(j => {
      jobMap.set(j.id, { ...j, isTopup: false });
    });
    jobs.filter(j =>
      (j.customerId && j.customerId === custId) || 
      (j.customerPhone && custPhoneNorm && custPhoneNorm.length >= 8 && normPhone(j.customerPhone) === custPhoneNorm)
    ).forEach(j => {
      if (!jobMap.has(j.id)) {
        jobMap.set(j.id, { ...j, isTopup: false });
      }
    });
    const rawJobs = Array.from(jobMap.values());

    // 2. Get all top-up transactions for this customer from allTopUpTxs (excluding pending/failed/reversal and duplicate Beam PaymentLink requests)
    const rawCustomerTopups = allTopUpTxs.filter(tx => {
      const matchId = (tx.memberId && tx.memberId === custId) ||
                      (tx.Customer?.id && tx.Customer.id === custId);
      const matchPhone = tx.Customer?.phone && custPhoneNorm && custPhoneNorm.length >= 8 && 
                         normPhone(tx.Customer.phone) === custPhoneNorm;
      if (!matchId && !matchPhone) return false;
      const st = String(tx.status || "COMPLETED").toUpperCase();
      if (st === "PENDING" || st === "FAILED" || st === "CANCELLED" || st === "REJECTED") return false;
      if (String(tx.id || "").toUpperCase().startsWith("REV-")) return false;
      let meta: any = {};
      try { meta = JSON.parse(tx.description || "{}"); } catch {}
      if (meta.originalTxId || /reversal/i.test(meta.reason || "")) return false;
      return true;
    });

    const customerTopups = rawCustomerTopups.filter((tx, idx, arr) => {
      let meta: any = {};
      try { meta = JSON.parse(tx.description || "{}"); } catch {}
      const hasBal = tx.balanceAfter != null || meta.balanceAfter != null;
      if (!hasBal && meta.paymentLinkId) {
        const txTime = new Date(tx.createdAt).getTime();
        const totalCred = Number(meta.totalCredit) || Number(tx.totalCredit) || Number(tx.amount) || 0;
        const hasCompletedTwin = arr.some((other, oIdx) => {
          if (oIdx === idx) return false;
          let oMeta: any = {};
          try { oMeta = JSON.parse(other.description || "{}"); } catch {}
          const oCred = Number(oMeta.totalCredit) || Number(other.totalCredit) || Number(other.amount) || 0;
          const oHasBal = other.balanceAfter != null || oMeta.balanceAfter != null;
          return oHasBal && Math.abs(oCred - totalCred) < 0.01 && Math.abs(new Date(other.createdAt).getTime() - txTime) < 3600000;
        });
        if (hasCompletedTwin) return false;
      }
      return true;
    }).map(tx => {
      let meta: any = {};
      try { meta = JSON.parse(tx.description || "{}"); } catch {}
      return {
        id: tx.id,
        createdAt: tx.createdAt,
        status: "topup",
        isPaid: true,
        isTopup: true,
        isAdjust: false,
        type: "topup",
        totalAmount: Number(tx.totalCredit) || Number(tx.amount) || 0,
        paidAmount: Number(tx.amount) || 0,
        bonusAmount: Number(tx.bonusAmount) || 0,
        paymentChannel: tx.paymentChannel || meta.paymentChannel || "Transfer",
        walletBalanceAfter: tx.balanceAfter != null ? Number(tx.balanceAfter) : (meta.balanceAfter != null ? Number(meta.balanceAfter) : null),
        walletBalanceBefore: tx.balanceBefore != null ? Number(tx.balanceBefore) : (meta.balanceBefore != null ? Number(meta.balanceBefore) : null),
        packageName: tx.packageName || meta.packageName || "Top Up",
        slipImageUrl: tx.slipImageUrl || meta.slipImageUrl || null,
        receiptData: tx.receiptData || meta.receiptData || null,
        branchId: tx.branchId || meta.branchId || null,
        items: [{ name: `TOPUP (${tx.packageName || meta.packageName || "Member Package"})`, quantity: 1 }],
        rawTx: tx,
      };
    });

    // 3. Customer Wallet Adjustments (from reportCustomerAdjustments state)
    const customerAdjustments = reportCustomerAdjustments.map(adj => ({
      ...adj,
      isTopup: false,
      isAdjust: true,
      status: "adjust",
      isPaid: true,
    }));

    // 4. Sort from newest to oldest
    const sorted = [...rawJobs, ...customerTopups, ...customerAdjustments].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    // 5. Determine earliest wallet inception date (first top-up, initial adjust add, or member start date)
    const walletFundingEvents = [...customerTopups, ...customerAdjustments.filter(a => a.adjustMode === "add")].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
    const earliestFundingDate = walletFundingEvents.length > 0 
      ? startOfDay(new Date(walletFundingEvents[0].createdAt)).getTime() 
      : null;
    const memberStartDateMs = selectedCustomerForReport.memberStartDate 
      ? startOfDay(new Date(selectedCustomerForReport.memberStartDate)).getTime() 
      : null;
    const walletInceptionTime = earliestFundingDate != null && memberStartDateMs != null
      ? Math.min(earliestFundingDate, memberStartDateMs)
      : (earliestFundingDate ?? memberStartDateMs);

    // 6. Calculate running balance backwards
    let runningBalance = selectedCustomerForReport.creditBalance || 0;
    
    const mapped = (sorted as any[]).map((item: any) => {
      const itemTime = item.createdAt ? new Date(item.createdAt).getTime() : 0;
      const isBeforeWalletInception = walletInceptionTime != null && itemTime < walletInceptionTime;

      const isTopup = item.isTopup || item.status === "topup";
      const isAdjust = item.isAdjust || item.status === "adjust";
      const isAdd = isAdjust && item.adjustMode === "add";
      const isDeductAdj = isAdjust && item.adjustMode === "deduct";

      const channelStr = (item.paymentChannel || item.paymentMethod || "").toLowerCase();
      const isChannelMember = channelStr.includes("deduct") || channelStr.includes("credit") || channelStr.includes("member");
      
      // A job only truly deducted from wallet if it was created on or after wallet inception
      const isJobDeduct = !isTopup && !isAdjust && item.isPaid && !isBeforeWalletInception && isChannelMember;

      const hasSnapshot = item.walletBalanceAfter !== undefined && item.walletBalanceAfter !== null;
      
      let displayBalance: number | null = null;
      if (isBeforeWalletInception) {
        // If prior to wallet inception/funding, wallet balance is explicitly 0 (while keeping order service usage intact)
        displayBalance = 0;
      } else if (hasSnapshot) {
        displayBalance = Number(item.walletBalanceAfter);
      } else if (isTopup || isJobDeduct || isAdjust) {
        displayBalance = runningBalance;
      }

      const itemCost = Number(item.totalAmount) || Number(item.fee) || 0;

      // Adjust runningBalance backwards for the next (older) step
      if (!isBeforeWalletInception) {
        if (hasSnapshot) {
          if (isTopup) {
            runningBalance = item.walletBalanceBefore != null ? Number(item.walletBalanceBefore) : (Number(item.walletBalanceAfter) - itemCost);
          } else if (isJobDeduct) {
            runningBalance = Number(item.walletBalanceAfter) + itemCost;
          } else if (isAdjust) {
            runningBalance = item.walletBalanceBefore != null 
              ? Number(item.walletBalanceBefore) 
              : (isAdd ? Number(item.walletBalanceAfter) - itemCost : Number(item.walletBalanceAfter) + itemCost);
          } else {
            runningBalance = Number(item.walletBalanceAfter);
          }
        } else {
          if (isTopup || isAdd) {
            runningBalance -= itemCost;
          } else if (isJobDeduct || isDeductAdj) {
            runningBalance += itemCost;
          }
        }
        if (runningBalance < 0) runningBalance = 0;
      } else {
        runningBalance = 0;
      }

      return {
        ...item,
        displayWalletBalance: displayBalance,
        isWalletAffecting: isTopup || isJobDeduct || isAdjust || (isBeforeWalletInception && isChannelMember)
      };
    });

    // 6. Finally, filter by date range, branch, and type filters
    const filteredMapped = mapped.filter(job => {
      if (reportBranchFilter !== "all" && job.branchId && job.branchId !== reportBranchFilter) return false;
      if (!job.createdAt) return false;
      const jobDate = new Date(job.createdAt);
      const today = new Date();

      let dateFilterPassed = true;
      if (reportDateRange === "all") {
        dateFilterPassed = true;
      } else if (reportDateRange === "today") {
        dateFilterPassed = jobDate >= startOfDay(today) && jobDate <= endOfDay(today);
      } else if (reportDateRange === "7days") {
        dateFilterPassed = jobDate >= startOfDay(subDays(today, 7));
      } else if (reportDateRange === "30days") {
        dateFilterPassed = jobDate >= startOfDay(subDays(today, 30));
      } else if (reportDateRange === "month") {
        dateFilterPassed = jobDate.getMonth() === today.getMonth() && jobDate.getFullYear() === today.getFullYear();
      } else if (reportDateRange === "custom") {
        if (reportCustomStartDate) {
          const startMs = new Date(`${reportCustomStartDate}T00:00:00`).getTime();
          if (!isNaN(startMs) && jobDate.getTime() < startMs) dateFilterPassed = false;
        }
        if (reportCustomEndDate) {
          const endMs = new Date(`${reportCustomEndDate}T23:59:59.999`).getTime();
          if (!isNaN(endMs) && jobDate.getTime() > endMs) dateFilterPassed = false;
        }
      }

      if (!dateFilterPassed) return false;

      if (showOnlyTopup && job.status !== "topup") return false;
      if (reportTypeFilter === "topup" && job.status !== "topup") return false;
      if (reportTypeFilter === "adjust" && !job.isAdjust && job.status !== "adjust") return false;
      if (reportTypeFilter === "order" && (job.status === "topup" || job.isAdjust || job.status === "adjust")) return false;
      if (reportTypeFilter === "wallet" && job.status !== "topup" && !job.isAdjust && job.status !== "adjust") return false;

      return true;
    });

    return filteredMapped;
  }, [selectedCustomerForReport, jobs, reportCustomerJobs, allTopUpTxs, reportCustomerAdjustments, reportBranchFilter, reportDateRange, reportCustomStartDate, reportCustomEndDate, showOnlyTopup, reportTypeFilter]);

  const handleExportCustomerStatement = () => {
    if (!selectedCustomerForReport) return;

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

    const periodSummary = (() => {
      if (reportDateRange === "custom" && (reportCustomStartDate || reportCustomEndDate)) {
        return `${reportCustomStartDate || "..."} to ${reportCustomEndDate || "..."}`;
      }
      if (reportDateRange === "today") return `Today (${format(new Date(), "yyyy-MM-dd")})`;
      if (reportDateRange === "7days") return `Last 7 Days (${format(subDays(new Date(), 7), "yyyy-MM-dd")} to ${format(new Date(), "yyyy-MM-dd")})`;
      if (reportDateRange === "30days") return `Last 30 Days (${format(subDays(new Date(), 30), "yyyy-MM-dd")} to ${format(new Date(), "yyyy-MM-dd")})`;
      if (reportDateRange === "month") return `This Month (${format(new Date(), "yyyy-MM")})`;
      return "All Time";
    })();

    let totalBeforeVat = 0;
    let totalVat = 0;
    let totalAfterVat = 0;

    const rows: string[][] = [
      ["Customer Statement", selectedCustomerForReport.name],
      ["Phone", selectedCustomerForReport.phone || "-"],
      ["Period", periodSummary],
      ["Current Credit Balance (THB)", (Number(selectedCustomerForReport.creditBalance) || 0).toFixed(2)],
      [],
      [
        "Date",
        "Transaction ID",
        "Type",
        "Details / Items",
        "VAT Type",
        "ก่อน VAT (Before VAT)",
        "VAT",
        "หลัง VAT (After VAT)",
        "Payment Channel",
        "Wallet Balance After",
        "Status",
      ],
    ];

    customerJobsForReport.forEach((job: any) => {
      const dateStr = job.createdAt ? format(new Date(job.createdAt), "yyyy-MM-dd HH:mm:ss") : "";
      const isTopup = job.status === "topup";
      const isAdjust = job.isAdjust || job.status === "adjust";
      const typeStr = isTopup
        ? "Wallet Topup"
        : isAdjust
          ? (job.adjustMode === "add" ? "Wallet Adjust (Credit +)" : "Wallet Adjust (Debit -)")
          : "Laundry Service";
      const channelStr = isAdjust
        ? (job.paymentChannel || `Adjust (${job.actorName || "Manual"})`)
        : isTopup
          ? (job.paymentChannel || "Transfer")
          : (job.paymentChannel || job.paymentMethod || "-");
      const detailsStr = isAdjust
        ? (job.reason || "Manual adjustment")
        : isTopup
          ? (job.packageName || "Member Package")
          : (job.items || []).map((it: any) => `${it.name} (x${it.quantity})`).join("; ");

      const afterVat = round2(Math.max(0, Number(job.totalAmount) || 0));
      let vatTypeLabel = "-";
      let beforeVat = afterVat;
      let vatAmount = 0;

      if (!isTopup && !isAdjust) {
        let vatType = "none";
        let vatRate = 0;
        const remarkStr = String(job.remark || "");
        const vatMatch = remarkStr.match(/VAT:\s*(inclusive|exclusive|none)\s*\((\d+(?:\.\d+)?)%\)/i);
        if (vatMatch) {
          vatType = vatMatch[1].toLowerCase();
          vatRate = parseFloat(vatMatch[2]) || 0;
        } else if (job.proformaCartHash) {
          try {
            const parsedHash = JSON.parse(job.proformaCartHash);
            if (parsedHash?.vatType) {
              vatType = String(parsedHash.vatType).toLowerCase();
              vatRate = Number(parsedHash.vatRate) || 0;
            }
          } catch {}
        }

        if ((vatType === "exclusive" || vatType === "inclusive") && vatRate > 0 && afterVat > 0) {
          beforeVat = round2(afterVat / (1 + vatRate / 100));
          vatAmount = round2(afterVat - beforeVat);
          vatTypeLabel = vatType === "exclusive" ? `EXC VAT ${vatRate}%` : `INC VAT ${vatRate}%`;
        } else {
          vatTypeLabel = "No VAT";
        }
      }

      const isCancelledJob = String(job.status || "").toLowerCase() === "cancel";
      if (!isCancelledJob) {
        totalBeforeVat = round2(totalBeforeVat + beforeVat);
        totalVat = round2(totalVat + vatAmount);
        totalAfterVat = round2(totalAfterVat + afterVat);
      }

      rows.push([
        dateStr,
        String(job.id || ""),
        typeStr,
        detailsStr,
        vatTypeLabel,
        beforeVat.toFixed(2),
        vatAmount.toFixed(2),
        afterVat.toFixed(2),
        channelStr,
        (Number(job.displayWalletBalance) || 0).toFixed(2),
        String(job.status || ""),
      ]);
    });

    rows.push([
      "",
      "",
      "TOTAL (Excluding Cancelled)",
      `${customerJobsForReport.filter((j: any) => String(j.status || "").toLowerCase() !== "cancel").length} items`,
      "",
      totalBeforeVat.toFixed(2),
      totalVat.toFixed(2),
      totalAfterVat.toFixed(2),
      "",
      "",
      "",
    ]);

    const csvText = rows.map((r) => r.map(esc).join(",")).join("\n");
    const blob = new Blob(["\uFEFF" + csvText], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const rangeTag =
      reportCustomStartDate || reportCustomEndDate
        ? `_${reportCustomStartDate || "start"}_to_${reportCustomEndDate || "end"}`
        : reportDateRange !== "all"
          ? `_${reportDateRange}`
          : "";
    link.download = `customer_statement_${selectedCustomerForReport.name.replace(/\s+/g, "_")}${rangeTag}_${format(new Date(), "yyyyMMdd")}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const totalItems = activeTab === "topup_history" ? filteredTopUpTxs.length : sortedCustomers.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  const getPageNumbers = () => {
    const pages: (number | string)[] = [];
    const maxVisiblePages = 5;
    
    if (totalPages <= maxVisiblePages) {
      for (let i = 1; i <= totalPages; i++) {
        pages.push(i);
      }
    } else {
      pages.push(1);
      const start = Math.max(2, currentPage - 1);
      const end = Math.min(totalPages - 1, currentPage + 1);
      
      if (start > 2) {
        pages.push("...");
      }
      
      for (let i = start; i <= end; i++) {
        pages.push(i);
      }
      
      if (end < totalPages - 1) {
        pages.push("...");
      }
      
      pages.push(totalPages);
    }
    return pages;
  };

  return (
    <div className={`bg-slate-50/50 ${screenFit === "fit" ? "h-[calc(100vh-4rem)] max-h-[calc(100vh-4rem)] overflow-hidden flex flex-col p-3 sm:p-4 gap-2.5 min-h-0" : "flex-1 overflow-auto p-6 lg:p-8 space-y-6"}`}>
      
      {/* ─── Executive Command Header ───────────────────────────────────────── */}
      <div className={`bg-white rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0 ${screenFit === "fit" ? "px-3.5 py-2.5" : "p-4 sm:p-5"}`}>
        <div className="flex items-center gap-3">
          <div className={`bg-gradient-to-br from-indigo-600 to-violet-600 text-white rounded-xl flex items-center justify-center shrink-0 shadow-xs shadow-indigo-200 ${screenFit === "fit" ? "w-9 h-9" : "w-11 h-11 rounded-2xl"}`}>
            <Database size={screenFit === "fit" ? 18 : 22} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className={`font-black text-slate-900 tracking-tight leading-tight ${screenFit === "fit" ? "text-base sm:text-lg" : "text-xl sm:text-2xl"}`}>
                Customer Database & CRM
              </h1>
              <span className="bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[11px] font-black px-2.5 py-0.5 rounded-full shrink-0">
                {customers.length.toLocaleString()} {customers.length === 1 ? "Profile" : "Profiles"}
              </span>
              {pendingWalletMap.total > 0 && canApproveWallet && (
                <button
                  type="button"
                  onClick={() => { setActiveTab("wallet_approvals"); setCurrentPage(1); }}
                  className="bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-bold px-2.5 py-0.5 rounded-full flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <ShieldCheck size={12} className="text-amber-600" />
                  <span>{pendingWalletMap.total} Pending Approval{pendingWalletMap.total > 1 ? "s" : ""}</span>
                </button>
              )}
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500 font-medium mt-0.5">
              Unified customer profiles, member credit wallets, custom pricing tiers, and lifetime value analytics
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Table vs Card Grid Switcher */}
          {activeTab !== "customer_report" && activeTab !== "wallet_approvals" && activeTab !== "duplicates" && activeTab !== "topup_history" && activeTab !== "vendors" && activeTab !== "recurring_orders" && (
            <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => setViewLayout("table")}
                className={`flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                  viewLayout === "table"
                    ? "bg-white text-indigo-600 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
                title="High-Clarity Table View"
              >
                <List size={13} />
                <span className="hidden sm:inline">Table</span>
              </button>
              <button
                type="button"
                onClick={() => setViewLayout("grid")}
                className={`flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                  viewLayout === "grid"
                    ? "bg-white text-indigo-600 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
                title="Customer Card Grid View"
              >
                <LayoutGrid size={13} />
                <span className="hidden sm:inline">Cards</span>
              </button>
            </div>
          )}

          <Button 
            onClick={() => onTopUp ? onTopUp() : setTopUpOpen(true)} 
            className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-2xs transition-all rounded-xl h-9 px-3.5 text-xs cursor-pointer"
          >
            <Wallet size={14} />
            <span>+ Top Up Wallet</span>
          </Button>
          <Button 
            onClick={() => openForm()} 
            className="gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-2xs transition-all rounded-xl h-9 px-3.5 text-xs cursor-pointer"
          >
            <UserPlus size={14} />
            <span>+ Add Customer</span>
          </Button>
        </div>
      </div>

      {/* ─── Modern Color-Accented Analytics KPI Strip ──────────────────────── */}
      <motion.div 
        variants={containerVariants} 
        initial="hidden" 
        animate="visible"
        className={`shrink-0 ${
          screenFit === "fit"
            ? "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5"
            : "grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3.5"
        }`}
      >
        {/* Card 1: Total Customers */}
        <motion.div 
          variants={itemVariants} 
          onClick={() => { setActiveTab("all"); setCurrentPage(1); }}
          className={`bg-white border border-slate-200/90 border-t-4 border-t-indigo-500 shadow-2xs relative overflow-hidden group cursor-pointer hover:border-slate-300 hover:shadow-xs transition-all ${
            activeTab === "all" ? "ring-2 ring-indigo-500/20" : ""
          } ${screenFit === "fit" ? "rounded-2xl p-3" : "rounded-2xl p-4"}`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-slate-400 text-[10px] font-black uppercase tracking-wider">Total Customers</span>
            <div className="w-7 h-7 bg-indigo-50 text-indigo-600 rounded-lg flex items-center justify-center shrink-0">
              <Users size={14} />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <h3 className={`font-black text-slate-900 tracking-tight ${screenFit === "fit" ? "text-xl" : "text-2xl"}`}>
              {statsCount.all.toLocaleString()}
            </h3>
            <span className="text-[11px] text-slate-400 font-semibold">profiles</span>
          </div>
          <div className="flex flex-wrap items-center gap-1 mt-2 pt-2 border-t border-slate-100">
            <span className="bg-amber-50 text-amber-800 border border-amber-200/70 font-bold text-[9.5px] px-1.5 py-0.2 rounded-md">
              ⭐ VIP {statsCount.vip}
            </span>
            <span className="bg-indigo-50 text-indigo-800 border border-indigo-200/70 font-bold text-[9.5px] px-1.5 py-0.2 rounded-md">
              👑 Member {statsCount.member}
            </span>
            <span className="bg-slate-100 text-slate-700 border border-slate-200 font-bold text-[9.5px] px-1.5 py-0.2 rounded-md">
              🏢 Corp {statsCount.corporate}
            </span>
          </div>
        </motion.div>
        
        {/* Card 2: Total Wallet Balance */}
        <motion.div 
          variants={itemVariants} 
          onClick={() => { setActiveTab("balance"); setCurrentPage(1); }}
          className={`bg-white border border-slate-200/90 border-t-4 border-t-sky-500 shadow-2xs relative overflow-hidden group cursor-pointer hover:border-slate-300 hover:shadow-xs transition-all ${
            screenFit === "fit" ? "rounded-2xl p-3" : "rounded-2xl p-4"
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400 text-[10px] font-black uppercase tracking-wider">Credit Wallet</span>
              <span className="text-[9px] font-bold text-sky-700 bg-sky-50 border border-sky-200/60 px-1.5 py-0.1 rounded-full">ยอดรวม</span>
            </div>
            <div className="w-7 h-7 bg-sky-50 text-sky-600 rounded-lg flex items-center justify-center shrink-0">
              <Coins size={14} />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <h3 className={`font-black tracking-tight ${screenFit === "fit" ? "text-xl" : "text-2xl"} ${totalCreditBalance < 0 ? "text-rose-600" : "text-slate-900"}`}>
              {formatBaht(totalCreditBalance)}
            </h3>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium mt-2 pt-2 border-t border-slate-100">
            <span><strong className="text-sky-700">{statsCount.allWalletsCount}</strong> total wallets</span>
            <span className="text-[10px] font-bold text-slate-400">
              {totalCreditBalance > 0 ? `${Math.round((activeCreditBalance / totalCreditBalance) * 100)}% active` : "0%"}
            </span>
          </div>
        </motion.div>

        {/* Card 3: Active Balance */}
        <motion.div 
          variants={itemVariants} 
          onClick={() => { setActiveTab("balance"); setCurrentPage(1); }}
          className={`bg-white border border-slate-200/90 border-t-4 border-t-emerald-500 shadow-2xs relative overflow-hidden group cursor-pointer hover:border-slate-300 hover:shadow-xs transition-all ${
            activeTab === "balance" ? "ring-2 ring-emerald-500/20" : ""
          } ${screenFit === "fit" ? "rounded-2xl p-3" : "rounded-2xl p-4"}`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-1.5">
              <span className="text-emerald-700 text-[10px] font-black uppercase tracking-wider">Active Balance</span>
              <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/60 px-1.5 py-0.1 rounded-full">ใช้งานได้</span>
            </div>
            <div className="w-7 h-7 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center shrink-0">
              <Wallet size={14} />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <h3 className={`font-black tracking-tight ${screenFit === "fit" ? "text-xl" : "text-2xl"} ${activeCreditBalance < 0 ? "text-rose-600" : "text-emerald-600"}`}>
              {formatBaht(activeCreditBalance)}
            </h3>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium mt-2 pt-2 border-t border-slate-100">
            <span><strong className="text-emerald-600">{statsCount.activeBalance}</strong> active wallets</span>
            <span className="text-[10px] font-bold text-emerald-600">Valid membership</span>
          </div>
        </motion.div>

        {/* Card 4: Credit Expired */}
        <motion.div 
          variants={itemVariants} 
          onClick={() => { setActiveTab("expired_wallets"); setCurrentPage(1); }}
          className={`bg-white border border-slate-200/90 border-t-4 border-t-rose-500 shadow-2xs relative overflow-hidden group cursor-pointer hover:border-slate-300 hover:shadow-xs transition-all ${
            activeTab === "expired_wallets" ? "ring-2 ring-rose-500/20" : ""
          } ${screenFit === "fit" ? "rounded-2xl p-3" : "rounded-2xl p-4"}`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-1.5">
              <span className="text-rose-600 text-[10px] font-black uppercase tracking-wider">Credit Expired</span>
              <span className="text-[9px] font-bold text-rose-600 bg-rose-50 border border-rose-200/60 px-1.5 py-0.1 rounded-full">หมดอายุ</span>
            </div>
            <div className="w-7 h-7 bg-rose-50 text-rose-600 rounded-lg flex items-center justify-center shrink-0">
              <Clock size={14} />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <h3 className={`font-black text-rose-600 tracking-tight ${screenFit === "fit" ? "text-xl" : "text-2xl"}`}>
              {formatBaht(expiredCreditBalance)}
            </h3>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium mt-2 pt-2 border-t border-slate-100">
            <span><strong className="text-rose-600">{statsCount.expiredBalance}</strong> expired wallets</span>
            <span className="text-[10px] font-bold text-rose-500">Needs renewal</span>
          </div>
        </motion.div>

        {/* Card 5: Customer LTV */}
        <motion.div 
          variants={itemVariants} 
          onClick={() => { setActiveTab("customer_report"); }}
          className={`bg-white border border-slate-200/90 border-t-4 border-t-violet-600 shadow-2xs relative overflow-hidden group cursor-pointer hover:border-slate-300 hover:shadow-xs transition-all col-span-2 sm:col-span-1 ${
            activeTab === "customer_report" ? "ring-2 ring-violet-500/20" : ""
          } ${screenFit === "fit" ? "rounded-2xl p-3" : "rounded-2xl p-4"}`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-1.5">
              <span className="text-violet-700 text-[10px] font-black uppercase tracking-wider">Customer LTV</span>
              <span className="text-[9px] font-bold text-violet-700 bg-violet-50 border border-violet-200/60 px-1.5 py-0.1 rounded-full">สะสม</span>
            </div>
            <div className="w-7 h-7 bg-violet-50 text-violet-600 rounded-lg flex items-center justify-center shrink-0">
              <TrendingUp size={14} />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <h3 className={`font-black text-slate-900 tracking-tight ${screenFit === "fit" ? "text-xl" : "text-2xl"}`}>
              ฿{totalNetworkLTV.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </h3>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium mt-2 pt-2 border-t border-slate-100">
            <span>Completed orders LTV</span>
            <span className="text-[10px] font-bold text-violet-600">Statement →</span>
          </div>
        </motion.div>
      </motion.div>

      {/* ─── Unified Segment & Operations Command Bar ───────────────────────── */}
      <div className={`shrink-0 bg-white rounded-2xl border border-slate-200/90 shadow-2xs ${screenFit === "fit" ? "p-2.5 space-y-2" : "p-3.5 sm:p-4 space-y-3"}`}>
        {/* Top Row: Customer Segments (Left) + Wallet & Operations Views (Right) */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2">
          {/* Customer Segment Pills */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-100/80 p-1 rounded-xl border border-slate-200/60 w-fit max-w-full">
            <button
              onClick={() => { setActiveTab("all"); setCurrentPage(1); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "all"
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-white/70"
              }`}
            >
              <Users size={13} />
              <span>All</span>
              <span className={`text-[10px] font-black px-1.5 py-0.1 rounded-full ${activeTab === "all" ? "bg-white/20 text-white" : "bg-slate-200/80 text-slate-600"}`}>
                {statsCount.all}
              </span>
            </button>

            <button
              onClick={() => { setActiveTab("vip"); setCurrentPage(1); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "vip"
                  ? "bg-amber-500 text-white shadow-2xs"
                  : "text-slate-600 hover:text-amber-800 hover:bg-white/70"
              }`}
            >
              <Star size={13} className={activeTab === "vip" ? "fill-white text-white" : "fill-amber-400 text-amber-500"} />
              <span>VIP</span>
              <span className={`text-[10px] font-black px-1.5 py-0.1 rounded-full ${activeTab === "vip" ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800"}`}>
                {statsCount.vip}
              </span>
            </button>

            <button
              onClick={() => { setActiveTab("member"); setCurrentPage(1); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "member"
                  ? "bg-indigo-600 text-white shadow-2xs"
                  : "text-slate-600 hover:text-indigo-800 hover:bg-white/70"
              }`}
            >
              <Crown size={13} />
              <span>Members</span>
              <span className={`text-[10px] font-black px-1.5 py-0.1 rounded-full ${activeTab === "member" ? "bg-white/20 text-white" : "bg-indigo-100 text-indigo-800"}`}>
                {statsCount.member}
              </span>
            </button>

            <button
              onClick={() => { setActiveTab("corporate"); setCurrentPage(1); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "corporate"
                  ? "bg-slate-800 text-white shadow-2xs"
                  : "text-slate-600 hover:text-slate-900 hover:bg-white/70"
              }`}
            >
              <Building size={13} />
              <span>Corporate</span>
              <span className={`text-[10px] font-black px-1.5 py-0.1 rounded-full ${activeTab === "corporate" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"}`}>
                {statsCount.corporate}
              </span>
            </button>

            <button
              onClick={() => { setActiveTab("balance"); setCurrentPage(1); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "balance"
                  ? "bg-emerald-600 text-white shadow-2xs"
                  : "text-slate-600 hover:text-emerald-800 hover:bg-white/70"
              }`}
            >
              <Wallet size={13} />
              <span>Active Wallets</span>
              <span className={`text-[10px] font-black px-1.5 py-0.1 rounded-full ${activeTab === "balance" ? "bg-white/20 text-white" : "bg-emerald-100 text-emerald-800"}`}>
                {statsCount.activeBalance}
              </span>
            </button>

            <button
              onClick={() => { setActiveTab("expired_wallets"); setCurrentPage(1); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "expired_wallets"
                  ? "bg-rose-600 text-white shadow-2xs"
                  : "text-slate-600 hover:text-rose-800 hover:bg-white/70"
              }`}
            >
              <Clock size={13} />
              <span>Expired</span>
              <span className={`text-[10px] font-black px-1.5 py-0.1 rounded-full ${activeTab === "expired_wallets" ? "bg-white/20 text-white" : "bg-rose-100 text-rose-800"}`}>
                {statsCount.expiredBalance}
              </span>
            </button>
          </div>

          {/* Right Operations & Audit Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => { setActiveTab("topup_history"); setCurrentPage(1); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "topup_history"
                  ? "bg-emerald-700 text-white border-emerald-700 shadow-2xs"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-emerald-50/70 hover:border-emerald-200"
              }`}
            >
              <Receipt size={13} className={activeTab === "topup_history" ? "text-white" : "text-emerald-600"} />
              <span>Top-up History</span>
              <span className={`text-[10px] font-black px-1.5 py-0.1 rounded-full ${activeTab === "topup_history" ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"}`}>
                {allTopUpTxs.filter((tx) => !isTopUpRejected(tx)).length}
              </span>
            </button>

            <button
              onClick={() => { setActiveTab("customer_report"); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "customer_report"
                  ? "bg-violet-600 text-white border-violet-600 shadow-2xs"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-violet-50/70 hover:border-violet-200"
              }`}
            >
              <FileText size={13} className={activeTab === "customer_report" ? "text-white" : "text-violet-600"} />
              <span>Statement Report</span>
            </button>

            {/* Recurring Orders Automation Tab */}
            <button
              type="button"
              onClick={() => { setActiveTab("recurring_orders"); setRecurringModalCustomer(null); setCurrentPage(1); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "recurring_orders"
                  ? "bg-indigo-600 text-white border-indigo-600 shadow-2xs"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-indigo-50/70 hover:border-indigo-200"
              }`}
            >
              <RefreshCw size={13} className={activeTab === "recurring_orders" ? "text-white animate-spin-slow" : "text-indigo-600"} />
              <span>Recurring Orders</span>
            </button>

            {canApproveWallet && (
              <button
                onClick={() => { setActiveTab("wallet_approvals"); setCurrentPage(1); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border transition-all whitespace-nowrap cursor-pointer ${
                  activeTab === "wallet_approvals"
                    ? "bg-amber-600 text-white border-amber-600 shadow-2xs"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-amber-50/70 hover:border-amber-200"
                }`}
              >
                <ShieldCheck size={13} className={activeTab === "wallet_approvals" ? "text-white" : "text-amber-600"} />
                <span>Wallet Approvals</span>
                {pendingWalletMap.total > 0 && (
                  <span className={`text-[10px] font-black px-1.5 py-0.1 rounded-full ${
                    activeTab === "wallet_approvals" ? "bg-white text-amber-700" : "bg-amber-500 text-white"
                  }`}>
                    {pendingWalletMap.total}
                  </span>
                )}
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => { setActiveTab("duplicates"); setCurrentPage(1); }}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border transition-all whitespace-nowrap cursor-pointer ${
                  activeTab === "duplicates"
                    ? "bg-rose-700 text-white border-rose-700 shadow-2xs"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-rose-50/70 hover:border-rose-200"
                }`}
              >
                <GitMerge size={13} className={activeTab === "duplicates" ? "text-white" : "text-rose-600"} />
                <span>Duplicates</span>
                {duplicateGroupCount > 0 && (
                  <span className={`text-[10px] font-black px-1.5 py-0.1 rounded-full ${
                    activeTab === "duplicates" ? "bg-white text-rose-700" : "bg-rose-500 text-white"
                  }`}>
                    {duplicateGroupCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Bottom Row: Brand, Branch, Sort & Quick Search Input */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            {/* Brand & Vendors Segmented Control */}
            <div className="inline-flex items-center p-0.5 bg-slate-100/90 rounded-xl border border-slate-200/60">
              <button
                type="button"
                onClick={() => {
                  setSelectedBrand("all");
                  if (activeTab === "vendors") setActiveTab("all");
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  selectedBrand === "all" && activeTab !== "vendors"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                All Brands ({brandStats.all})
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedBrand("that_laundry_shop");
                  if (activeTab === "vendors") setActiveTab("all");
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  selectedBrand === "that_laundry_shop" && activeTab !== "vendors"
                    ? "bg-white text-indigo-700 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                TLS ({brandStats.tls})
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedBrand("noname_laundry");
                  if (activeTab === "vendors") setActiveTab("all");
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  selectedBrand === "noname_laundry" && activeTab !== "vendors"
                    ? "bg-white text-amber-800 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                Noname ({brandStats.noname})
              </button>
              {canViewVendors && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("vendors");
                    setCurrentPage(1);
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                    activeTab === "vendors"
                      ? "bg-teal-600 text-white shadow-2xs"
                      : "text-teal-700 hover:text-teal-900 hover:bg-white/60"
                  }`}
                >
                  <Truck size={12} className={activeTab === "vendors" ? "text-white" : "text-teal-600"} />
                  <span>Vendors</span>
                </button>
              )}
            </div>

            {/* Branch Filter Selector */}
            {activeTab !== "vendors" && (
              <div className="relative">
                <select
                  value={selectedBranch}
                  onChange={(e) => {
                    setSelectedBranch(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="h-8.5 pl-8 pr-7 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-700 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer shadow-2xs transition-all appearance-none"
                >
                  <option value="all">All Branches</option>
                  <option value="ONLINE">🌐 Online</option>
                  {shops.map((s) => {
                    const cleanName = getCleanBranchName(s.name);
                    return (
                      <option key={s.id} value={s.id}>
                        📍 {cleanName}
                      </option>
                    );
                  })}
                  <option value="unassigned">⚠️ Unassigned</option>
                </select>
                <Store size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <ChevronDown size={12} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              </div>
            )}

            {/* Sort By Selector */}
            {activeTab !== "customer_report" && activeTab !== "wallet_approvals" && activeTab !== "duplicates" && activeTab !== "topup_history" && activeTab !== "vendors" && activeTab !== "recurring_orders" && (
              <div className="relative">
                <select
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(e.target.value as any);
                    setCurrentPage(1);
                  }}
                  className="h-8.5 pl-8 pr-7 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-700 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer shadow-2xs transition-all appearance-none"
                >
                  <option value="auto">Sort: Smart Default</option>
                  <option value="ltv">Sort: Highest LTV (฿)</option>
                  <option value="balance">Sort: Highest Wallet (฿)</option>
                  <option value="orders">Sort: Most Orders</option>
                  <option value="recent">Sort: Recently Active</option>
                </select>
                <ArrowUpDown size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <ChevronDown size={12} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              </div>
            )}
          </div>

          {/* Quick Search */}
          {activeTab !== "customer_report" && activeTab !== "wallet_approvals" && activeTab !== "vendors" && activeTab !== "recurring_orders" && (
            <div className="relative w-full sm:w-80 md:w-96">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <Input 
                placeholder="Search customer name, phone, #Member ID, LINE..." 
                value={searchTerm}
                onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
                className="pl-9 pr-8 h-8.5 border-slate-200 bg-slate-50/70 focus-visible:bg-white focus-visible:ring-indigo-500/20 rounded-xl text-xs font-semibold transition-all"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Main Beautiful Table */}
      <motion.div 
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className={
          screenFit === "fit"
            ? "flex-1 min-h-0 flex flex-col bg-white rounded-xl border border-slate-200/80 shadow-2xs overflow-hidden"
            : "bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden"
        }
      >
        {activeTab === "customer_report" ? (
          <div className={`space-y-6 ${screenFit === "fit" ? "p-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar" : "p-5 sm:p-6"}`}>
            {/* Header & Controls Bar */}
            <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4 bg-slate-50/70 p-4 rounded-xl border border-slate-200/80">
              {/* Customer Search Autocomplete */}
              <div className="relative flex-1 max-w-md">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Search size={16} />
                </div>
                <Input
                  type="text"
                  placeholder="ค้นหาลูกค้าด้วยชื่อ, เบอร์โทร, หรือ Member ID..."
                  className="pl-9 pr-4 py-2 text-xs font-semibold rounded-xl border-slate-200 bg-white shadow-sm"
                  value={customerSearchQuery}
                  onChange={(e) => setCustomerSearchQuery(e.target.value)}
                />
                {/* Dropdown Results */}
                {filteredCustomersForReport.length > 0 && (
                  <div className="absolute z-50 w-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-60 overflow-y-auto divide-y divide-slate-100">
                    {filteredCustomersForReport.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedCustomerForReport(c);
                          setCustomerSearchQuery("");
                        }}
                        className="w-full text-left px-4 py-2.5 hover:bg-slate-50 flex items-center justify-between text-xs font-bold transition-colors cursor-pointer"
                      >
                        <div className="flex flex-col gap-0.5">
                          <span className="text-slate-800">{c.name}</span>
                          <span className="text-[10px] text-slate-400 font-medium">{c.phone}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`text-[11px] font-bold ${(c.creditBalance || 0) < 0 ? "text-rose-600 font-extrabold" : "text-emerald-600"}`}>
                            {formatBaht(c.creditBalance || 0)}
                          </span>
                          {c.isMember && c.memberId && (
                            <span className="bg-indigo-50 text-indigo-700 text-[8px] font-bold px-1.5 py-0.5 rounded border border-indigo-200/50">
                              MEMBER: {c.memberId}
                            </span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Filters & Export Action */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Inline Date Range Filter */}
                <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 h-9 shadow-sm">
                  <Calendar size={13} className="text-slate-400 shrink-0" />
                  <input
                    type="date"
                    value={reportCustomStartDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setReportCustomStartDate(val);
                      if (val || reportCustomEndDate) {
                        setReportDateRange("custom");
                      } else {
                        setReportDateRange("all");
                      }
                    }}
                    title="ตั้งแต่วันที่ (Start Date)"
                    className="h-7 text-xs font-bold bg-transparent text-slate-700 outline-none cursor-pointer"
                  />
                  <span className="text-slate-400 text-xs">–</span>
                  <input
                    type="date"
                    value={reportCustomEndDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setReportCustomEndDate(val);
                      if (reportCustomStartDate || val) {
                        setReportDateRange("custom");
                      } else {
                        setReportDateRange("all");
                      }
                    }}
                    title="ถึงวันที่ (End Date)"
                    className="h-7 text-xs font-bold bg-transparent text-slate-700 outline-none cursor-pointer"
                  />
                  {(reportCustomStartDate || reportCustomEndDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setReportCustomStartDate("");
                        setReportCustomEndDate("");
                        setReportDateRange("all");
                      }}
                      title="ล้างตัวกรองวันที่"
                      className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                {/* Branch Filter */}
                <select
                  value={reportBranchFilter}
                  onChange={(e) => setReportBranchFilter(e.target.value)}
                  className="h-9 px-3 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm cursor-pointer"
                >
                  <option value="all">All Branches</option>
                  <option value="ONLINE">Online</option>
                  {shops.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>

                {/* Date Range Filter */}
                <select
                  value={reportDateRange}
                  onChange={(e) => {
                    const next = e.target.value as "all" | "today" | "7days" | "30days" | "month" | "custom";
                    setReportDateRange(next);
                    const today = new Date();
                    if (next === "all") {
                      setReportCustomStartDate("");
                      setReportCustomEndDate("");
                    } else if (next === "today") {
                      const tStr = format(today, "yyyy-MM-dd");
                      setReportCustomStartDate(tStr);
                      setReportCustomEndDate(tStr);
                    } else if (next === "7days") {
                      setReportCustomStartDate(format(subDays(today, 7), "yyyy-MM-dd"));
                      setReportCustomEndDate(format(today, "yyyy-MM-dd"));
                    } else if (next === "30days") {
                      setReportCustomStartDate(format(subDays(today, 30), "yyyy-MM-dd"));
                      setReportCustomEndDate(format(today, "yyyy-MM-dd"));
                    } else if (next === "month") {
                      const mStart = new Date(today.getFullYear(), today.getMonth(), 1);
                      const mEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
                      setReportCustomStartDate(format(mStart, "yyyy-MM-dd"));
                      setReportCustomEndDate(format(mEnd, "yyyy-MM-dd"));
                    }
                  }}
                  className="h-9 px-3 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm cursor-pointer"
                >
                  <option value="all">All Time (ทั้งหมด)</option>
                  <option value="30days">Last 30 Days</option>
                  <option value="7days">Last 7 Days</option>
                  <option value="today">Today</option>
                  <option value="month">This Month</option>
                  <option value="custom">Custom Range</option>
                </select>

                {/* Transaction Type Filter */}
                <select
                  value={reportTypeFilter}
                  onChange={(e) => setReportTypeFilter(e.target.value as any)}
                  className="h-9 px-3 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm cursor-pointer"
                >
                  <option value="all">All Types (ทุกประเภทรายการ)</option>
                  <option value="wallet">Wallet Only (เติมเงิน + ปรับยอด)</option>
                  <option value="topup">Top-up Only (เติมเงิน)</option>
                  <option value="adjust">Adjust Only (ปรับยอดเงิน)</option>
                  <option value="order">Orders Only (ออร์เดอร์ซักรีด)</option>
                </select>

                {/* Export Statement Button */}
                <Button
                  type="button"
                  onClick={handleExportCustomerStatement}
                  disabled={!selectedCustomerForReport}
                  className="h-9 px-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl gap-1.5 shadow-sm cursor-pointer"
                >
                  <Download size={14} />
                  <span>Export Statement (CSV)</span>
                </Button>
              </div>
            </div>

            {/* Selected Customer Profile Card & History */}
            {selectedCustomerForReport ? (
              <div className="space-y-6">
                {/* Profile Card */}
                <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                  <div className="space-y-2">
                    <div className="flex items-center gap-3">
                      <div className={`w-12 h-12 rounded-xl flex items-center justify-center font-black text-sm border ${getAvatarStyles(selectedCustomerForReport)}`}>
                        {getInitials(selectedCustomerForReport.name)}
                      </div>
                      <div>
                        <h4 className="text-base font-black text-slate-900 flex items-center gap-2">
                          {selectedCustomerForReport.name}
                          {selectedCustomerForReport.isVIP && (
                            <Badge className="bg-amber-100 text-amber-800 border-amber-300 text-[10px] font-bold">
                              VIP
                            </Badge>
                          )}
                          {selectedCustomerForReport.isMember && (
                            <Badge className="bg-indigo-50 text-indigo-700 border-indigo-200 text-[10px] font-bold flex items-center gap-1">
                              <Crown size={11} />
                              MEMBER {selectedCustomerForReport.memberId ? `#${selectedCustomerForReport.memberId}` : ""}
                            </Badge>
                          )}
                          {(selectedCustomerForReport.isCorporate || selectedCustomerForReport.tier === "corporate") && (
                            <Badge className="bg-amber-50 text-amber-800 border-amber-300 text-[10px] font-bold flex items-center gap-1">
                              <Building size={11} />
                              CORP B2B
                            </Badge>
                          )}
                          {selectedCustomerForReport.branchId && (
                            <Badge className="bg-sky-50 text-sky-700 border-sky-200 text-[10px] font-bold flex items-center gap-1">
                              <Store size={11} />
                              {selectedCustomerForReport.branchId === "ONLINE" ? "Online" : (getCleanBranchName(shops.find(s => s.id === selectedCustomerForReport.branchId)?.name) || selectedCustomerForReport.branchId)}
                            </Badge>
                          )}
                        </h4>
                        <p className="text-xs font-bold text-slate-500 flex items-center gap-1 mt-0.5">
                          <Phone size={12} className="text-slate-400" />
                          {selectedCustomerForReport.phone}
                        </p>
                      </div>
                    </div>

                    {selectedCustomerForReport.isMember && selectedCustomerForReport.memberExpiryDate && (
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-bold bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-lg w-fit">
                        <History size={12} className="text-slate-400" />
                        <span>
                          Membership: {format(new Date(selectedCustomerForReport.memberStartDate || selectedCustomerForReport.createdAt || Date.now()), "dd MMM yyyy")}
                          {" - "}
                          {format(new Date(selectedCustomerForReport.memberExpiryDate!), "dd MMM yyyy")}
                        </span>
                        {new Date(selectedCustomerForReport.memberExpiryDate!).getTime() < Date.now() ? (
                          <span className="text-rose-600 font-black ml-1 uppercase">(Expired)</span>
                        ) : (
                          <span className="text-emerald-600 font-black ml-1 uppercase">(Active)</span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-6 text-center shrink-0">
                    <div className="space-y-1 text-right">
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Wallet Balance</p>
                      <p className={`text-lg font-black ${(selectedCustomerForReport.creditBalance || 0) < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                        {formatBaht(selectedCustomerForReport.creditBalance || 0)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedCustomerForReport(null)}
                      className="ml-2 px-3 py-1.5 rounded-xl border border-slate-200 text-[10px] font-black uppercase text-slate-500 hover:bg-slate-50 cursor-pointer"
                    >
                      Clear Customer
                    </button>
                  </div>
                </div>

                {/* Job & Top-up History Table */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
                  <div className="flex justify-between items-center">
                    <h3 className="text-sm font-black text-slate-800 uppercase tracking-wide flex items-center gap-2">
                      <ClipboardList size={16} className="text-indigo-600" />
                      <span>Job, Top-up & Wallet Adjustment History ({customerJobsForReport.length} transactions)</span>
                      {isLoadingReportJobs && (
                        <Loader2 size={14} className="animate-spin text-indigo-500 ml-1" />
                      )}
                    </h3>
                  </div>

                  {customerJobsForReport.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead>
                          <tr className="border-b border-slate-200 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                            <th className="pb-3 pl-2">Job ID</th>
                            <th className="pb-3">Date</th>
                            <th className="pb-3">Type / Items</th>
                            <th className="pb-3 text-right">Amount</th>
                            <th className="pb-3 text-center">Payment Channel</th>
                            <th className="pb-3 text-right">Wallet Balance</th>
                            <th className="pb-3 text-center">Status</th>
                            <th className="pb-3 text-right pr-2">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700 font-semibold">
                          {customerJobsForReport.map((job: any) => (
                            <tr key={job.id} className="hover:bg-slate-50/70 transition-colors">
                              <td className="py-3 pl-2 font-mono text-[11px] text-slate-500 font-bold">
                                {job.isAdjust ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200/60 font-mono text-[10px] font-black">
                                    <SlidersHorizontal size={10} />
                                    {job.id.length > 15 ? `ADJ-${job.id.slice(0, 8).toUpperCase()}` : job.id}
                                  </span>
                                ) : (
                                  job.id
                                )}
                              </td>
                              <td className="py-3 text-[11px] font-medium text-slate-600">
                                {format(new Date(job.createdAt), "dd MMM yyyy HH:mm")}
                              </td>
                              <td className="py-3">
                                <span className="font-bold text-slate-800">
                                  {job.isAdjust ? (
                                    <div className="flex flex-col gap-0.5">
                                      <span className={`font-bold flex items-center gap-1.5 ${job.adjustMode === "add" ? "text-emerald-700" : "text-rose-700"}`}>
                                        <SlidersHorizontal size={13} className={job.adjustMode === "add" ? "text-emerald-600" : "text-rose-600"} />
                                        <span>{job.adjustMode === "add" ? "ปรับเพิ่มยอดเงิน (Wallet Adjust +)" : "ปรับลดยอดเงิน (Wallet Adjust -)"}</span>
                                      </span>
                                      {job.reason && (
                                        <span className="text-[10px] text-slate-500 font-medium">
                                          เหตุผล: {job.reason}
                                        </span>
                                      )}
                                    </div>
                                  ) : job.status === "topup" ? (
                                    <span className="text-emerald-700 font-extrabold uppercase flex items-center gap-1.5">
                                      <Crown size={13} className="text-amber-500 fill-amber-400 shrink-0" />
                                      <span>Topup ({job.packageName || "Member Package"})</span>
                                    </span>
                                  ) : (
                                    (job.items || []).map((it: any) => `${it.name} (x${it.quantity})`).join(", ") || "Laundry Order"
                                  )}
                                </span>
                              </td>
                              <td className="py-3 text-right">
                                {job.isAdjust ? (
                                  <span className={`font-black ${job.adjustMode === "add" ? "text-emerald-600" : "text-rose-600"}`}>
                                    {job.adjustMode === "add" ? "+" : "-"}฿{(job.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                                  </span>
                                ) : job.status === "topup" ? (
                                  <div>
                                    <span className="font-black text-emerald-600">
                                      +฿{(job.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                                    </span>
                                    {job.bonusAmount > 0 && (
                                      <span className="block text-[9px] font-bold text-amber-600">
                                        (Bonus +฿{job.bonusAmount.toLocaleString()})
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="font-black text-slate-900">
                                    ฿{(job.totalAmount || job.fee || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 text-center font-bold text-slate-500 text-[10px] uppercase">
                                {(() => {
                                  if (job.isAdjust) {
                                    return (
                                      <span className="text-[10px] font-bold text-violet-700 bg-violet-50 px-2 py-0.5 rounded-full border border-violet-200">
                                        {job.paymentChannel || `Adjust (${job.actorName || "Manual"})`}
                                      </span>
                                    );
                                  }
                                  if (job.status === "topup") {
                                    return job.paymentChannel || "Transfer";
                                  }
                                  const ch = job.paymentChannel || job.paymentMethod || "-";
                                  if (ch.toLowerCase().includes("deduct") || ch.toLowerCase().includes("credit") || ch.toLowerCase().includes("member")) {
                                    return "Deduct Member";
                                  }
                                  if (ch.toLowerCase() === "card") return "Credit Card";
                                  return ch;
                                })()}
                              </td>
                              <td className="py-3 text-right font-black">
                                {job.isWalletAffecting ? (
                                  <span className={(job.displayWalletBalance || 0) < 0 ? "text-rose-600 font-black" : job.status === "topup" || (job.isAdjust && job.adjustMode === "add") ? "text-emerald-600 font-black" : "text-slate-900 font-black"}>
                                    {formatBaht(job.displayWalletBalance || 0)}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">-</span>
                                )}
                              </td>
                              <td className="py-3 text-center">
                                {job.isAdjust ? (
                                  <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                    job.adjustMode === "add" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"
                                  }`}>
                                    {job.adjustMode === "add" ? "ADJUST (+)" : "ADJUST (-)"}
                                  </span>
                                ) : (
                                  <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                    job.status === "topup" ? "bg-emerald-100 text-emerald-800" : (job.status === "completed" ? "bg-emerald-100 text-emerald-800" : "bg-indigo-50 text-indigo-600")
                                  }`}>
                                    {job.status === "topup" ? "TOPUP" : job.status}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 text-right pr-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (job.isAdjust) {
                                      setSelectedAdjustForView(job);
                                    } else if (job.status === "topup") {
                                      if (job.slipImageUrl) {
                                        setPreviewSlipUrl(job.slipImageUrl);
                                        setPreviewSlipTitle(`${selectedCustomerForReport.name} — ${job.id}`);
                                        setPreviewSlipModalOpen(true);
                                      } else {
                                        toast.info("ไม่มีรูปสลิปสำหรับรายการนี้ (No slip image attached)");
                                      }
                                    } else {
                                      if (onViewJob) onViewJob(job);
                                      else setSelectedJobForView(job);
                                    }
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-black uppercase flex items-center gap-1 ml-auto cursor-pointer transition-colors"
                                >
                                  <Eye size={12} />
                                  View Details
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : isLoadingReportJobs ? (
                    <div className="flex flex-col items-center justify-center py-12 text-slate-500 font-bold bg-slate-50 rounded-2xl border border-dashed border-slate-200 gap-2">
                      <Loader2 size={24} className="animate-spin text-indigo-600" />
                      <span className="text-xs">กำลังดึงข้อมูลประวัติออร์เดอร์จากฐานข้อมูล...</span>
                    </div>
                  ) : (
                    <div className="text-center py-12 text-slate-400 font-bold bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                      No orders or top-up history found for the selected date range.
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="text-center py-12 text-slate-500 bg-slate-50/50 border border-slate-200 rounded-2xl shadow-sm space-y-2">
                  <Users size={36} className="mx-auto text-indigo-500 mb-2" />
                  <p className="text-sm font-bold text-slate-800">ค้นหาและเลือกลูกค้าเพื่อดูรายงานสรุป (Customer Statement Report)</p>
                  <p className="text-xs text-slate-400 font-medium">พิมพ์ชื่อ, เบอร์โทรศัพท์, หรือ Member ID ในช่องค้นหาด้านบน หรือเลือกลูกค้าจากรายการด้านล่าง</p>
                </div>

                {/* Quick Selection Customer List */}
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-400 mb-3 px-2">
                    รายชื่อลูกค้าล่าสุด / ยอดนิยม (Quick Select Customer)
                  </h4>
                  <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                    {customers.slice(0, 15).map(c => (
                      <div key={c.id} className="flex items-center justify-between py-2.5 px-3 hover:bg-slate-50 rounded-xl transition-colors">
                        <div className="flex items-center gap-3">
                          <div className={`w-9 h-9 rounded-lg flex items-center justify-center font-bold text-xs border ${getAvatarStyles(c)}`}>
                            {getInitials(c.name)}
                          </div>
                          <div>
                            <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                              {c.name}
                              {c.isMember && (
                                <span className="bg-indigo-50 text-indigo-700 text-[8px] font-bold px-1 py-0.2 rounded border border-indigo-200/50">
                                  MEMBER
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-slate-400">{c.phone}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-4">
                          <div className="text-right">
                            <p className="text-[10px] text-slate-400 font-semibold">Balance</p>
                            <p className={`text-xs font-extrabold ${(c.creditBalance || 0) < 0 ? "text-rose-600 font-black" : "text-emerald-600"}`}>
                              {formatBaht(c.creditBalance || 0)}
                            </p>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs font-bold border-indigo-200 text-indigo-700 hover:bg-indigo-50 rounded-lg cursor-pointer"
                            onClick={() => setSelectedCustomerForReport(c)}
                          >
                            Select
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : activeTab === "topup_history" ? (
          <div className={`flex flex-col ${screenFit === "fit" ? "flex-1 min-h-0" : ""}`}>
            {/* Top-up Date & Time Range Filter Toolbar */}
            <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/60 space-y-4">
              {/* Row 1: Header + Presets + Action Buttons */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                    <Receipt size={17} />
                  </div>
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-2">
                      <span>ประวัติการเติมเงิน (Top-up History)</span>
                      {selectedBranch !== "all" && (
                        <Badge variant="outline" className="text-[10px] font-bold bg-white text-emerald-800 border-emerald-300">
                          {selectedBranch === "ONLINE" ? "🌐 Online" : selectedBranch === "unassigned" ? "⚠️ ไม่ระบุสาขา" : `📍 ${getCleanBranchName(shops.find(s => s.id === selectedBranch)?.name || selectedBranch)}`}
                        </Badge>
                      )}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      ตรวจสอบรายการเติมเงิน กรองตามวันที่ ช่วงเวลา สาขา และยอดชำระ
                    </p>
                  </div>
                </div>

                {/* Right Actions: Export CSV */}
                <div className="flex items-center gap-2 self-start lg:self-center">
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleExportTopupHistoryCsv}
                    disabled={filteredTopUpTxs.length === 0}
                    className="h-8.5 px-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl gap-1.5 shadow-sm cursor-pointer"
                    title="ส่งออกรายการที่กรองเป็นไฟล์ CSV"
                  >
                    <Download size={13} />
                    <span>Export CSV ({filteredTopUpTxs.length})</span>
                  </Button>
                </div>
              </div>

              {/* Row 2: Date Range Filter Controls */}
              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-200/80">
                {/* Preset Dropdown */}
                <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1 shadow-2xs">
                  <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                    <Calendar size={13} className="text-emerald-600" />
                    ช่วงเวลา:
                  </span>
                  <select
                    value={topupDatePreset}
                    onChange={(e) => handleApplyTopupPreset(e.target.value as any)}
                    className="text-xs font-bold text-slate-800 bg-transparent border-none focus:outline-none cursor-pointer py-1"
                  >
                    <option value="all">ทั้งหมด (All Time)</option>
                    <option value="today">วันนี้ (Today)</option>
                    <option value="yesterday">เมื่อวาน (Yesterday)</option>
                    <option value="this_week">สัปดาห์นี้ (This Week)</option>
                    <option value="this_month">เดือนนี้ (This Month)</option>
                    <option value="last_month">เดือนที่แล้ว (Last Month)</option>
                    <option value="custom">กำหนดเอง (Custom Range)</option>
                  </select>
                </div>

                {/* Date Inputs Group (Only visible when Custom Range is selected) */}
                {topupDatePreset === "custom" && (
                  <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-1.5 shadow-2xs">
                    {/* Start Date */}
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] font-bold text-slate-400 pl-1 uppercase">จาก:</span>
                      <input
                        type="date"
                        value={topupStartDate}
                        onChange={(e) => {
                          setTopupStartDate(e.target.value);
                          setCurrentPage(1);
                        }}
                        className="h-7.5 px-2 text-xs font-bold rounded-lg border border-slate-200 bg-slate-50 text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>

                    <span className="text-slate-400 text-xs font-bold px-0.5">ถึง</span>

                    {/* End Date */}
                    <div className="flex items-center gap-1">
                      <input
                        type="date"
                        value={topupEndDate}
                        onChange={(e) => {
                          setTopupEndDate(e.target.value);
                          setCurrentPage(1);
                        }}
                        className="h-7.5 px-2 text-xs font-bold rounded-lg border border-slate-200 bg-slate-50 text-slate-800 focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Row 3: Summary Metric Cards for Filtered Results */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                <div className="bg-white border border-slate-200/80 rounded-xl p-3 shadow-2xs flex flex-col justify-between">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <Receipt size={12} className="text-slate-500" /> รายการทั้งหมด
                  </span>
                  <div className="flex items-baseline gap-1 mt-1 flex-wrap">
                    <span className="text-base sm:text-lg font-black text-slate-800">
                      {topUpSummary.count.toLocaleString()}
                    </span>
                    <span className="text-[11px] font-bold text-slate-400">รายการ</span>
                    {topUpSummary.rejectedCount > 0 && (
                      <span className="text-[10px] font-bold text-rose-600">
                        (ไม่รวม {topUpSummary.rejectedCount} ใบที่ Reject)
                      </span>
                    )}
                  </div>
                </div>

                <div className="bg-white border border-emerald-100 rounded-xl p-3 shadow-2xs flex flex-col justify-between">
                  <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider flex items-center gap-1">
                    <Coins size={12} className="text-emerald-600" /> ยอดรับชำระจริง (Paid)
                  </span>
                  <div className="flex items-baseline gap-1 mt-1">
                    <span className="text-base sm:text-lg font-black text-slate-900">
                      ฿{topUpSummary.totalPaid.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>

                <div className="bg-white border border-amber-100 rounded-xl p-3 shadow-2xs flex flex-col justify-between">
                  <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider flex items-center gap-1">
                    <Gift size={12} className="text-amber-600" /> โบนัสแถมฟรี (Bonus)
                  </span>
                  <div className="flex items-baseline gap-1 mt-1">
                    <span className="text-base sm:text-lg font-black text-emerald-600">
                      +฿{topUpSummary.totalBonus.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>

                <div className="bg-white border border-indigo-100 rounded-xl p-3 shadow-2xs flex flex-col justify-between">
                  <span className="text-[10px] font-bold text-indigo-700 uppercase tracking-wider flex items-center gap-1">
                    <Wallet size={12} className="text-indigo-600" /> เครดิตเติมรวม (Total Credit)
                  </span>
                  <div className="flex items-baseline gap-1 mt-1">
                    <span className="text-base sm:text-lg font-black text-indigo-700">
                      ฿{topUpSummary.totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className={`overflow-x-auto ${screenFit === "fit" ? "flex-1 min-h-0 overflow-y-auto custom-scrollbar" : ""}`}>
              <Table className="relative w-full">
              <TableHeader className={screenFit === "fit" ? "sticky top-0 z-10 bg-emerald-50/95 backdrop-blur-xs shadow-2xs border-b border-emerald-200" : ""}>
                <TableRow className="bg-emerald-50/95 hover:bg-emerald-50/95 border-b-slate-200">
                  <TableHead className="font-bold text-emerald-950 pl-6 py-4 text-xs uppercase tracking-wider">Date & Time</TableHead>
                  <TableHead className="font-bold text-emerald-950 py-4 text-xs uppercase tracking-wider">Receipt No</TableHead>
                  <TableHead className="font-bold text-emerald-950 py-4 text-xs uppercase tracking-wider">Customer Info</TableHead>
                  <TableHead className="font-bold text-emerald-950 py-4 text-xs uppercase tracking-wider">Branch</TableHead>
                  <TableHead className="font-bold text-emerald-950 py-4 text-xs uppercase tracking-wider">Package / Details</TableHead>
                  <TableHead className="font-bold text-emerald-950 py-4 text-xs uppercase tracking-wider text-right">Paid (฿)</TableHead>
                  <TableHead className="font-bold text-emerald-950 py-4 text-xs uppercase tracking-wider text-right">Bonus (+฿)</TableHead>
                  <TableHead className="font-bold text-emerald-950 py-4 text-xs uppercase tracking-wider text-right">Total Credit (฿)</TableHead>
                  <TableHead className="font-bold text-emerald-950 py-4 text-xs uppercase tracking-wider text-center">Channel</TableHead>
                  <TableHead className="font-bold text-emerald-950 py-4 text-xs uppercase tracking-wider text-center">Slip</TableHead>
                  <TableHead className="font-bold text-emerald-950 pr-6 py-4 text-xs uppercase tracking-wider text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <AnimatePresence mode="popLayout">
                  {isLoadingTopUps ? (
                    <TableRow>
                      <TableCell colSpan={11} className="h-44 text-center text-slate-400">
                        <div className="flex flex-col items-center justify-center space-y-2">
                          <Coins size={28} className="animate-spin text-emerald-500" />
                          <p className="text-xs font-semibold">Loading top-up transaction history...</p>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : filteredTopUpTxs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={11} className="h-44 text-center text-slate-400">
                        <div className="flex flex-col items-center justify-center space-y-2">
                          <Receipt size={32} className="text-slate-300" />
                          <p className="font-semibold text-sm">No top-up transactions found</p>
                          <p className="text-xs text-slate-400">Top-up transactions recorded in the system will appear here.</p>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : (
                    paginatedTopUpTxs.map((tx, index) => {
                      let meta: any = {};
                      try { meta = JSON.parse(tx.description || "{}"); } catch {}
                      const rejected = isTopUpRejected(tx);
                      const rejectReasonText = cleanRejectReason(tx.rejectReason);
                      const customerName = tx.Customer?.name || "Customer";
                      const customerPhone = tx.Customer?.phone || "-";
                      const slipUrl = meta.slipImageUrl || meta.receiptData?.slipImageUrl || null;
                      const branchId = tx.branchId || tx.Customer?.branchId;
                      let branchName = "Unassigned";
                      if (branchId === "ONLINE") {
                        branchName = "Online";
                      } else if (branchId) {
                        const shop = shops.find(s => s.id === branchId);
                        branchName = shop ? getCleanBranchName(shop.name) : branchId;
                      }

                      return (
                        <motion.tr
                          key={tx.id}
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, scale: 0.95 }}
                          transition={{ delay: index * 0.02 }}
                          className={
                            rejected
                              ? "border-b border-rose-100 bg-rose-50/40 hover:bg-rose-50/70 transition-colors"
                              : "border-b border-slate-100 hover:bg-emerald-50/20 transition-colors"
                          }
                        >
                          <TableCell className="pl-6 py-4 text-xs font-bold text-slate-600 whitespace-nowrap">
                            {format(new Date(tx.createdAt), 'dd/MM/yyyy HH:mm')}
                          </TableCell>
                          <TableCell className="py-4">
                            <div className="flex flex-col gap-1 items-start">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <Badge
                                  variant="outline"
                                  className={
                                    rejected
                                      ? "font-mono font-bold text-rose-700 bg-rose-50 border-rose-200 text-xs line-through"
                                      : "font-mono font-bold text-emerald-700 bg-emerald-50 border-emerald-200 text-xs"
                                  }
                                >
                                  {tx.id}
                                </Badge>
                                {rejected && (
                                  <Badge className="bg-rose-600 hover:bg-rose-600 text-white border-none text-[9px] font-extrabold px-1.5 py-0 h-4 uppercase tracking-wide">
                                    {String(tx.status || "REJECTED").toUpperCase()}
                                  </Badge>
                                )}
                              </div>
                              {rejected && (rejectReasonText || tx.rejectedBy) && (
                                <span
                                  className="text-[10px] font-medium text-rose-600 max-w-[200px] truncate"
                                  title={[rejectReasonText ? `เหตุผล: ${rejectReasonText}` : "", tx.rejectedBy ? `โดย: ${tx.rejectedBy}` : ""].filter(Boolean).join(" • ")}
                                >
                                  {rejectReasonText ? `เหตุผล: ${rejectReasonText}` : `โดย ${tx.rejectedBy}`}
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="py-4">
                            <div className="flex flex-col">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold text-slate-900">{customerName}</span>
                                {(tx.Customer?.memberId || tx.Customer?.nickName) && (
                                  <Badge className="bg-amber-100 text-amber-900 border-amber-300 text-[9px] font-bold px-1 py-0 h-4">
                                    #{tx.Customer?.memberId || tx.Customer?.nickName}
                                  </Badge>
                                )}
                              </div>
                              <span className="text-[11px] font-medium text-slate-500">{customerPhone}</span>
                            </div>
                          </TableCell>
                          <TableCell className="py-4 whitespace-nowrap">
                            {branchName !== "Unassigned" ? (
                              <Badge variant="outline" className="bg-sky-50 text-sky-700 border-sky-200/80 font-bold text-[10px] flex items-center gap-1 w-fit">
                                <Store size={10} className="text-sky-600 shrink-0" />
                                <span>{branchName}</span>
                              </Badge>
                            ) : (
                              <span className="text-[11px] text-slate-400 font-medium italic">Unassigned</span>
                            )}
                          </TableCell>
                          <TableCell className="py-4">
                            <div className="flex flex-col">
                              <span className="text-xs font-bold text-slate-900">{meta.packageName || "Member Top-Up"}</span>
                              {meta.createdBy && (
                                <span className="text-[10px] text-slate-400">By: {meta.createdBy}</span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className={`py-4 text-right font-bold text-xs ${rejected ? "text-rose-400 line-through" : "text-slate-800"}`}>
                            ฿{tx.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </TableCell>
                          <TableCell className="py-4 text-right text-xs">
                            {(meta.bonusAmount || 0) > 0 ? (
                              <Badge
                                className={
                                  rejected
                                    ? "bg-rose-100 text-rose-500 border-none font-bold text-[10px] line-through"
                                    : "bg-emerald-100 text-emerald-800 border-none font-bold text-[10px]"
                                }
                              >
                                + ฿{meta.bonusAmount.toLocaleString()}
                              </Badge>
                            ) : (
                              <span className="text-slate-400 text-xs">-</span>
                            )}
                          </TableCell>
                          <TableCell className={`py-4 text-right font-black text-sm ${rejected ? "text-rose-400 line-through" : "text-emerald-600"}`}>
                            ฿{(meta.totalCredit || tx.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </TableCell>
                          <TableCell className="py-4 text-center">
                            <Badge variant="secondary" className="bg-slate-100 text-slate-700 uppercase text-[10px] font-bold">
                              {meta.paymentChannel || "Transfer"}
                            </Badge>
                          </TableCell>
                          <TableCell className="py-4 text-center">
                            {slipUrl ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreviewSlipUrl(slipUrl);
                                    setPreviewSlipTitle(`${customerName} — Receipt ${tx.id}`);
                                    setPreviewSlipModalOpen(true);
                                  }}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-[11px] font-bold transition-all shadow-sm hover:scale-105 cursor-pointer"
                                  title="คลิกเพื่อดูรูปสลิปหลักฐานการโอน"
                                >
                                  <div className="w-4 h-4 rounded overflow-hidden bg-white shrink-0 border border-emerald-200">
                                    <img src={slipUrl} alt="Slip" className="w-full h-full object-cover" />
                                  </div>
                                  <span>Slip</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openUploadSlipModal(tx, customerName, slipUrl)}
                                  className="p-1 rounded-md text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
                                  title="เปลี่ยนรูปสลิป / อัปโหลดใหม่"
                                >
                                  <Edit3 size={12} />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openUploadSlipModal(tx, customerName, null)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-[11px] font-bold transition-all shadow-sm hover:scale-105 cursor-pointer group"
                                title="คลิกเพื่ออัปโหลดรูปสลิปหลักฐานการโอนย้อนหลัง"
                              >
                                <UploadCloud size={13} className="text-indigo-600 group-hover:scale-110 transition-transform" />
                                <span>Upload</span>
                              </button>
                            )}
                          </TableCell>
                          <TableCell className="pr-6 py-4 text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className={
                                rejected
                                  ? "h-8 px-3 text-xs font-bold text-rose-600 border-rose-200 hover:bg-rose-50 gap-1.5 rounded-xl shadow-sm cursor-pointer"
                                  : "h-8 px-3 text-xs font-bold text-emerald-700 border-emerald-200 hover:bg-emerald-50 gap-1.5 rounded-xl shadow-sm cursor-pointer"
                              }
                              onClick={() => {
                                if (meta.receiptData) {
                                  setPreviewReceipt(meta.receiptData);
                                } else {
                                  setPreviewReceipt({
                                    id: tx.id,
                                    receiptNumber: tx.id,
                                    isDraft: false,
                                    status: rejected ? "cancelled" : "completed",
                                    createdAt: new Date(tx.createdAt),
                                    customerName,
                                    customerPhone,
                                    items: [{ name: meta.packageName || "Member Top-Up", quantity: 1, price: tx.amount }],
                                    subtotal: tx.amount,
                                    total: tx.amount,
                                    discount: 0,
                                    deliveryFee: 0,
                                    expressSurcharge: 0,
                                    vatAmount: 0,
                                    vatType: "none",
                                    vatRate: 0,
                                    paymentChannel: meta.paymentChannel || "Transfer",
                                    isPaid: !rejected,
                                    proformaId: undefined,
                                    adminNotesJson: null,
                                    deliveryScheduledAt: null,
                                    serviceSpeed: "standard",
                                  });
                                }
                                setPreviewReceiptOpen(true);
                              }}
                            >
                              <Receipt size={13} />
                              View Receipt
                            </Button>
                          </TableCell>
                        </motion.tr>
                      );
                    })
                  )}
                </AnimatePresence>
              </TableBody>
            </Table>
          </div>
        </div>
        ) : activeTab === "recurring_orders" ? (
          <div className={`p-4 sm:p-5 ${screenFit === "fit" ? "flex-1 min-h-0 overflow-y-auto custom-scrollbar" : ""}`}>
            <AdminRecurringOrders
              customers={customers}
              shops={shops}
              onViewJob={onViewJob}
              initialSelectedCustomer={recurringModalCustomer}
              onCloseModal={() => setRecurringModalCustomer(null)}
            />
          </div>
        ) : activeTab === "vendors" ? (
          <div className={`p-4 sm:p-5 ${screenFit === "fit" ? "flex-1 min-h-0 overflow-y-auto custom-scrollbar" : ""}`}>
            <AdminCrmVendors currentUser={user} />
          </div>
        ) : activeTab === "wallet_approvals" ? (
          <div className={`p-1 ${screenFit === "fit" ? "flex-1 min-h-0 overflow-y-auto custom-scrollbar" : ""}`}>
            <ReportsWalletApprovals onViewJob={onViewJob} />
          </div>
        ) : activeTab === "duplicates" ? (
          !isAdmin ? (
            <div className="p-12 text-center text-slate-500 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
              <Lock size={36} className="mx-auto text-rose-500 mb-2" />
              <p className="text-sm font-bold text-slate-800">Access Restricted</p>
              <p className="text-xs text-slate-400 mt-1">Only Admin or Superadmin users can review and merge duplicate customer accounts.</p>
            </div>
          ) : (
            <div className="p-5 sm:p-6 space-y-6">
              {/* Header Info & Actions */}
              <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 bg-gradient-to-r from-rose-50/80 via-slate-50 to-amber-50/50 p-5 rounded-2xl border border-rose-100">
                <div>
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-rose-600 text-white flex items-center justify-center shadow-sm">
                      <GitMerge size={18} />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-slate-900">Duplicate Review & Merge</h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Found <span className="font-bold text-rose-600">{duplicateGroups.length}</span> duplicate phone group{duplicateGroups.length > 1 ? "s" : ""} ({duplicateGroups.reduce((acc, g) => acc + g.customers.length, 0)} total accounts)
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    <span className="text-[11px] font-semibold text-slate-500 bg-white/80 border border-slate-200 px-2.5 py-1 rounded-lg">
                      Merge Details: All order history, wallet balance, and delivery addresses will be safely transferred to the primary account.
                    </span>
                    {rapidDuplicateCount > 0 && (
                      <span className="text-[11px] font-bold text-amber-700 bg-amber-100/80 border border-amber-200 px-2.5 py-1 rounded-lg flex items-center gap-1">
                        <Sparkles size={12} className="text-amber-600" />
                        Rapid duplicates detected (Double-clicked within 1 min): {rapidDuplicateCount} group{rapidDuplicateCount > 1 ? "s" : ""}
                      </span>
                    )}
                  </div>
                </div>

                {rapidDuplicateCount > 0 && (
                  <Button
                    type="button"
                    onClick={() => setBatchMergeModalOpen(true)}
                    className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white font-bold text-xs shadow-md rounded-xl h-10 px-4 shrink-0 cursor-pointer border-none flex items-center gap-1.5"
                  >
                    <Sparkles size={15} />
                    <span>Auto-Merge Rapid Duplicates ({rapidDuplicateCount})</span>
                  </Button>
                )}
              </div>

              {/* Duplicate Groups List */}
              {filteredDuplicateGroups.length === 0 ? (
                <div className="text-center py-16 text-slate-400 bg-slate-50 rounded-2xl border border-dashed border-slate-200 space-y-2">
                  <CheckCircle2 size={36} className="mx-auto text-emerald-500 mb-2" />
                  <p className="font-bold text-sm text-slate-700">No duplicate customer accounts found</p>
                  <p className="text-xs text-slate-400">
                    {searchTerm ? "No results matching your search" : "All customer phone numbers in the system are unique"}
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {paginatedDuplicateGroups.map((group) => {
                    const primaryId = selectedPrimaryMap[group.phoneKey] || group.customers[0]?.id;
                    const primaryCustomer = group.customers.find(c => c.id === primaryId) || group.customers[0];

                    return (
                      <div
                        key={group.phoneKey}
                        className="border border-slate-200 rounded-2xl bg-white shadow-sm overflow-hidden transition-all hover:border-slate-300"
                      >
                        {/* Group Header */}
                        <div className="bg-slate-50/80 px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-xs">
                              <Phone size={14} />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-extrabold text-slate-900 tracking-wide font-mono">
                                  {group.normalizedPhone}
                                </span>
                                <Badge variant="outline" className="text-[10px] font-bold bg-white text-slate-700 border-slate-200">
                                  {group.customers.length} accounts with this phone
                                </Badge>
                                {group.isRapidDuplicate && (
                                  <Badge className="bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold flex items-center gap-1">
                                    <Sparkles size={10} />
                                    Rapid Duplicate (Double-click)
                                  </Badge>
                                )}
                              </div>
                              <span className="text-[11px] text-slate-400">
                                Select the radio button to designate the primary account to keep, then click merge on duplicate records.
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Customer Records Table in this group */}
                        <div className="divide-y divide-slate-100">
                          {group.customers.map((c) => {
                            const isPrimary = c.id === primaryCustomer.id;

                            return (
                              <div
                                key={c.id}
                                className={`p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 transition-colors ${
                                  isPrimary ? "bg-emerald-50/30" : "hover:bg-slate-50/50"
                                }`}
                              >
                                {/* Left: Radio + Identity */}
                                <div className="flex items-center gap-3.5 flex-1 min-w-0">
                                  <label className="flex items-center cursor-pointer p-1">
                                    <input
                                      type="radio"
                                      name={`primary-${group.phoneKey}`}
                                      checked={isPrimary}
                                      onChange={() => setSelectedPrimaryMap(prev => ({ ...prev, [group.phoneKey]: c.id }))}
                                      className="w-4 h-4 text-emerald-600 focus:ring-emerald-500 border-slate-300 cursor-pointer"
                                    />
                                  </label>

                                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-xs border shrink-0 ${getAvatarStyles(c)}`}>
                                    {getInitials(c.name)}
                                  </div>

                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-xs font-bold text-slate-900 truncate">
                                        {c.name}
                                      </span>
                                      <span className="font-mono text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                                        ID: {c.id}
                                      </span>
                                      {c.isVIP && (
                                        <Badge className="bg-amber-50 text-amber-800 border-amber-200 text-[9px] font-bold py-0 h-4">VIP</Badge>
                                      )}
                                      {c.isMember && (
                                        <Badge className="bg-blue-50 text-blue-800 border-blue-200 text-[9px] font-bold py-0 h-4">
                                          Member {c.memberId ? `(${c.memberId})` : ""}
                                        </Badge>
                                      )}
                                      {c.brand && (
                                        <Badge variant="outline" className="text-[9px] text-slate-500 py-0 h-4">
                                          {c.brand === "that_laundry_shop" ? "TLS" : "Noname"}
                                        </Badge>
                                      )}
                                    </div>

                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-[11px] text-slate-500">
                                      <span>Display Phone: <span className="font-medium text-slate-700">{c.phone || "-"}</span></span>
                                      {c.secondaryPhone && (
                                        <span>Secondary Phone: <span className="font-medium text-slate-700">{c.secondaryPhone}</span></span>
                                      )}
                                      <span>Created: <span className="text-slate-600">{c.createdAt ? format(new Date(c.createdAt), "dd/MM/yyyy HH:mm") : "-"}</span></span>
                                      {c.addresses && c.addresses.length > 0 && (
                                        <span className="text-slate-600">{c.addresses.length} address{c.addresses.length > 1 ? "es" : ""}</span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                {/* Middle: Stats (Jobs & Wallet) */}
                                <div className="flex items-center gap-6 px-2 self-start md:self-center shrink-0">
                                  <div className="text-left md:text-right">
                                    <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Orders</p>
                                    <p className={`text-xs font-black ${c.jobsCount > 0 ? "text-indigo-600" : "text-slate-400"}`}>
                                      {c.jobsCount} order{c.jobsCount !== 1 ? "s" : ""}
                                    </p>
                                    <p className="text-[10px] text-slate-400">LTV: ฿{c.ltv.toLocaleString()}</p>
                                  </div>

                                  <div className="text-left md:text-right">
                                    <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Wallet</p>
                                    <p className={`text-xs font-black ${(c.creditBalance || 0) < 0 ? "text-rose-600 font-black" : (c.creditBalance || 0) > 0 ? "text-emerald-600" : "text-slate-400"}`}>
                                      {formatBaht(c.creditBalance || 0)}
                                    </p>
                                  </div>
                                </div>

                                {/* Right: Primary Badge or Merge Button */}
                                <div className="flex items-center justify-end shrink-0 pl-2">
                                  {isPrimary ? (
                                    <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-100/80 text-emerald-800 border border-emerald-300 text-xs font-bold shadow-sm">
                                      <Check size={14} className="text-emerald-700" />
                                      <span>Primary Account (Master)</span>
                                    </div>
                                  ) : (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleOpenMergeModal(primaryCustomer, c)}
                                      className="h-8 px-3 text-xs font-bold text-rose-700 border-rose-300 hover:bg-rose-50 hover:text-rose-800 gap-1.5 rounded-xl shadow-sm cursor-pointer transition-all"
                                    >
                                      <GitMerge size={13} />
                                      <span>Merge into Primary</span>
                                    </Button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  {/* Pagination Controls */}
                  {totalDupPages > 1 && (
                    <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                      <p className="text-xs text-slate-500 font-medium">
                        Showing page <span className="font-bold text-slate-800">{dupPage}</span> of <span className="font-bold text-slate-800">{totalDupPages}</span> ({filteredDuplicateGroups.length} group{filteredDuplicateGroups.length > 1 ? "s" : ""})
                      </p>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={dupPage <= 1}
                          onClick={() => setDupPage(p => Math.max(1, p - 1))}
                          className="h-8 text-xs font-bold rounded-lg"
                        >
                          Previous
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={dupPage >= totalDupPages}
                          onClick={() => setDupPage(p => Math.min(totalDupPages, p + 1))}
                          className="h-8 text-xs font-bold rounded-lg"
                        >
                          Next
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        ) : viewLayout === "grid" ? (
          <div className={`p-4 sm:p-5 bg-slate-50/40 ${screenFit === "fit" ? "flex-1 min-h-0 overflow-y-auto custom-scrollbar" : ""}`}>
            {sortedCustomers.length === 0 ? (
              <div className="h-56 flex flex-col items-center justify-center text-slate-400 space-y-2 bg-white rounded-2xl border border-dashed border-slate-200">
                <Users size={36} className="text-slate-300" />
                <p className="font-bold text-sm text-slate-600">No customers found matching the search criteria</p>
                <p className="text-xs text-slate-400">Try adjusting your search keywords, brand, or segment filters</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {paginatedCustomers.map((customer) => {
                  const stats = customerAnalytics[customer.id] || { jobsCount: 0, ltv: 0 };
                  const isNewCustomer = customer.isNew === true;
                  const expired = customer.isMember && isWalletExpired(customer);
                  const balance = customer.creditBalance || 0;
                  const accentBorder = customer.isVIP
                    ? "border-t-amber-500"
                    : (customer.isCorporate || customer.tier === "corporate")
                      ? "border-t-amber-600"
                      : expired
                        ? "border-t-rose-500"
                        : customer.isMember
                          ? "border-t-indigo-500"
                          : "border-t-slate-300";

                  return (
                    <div
                      key={customer.id}
                      className={`group bg-white rounded-2xl border border-slate-200/80 border-t-4 ${accentBorder} shadow-2xs hover:shadow-md hover:border-slate-300 transition-all flex flex-col justify-between p-4 gap-3.5`}
                    >
                      {/* Top Header: Avatar + Name + Tier & Brand Badges + Quick Utility Icons */}
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="relative shrink-0">
                            <div className={`w-10 h-10 rounded-xl border flex items-center justify-center font-bold text-xs shadow-2xs ${getAvatarStyles(customer)}`}>
                              {getInitials(customer.name)}
                            </div>
                            {getAvatarBadge(customer)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedProfileCustomer(customer);
                                  setProfileOpen(true);
                                }}
                                className="font-extrabold text-slate-900 text-sm hover:text-indigo-600 transition-colors text-left truncate max-w-[180px] cursor-pointer"
                                title={customer.name}
                              >
                                {customer.name}
                              </button>
                              {customer.isVIP && (
                                <Badge className="bg-amber-50 text-amber-700 border border-amber-200/70 py-0 px-1.5 h-4.5 text-[9px] font-black uppercase tracking-wider flex items-center gap-0.5 rounded-md">
                                  <Star size={8} className="text-amber-500 fill-amber-500" /> VIP
                                </Badge>
                              )}
                              {(customer.isCorporate || customer.tier === "corporate") && (
                                <Badge className="bg-amber-50 text-amber-800 border border-amber-200/70 py-0 px-1.5 h-4.5 text-[9px] font-black uppercase tracking-wider flex items-center gap-0.5 rounded-md">
                                  <Building size={8} className="text-amber-600" /> CORP
                                </Badge>
                              )}
                              {isNewCustomer && (
                                <Badge className="bg-sky-50 text-sky-700 border border-sky-200/60 py-0 px-1.5 h-4.5 text-[9px] font-black uppercase tracking-wider rounded-md">
                                  NEW
                                </Badge>
                              )}
                              <Badge className={customer.brand === "noname_laundry" ? "bg-amber-100 text-amber-900 border border-amber-300 py-0 px-1.5 h-4.5 text-[9px] font-black uppercase rounded-md" : "bg-slate-100 text-slate-600 border border-slate-200 py-0 px-1.5 h-4.5 text-[9px] font-bold uppercase rounded-md"}>
                                {customer.brand === "noname_laundry" ? "Noname" : "TLS"}
                              </Badge>
                            </div>

                            {/* Contact row */}
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-medium text-slate-500 mt-1">
                              <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
                                <Phone size={10} className="text-slate-400" />
                                {customer.phone && customer.phone !== "-"
                                  ? customer.phone
                                  : customer.secondaryPhone || (customer.whatsappId ? `WA: ${customer.whatsappId}` : "-")}
                              </span>
                              {customer.lineId && (
                                <span className="inline-flex items-center gap-1 text-indigo-600 font-semibold truncate max-w-[140px]">
                                  <MessageCircle size={10} className="text-indigo-400 shrink-0" />
                                  {customer.lineId}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Utility Actions */}
                        <div className="flex items-center gap-0.5 bg-slate-50 border border-slate-200/70 rounded-lg p-0.5 shrink-0">
                          <button
                            type="button"
                            className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-indigo-600 hover:bg-white rounded-md transition-colors cursor-pointer"
                            title="Setup Recurring Laundry Schedule"
                            onClick={() => {
                              setRecurringModalCustomer(customer);
                              setActiveTab("recurring_orders");
                            }}
                          >
                            <RefreshCw size={13} />
                          </button>
                          <button
                            type="button"
                            className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-indigo-600 hover:bg-white rounded-md transition-colors cursor-pointer"
                            title="Customer Statement / Transaction Report"
                            onClick={() => {
                              setSelectedCustomerForReport(customer);
                              setActiveTab("customer_report");
                            }}
                          >
                            <FileText size={13} />
                          </button>
                          <button
                            type="button"
                            className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-white rounded-md transition-colors cursor-pointer"
                            title="View Customer Profile"
                            onClick={() => {
                              setSelectedProfileCustomer(customer);
                              setProfileOpen(true);
                            }}
                          >
                            <Eye size={13} />
                          </button>
                          <button
                            type="button"
                            className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-amber-600 hover:bg-white rounded-md transition-colors cursor-pointer"
                            title="Edit Customer"
                            onClick={() => openForm(customer)}
                          >
                            <Edit size={13} />
                          </button>
                          <button
                            type="button"
                            className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-white rounded-md transition-colors cursor-pointer"
                            title="Delete Customer"
                            onClick={() => handleDelete(customer.id, customer.name)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>

                      {/* Address Strip */}
                      <div className="flex items-center justify-between gap-2 bg-slate-50/90 border border-slate-100 rounded-xl px-3 py-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <MapPin size={12} className="text-indigo-500 shrink-0" />
                          <span className="text-xs font-semibold text-slate-700 truncate" title={customer.defaultAddress}>
                            {customer.defaultAddress || "No address provided"}
                          </span>
                        </div>
                        {customer.secondaryAddress ? (
                          <span className="inline-flex items-center gap-1 bg-white border border-slate-200/80 px-2 py-0.5 rounded-md text-[10px] font-extrabold text-slate-700 shrink-0 max-w-[130px] truncate" title={customer.secondaryAddress}>
                            <Building size={9} className="text-slate-400 shrink-0" />
                            {customer.secondaryAddress}
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-amber-600 bg-amber-50 border border-amber-200/60 px-1.5 py-0.5 rounded-md shrink-0">
                            No Room
                          </span>
                        )}
                      </div>

                      {/* Financial & LTV Dual Metric Strip */}
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className={`rounded-xl border px-3 py-2 ${
                          balance < 0
                            ? "bg-rose-50/60 border-rose-200/80"
                            : expired
                              ? "bg-rose-50/40 border-rose-200/70"
                              : balance > 0
                                ? "bg-emerald-50/50 border-emerald-200/70"
                                : "bg-slate-50/60 border-slate-200/60"
                        }`}>
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400">Credit Wallet</span>
                            {pendingWalletMap.byCustomer[customer.id] > 0 && (
                              <span className="text-[9px] font-extrabold text-amber-700 bg-amber-100 px-1.5 py-0.2 rounded-full">
                                Pending ({pendingWalletMap.byCustomer[customer.id]})
                              </span>
                            )}
                          </div>
                          <div className="flex items-baseline gap-1.5 mt-0.5">
                            <span className={`text-sm font-black tabular-nums ${
                              balance < 0 || expired ? "text-rose-600" : balance > 0 ? "text-emerald-700" : "text-slate-500"
                            }`}>
                              {formatBaht(balance)}
                            </span>
                            {expired && (
                              <span className="text-[9px] font-extrabold text-rose-600 uppercase">Expired</span>
                            )}
                          </div>
                        </div>

                        <div className="rounded-xl border border-slate-200/70 bg-slate-50/60 px-3 py-2">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-400">Customer LTV</span>
                            <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-1.5 py-0.2 rounded-full">
                              {stats.jobsCount} orders
                            </span>
                          </div>
                          <div className="flex items-baseline justify-between gap-1 mt-0.5">
                            <span className="text-sm font-black text-slate-900 tabular-nums">
                              ฿{stats.ltv.toLocaleString()}
                            </span>
                            <span className="text-[9px] font-semibold text-slate-400 truncate">
                              {getLastActiveText(stats.lastActiveDate)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Footer: Tier / Branch Badges + Quick Wallet Buttons */}
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <div className="flex flex-wrap items-center gap-1 min-w-0">
                          {Boolean(customer.memberId) && (
                            <Badge className="bg-indigo-50 text-indigo-700 border border-indigo-200/60 shadow-none font-bold text-[9px] h-4.5 py-0 px-1.5">
                              ID: {customer.memberId}
                            </Badge>
                          )}
                          {customer.branchId && (
                            <Badge className="bg-sky-50 text-sky-700 border border-sky-200/60 shadow-none font-bold text-[9px] h-4.5 py-0 px-1.5 flex items-center gap-0.5">
                              <Store size={8} />
                              {customer.branchId === "ONLINE" ? "Online" : (getCleanBranchName(shops.find(s => s.id === customer.branchId)?.name) || customer.branchId)}
                            </Badge>
                          )}
                          {customer.priceListId && customer.priceListId !== "regular" && (customer.isMember || customer.isVIP || customer.isCorporate || customer.priceListId !== "PL-MP56NWKW") ? (
                            <Badge className="bg-purple-50 text-purple-700 border border-purple-200/50 shadow-none font-bold text-[9px] h-4.5 py-0 px-1.5 flex items-center gap-0.5">
                              <Crown size={8} className="text-purple-600" />
                              {priceLists.find(p => p.id === customer.priceListId)?.name || "Special"}
                            </Badge>
                          ) : (
                            <Badge className="bg-slate-50 text-slate-500 border border-slate-200/60 shadow-none font-medium text-[9px] h-4.5 py-0 px-1.5">
                              Standard Rate
                            </Badge>
                          )}
                        </div>

                        {customer.isMember && (canTopUp || canAdjustBalance) && (
                          <div className="flex items-center gap-1 shrink-0">
                            {canTopUp && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 border-emerald-300 bg-emerald-50/80 text-emerald-700 hover:bg-emerald-600 hover:text-white hover:border-emerald-600 text-[10px] font-bold rounded-lg gap-1 cursor-pointer"
                                onClick={() => {
                                  if (onTopUp) {
                                    onTopUp(customer);
                                  } else {
                                    setTopUpCustomer(customer);
                                    setTopUpAmount("");
                                    setTopUpOpen(true);
                                  }
                                }}
                              >
                                <Wallet size={10} /> Top Up
                              </Button>
                            )}
                            {canAdjustBalance && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 border-amber-300 bg-amber-50/80 text-amber-700 hover:bg-amber-600 hover:text-white hover:border-amber-600 text-[10px] font-bold rounded-lg gap-1 cursor-pointer"
                                onClick={() => {
                                  setTopUpCustomer(customer);
                                  setTopUpAmount("");
                                  setTopUpOpen(true);
                                }}
                              >
                                <SlidersHorizontal size={10} /> Adjust
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className={`overflow-x-auto ${screenFit === "fit" ? "flex-1 min-h-0 overflow-y-auto custom-scrollbar" : ""}`}>
            <Table className="relative w-full">
              <TableHeader className={screenFit === "fit" ? "sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs shadow-2xs border-b border-slate-200/80" : ""}>
                <TableRow className="bg-slate-50/90 hover:bg-slate-50/90 border-b border-slate-200/80">
                  <TableHead className={`font-extrabold text-slate-500 pl-6 text-[10px] uppercase tracking-wider w-[26%] ${screenFit === "fit" ? "py-2.5" : "py-3"}`}>Customer & Contact</TableHead>
                  <TableHead className={`font-extrabold text-slate-500 text-[10px] uppercase tracking-wider w-[22%] ${screenFit === "fit" ? "py-2.5" : "py-3"}`}>Delivery Address</TableHead>
                  <TableHead className={`font-extrabold text-slate-500 text-[10px] uppercase tracking-wider w-[26%] ${screenFit === "fit" ? "py-2.5" : "py-3"}`}>Wallet & Pricing Tier</TableHead>
                  <TableHead className={`font-extrabold text-slate-500 text-[10px] uppercase tracking-wider text-right w-[12%] ${screenFit === "fit" ? "py-2.5" : "py-3"}`}>LTV & Activity</TableHead>
                  <TableHead className={`font-extrabold text-slate-500 pr-6 text-[10px] uppercase tracking-wider text-right w-[14%] ${screenFit === "fit" ? "py-2.5" : "py-3"}`}>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <AnimatePresence mode="popLayout">
                  {sortedCustomers.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="h-44 text-center text-slate-400">
                        <div className="flex flex-col items-center justify-center space-y-2">
                          <Users size={32} className="text-slate-300" />
                          <p className="font-semibold text-sm">No customers found matching the search criteria</p>
                          <p className="text-xs text-slate-400">Please try different keywords or change filter tabs</p>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : (
                    paginatedCustomers.map((customer, index) => {
                      const stats = customerAnalytics[customer.id] || { jobsCount: 0, ltv: 0 };
                      const isNewCustomer = customer.isNew === true;
                      const balance = customer.creditBalance || 0;
                      const expired = customer.isMember && isWalletExpired(customer);
                      const lastActiveLabel = getLastActiveText(stats.lastActiveDate);
                      const isRecentlyActive = lastActiveLabel.includes("today") || lastActiveLabel === "Yesterday" || lastActiveLabel.includes("days ago");

                      return (
                        <motion.tr
                          key={customer.id}
                          initial={{ opacity: 0, x: -6 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, scale: 0.98 }}
                          transition={{ delay: Math.min(index * 0.012, 0.2) }}
                          className="group border-b border-slate-100/90 hover:bg-indigo-50/25 transition-colors"
                        >
                          {/* 1. Profile Info & Avatar */}
                          <TableCell className={`pl-6 ${screenFit === "fit" ? "py-2" : "py-3"}`}>
                            <div className="flex items-center gap-3">
                              {/* Initials Avatar with dynamic tier badge */}
                              <div className="relative shrink-0">
                                <div className={`rounded-xl border flex items-center justify-center font-bold text-xs shadow-2xs shrink-0 ${screenFit === "fit" ? "w-8 h-8 text-[11px]" : "w-9.5 h-9.5"} ${getAvatarStyles(customer)}`}>
                                  {getInitials(customer.name)}
                                </div>
                                {getAvatarBadge(customer)}
                              </div>

                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedProfileCustomer(customer);
                                      setProfileOpen(true);
                                    }}
                                    className="font-extrabold text-slate-900 text-[13px] hover:text-indigo-600 transition-colors text-left cursor-pointer"
                                  >
                                    {customer.name}
                                  </button>
                                  {customer.isVIP && (
                                    <Badge className="bg-amber-50 text-amber-700 border border-amber-200/60 shadow-none py-0 px-1.5 h-4 text-[9px] font-black uppercase tracking-wider flex items-center gap-0.5 rounded-md">
                                      <Star size={8} className="text-amber-500 fill-amber-500" />
                                      VIP
                                    </Badge>
                                  )}
                                  {(customer.isCorporate || customer.tier === "corporate") && (
                                    <Badge className="bg-amber-50 text-amber-800 border border-amber-200/60 shadow-none py-0 px-1.5 h-4 text-[9px] font-black uppercase tracking-wider flex items-center gap-0.5 rounded-md">
                                      <Building size={8} className="text-amber-600" />
                                      CORP B2B
                                    </Badge>
                                  )}
                                  {!customer.isMember && !customer.isVIP && !customer.isCorporate && customer.tier !== "corporate" && Boolean(customer.memberId && customer.memberId.trim()) && (
                                    <Badge
                                      title={`Former Member (${customer.memberId}) downgraded to Standard Tier`}
                                      className="bg-amber-50 text-amber-800 border border-amber-300 shadow-none py-0 px-1.5 h-4 text-[9px] font-black uppercase tracking-wider flex items-center gap-0.5 rounded-md"
                                    >
                                      <Crown size={8} className="text-amber-600" />
                                      <span>↘ Ex-Member</span>
                                    </Badge>
                                  )}
                                  {isNewCustomer ? (
                                    <Badge className="bg-sky-50 text-sky-700 border border-sky-200/50 shadow-none py-0 px-1.5 h-4 text-[9px] font-black uppercase tracking-wider rounded-md">
                                      NEW
                                    </Badge>
                                  ) : null}
                                  {customer.brand === "noname_laundry" ? (
                                    <Badge className="bg-amber-100 text-amber-900 border border-amber-300 shadow-none py-0 px-1.5 h-4 text-[9px] font-black uppercase tracking-wider rounded-md">
                                      Noname
                                    </Badge>
                                  ) : (
                                    <Badge className="bg-slate-100 text-slate-600 border border-slate-200/80 shadow-none py-0 px-1.5 h-4 text-[9px] font-bold uppercase tracking-wider rounded-md">
                                      TLS
                                    </Badge>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-slate-500 text-[11px] font-medium">
                                  <span className="inline-flex items-center gap-1 text-slate-600 font-semibold">
                                    <Phone size={10} className="text-slate-400" />
                                    {customer.phone && customer.phone !== "-"
                                      ? customer.phone
                                      : customer.secondaryPhone || (customer.whatsappId ? `WA: ${customer.whatsappId}` : "-")}
                                  </span>
                                  {customer.whatsappId && customer.phone && customer.phone !== "-" && (
                                    <span className="inline-flex items-center gap-1">
                                      <MessageCircle size={10} className="text-emerald-500" />
                                      <span className="text-emerald-700 font-semibold">{customer.whatsappId}</span>
                                    </span>
                                  )}
                                  {customer.lineId && (
                                    <span className="inline-flex items-center gap-1">
                                      <MessageCircle size={10} className="text-indigo-400" />
                                      <span className="text-indigo-600 font-semibold">{customer.lineId}</span>
                                    </span>
                                  )}
                                  {customer.email && (
                                    <span className="inline-flex items-center gap-1 truncate max-w-[150px]">
                                      <Mail size={10} className="text-slate-400" />
                                      <span className="truncate">{customer.email}</span>
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </TableCell>

                          {/* 2. Address Column (Primary Address + secondary room details) */}
                          <TableCell className={screenFit === "fit" ? "py-2" : "py-3"}>
                            <div className="flex flex-col gap-1 max-w-[240px]">
                              <div className="flex items-start gap-1.5">
                                <MapPin size={12} className="text-indigo-500 shrink-0 mt-0.5" />
                                <span className="text-xs font-semibold text-slate-700 leading-snug line-clamp-1" title={customer.defaultAddress}>
                                  {customer.defaultAddress || "-"}
                                </span>
                              </div>
                              {customer.secondaryAddress ? (
                                <div className="inline-flex items-center gap-1 ml-4 bg-slate-100/90 border border-slate-200/70 px-2 py-0.5 rounded-md w-fit max-w-[210px]">
                                  <Building size={10} className="text-slate-500 shrink-0" />
                                  <span className="text-[10px] font-bold text-slate-700 truncate" title={customer.secondaryAddress}>
                                    {customer.secondaryAddress}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[10px] text-amber-600/90 font-semibold ml-4 inline-flex items-center gap-1">
                                  • No room/unit specified
                                </span>
                              )}
                            </div>
                          </TableCell>

                          {/* 3. Financial Wallet & Pricing Tier */}
                          <TableCell className={screenFit === "fit" ? "py-2" : "py-3"}>
                            <div className="space-y-1">
                              {/* Wallet Balance Pill + Status */}
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-extrabold tabular-nums border ${
                                  balance < 0
                                    ? "bg-rose-50 text-rose-700 border-rose-200"
                                    : expired
                                      ? "bg-rose-50/70 text-rose-600 border-rose-200/80"
                                      : balance > 0
                                        ? "bg-emerald-50/80 text-emerald-700 border-emerald-200/80"
                                        : "bg-slate-50 text-slate-400 border-slate-200/60 font-semibold"
                                }`}>
                                  <Wallet size={11} className={balance < 0 || expired ? "text-rose-500" : balance > 0 ? "text-emerald-600" : "text-slate-400"} />
                                  {formatBaht(balance)}
                                </span>

                                {pendingWalletMap.byCustomer[customer.id] > 0 && (
                                  <span className="text-[9px] font-extrabold text-amber-800 bg-amber-100/90 border border-amber-300/80 px-1.5 py-0.5 rounded-md">
                                    Pending ({pendingWalletMap.byCustomer[customer.id]})
                                  </span>
                                )}
                                {expired && (
                                  <span className="text-[9px] text-rose-600 font-extrabold bg-rose-50 px-1.5 py-0.5 rounded-md border border-rose-200">
                                    Expired
                                  </span>
                                )}
                              </div>

                              {/* Price tier & Member metadata row */}
                              <div className="flex flex-wrap items-center gap-1">
                                {Boolean(customer.memberId) && (
                                  <Badge className="bg-indigo-50/90 text-indigo-700 border border-indigo-200/60 shadow-none font-bold text-[9px] h-4 py-0 px-1.5 rounded">
                                    ID: {customer.memberId}
                                  </Badge>
                                )}

                                {customer.branchId && (
                                  <Badge className="bg-sky-50/90 text-sky-700 border border-sky-200/60 shadow-none font-bold text-[9px] h-4 py-0 px-1.5 rounded flex items-center gap-0.5">
                                    <Store size={8} />
                                    {customer.branchId === "ONLINE" ? "Online" : (getCleanBranchName(shops.find(s => s.id === customer.branchId)?.name) || customer.branchId)}
                                  </Badge>
                                )}

                                {(customer.isMember || Boolean(customer.memberId)) && customer.memberExpiryDate && (
                                  <Badge className={`border shadow-none font-bold text-[9px] h-4 py-0 px-1.5 rounded flex items-center gap-0.5 ${
                                    expired
                                      ? "bg-rose-50 text-rose-700 border-rose-200/60"
                                      : "bg-emerald-50/80 text-emerald-700 border-emerald-200/60"
                                  }`}>
                                    <Clock size={8} />
                                    {expired
                                      ? `Exp: ${format(new Date(customer.memberExpiryDate), "dd MMM yy")}`
                                      : `Exp: ${format(new Date(customer.memberExpiryDate), "dd MMM yy")}`
                                    }
                                  </Badge>
                                )}

                                {customer.priceListId && customer.priceListId !== "regular" && (customer.isMember || customer.isVIP || customer.isCorporate || customer.priceListId !== "PL-MP56NWKW") ? (
                                  <Badge className="bg-purple-50/90 text-purple-700 border border-purple-200/50 shadow-none font-bold text-[9px] h-4 py-0 px-1.5 rounded flex items-center gap-0.5">
                                    <Crown size={8} className="text-purple-600" />
                                    {priceLists.find(p => p.id === customer.priceListId)?.name || "Special Rate"}
                                  </Badge>
                                ) : (
                                  <Badge className="bg-slate-50 text-slate-500 border border-slate-200/60 shadow-none font-medium text-[9px] h-4 py-0 px-1.5 rounded">
                                    Standard Rate
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </TableCell>

                          {/* 4. LTV & Activity stats */}
                          <TableCell className={`text-right ${screenFit === "fit" ? "py-2" : "py-3"}`}>
                            <div className="flex flex-col items-end gap-0.5">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[13px] font-black text-slate-900 tabular-nums">
                                  ฿{stats.ltv.toLocaleString()}
                                </span>
                                <span className="text-[10px] text-indigo-700 bg-indigo-50 border border-indigo-100 font-bold px-1.5 py-0.2 rounded-md tabular-nums">
                                  {stats.jobsCount} {stats.jobsCount === 1 ? "order" : "orders"}
                                </span>
                              </div>
                              <span className="text-[10px] text-slate-400 font-medium inline-flex items-center gap-1">
                                <span className={`w-1.5 h-1.5 rounded-full ${isRecentlyActive ? "bg-emerald-500" : stats.jobsCount > 0 ? "bg-slate-300" : "bg-slate-200"}`} />
                                {lastActiveLabel}
                              </span>
                            </div>
                          </TableCell>

                          {/* 5. Action buttons */}
                          <TableCell className={`pr-6 text-right ${screenFit === "fit" ? "py-1.5" : "py-2.5"}`}>
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Top Up button — Package flow (Member customers only) */}
                              {canTopUp && customer.isMember && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7.5 px-2.5 border-emerald-300/90 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-600 hover:text-white hover:border-emerald-600 transition-all gap-1 text-[11px] font-bold rounded-lg cursor-pointer shadow-2xs"
                                  onClick={() => {
                                    if (onTopUp) {
                                      onTopUp(customer);
                                    } else {
                                      setTopUpCustomer(customer);
                                      setTopUpAmount("");
                                      setTopUpOpen(true);
                                    }
                                  }}
                                >
                                  <Wallet size={11} />
                                  Top Up
                                </Button>
                              )}

                              {/* Adjust Balance button — Admin & Accounting only (Member customers only) */}
                              {canAdjustBalance && customer.isMember && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7.5 px-2 border-amber-300/90 bg-amber-50/70 text-amber-700 hover:bg-amber-600 hover:text-white hover:border-amber-600 transition-all gap-1 text-[11px] font-bold rounded-lg cursor-pointer shadow-2xs"
                                  title="Adjust Balance (Manual)"
                                  onClick={() => {
                                    setTopUpCustomer(customer);
                                    setTopUpAmount("");
                                    setTopUpOpen(true);
                                  }}
                                >
                                  <SlidersHorizontal size={11} />
                                  Adjust
                                </Button>
                              )}

                              {/* Utility Icon Actions Group */}
                              <div className="flex items-center gap-0.5 bg-slate-50/80 border border-slate-200/80 rounded-lg p-0.5">
                                {/* Setup Recurring Schedule */}
                                <button
                                  type="button"
                                  className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-indigo-600 hover:bg-white hover:shadow-2xs rounded-md transition-all cursor-pointer"
                                  title="Setup Recurring Laundry Schedule"
                                  onClick={() => {
                                    setRecurringModalCustomer(customer);
                                    setActiveTab("recurring_orders");
                                  }}
                                >
                                  <RefreshCw size={13} />
                                </button>

                                {/* Customer Report / Statement button */}
                                <button
                                  type="button"
                                  className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-indigo-600 hover:bg-white hover:shadow-2xs rounded-md transition-all cursor-pointer"
                                  title="Customer Statement / Transaction Report"
                                  onClick={() => {
                                    setSelectedCustomerForReport(customer);
                                    setActiveTab("customer_report");
                                  }}
                                >
                                  <FileText size={14} />
                                </button>

                                {/* View detail button */}
                                <button
                                  type="button"
                                  className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-white hover:shadow-2xs rounded-md transition-all cursor-pointer"
                                  title="View Customer Profile"
                                  onClick={() => {
                                    setSelectedProfileCustomer(customer);
                                    setProfileOpen(true);
                                  }}
                                >
                                  <Eye size={14} />
                                </button>

                                {/* Edit button */}
                                <button
                                  type="button"
                                  className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-amber-600 hover:bg-white hover:shadow-2xs rounded-md transition-all cursor-pointer"
                                  title="Edit Customer"
                                  onClick={() => openForm(customer)}
                                >
                                  <Edit size={14} />
                                </button>

                                {/* Delete button */}
                                <button
                                  type="button"
                                  className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-white hover:shadow-2xs rounded-md transition-all cursor-pointer"
                                  title="Delete Customer"
                                  onClick={() => handleDelete(customer.id, customer.name)}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </div>
                          </TableCell>
                        </motion.tr>
                      );
                    })
                  )}
                </AnimatePresence>
              </TableBody>
            </Table>
          </div>
        )}

        {/* Pagination Controls */}
        {activeTab !== "customer_report" && activeTab !== "wallet_approvals" && activeTab !== "duplicates" && activeTab !== "vendors" && activeTab !== "recurring_orders" && totalItems > 0 && (
          <div className={`shrink-0 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 ${screenFit === "fit" ? "px-4 sm:px-6 py-2" : "px-6 py-4"}`}>
            <div className="flex items-center gap-4 text-xs font-semibold text-slate-500">
              <span>
                Showing {Math.min(totalItems, (currentPage - 1) * pageSize + 1)}-{Math.min(totalItems, currentPage * pageSize)} of {totalItems} {activeTab === "topup_history" ? "transactions" : "customers"}
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">Show:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 py-0 text-xs font-bold text-slate-700 shadow-sm focus:border-indigo-500 focus:outline-none cursor-pointer"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8 rounded-lg border-slate-200 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
              >
                <span className="sr-only">Previous Page</span>
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6"/></svg>
              </Button>

              {getPageNumbers().map((p, idx) => {
                if (p === "...") {
                  return (
                    <span key={`ell-${idx}`} className="px-2 text-xs font-semibold text-slate-400">
                      ...
                    </span>
                  );
                }
                const isSelected = p === currentPage;
                return (
                  <Button
                    key={`page-${p}`}
                    variant={isSelected ? "default" : "outline"}
                    className={`h-8 min-w-[32px] px-2.5 text-xs font-bold rounded-lg transition-all ${
                      isSelected
                        ? "bg-indigo-600 hover:bg-indigo-700 text-white border-transparent shadow-sm"
                        : "border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                    onClick={() => setCurrentPage(Number(p))}
                  >
                    {p}
                  </Button>
                );
              })}

              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8 rounded-lg border-slate-200 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                disabled={currentPage === totalPages}
              >
                <span className="sr-only">Next Page</span>
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6"/></svg>
              </Button>
            </div>
          </div>
        )}
      </motion.div>

      {/* dialog for customer add/edit */}
      <AdminCustomerDialog 
        open={dialogOpen} 
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditingCustomer(null);
        }} 
        customer={editingCustomer} 
      />

      {/* dialog for manual balance adjustment (legacy / migration) */}
      <Dialog open={topUpOpen} onOpenChange={setTopUpOpen}>
        <DialogContent className="sm:max-w-md p-0 bg-white overflow-hidden rounded-2xl border-none shadow-2xl">
          <form onSubmit={handleTopUpSubmit}>
            <DialogHeader className="p-6 pb-4 bg-amber-50 border-b border-amber-100">
              <DialogTitle className="flex items-center gap-2 text-xl font-bold text-amber-950">
                <div className="p-2 bg-amber-100 text-amber-600 rounded-lg">
                  <SlidersHorizontal size={24} />
                </div>
                Adjust Balance (Manual)
              </DialogTitle>
              <DialogDescription className="text-amber-800/80 mt-1">
                ปรับยอด Wallet โดยตรงสำหรับ <strong>{topUpCustomer?.name}</strong> — ใช้สำหรับ Update ยอดจากระบบเก่า
              </DialogDescription>
            </DialogHeader>

            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Current Balance */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Current Balance</span>
                <span className={`text-2xl font-black ${(topUpCustomer?.creditBalance || 0) < 0 ? "text-rose-600" : "text-slate-900"}`}>
                  {formatBaht(topUpCustomer?.creditBalance || 0)}
                </span>
              </div>

              {/* Adjustment Mode (+ / - Buttons) */}
              <div className="space-y-2">
                <Label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Adjustment Action</Label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setAdjustMode("add")}
                    className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-xs font-bold transition-all ${
                      adjustMode === "add"
                        ? "bg-emerald-500 text-white shadow-md shadow-emerald-200"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Plus size={15} />
                    <span>เพิ่มเงิน (+ Add)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdjustMode("deduct")}
                    className={`flex items-center justify-center gap-2 py-2.5 rounded-lg text-xs font-bold transition-all ${
                      adjustMode === "deduct"
                        ? "bg-rose-500 text-white shadow-md shadow-rose-200"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Minus size={15} />
                    <span>หักเงิน (- Deduct)</span>
                  </button>
                </div>
              </div>

              {/* Amount Input */}
              <div className="space-y-2">
                <Label className="text-xs font-bold text-slate-400 uppercase tracking-widest">Amount (฿)</Label>
                <div className="relative">
                  <span className={`absolute left-4 top-1/2 -translate-y-1/2 font-black text-lg ${
                    (topUpAmount.startsWith("-") || adjustMode === "deduct") ? "text-rose-600" : "text-emerald-600"
                  }`}>
                    {(topUpAmount.startsWith("-") || adjustMode === "deduct") ? "-" : "+"} ฿
                  </span>
                  <Input 
                    type="number" 
                    step="any"
                    required 
                    autoFocus 
                    placeholder="e.g. 500 หรือ -500" 
                    value={topUpAmount} 
                    onChange={e => {
                      const val = e.target.value;
                      setTopUpAmount(val);
                      if (val.startsWith("-")) {
                        setAdjustMode("deduct");
                      } else if (val.startsWith("+")) {
                        setAdjustMode("add");
                      }
                    }} 
                    className={`h-14 pl-14 border-slate-200 text-xl font-bold rounded-xl bg-white ${
                      (topUpAmount.startsWith("-") || adjustMode === "deduct") 
                        ? "focus-visible:ring-rose-500 text-rose-950" 
                        : "focus-visible:ring-emerald-500 text-emerald-950"
                    }`} 
                  />
                </div>
              </div>

              {/* Adjustment Reason Input */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center justify-between">
                  <span>เหตุผลในการปรับยอด (Reason) <span className="text-rose-500 font-bold">*</span></span>
                  <span className="text-[10px] text-rose-500 font-medium">บังคับระบุ (Required)</span>
                </Label>
                <Input 
                  type="text"
                  required
                  placeholder="e.g. ยกยอดจากระบบเดิม, ชดเชยผ้าเสียหาย, ปรับปรุงยอดผิดพลาด"
                  value={adjustReason}
                  onChange={e => setAdjustReason(e.target.value)}
                  className={`h-11 border text-xs rounded-xl bg-white text-slate-800 placeholder:text-slate-400 ${
                    !adjustReason.trim() && topUpAmount ? 'border-amber-400 focus:border-amber-500' : 'border-slate-200'
                  }`}
                />
                {!adjustReason.trim() && topUpAmount && (
                  <p className="text-[10px] text-amber-600 font-medium">* จำเป็นต้องใส่เหตุผลเพื่อบันทึกประวัติ (Log)</p>
                )}
              </div>

              {/* Member Expiry Date Input */}
              <div className="space-y-2 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Calendar size={14} className="text-indigo-600" />
                    <span>วันหมดอายุสมาชิก (Member Expiry Date)</span>
                  </Label>
                  {topUpCustomer?.memberExpiryDate && (
                    <span className="text-[11px] text-slate-500">
                      เดิม: <strong className={new Date(topUpCustomer.memberExpiryDate).getTime() < Date.now() ? "text-rose-600 font-bold" : "text-emerald-700 font-bold"}>
                        {format(new Date(topUpCustomer.memberExpiryDate), "dd/MM/yyyy")}
                      </strong>
                    </span>
                  )}
                </div>
                
                <div className="flex items-center gap-2">
                  <Input 
                    type="date"
                    value={adjustExpiryDate}
                    onChange={e => setAdjustExpiryDate(e.target.value)}
                    className="h-10 text-xs font-semibold rounded-xl bg-white border-slate-200 text-slate-900"
                  />
                  {adjustExpiryDate && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setAdjustExpiryDate("")}
                      className="h-10 px-3 text-xs font-bold text-slate-500 hover:text-rose-600 hover:bg-rose-50 border-slate-200 rounded-xl cursor-pointer"
                      title="ล้างวันหมดอายุ"
                    >
                      ล้าง
                    </Button>
                  )}
                </div>
              </div>

              {/* Live Preview Box */}
              {(() => {
                const raw = parseFloat(topUpAmount);
                const valid = !isNaN(raw) && raw !== 0;
                const delta = valid ? (raw < 0 ? raw : (adjustMode === "add" ? raw : -raw)) : 0;
                const cur = topUpCustomer?.creditBalance || 0;
                const projected = Math.round((cur + delta) * 100) / 100;
                const isAdd = delta >= 0;
                return (
                  <div className={`p-3.5 rounded-xl border transition-all ${
                    isAdd ? "bg-emerald-50/60 border-emerald-200 text-emerald-900" : "bg-rose-50/60 border-rose-200 text-rose-900"
                  }`}>
                    <div className="flex justify-between items-center text-xs font-semibold">
                      <span>ยอดหลังปรับปรุง (New Balance):</span>
                      <span className={`text-base font-black ${projected < 0 ? "text-rose-600" : ""}`}>
                        {formatBaht(projected)}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>

            <DialogFooter className="p-6 pt-4 bg-white border-t border-slate-100">
              <Button type="button" variant="ghost" onClick={() => setTopUpOpen(false)} disabled={adjustLoading} className="h-12 rounded-xl font-semibold px-6">Cancel</Button>
              {(() => {
                const raw = parseFloat(topUpAmount);
                const valid = !isNaN(raw) && raw !== 0;
                const delta = valid ? (raw < 0 ? raw : (adjustMode === "add" ? raw : -raw)) : 0;
                const isAdd = delta >= 0;
                return (
                  <Button 
                    type="submit" 
                    disabled={adjustLoading || !valid || !adjustReason.trim()}
                    className={`h-12 text-white font-bold rounded-xl px-8 shadow-lg transition-all ${
                      isAdd
                        ? "bg-emerald-600 hover:bg-emerald-700 shadow-emerald-100"
                        : "bg-rose-600 hover:bg-rose-700 shadow-rose-100"
                    } disabled:opacity-50 disabled:cursor-not-allowed`}
                  >
                    {adjustLoading
                      ? "Saving..."
                      : isAdd
                        ? `Confirm Add +฿${Math.abs(delta).toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                        : `Confirm Deduct -฿${Math.abs(delta).toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                  </Button>
                );
              })()}
            </DialogFooter>

          </form>
        </DialogContent>
      </Dialog>

      {/* Customer Profile detail modal */}
      <AdminCustomerProfileModal
        open={profileOpen}
        onOpenChange={setProfileOpen}
        customer={selectedProfileCustomer}
        onEditCustomer={(c) => {
          setProfileOpen(false);
          openForm(c);
        }}
        onViewJob={onViewJob}
      />

      {/* A5 Receipt Reprint Dialog */}
      {previewReceiptOpen && previewReceipt && (
        <A5ReceiptDialog
          open={previewReceiptOpen}
          onOpenChange={setPreviewReceiptOpen}
          receiptData={previewReceipt}
          activeShop={activeShop as any}
          currentLanguage="en"
        />
      )}

      {/* Payment Slip Lightbox Dialog */}
      <Dialog open={previewSlipModalOpen} onOpenChange={setPreviewSlipModalOpen}>
        <DialogContent className="max-w-lg p-0 bg-white overflow-hidden rounded-2xl border-none shadow-2xl z-[80]">
          <DialogHeader className="p-4 bg-slate-900 text-white flex flex-row items-center justify-between">
            <div className="flex items-center gap-2">
              <ImageIcon size={18} className="text-emerald-400" />
              <DialogTitle className="text-sm font-bold text-white">
                หลักฐานการชำระเงิน — {previewSlipTitle}
              </DialogTitle>
            </div>
            {previewSlipUrl && (
              <a
                href={previewSlipUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-slate-300 hover:text-white flex items-center gap-1 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 rounded-lg transition-colors mr-6"
              >
                <ExternalLink size={12} />
                <span>เปิดรูปเต็ม</span>
              </a>
            )}
          </DialogHeader>
          <div className="p-4 bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto">
            {previewSlipUrl ? (
              <img
                src={previewSlipUrl}
                alt="Payment Slip"
                className="max-w-full max-h-[68vh] object-contain rounded-lg shadow-lg border border-slate-800"
              />
            ) : (
              <div className="py-12 text-slate-500 text-xs">ไม่มีรูปภาพสลิป</div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Wallet Adjustment Details Modal */}
      <Dialog open={Boolean(selectedAdjustForView)} onOpenChange={(open) => { if (!open) setSelectedAdjustForView(null); }}>
        <DialogContent className="max-w-md p-0 bg-white overflow-hidden rounded-2xl border-none shadow-2xl z-[80]">
          <DialogHeader className={`p-4 text-white flex flex-row items-center justify-between ${
            selectedAdjustForView?.adjustMode === "add" ? "bg-emerald-600" : "bg-rose-600"
          }`}>
            <div className="flex items-center gap-2">
              <SlidersHorizontal size={18} className="text-white" />
              <DialogTitle className="text-sm font-bold text-white">
                {selectedAdjustForView?.adjustMode === "add" 
                  ? "รายละเอียดการปรับเพิ่มเงิน Wallet (Adjust Credit)" 
                  : "รายละเอียดการปรับลดเงิน Wallet (Adjust Debit)"}
              </DialogTitle>
            </div>
          </DialogHeader>

          {selectedAdjustForView && (
            <div className="p-5 space-y-4 text-xs">
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-100 flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Customer</span>
                  <span className="font-extrabold text-slate-800 text-sm">{selectedCustomerForReport?.name}</span>
                  {selectedCustomerForReport?.memberId && (
                    <span className="text-[10px] text-indigo-600 font-bold ml-1.5">
                      #{selectedCustomerForReport.memberId}
                    </span>
                  )}
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Amount</span>
                  <span className={`text-xl font-black ${selectedAdjustForView.adjustMode === "add" ? "text-emerald-600" : "text-rose-600"}`}>
                    {selectedAdjustForView.adjustMode === "add" ? "+" : "-"}฿{Number(selectedAdjustForView.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-slate-600">
                <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-bold block uppercase">Balance Before</span>
                  <span className="text-xs font-bold text-slate-700 font-mono">
                    {selectedAdjustForView.walletBalanceBefore != null ? formatBaht(selectedAdjustForView.walletBalanceBefore) : "-"}
                  </span>
                </div>
                <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                  <span className="text-[10px] text-slate-400 font-bold block uppercase">Balance After</span>
                  <span className="text-xs font-bold text-slate-900 font-mono">
                    {selectedAdjustForView.walletBalanceAfter != null ? formatBaht(selectedAdjustForView.walletBalanceAfter) : "-"}
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Reason (เหตุผลในการปรับยอด)</span>
                <div className="p-3 bg-amber-50/60 border border-amber-200/70 rounded-xl text-amber-950 font-medium">
                  {selectedAdjustForView.reason || "ไม่ได้ระบุเหตุผล"}
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                <div className="flex justify-between items-center">
                  <span>ผู้ทำรายการ (Adjusted By):</span>
                  <span className="font-bold text-slate-800">{selectedAdjustForView.actorName || "Admin"}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span>วัน-เวลาทำรายการ (Timestamp):</span>
                  <span className="font-medium text-slate-700">
                    {selectedAdjustForView.createdAt ? format(new Date(selectedAdjustForView.createdAt), "dd MMM yyyy HH:mm:ss") : "-"}
                  </span>
                </div>
                <div className="flex justify-between items-center font-mono text-[10px] text-slate-400">
                  <span>Ref ID:</span>
                  <span>{selectedAdjustForView.id}</span>
                </div>
              </div>

              <div className="pt-2">
                <Button 
                  onClick={() => setSelectedAdjustForView(null)}
                  className="w-full h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  ปิด (Close)
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Retroactive Slip Upload Modal */}
      <Dialog open={uploadSlipModalOpen} onOpenChange={(open) => { if (!isUploadingSlip) setUploadSlipModalOpen(open); }}>
        <DialogContent className="max-w-md p-0 bg-white overflow-hidden rounded-2xl border-none shadow-2xl z-[85]">
          <DialogHeader className="p-4 bg-slate-900 text-white flex flex-row items-center justify-between">
            <div className="flex items-center gap-2">
              <UploadCloud size={18} className="text-emerald-400" />
              <div>
                <DialogTitle className="text-sm font-bold text-white">
                  อัปโหลดรูปสลิปย้อนหลัง
                </DialogTitle>
                <DialogDescription className="text-[11px] text-slate-300 font-medium">
                  {selectedTxForUpload ? `บิล: ${selectedTxForUpload.id} — ลูกค้า: ${selectedTxForUpload.customerName}` : ""}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="p-5 space-y-4">
            <input
              type="file"
              accept="image/*"
              className="hidden"
              ref={slipFileInputRef}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleSelectSlipFile(file);
              }}
            />

            {uploadedSlipPreviewUrl ? (
              <div className="space-y-3">
                <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-900 flex items-center justify-center max-h-[320px] group shadow-inner">
                  <img
                    src={uploadedSlipPreviewUrl}
                    alt="Slip Preview"
                    className="max-h-[300px] w-auto object-contain py-2"
                  />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="bg-white/90 hover:bg-white text-slate-800 text-xs font-bold cursor-pointer"
                      onClick={() => slipFileInputRef.current?.click()}
                      disabled={isUploadingSlip}
                    >
                      <Edit3 size={13} className="mr-1" />
                      เปลี่ยนรูป
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      className="text-xs font-bold cursor-pointer"
                      onClick={() => {
                        setUploadedSlipFile(null);
                        setUploadedSlipPreviewUrl(null);
                        if (slipFileInputRef.current) slipFileInputRef.current.value = "";
                      }}
                      disabled={isUploadingSlip}
                    >
                      <Trash2 size={13} className="mr-1" />
                      ลบออก
                    </Button>
                  </div>
                </div>
                {uploadedSlipFile && (
                  <div className="flex items-center justify-between text-xs text-slate-500 px-1">
                    <span className="truncate max-w-[200px]">{uploadedSlipFile.name}</span>
                    <span>{(uploadedSlipFile.size / 1024).toFixed(0)} KB</span>
                  </div>
                )}
              </div>
            ) : (
              <div
                onClick={() => slipFileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleSelectSlipFile(file);
                }}
                className="border-2 border-dashed border-indigo-200 hover:border-indigo-400 bg-indigo-50/40 hover:bg-indigo-50/70 transition-all rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer group space-y-2"
              >
                <div className="w-12 h-12 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center group-hover:scale-110 transition-transform">
                  <UploadCloud size={24} />
                </div>
                <div>
                  <p className="text-xs font-bold text-slate-800">คลิกเพื่อเลือกไฟล์ หรือลากรูปมาวางที่นี่</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">รองรับไฟล์ JPG, PNG, WebP (สูงสุด 10MB) หรือกด Ctrl+V เพื่อวางรูป</p>
                </div>
              </div>
            )}

            {isUploadingSlip && (
              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between text-xs font-bold text-slate-700">
                  <span className="flex items-center gap-1.5 text-indigo-600">
                    <Loader2 size={13} className="animate-spin" />
                    กำลังอัปโหลดและบันทึกรูปสลิป...
                  </span>
                  <span>{slipUploadProgress}%</span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-indigo-600 h-2 transition-all duration-300 rounded-full"
                    style={{ width: `${slipUploadProgress}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isUploadingSlip}
              onClick={() => setUploadSlipModalOpen(false)}
              className="text-xs font-medium text-slate-600 cursor-pointer"
            >
              ยกเลิก
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isUploadingSlip || (!uploadedSlipFile && !uploadedSlipPreviewUrl)}
              onClick={handleSaveRetroactiveSlip}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold gap-1.5 px-4 rounded-xl shadow-md shadow-emerald-600/20 cursor-pointer"
            >
              {isUploadingSlip ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  กำลังบันทึก...
                </>
              ) : (
                <>
                  <CheckCircle2 size={13} />
                  บันทึกสลิป
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View-Only Job Detail Modal */}
      {selectedJobForView && (
        <Dialog open={!!selectedJobForView} onOpenChange={() => setSelectedJobForView(null)}>
          <DialogContent className="max-w-lg p-6 bg-white overflow-y-auto max-h-[90vh] z-[9999] rounded-2xl shadow-2xl border-none">
            <DialogHeader className="mb-4 pb-3 border-b border-slate-100 flex flex-row items-center justify-between">
              <DialogTitle className="text-base font-black text-slate-900 tracking-tight flex items-center gap-1.5">
                <ClipboardList size={18} className="text-indigo-500" />
                Job Details: {selectedJobForView.id}
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 text-xs font-semibold text-slate-700">
              {/* Customer details banner */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/60 space-y-1">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Customer Details</p>
                <div className="flex justify-between font-bold text-slate-800">
                  <span>Name: {selectedJobForView.customerName}</span>
                  <span>Phone: {selectedJobForView.customerPhone}</span>
                </div>
                {selectedJobForView.createdAt && (
                  <p className="text-[10px] text-slate-400 font-medium">Recorded Date: {format(new Date(selectedJobForView.createdAt), "dd MMM yyyy HH:mm")}</p>
                )}
              </div>

              {/* Status details */}
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/50 space-y-0.5">
                  <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider">Job Status</span>
                  <div className="text-slate-800 font-extrabold capitalize">{selectedJobForView.status}</div>
                </div>
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/50 space-y-0.5">
                  <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider">Payment Status</span>
                  <div className="flex items-center gap-1 text-slate-800 font-extrabold uppercase">
                    {selectedJobForView.isPaid ? (
                      <span className="text-emerald-600 font-bold">PAID ({selectedJobForView.paymentChannel || selectedJobForView.paymentMethod || "CASH"})</span>
                    ) : (
                      <span className="text-amber-500 font-bold">UNPAID</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Items details table */}
              <div className="space-y-1.5">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Order Details</p>
                <div className="border border-slate-200/80 rounded-xl overflow-hidden divide-y divide-slate-100 bg-slate-50/20">
                  {(selectedJobForView.items || []).length > 0 ? (
                    (selectedJobForView.items || []).map((it: any, index: number) => (
                      <div key={index} className="flex justify-between items-center p-3 text-xs font-bold text-slate-800">
                        <div className="flex flex-col gap-0.5">
                          <span>{it.name}</span>
                          <span className="text-[10px] text-slate-400 font-medium">Qty: {it.quantity} × ฿{it.price}</span>
                        </div>
                        <span className="font-extrabold text-slate-900">฿{(it.price * it.quantity).toFixed(0)}</span>
                      </div>
                    ))
                  ) : (
                    <div className="p-4 text-center font-bold text-slate-400">
                      {selectedJobForView.status === "topup" ? "Top-up Member Credits" : "No items listed"}
                    </div>
                  )}
                  <div className="flex justify-between items-center p-3 bg-slate-50/80 text-xs font-black text-slate-900">
                    <span>GRAND TOTAL</span>
                    <span className="text-indigo-600 text-sm">฿{(selectedJobForView.totalAmount || selectedJobForView.fee || 0).toFixed(0)}</span>
                  </div>
                </div>
              </div>

              {/* Uploaded Receipt Preview */}
              {selectedJobForView.billImageUrl && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Uploaded Receipts (Bill/Transfer)</p>
                  <div className="grid grid-cols-1 gap-2 pt-1">
                    {(() => {
                      try {
                        const urls = JSON.parse(selectedJobForView.billImageUrl);
                        const urlList = Array.isArray(urls) ? urls : [urls];
                        return urlList.map((url: string, index: number) => (
                          <div key={index} className="relative group border border-slate-200 rounded-xl overflow-hidden shadow-sm bg-slate-50 max-h-56 flex items-center justify-center p-1">
                            <img
                              src={url}
                              alt={`Receipt ${index + 1}`}
                              className="max-h-50 object-contain rounded-lg"
                            />
                            <button
                              type="button"
                              onClick={() => printImageUrl(url)}
                              className="absolute top-2 right-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg px-2.5 py-1 text-xs font-bold flex items-center gap-1 shadow-md transition-colors cursor-pointer"
                              title="พิมพ์รูปภาพนี้"
                            >
                              <Printer size={14} />
                              <span>พิมพ์</span>
                            </button>
                          </div>
                        ));
                      } catch {
                        return (
                          <div className="relative group border border-slate-200 rounded-xl overflow-hidden shadow-sm bg-slate-50 max-h-56 flex items-center justify-center p-1">
                            <img
                              src={selectedJobForView.billImageUrl}
                              alt="Receipt"
                              className="max-h-50 object-contain rounded-lg"
                            />
                            <button
                              type="button"
                              onClick={() => printImageUrl(selectedJobForView.billImageUrl)}
                              className="absolute top-2 right-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg px-2.5 py-1 text-xs font-bold flex items-center gap-1 shadow-md transition-colors cursor-pointer"
                              title="พิมพ์รูปภาพนี้"
                            >
                              <Printer size={14} />
                              <span>พิมพ์</span>
                            </button>
                          </div>
                        );
                      }
                    })()}
                  </div>
                </div>
              )}
            </div>

            <DialogFooter className="mt-6 pt-3 border-t border-slate-100">
              <Button
                onClick={() => setSelectedJobForView(null)}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white font-black uppercase text-xs tracking-wider rounded-xl h-9 cursor-pointer border-none"
              >
                Close View
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Customer Merge Confirmation Modal */}
      {mergePrimaryCustomer && mergeDuplicateCustomer && (
        <Dialog open={mergeModalOpen} onOpenChange={setMergeModalOpen}>
          <DialogContent className="max-w-2xl rounded-2xl p-6">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base font-black text-slate-900">
                <GitMerge className="text-rose-600" size={20} />
                <span>Confirm Customer Merge</span>
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Order history, wallet balance, and delivery addresses from the duplicate account will be safely transferred to the primary account, and the duplicate account will be removed.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 my-2">
              {/* Visual Before / After Comparison */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Duplicate Card (Will be removed) */}
                <div className="border border-rose-200 bg-rose-50/30 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-rose-100 pb-2">
                    <span className="text-xs font-black text-rose-800 flex items-center gap-1.5">
                      <Trash2 size={13} className="text-rose-600" />
                      Duplicate Account (Will be merged & removed)
                    </span>
                    <Badge variant="outline" className="text-[10px] font-mono text-rose-700 border-rose-200 bg-rose-50">
                      {mergeDuplicateCustomer.id}
                    </Badge>
                  </div>
                  <div>
                    <p className="text-xs font-extrabold text-slate-900">{mergeDuplicateCustomer.name}</p>
                    <p className="text-[11px] text-slate-500 font-mono mt-0.5">{mergeDuplicateCustomer.phone}</p>
                  </div>
                  <div className="bg-white/80 rounded-lg p-2.5 space-y-1.5 text-xs border border-rose-100">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Orders (Jobs):</span>
                      <span className="font-bold text-indigo-700">{mergeDuplicateCustomer.jobsCount} order{mergeDuplicateCustomer.jobsCount !== 1 ? "s" : ""}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Wallet Balance:</span>
                      <span className={`font-bold ${(mergeDuplicateCustomer.creditBalance || 0) < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                        {formatBaht(mergeDuplicateCustomer.creditBalance || 0)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Delivery Addresses:</span>
                      <span className="font-bold text-slate-700">{mergeDuplicateCustomer.addresses?.length || 0} address{mergeDuplicateCustomer.addresses?.length !== 1 ? "es" : ""}</span>
                    </div>
                  </div>
                </div>

                {/* Primary Card (Will be kept and enhanced) */}
                <div className="border border-emerald-200 bg-emerald-50/30 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-emerald-100 pb-2">
                    <span className="text-xs font-black text-emerald-800 flex items-center gap-1.5">
                      <CheckCircle2 size={13} className="text-emerald-600" />
                      Primary Account (Will be retained)
                    </span>
                    <Badge variant="outline" className="text-[10px] font-mono text-emerald-700 border-emerald-200 bg-emerald-50">
                      {mergePrimaryCustomer.id}
                    </Badge>
                  </div>
                  <div>
                    <p className="text-xs font-extrabold text-slate-900">{mergePrimaryCustomer.name}</p>
                    <p className="text-[11px] text-slate-500 font-mono mt-0.5">{mergePrimaryCustomer.phone}</p>
                  </div>
                  <div className="bg-white/80 rounded-lg p-2.5 space-y-1.5 text-xs border border-emerald-100">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Combined Orders:</span>
                      <span className="font-bold text-indigo-700">
                        {mergePrimaryCustomer.jobsCount} + {mergeDuplicateCustomer.jobsCount} = {mergePrimaryCustomer.jobsCount + mergeDuplicateCustomer.jobsCount} orders
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Combined Wallet Balance:</span>
                      {(() => {
                        const comb = (mergePrimaryCustomer.creditBalance || 0) + (mergeDuplicateCustomer.creditBalance || 0);
                        return (
                          <span className={`font-bold ${comb < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                            {formatBaht(comb)}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Delivery Addresses:</span>
                      <span className="font-bold text-slate-700">Combined (Duplicates deduplicated)</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Safety Guarantee Notice */}
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 flex items-start gap-2">
                <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-bold">Database Transaction Guarantee</p>
                  <p className="text-[11px] text-amber-700">
                    All financial and order history will be permanently transferred to the primary account. A detailed audit trail will be recorded in Activity Logs.
                  </p>
                </div>
              </div>
            </div>

            <DialogFooter className="mt-4 gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isMerging}
                onClick={() => setMergeModalOpen(false)}
                className="text-xs font-bold rounded-xl h-9"
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={isMerging}
                onClick={handleConfirmMerge}
                className="bg-rose-600 hover:bg-rose-700 text-white font-black text-xs rounded-xl h-9 px-4 gap-1.5 shadow-sm border-none"
              >
                {isMerging ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Merging accounts...</span>
                  </>
                ) : (
                  <>
                    <GitMerge size={14} />
                    <span>Confirm Merge</span>
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* 1-Click Batch Merge Modal for Rapid Duplicates */}
      <Dialog open={batchMergeModalOpen} onOpenChange={setBatchMergeModalOpen}>
        <DialogContent className="max-w-md rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-black text-slate-900">
              <Sparkles className="text-amber-500" size={20} />
              <span>1-Click Auto-Merge Rapid Duplicates</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Identified duplicate accounts created from rapid double-clicks (within 60 seconds) with identical customer names.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 my-2 text-xs">
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 space-y-2 text-amber-900">
              <div className="flex items-center gap-2 font-bold text-amber-800">
                <CheckCircle2 size={16} className="text-amber-600" />
                <span>Found {rapidDuplicateCount} group{rapidDuplicateCount > 1 ? "s" : ""} matching rapid duplicate criteria</span>
              </div>
              <ul className="list-disc pl-5 space-y-1 text-[11px] text-amber-800/90">
                <li>Identical normalized phone number</li>
                <li>Exact match customer name</li>
                <li>Created within 60 seconds of each other</li>
                <li>The system will automatically select the account with existing orders or wallet balance as the primary account</li>
              </ul>
            </div>
          </div>

          <DialogFooter className="mt-4 gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isBatchMerging}
              onClick={() => setBatchMergeModalOpen(false)}
              className="text-xs font-bold rounded-xl h-9"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={isBatchMerging || rapidDuplicateCount === 0}
              onClick={handleConfirmBatchMerge}
              className="bg-amber-600 hover:bg-amber-700 text-white font-black text-xs rounded-xl h-9 px-4 gap-1.5 shadow-sm border-none"
            >
              {isBatchMerging ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Merging accounts...</span>
                </>
              ) : (
                <>
                  <Sparkles size={14} />
                  <span>Confirm Auto-Merge ({rapidDuplicateCount} groups)</span>
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
});