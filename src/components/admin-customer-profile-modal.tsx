import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { 
  Phone, MapPin, Star, FileText, Calendar, CreditCard, Wallet, Crown, Building, Mail, 
  Clock, AlertTriangle, Receipt, Eye, Coins, ImageIcon, ExternalLink, X, Edit, MessageCircle, 
  MessageSquare, ShieldCheck, CheckCircle2, Plus, Trash2, Tag, Check, Smartphone, Globe, 
  AlertCircle, ChevronRight, UserCheck, Shield, Ticket, Gift, Sparkles, Copy, Ban, Truck, Loader2, Bike, FileDown,
  ClipboardCheck, Send, Building2
} from "lucide-react";

import { format } from "date-fns";
import { type Customer, type CustomerAddress, type CustomerCoupon, customerStore, shopStore, walletApprovalStore, priceListStore } from "@/lib/store";
import { api } from "@/lib/api";
import { useSyncExternalStore, useState, useEffect, useMemo } from "react";
import { useJobs } from "@/lib/use-jobs";
import { motion, AnimatePresence } from "framer-motion";
import { 
  getTopUpTransactionsAction, 
  addCustomerAddressAction, 
  deleteCustomerAddressAction, 
  setPrimaryCustomerAddressAction,
  getCustomerCouponsAction,
  updateCustomerCouponStatusAction,
  getCustomerJobsAction,
  getCustomerWalletAdjustmentsAction
} from "@/actions/db";
import {
  createTask,
  updateTask,
  addTaskNote,
  getCustomerTasksAction,
  type TaskItem,
  type TaskNote,
  type TaskPriority,
  type TaskStatus,
} from "@/actions/tasks";
import { extractTaskMetaFromNotesJson } from "@/lib/task-meta";
import { A5ReceiptDialog } from "@/components/a5-receipt-dialog";
import { AdminIssueCouponDialog } from "@/components/admin-issue-coupon-dialog";
import { WalletStatementDialog } from "@/components/wallet-statement-dialog";
import { type ReceiptData } from "@/components/thermal-receipt-dialog";
import { isWalletExpired, isValidPhoneNumber, formatBaht, resolveCustomerPhones, isThaiPhoneNumber } from "@/lib/utils";
import { toast } from "sonner";
import { useAuth } from "@/providers/auth-provider";
import { getCategoryLabel, getCategoryIcon } from "@/lib/promotions";

// Helper to extract initials for avatar
const getInitials = (name: string) => {
  if (!name) return "??";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return parts[0].substring(0, 2).toUpperCase();
};

// Calculate age from DOB string (YYYY-MM-DD)
function calculateAge(dobStr?: string | null): number | null {
  if (!dobStr) return null;
  const birth = new Date(dobStr);
  if (isNaN(birth.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age >= 0 ? age : null;
}

// Clean international whatsapp URL
function getWhatsAppUrl(phoneStr?: string | null): string | null {
  if (!phoneStr) return null;
  let digits = phoneStr.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("0")) {
    digits = "66" + digits.substring(1);
  }
  return `https://wa.me/${digits}`;
}

export interface SupportTicket {
  id: string;
  title: string;
  category: string;
  urgency: "NORMAL URGENCY" | "URGENT" | "LOW URGENCY";
  status: "RESOLVED" | "IN PROGRESS" | "OPEN";
  affectedItem: string;
  customerMessage: string;
  staffResponse: string;
  channel: string;
  loggedAt: string;
}

export function AdminCustomerProfileModal({ 
  open, 
  onOpenChange, 
  customer,
  onEditCustomer,
  onViewJob,
  initialTab,
  initialTasks,
}: { 
  open: boolean; 
  onOpenChange: (open: boolean) => void; 
  customer: Customer | null;
  onEditCustomer?: (c: Customer) => void;
  onViewJob?: (job: any) => void;
  initialTab?: "profile" | "orders" | "tickets";
  initialTasks?: TaskItem[];
}) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin';
  const isCSO = user?.role === 'cso' || Boolean(user?.permissions?.includes('cso'));
  const isMarketing = user?.role === 'marketing' || user?.department === 'marketing' || Boolean(user?.permissions?.includes('marketing'));
  const canSeeCoupons = isAdmin || isCSO || isMarketing;

  const jobs = useJobs();
  const shops = useSyncExternalStore(shopStore.subscribe, shopStore.getSnapshot, shopStore.getSnapshot);
  const activeShop = shops[0];
  const isStandardPlan = activeShop?.plan === 'standard';

  const pendingWalletMap = useSyncExternalStore(walletApprovalStore.subscribe, walletApprovalStore.getSnapshot, walletApprovalStore.getSnapshot);
  const pendingCount = customer?.id ? (pendingWalletMap.byCustomer[customer.id] || 0) : 0;

  const priceLists = useSyncExternalStore(priceListStore.subscribe, priceListStore.getSnapshot, priceListStore.getSnapshot);
  const assignedPriceList = useMemo(() => {
    if (!customer?.priceListId || customer.priceListId === "regular") return "Regular (Standard Base)";
    const found = priceLists.find(p => p.id === customer.priceListId);
    return found ? `${found.name}${found.isDefault ? " (Default)" : ""}` : customer.priceListId;
  }, [customer?.priceListId, priceLists]);

  // Main 3 Tabs: "profile" | "orders" | "tickets"
  const [activeTab, setActiveTab] = useState<"profile" | "orders" | "tickets">("profile");

  // Orders Tab sub-switch: "orders" | "ledger" | "coupons"
  const [ordersSubTab, setOrdersSubTab] = useState<"orders" | "ledger" | "coupons">("orders");

  // Customer Coupons state
  const [coupons, setCoupons] = useState<CustomerCoupon[]>([]);
  const [isLoadingCoupons, setIsLoadingCoupons] = useState(false);
  const [couponStatusFilter, setCouponStatusFilter] = useState<"all" | "ACTIVE" | "USED" | "EXPIRED">("all");
  const [issueCouponModalOpen, setIssueCouponModalOpen] = useState(false);

  // DB Jobs full history state
  const [dbJobs, setDbJobs] = useState<any[]>([]);
  const [isLoadingJobs, setIsLoadingJobs] = useState(false);

  const fetchCoupons = () => {
    if (!customer?.id || !canSeeCoupons) return;
    setIsLoadingCoupons(true);
    getCustomerCouponsAction({ customerId: customer.id })
      .then(res => {
        if (res.success && res.coupons) {
          setCoupons(res.coupons as unknown as CustomerCoupon[]);
        }
      })
      .catch(err => console.error("Failed to load customer coupons:", err))
      .finally(() => setIsLoadingCoupons(false));
  };

  const filteredCoupons = useMemo(() => {
    if (couponStatusFilter === "all") return coupons;
    if (couponStatusFilter === "EXPIRED") {
      return coupons.filter(c => c.status === "EXPIRED" || c.status === "VOID");
    }
    return coupons.filter(c => c.status === couponStatusFilter);
  }, [coupons, couponStatusFilter]);

  const [copiedCouponId, setCopiedCouponId] = useState<string | null>(null);

  const handleCopyCouponCode = (coupon: CustomerCoupon) => {
    navigator.clipboard.writeText(coupon.code);
    setCopiedCouponId(coupon.id);
    toast.success(`คัดลอกโค้ด ${coupon.code} เรียบร้อยแล้ว`);
    setTimeout(() => setCopiedCouponId(null), 2000);
  };

  const handleVoidCoupon = async (coupon: CustomerCoupon) => {
    if (!confirm(`คุณต้องการยกเลิกวอยเชอร์ "${coupon.code}" (${coupon.name}) ใช่หรือไม่?`)) return;
    try {
      const res = await updateCustomerCouponStatusAction(coupon.id, "VOID");
      if (res.success) {
        toast.success("ยกเลิกวอยเชอร์เรียบร้อย");
        fetchCoupons();
      } else {
        toast.error(res.error || "เกิดข้อผิดพลาดในการยกเลิกวอยเชอร์");
      }
    } catch (err: any) {
      toast.error(err.message || "เกิดข้อผิดพลาด");
    }
  };

  const renderDiscountBadge = (coupon: CustomerCoupon) => {
    switch (coupon.discountType) {
      case "PERCENTAGE":
        return <span className="font-black text-rose-600">-{coupon.discountValue}%</span>;
      case "FREE_DELIVERY":
        return (
          <span className="font-black text-sky-600 flex items-center gap-1">
            <Truck size={14} /> ฟรีค่าจัดส่ง
          </span>
        );
      case "CASH_VOUCHER":
        return <span className="font-black text-amber-600">วอยเชอร์ ฿{coupon.discountValue}</span>;
      case "FIXED":
      default:
        return <span className="font-black text-emerald-600">-฿{coupon.discountValue}</span>;
    }
  };

  // Local state for addresses, legacy tickets, and synced DB Customer Tasks
  const [localAddresses, setLocalAddresses] = useState<CustomerAddress[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [dbCustomerTasks, setDbCustomerTasks] = useState<TaskItem[]>([]);
  const [isLoadingTasks, setIsLoadingTasks] = useState(false);
  const [followUpDrafts, setFollowUpDrafts] = useState<Record<string, string>>({});
  const [savingTaskId, setSavingTaskId] = useState<string | null>(null);

  // Modals inside profile
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinValue, setPinValue] = useState("");
  const [isUpdatingPin, setIsUpdatingPin] = useState(false);

  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);

  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [newAddrLabel, setNewAddrLabel] = useState("Home Condo");
  const [newAddrPlace, setNewAddrPlace] = useState("");
  const [newAddrFull, setNewAddrFull] = useState("");
  const [newAddrRoom, setNewAddrRoom] = useState("");
  const [newAddrDistrict, setNewAddrDistrict] = useState("Watthana");
  const [newAddrJuristic, setNewAddrJuristic] = useState(true);
  const [newAddrMaps, setNewAddrMaps] = useState("");
  const [newAddrPrimary, setNewAddrPrimary] = useState(false);
  const [isSavingAddr, setIsSavingAddr] = useState(false);

  const [ticketModalOpen, setTicketModalOpen] = useState(false);
  const [newTicketTitle, setNewTicketTitle] = useState("");
  const [newTicketCat, setNewTicketCat] = useState("Special Laundry Request");
  const [newTicketDept, setNewTicketDept] = useState("branch_ops");
  const [newTicketJobId, setNewTicketJobId] = useState("");
  const [newTicketUrgency, setNewTicketUrgency] = useState<"NORMAL URGENCY" | "URGENT" | "LOW URGENCY">("NORMAL URGENCY");
  const [newTicketStatus, setNewTicketStatus] = useState<"RESOLVED" | "IN PROGRESS" | "OPEN">("OPEN");
  const [newTicketItem, setNewTicketItem] = useState("");
  const [newTicketCustMsg, setNewTicketCustMsg] = useState("");
  const [newTicketStaffResp, setNewTicketStaffResp] = useState("");
  const [newTicketChannel, setNewTicketChannel] = useState("WHATSAPP");
  const [isSavingTicket, setIsSavingTicket] = useState(false);

  // Wallet & Top-up ledger state
  const [topUpTxs, setTopUpTxs] = useState<any[]>([]);
  const [isLoadingTopUps, setIsLoadingTopUps] = useState(false);
  const [walletTxs, setWalletTxs] = useState<any[]>([]);
  const [isLoadingWallet, setIsLoadingWallet] = useState(false);
  const [customerAdjustments, setCustomerAdjustments] = useState<any[]>([]);

  // Receipt Preview
  const [previewReceipt, setPreviewReceipt] = useState<ReceiptData | null>(null);
  const [previewReceiptOpen, setPreviewReceiptOpen] = useState(false);

  // Slip Image Preview
  const [previewSlipModalOpen, setPreviewSlipModalOpen] = useState(false);
  const [previewSlipUrl, setPreviewSlipUrl] = useState<string | null>(null);
  const [previewSlipTitle, setPreviewSlipTitle] = useState("");
  const [walletStatementOpen, setWalletStatementOpen] = useState(false);

  // Initialize and load customer data
  useEffect(() => {
    if (open && customer?.id) {
      // Set local addresses from database only
      setLocalAddresses(customer.addresses || []);

      // Load tickets from localStorage for this specific customer (empty if none)
      const storageKey = `crm_tickets_${customer.id}`;
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        try {
          setTickets(JSON.parse(saved));
        } catch {
          setTickets([]);
        }
      } else {
        setTickets([]); // Real data only - no seed
      }

      // Fetch customer jobs full history from DB
      setIsLoadingJobs(true);
      getCustomerJobsAction(customer.id, customer.phone)
        .then(res => setDbJobs(res || []))
        .catch(err => console.error("Failed to load customer jobs for profile modal:", err))
        .finally(() => setIsLoadingJobs(false));

      // Fetch top-up & wallet history
      setIsLoadingTopUps(true);
      setIsLoadingWallet(true);
      getTopUpTransactionsAction(customer.id)
        .then(txs => setTopUpTxs(txs || []))
        .catch(err => console.error("Failed to load customer top-up transactions:", err))
        .finally(() => setIsLoadingTopUps(false));

      api.getWalletTransactions({ customerId: customer.id })
        .then(txs => setWalletTxs((txs || []).filter((t: any) => t.type !== "UNLOCK_PAID")))
        .catch(err => console.error("Failed to load customer wallet transactions:", err))
        .finally(() => setIsLoadingWallet(false));

      getCustomerWalletAdjustmentsAction(customer.id)
        .then(adjs => setCustomerAdjustments(adjs || []))
        .catch(err => console.error("Failed to load customer adjustments:", err));

      // Fetch customer coupons
      if (canSeeCoupons) {
        fetchCoupons();
      }

      // Fetch synced DB tasks / complaints / feedbacks linked to this customer or their orders
      if (initialTab) {
        setActiveTab(initialTab);
      }
      if (initialTasks && initialTasks.length > 0) {
        setDbCustomerTasks(initialTasks);
      }
      setIsLoadingTasks(true);
      getCustomerTasksAction({
        customerId: customer.id,
        customerPhone: customer.phone,
        customerName: customer.name,
        customerMemberId: customer.memberId,
      })
        .then((res) => {
          const fromServer = res.success && res.data ? res.data : [];
          const mergedMap = new Map<string, TaskItem>();
          (initialTasks || []).forEach((t) => {
            if (t?.id) mergedMap.set(t.id, t);
          });
          fromServer.forEach((t) => {
            if (t?.id) mergedMap.set(t.id, t);
          });
          setDbCustomerTasks(Array.from(mergedMap.values()));
        })
        .catch(() => {
          if (!initialTasks || initialTasks.length === 0) {
            setDbCustomerTasks([]);
          }
        })
        .finally(() => setIsLoadingTasks(false));
    } else {
      setDbJobs([]);
      setDbCustomerTasks([]);
    }
  }, [open, customer?.id, customer?.phone, customer?.memberId, canSeeCoupons, initialTab]);

  // Jobs calculation from actual jobs (combining DB on-demand jobs + in-memory jobs)
  const { jobsCount, ltv, customerJobs } = useMemo(() => {
    if (!customer) return { jobsCount: 0, ltv: 0, customerJobs: [] };
    const hasValidPhone = isValidPhoneNumber(customer.phone);
    const cName = (customer.name || "").trim().toLowerCase();

    const jobMap = new Map<string, any>();
    dbJobs.forEach(j => jobMap.set(j.id, j));

    jobs.filter(j => {
      // If job already has an explicit customerId, strictly match by customerId (never cross-match via shared phone/name)
      if (j.customerId) return j.customerId === customer.id;
      if (hasValidPhone && j.customerPhone === customer.phone) return true;
      if (!hasValidPhone && j.customerName && j.customerName.trim().toLowerCase() === cName) return true;
      return false;
    }).forEach(j => {
      if (!jobMap.has(j.id)) jobMap.set(j.id, j);
    });

    const custJobs = Array.from(jobMap.values());
    const countedJobs = custJobs.filter(j => isStandardPlan ? Boolean(j.isShopPaid) : j.status === "completed");
    return {
      customerJobs: custJobs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
      jobsCount: countedJobs.length,
      ltv: countedJobs.reduce((sum, j) => sum + (j.totalAmount || j.fee || 0), 0)
    };
  }, [jobs, dbJobs, customer, isStandardPlan]);

  // Active vs Past jobs (Real data only)
  const { activeJobs, pastJobs, totalWeightProcessed, totalRevenue } = useMemo(() => {
    const active = customerJobs.filter(j => j.status !== "completed" && j.status !== "cancel");
    const past = customerJobs.filter(j => j.status === "completed");
    
    // Calculate total weight from actual jobs
    const weightSum = customerJobs.reduce((acc, j) => acc + (Number((j as any).weight) || 0), 0);

    // Calculate revenue from actual jobs
    const revSum = customerJobs.reduce((acc, j) => acc + (j.isShopPaid || j.status === "completed" ? (j.totalAmount || j.fee || 0) : 0), 0);

    return {
      activeJobs: active,
      pastJobs: past,
      totalWeightProcessed: weightSum,
      totalRevenue: revSum > 0 ? revSum : ltv
    };
  }, [customerJobs, ltv]);

  // Real Display Addresses (from DB table CustomerAddress or real defaultAddress)
  const displayAddresses = useMemo(() => {
    if (localAddresses.length > 0) return localAddresses;
    if (customer?.addresses && customer.addresses.length > 0) return customer.addresses;
    
    // Fallback ONLY to real defaultAddress if present and valid (not empty or "--")
    if (customer?.defaultAddress && customer.defaultAddress.trim() !== "--" && customer.defaultAddress.trim() !== "-") {
      return [{
        id: "addr-default-1",
        customerId: customer.id,
        label: "Default Address",
        placeName: customer.defaultAddress,
        address: customer.defaultAddress,
        roomNumber: customer.roomNo || null,
        district: "Bangkok",
        leaveWithJuristic: true,
        isPrimary: true,
      }];
    }

    return [];
  }, [localAddresses, customer]);

  const phoneResolution = useMemo(() => {
    return resolveCustomerPhones({ customer });
  }, [customer]);

  // Unified Full Credit Wallet Ledger since day one
  const unifiedLedger = useMemo(() => {
    if (!customer) return [];

    // 1. Process Top-ups from Transaction table (filtering out pending/failed/reversal and duplicate Beam PaymentLink request rows)
    const rawValidTopups = (topUpTxs || []).filter((tx: any) => {
      const st = String(tx.status || "COMPLETED").toUpperCase();
      if (st === "PENDING" || st === "FAILED" || st === "CANCELLED" || st === "REJECTED") return false;
      if (String(tx.id || "").toUpperCase().startsWith("REV-")) return false;
      let meta: any = {};
      try { meta = JSON.parse(tx.description || "{}"); } catch {}
      if (meta.originalTxId || /reversal/i.test(meta.reason || "")) return false;
      return true;
    });

    const topups = rawValidTopups.filter((tx: any, idx: number, arr: any[]) => {
      let meta: any = {};
      try { meta = JSON.parse(tx.description || "{}"); } catch {}
      const hasBal = tx.balanceAfter != null || meta.balanceAfter != null;
      if (!hasBal && meta.paymentLinkId) {
        const txTime = new Date(tx.createdAt).getTime();
        const totalCred = Number(meta.totalCredit) || Number(tx.totalCredit) || Number(tx.amount) || 0;
        const hasCompletedTwin =
          arr.some((other, oIdx) => {
            if (oIdx === idx) return false;
            let oMeta: any = {};
            try { oMeta = JSON.parse(other.description || "{}"); } catch {}
            const oCred = Number(oMeta.totalCredit) || Number(other.totalCredit) || Number(other.amount) || 0;
            const oHasBal = other.balanceAfter != null || oMeta.balanceAfter != null;
            return oHasBal && Math.abs(oCred - totalCred) < 0.01 && Math.abs(new Date(other.createdAt).getTime() - txTime) < 3600000;
          }) ||
          (walletTxs || []).some((wt: any) =>
            wt.type === "TOPUP" &&
            ((wt.reason && wt.reason.includes(meta.paymentLinkId)) ||
              (Math.abs(Number(wt.amount || 0) - totalCred) < 0.01 && Math.abs(new Date(wt.createdAt).getTime() - txTime) < 3600000))
          );
        if (hasCompletedTwin) return false;
      }
      return true;
    }).map((tx: any) => {
      let meta: any = {};
      try { meta = JSON.parse(tx.description || "{}"); } catch {}
      const totalCredit = Number(meta.totalCredit) || Number(tx.totalCredit) || Number(tx.amount) || 0;
      const paidAmount = Number(tx.amount) || 0;
      const bonusAmount = Number(meta.bonusAmount) || Number(tx.bonusAmount) || 0;
      return {
        id: tx.id,
        createdAt: new Date(tx.createdAt),
        type: "TOPUP",
        direction: "CREDIT" as const,
        amount: totalCredit,
        paidAmount,
        bonusAmount,
        packageName: tx.packageName || meta.packageName || "Member Package Top-Up",
        paymentChannel: tx.paymentChannel || meta.paymentChannel || "Transfer",
        slipImageUrl: tx.slipImageUrl || meta.slipImageUrl || null,
        receiptData: tx.receiptData || meta.receiptData || null,
        balanceBefore: tx.balanceBefore != null ? Number(tx.balanceBefore) : (meta.balanceBefore != null ? Number(meta.balanceBefore) : null),
        balanceAfter: tx.balanceAfter != null ? Number(tx.balanceAfter) : (meta.balanceAfter != null ? Number(meta.balanceAfter) : null),
        approvalStatus: "APPROVED",
        source: "TopUpTransaction",
        referenceId: tx.id,
        rawTx: tx,
      };
    });

    const handledJobIds = new Set<string>();
    const handledTopupReceipts = new Set<string>();

    topups.forEach((t: any) => {
      handledTopupReceipts.add(t.id);
      if (t.rawTx?.id) handledTopupReceipts.add(t.rawTx.id);
    });

    // 2. Process WalletTransactions
    const wts = (walletTxs || []).map((wt: any) => {
      const isCredit = wt.direction === "CREDIT" || wt.type === "TOPUP" || wt.type === "ADJUST_ADD" || wt.type === "REFUND";
      if (wt.referenceId) handledJobIds.add(wt.referenceId);
      if (wt.reason) {
        const match = wt.reason.match(/#([A-Za-z0-9\/\-_]+)/);
        if (match && match[1] !== "--" && match[1] !== "-") handledJobIds.add(match[1]);
      }
      if (wt.type === "TOPUP" && wt.referenceId) handledTopupReceipts.add(wt.referenceId);

      let matchedJob = null;
      if (wt.referenceId) {
        matchedJob = customerJobs.find((j: any) => j.id === wt.referenceId || (j.billNo && j.billNo !== "--" && j.billNo !== "-" && j.billNo === wt.referenceId) || j.ticketNo === wt.referenceId);
      }
      if (!matchedJob && wt.reason) {
        const m = wt.reason.match(/#([A-Za-z0-9\/\-_]+)/);
        if (m && m[1] !== "--" && m[1] !== "-") {
          matchedJob = customerJobs.find((j: any) => j.id === m[1] || j.billNo === m[1] || j.ticketNo === m[1]);
        }
      }

      return {
        id: wt.id,
        createdAt: new Date(wt.createdAt),
        type: wt.type || (isCredit ? "TOPUP" : "DEDUCT"),
        direction: (isCredit ? "CREDIT" : "DEBIT") as "CREDIT" | "DEBIT",
        amount: Number(wt.amount || 0),
        paidAmount: wt.type === "TOPUP" ? Number(wt.amount || 0) - (Number(wt.bonusAmount) || 0) : Number(wt.amount || 0),
        bonusAmount: Number(wt.bonusAmount || 0),
        packageName: wt.packageName || wt.reason || (wt.type === "DEDUCT" ? `Order Payment #${wt.referenceId}` : "Wallet Transaction"),
        paymentChannel: wt.paymentChannel || null,
        slipImageUrl: wt.slipImageUrl || null,
        receiptData: null,
        balanceBefore: wt.balanceBefore != null ? Number(wt.balanceBefore) : null,
        balanceAfter: wt.balanceAfter != null ? Number(wt.balanceAfter) : null,
        approvalStatus: wt.approvalStatus || "APPROVED",
        source: "WalletTransaction",
        referenceId: wt.referenceId,
        job: matchedJob,
        rawTx: wt,
      };
    });

    // Filter out walletTransactions that duplicate topups, while preserving balanceBefore/balanceAfter on the matched topup
    const nonDuplicateWts = wts.filter((w: any) => {
      if (w.type === "TOPUP") {
        let matchedTopup = w.referenceId
          ? topups.find((t: any) => t.id === w.referenceId || t.rawTx?.id === w.referenceId)
          : null;
        if (!matchedTopup) {
          matchedTopup = topups.find((t: any) =>
            Math.abs(t.createdAt.getTime() - w.createdAt.getTime()) < 300000 && Math.abs(t.amount - w.amount) < 0.01
          );
        }
        if (matchedTopup) {
          if (matchedTopup.balanceBefore == null && w.balanceBefore != null) {
            matchedTopup.balanceBefore = w.balanceBefore;
          }
          if (matchedTopup.balanceAfter == null && w.balanceAfter != null) {
            matchedTopup.balanceAfter = w.balanceAfter;
          }
          return false;
        }
        if (w.referenceId && handledTopupReceipts.has(w.referenceId)) return false;
      }
      return true;
    });

    // 3. Process Manual Adjustments from customerAdjustments
    const handledAdjIds = new Set(wts.map((w: any) => w.id));
    const manualAdjustments = (customerAdjustments || []).filter((adj: any) => !handledAdjIds.has(adj.id)).map((adj: any) => {
      const isAdd = adj.adjustMode === "add";
      const balBefore = adj.balanceBefore ?? adj.walletBalanceBefore;
      const balAfter = adj.balanceAfter ?? adj.walletBalanceAfter;
      return {
        id: adj.id,
        createdAt: new Date(adj.createdAt),
        type: isAdd ? "ADJUST_ADD" : "ADJUST_DEDUCT",
        direction: (isAdd ? "CREDIT" : "DEBIT") as "CREDIT" | "DEBIT",
        amount: Number(adj.amount || 0),
        paidAmount: Number(adj.amount || 0),
        bonusAmount: 0,
        packageName: adj.reason || `Manual Adjust (${adj.actorName || "Staff"})`,
        paymentChannel: adj.paymentChannel || "Manual Adjust",
        slipImageUrl: adj.slipImageUrl || null,
        receiptData: null,
        balanceBefore: balBefore != null ? Number(balBefore) : null,
        balanceAfter: balAfter != null ? Number(balAfter) : null,
        approvalStatus: adj.approvalStatus || "APPROVED",
        source: "ManualAdjustment",
        referenceId: adj.id,
      };
    });

    // 4. Process Jobs paid via member wallet that aren't in WalletTransaction or ManualAdjustment
    const orderDeducts = (customerJobs || []).filter((j: any) => {
      if (j.status === "cancel" || j.status === "cancelled") return false;
      const amt = Number(j.totalAmount || j.fee || 0);
      if (amt <= 0) return false;
      if (!j.isPaid && j.walletBalanceAfter == null) return false;
      const cleanBillNo = j.billNo && j.billNo !== "--" && j.billNo !== "-" ? j.billNo : null;
      const cleanTicketNo = j.ticketNo && j.ticketNo !== "--" && j.ticketNo !== "-" ? j.ticketNo : null;
      if (handledJobIds.has(j.id) || (cleanBillNo && handledJobIds.has(cleanBillNo)) || (cleanTicketNo && handledJobIds.has(cleanTicketNo))) {
        return false;
      }
      if (
        j.walletBalanceAfter != null &&
        [...nonDuplicateWts, ...manualAdjustments].some(
          (tx: any) =>
            tx.direction === "DEBIT" &&
            Math.abs(tx.amount - amt) < 0.01 &&
            tx.balanceAfter != null &&
            Math.abs(tx.balanceAfter - Number(j.walletBalanceAfter)) < 0.01
        )
      ) {
        return false;
      }
      const ch = (j.paymentChannel || j.paymentMethod || "").toLowerCase();
      const isMember = Boolean(customer?.isMember || customer?.memberId) && !ch.includes("hq") && (ch.includes("deduct") || ch.includes("member") || ch.includes("credit") || ch.includes("wallet"));
      return isMember;
    }).map((j: any) => {
      const paidAtRaw = j.walletDeductedAt || j.csoPaidAt || j.shopPaidAt || j.updatedAt || j.completedAt;
      return {
        id: `job-deduct-${j.id}`,
        createdAt: new Date(j.walletDeductedAt || j.createdAt),
        paidAtCandidate: paidAtRaw ? new Date(paidAtRaw) : null,
        type: "DEDUCT",
        direction: "DEBIT" as const,
        amount: Number(j.totalAmount || j.fee || 0),
        paidAmount: Number(j.totalAmount || j.fee || 0),
        bonusAmount: 0,
        packageName: `Order Payment #${(j.billNo && j.billNo !== "--" && j.billNo !== "-" ? j.billNo : null) || j.ticketNo || j.id}`,
        paymentChannel: j.paymentChannel || "Deduct Member",
        slipImageUrl: null,
        receiptData: null,
        balanceBefore: j.walletBalanceBefore != null ? Number(j.walletBalanceBefore) : null,
        balanceAfter: j.walletBalanceAfter != null ? Number(j.walletBalanceAfter) : null,
        approvalStatus: j.isPaid ? "APPROVED" : "PENDING",
        source: "JobDeduct",
        referenceId: j.id,
        job: j,
      };
    });

    const allEvents: any[] = [...topups, ...nonDuplicateWts, ...orderDeducts, ...manualAdjustments];

    // 5. If no events exist but customer has a credit balance, add an Opening Balance entry
    if (allEvents.length === 0 && customer.creditBalance && customer.creditBalance > 0) {
      allEvents.push({
        id: `opening-bal-${customer.id}`,
        createdAt: new Date(customer.memberStartDate || customer.createdAt || Date.now()),
        type: "OPENING_BALANCE",
        direction: "CREDIT" as const,
        amount: Number(customer.creditBalance),
        paidAmount: Number(customer.creditBalance),
        bonusAmount: 0,
        packageName: "Opening Balance / Initial Credit (ยอดยกมาจากระบบเดิม)",
        paymentChannel: "Initial Balance",
        slipImageUrl: null,
        receiptData: null,
        balanceBefore: 0,
        balanceAfter: Number(customer.creditBalance),
        approvalStatus: "APPROVED",
        source: "OpeningBalance",
        referenceId: customer.id,
      });
    }

    // Prepare effectiveBalBefore for linking
    allEvents.forEach((it: any) => {
      if (it.balanceBefore == null && it.balanceAfter != null) {
        it.effectiveBalBefore = it.direction === 'CREDIT' ? it.balanceAfter - it.amount : it.balanceAfter + it.amount;
      } else {
        it.effectiveBalBefore = it.balanceBefore;
      }
    });

    // Align JobDeduct timestamp to payment timestamp when the job was created before a CREDIT (TOPUP / ADJUST_ADD) event that funded it
    const creditEvents = allEvents.filter((e: any) => e.direction === "CREDIT" && e.balanceAfter != null);
    allEvents.forEach((it: any) => {
      if (it.source === "JobDeduct" && it.effectiveBalBefore != null) {
        const matchingCredit = creditEvents.find((c: any) => {
          if (c.createdAt.getTime() <= it.createdAt.getTime()) return false;
          if (c.createdAt.getTime() - it.createdAt.getTime() > 14 * 24 * 3600 * 1000) return false;
          if (Math.abs(c.balanceAfter - it.effectiveBalBefore) < 0.01) return true;
          const paidMs = it.paidAtCandidate ? it.paidAtCandidate.getTime() : 0;
          if (paidMs > c.createdAt.getTime() && it.effectiveBalBefore >= c.amount) return true;
          return false;
        });
        if (matchingCredit) {
          const candidateMs = it.paidAtCandidate ? it.paidAtCandidate.getTime() : 0;
          if (candidateMs > matchingCredit.createdAt.getTime()) {
            it.createdAt = new Date(candidateMs);
          } else {
            it.createdAt = new Date(matchingCredit.createdAt.getTime() + 1000);
          }
        }
      }
    });

    // Determine earliest known wallet ledger timestamp (events with balance snapshots or explicit topup/wallet/adjust records)
    const earliestKnownWalletTime = allEvents.reduce((min: number | null, cur: any) => {
      const hasKnownWalletRecord =
        (cur.effectiveBalBefore != null && !isNaN(cur.effectiveBalBefore)) ||
        (cur.balanceAfter != null && !isNaN(cur.balanceAfter)) ||
        cur.source === "TopUpTransaction" ||
        cur.source === "WalletTransaction" ||
        cur.source === "ManualAdjustment" ||
        cur.source === "OpeningBalance";
      if (!hasKnownWalletRecord) return min;
      const t = cur.createdAt.getTime();
      return min == null || t < min ? t : min;
    }, null);

    // Mark historical pre-wallet JobDeduct orders (which occurred before wallet tracking existed and have no balance snapshot)
    allEvents.forEach((it: any) => {
      if (
        it.source === "JobDeduct" &&
        it.balanceAfter == null &&
        it.balanceBefore == null &&
        (earliestKnownWalletTime == null || it.createdAt.getTime() < earliestKnownWalletTime)
      ) {
        it.isPreWalletHistory = true;
      }
    });

    // Sort by balance chain BEFORE inferring opening balance
    const chainSort = (a: any, b: any) => {
      if (!a.isPreWalletHistory && !b.isPreWalletHistory && Math.abs(a.createdAt.getTime() - b.createdAt.getTime()) < 14 * 24 * 3600 * 1000) {
        if (a.balanceAfter != null && b.effectiveBalBefore != null && Math.abs(a.balanceAfter - b.effectiveBalBefore) < 0.01) return -1;
        if (b.balanceAfter != null && a.effectiveBalBefore != null && Math.abs(b.balanceAfter - a.effectiveBalBefore) < 0.01) return 1;
      }
      return a.createdAt.getTime() - b.createdAt.getTime();
    };
    allEvents.sort(chainSort);

    // Check if earliest wallet-era event started with an opening balance
    const hasOpening = allEvents.some(e => e.type === "OPENING_BALANCE");
    const walletEraEvents = allEvents.filter(e => !e.isPreWalletHistory);
    if (!hasOpening && walletEraEvents.length > 0) {
      const earliestOverall = walletEraEvents[0];
      const earliestWithKnownBal = walletEraEvents.find(
        (cur: any) => cur.effectiveBalBefore != null && !isNaN(cur.effectiveBalBefore)
      );

      if (earliestWithKnownBal) {
        const idx = walletEraEvents.indexOf(earliestWithKnownBal);
        const priorNetChange = walletEraEvents.slice(0, idx).reduce((sum: number, cur: any) => {
          if (cur.approvalStatus !== "REJECTED") {
            return sum + (cur.direction === "CREDIT" ? Number(cur.amount || 0) : -Number(cur.amount || 0));
          }
          return sum;
        }, 0);

        let inferredOpeningBal = Math.round((Number(earliestWithKnownBal.effectiveBalBefore) - priorNetChange) * 100) / 100;

        // Handle early-September 0-start TOPUP followed by silent QuickBooks opening balance import
        if (
          inferredOpeningBal === 0 &&
          earliestWithKnownBal.direction === "CREDIT" &&
          walletEraEvents.length > idx + 1
        ) {
          const nextWithKnown = walletEraEvents.slice(idx + 1).find((e: any) => e.effectiveBalBefore != null && !isNaN(e.effectiveBalBefore));
          if (nextWithKnown && nextWithKnown.source === "JobDeduct") {
            const nextIdx = walletEraEvents.indexOf(nextWithKnown);
            const netBeforeNext = walletEraEvents.slice(0, nextIdx).reduce((sum: number, cur: any) => {
              if (cur.approvalStatus !== "REJECTED") {
                return sum + (cur.direction === "CREDIT" ? Number(cur.amount || 0) : -Number(cur.amount || 0));
              }
              return sum;
            }, 0);
            const gapOpening = Math.round((Number(nextWithKnown.effectiveBalBefore) - netBeforeNext) * 100) / 100;
            if (gapOpening > 0) {
              inferredOpeningBal = gapOpening;
              earliestWithKnownBal.balanceBefore = gapOpening;
              earliestWithKnownBal.effectiveBalBefore = gapOpening;
              earliestWithKnownBal.balanceAfter = gapOpening + Number(earliestWithKnownBal.amount || 0);
            }
          }
        }

        if (inferredOpeningBal > 0) {
          const baseTime = earliestOverall ? earliestOverall.createdAt.getTime() : earliestWithKnownBal.createdAt.getTime();
          allEvents.unshift({
            id: `opening-bal-${customer.id}`,
            createdAt: new Date(baseTime - 60000),
            type: "OPENING_BALANCE",
            direction: "CREDIT" as const,
            amount: inferredOpeningBal,
            paidAmount: inferredOpeningBal,
            bonusAmount: 0,
            packageName: "Opening Balance / Initial Credit (ยอดยกมาก่อนรายการแรก)",
            paymentChannel: "Initial Balance",
            slipImageUrl: null,
            receiptData: null,
            balanceBefore: 0,
            balanceAfter: inferredOpeningBal,
            effectiveBalBefore: 0,
            approvalStatus: "APPROVED",
            source: "OpeningBalance",
            referenceId: customer.id,
          });
        }
      }
    }

    // Re-run chain comparator after potential opening balance insertion
    allEvents.sort(chainSort);

    // Compute running balance forward
    let runningBal = 0;
    allEvents.forEach((item: any) => {
      if (item.isPreWalletHistory) {
        item.displayBalance = null;
        return;
      }
      const isCredit = item.direction === "CREDIT";
      if (item.balanceAfter != null && !isNaN(item.balanceAfter)) {
        runningBal = item.balanceAfter;
        item.displayBalance = runningBal;
      } else {
        if (item.approvalStatus === "PENDING" && item.type === "DEDUCT") {
          item.displayBalance = runningBal - item.amount;
        } else {
          if (isCredit) {
            runningBal += item.amount;
          } else {
            runningBal -= item.amount;
          }
          item.displayBalance = runningBal;
        }
      }
    });

    // Return newest first for display
    return allEvents.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }, [customer, topUpTxs, walletTxs, customerJobs, customerAdjustments]);


  if (!customer) return null;

  // Real Computed values
  const age = calculateAge(customer.dob);
  const displayPin = customer.passwordHash ? (customer.passwordHash.length === 6 ? customer.passwordHash : customer.passwordHash) : null;
  const custCode = customer.memberId || `CUST-${customer.id.replace(/\D/g, "").slice(0, 4) || customer.id.slice(0, 6).toUpperCase()}`;
  const genderDisplay = customer.gender === "male" ? "Male (ชาย)" : customer.gender === "female" ? "Female (หญิง)" : (customer.gender && customer.gender !== "Rather not say" ? customer.gender : "—");

  const displayThaiPhone = phoneResolution.hasThaiPhone ? phoneResolution.primaryPhone : null;
  const displayIntlPhone = phoneResolution.hasThaiPhone
    ? (phoneResolution.secondaryPhone && !isThaiPhoneNumber(phoneResolution.secondaryPhone) ? phoneResolution.secondaryPhone : null)
    : (phoneResolution.primaryPhone && !isThaiPhoneNumber(phoneResolution.primaryPhone) ? phoneResolution.primaryPhone : null);

  const thaiWaUrl = displayThaiPhone ? getWhatsAppUrl(displayThaiPhone) : null;
  const intlWaUrl = displayIntlPhone ? getWhatsAppUrl(displayIntlPhone) : null;

  // Address Actions
  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAddrFull && !newAddrPlace) return;
    setIsSavingAddr(true);
    try {
      const created = await addCustomerAddressAction(customer.id, {
        label: newAddrLabel,
        placeName: newAddrPlace || newAddrFull,
        address: newAddrFull || newAddrPlace,
        roomNumber: newAddrRoom || undefined,
        district: newAddrDistrict || "Bangkok",
        leaveWithJuristic: newAddrJuristic,
        googleMapsUrl: newAddrMaps || undefined,
        isPrimary: newAddrPrimary || displayAddresses.length === 0
      });

      const updatedList = [created as CustomerAddress, ...localAddresses];
      setLocalAddresses(updatedList);
      setAddressModalOpen(false);
      // Reset form
      setNewAddrPlace("");
      setNewAddrFull("");
      setNewAddrRoom("");
      setNewAddrMaps("");
    } catch (err: any) {
      alert("Error adding address: " + err.message);
    } finally {
      setIsSavingAddr(false);
    }
  };

  const handleSetPrimaryAddress = async (addrId: string) => {
    try {
      await setPrimaryCustomerAddressAction(customer.id, addrId);
      setLocalAddresses(prev => prev.map(a => ({
        ...a,
        isPrimary: a.id === addrId
      })));
    } catch (err: any) {
      alert("Failed to set primary address: " + err.message);
    }
  };

  const handleDeleteAddress = async (addrId: string) => {
    if (!confirm("Are you sure you want to remove this delivery address?")) return;
    try {
      await deleteCustomerAddressAction(addrId, customer.id);
      setLocalAddresses(prev => prev.filter(a => a.id !== addrId));
    } catch (err: any) {
      alert("Failed to delete address: " + err.message);
    }
  };

  // Change PIN Action
  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinValue || pinValue.trim().length < 4) {
      alert("PIN must be 4 to 6 digits.");
      return;
    }
    setIsUpdatingPin(true);
    try {
      await customerStore.updateCustomer(customer.id, {
        passwordHash: pinValue.trim(),
        actorId: user?.id || null,
        actorName: user?.name || user?.email || "Admin",
      });
      customer.passwordHash = pinValue.trim();
      setPinModalOpen(false);
      setPinValue("");
    } catch (err: any) {
      alert("Failed to update PIN: " + err.message);
    } finally {
      setIsUpdatingPin(false);
    }
  };

  // OTP Verification Simulation Action
  const handleSimulateOtp = async () => {
    setIsVerifyingOtp(true);
    try {
      const channel = customer.isWhatsapp ? "WHATSAPP" : "SMS";
      await customerStore.updateCustomer(customer.id, {
        isVerified: true,
        verifiedVia: channel,
        actorId: user?.id || null,
        actorName: user?.name || user?.email || "Admin",
      });
      customer.isVerified = true;
      customer.verifiedVia = channel;
      setOtpModalOpen(false);
    } catch (err: any) {
      alert("Verification update failed: " + err.message);
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  // Add Ticket / Customer Feedback Action (Saves directly to DB Task + syncs with CRM & Task Board)
  const CRM_DEPT_LABELS: Record<string, string> = {
    accounting_cso: "Accounting & CSO",
    branch_ops: "Branch Operations",
    logistics: "Logistics Fleet",
    management: "Management & IT",
  };

  const handleSaveTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTicketTitle.trim()) return;
    setIsSavingTicket(true);

    try {
      const priorityMap: Record<string, TaskPriority> = {
        URGENT: "urgent",
        "LOW URGENCY": "low",
        "NORMAL URGENCY": "medium",
      };
      const statusMap: Record<string, TaskStatus> = {
        RESOLVED: "done",
        "IN PROGRESS": "in_progress",
        OPEN: "todo",
      };

      const deptLabel = CRM_DEPT_LABELS[newTicketDept] || newTicketDept;
      const isComplaint =
        newTicketCat.toLowerCase().includes("issue") ||
        newTicketCat.toLowerCase().includes("damage") ||
        newTicketCat.toLowerCase().includes("complaint") ||
        newTicketCat.toLowerCase().includes("missing");

      const descParts = [
        newTicketCustMsg.trim(),
        newTicketItem.trim() ? `Affected Item: ${newTicketItem.trim()}` : "",
        `Channel: ${newTicketChannel} (${customer.phone || "-"})`,
      ].filter(Boolean);

      const res = await createTask({
        title: newTicketTitle.trim(),
        description: descParts.join("\n") || undefined,
        priority: priorityMap[newTicketUrgency] || "medium",
        status: statusMap[newTicketStatus] || "todo",
        jobId: newTicketJobId.trim() || undefined,
        meta: {
          department: newTicketDept,
          departmentLabel: deptLabel,
          taskType: isComplaint ? "complaint" : "feedback",
          issueCategory: newTicketCat,
          affectedItem: newTicketItem.trim() || null,
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: customer.phone || null,
          customerMemberId: customer.memberId || null,
          channel: newTicketChannel,
          staffResponse: newTicketStaffResp.trim() || null,
        },
        createdById: user?.id || "system",
        createdByName: user?.name || user?.email || "Staff",
      });

      if (res.success && res.data) {
        let createdTask = res.data;
        if (newTicketStaffResp.trim()) {
          const noteRes = await addTaskNote(createdTask.id, {
            text: `Staff Response: ${newTicketStaffResp.trim()}`,
            userId: user?.id || "system",
            userName: user?.name || user?.email || "Staff",
          });
          if (noteRes.success && noteRes.data) {
            createdTask = noteRes.data;
          }
        }
        setDbCustomerTasks((prev) => [createdTask, ...prev]);
        window.dispatchEvent(new CustomEvent("tasks-changed"));
        toast.success(`Recorded in CRM & assigned to ${deptLabel} team!`);
        setTicketModalOpen(false);
        setNewTicketTitle("");
        setNewTicketJobId("");
        setNewTicketItem("");
        setNewTicketCustMsg("");
        setNewTicketStaffResp("");
      } else {
        toast.error(res.error || "Failed to save CRM ticket");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to save CRM ticket");
    } finally {
      setIsSavingTicket(false);
    }
  };

  const handleCrmTaskStatusChange = async (taskId: string, nextStatus: TaskStatus) => {
    setSavingTaskId(taskId);
    try {
      const res = await updateTask(
        taskId,
        { status: nextStatus },
        { id: user?.id || "system", name: user?.name || user?.email || "Staff", role: user?.role }
      );
      if (res.success && res.data) {
        setDbCustomerTasks((prev) => prev.map((t) => (t.id === taskId ? res.data! : t)));
        window.dispatchEvent(new CustomEvent("tasks-changed"));
        toast.success(`Updated task #${taskId} status`);
      } else {
        toast.error(res.error || "Failed to update task status");
      }
    } finally {
      setSavingTaskId(null);
    }
  };

  const handleCrmTaskAddNote = async (taskId: string) => {
    const draft = (followUpDrafts[taskId] || "").trim();
    if (!draft) return;
    setSavingTaskId(taskId);
    try {
      const res = await addTaskNote(taskId, {
        text: draft,
        userId: user?.id || "system",
        userName: user?.name || user?.email || "Staff",
      });
      if (res.success && res.data) {
        setDbCustomerTasks((prev) => prev.map((t) => (t.id === taskId ? res.data! : t)));
        setFollowUpDrafts((prev) => ({ ...prev, [taskId]: "" }));
        window.dispatchEvent(new CustomEvent("tasks-changed"));
        toast.success("Follow-up note saved");
      } else {
        toast.error(res.error || "Failed to add follow-up note");
      }
    } finally {
      setSavingTaskId(null);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent 
          showCloseButton={false}
          className="sm:max-w-5xl md:max-w-6xl w-[96vw] max-h-[92vh] h-[90vh] flex flex-col p-0 bg-white overflow-hidden rounded-3xl z-[999] border border-slate-200/90 shadow-2xl transition-all"
        >
          {/* HEADER SECTION */}
          <div className="p-6 pb-4 bg-white border-b border-slate-200/80 shrink-0">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              
              {/* Left Identity Group */}
              <div className="flex items-center gap-4 min-w-0">
                {/* Initials Avatar Box */}
                <div className="w-13 h-13 rounded-2xl bg-gradient-to-tr from-sky-400 via-sky-500 to-blue-600 text-white font-black text-xl flex items-center justify-center shrink-0 shadow-md shadow-sky-200/50">
                  {getInitials(customer.name)}
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-black text-slate-900 tracking-tight truncate">
                      {customer.name}
                    </h2>
                    
                    {customer.nickName && customer.nickName.trim() && (
                      <span className="text-xs font-semibold text-sky-700 bg-sky-50 border border-sky-200/80 px-2.5 py-0.5 rounded-full">
                        Nickname: "{customer.nickName}"
                      </span>
                    )}

                    {customer.isVIP && (
                      <span className="bg-purple-100 text-purple-700 border border-purple-200/60 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-full flex items-center gap-0.5 shadow-2xs">
                        VIP
                      </span>
                    )}

                    {(customer.isCorporate || customer.tier === "corporate") && (
                      <span className="bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-full flex items-center gap-1 shadow-2xs">
                        <Building size={10} />
                        Corporate B2B
                      </span>
                    )}

                    {(customer.isCorporate || customer.tier === "corporate") && customer.corporateCommissionType && customer.corporateCommissionType !== "default" && (
                      <span className="bg-orange-100 text-orange-800 border border-orange-300 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-full flex items-center gap-1 shadow-2xs">
                        <Bike size={10} />
                        Rider Comm: {
                          customer.corporateCommissionType === "none"
                            ? "฿0 (No Comm)"
                            : customer.corporateCommissionType === "fixed"
                            ? `Fixed (P:฿${customer.corporatePickupCommission || 0} / D:฿${customer.corporateDeliveryCommission || 0})`
                            : `฿${customer.corporateCommissionRatePerKm || 0}/km`
                        }
                      </span>
                    )}

                    {(customer.isCorporate || customer.tier === "corporate") && customer.isFreeDelivery && (
                      <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-full flex items-center gap-1 shadow-2xs">
                        🚚 Free Delivery
                      </span>
                    )}

                    {(customer.isCorporate || customer.tier === "corporate") && !customer.isFreeDelivery && customer.corporateDeliveryFee != null && (
                      <span className="bg-sky-100 text-sky-800 border border-sky-300 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-full flex items-center gap-1 shadow-2xs">
                        🚚 Fix Delivery: ฿{Number(customer.corporateDeliveryFee).toLocaleString()}
                      </span>
                    )}

                    {customer.brand === "noname_laundry" && (
                      <span className="bg-amber-100 text-amber-900 border border-amber-300 px-2 py-0.5 text-[10px] font-bold uppercase rounded-md shadow-2xs">
                        Noname
                      </span>
                    )}
                  </div>

                  {/* Metadata Subline */}
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-500">
                    <span className="font-mono font-bold text-slate-700 inline-flex items-center gap-1.5">
                      {custCode}
                      {(customer.isMember || Boolean(customer.memberId)) && onEditCustomer && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenChange(false);
                            onEditCustomer(customer);
                          }}
                          className="text-slate-400 hover:text-indigo-600 transition-colors p-0.5 rounded hover:bg-indigo-50 cursor-pointer"
                          title="แก้ไขรหัสสมาชิกในหน้า Edit Customer Profile"
                        >
                          <Edit size={11} />
                        </button>
                      )}
                    </span>
                    <span className="text-slate-300">•</span>
                    <span>Gender: <strong className="text-slate-700 font-bold">{genderDisplay}</strong></span>
                    <span className="text-slate-300">•</span>
                    <span>
                      DOB: {customer.dob ? (
                        <>
                          <strong className="text-slate-700 font-bold">{customer.dob}</strong>
                          {age != null && <span className="text-slate-500 font-normal ml-1">({age} years old)</span>}
                        </>
                      ) : (
                        <span className="text-slate-400 font-normal">—</span>
                      )}
                    </span>
                  </div>
                </div>
              </div>

              {/* Right Quick Actions */}
              <div className="flex items-center gap-2 shrink-0">
                {/* Primary WhatsApp Button */}
                {thaiWaUrl && (
                  <a
                    href={thaiWaUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-300/80 hover:bg-emerald-100 transition-colors shadow-2xs cursor-pointer"
                    title={`Chat on WhatsApp with ${displayThaiPhone || customer.phone}`}
                  >
                    <MessageCircle size={14} className="text-emerald-600 fill-emerald-100" />
                    <span>WA</span>
                  </a>
                )}

                {/* Secondary/Intl WhatsApp Button (if secondary phone exists) */}
                {displayIntlPhone && intlWaUrl && (
                  <a
                    href={intlWaUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-300/80 hover:bg-emerald-100 transition-colors shadow-2xs cursor-pointer"
                    title={`Chat on WhatsApp (Intl) with ${displayIntlPhone}`}
                  >
                    <MessageCircle size={14} className="text-emerald-600 fill-emerald-100" />
                    <span>WA (Intl)</span>
                  </a>
                )}

                {/* LINE Button */}
                <a
                  href={customer.lineId ? `https://line.me/ti/p/~${customer.lineId.replace(/^@/, '')}` : undefined}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => {
                    if (!customer.lineId) {
                      e.preventDefault();
                      alert("ไม่ได้ระบุ LINE ID สำหรับลูกค้ารายนี้ (No LINE ID registered)");
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition-colors shadow-2xs cursor-pointer ${
                    customer.lineId 
                      ? "bg-emerald-50 text-emerald-700 border-emerald-300/80 hover:bg-emerald-100" 
                      : "bg-slate-50 text-slate-400 border-slate-200"
                  }`}
                  title={customer.lineId ? `LINE ID: ${customer.lineId}` : "No LINE ID registered"}
                >
                  <MessageSquare size={14} className={customer.lineId ? "text-emerald-600 fill-emerald-100" : "text-slate-300"} />
                  <span>LINE</span>
                </a>

                {/* Close Button */}
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                  title="Close (ESC)"
                >
                  <span className="text-[10px] font-mono text-slate-400 border border-slate-200 px-1 py-0.2 rounded bg-slate-50">ESC</span>
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* TAB BAR (3 Main Tabs) */}
            <div className="flex items-center gap-8 mt-5 border-b border-slate-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => setActiveTab("profile")}
                className={`pb-2.5 flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
                  activeTab === "profile"
                    ? "border-sky-600 text-sky-700 font-extrabold"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <UserCheck size={15} className={activeTab === "profile" ? "text-sky-600" : "text-slate-400"} />
                <span>Profile, Addresses & Tax</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("orders")}
                className={`pb-2.5 flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
                  activeTab === "orders"
                    ? "border-sky-600 text-sky-700 font-extrabold"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <FileText size={15} className={activeTab === "orders" ? "text-sky-600" : "text-slate-400"} />
                <span>Transactions & Orders ({customerJobs.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("tickets")}
                className={`pb-2.5 flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
                  activeTab === "tickets"
                    ? "border-sky-600 text-sky-700 font-extrabold"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <AlertCircle size={15} className={activeTab === "tickets" ? "text-sky-600" : "text-slate-400"} />
                <span>Tasks, Issues & Feedbacks ({dbCustomerTasks.length + tickets.length})</span>
              </button>
            </div>
          </div>

          {/* MAIN MODAL BODY CONTAINER (Scrollable) */}
          <div className="p-6 flex-1 overflow-y-auto space-y-5">

            {/* ========================================================================= */}
            {/* TAB 1: PROFILE, ADDRESSES & TAX                                          */}
            {/* ========================================================================= */}
            {activeTab === "profile" && (
              <div className="space-y-6 animate-in fade-in duration-200">
                
                {/* SECTION 1: CUSTOMER IDENTITY & CONTACT INFORMATION */}
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <UserCheck size={16} className="text-sky-600" />
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
                        Customer Identity & Contact Information
                      </h3>
                    </div>

                    {onEditCustomer && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          onOpenChange(false);
                          onEditCustomer(customer);
                        }}
                        className="h-7 px-3 text-xs font-bold text-sky-700 border-sky-200 hover:bg-sky-50 gap-1.5 rounded-full shadow-2xs cursor-pointer"
                      >
                        <Edit size={12} className="text-sky-600" />
                        <span>Edit Phone Numbers & WhatsApp</span>
                      </Button>
                    )}
                  </div>

                  {/* 3-Column Info Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1 text-xs">
                    <div className="space-y-3">
                      <div>
                        <div className="text-[11px] font-semibold text-slate-400 mb-0.5">Full Legal Name:</div>
                        <div className="text-sm font-black text-slate-900">{customer.name || "—"}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-slate-400 mb-0.5">Email Address:</div>
                        <div className="text-xs font-medium text-slate-700">{customer.email || "—"}</div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <div className="text-[11px] font-semibold text-slate-400 mb-0.5">Preferred Nickname:</div>
                        <div className="text-sm font-bold text-sky-600">{customer.nickName || "—"}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-slate-400 mb-0.5">LINE OA / ID:</div>
                        <div className="text-xs font-bold text-emerald-600">{customer.lineId || "—"}</div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <div className="text-[11px] font-semibold text-slate-400 mb-0.5">Gender:</div>
                        <div className="text-sm font-black text-slate-900">{genderDisplay}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-slate-400 mb-0.5">Tier & Profile ID:</div>
                        <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 flex-wrap">
                          <span>{(customer.isCorporate || customer.tier === "corporate") ? "Corporate B2B" : customer.isVIP ? "VIP" : customer.isMember ? "MEMBER" : customer.memberId ? "⬇ Ex-Member (Downgraded to Standard)" : "Standard"} • {custCode}</span>
                          {(customer.isMember || Boolean(customer.memberId)) && onEditCustomer && (
                            <button
                              type="button"
                              onClick={() => {
                                onOpenChange(false);
                                onEditCustomer(customer);
                              }}
                              className="text-[10px] text-indigo-600 hover:text-indigo-800 font-bold hover:underline cursor-pointer inline-flex items-center gap-0.5 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200"
                              title="แก้ไขรหัสสมาชิกในหน้า Edit Customer Profile"
                            >
                              <Edit size={10} /> แก้ไข Member ID
                            </button>
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-slate-400 mb-0.5">Price List (ตารางราคาที่ใช้):</div>
                        <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <Tag size={12} className="text-indigo-600" />
                          <span>{assignedPriceList}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Subcard: Dual Mobile Numbers & WhatsApp Connectivity */}
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Dual Mobile Numbers & WhatsApp Connectivity
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {/* Primary Thai Mobile */}
                      <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-3.5 flex flex-col justify-between space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                            <span className="text-xs font-black">🇹🇭</span>
                            <span>Primary Thai Mobile</span>
                          </div>
                          {customer.isWhatsapp ? (
                            <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                              <MessageCircle size={10} /> WhatsApp OK
                            </span>
                          ) : (
                            <span className="bg-slate-200 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-full">
                              SMS Only
                            </span>
                          )}
                        </div>

                        <div className="font-mono text-base font-black text-slate-900 tracking-wide">
                          {displayThaiPhone || <span className="text-slate-400 text-xs font-normal italic">ไม่มีเบอร์ไทย (No Thai phone)</span>}
                        </div>

                        <div className="flex items-center justify-between text-xs pt-1">
                          {thaiWaUrl ? (
                            <a
                              href={thaiWaUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-emerald-700 hover:text-emerald-800 font-bold flex items-center gap-1 hover:underline"
                            >
                              <MessageCircle size={12} />
                              <span>Check on WhatsApp ↗</span>
                            </a>
                          ) : (
                            <span className="text-slate-400">No WhatsApp</span>
                          )}
                          <span className="text-[11px] text-slate-400 font-medium">Default Local</span>
                        </div>
                      </div>

                      {/* International / Secondary Mobile */}
                      <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-3.5 flex flex-col justify-between space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                            <Globe size={13} className="text-sky-600" />
                            <span>International Mobile (Country Code)</span>
                          </div>
                          {displayIntlPhone ? (
                            customer.isSecondaryWhatsapp ? (
                              <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                                <MessageCircle size={10} /> WhatsApp OK
                              </span>
                            ) : (
                              <span className="bg-slate-200 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-full">
                                SMS Only
                              </span>
                            )
                          ) : (
                            <span className="text-slate-400 text-[10px]">ไม่ได้ระบุ</span>
                          )}
                        </div>

                        <div className="font-mono text-base font-black text-slate-900 tracking-wide">
                          {displayIntlPhone || <span className="text-slate-400 text-xs font-normal italic">ไม่มีเบอร์ต่างประเทศ (Not provided)</span>}
                        </div>

                        <div className="flex items-center justify-between text-xs pt-1">
                          {intlWaUrl && customer.isSecondaryWhatsapp ? (
                            <a
                              href={intlWaUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-emerald-700 hover:text-emerald-800 font-bold flex items-center gap-1 hover:underline"
                            >
                              <MessageCircle size={12} />
                              <span>Check / Test on WhatsApp ↗</span>
                            </a>
                          ) : (
                            <span className="text-slate-400 text-[11px]">{displayIntlPhone ? "No WhatsApp configured" : "—"}</span>
                          )}
                          <span className="text-[11px] text-slate-400 font-medium">Roaming/Expats</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* SECTION 2: SECURITY, OTP VERIFICATION & 6-DIGIT PIN */}
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <ShieldCheck size={16} className="text-emerald-600" />
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
                        Security, OTP Verification & 6-Digit PIN
                      </h3>
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setOtpModalOpen(true)}
                      className="h-7 px-3 text-xs font-bold text-sky-700 border-sky-200 hover:bg-sky-50 gap-1.5 rounded-full shadow-2xs cursor-pointer"
                    >
                      <Smartphone size={12} className="text-sky-600" />
                      <span>Simulate OTP Verification</span>
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {/* Verification Status */}
                    <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-3.5 space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-400">Verification Status:</div>
                      {customer.isVerified ? (
                        <div className="flex items-center gap-1.5 text-emerald-700 font-extrabold text-sm">
                          <CheckCircle2 size={16} className="text-emerald-600" />
                          <span>Verified via {customer.verifiedVia || "WHATSAPP"}</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-amber-700 font-bold text-sm">
                          <AlertTriangle size={15} className="text-amber-500" />
                          <span>ยังไม่ได้ยืนยัน (Unverified)</span>
                        </div>
                      )}
                    </div>

                    {/* 6-Digit PIN Access */}
                    <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-3.5 space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-400">6-Digit Quick PIN Access:</div>
                      <div className="flex items-center justify-between">
                        {displayPin ? (
                          <div className="font-mono text-sm font-black text-slate-900 tracking-wider">
                            •••••• ({displayPin})
                          </div>
                        ) : (
                          <div className="text-xs text-slate-400 italic">
                            ยังไม่ได้ตั้ง PIN (Not Set)
                          </div>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setPinValue(displayPin || "");
                            setPinModalOpen(true);
                          }}
                          className="h-6.5 px-3 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-full cursor-pointer shadow-2xs"
                        >
                          {displayPin ? "Change PIN" : "Set PIN"}
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* SECTION 3: SAVED DELIVERY LOCATIONS */}
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs space-y-3">
                  <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <MapPin size={16} className="text-sky-600" />
                        <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
                          Saved Delivery Locations ({displayAddresses.length})
                        </h3>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        ที่อยู่คอนโด / ที่พัก / ที่ทำงาน สำหรับการเข้ารับและจัดส่งผ้า
                      </p>
                    </div>

                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setAddressModalOpen(true)}
                      className="h-7 px-3.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-full gap-1 cursor-pointer shrink-0 shadow-2xs"
                    >
                      <Plus size={13} />
                      <span>+ Add New Address</span>
                    </Button>
                  </div>

                  {displayAddresses.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-2">
                      {displayAddresses.map((addr) => (
                        <div
                          key={addr.id}
                          className={`rounded-2xl p-4 border flex flex-col justify-between space-y-2.5 transition-all shadow-2xs ${
                            addr.isPrimary
                              ? "bg-sky-50/20 border-sky-300"
                              : "bg-white border-slate-200/90"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-black text-slate-900">{addr.label || "Address"}</span>
                              {addr.isPrimary && (
                                <span className="bg-sky-600 text-white text-[10px] font-black px-2 py-0.5 rounded-full shadow-2xs">
                                  Primary
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              {!addr.isPrimary && (
                                <button
                                  type="button"
                                  onClick={() => handleSetPrimaryAddress(addr.id)}
                                  className="text-xs font-bold text-sky-600 hover:text-sky-800 hover:underline cursor-pointer"
                                >
                                  Set Primary
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDeleteAddress(addr.id)}
                                className="text-slate-300 hover:text-rose-500 transition-colors p-1 cursor-pointer"
                                title="Delete Address"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1 text-xs text-slate-600">
                            <p className="font-semibold text-slate-800 leading-snug">
                              {addr.placeName || addr.address}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Room: <strong className="text-slate-700 font-bold">{addr.roomNumber || "—"}</strong> • {addr.district || "Bangkok"}
                            </p>
                          </div>

                          <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-100">
                            {addr.leaveWithJuristic ? (
                              <span className="text-emerald-700 font-bold flex items-center gap-1 text-[11px]">
                                <Check size={12} className="text-emerald-600" />
                                <span>Juristic Drop-Off Allowed</span>
                              </span>
                            ) : (
                              <span className="text-slate-500 font-medium text-[11px]">
                                Direct Handover Only
                              </span>
                            )}

                            {addr.googleMapsUrl && (
                              <a
                                href={addr.googleMapsUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-sky-600 hover:text-sky-800 font-bold text-[11px] flex items-center gap-1 hover:underline"
                              >
                                <span>Google Maps</span>
                                <ExternalLink size={10} />
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-6 text-center text-slate-400 text-xs font-semibold space-y-1.5">
                      <MapPin size={22} className="mx-auto text-slate-300" />
                      <div>ยังไม่มีที่อยู่ที่บันทึกไว้ในระบบ (No saved delivery addresses)</div>
                      <div className="text-[11px] text-slate-400 font-normal">กดปุ่ม "+ Add New Address" เพื่อเพิ่มที่อยู่ใหม่ให้ลูกค้า</div>
                    </div>
                  )}
                </div>

                {/* SECTION 4: COMPANY TAX INVOICE & RECEIPT DETAILS */}
                {customer.companyName || customer.taxId ? (
                  <div className="bg-amber-50/30 border border-amber-200/90 rounded-2xl p-5 shadow-2xs space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Receipt size={16} className="text-amber-700" />
                        <h3 className="text-xs font-black uppercase tracking-wider text-amber-950">
                          Company Tax Invoice & Receipt Details (ใบกำกับภาษีเต็มรูปแบบ)
                        </h3>
                      </div>
                      <span className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold px-2 py-0.5 rounded-md shadow-2xs">
                        Tax Invoice Required
                      </span>
                    </div>

                    <div className="space-y-2 text-xs">
                      <div className="text-sm font-black text-slate-900">
                        {customer.companyName || "—"}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-600">
                        <div>
                          <span className="text-slate-400">13-digit Tax ID: </span>
                          <strong className="font-mono text-slate-900 font-bold">{customer.taxId || "—"}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400">Branch: </span>
                          <strong className="text-slate-900 font-bold">Head Office (สำนักงานใหญ่)</strong>
                        </div>
                      </div>

                      <div className="pt-1 text-slate-600 border-t border-amber-200/60">
                        <span className="text-slate-400">Registered Billing Address: </span>
                        <span className="text-slate-800 font-medium">
                          {customer.defaultAddress && customer.defaultAddress !== "--" ? customer.defaultAddress : "—"}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-2xs flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 text-slate-500">
                      <Receipt size={16} className="text-slate-400" />
                      <span className="font-semibold text-slate-700">ข้อมูลใบกำกับภาษี (Company Tax Invoice):</span>
                      <span className="text-slate-400 italic">ยังไม่ได้ลงทะเบียน (Not Registered)</span>
                    </div>
                    {onEditCustomer && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          onOpenChange(false);
                          onEditCustomer(customer);
                        }}
                        className="text-xs text-sky-600 hover:text-sky-700 h-7"
                      >
                        + เพิ่มข้อมูลใบกำกับภาษี
                      </Button>
                    )}
                  </div>
                )}

                {/* SECTION 5: INTERNAL STAFF NOTES & SPECIAL INSTRUCTIONS */}
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs space-y-2">
                  <div className="flex items-center gap-2">
                    <Edit size={15} className="text-slate-600" />
                    <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
                      Internal Staff Notes & Special Instructions
                    </h3>
                  </div>

                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 text-xs text-slate-700 leading-relaxed font-medium">
                    {customer.remark && customer.remark.trim() ? (
                      customer.remark
                    ) : (
                      <span className="text-slate-400 italic">ไม่มีบันทึกคำสั่งพิเศษสำหรับลูกค้ารายนี้ (No internal staff notes)</span>
                    )}
                  </div>
                </div>

                {/* SECTION 6: RECORDED CUSTOMER COMPLAINTS, FEEDBACKS & TASKS SUMMARY */}
                <div className="bg-white border border-rose-200/80 rounded-2xl p-5 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertCircle size={16} className="text-rose-600" />
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-900">
                        Customer Complaints, Feedbacks & Tasks Recorded ({dbCustomerTasks.length + tickets.length})
                      </h3>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setActiveTab("tickets")}
                        className="h-7 px-3 text-xs font-bold border-indigo-200 text-indigo-700 hover:bg-indigo-50 rounded-full cursor-pointer"
                      >
                        View All & Follow Up ({dbCustomerTasks.length + tickets.length}) →
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setActiveTab("tickets");
                          setTicketModalOpen(true);
                        }}
                        className="h-7 px-3 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-full gap-1 cursor-pointer"
                      >
                        <Plus size={12} />
                        <span>Log Feedback / Issue</span>
                      </Button>
                    </div>
                  </div>

                  {dbCustomerTasks.length > 0 ? (
                    <div className="space-y-2.5">
                      {dbCustomerTasks.slice(0, 4).map((t) => {
                        const tMeta = extractTaskMetaFromNotesJson(t.notesJson);
                        let tNotes: Array<{ id?: string; text?: string; userName?: string; timestamp?: string }> = [];
                        try {
                          const p = JSON.parse(t.notesJson || "[]");
                          if (Array.isArray(p)) {
                            tNotes = p.filter((n: any) => n && n.type !== "activity" && n.type !== "meta");
                          }
                        } catch {}
                        const cleanJId = (t.jobId || "").replace(/^#+/, "");
                        return (
                          <div
                            key={t.id}
                            onClick={() => setActiveTab("tickets")}
                            className="bg-rose-50/30 hover:bg-rose-50/60 border border-rose-200/70 rounded-xl p-3.5 space-y-1.5 text-xs transition-colors cursor-pointer"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
                                  #{t.id}
                                </span>
                                <span className="font-black text-slate-900">{t.title}</span>
                                {cleanJId && (
                                  <span className="bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full font-bold text-[10px]">
                                    Order #{cleanJId}
                                  </span>
                                )}
                                {tMeta?.departmentLabel && (
                                  <span className="bg-violet-50 text-violet-700 border border-violet-200 px-2 py-0.5 rounded-full font-bold text-[10px]">
                                    {tMeta.departmentLabel}
                                  </span>
                                )}
                              </div>
                              <span className="bg-emerald-50 text-emerald-800 border border-emerald-300 text-[10px] font-black uppercase px-2 py-0.5 rounded-full">
                                {t.status}
                              </span>
                            </div>
                            {t.description && (
                              <p className="text-slate-700 font-medium line-clamp-2">{t.description}</p>
                            )}
                            {tNotes.length > 0 && (
                              <div className="text-[11px] text-indigo-900 bg-white/90 border border-indigo-100 rounded-lg px-2.5 py-1.5">
                                <strong className="text-indigo-700">{tNotes[0].userName || "Staff"}:</strong>{" "}
                                {tNotes[0].text}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 text-xs text-slate-400 italic">
                      ยังไม่มีประวัติข้อร้องเรียนหรือฟีดแบ็กสำหรับลูกค้ารายนี้ (No complaints or feedbacks recorded yet)
                    </div>
                  )}
                </div>

              </div>
            )}

            {/* ========================================================================= */}
            {/* TAB 2: TRANSACTIONS & ORDERS                                             */}
            {/* ========================================================================= */}
            {activeTab === "orders" && (
              <div className="space-y-6 animate-in fade-in duration-200">
                
                {/* TOP METRICS SUMMARY CARD (Orders fulfillment only) */}
                {ordersSubTab === "orders" && (
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-slate-400">Total Orders:</div>
                      <div className="text-3xl font-black text-slate-900">
                        {customerJobs.length}
                      </div>
                    </div>

                    <div className="sm:pl-4 space-y-1 pt-3 sm:pt-0">
                      <div className="text-xs font-bold text-slate-400">Total Weight Processed:</div>
                      <div className="text-3xl font-black text-sky-600">
                        {totalWeightProcessed.toFixed(1)} KG
                      </div>
                    </div>

                    <div className="sm:pl-4 space-y-1 pt-3 sm:pt-0">
                      <div className="text-xs font-bold text-slate-400">Total Paid Revenue:</div>
                      <div className="text-3xl font-black text-emerald-600">
                        ฿{totalRevenue.toLocaleString()} THB
                      </div>
                    </div>
                  </div>
                </div>
                )}

                {/* Sub-Switch: Orders List vs Wallet Ledger vs Coupons */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setOrdersSubTab("orders")}
                      className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                        ordersSubTab === "orders"
                          ? "bg-white text-sky-700 shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Orders & Fulfillment ({customerJobs.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrdersSubTab("ledger")}
                      className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                        ordersSubTab === "ledger"
                          ? "bg-white text-emerald-700 shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Credit Wallet Ledger ({unifiedLedger.length})
                    </button>
                    {canSeeCoupons && (
                      <button
                        type="button"
                        onClick={() => setOrdersSubTab("coupons")}
                        className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                          ordersSubTab === "coupons"
                            ? "bg-white text-indigo-700 shadow-2xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <Ticket size={13} />
                        Vouchers (วอยเชอร์ลูกค้า) ({coupons.length})
                      </button>
                    )}
                  </div>

                  {ordersSubTab === "ledger" && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-xs font-bold px-3 py-1.5 rounded-xl border ${(customer.creditBalance || 0) < 0 ? "text-rose-700 bg-rose-50 border-rose-200" : "text-emerald-700 bg-emerald-50 border-emerald-200"}`}>
                        Current Credit: {formatBaht(customer.creditBalance || 0)}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setWalletStatementOpen(true)}
                        disabled={isLoadingWallet || isLoadingTopUps}
                        className="h-8 px-3.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl gap-1.5 cursor-pointer shadow-2xs"
                      >
                        <FileDown size={14} />
                        Export PDF (ใบสรุปยอดลูกค้า)
                      </Button>
                    </div>
                  )}

                  {ordersSubTab === "coupons" && canSeeCoupons && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setIssueCouponModalOpen(true)}
                      className="h-8 px-3 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl gap-1.5 cursor-pointer shadow-2xs"
                    >
                      <Plus size={14} />
                      + Issue Voucher (แจกวอยเชอร์)
                    </Button>
                  )}
                </div>

                {/* VIEW 1: ACTIVE CURRENT ORDERS & DELIVERED HISTORY */}
                {ordersSubTab === "orders" && (
                  <div className="space-y-6">
                    {/* SECTION: ACTIVE CURRENT ORDERS */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-sky-500"></span>
                        <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
                          Active Current Orders ({activeJobs.length})
                        </h3>
                      </div>

                      {activeJobs.length > 0 ? (
                        activeJobs.map(job => (
                          <div
                            key={job.id}
                            className="bg-white border border-sky-300 rounded-2xl p-4 shadow-2xs space-y-2.5"
                          >
                            <div className="flex items-center justify-between">
                              <div className="text-sm font-black text-sky-900">
                                {job.billNo || `JOB-${job.id.slice(0, 7).toUpperCase()}`} • {job.serviceType?.replace(/_/g, ' ') || 'Laundry Service'}
                              </div>
                              <span className="bg-sky-600 text-white text-[11px] font-black px-3 py-0.5 rounded-full shadow-2xs">
                                {job.subStatus ? `IN ${job.subStatus.toUpperCase()}` : (job.status?.toUpperCase() || "IN PROGRESS")}
                              </span>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-slate-600">
                              <div>
                                <span className="text-slate-400">Est Weight: </span>
                                <strong className="text-slate-800">{job.weight ? `${job.weight} KG` : "—"}</strong>
                              </div>
                              <div>
                                <span className="text-slate-400">Scale: </span>
                                <strong className="text-slate-800">{job.weight ? `${job.weight} KG` : "—"}</strong>
                              </div>
                              <div>
                                <span className="text-slate-400">Amount: </span>
                                <strong className="text-slate-900 font-black">฿{(job.totalAmount || job.fee || 0).toLocaleString()} THB</strong>
                              </div>
                              <div>
                                <span className="text-slate-400">Tag: </span>
                                <strong className="text-sky-700 font-mono">{job.billNo || job.id.slice(0, 8).toUpperCase()}</strong>
                              </div>
                            </div>

                            <div className="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-100">
                              <span>
                                Pickup: {job.pickupScheduledAt ? format(new Date(job.pickupScheduledAt), 'yyyy-MM-dd (HH:mm)') : format(new Date(job.createdAt), 'yyyy-MM-dd (HH:mm)')}
                              </span>
                              <span>
                                Location: {job.pickupLocation || customer.defaultAddress || "Bangkok"}
                              </span>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-6 text-center text-slate-400 text-xs font-semibold">
                          ไม่มีออเดอร์ที่กำลังดำเนินการ (No active orders in progress)
                        </div>
                      )}
                    </div>

                    {/* SECTION: PAST DELIVERED ORDER HISTORY */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <Clock size={15} className="text-slate-400" />
                        <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
                          Past Delivered Order History ({pastJobs.length})
                        </h3>
                      </div>

                      {pastJobs.length > 0 ? (
                        <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                          <Table>
                            <TableHeader className="bg-slate-50">
                              <TableRow>
                                <TableHead className="text-xs font-bold">Date</TableHead>
                                <TableHead className="text-xs font-bold">Bill & Service</TableHead>
                                <TableHead className="text-xs font-bold">Weight</TableHead>
                                <TableHead className="text-right text-xs font-bold">Amount</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {pastJobs.map(job => (
                                <TableRow key={job.id} className="hover:bg-slate-50 text-xs">
                                  <TableCell className="font-semibold text-slate-600">
                                    {format(new Date(job.createdAt), "dd MMM yyyy")}
                                  </TableCell>
                                  <TableCell>
                                    <div className="font-bold text-slate-900">{job.billNo || job.id}</div>
                                    <div className="text-[11px] text-slate-400 capitalize">{job.serviceType?.replace(/_/g, ' ') || 'Laundry'}</div>
                                  </TableCell>
                                  <TableCell className="text-slate-700">
                                    {job.weight ? `${job.weight} KG` : "—"}
                                  </TableCell>
                                  <TableCell className="text-right font-black text-slate-900">
                                    ฿{(job.totalAmount || job.fee || 0).toLocaleString()}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      ) : (
                        <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-6 text-center text-slate-400 text-xs font-semibold">
                          ยังไม่มีประวัติออเดอร์ที่จัดส่งสำเร็จ (No completed past orders recorded yet)
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* VIEW 2: WALLET & TOP-UP LEDGER */}
                {ordersSubTab === "ledger" && (
                  <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                    <div className="max-h-[calc(90vh-230px)] min-h-[500px] overflow-y-auto custom-scrollbar">
                      <Table>
                        <TableHeader className="bg-emerald-50/90 sticky top-0 z-10 shadow-2xs backdrop-blur-xs">
                          <TableRow>
                            <TableHead className="w-[125px] text-xs font-bold py-2.5 text-emerald-950 pl-4">Date & Time</TableHead>
                            <TableHead className="text-xs font-bold py-2.5 text-emerald-950">Type & Details</TableHead>
                            <TableHead className="text-xs font-bold py-2.5 text-emerald-950">Status</TableHead>
                            <TableHead className="text-right text-xs font-bold py-3 text-emerald-950">Amount (฿)</TableHead>
                            <TableHead className="text-right text-xs font-bold py-3 text-emerald-950">Balance</TableHead>
                            <TableHead className="text-right text-xs font-bold py-2.5 text-emerald-950 pr-4">Action</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {isLoadingWallet || isLoadingTopUps ? (
                            <TableRow>
                              <TableCell colSpan={6} className="text-center h-28 text-slate-400 text-xs font-semibold">
                                <div className="flex flex-col items-center justify-center gap-1.5 py-4">
                                  <span className="w-5 h-5 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
                                  <span>Loading full wallet ledger since day one...</span>
                                </div>
                              </TableCell>
                            </TableRow>
                          ) : unifiedLedger.length > 0 ? (
                            unifiedLedger.map((tx: any) => {
                              const isCredit = tx.direction === 'CREDIT';
                              return (
                                <TableRow key={tx.id} className="hover:bg-emerald-50/30 transition-colors border-b border-slate-100 text-xs">
                                  <TableCell className="text-[11px] font-bold text-slate-500 whitespace-nowrap pl-4 py-2.5">
                                    {format(new Date(tx.createdAt), 'dd/MM/yyyy HH:mm')}
                                  </TableCell>
                                  <TableCell className="py-2.5">
                                    <div className="flex flex-col gap-0.5">
                                      <div className="flex items-center gap-1.5">
                                        <span className={`font-black text-[10px] uppercase px-1.5 py-0.2 rounded ${
                                          tx.type === "TOPUP" || tx.type === "ADJUST_ADD" || tx.type === "REFUND" || tx.type === "OPENING_BALANCE"
                                            ? "bg-emerald-100 text-emerald-800"
                                            : "bg-rose-100 text-rose-800"
                                        }`}>
                                          {tx.type}
                                        </span>
                                        {tx.paymentChannel && (
                                          <span className="text-[10px] text-slate-400 font-medium">
                                            • {tx.paymentChannel}
                                          </span>
                                        )}
                                      </div>
                                      <span className="text-[11px] text-slate-700 font-semibold">
                                        {tx.packageName || tx.reason || "Wallet transaction"}
                                      </span>
                                    </div>
                                  </TableCell>
                                  <TableCell className="py-2.5">
                                    <Badge
                                      className={`border-none text-[9px] font-bold ${
                                        tx.approvalStatus === "PENDING"
                                          ? "bg-amber-100 text-amber-800"
                                          : tx.approvalStatus === "REJECTED"
                                            ? "bg-rose-100 text-rose-800"
                                            : "bg-emerald-100 text-emerald-800"
                                      }`}
                                    >
                                      {tx.approvalStatus || "APPROVED"}
                                    </Badge>
                                  </TableCell>
                                  <TableCell className={`text-right font-black py-3 text-xs ${isCredit ? 'text-emerald-600' : 'text-rose-600'}`}>
                                    {isCredit ? '+' : '-'}฿{Number(tx.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </TableCell>
                                  <TableCell className={`text-right text-[11px] font-mono font-bold py-3 whitespace-nowrap ${tx.displayBalance == null ? 'text-slate-400' : Number(tx.displayBalance) < 0 ? 'text-rose-600 font-black' : 'text-slate-700'}`}>
                                    {tx.displayBalance != null ? formatBaht(Number(tx.displayBalance)) : "-"}
                                  </TableCell>
                                  <TableCell className="text-right pr-4 py-2.5">
                                    <div className="flex items-center justify-end gap-1.5">
                                      {tx.slipImageUrl && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          className="h-7 px-2 text-[11px] font-bold text-emerald-700 border-emerald-200 hover:bg-emerald-50 gap-1 rounded-lg cursor-pointer shadow-2xs"
                                          onClick={() => {
                                            setPreviewSlipUrl(tx.slipImageUrl);
                                            setPreviewSlipTitle(`${customer.name} — Slip (${tx.id})`);
                                            setPreviewSlipModalOpen(true);
                                          }}
                                        >
                                          <ImageIcon size={12} />
                                          Slip
                                        </Button>
                                      )}

                                      {tx.type === "TOPUP" && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          className="h-7 px-2 text-[11px] font-bold text-indigo-700 border-indigo-200 hover:bg-indigo-50 gap-1 rounded-lg cursor-pointer shadow-2xs"
                                          onClick={() => {
                                            if (tx.receiptData) {
                                              setPreviewReceipt(tx.receiptData);
                                            } else {
                                              setPreviewReceipt({
                                                id: tx.id,
                                                receiptNumber: tx.id,
                                                isDraft: false,
                                                status: "completed",
                                                createdAt: new Date(tx.createdAt),
                                                customerName: customer.name,
                                                customerPhone: customer.phone,
                                                items: [{ name: tx.packageName || "Member Top-Up", quantity: 1, price: tx.paidAmount || tx.amount }],
                                                subtotal: tx.paidAmount || tx.amount,
                                                total: tx.paidAmount || tx.amount,
                                                discount: 0,
                                                deliveryFee: 0,
                                                expressSurcharge: 0,
                                                vatAmount: 0,
                                                vatType: "none",
                                                vatRate: 0,
                                                paymentChannel: tx.paymentChannel || "Transfer",
                                                isPaid: true,
                                                proformaId: undefined,
                                                adminNotesJson: null,
                                                deliveryScheduledAt: null,
                                                serviceSpeed: "standard",
                                              });
                                            }
                                            setPreviewReceiptOpen(true);
                                          }}
                                        >
                                          <Receipt size={12} />
                                          Receipt
                                        </Button>
                                      )}

                                      {tx.type === "DEDUCT" && tx.job && onViewJob && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          className="h-7 px-2 text-[11px] font-bold text-slate-700 border-slate-200 hover:bg-slate-100 gap-1 rounded-lg cursor-pointer shadow-2xs"
                                          onClick={() => onViewJob(tx.job)}
                                        >
                                          <Eye size={12} />
                                          View Job
                                        </Button>
                                      )}
                                    </div>
                                  </TableCell>
                                </TableRow>
                              );
                            })
                          ) : (
                            <TableRow>
                              <TableCell colSpan={6} className="text-center h-24 text-slate-400 text-xs font-semibold">
                                ไม่มีประวัติธุรกรรมกระเป๋าเงิน (No wallet transactions recorded yet)
                              </TableCell>
                            </TableRow>
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}

                {/* VIEW 3: CUSTOMER COUPONS & VOUCHERS */}
                {ordersSubTab === "coupons" && canSeeCoupons && (
                  <div className="space-y-4">
                    {/* Filter and Summary Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 p-3 rounded-2xl">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-500 mr-1">Status (สถานะ):</span>
                        <button
                          type="button"
                          onClick={() => setCouponStatusFilter("all")}
                          className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                            couponStatusFilter === "all"
                              ? "bg-indigo-600 text-white shadow-2xs"
                              : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
                          }`}
                        >
                          All (ทั้งหมด) ({coupons.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCouponStatusFilter("ACTIVE")}
                          className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                            couponStatusFilter === "ACTIVE"
                              ? "bg-emerald-600 text-white shadow-2xs"
                              : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
                          }`}
                        >
                          Active (พร้อมใช้งาน) ({coupons.filter(c => c.status === "ACTIVE").length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCouponStatusFilter("USED")}
                          className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                            couponStatusFilter === "USED"
                              ? "bg-slate-700 text-white shadow-2xs"
                              : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
                          }`}
                        >
                          Used (ใช้งานแล้ว) ({coupons.filter(c => c.status === "USED").length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCouponStatusFilter("EXPIRED")}
                          className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                            couponStatusFilter === "EXPIRED"
                              ? "bg-amber-600 text-white shadow-2xs"
                              : "bg-white text-slate-600 hover:bg-slate-100 border border-slate-200"
                          }`}
                        >
                          Expired / Void (หมดอายุ/ยกเลิก) ({coupons.filter(c => c.status === "EXPIRED" || c.status === "VOID").length})
                        </button>
                      </div>

                      <div className="text-xs text-slate-500 font-medium">
                        {isLoadingCoupons && (
                          <span className="flex items-center gap-1.5 text-indigo-600">
                            <Loader2 size={13} className="animate-spin" /> Loading vouchers (กำลังโหลดวอยเชอร์)...
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Coupons List */}
                    {filteredCoupons.length > 0 ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                        {filteredCoupons.map((coupon) => {
                          const isActive = coupon.status === "ACTIVE";
                          const isUsed = coupon.status === "USED";
                          const isExpired = coupon.status === "EXPIRED";
                          const isVoid = coupon.status === "VOID";

                          return (
                            <div
                              key={coupon.id}
                              className={`relative overflow-hidden rounded-2xl border transition-all ${
                                isActive
                                  ? "bg-white border-indigo-200 shadow-2xs hover:border-indigo-300"
                                  : isUsed
                                  ? "bg-slate-50/80 border-slate-200 opacity-80"
                                  : "bg-amber-50/40 border-amber-200/80 opacity-75"
                              }`}
                            >
                              {/* Left decorative color bar */}
                              <div
                                className={`absolute left-0 top-0 bottom-0 w-1.5 ${
                                  isActive
                                    ? "bg-indigo-500"
                                    : isUsed
                                    ? "bg-slate-400"
                                    : isVoid
                                    ? "bg-rose-400"
                                    : "bg-amber-400"
                                }`}
                              />

                              <div className="p-4 pl-5 space-y-3">
                                {/* Top: Name & Status */}
                                <div className="flex items-start justify-between gap-2">
                                  <div className="space-y-0.5 min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <h4 className="font-bold text-slate-800 text-sm truncate">
                                        {coupon.name}
                                      </h4>
                                      {coupon.brand && (
                                        <Badge variant="outline" className="text-[10px] font-bold py-0 h-4 border-slate-300 text-slate-600">
                                          {coupon.brand === "that_laundry_shop" ? "TLS" : "NoName"}
                                        </Badge>
                                      )}
                                      {coupon.applicableCategory && coupon.applicableCategory.toUpperCase() !== "ALL" && (
                                        <Badge variant="secondary" className="text-[10px] font-bold py-0 h-4 bg-indigo-50 text-indigo-700 border border-indigo-200">
                                          {getCategoryIcon(coupon.applicableCategory)} {getCategoryLabel(coupon.applicableCategory)}
                                        </Badge>
                                      )}
                                    </div>
                                    {coupon.description && (
                                      <p className="text-xs text-slate-500 line-clamp-1">{coupon.description}</p>
                                    )}
                                  </div>

                                  <div className="shrink-0">
                                    {isActive && (
                                      <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 font-bold text-[10px]">
                                        Active (พร้อมใช้งาน)
                                      </Badge>
                                    )}
                                    {isUsed && (
                                      <Badge className="bg-slate-100 text-slate-700 border-slate-200 font-bold text-[10px]">
                                        Used (ใช้งานแล้ว)
                                      </Badge>
                                    )}
                                    {isExpired && (
                                      <Badge className="bg-amber-100 text-amber-800 border-amber-200 font-bold text-[10px]">
                                        Expired (หมดอายุ)
                                      </Badge>
                                    )}
                                    {isVoid && (
                                      <Badge className="bg-rose-100 text-rose-800 border-rose-200 font-bold text-[10px]">
                                        Void (ยกเลิกแล้ว)
                                      </Badge>
                                    )}
                                  </div>
                                </div>

                                {/* Center: Discount & Coupon Code Box */}
                                <div className="flex items-center justify-between gap-3 bg-slate-50/80 rounded-xl p-2.5 border border-slate-200/80">
                                  <div className="flex items-center gap-2">
                                    <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
                                      <Ticket size={16} />
                                    </div>
                                    <div>
                                      <div className="text-[10px] text-slate-400 font-medium">Discount (มูลค่าส่วนลด)</div>
                                      <div className="text-xs font-black">
                                        {renderDiscountBadge(coupon)}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Code with Copy */}
                                  <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1 shadow-2xs">
                                    <span className="font-mono font-black text-xs text-slate-800 tracking-wider">
                                      {coupon.code}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleCopyCouponCode(coupon)}
                                      className="text-slate-400 hover:text-indigo-600 transition-colors cursor-pointer p-0.5"
                                      title="Copy Code (คัดลอกรหัสวอยเชอร์)"
                                    >
                                      {copiedCouponId === coupon.id ? (
                                        <Check size={13} className="text-emerald-600" />
                                      ) : (
                                        <Copy size={13} />
                                      )}
                                    </button>
                                  </div>
                                </div>

                                {/* Conditions & Validity */}
                                <div className="space-y-1 text-[11px] text-slate-500">
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                    {coupon.minOrderAmount && coupon.minOrderAmount > 0 ? (
                                      <span>Min (ขั้นต่ำ): ฿{coupon.minOrderAmount.toLocaleString()}</span>
                                    ) : (
                                      <span>No Min (ไม่มีขั้นต่ำ)</span>
                                    )}
                                    {coupon.maxDiscount && coupon.maxDiscount > 0 && (
                                      <span>Max (ลดสูงสุด): ฿{coupon.maxDiscount.toLocaleString()}</span>
                                    )}
                                    <span>
                                      {coupon.expiryDate ? (
                                        `Expires (หมดอายุ): ${format(new Date(coupon.expiryDate), "dd/MM/yyyy")}`
                                      ) : (
                                        "No Expiry (ไม่มีวันหมดอายุ)"
                                      )}
                                    </span>
                                  </div>

                                  {coupon.issuedReason && (
                                    <div className="text-slate-400 italic">
                                      Reason (เหตุผล): {coupon.issuedReason}
                                    </div>
                                  )}

                                  {isUsed && coupon.usedAt && (
                                    <div className="text-emerald-700 font-medium">
                                      Used on (ใช้งานเมื่อ): {format(new Date(coupon.usedAt), "dd/MM/yyyy HH:mm")} {coupon.usedJobId ? `(Order #${coupon.usedJobId})` : ""}
                                    </div>
                                  )}
                                </div>

                                {/* Footer Action */}
                                {isActive && (
                                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                                    <span className="text-[10px] text-slate-400">
                                      Issued (ออกเมื่อ): {format(new Date(coupon.issuedAt || coupon.createdAt || Date.now()), "dd/MM/yyyy")}
                                    </span>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => handleVoidCoupon(coupon)}
                                      className="h-6 px-2 text-[11px] text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-md font-bold cursor-pointer"
                                    >
                                      <Ban size={12} className="mr-1" />
                                      Void (ยกเลิกวอยเชอร์)
                                    </Button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="bg-white border border-dashed border-slate-200 rounded-2xl p-10 text-center space-y-3">
                        <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-500 flex items-center justify-center mx-auto">
                          <Ticket size={24} />
                        </div>
                        <div>
                          <h4 className="font-bold text-slate-700 text-sm">
                            {couponStatusFilter === "all" ? "No vouchers for this customer yet (ยังไม่มีวอยเชอร์สำหรับลูกค้ารายนี้)" : "No vouchers found in this status (ไม่พบวอยเชอร์ในสถานะนี้)"}
                          </h4>
                          <p className="text-xs text-slate-400 mt-1">
                            Issue discount vouchers or free delivery to this customer (มอบวอยเชอร์ส่วนลด หรือฟรีค่าจัดส่งให้ลูกค้ารายนี้)
                          </p>
                        </div>
                        <Button
                          type="button"
                          onClick={() => setIssueCouponModalOpen(true)}
                          className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl h-8 px-4 cursor-pointer gap-1.5"
                        >
                          <Plus size={14} />
                          + Issue Voucher (แจกวอยเชอร์)
                        </Button>
                      </div>
                    )}
                  </div>
                )}

              </div>
            )}

            {/* ========================================================================= */}
            {/* TAB 3: REPORTED ISSUES & TICKETS                                         */}
            {/* ========================================================================= */}
            {activeTab === "tickets" && (
              <div className="space-y-6 animate-in fade-in duration-200">
                
                {/* Header row with + Log New Issue button */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <AlertCircle size={16} className="text-orange-500" />
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
                        Reported Incident, Tasks & Feedback History ({dbCustomerTasks.length + tickets.length})
                      </h3>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      ประวัติการแจ้งปัญหา คำขอพิเศษ ข้อร้องเรียน และ Task ที่เชื่อมกับ Task Board และแผนกที่รับผิดชอบ
                    </p>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setTicketModalOpen(true)}
                    className="h-7 px-3.5 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-full gap-1 cursor-pointer shrink-0 shadow-2xs"
                  >
                    <Plus size={13} />
                    <span>+ Log New Issue / Ticket</span>
                  </Button>
                </div>

                {/* Live DB Tasks & Customer Feedback synced with Task Board */}
                {isLoadingTasks && dbCustomerTasks.length === 0 && (
                  <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 text-center text-xs font-semibold text-slate-500">
                    กำลังโหลดข้อมูล Task & ประวัติการติดตามจากระบบ...
                  </div>
                )}

                {dbCustomerTasks.length > 0 && (
                  <div className="space-y-4">
                    {dbCustomerTasks.map((task) => {
                      const meta = extractTaskMetaFromNotesJson(task.notesJson);
                      let userNotes: Array<{
                        id?: string;
                        text?: string;
                        userName?: string;
                        timestamp?: string;
                        attachments?: Array<{ id?: string; name?: string; url?: string; type?: string }>;
                      }> = [];
                      try {
                        const parsed = JSON.parse(task.notesJson || "[]");
                        if (Array.isArray(parsed)) {
                          userNotes = parsed.filter(
                            (n: any) => n && n.type !== "activity" && n.type !== "meta"
                          );
                        }
                      } catch {
                        userNotes = [];
                      }
                      let taskAttachments: Array<{
                        id?: string;
                        name?: string;
                        url?: string;
                        type?: string;
                      }> = [];
                      try {
                        const parsedAtts = JSON.parse(task.attachmentsJson || "[]");
                        if (Array.isArray(parsedAtts)) {
                          taskAttachments = parsedAtts.filter((a: any) => a && a.url);
                        }
                      } catch {
                        taskAttachments = [];
                      }
                      const cleanJobRef = (task.jobId || "").replace(/^#+/, "").trim();
                      const inferredCategory =
                        meta?.issueCategory ||
                        (/complain|feedback|shrink|stain|damage|missing|lost|ร้องเรียน|คอมเพลน|ผ้าหาย/i.test(
                          `${task.title} ${task.description || ""}`
                        )
                          ? "Customer Complaint / Feedback"
                          : null);
                      const draftText = followUpDrafts[task.id] || "";
                      const isUpdating = savingTaskId === task.id;

                      return (
                        <div
                          key={task.id}
                          className="bg-white border border-indigo-200/80 rounded-2xl p-5 shadow-2xs space-y-3.5"
                        >
                          {/* Top Row: #ID • Title • Department • Issue Category • Priority • Inline Status */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                                #{task.id}
                              </span>
                              <span className="text-sm font-black text-slate-900">
                                {task.title}
                              </span>
                              {meta?.departmentLabel && (
                                <span className="bg-violet-50 text-violet-700 border border-violet-200 text-xs font-bold px-2.5 py-0.5 rounded-full">
                                  Dept: {meta.departmentLabel}
                                </span>
                              )}
                              {inferredCategory && (
                                <span className="bg-rose-50 text-rose-700 border border-rose-200/80 text-xs font-bold px-2.5 py-0.5 rounded-full">
                                  {inferredCategory}
                                </span>
                              )}
                              {task.priority && (
                                <span className="bg-slate-100 text-slate-600 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full">
                                  {task.priority}
                                </span>
                              )}
                            </div>

                            <select
                              value={task.status}
                              disabled={isUpdating}
                              onChange={(e) =>
                                handleCrmTaskStatusChange(task.id, e.target.value as TaskStatus)
                              }
                              aria-label="Update task status"
                              className="bg-emerald-50 text-emerald-800 border border-emerald-300 text-xs font-black px-2.5 py-1 rounded-full shadow-2xs cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
                            >
                              {(
                                [
                                  { value: "todo", label: "To Do" },
                                  { value: "in_progress", label: "In Progress" },
                                  { value: "stuck", label: "Stuck / Follow-Up" },
                                  { value: "done", label: "Done / Resolved" },
                                ] as const satisfies ReadonlyArray<{ value: TaskStatus; label: string }>
                              ).map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          {/* Linked Order, Assigned Staff & Affected Garment Pills */}
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            {cleanJobRef && (
                              <span className="bg-amber-50 text-amber-800 border border-amber-200 px-3 py-1 rounded-xl font-bold">
                                Order #{cleanJobRef}
                              </span>
                            )}
                            {task.assignedToName && (
                              <span className="bg-slate-50 text-slate-700 border border-slate-200 px-3 py-1 rounded-xl font-medium">
                                Assigned: <strong className="text-slate-900">{task.assignedToName}</strong>
                              </span>
                            )}
                            {task.createdAt && (
                              <span className="bg-slate-50 text-slate-500 border border-slate-200 px-3 py-1 rounded-xl">
                                Logged: <strong className="text-slate-700">{new Date(task.createdAt).toLocaleString()}</strong>
                              </span>
                            )}
                            {meta?.affectedItem && (
                              <span className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200/60 px-3 py-1 rounded-xl text-slate-600">
                                <Tag size={13} className="text-sky-500" />
                                <span>Item:</span>
                                <strong className="text-slate-900 font-bold">{meta.affectedItem}</strong>
                              </span>
                            )}
                            {meta?.channel && (
                              <span className="bg-slate-50 text-slate-600 border border-slate-200 px-3 py-1 rounded-xl">
                                Channel: <strong className="text-slate-800">{meta.channel}</strong>
                              </span>
                            )}
                          </div>

                          {/* Issue Description / Complaint Detail */}
                          {task.description && (
                            <div className="bg-slate-50/70 border border-slate-200/70 rounded-xl p-3.5 space-y-1 text-xs">
                              <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                                Issue Detail / Complaint Description:
                              </div>
                              <p className="text-slate-800 font-medium whitespace-pre-line leading-relaxed">
                                {task.description}
                              </p>
                            </div>
                          )}

                          {/* Task Attachments / Complaint Photos */}
                          {taskAttachments.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                                Attached Evidence / Photos ({taskAttachments.length})
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {taskAttachments.map((att, aIdx) => {
                                  const isImage =
                                    (att.type && att.type.startsWith("image/")) ||
                                    /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(att.url || "");
                                  return isImage ? (
                                    <button
                                      key={att.id || aIdx}
                                      type="button"
                                      onClick={() => {
                                        if (att.url) {
                                          setPreviewSlipUrl(att.url);
                                          setPreviewSlipTitle(att.name || `Attachment #${aIdx + 1}`);
                                          setPreviewSlipModalOpen(true);
                                        }
                                      }}
                                      className="group relative w-20 h-20 rounded-xl overflow-hidden border border-slate-200 hover:border-indigo-400 bg-slate-100 shadow-2xs cursor-pointer"
                                      title={att.name || "View attachment"}
                                    >
                                      <img
                                        src={att.url}
                                        alt={att.name || "Attachment"}
                                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                      />
                                    </button>
                                  ) : (
                                    <a
                                      key={att.id || aIdx}
                                      href={att.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                                    >
                                      <FileText size={13} />
                                      <span className="truncate max-w-[180px]">{att.name || "Attachment"}</span>
                                    </a>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Follow-Up Notes Thread */}
                          <div className="bg-indigo-50/40 border border-indigo-200/60 rounded-xl p-3.5 space-y-2.5 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700">
                                Follow-Up Notes & Updates ({userNotes.length})
                              </span>
                            </div>

                            {userNotes.length > 0 ? (
                              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                                {userNotes.map((note, idx) => (
                                  <div
                                    key={note.id || idx}
                                    className="bg-white border border-indigo-100 rounded-lg px-3 py-2 space-y-1"
                                  >
                                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                                      <strong className="text-slate-700">
                                        {note.userName || "Staff"}
                                      </strong>
                                      {note.timestamp && (
                                        <span>
                                          {new Date(note.timestamp).toLocaleString()}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-slate-800 whitespace-pre-line leading-relaxed">
                                      {note.text}
                                    </p>
                                    {Array.isArray(note.attachments) && note.attachments.length > 0 && (
                                      <div className="flex flex-wrap gap-1.5 pt-1">
                                        {note.attachments.map((nAtt, nIdx) => (
                                          <a
                                            key={nAtt.id || nIdx}
                                            href={nAtt.url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold hover:underline"
                                          >
                                            <span>📎 {nAtt.name || "File"}</span>
                                          </a>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <p className="text-[11px] text-slate-400 italic">
                                ยังไม่มีบันทึกการติดตามงาน (Add a follow-up update below)
                              </p>
                            )}

                            {/* Inline Add Follow-up Note */}
                            <div className="flex items-center gap-2 pt-1">
                              <input
                                type="text"
                                value={draftText}
                                disabled={isUpdating}
                                onChange={(e) =>
                                  setFollowUpDrafts((prev) => ({
                                    ...prev,
                                    [task.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    handleCrmTaskAddNote(task.id);
                                  }
                                }}
                                placeholder="พิมพ์บันทึกติดตามงาน / ตอบกลับลูกค้า..."
                                className="flex-1 bg-white py-1.5 px-3 border border-indigo-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                              />
                              <Button
                                type="button"
                                size="sm"
                                disabled={isUpdating || !draftText.trim()}
                                onClick={() => handleCrmTaskAddNote(task.id)}
                                className="h-7 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                {isUpdating ? "Saving..." : "Add Follow-Up"}
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Legacy LocalStorage Ticket Cards List (if any exist) */}
                {tickets.length > 0 ? (
                  <div className="space-y-4">
                    {tickets.map(ticket => (
                      <div
                        key={ticket.id}
                        className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs space-y-3.5"
                      >
                        {/* Top Row: INC-101 • Title • Category • Urgency • Status */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
                              {ticket.id}
                            </span>
                            <span className="text-sm font-black text-slate-900">
                              {ticket.title}
                            </span>
                            <span className="bg-sky-50 text-sky-700 border border-sky-200/80 text-xs font-semibold px-2.5 py-0.5 rounded-full">
                              {ticket.category}
                            </span>
                            <span className="bg-slate-100 text-slate-600 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full">
                              {ticket.urgency}
                            </span>
                          </div>

                          <span className="bg-emerald-50 text-emerald-700 border border-emerald-300 text-xs font-black px-2.5 py-0.5 rounded-full shadow-2xs">
                            {ticket.status}
                          </span>
                        </div>

                        {/* Affected Item Pill */}
                        {ticket.affectedItem && (
                          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200/60 px-3.5 py-1.5 rounded-xl text-xs text-slate-600">
                            <Tag size={13} className="text-sky-500" />
                            <span>Affected Item / Garment:</span>
                            <strong className="text-slate-900 font-bold">{ticket.affectedItem}</strong>
                          </div>
                        )}

                        {/* Customer Message Quote Box */}
                        <div className="bg-slate-50/70 border border-slate-200/70 rounded-xl p-3.5 space-y-1 text-xs">
                          <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                            Customer Message / Detail:
                          </div>
                          <p className="text-slate-800 font-medium italic leading-relaxed">
                            "{ticket.customerMessage}"
                          </p>
                        </div>

                        {/* Staff Online Response Box */}
                        <div className="bg-emerald-50/50 border border-emerald-200/80 rounded-xl p-3.5 space-y-1 text-xs">
                          <div className="text-[10px] font-black uppercase tracking-wider text-emerald-700">
                            Staff Online Response:
                          </div>
                          <p className="text-emerald-950 font-semibold leading-relaxed">
                            "{ticket.staffResponse}"
                          </p>
                        </div>

                        {/* Footer: Channel & Logged Timestamp */}
                        <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-slate-100">
                          <span>Channel: <strong className="text-slate-600 font-bold">{ticket.channel}</strong></span>
                          <span>Logged: <strong className="text-slate-600 font-medium">{ticket.loggedAt}</strong></span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : !isLoadingTasks && dbCustomerTasks.length === 0 ? (
                  <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-8 text-center text-slate-400 text-xs font-semibold space-y-2">
                    <AlertCircle size={28} className="mx-auto text-slate-300" />
                    <div>ยังไม่มีประวัติการแจ้งปัญหาหรือคำขอพิเศษ (No reported incidents or tickets)</div>
                    <div className="text-[11px] text-slate-400 font-normal">กดปุ่ม "+ Log New Issue / Ticket" เพื่อบันทึกคำขอ ข้อร้องเรียน หรือสร้าง Task ใหม่</div>
                  </div>
                ) : null}

              </div>
            )}

          </div>
        </DialogContent>
      </Dialog>

      {/* ========================================================================= */}
      {/* DIALOG 1: CHANGE 6-DIGIT PIN                                             */}
      {/* ========================================================================= */}
      {pinModalOpen && (
        <Dialog open={pinModalOpen} onOpenChange={setPinModalOpen}>
          <DialogContent className="sm:max-w-md p-6 bg-white rounded-2xl z-[1100]">
            <DialogHeader>
              <DialogTitle className="text-lg font-black text-slate-900 flex items-center gap-2">
                <Shield size={18} className="text-slate-700" />
                Change 6-Digit Quick PIN
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Set a 6-digit PIN for {customer.name} to quickly log in and authorize store visits.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSavePin} className="space-y-4 pt-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">New 6-Digit PIN</label>
                <input
                  type="text"
                  maxLength={6}
                  value={pinValue}
                  onChange={(e) => setPinValue(e.target.value.replace(/\D/g, ""))}
                  placeholder="e.g. 123456"
                  className="w-full text-center tracking-widest font-mono text-xl font-black py-2.5 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                  autoFocus
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPinModalOpen(false)}
                  className="rounded-xl font-bold text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isUpdatingPin || pinValue.length < 4}
                  className="bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs px-4"
                >
                  {isUpdatingPin ? "Saving..." : "Save PIN"}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {/* ========================================================================= */}
      {/* DIALOG 2: SIMULATE OTP VERIFICATION                                      */}
      {/* ========================================================================= */}
      {otpModalOpen && (
        <Dialog open={otpModalOpen} onOpenChange={setOtpModalOpen}>
          <DialogContent className="sm:max-w-md p-6 bg-white rounded-2xl z-[1100]">
            <DialogHeader>
              <DialogTitle className="text-lg font-black text-slate-900 flex items-center gap-2">
                <Smartphone size={18} className="text-sky-600" />
                Simulate OTP Verification
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Verify mobile ownership via SMS or WhatsApp OTP token.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 pt-3 text-xs">
              <div className="bg-sky-50/70 border border-sky-200/80 rounded-xl p-3.5 space-y-1">
                <div className="font-bold text-sky-900">OTP Code: 489210</div>
                <div className="text-slate-600">
                  Target: {customer.phone} ({customer.isWhatsapp ? "WhatsApp Channel" : "SMS Channel"})
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setOtpModalOpen(false)}
                  className="rounded-xl font-bold text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isVerifyingOtp}
                  onClick={handleSimulateOtp}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs px-4"
                >
                  {isVerifyingOtp ? "Verifying..." : "Confirm & Mark Verified"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* ========================================================================= */}
      {/* DIALOG 3: ADD NEW DELIVERY ADDRESS                                       */}
      {/* ========================================================================= */}
      {addressModalOpen && (
        <Dialog open={addressModalOpen} onOpenChange={setAddressModalOpen}>
          <DialogContent className="sm:max-w-lg p-6 bg-white rounded-2xl z-[1100]">
            <DialogHeader>
              <DialogTitle className="text-lg font-black text-slate-900 flex items-center gap-2">
                <MapPin size={18} className="text-sky-600" />
                Add New Delivery Location
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Add a Bangkok condo, residence, or workplace for {customer.name}.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleAddAddress} className="space-y-3 pt-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Label</label>
                  <input
                    type="text"
                    value={newAddrLabel}
                    onChange={(e) => setNewAddrLabel(e.target.value)}
                    placeholder="e.g. Home Condo, Office"
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                    required
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Room / Unit No.</label>
                  <input
                    type="text"
                    value={newAddrRoom}
                    onChange={(e) => setNewAddrRoom(e.target.value)}
                    placeholder="e.g. Room 1804"
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Building / Condo Name</label>
                <input
                  type="text"
                  value={newAddrPlace}
                  onChange={(e) => setNewAddrPlace(e.target.value)}
                  placeholder="e.g. Condo Name / Place"
                  className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Full Street Address</label>
                <textarea
                  value={newAddrFull}
                  onChange={(e) => setNewAddrFull(e.target.value)}
                  placeholder="e.g. 123 Sukhumvit Rd, Khlong Tan, Watthana, Bangkok"
                  rows={2}
                  className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">District / Area</label>
                  <input
                    type="text"
                    value={newAddrDistrict}
                    onChange={(e) => setNewAddrDistrict(e.target.value)}
                    placeholder="e.g. Watthana"
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Google Maps Link</label>
                  <input
                    type="url"
                    value={newAddrMaps}
                    onChange={(e) => setNewAddrMaps(e.target.value)}
                    placeholder="https://maps.google.com/..."
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={newAddrJuristic}
                    onChange={(e) => setNewAddrJuristic(e.target.checked)}
                    className="rounded text-sky-600 focus:ring-sky-500"
                  />
                  <span>Allow Juristic Drop-Off</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={newAddrPrimary}
                    onChange={(e) => setNewAddrPrimary(e.target.checked)}
                    className="rounded text-sky-600 focus:ring-sky-500"
                  />
                  <span>Set as Primary Location</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAddressModalOpen(false)}
                  className="rounded-xl font-bold text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSavingAddr}
                  className="bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs px-4"
                >
                  {isSavingAddr ? "Saving..." : "Save Address"}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {/* ========================================================================= */}
      {/* DIALOG 4: LOG NEW SUPPORT ISSUE / TICKET                                  */}
      {/* ========================================================================= */}
      {ticketModalOpen && (
        <Dialog open={ticketModalOpen} onOpenChange={setTicketModalOpen}>
          <DialogContent className="sm:max-w-lg p-6 bg-white rounded-2xl z-[1100]">
            <DialogHeader>
              <DialogTitle className="text-lg font-black text-slate-900 flex items-center gap-2">
                <Plus size={18} className="text-sky-600" />
                Log New Issue / Ticket
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                บันทึกข้อร้องเรียน ฟีดแบ็ก หรือคำขอพิเศษสำหรับ {customer.name} พร้อมส่งต่อให้แผนกที่เกี่ยวข้องใน Task Board อัตโนมัติ
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveTicket} className="space-y-3 pt-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Ticket Summary / Title</label>
                <input
                  type="text"
                  value={newTicketTitle}
                  onChange={(e) => setNewTicketTitle(e.target.value)}
                  placeholder="e.g. Complaint: Missing shirt on delivery / Special instruction"
                  className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                  required
                />
              </div>

              {/* Target Department & Linked Order */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Assign Department
                  </label>
                  <select
                    value={newTicketDept}
                    onChange={(e) => setNewTicketDept(e.target.value)}
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white"
                  >
                    <option value="branch_ops">Branch Operations / Laundry</option>
                    <option value="accounting_cso">Accounting &amp; CSO</option>
                    <option value="logistics">Logistics / Rider</option>
                    <option value="management">Management / Admin</option>
                  </select>
                  <p className="text-[10px] text-indigo-600 font-medium mt-1">
                    พนักงานทุกคนในแผนกที่เลือกจะได้รับมอบหมายอัตโนมัติ
                  </p>
                </div>

                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Linked Order No. (ถ้ามี)
                  </label>
                  <select
                    value={newTicketJobId}
                    onChange={(e) => setNewTicketJobId(e.target.value)}
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white"
                  >
                    <option value="">-- Not linked to a specific order --</option>
                    {customerJobs.map((j) => (
                      <option key={j.id} value={j.id}>
                        #{j.id}
                        {j.billNo ? ` (${j.billNo})` : ""} — {j.serviceType} [{j.status}]
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Category</label>
                  <select
                    value={newTicketCat}
                    onChange={(e) => setNewTicketCat(e.target.value)}
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white"
                  >
                    <option value="Customer Complaint">Customer Complaint</option>
                    <option value="Customer Feedback">Customer Feedback</option>
                    <option value="Complained / Damaged / Lost Item">Complained / Damaged / Lost Item</option>
                    <option value="Special Laundry Request">Special Laundry Request</option>
                    <option value="Garment Care & Stains">Garment Care & Stains</option>
                    <option value="Pickup / Delivery Issue">Pickup / Delivery Issue</option>
                    <option value="Billing & Tax Invoice">Billing & Tax Invoice</option>
                    <option value="General Inquiry">General Inquiry</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Urgency</label>
                  <select
                    value={newTicketUrgency}
                    onChange={(e) => setNewTicketUrgency(e.target.value as any)}
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white"
                  >
                    <option value="NORMAL URGENCY">NORMAL URGENCY</option>
                    <option value="URGENT">URGENT</option>
                    <option value="LOW URGENCY">LOW URGENCY</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Affected Item / Garment</label>
                  <input
                    type="text"
                    value={newTicketItem}
                    onChange={(e) => setNewTicketItem(e.target.value)}
                    placeholder="e.g. Silk dress, Shirt"
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Status</label>
                  <select
                    value={newTicketStatus}
                    onChange={(e) => setNewTicketStatus(e.target.value as any)}
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white"
                  >
                    <option value="OPEN">OPEN</option>
                    <option value="IN PROGRESS">IN PROGRESS</option>
                    <option value="RESOLVED">RESOLVED</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Channel</label>
                  <select
                    value={newTicketChannel}
                    onChange={(e) => setNewTicketChannel(e.target.value)}
                    className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white"
                  >
                    <option value="LINE OA">LINE OA</option>
                    <option value="WhatsApp">WhatsApp</option>
                    <option value="Phone Call">Phone Call</option>
                    <option value="Walk-in / Branch">Walk-in / Branch</option>
                    <option value="CRM Portal">CRM Portal</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Customer Message / Detail</label>
                <textarea
                  value={newTicketCustMsg}
                  onChange={(e) => setNewTicketCustMsg(e.target.value)}
                  placeholder="Enter the customer's complaint, feedback, or request..."
                  rows={2}
                  className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Staff Online Response</label>
                <textarea
                  value={newTicketStaffResp}
                  onChange={(e) => setNewTicketStaffResp(e.target.value)}
                  placeholder="Enter staff response or resolution note..."
                  rows={2}
                  className="w-full py-2 px-3 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isSavingTicket}
                  onClick={() => setTicketModalOpen(false)}
                  className="rounded-xl font-bold text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSavingTicket}
                  className="bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold text-xs px-4 disabled:opacity-60"
                >
                  {isSavingTicket ? "Saving..." : "Log Ticket & Sync Task"}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}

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

      {/* Payment Slip Lightbox Modal */}
      {previewSlipModalOpen && (
        <div 
          className="fixed inset-0 z-[1200] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in-0 duration-200"
          onClick={() => setPreviewSlipModalOpen(false)}
        >
          <div 
            className="relative max-w-lg w-full bg-slate-900 rounded-2xl overflow-hidden shadow-2xl border border-slate-700/80 animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 bg-slate-900 border-b border-slate-800 text-white flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0 pr-2">
                <ImageIcon size={18} className="text-emerald-400 shrink-0" />
                <h3 className="text-sm font-bold text-white truncate">
                  Payment Slip — {previewSlipTitle}
                </h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {previewSlipUrl && (
                  <a
                    href={previewSlipUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-slate-300 hover:text-white flex items-center gap-1 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 rounded-lg transition-colors border border-slate-700"
                    title="Open Full Image"
                  >
                    <ExternalLink size={12} />
                    <span>Open Original</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewSlipModalOpen(false)}
                  className="w-7 h-7 flex items-center justify-center rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition-colors"
                  title="Close"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            
            <div className="p-4 bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto">
              {previewSlipUrl ? (
                <img
                  src={previewSlipUrl}
                  alt="Payment Slip"
                  className="max-w-full max-h-[68vh] object-contain rounded-lg shadow-lg border border-slate-800"
                />
              ) : (
                <div className="py-12 text-slate-500 text-xs">No slip image available</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Issue Coupon Modal */}
      {issueCouponModalOpen && customer && canSeeCoupons && (
        <AdminIssueCouponDialog
          open={issueCouponModalOpen}
          onOpenChange={setIssueCouponModalOpen}
          preselectedCustomer={customer}
          onSuccess={() => fetchCoupons()}
        />
      )}

      {/* Customer Wallet Statement PDF / Image Export Modal */}
      {walletStatementOpen && customer && (
        <WalletStatementDialog
          open={walletStatementOpen}
          onOpenChange={setWalletStatementOpen}
          customer={customer}
          custCode={custCode}
          ledger={unifiedLedger}
          activeShop={activeShop}
          displayPhone={displayThaiPhone || displayIntlPhone || customer.phone}
        />
      )}
    </>
  );
}
