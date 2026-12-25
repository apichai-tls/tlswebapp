"use client";

import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogFooter 
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { normalizePaymentChannel } from "@/lib/sales-forecast-engine";
import { 
  CalendarDays, 
  Banknote, 
  CreditCard, 
  Wallet, 
  ArrowUpRight, 
  Search, 
  Download, 
  Printer, 
  RefreshCw, 
  Store, 
  CheckCircle2, 
  ShoppingBag, 
  Layers, 
  UserCheck, 
  X,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  Globe,
  Monitor,
  Lock
} from "lucide-react";
import { format, isSameDay, startOfDay, endOfDay, subDays, addDays } from "date-fns";
import Papa from "papaparse";
import { toast } from "sonner";
import {
  getTopUpTransactionsAction,
  getDailySaleStaffMetaAction,
  getUnpaidCompletedJobsSinceAction,
} from "@/actions/db";
import { 
  findMatchingCustomer, 
  formatJobDisplayId, 
  getJobPaymentBreakdown, 
  formatLocationWithRoom,
  isRewashOrNoChargeJob,
  isSplitDeliveryChildJob,
} from "@/lib/utils";
import { BranchFilterDropdown, getUserAssignedBranchIds, getCleanBranchName } from "@/components/branch-filter-dropdown";
import { useAuth } from "@/providers/auth-provider";
import { jobStore, type Job, type Customer } from "@/lib/store";

export interface DailySaleDialogProps {
  isOpen: boolean;
  onClose: () => void;
  jobs: Job[];
  user: any;
  shopLocations: any[];
  selectedBranchIds?: string[];
  customers: Customer[];
  onViewJob?: (job: Job) => void;
}

export interface UnifiedDailySaleItem {
  id: string;
  type: "job" | "topup";
  sourceType: "POS" | "ONLINE";
  timestamp: Date;
  referenceNo: string;
  customerName: string;
  customerPhone: string;
  isMember: boolean;
  isVIP: boolean;
  paymentChannel: string;
  paymentMethod: string;
  amount: number;
  branchId: string | null;
  branchName: string;
  staffName: string;
  delayRemark?: string;
  rawJob?: Job;
  rawTopup?: any;
}

function normalizeChannelName(name?: string | null): string {
  return normalizePaymentChannel(name);
}

function getDelayedPaymentRemark(job: Job, paidDate: Date): string | undefined {
  const paidDayStart = startOfDay(paidDate).getTime();
  const overdueDates: Date[] = [];

  if ((job as any).completedAt) {
    const d = new Date((job as any).completedAt);
    if (!isNaN(d.getTime()) && startOfDay(d).getTime() < paidDayStart) {
      overdueDates.push(d);
    }
  }
  if ((job as any).csoPaidAt) {
    const d = new Date((job as any).csoPaidAt);
    if (!isNaN(d.getTime()) && startOfDay(d).getTime() < paidDayStart) {
      overdueDates.push(d);
    }
  }
  if (overdueDates.length === 0) return undefined;

  overdueDates.sort((a, b) => a.getTime() - b.getTime());
  return `Delay (${format(overdueDates[0], "dd MMM")})`;
}

// Accumulated unpaid completed jobs alert starts from 01/12/2026 00:00:00 Asia/Bangkok
const UNPAID_COMPLETED_SINCE_ISO = "2026-11-30T17:00:00.000Z";
const UNPAID_COMPLETED_SINCE_MS = Date.parse(UNPAID_COMPLETED_SINCE_ISO);

const CHANNEL_DISPLAY_ORDER = [
  "Cash / COD",
  "Transfer",
  "PromptPay",
  "Wise",
  "EDC Credit Card",
  "EDC QR Code",
  "Beam Gateway",
  "KBank Gateway",
  "Deduct Member",
  "HQ/Credit",
];

function getChannelCardTheme(channel: string) {
  switch (channel) {
    case "Cash / COD":
      return {
        cardClass: "bg-emerald-50/70 border-emerald-200/80 hover:border-emerald-300",
        labelClass: "text-emerald-800",
        amountClass: "text-emerald-800",
        subClass: "text-emerald-700",
        icon: <Banknote size={13} className="text-emerald-600 shrink-0" />,
      };
    case "Transfer":
      return {
        cardClass: "bg-indigo-50/70 border-indigo-200/80 hover:border-indigo-300",
        labelClass: "text-indigo-800",
        amountClass: "text-indigo-900",
        subClass: "text-indigo-700",
        icon: <ArrowUpRight size={13} className="text-indigo-600 shrink-0" />,
      };
    case "PromptPay":
    case "EDC QR Code":
      return {
        cardClass: "bg-blue-50/70 border-blue-200/80 hover:border-blue-300",
        labelClass: "text-blue-800",
        amountClass: "text-blue-900",
        subClass: "text-blue-700",
        icon: <ArrowUpRight size={13} className="text-blue-600 shrink-0" />,
      };
    case "Wise":
      return {
        cardClass: "bg-teal-50/70 border-teal-200/80 hover:border-teal-300",
        labelClass: "text-teal-800",
        amountClass: "text-teal-900",
        subClass: "text-teal-700",
        icon: <Globe size={13} className="text-teal-600 shrink-0" />,
      };
    case "EDC Credit Card":
      return {
        cardClass: "bg-sky-50/70 border-sky-200/80 hover:border-sky-300",
        labelClass: "text-sky-800",
        amountClass: "text-sky-900",
        subClass: "text-sky-700",
        icon: <CreditCard size={13} className="text-sky-600 shrink-0" />,
      };
    case "Beam Gateway":
    case "KBank Gateway":
      return {
        cardClass: "bg-cyan-50/70 border-cyan-200/80 hover:border-cyan-300",
        labelClass: "text-cyan-800",
        amountClass: "text-cyan-900",
        subClass: "text-cyan-700",
        icon: <CreditCard size={13} className="text-cyan-600 shrink-0" />,
      };
    case "Deduct Member":
      return {
        cardClass: "bg-purple-50/70 border-purple-200/80 hover:border-purple-300",
        labelClass: "text-purple-800",
        amountClass: "text-purple-900",
        subClass: "text-purple-700",
        icon: <Wallet size={13} className="text-purple-600 shrink-0" />,
      };
    case "HQ/Credit":
      return {
        cardClass: "bg-amber-50/70 border-amber-200/80 hover:border-amber-300",
        labelClass: "text-amber-800",
        amountClass: "text-amber-900",
        subClass: "text-amber-700",
        icon: <Layers size={13} className="text-amber-600 shrink-0" />,
      };
    default:
      return {
        cardClass: "bg-slate-50/80 border-slate-200/90 hover:border-slate-300",
        labelClass: "text-slate-700",
        amountClass: "text-slate-900",
        subClass: "text-slate-600",
        icon: <Layers size={13} className="text-slate-500 shrink-0" />,
      };
  }
}

function formatThb(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return safe.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

interface UnpaidAlertEntry {
  job: Job;
  alertDate: Date;
  alertReason: "completed" | "cso_paid";
  branchName: string;
  sourceType: "POS" | "ONLINE";
  amount: number;
}

type PrintTableRow =
  | { kind: "group-header"; key: string; channel: string; count: number; continued?: boolean }
  | { kind: "item"; key: string; channel: string; item: UnifiedDailySaleItem }
  | {
      kind: "subtotal";
      key: string;
      channel: string;
      count: number;
      subtotal: number;
      onlineTotal: number;
      walkInTotal: number;
      onlineCount: number;
      walkInCount: number;
    }
  | {
      kind: "grand-total";
      key: string;
      count: number;
      total: number;
      onlineTotal: number;
      walkInTotal: number;
      onlineCount: number;
      walkInCount: number;
    };

function getJobShopPaidBy(job: Job): string {
  if (job.adminNotesJson) {
    try {
      const parsed = JSON.parse(job.adminNotesJson);
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.shopPaidBy === "string" && parsed.shopPaidBy.trim()) {
          return parsed.shopPaidBy.trim();
        }
        if (typeof parsed.cashCollectedBy === "string" && parsed.cashCollectedBy.trim()) {
          return parsed.cashCollectedBy.trim();
        }
        if (Array.isArray(parsed.payments) && parsed.payments.length > 0) {
          const payers = Array.from(
            new Set(
              parsed.payments
                .map((p: any) => (typeof p?.paidBy === "string" ? p.paidBy.trim() : ""))
                .filter(Boolean)
            )
          );
          if (payers.length > 0) return payers.join(", ");
          if (parsed.payments.some((p: any) => Boolean(p?.chargeId))) {
            return "";
          }
        }
      }
    } catch {}
  }
  if ((job as any).shopPaidBy && typeof (job as any).shopPaidBy === "string") {
    return (job as any).shopPaidBy.trim();
  }
  if ((job as any).shopPaidByName && typeof (job as any).shopPaidByName === "string") {
    return (job as any).shopPaidByName.trim();
  }
  if (String(job.paymentChannel || "").toLowerCase().includes("beam")) {
    return "";
  }
  return job.source === "pos" ? (job.createdBy || "").trim() : "";
}

function computeDailySaleStats(items: UnifiedDailySaleItem[]) {
  let totalRevenue = 0;
  let jobRevenue = 0;
  let topupRevenue = 0;
  let jobCount = 0;
  let topupCount = 0;

  let cashTotal = 0;
  let transferTotal = 0;
  let cardTotal = 0;
  let memberDeductTotal = 0;
  let otherTotal = 0;

  items.forEach(item => {
    const amt = item.amount || 0;
    totalRevenue += amt;

    if (item.type === "job") {
      jobRevenue += amt;
      jobCount += 1;
    } else {
      topupRevenue += amt;
      topupCount += 1;
    }

    const ch = item.paymentChannel;
    if (ch === "Cash / COD") {
      cashTotal += amt;
    } else if (
      ch === "Transfer" ||
      ch === "PromptPay" ||
      ch === "EDC QR Code" ||
      ch === "Wise" ||
      ch === "Beam Gateway" ||
      ch === "KBank Gateway"
    ) {
      transferTotal += amt;
    } else if (ch === "EDC Credit Card") {
      cardTotal += amt;
    } else if (ch === "Deduct Member") {
      memberDeductTotal += amt;
    } else {
      otherTotal += amt;
    }
  });

  const netReceivedInflow = cashTotal + transferTotal + cardTotal + otherTotal;

  return {
    totalRevenue,
    netReceivedInflow,
    jobRevenue,
    topupRevenue,
    jobCount,
    topupCount,
    cashTotal,
    transferTotal,
    cardTotal,
    memberDeductTotal,
    otherTotal,
  };
}

function matchesStaffName(staffStr: string | null | undefined, targetName: string): boolean {
  const target = targetName.trim().toLowerCase();
  if (!target) return false;
  return String(staffStr || "")
    .split(",")
    .map(part => part.trim().toLowerCase())
    .some(part => part === target);
}

export function DailySaleDialog({
  isOpen,
  onClose,
  jobs,
  user,
  shopLocations,
  selectedBranchIds = [],
  customers,
  onViewJob,
}: DailySaleDialogProps) {
  const { workingBranchId, isSimulating } = useAuth();
  const [mounted, setMounted] = useState(false);
  const [targetDate, setTargetDate] = useState<Date>(new Date());
  const [activeDateTab, setActiveDateTab] = useState<"today" | "yesterday" | "custom">("today");
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState<"all" | "job" | "topup">("all");
  const [filterSource, setFilterSource] = useState<"all" | "POS" | "ONLINE">("all");
  const [filterChannel, setFilterChannel] = useState<string>("all");
  const [dialogBranchIds, setDialogBranchIds] = useState<string[]>([]);
  const [simPresetKey, setSimPresetKey] = useState<string>("");
  const [topups, setTopups] = useState<any[]>([]);
  const [serverUnpaidCompletedJobs, setServerUnpaidCompletedJobs] = useState<Job[]>([]);
  const [staffMeta, setStaffMeta] = useState<Array<{ name: string; email?: string | null; role: string; area?: string | null; branchId?: string | null }>>([]);
  const [isLoadingTopups, setIsLoadingTopups] = useState(false);
  const [printPages, setPrintPages] = useState<Array<{ alertSlice?: { items: UnpaidAlertEntry[]; continued: boolean }; rows: PrintTableRow[] }>>([]);
  const wasOpenRef = useRef(false);
  const returningFromEditRef = useRef(false);
  const hasHydratedBranchesRef = useRef(false);
  const prevEffectiveIdentityRef = useRef<string>("");

  const handleOpenJobFromDailySale = useCallback(
    (job: Job) => {
      if (!onViewJob) return;
      returningFromEditRef.current = true;
      onViewJob(job);
      onClose();
    },
    [onViewJob, onClose]
  );
  const measureHeaderRef = useRef<HTMLDivElement>(null);
  const measureAlertRef = useRef<HTMLDivElement>(null);
  const measureTheadRef = useRef<HTMLTableSectionElement>(null);
  const measureFooterRef = useRef<HTMLDivElement>(null);
  const measureBodyRef = useRef<HTMLTableSectionElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Localhost-only Staff & Login-Branch simulator (never rendered in Production)
  const isLocalhost = useMemo(() => {
    if (!mounted || typeof window === "undefined") return false;
    const h = window.location.hostname;
    return h === "localhost" || h === "127.0.0.1";
  }, [mounted]);

  const simPresets = useMemo(() => {
    if (!isLocalhost) return [];
    const presets: Array<{
      key: string;
      label: string;
      user: { name: string; email?: string | null; role: string; area: string | null; branchId: string | null };
      workingBranchId: string | null;
    }> = [];

    const managers = staffMeta
      .filter(s => String(s?.role || "").toLowerCase() === "manager" && s?.name)
      .sort((a, b) => a.name.localeCompare(b.name));

    managers.forEach(s => {
      const assigned = getUserAssignedBranchIds(s, shopLocations);
      if (assigned.length <= 1) {
        const bId = assigned[0] || s.branchId || null;
        const bShop = shopLocations.find(loc => loc.id === bId);
        const bLabel = bShop ? (getCleanBranchName(bShop.name) || bShop.name) : (bId || "Unassigned");
        presets.push({
          key: `${s.name}::${bId || "none"}`,
          label: `${s.name} — ${bLabel} (Manager)`,
          user: { name: s.name, email: s.email ?? null, role: "manager", area: s.area ?? null, branchId: s.branchId ?? null },
          workingBranchId: bId,
        });
      } else {
        assigned.forEach(bId => {
          const bShop = shopLocations.find(loc => loc.id === bId);
          const bLabel = bShop ? (getCleanBranchName(bShop.name) || bShop.name) : bId;
          presets.push({
            key: `${s.name}::${bId}`,
            label: `${s.name} — Login ${bLabel} (Manager)`,
            user: { name: s.name, email: s.email ?? null, role: "manager", area: s.area ?? null, branchId: s.branchId ?? null },
            workingBranchId: bId,
          });
        });
      }
    });

    presets.push({
      key: "__accounting__",
      label: "Accounting — All Branches (Multi-Select)",
      user: { name: "Accounting (Sim)", role: "accounting", area: "ALL", branchId: null },
      workingBranchId: null,
    });

    return presets;
  }, [isLocalhost, staffMeta, shopLocations]);

  const activeSim = useMemo(() => {
    if (!isLocalhost || isSimulating || !simPresetKey) return null;
    return simPresets.find(p => p.key === simPresetKey) || null;
  }, [isLocalhost, isSimulating, simPresetKey, simPresets]);

  useEffect(() => {
    if (isSimulating && simPresetKey) {
      setSimPresetKey("");
    }
  }, [isSimulating, simPresetKey]);

  const effectiveUser = activeSim ? activeSim.user : user;
  const effectiveWorkingBranchId = activeSim ? activeSim.workingBranchId : workingBranchId;

  const userRole = String(effectiveUser?.role || "").toLowerCase();
  const isManager = userRole === "manager";
  const canSwitchBranch =
    userRole === "admin" || userRole === "superadmin" || userRole === "accounting";
  const showPrintBranchAndStaff = canSwitchBranch;
  const printColCount = showPrintBranchAndStaff ? 9 : 7;
  const currentUserName = String(effectiveUser?.name || "").trim();
  const currentUserEmail = String(effectiveUser?.email || "").trim();
  const matchesCurrentStaff = useCallback(
    (staffStr: string | null | undefined): boolean => {
      if (!currentUserName && !currentUserEmail) return true;
      if (currentUserName && matchesStaffName(staffStr, currentUserName)) return true;
      if (currentUserEmail && matchesStaffName(staffStr, currentUserEmail)) return true;
      return false;
    },
    [currentUserName, currentUserEmail]
  );

  const userAssignedBranchIds = useMemo(() => {
    return getUserAssignedBranchIds(effectiveUser, shopLocations);
  }, [effectiveUser, shopLocations]);

  const validWorkingBranchId = useMemo(() => {
    if (!effectiveWorkingBranchId) return null;
    return userAssignedBranchIds.includes(effectiveWorkingBranchId) ? effectiveWorkingBranchId : null;
  }, [effectiveWorkingBranchId, userAssignedBranchIds]);

  const lockedBranchId = useMemo(() => {
    if (canSwitchBranch) return null;
    if (validWorkingBranchId) return validWorkingBranchId;
    if (userAssignedBranchIds.length === 1) return userAssignedBranchIds[0];
    if (effectiveUser?.branchId && userAssignedBranchIds.includes(effectiveUser.branchId)) {
      return effectiveUser.branchId;
    }
    return null;
  }, [canSwitchBranch, validWorkingBranchId, userAssignedBranchIds, effectiveUser?.branchId]);

  const handleSelectSimPreset = useCallback(
    (nextKey: string) => {
      setSimPresetKey(nextKey);
      setFilterSource("all");
      const preset = simPresets.find(p => p.key === nextKey);
      if (!preset) {
        const actualRole = String(user?.role || "").toLowerCase();
        const actualCanSwitch =
          actualRole === "admin" || actualRole === "superadmin" || actualRole === "accounting";
        if (actualCanSwitch) {
          const validParent = selectedBranchIds.filter(id => shopLocations.some(s => s.id === id));
          setDialogBranchIds(validParent.length > 0 ? validParent : shopLocations.map(s => s.id));
        } else {
          const assigned = getUserAssignedBranchIds(user, shopLocations);
          const wId = workingBranchId && assigned.includes(workingBranchId) ? workingBranchId : assigned[0];
          setDialogBranchIds(wId ? [wId] : assigned);
        }
        return;
      }
      const pRole = String(preset.user.role || "").toLowerCase();
      if (pRole === "accounting" || pRole === "admin" || pRole === "superadmin") {
        setDialogBranchIds(shopLocations.map(s => s.id));
      } else {
        setDialogBranchIds(preset.workingBranchId ? [preset.workingBranchId] : []);
      }
    },
    [simPresets, user, workingBranchId, selectedBranchIds, shopLocations]
  );

  const effectiveIdentityKey = `${effectiveUser?.id || ""}|${canSwitchBranch ? "1" : "0"}|${lockedBranchId || ""}`;

  useEffect(() => {
    if (!isOpen) {
      if (!returningFromEditRef.current) {
        wasOpenRef.current = false;
        hasHydratedBranchesRef.current = false;
        prevEffectiveIdentityRef.current = "";
      }
      return;
    }
    const identityChanged =
      prevEffectiveIdentityRef.current !== "" &&
      prevEffectiveIdentityRef.current !== effectiveIdentityKey;
    if (returningFromEditRef.current && !identityChanged) {
      returningFromEditRef.current = false;
      wasOpenRef.current = true;
      return;
    }
    if (returningFromEditRef.current) {
      returningFromEditRef.current = false;
    }
    const shouldInit =
      !wasOpenRef.current ||
      (!hasHydratedBranchesRef.current && shopLocations.length > 0) ||
      identityChanged;
    if (shouldInit) {
      if (!wasOpenRef.current) {
        setFilterType("all");
        setFilterSource("all");
        setFilterChannel("all");
        setSearchQuery("");
      } else if (identityChanged) {
        setFilterSource("all");
      }
      if (!canSwitchBranch) {
        setDialogBranchIds(lockedBranchId ? [lockedBranchId] : userAssignedBranchIds);
      } else {
        const validParent = selectedBranchIds.filter(id => shopLocations.some(s => s.id === id));
        setDialogBranchIds(validParent.length > 0 ? validParent : shopLocations.map(s => s.id));
      }
      if (shopLocations.length > 0) {
        hasHydratedBranchesRef.current = true;
      }
    }
    prevEffectiveIdentityRef.current = effectiveIdentityKey;
    wasOpenRef.current = true;
  }, [isOpen, effectiveIdentityKey, canSwitchBranch, lockedBranchId, userAssignedBranchIds, selectedBranchIds, shopLocations]);

  const effectiveBranchIds = useMemo(() => {
    if (!canSwitchBranch) {
      return lockedBranchId
        ? [lockedBranchId]
        : userAssignedBranchIds.length > 0
        ? userAssignedBranchIds
        : shopLocations.map(s => s.id);
    }
    return dialogBranchIds.filter(id => shopLocations.some(s => s.id === id));
  }, [canSwitchBranch, lockedBranchId, userAssignedBranchIds, dialogBranchIds, shopLocations]);

  const isAllBranchesView = useMemo(() => {
    if (shopLocations.length === 0) return false;
    if (!canSwitchBranch && lockedBranchId) return false;
    return shopLocations.every(s => effectiveBranchIds.includes(s.id));
  }, [shopLocations, canSwitchBranch, lockedBranchId, effectiveBranchIds]);

  // Determine effective branches to consider
  const targetBranchIds = effectiveBranchIds;

  const targetBranchIdSet = useMemo(() => new Set(targetBranchIds), [targetBranchIds]);

  // Dynamic branch identifiers for Closing Profiles (15SR, PK BKK Hub, PTY)
  const bkkBranchIds = useMemo(
    () => shopLocations.filter(s => (s.area || "BKK").toUpperCase() === "BKK").map(s => s.id),
    [shopLocations]
  );
  const bkkBranchIdSet = useMemo(() => new Set(bkkBranchIds), [bkkBranchIds]);
  const ptyBranchIds = useMemo(
    () => shopLocations.filter(s => (s.area || "").toUpperCase() === "PTY").map(s => s.id),
    [shopLocations]
  );
  const ptyBranchIdSet = useMemo(() => new Set(ptyBranchIds), [ptyBranchIds]);
  const sr15BranchId = useMemo(
    () =>
      shopLocations.find(s => s.id === "shop-head" || /15\s*sukhumvit/i.test(String(s.name || "")))?.id ||
      "shop-head",
    [shopLocations]
  );
  const pkBranchId = useMemo(
    () =>
      shopLocations.find(s => s.id === "SHOP-MOGWZ0X0" || /phattanakarn/i.test(String(s.name || "")))?.id ||
      "SHOP-MOGWZ0X0",
    [shopLocations]
  );

  // Closing Profile: 15sr | pk (BKK Online Hub) | pty | standard
  const closingProfile = useMemo<"15sr" | "pk" | "pty" | "standard">(() => {
    if (canSwitchBranch || !isManager) return "standard";
    if (lockedBranchId === sr15BranchId) return "15sr";
    if (lockedBranchId === pkBranchId) return "pk";
    if (lockedBranchId && ptyBranchIdSet.has(lockedBranchId)) return "pty";
    return "standard";
  }, [canSwitchBranch, isManager, lockedBranchId, sr15BranchId, pkBranchId, ptyBranchIdSet]);

  const staffMetaByName = useMemo(() => {
    const map = new Map<string, { name: string; email?: string | null; role: string; area?: string | null; branchId?: string | null }>();
    staffMeta.forEach(s => {
      if (s?.name) {
        map.set(s.name.trim().toLowerCase(), s);
      }
      if (s?.email) {
        map.set(s.email.trim().toLowerCase(), s);
      }
    });
    return map;
  }, [staffMeta]);

  // Rule #2: Classify Top-Up as Online if branchId=ONLINE, Beam/KBank Gateway, or createdBy is CSO/Admin/Acc/Mkt
  const isTopupOnline = useCallback(
    (t: any): boolean => {
      if (String(t?.branchId || "").trim().toUpperCase() === "ONLINE") return true;
      const normCh = normalizeChannelName(t?.paymentChannel);
      if (normCh === "Beam Gateway" || normCh === "KBank Gateway") return true;
      const creatorKey = String(t?.createdBy || "").trim().toLowerCase();
      const creatorRole = String(staffMetaByName.get(creatorKey)?.role || "").toLowerCase();
      if (["cso", "admin", "superadmin", "accounting", "marketing"].includes(creatorRole)) {
        return true;
      }
      return false;
    },
    [staffMetaByName]
  );

  // Load Top-up transactions, staff metadata & historical jobs when target date changes or dialog opens
  const fetchTopups = useCallback(async (date: Date) => {
    try {
      setIsLoadingTopups(true);
      const startDateObj = startOfDay(date);
      const endDateObj = endOfDay(date);
      const [res, staffRes, unpaidRes] = await Promise.all([
        getTopUpTransactionsAction({
          startDate: startDateObj.toISOString(),
          endDate: endDateObj.toISOString(),
        }),
        getDailySaleStaffMetaAction().catch(() => null),
        getUnpaidCompletedJobsSinceAction(UNPAID_COMPLETED_SINCE_ISO).catch(() => null),
        jobStore.fetchHistoricalJobs(startDateObj, endDateObj),
      ]);
      setTopups(Array.isArray(res) ? res : []);
      if (Array.isArray(staffRes)) {
        setStaffMeta(staffRes);
      }
      if (Array.isArray(unpaidRes)) {
        setServerUnpaidCompletedJobs(unpaidRes as unknown as Job[]);
      }
    } catch (err: any) {
      console.error("[DailySaleDialog] Failed to fetch topups:", err);
      toast.error("ไม่สามารถโหลดรายการเติมเงินได้");
    } finally {
      setIsLoadingTopups(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    if (activeDateTab === "today") {
      const now = new Date();
      if (!isSameDay(targetDate, now)) {
        setTargetDate(now);
        return;
      }
    }
    fetchTopups(targetDate);
  }, [isOpen, targetDate, activeDateTab, fetchTopups]);

  const applyCustomDate = (newDate: Date) => {
    if (isNaN(newDate.getTime())) return;
    const today = new Date();
    const yesterday = subDays(today, 1);
    setTargetDate(newDate);
    if (isSameDay(newDate, today)) {
      setActiveDateTab("today");
    } else if (isSameDay(newDate, yesterday)) {
      setActiveDateTab("yesterday");
    } else {
      setActiveDateTab("custom");
    }
  };

  const handleSelectDateTab = (tab: "today" | "yesterday") => {
    setActiveDateTab(tab);
    if (tab === "today") {
      setTargetDate(new Date());
    } else {
      setTargetDate(subDays(new Date(), 1));
    }
  };

  // Helper to check if a customer or job is Corporate (confirmed 3.2: companyName alone is NOT corporate)
  const isCorporateCustomer = useCallback((customerId?: string | null, name?: string | null, phone?: string | null): boolean => {
    const matched = findMatchingCustomer(customers, { customerId, customerName: name, customerPhone: phone });
    return Boolean(matched && (matched.isCorporate || matched.tier === "corporate"));
  }, [customers]);

  // Map of shopId -> shopName
  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    shopLocations.forEach(s => {
      map.set(s.id, getCleanBranchName(s.name) || s.name);
    });
    return map;
  }, [shopLocations]);

  // Rule 3B: Identify staff working 15SR counter on targetDate (dedicated 15SR managers + cover managers with more 15SR POS than PK POS today)
  const staff15SrCounterTodaySet = useMemo(() => {
    const counterSet = new Set<string>();
    const managerNames = new Set<string>();

    staffMeta.forEach(s => {
      const role = String(s?.role || "").toLowerCase();
      if (role !== "manager" || !s?.name) return;
      const key = s.name.trim().toLowerCase();
      managerNames.add(key);
      const assigned = getUserAssignedBranchIds(s, shopLocations);
      if (assigned.length === 1 && assigned[0] === sr15BranchId) {
        counterSet.add(key);
      }
    });

    const sr15PosCounts = new Map<string, number>();
    const pkPosCounts = new Map<string, number>();

    jobs.forEach(job => {
      if (!job.isShopPaid) return;
      if (["cancel", "cancelled"].includes(String(job.status || "").toLowerCase())) return;
      const rawPaidDate = (job as any).shopPaidAt || (job as any).csoPaidAt;
      if (!rawPaidDate) return;
      const paidDate = new Date(rawPaidDate);
      if (isNaN(paidDate.getTime()) || !isSameDay(paidDate, targetDate)) return;
      if (isCorporateCustomer(job.customerId, job.customerName, job.customerPhone)) return;
      if ((job as any).isCorporate || (job as any).corporatePricing) return;
      if (job.status === "topup" || String(job.id).toUpperCase().startsWith("TU-")) return;

      const isPos = job.source === "pos" || (job.type as string) === "in_store";
      if (!isPos) return;

      const rawBranchId = job.branchId ? String(job.branchId).trim() : null;
      if (rawBranchId !== sr15BranchId && rawBranchId !== pkBranchId) return;

      const payer = getJobShopPaidBy(job);
      payer
        .split(",")
        .map(p => p.trim().toLowerCase())
        .filter(p => p && (managerNames.size === 0 || managerNames.has(p)))
        .forEach(p => {
          if (rawBranchId === sr15BranchId) {
            sr15PosCounts.set(p, (sr15PosCounts.get(p) || 0) + 1);
          } else {
            pkPosCounts.set(p, (pkPosCounts.get(p) || 0) + 1);
          }
        });
    });

    sr15PosCounts.forEach((cnt, nameKey) => {
      if (cnt > 0 && cnt > (pkPosCounts.get(nameKey) || 0)) {
        counterSet.add(nameKey);
      }
    });

    return counterSet;
  }, [staffMeta, shopLocations, sr15BranchId, pkBranchId, jobs, targetDate, isCorporateCustomer]);

  const isPaidBy15SrCounterToday = useCallback(
    (payerStr: string | null | undefined): boolean => {
      if (!payerStr) return false;
      return String(payerStr)
        .split(",")
        .map(part => part.trim().toLowerCase())
        .some(part => staff15SrCounterTodaySet.has(part));
    },
    [staff15SrCounterTodaySet]
  );

  // Process & Filter Jobs
  const jobItems = useMemo<UnifiedDailySaleItem[]>(() => {
    const list: UnifiedDailySaleItem[] = [];

    jobs.forEach(job => {
      // 1. Must be Shop Paid and not Cancelled
      if (!job.isShopPaid) return;
      if (["cancel", "cancelled"].includes(String(job.status || "").toLowerCase())) return;

      // 2. Check Date: split payments match per payment timestamp; non-split matches shopPaidAt
      const rawPaidDate = (job as any).shopPaidAt || (job as any).csoPaidAt;
      const parsedPaidDate = rawPaidDate ? new Date(rawPaidDate) : null;
      const validPaidDate = parsedPaidDate && !isNaN(parsedPaidDate.getTime()) ? parsedPaidDate : null;
      const breakdown = getJobPaymentBreakdown(job);

      const splitPaymentsOnDate =
        breakdown.isSplit && breakdown.payments.length > 0
          ? breakdown.payments
              .map((p, idx) => {
                const parsedPDate = p.timestamp ? new Date(p.timestamp) : null;
                const itemTimestamp =
                  parsedPDate && !isNaN(parsedPDate.getTime()) ? parsedPDate : validPaidDate;
                return { p, idx, itemTimestamp };
              })
              .filter(
                (entry): entry is { p: (typeof breakdown.payments)[number]; idx: number; itemTimestamp: Date } =>
                  Boolean(entry.itemTimestamp && isSameDay(entry.itemTimestamp, targetDate))
              )
          : null;

      if (splitPaymentsOnDate !== null) {
        if (splitPaymentsOnDate.length === 0) return;
      } else {
        if (!validPaidDate || !isSameDay(validPaidDate, targetDate)) return;
      }

      // 3. Exclude Corporate Customers
      if (isCorporateCustomer(job.customerId, job.customerName, job.customerPhone)) {
        return;
      }
      if ((job as any).isCorporate || (job as any).corporatePricing) {
        return;
      }

      // 4. Exclude pure Top-up jobs (to avoid double-counting with Top-up table)
      if (job.status === "topup" || String(job.id).toUpperCase().startsWith("TU-")) return;

      const rawBranchId = job.branchId ? String(job.branchId).trim() : null;
      const isOnlineBranch = rawBranchId?.toUpperCase() === "ONLINE";
      const isPos = job.source === "pos" || (job.type as string) === "in_store";
      const sourceType: "POS" | "ONLINE" = isPos ? "POS" : "ONLINE";

      const customer = findMatchingCustomer(customers, {
        customerId: job.customerId,
        customerName: job.customerName,
        customerPhone: job.customerPhone,
      });

      // 5. Branch scope check per Closing Profile
      if (closingProfile === "15sr") {
        if (rawBranchId !== sr15BranchId) return;
      } else if (closingProfile === "pk") {
        if (sourceType === "POS") {
          if (rawBranchId !== pkBranchId) return;
        } else {
          const isBkkBranch = Boolean(rawBranchId && bkkBranchIdSet.has(rawBranchId));
          const isOnlineNonPty =
            isOnlineBranch && (!customer?.branchId || !ptyBranchIdSet.has(customer.branchId));
          if (!isBkkBranch && !isOnlineNonPty) return;
        }
      } else if (closingProfile === "pty") {
        if (rawBranchId !== lockedBranchId) return;
      } else {
        if (!isAllBranchesView) {
          if (!rawBranchId || isOnlineBranch || !targetBranchIdSet.has(rawBranchId)) {
            return;
          }
        }
      }

      const branchName = isOnlineBranch
        ? "Online"
        : rawBranchId
        ? branchMap.get(rawBranchId) || "หน้าร้าน"
        : "หน้าร้าน";
      const jobShopPaidBy = getJobShopPaidBy(job);

      const shouldIncludePayer = (payer: string): boolean => {
        if (closingProfile === "15sr") {
          // 15SR counter: all 15SR POS + 15SR Online personally paid by this manager (Rule 3B)
          return matchesCurrentStaff(payer);
        }
        if (closingProfile === "pk") {
          if (sourceType === "POS") {
            return matchesCurrentStaff(payer);
          }
          // Rule B2: PK Online includes ALL BKK Online jobs (PK + 15SR)
          // Rule 3B: Exclude 15SR Online paid by 15SR counter staff today (no double counting)
          if (
            rawBranchId === sr15BranchId &&
            !((currentUserName || currentUserEmail) && matchesCurrentStaff(payer)) &&
            isPaidBy15SrCounterToday(payer)
          ) {
            return false;
          }
          return true;
        }
        if (closingProfile === "pty") {
          // Pattaya is a single standalone branch: include all PTY POS + Online jobs regardless of staff name
          return true;
        }
        // Standard profile (Admin / Acc / CSO / Mkt)
        if (isManager && (currentUserName || currentUserEmail)) {
          return matchesCurrentStaff(payer);
        }
        return true;
      };

      // If split payments exist, include only payments whose timestamp falls on targetDate
      if (splitPaymentsOnDate !== null) {
        splitPaymentsOnDate.forEach(({ p, idx, itemTimestamp }) => {
          const payer = (typeof p.paidBy === "string" && p.paidBy.trim()) ? p.paidBy.trim() : jobShopPaidBy;
          if (!shouldIncludePayer(payer)) return;
          const amt = Number(p.amount) || 0;
          if (amt <= 0) return;
          list.push({
            id: `${job.id}-p${idx}`,
            type: "job",
            sourceType,
            timestamp: itemTimestamp,
            referenceNo: formatJobDisplayId(job.id),
            customerName: job.customerName || "ลูกค้าทั่วไป",
            customerPhone: job.customerPhone || "-",
            isMember: Boolean(customer?.isMember),
            isVIP: Boolean(customer?.isVIP),
            paymentChannel: normalizeChannelName(p.channel || p.method),
            paymentMethod: p.method || "cash",
            amount: amt,
            branchId: rawBranchId,
            branchName,
            staffName: payer || "Staff",
            delayRemark: getDelayedPaymentRemark(job, itemTimestamp),
            rawJob: job,
          });
        });
      } else {
        if (!shouldIncludePayer(jobShopPaidBy)) return;
        const amt = Number(job.totalAmount) || 0;
        if (amt <= 0) return;
        const primaryChannel = normalizeChannelName(job.paymentChannel || job.paymentMethod);
        list.push({
          id: job.id,
          type: "job",
          sourceType,
          timestamp: validPaidDate!,
          referenceNo: formatJobDisplayId(job.id),
          customerName: job.customerName || "ลูกค้าทั่วไป",
          customerPhone: job.customerPhone || "-",
          isMember: Boolean(customer?.isMember),
          isVIP: Boolean(customer?.isVIP),
          paymentChannel: primaryChannel,
          paymentMethod: job.paymentMethod || "cash",
          amount: amt,
          branchId: rawBranchId,
          branchName,
          staffName: jobShopPaidBy || "Staff",
          delayRemark: getDelayedPaymentRemark(job, validPaidDate!),
          rawJob: job,
        });
      }
    });

    return list;
  }, [
    jobs,
    targetDate,
    closingProfile,
    sr15BranchId,
    pkBranchId,
    bkkBranchIdSet,
    ptyBranchIdSet,
    lockedBranchId,
    isAllBranchesView,
    targetBranchIdSet,
    isCorporateCustomer,
    customers,
    branchMap,
    isManager,
    currentUserName,
    currentUserEmail,
    matchesCurrentStaff,
    isPaidBy15SrCounterToday,
  ]);

  // Process & Filter Top-Up transactions (Rule #2: CSO/Admin/Beam top-ups classified as Online)
  const topupItems = useMemo<UnifiedDailySaleItem[]>(() => {
    const list: UnifiedDailySaleItem[] = [];

    topups.forEach(t => {
      // 1. Check Date
      if (!t.createdAt) return;
      const tDate = new Date(t.createdAt);
      if (isNaN(tDate.getTime()) || !isSameDay(tDate, targetDate)) return;

      // 2. Exclude Corporate Customers (cross-check customers list since API omits isCorporate/tier)
      if (
        t.Customer?.isCorporate ||
        t.Customer?.tier === "corporate" ||
        isCorporateCustomer(t.memberId, t.customerName, t.customerPhone)
      ) {
        return;
      }

      const rawBranchId = t.branchId ? String(t.branchId).trim() : null;
      const isOnlineBranch = rawBranchId?.toUpperCase() === "ONLINE";
      const custBranchId =
        t.customerBranchId || t.Customer?.branchId || t.Customer?.jobs?.[0]?.branchId || null;
      const isOnlineTopup = isTopupOnline(t);
      const sourceType: "POS" | "ONLINE" = isOnlineTopup ? "ONLINE" : "POS";

      // 3. Branch & staff filter per Closing Profile
      if (closingProfile === "15sr") {
        // Strictly 15SR counter POS top-ups collected by this manager (CSO/Online top-ups excluded)
        if (rawBranchId !== sr15BranchId || isOnlineTopup) return;
        if (!matchesCurrentStaff(t.createdBy)) return;
      } else if (closingProfile === "pk") {
        if (isOnlineTopup) {
          const isBkkBranch = Boolean(rawBranchId && bkkBranchIdSet.has(rawBranchId));
          const isOnlineNonPty = isOnlineBranch && (!custBranchId || !ptyBranchIdSet.has(custBranchId));
          if (!isBkkBranch && !isOnlineNonPty) return;
        } else {
          if (rawBranchId !== pkBranchId) return;
          if (!matchesCurrentStaff(t.createdBy)) return;
        }
      } else if (closingProfile === "pty") {
        const isPtyDirect = rawBranchId === lockedBranchId;
        const isPtyOnline = isOnlineTopup && isOnlineBranch && custBranchId === lockedBranchId;
        if (!isPtyDirect && !isPtyOnline) return;
      } else {
        if (!isAllBranchesView) {
          if (!rawBranchId || isOnlineBranch || !targetBranchIdSet.has(rawBranchId)) {
            return;
          }
        }
        if (isManager && (currentUserName || currentUserEmail) && !matchesCurrentStaff(t.createdBy)) {
          return;
        }
      }

      const branchName = isOnlineBranch
        ? "Online"
        : rawBranchId
        ? branchMap.get(rawBranchId) || "หน้าร้าน"
        : "หน้าร้าน";

      const amt = Number(t.amount) || 0;
      if (amt <= 0) return;

      list.push({
        id: t.id,
        type: "topup",
        sourceType,
        timestamp: tDate,
        referenceNo: t.id || `TU-${t.memberId || ""}`,
        customerName: t.customerName || t.Customer?.name || "ลูกค้าสมาชิก",
        customerPhone: t.customerPhone || t.Customer?.phone || "-",
        isMember: true,
        isVIP: Boolean(t.Customer?.isVIP),
        paymentChannel: normalizeChannelName(t.paymentChannel),
        paymentMethod: t.paymentChannel || "transfer",
        amount: amt,
        branchId: rawBranchId,
        branchName,
        staffName: t.createdBy || "Staff",
        rawTopup: t,
      });
    });

    return list;
  }, [
    topups,
    targetDate,
    closingProfile,
    sr15BranchId,
    pkBranchId,
    bkkBranchIdSet,
    ptyBranchIdSet,
    lockedBranchId,
    isAllBranchesView,
    targetBranchIdSet,
    isCorporateCustomer,
    isTopupOnline,
    branchMap,
    isManager,
    currentUserName,
    currentUserEmail,
    matchesCurrentStaff,
  ]);

  // Completed-but-NOT-Shop-Paid & Online CSO-Paid-but-NOT-Shop-Paid jobs accumulated since 01/12/2026
  const unpaidCompletedJobs = useMemo<UnpaidAlertEntry[]>(() => {
    const list: UnpaidAlertEntry[] = [];

    // Merge server-fetched backlog with live jobs (live prop takes precedence for instant updates)
    const mergedMap = new Map<string, Job>();
    serverUnpaidCompletedJobs.forEach(j => mergedMap.set(j.id, j));
    jobs.forEach(j => mergedMap.set(j.id, j));

    mergedMap.forEach(job => {
      if (job.isShopPaid) return;
      if (["cancel", "cancelled", "return"].includes(String(job.status || "").toLowerCase())) return;
      if (String(job.id).toUpperCase().startsWith("TU-")) return;
      if (Number(job.totalAmount) <= 0) return;
      if (isRewashOrNoChargeJob(job) || isSplitDeliveryChildJob(job)) return;
      if (isCorporateCustomer(job.customerId, job.customerName, job.customerPhone)) return;
      if ((job as any).isCorporate || (job as any).corporatePricing) return;

      const rawBranchId = job.branchId ? String(job.branchId).trim() : null;
      const isOnlineBranch = rawBranchId?.toUpperCase() === "ONLINE";
      const isPos = job.source === "pos" || (job.type as string) === "in_store";
      const sourceType: "POS" | "ONLINE" = isPos ? "POS" : "ONLINE";

      const isCompletedUnpaid = job.status === "completed";
      const isOnlineCsoPaidUnpaid =
        sourceType === "ONLINE" && Boolean(job.isPaid) && job.status !== "completed";
      if (!isCompletedUnpaid && !isOnlineCsoPaidUnpaid) return;

      const alertReason: "completed" | "cso_paid" = isCompletedUnpaid ? "completed" : "cso_paid";
      const rawAlertDate = isCompletedUnpaid
        ? (job as any).completedAt || job.updatedAt || job.createdAt
        : (job as any).csoPaidAt || job.updatedAt || job.createdAt;
      if (!rawAlertDate) return;
      const alertDate = new Date(rawAlertDate);
      if (isNaN(alertDate.getTime()) || alertDate.getTime() < UNPAID_COMPLETED_SINCE_MS) return;

      if (closingProfile === "15sr") {
        // 15SR counter alert: ONLY 15SR POS (never nags 15SR for Online jobs)
        if (rawBranchId !== sr15BranchId || sourceType !== "POS") return;
      } else if (closingProfile === "pk") {
        // PK hub alert: all PK jobs + all BKK Online jobs (PK + 15SR + ONLINE non-PTY)
        const isPkJob = rawBranchId === pkBranchId;
        const isBkkBranchOnline = Boolean(
          rawBranchId && bkkBranchIdSet.has(rawBranchId) && sourceType === "ONLINE"
        );
        const custBranchId = isOnlineBranch
          ? findMatchingCustomer(customers, {
              customerId: job.customerId,
              customerName: job.customerName,
              customerPhone: job.customerPhone,
            })?.branchId
          : null;
        const isOnlineNonPty = Boolean(
          isOnlineBranch && sourceType === "ONLINE" && (!custBranchId || !ptyBranchIdSet.has(custBranchId))
        );
        if (!isPkJob && !isBkkBranchOnline && !isOnlineNonPty) return;
      } else if (closingProfile === "pty") {
        if (rawBranchId !== lockedBranchId) return;
      } else {
        if (!isAllBranchesView) {
          if (!rawBranchId || isOnlineBranch || !targetBranchIdSet.has(rawBranchId)) return;
        }
      }

      const branchName = isOnlineBranch
        ? "Online"
        : rawBranchId
        ? branchMap.get(rawBranchId) || "หน้าร้าน"
        : "หน้าร้าน";

      list.push({
        job,
        alertDate,
        alertReason,
        branchName,
        sourceType,
        amount: Number(job.totalAmount) || 0,
      });
    });

    return list.sort((a, b) => b.alertDate.getTime() - a.alertDate.getTime());
  }, [
    jobs,
    serverUnpaidCompletedJobs,
    closingProfile,
    sr15BranchId,
    pkBranchId,
    bkkBranchIdSet,
    ptyBranchIdSet,
    lockedBranchId,
    isAllBranchesView,
    targetBranchIdSet,
    isCorporateCustomer,
    customers,
    branchMap,
  ]);

  const hasUnpaidCompleted = unpaidCompletedJobs.length > 0;
  const unpaidCompletedTotal = useMemo(
    () => unpaidCompletedJobs.reduce((sum, entry) => sum + entry.amount, 0),
    [unpaidCompletedJobs]
  );

  // Combined and sorted items
  const allItems = useMemo(() => {
    const combined = [...jobItems, ...topupItems];
    return combined.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  }, [jobItems, topupItems]);

  const posCount = useMemo(() => allItems.filter(it => it.sourceType === "POS").length, [allItems]);
  const onlineCount = useMemo(() => allItems.filter(it => it.sourceType === "ONLINE").length, [allItems]);

  // Scoped by POS / ONLINE filter so summary cards, type tabs, CSV & table stay aligned
  const sourceScopedItems = useMemo(() => {
    if (filterSource === "all") return allItems;
    return allItems.filter(item => item.sourceType === filterSource);
  }, [allItems, filterSource]);

  // Financial Summaries (interactive dialog cards)
  const stats = useMemo(() => computeDailySaleStats(sourceScopedItems), [sourceScopedItems]);

  // Dynamic Summary Cards grouped by actual payment channel (showing only channels with total > 0)
  const channelSummaryCards = useMemo(() => {
    const rank = (ch: string) => {
      const idx = CHANNEL_DISPLAY_ORDER.indexOf(ch);
      return idx === -1 ? CHANNEL_DISPLAY_ORDER.length : idx;
    };
    const map = new Map<string, { channel: string; total: number; count: number }>();
    sourceScopedItems.forEach(item => {
      const channel = item.paymentChannel || "Other";
      const amt = Number(item.amount) || 0;
      const existing = map.get(channel);
      if (existing) {
        existing.total += amt;
        existing.count += 1;
      } else {
        map.set(channel, { channel, total: amt, count: 1 });
      }
    });
    return Array.from(map.values())
      .filter(entry => entry.total > 0)
      .sort((a, b) => {
        const diff = rank(a.channel) - rank(b.channel);
        return diff !== 0 ? diff : a.channel.localeCompare(b.channel);
      });
  }, [sourceScopedItems]);

  // Auto-reset filterSource if the source toggle is hidden for 15SR with 0 online items
  useEffect(() => {
    if (closingProfile === "15sr" && onlineCount === 0 && filterSource !== "all") {
      setFilterSource("all");
    }
  }, [closingProfile, onlineCount, filterSource]);

  const availableFilterChannels = useMemo(() => {
    const rank = (ch: string) => {
      const idx = CHANNEL_DISPLAY_ORDER.indexOf(ch);
      return idx === -1 ? CHANNEL_DISPLAY_ORDER.length : idx;
    };
    const set = new Set<string>(CHANNEL_DISPLAY_ORDER);
    channelSummaryCards.forEach(c => set.add(c.channel));
    if (filterChannel !== "all" && filterChannel) set.add(filterChannel);
    return Array.from(set).sort((a, b) => {
      const diff = rank(a) - rank(b);
      return diff !== 0 ? diff : a.localeCompare(b);
    });
  }, [channelSummaryCards, filterChannel]);

  // Filtered Items for Display Table, Excel Export & Print
  const filteredDisplayItems = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();

    return sourceScopedItems.filter(item => {
      // Filter Type: all | job | topup
      if (filterType !== "all" && item.type !== filterType) return false;

      // Filter Channel
      if (filterChannel !== "all" && item.paymentChannel !== filterChannel) return false;

      // Search Query
      if (query) {
        const matchesRef =
          item.referenceNo.toLowerCase().includes(query) ||
          String(item.rawJob?.billNo || "").toLowerCase().includes(query);
        const matchesName = item.customerName.toLowerCase().includes(query);
        const matchesPhone = item.customerPhone.includes(query);
        const matchesBranch = item.branchName.toLowerCase().includes(query);
        const matchesStaff = item.staffName.toLowerCase().includes(query);
        if (!matchesRef && !matchesName && !matchesPhone && !matchesBranch && !matchesStaff) return false;
      }

      return true;
    });
  }, [sourceScopedItems, filterType, filterChannel, searchQuery]);

  // Filtered Summary Stats (used by Print Portal so summary cards always match printed rows)
  const filteredStats = useMemo(() => computeDailySaleStats(filteredDisplayItems), [filteredDisplayItems]);

  // Group filtered items by payment channel for Print Portal (with per-group subtotals & final grand total)
  const groupedPrintChannels = useMemo(() => {
    const rank = (ch: string) => {
      const idx = CHANNEL_DISPLAY_ORDER.indexOf(ch);
      return idx === -1 ? CHANNEL_DISPLAY_ORDER.length : idx;
    };

    const map = new Map<string, UnifiedDailySaleItem[]>();
    filteredDisplayItems.forEach(item => {
      const ch = item.paymentChannel || "Other";
      const list = map.get(ch);
      if (list) {
        list.push(item);
      } else {
        map.set(ch, [item]);
      }
    });

    return Array.from(map.entries())
      .sort(([a], [b]) => {
        const diff = rank(a) - rank(b);
        return diff !== 0 ? diff : a.localeCompare(b);
      })
      .map(([channel, items]) => {
        const sortedItems = [...items].sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
        let subtotal = 0;
        let onlineTotal = 0;
        let walkInTotal = 0;
        let onlineCount = 0;
        let walkInCount = 0;
        sortedItems.forEach(it => {
          const amt = it.amount || 0;
          subtotal += amt;
          if (it.sourceType === "POS") {
            walkInTotal += amt;
            walkInCount += 1;
          } else {
            onlineTotal += amt;
            onlineCount += 1;
          }
        });
        return { channel, items: sortedItems, subtotal, onlineTotal, walkInTotal, onlineCount, walkInCount };
      });
  }, [filteredDisplayItems]);

  const showSourceSplitInSubtotals =
    filterSource === "all" && (closingProfile === "pk" || (posCount > 0 && onlineCount > 0));

  const flatPrintRows = useMemo<PrintTableRow[]>(() => {
    if (filteredDisplayItems.length === 0) return [];
    const rows: PrintTableRow[] = [];
    let grandOnlineTotal = 0;
    let grandWalkInTotal = 0;
    let grandOnlineCount = 0;
    let grandWalkInCount = 0;
    groupedPrintChannels.forEach(group => {
      rows.push({
        kind: "group-header",
        key: `gh-${group.channel}`,
        channel: group.channel,
        count: group.items.length,
      });
      group.items.forEach(item => {
        rows.push({
          kind: "item",
          key: `it-${item.id}`,
          channel: group.channel,
          item,
        });
      });
      grandOnlineTotal += group.onlineTotal;
      grandWalkInTotal += group.walkInTotal;
      grandOnlineCount += group.onlineCount;
      grandWalkInCount += group.walkInCount;
      rows.push({
        kind: "subtotal",
        key: `sub-${group.channel}`,
        channel: group.channel,
        count: group.items.length,
        subtotal: group.subtotal,
        onlineTotal: group.onlineTotal,
        walkInTotal: group.walkInTotal,
        onlineCount: group.onlineCount,
        walkInCount: group.walkInCount,
      });
    });
    rows.push({
      kind: "grand-total",
      key: "grand-total",
      count: filteredDisplayItems.length,
      total: filteredStats.totalRevenue,
      onlineTotal: grandOnlineTotal,
      walkInTotal: grandWalkInTotal,
      onlineCount: grandOnlineCount,
      walkInCount: grandWalkInCount,
    });
    return rows;
  }, [groupedPrintChannels, filteredDisplayItems.length, filteredStats.totalRevenue]);

  const channelCountMap = useMemo(() => {
    const map = new Map<string, number>();
    groupedPrintChannels.forEach(g => map.set(g.channel, g.items.length));
    return map;
  }, [groupedPrintChannels]);

  const branchDisplayLabel = useMemo(() => {
    if (closingProfile === "15sr") {
      return "15 Sukhumvit Residences";
    }
    if (closingProfile === "pk") {
      return filterSource === "ONLINE" ? "BKK (PK + 15SR)" : "Phattanakarn";
    }
    if (isAllBranchesView) return "All Branches";
    if (targetBranchIds.length === 0) return "No Branch Selected";
    if (targetBranchIds.length === 1) {
      return branchMap.get(targetBranchIds[0]) || "Assigned Branch";
    }
    return targetBranchIds.map(id => branchMap.get(id) || id).join(", ");
  }, [closingProfile, filterSource, isAllBranchesView, targetBranchIds, branchMap]);

  const sourceLabel =
    closingProfile === "15sr" && onlineCount === 0
      ? "Walk-In"
      : filterSource === "POS"
      ? "Walk-In"
      : filterSource === "ONLINE"
      ? closingProfile === "pk"
        ? "Online (BKK)"
        : "Online"
      : "All (Walk-In + Online)";

  const staffDisplayLabel = useMemo(() => {
    if (closingProfile === "15sr") {
      return currentUserName || "All Staff";
    }
    if (closingProfile === "pk") {
      if (filterSource === "ONLINE") return "All Staff (BKK Online)";
      if (filterSource === "POS") return currentUserName || "All Staff";
      return currentUserName || "All Staff";
    }
    if (closingProfile === "pty") {
      return currentUserName || "All Staff (Pattaya)";
    }
    return isManager && currentUserName ? currentUserName : "All Staff";
  }, [closingProfile, filterSource, isManager, currentUserName]);

  // Measure rendered off-screen rows at A4 width to paginate both unpaid alert & transactions accurately with Page X of Y + Continued footer
  useEffect(() => {
    if (!isOpen || !mounted) return;
    const rafId = window.requestAnimationFrame(() => {
      if (flatPrintRows.length === 0 && !hasUnpaidCompleted) {
        setPrintPages([{ rows: [] }]);
        return;
      }

      // 282mm page container (fits safely inside 287mm A4 printable height with @page 0.5cm margin -> ~1cm from paper bottom) minus pt-2 pb-1 (12px)
      const PAGE_HEIGHT_PX = Math.floor((282 * 96) / 25.4) - 12;
      const measureH = (el: HTMLElement | null, fallback: number) =>
        el ? Math.ceil(el.getBoundingClientRect().height * 1.04) : fallback;
      const headerH = measureH(measureHeaderRef.current, 120);
      const theadH = measureH(measureTheadRef.current, 28);
      const footerH = measureH(measureFooterRef.current, 26);
      const safetyBuffer = 44;

      const fullContentCapacity = Math.max(200, PAGE_HEIGHT_PX - headerH - footerH - safetyBuffer);
      const baseBodyCapacity = Math.max(200, fullContentCapacity - theadH);

      const pages: Array<{ alertSlice?: { items: UnpaidAlertEntry[]; continued: boolean }; rows: PrintTableRow[] }> = [];
      let currentAlertSlice: { items: UnpaidAlertEntry[]; continued: boolean } | undefined;
      let remaining = baseBodyCapacity;

      if (hasUnpaidCompleted) {
        const alertEl = measureAlertRef.current;
        const alertRowNodes = alertEl?.querySelectorAll<HTMLTableRowElement>("tr[data-alert-idx]");
        const alertRowHeights = unpaidCompletedJobs.map((_, idx) => {
          const measured = alertRowNodes?.[idx]?.getBoundingClientRect().height;
          return measured && measured > 0 ? Math.ceil(measured * 1.06) + 1 : 24;
        });
        const totalAlertRowsH = alertRowHeights.reduce((sum, h) => sum + h, 0);
        const totalAlertElH = measureH(alertEl, 0);
        const alertOverheadH =
          totalAlertElH > 0 ? Math.max(58, totalAlertElH - totalAlertRowsH + 14) : 68;

        let idx = 0;
        let isAlertContinued = false;
        while (idx < unpaidCompletedJobs.length) {
          const chunk: UnpaidAlertEntry[] = [];
          let usedH = alertOverheadH;
          while (idx < unpaidCompletedJobs.length) {
            const rh = alertRowHeights[idx];
            if (chunk.length > 0 && usedH + rh > fullContentCapacity) break;
            chunk.push(unpaidCompletedJobs[idx]);
            usedH += rh;
            idx++;
          }

          const isLastAlertChunk = idx >= unpaidCompletedJobs.length;
          if (!isLastAlertChunk) {
            pages.push({ alertSlice: { items: chunk, continued: isAlertContinued }, rows: [] });
            isAlertContinued = true;
          } else {
            currentAlertSlice = { items: chunk, continued: isAlertContinued };
            const spaceAfterAlert = fullContentCapacity - usedH;
            if (flatPrintRows.length > 0 && spaceAfterAlert - theadH < 120) {
              pages.push({ alertSlice: currentAlertSlice, rows: [] });
              currentAlertSlice = undefined;
              remaining = baseBodyCapacity;
            } else {
              remaining = Math.max(0, spaceAfterAlert - theadH);
            }
          }
        }
      }

      if (flatPrintRows.length === 0) {
        pages.push({ alertSlice: currentAlertSlice, rows: [] });
        setPrintPages(pages);
        return;
      }

      const rowNodes = measureBodyRef.current?.querySelectorAll<HTMLTableRowElement>("tr[data-row-idx]");
      const rowHeights = flatPrintRows.map((row, idx) => {
        const measured = rowNodes?.[idx]?.getBoundingClientRect().height;
        if (measured && measured > 0) return Math.ceil(measured * 1.06) + 1;
        if (row.kind === "subtotal") return 38;
        if (row.kind === "grand-total") return 44;
        if (row.kind === "group-header") return 30;
        return 25;
      });

      let currentRows: PrintTableRow[] = [];
      const estimatedGroupHeaderH = 30;

      for (let i = 0; i < flatPrintRows.length; i++) {
        const row = flatPrintRows[i];
        const rowH = rowHeights[i];
        const nextRowH =
          row.kind === "group-header" && i + 1 < flatPrintRows.length ? rowHeights[i + 1] : 0;
        const neededH = rowH + nextRowH;

        if (currentRows.length > 0 && neededH > remaining) {
          pages.push({ alertSlice: currentAlertSlice, rows: currentRows });
          currentRows = [];
          currentAlertSlice = undefined;
          remaining = baseBodyCapacity;

          // Repeat channel header with "(continued)" when a group splits onto a new page
          if (row.kind === "item" || row.kind === "subtotal") {
            const count = channelCountMap.get(row.channel) || 0;
            currentRows.push({
              kind: "group-header",
              key: `${row.channel}-cont-p${pages.length + 1}`,
              channel: row.channel,
              count,
              continued: true,
            });
            remaining -= estimatedGroupHeaderH;
          }
        }

        currentRows.push(row);
        remaining -= rowH;
      }

      if (currentRows.length > 0 || pages.length === 0) {
        pages.push({ alertSlice: currentAlertSlice, rows: currentRows });
      }

      setPrintPages(pages);
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [
    isOpen,
    mounted,
    flatPrintRows,
    channelCountMap,
    hasUnpaidCompleted,
    unpaidCompletedJobs,
    branchDisplayLabel,
    staffDisplayLabel,
    sourceLabel,
    filterType,
    filterChannel,
    searchQuery,
    targetDate,
    showPrintBranchAndStaff,
    showSourceSplitInSubtotals,
  ]);

  const effectivePrintPages =
    printPages.length > 0
      ? printPages
      : [
          {
            alertSlice: hasUnpaidCompleted
              ? { items: unpaidCompletedJobs, continued: false }
              : undefined,
            rows: flatPrintRows,
          },
        ];

  // Export CSV (exports currently filtered rows)
  const handleExportCSV = () => {
    if (filteredDisplayItems.length === 0) {
      toast.info("ไม่พบรายการสำหรับดาวน์โหลด");
      return;
    }

    const csvData = filteredDisplayItems.map(item => ({
      "เวลา (Time)": format(item.timestamp, "dd/MM/yyyy HH:mm:ss"),
      "ประเภท (Type)": item.type === "job" ? "งานซัก (Job)" : "เติมเงิน (Top-Up)",
      "แหล่งที่มา (Source)": item.sourceType === "POS" ? "Walk-In" : "Online",
      "เลขที่งาน (Job Order / Ref)": item.referenceNo,
      "ชื่อลูกค้า (Customer)": item.customerName,
      "เบอร์โทร (Phone)": item.customerPhone,
      "ช่องทางชำระ (Payment)": item.paymentChannel,
      "ยอดเงิน (Amount)": item.amount,
      "สาขา (Branch)": item.branchName,
      "ผู้บันทึก (Staff)": item.staffName,
      "หมายเหตุ (Remark)": item.delayRemark || "",
    }));

    const csv = Papa.unparse(csvData);
    const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `daily_sales_${format(targetDate, "yyyyMMdd")}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success("ส่งออกไฟล์ CSV สำเร็จ");
  };

  const handlePrint = () => {
    window.print();
  };

  const renderPrintHeader = () => (
    <div className="pb-2.5">
      {/* Print Header (single compact row) */}
      <div className="flex items-end justify-between border-b-2 border-slate-900 pb-2 mb-2.5 gap-3">
        <div className="flex items-baseline gap-3 flex-wrap">
          <h1 className="text-xl font-black tracking-tight text-slate-900">Daily Sales Summary</h1>
          <span className="text-xs font-bold text-slate-700">
            Date: {format(targetDate, "dd MMM yyyy")}
          </span>
        </div>
        <div className="text-right text-[10px] text-slate-500 shrink-0">
          <div>Printed: {format(new Date(), "dd MMM yyyy HH:mm")}</div>
          <div>Excl. Corporate • Shop Paid Only</div>
        </div>
      </div>

      {/* Print Summary Row: Branch | Staff | Source | Total Sales */}
      <div className="grid grid-cols-4 gap-2">
        <div className="border border-slate-300 rounded p-2">
          <div className="text-[9px] font-bold uppercase text-slate-500">Branch</div>
          <div className="text-xs font-black text-slate-900 mt-0.5 leading-tight">
            {branchDisplayLabel}
          </div>
        </div>
        <div className="border border-slate-300 rounded p-2">
          <div className="text-[9px] font-bold uppercase text-slate-500">Staff</div>
          <div className="text-xs font-black text-slate-900 mt-0.5 leading-tight">
            {staffDisplayLabel}
          </div>
        </div>
        <div className="border border-slate-300 rounded p-2">
          <div className="text-[9px] font-bold uppercase text-slate-500">Source</div>
          <div className="text-xs font-black text-slate-900 mt-0.5 leading-tight">
            {sourceLabel}
          </div>
        </div>
        <div className="border border-slate-300 rounded p-2 text-right">
          <div className="text-[9px] font-bold uppercase text-slate-500">Total Sales</div>
          <div className="text-sm font-black text-slate-900 mt-0.5">
            ฿{formatThb(filteredStats.totalRevenue)}
          </div>
          <div className="text-[9px] text-slate-500">
            {filteredStats.jobCount} Jobs • {filteredStats.topupCount} Top-ups
          </div>
        </div>
      </div>

      {(filterType !== "all" || filterChannel !== "all" || searchQuery.trim()) && (
        <div className="text-[10px] text-slate-600 font-semibold mt-2 flex items-center gap-2 flex-wrap">
          <span className="uppercase text-[9px] text-slate-400">Filters:</span>
          {filterType !== "all" && (
            <span>Type: {filterType === "job" ? "Jobs" : "Top-ups"}</span>
          )}
          {filterChannel !== "all" && (
            <span>• Channel: {filterChannel}</span>
          )}
          {searchQuery.trim() && (
            <span>• Search: &quot;{searchQuery.trim()}&quot;</span>
          )}
        </div>
      )}
    </div>
  );

  const renderPrintUnpaidAlert = (
    items: UnpaidAlertEntry[] = unpaidCompletedJobs,
    continued: boolean = false
  ) => (
    <div className="border-2 border-red-500 rounded p-2.5 mb-3">
      <div className="font-black text-red-700 text-[15px] mb-2 flex items-center justify-between gap-2">
        <span>
          พบงานที่ยังไม่กด Shop Paid (Completed / Online CSO Paid) ({unpaidCompletedJobs.length} งาน){continued ? " — continued" : ""}
        </span>
        <span className="whitespace-nowrap">รวม: ฿{formatThb(unpaidCompletedTotal)}</span>
      </div>
      <table className="w-full table-fixed border-collapse text-[10px]">
        <colgroup>
          <col style={{ width: "13%" }} />
          <col style={{ width: "13%" }} />
          <col style={{ width: "9%" }} />
          <col style={{ width: "22%" }} />
          <col style={{ width: "16%" }} />
          <col style={{ width: "14%" }} />
          <col style={{ width: "13%" }} />
        </colgroup>
        <thead>
          <tr className="bg-red-50 text-red-900 border-b border-red-300">
            <th className="py-1 px-1.5 text-left">Time</th>
            <th className="py-1 px-1.5 text-left">Job Order</th>
            <th className="py-1 px-1.5 text-left">Source</th>
            <th className="py-1 px-1.5 text-left">Customer</th>
            <th className="py-1 px-1.5 text-left">Branch</th>
            <th className="py-1 px-1.5 text-left">Status</th>
            <th className="py-1 px-1.5 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.map(({ job, alertDate, alertReason, branchName, sourceType, amount }, idx) => (
            <tr key={job.id} data-alert-idx={idx} className="border-b border-red-100">
              <td className="py-1 px-1.5 font-mono whitespace-nowrap">{format(alertDate, "dd MMM HH:mm")}</td>
              <td className="py-1 px-1.5 font-mono font-bold break-words">
                {formatJobDisplayId(job.id)}
              </td>
              <td className="py-1 px-1.5 whitespace-nowrap">{sourceType === "POS" ? "Walk-In" : "Online"}</td>
              <td className="py-1 px-1.5 break-words">{job.customerName || "ลูกค้าทั่วไป"}</td>
              <td className="py-1 px-1.5 break-words">{branchName}</td>
              <td className="py-1 px-1.5 font-bold text-red-700 break-words">
                {alertReason === "cso_paid" ? `CSO Paid (${job.status})` : job.isPaid ? "CSO Paid" : "Unpaid"}
              </td>
              <td className="py-1 px-1.5 text-right font-bold text-red-700 whitespace-nowrap">
                ฿{formatThb(amount)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const renderPrintColGroup = () =>
    showPrintBranchAndStaff ? (
      <colgroup>
        <col style={{ width: "8%" }} />
        <col style={{ width: "6%" }} />
        <col style={{ width: "7%" }} />
        <col style={{ width: "13%" }} />
        <col style={{ width: "20%" }} />
        <col style={{ width: "13%" }} />
        <col style={{ width: "10.5%" }} />
        <col style={{ width: "11%" }} />
        <col style={{ width: "11.5%" }} />
      </colgroup>
    ) : (
      <colgroup>
        <col style={{ width: "10%" }} />
        <col style={{ width: "7%" }} />
        <col style={{ width: "8%" }} />
        <col style={{ width: "16%" }} />
        <col style={{ width: "31%" }} />
        <col style={{ width: "14%" }} />
        <col style={{ width: "14%" }} />
      </colgroup>
    );

  const renderPrintTableHead = (ref?: React.RefObject<HTMLTableSectionElement | null>) => (
    <thead ref={ref}>
      <tr className="border-y-2 border-slate-800 bg-slate-100 text-slate-800">
        <th className="py-1.5 px-1.5 text-left">Time</th>
        <th className="py-1.5 px-1.5 text-left">Type</th>
        <th className="py-1.5 px-1.5 text-left">Source</th>
        <th className="py-1.5 px-1.5 text-left">Job Order / Ref</th>
        <th className="py-1.5 px-1.5 text-left">Customer</th>
        {showPrintBranchAndStaff && (
          <>
            <th className="py-1.5 px-1.5 text-left">Branch</th>
            <th className="py-1.5 px-1.5 text-left">Staff</th>
          </>
        )}
        <th className="py-1.5 px-1.5 text-left">Remark</th>
        <th className="py-1.5 px-1.5 text-right">Amount</th>
      </tr>
    </thead>
  );

  const renderPrintTableRow = (row: PrintTableRow, dataRowIdx?: number) => {
    const idxAttr = dataRowIdx !== undefined ? { "data-row-idx": dataRowIdx } : {};
    if (row.kind === "group-header") {
      return (
        <tr
          key={row.key}
          {...idxAttr}
          className="bg-slate-100 border-t-2 border-slate-500 border-b border-slate-300"
        >
          <td colSpan={printColCount} className="py-1.5 px-2 font-black text-[11px] text-slate-900">
            {row.channel}
            <span className="font-semibold text-slate-500 ml-1">
              ({row.count} transactions){row.continued ? " — continued" : ""}
            </span>
          </td>
        </tr>
      );
    }
    if (row.kind === "item") {
      const { item } = row;
      return (
        <tr key={row.key} {...idxAttr} className="border-b border-slate-200">
          <td className="py-1 px-1.5 font-mono whitespace-nowrap">
            {format(item.timestamp, "HH:mm:ss")}
          </td>
          <td className="py-1 px-1.5 whitespace-nowrap">
            {item.type === "topup" ? "Top-up" : "Job"}
          </td>
          <td className="py-1 px-1.5 whitespace-nowrap">
            {item.sourceType === "POS" ? "Walk-In" : "Online"}
          </td>
          <td className="py-1 px-1.5 font-mono font-bold break-words">
            {item.referenceNo}
          </td>
          <td className="py-1 px-1.5 break-words">{item.customerName}</td>
          {showPrintBranchAndStaff && (
            <>
              <td className="py-1 px-1.5 break-words">{item.branchName}</td>
              <td className="py-1 px-1.5 break-words">{item.staffName}</td>
            </>
          )}
          <td className="py-1 px-1.5 whitespace-nowrap">
            {item.delayRemark ? (
              <span className="font-bold text-amber-800">{item.delayRemark}</span>
            ) : (
              <span className="text-slate-300">-</span>
            )}
          </td>
          <td className="py-1 px-1.5 text-right font-bold whitespace-nowrap">
            ฿{formatThb(item.amount)}
          </td>
        </tr>
      );
    }
    if (row.kind === "subtotal") {
      return (
        <tr
          key={row.key}
          {...idxAttr}
          className="bg-slate-100/90 border-t border-slate-500 border-b-2 border-slate-700 font-black text-slate-900"
        >
          <td colSpan={printColCount} className="py-2.5 px-1.5">
            <div className="flex items-center justify-between gap-3">
              <div className="text-[12px] font-black whitespace-nowrap">
                {showSourceSplitInSubtotals && (
                  <>
                    {row.onlineCount > 0 && (
                      <span className="text-sky-800">
                        Online ({row.onlineCount}): ฿{formatThb(row.onlineTotal)}
                      </span>
                    )}
                    {row.onlineCount > 0 && row.walkInCount > 0 && (
                      <span className="text-slate-400 mx-1.5">•</span>
                    )}
                    {row.walkInCount > 0 && (
                      <span className="text-emerald-800">
                        Walk-In ({row.walkInCount}): ฿{formatThb(row.walkInTotal)}
                      </span>
                    )}
                  </>
                )}
              </div>
              <div className="flex items-center justify-end gap-4 shrink-0">
                <span className="text-[12px]">
                  Subtotal — {row.channel}:
                </span>
                <span className="text-[13px] whitespace-nowrap">
                  ฿{formatThb(row.subtotal)}
                </span>
              </div>
            </div>
          </td>
        </tr>
      );
    }
    return (
      <tr
        key={row.key}
        {...idxAttr}
        className="bg-slate-200/90 border-t-2 border-b-2 border-slate-900 font-black text-slate-900"
      >
        <td colSpan={printColCount} className="py-3 px-1.5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[13px] font-black whitespace-nowrap">
              {showSourceSplitInSubtotals && (
                <>
                  {row.onlineCount > 0 && (
                    <span className="text-sky-900">
                      Online ({row.onlineCount}): ฿{formatThb(row.onlineTotal)}
                    </span>
                  )}
                  {row.onlineCount > 0 && row.walkInCount > 0 && (
                    <span className="text-slate-500 mx-1.5">•</span>
                  )}
                  {row.walkInCount > 0 && (
                    <span className="text-emerald-900">
                      Walk-In ({row.walkInCount}): ฿{formatThb(row.walkInTotal)}
                    </span>
                  )}
                </>
              )}
            </div>
            <div className="flex items-center justify-end gap-4 shrink-0">
              <span className="text-[13px]">
                Grand Total ({row.count} transactions):
              </span>
              <span className="text-[14px] whitespace-nowrap">
                ฿{formatThb(row.total)}
              </span>
            </div>
          </div>
        </td>
      </tr>
    );
  };

  const renderPrintFooter = (pageNum: number, totalPages: number) => (
    <div className="mt-auto pt-1.5 border-t border-slate-300 grid grid-cols-3 items-center text-[10px] text-slate-600 shrink-0">
      <div />
      <div className="text-center font-bold text-slate-800">
        Page {pageNum} of {totalPages}
      </div>
      <div className="text-right font-semibold italic text-slate-600">
        {totalPages > 1 && pageNum < totalPages ? "Continued on next page →" : ""}
      </div>
    </div>
  );

  return (
    <>
    <Dialog open={isOpen} onOpenChange={open => !open && onClose()}>
      <DialogContent
        className={`max-w-5xl w-full max-h-[92vh] flex flex-col p-0 gap-0 overflow-hidden bg-slate-50 shadow-2xl ${
          hasUnpaidCompleted
            ? "border-2 border-red-500 ring-4 ring-red-500/20"
            : "border-slate-200"
        }`}
      >
        {/* Header */}
        <DialogHeader className={`relative z-20 p-4 sm:px-5 sm:py-4 bg-white border-b shrink-0 pr-10 ${hasUnpaidCompleted ? "border-red-200" : "border-slate-200"}`}>
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                  hasUnpaidCompleted
                    ? "bg-red-50 border-red-200 text-red-600"
                    : "bg-indigo-50 border-indigo-100 text-indigo-600"
                }`}>
                  {hasUnpaidCompleted ? <AlertTriangle size={18} /> : <Banknote size={18} />}
                </div>
                <div className="min-w-0">
                  <DialogTitle className="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2 flex-wrap">
                    <span className="whitespace-nowrap">Daily Sales Summary</span>
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold border border-indigo-100 whitespace-nowrap">
                      {format(targetDate, "dd MMM yyyy")}
                    </span>
                    {hasUnpaidCompleted && (
                      <span className="text-xs px-2.5 py-0.5 rounded-full bg-red-600 text-white font-bold whitespace-nowrap animate-pulse">
                        {unpaidCompletedJobs.length} งานยังไม่ Shop Paid
                      </span>
                    )}
                  </DialogTitle>
                  <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 flex-wrap">
                    {canSwitchBranch ? (
                      <BranchFilterDropdown
                        branches={shopLocations}
                        selectedIds={effectiveBranchIds}
                        onChange={setDialogBranchIds}
                        placeholder="All Branches"
                        triggerClassName="!h-7 !px-2 !text-xs !rounded-md !border-indigo-200 !bg-indigo-50/70 !text-indigo-900 !shadow-none"
                      />
                    ) : (
                      <span
                        className="inline-flex items-center gap-1 font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200 whitespace-nowrap"
                        title="ล็อกตามสาขาที่รับผิดชอบ / สาขาที่ Login"
                      >
                        <Store size={12} className="text-indigo-500 shrink-0" />
                        <span>{branchDisplayLabel}</span>
                        <Lock size={10} className="text-slate-400 shrink-0" />
                      </span>
                    )}
                    <span>•</span>
                    <span className="text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200 whitespace-nowrap">
                      Shop Paid
                    </span>
                    {isManager && currentUserName && (
                      <>
                        <span>•</span>
                        <span className="flex items-center gap-1 text-indigo-700 font-bold bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-200 whitespace-nowrap">
                          <UserCheck size={11} />
                          {staffDisplayLabel}
                        </span>
                      </>
                    )}
                    <span>•</span>
                    <span className="text-slate-500 font-medium whitespace-nowrap">
                      Excl. Corporate
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Quick Actions & Date Switcher */}
            <div className="flex items-center gap-2 shrink-0 self-end lg:self-auto flex-wrap justify-end">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-bold h-8 items-center">
                <button
                  type="button"
                  onClick={() => handleSelectDateTab("today")}
                  className={`px-2.5 h-7 rounded-md transition-all cursor-pointer font-bold whitespace-nowrap ${
                    activeDateTab === "today"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectDateTab("yesterday")}
                  className={`px-2.5 h-7 rounded-md transition-all cursor-pointer font-bold whitespace-nowrap ${
                    activeDateTab === "yesterday"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  Yesterday
                </button>
              </div>

              {/* Historical Date Picker & Day Stepper */}
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white shadow-2xs h-8 overflow-hidden">
                <button
                  type="button"
                  onClick={() => applyCustomDate(subDays(targetDate, 1))}
                  className="h-full px-2 text-slate-500 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer border-r border-slate-100"
                  title="Previous Day"
                >
                  <ChevronLeft size={14} />
                </button>
                <div className="relative flex items-center px-2 h-full">
                  <CalendarDays size={13} className="text-indigo-600 mr-1.5 shrink-0 pointer-events-none" />
                  <input
                    type="date"
                    value={format(targetDate, "yyyy-MM-dd")}
                    max={format(new Date(), "yyyy-MM-dd")}
                    onChange={(e) => {
                      if (!e.target.value) return;
                      const [y, m, d] = e.target.value.split("-").map(Number);
                      if (y && m && d) {
                        applyCustomDate(new Date(y, m - 1, d));
                      }
                    }}
                    className="text-xs font-bold text-slate-800 bg-transparent border-none outline-none cursor-pointer h-full"
                  />
                </div>
                <button
                  type="button"
                  disabled={isSameDay(targetDate, new Date())}
                  onClick={() => applyCustomDate(addDays(targetDate, 1))}
                  className="h-full px-2 text-slate-500 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer border-l border-slate-100"
                  title="Next Day"
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchTopups(targetDate)}
                disabled={isLoadingTopups}
                className="h-8 px-2.5 text-xs border-slate-200 hover:bg-slate-50 text-slate-700"
                title="Refresh data"
              >
                <RefreshCw size={13} className={isLoadingTopups ? "animate-spin text-indigo-600" : ""} />
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={handleExportCSV}
                className="h-8 px-2.5 text-xs border-emerald-200 text-emerald-700 bg-emerald-50/50 hover:bg-emerald-100"
                title="Export as CSV"
              >
                <Download size={13} className="mr-1" />
                Excel
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={handlePrint}
                className="h-8 px-2.5 text-xs border-slate-200 text-slate-700 hover:bg-slate-100"
                title="Print"
              >
                <Printer size={13} />
              </Button>
            </div>
          </div>
        </DialogHeader>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Localhost-Only Staff & Login-Branch Simulator Bar */}
          {isLocalhost && !isSimulating && (
            <div className="print:hidden flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-amber-50/90 border border-dashed border-amber-400 rounded-xl px-3 py-2 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9.5px] font-black uppercase tracking-wider shrink-0">
                  Local Test
                </span>
                <label htmlFor="daily-sale-staff-sim" className="font-bold text-amber-900 whitespace-nowrap">
                  Simulate Staff:
                </label>
                <select
                  id="daily-sale-staff-sim"
                  value={simPresetKey}
                  onChange={(e) => handleSelectSimPreset(e.target.value)}
                  className="h-7 rounded-md border border-amber-300 bg-white px-2 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer"
                >
                  <option value="">
                    Actual User ({user?.name || "Current"} — {user?.role || "unknown"})
                  </option>
                  {simPresets.map(preset => (
                    <option key={preset.key} value={preset.key}>
                      {preset.label}
                    </option>
                  ))}
                </select>
                {simPresetKey && (
                  <button
                    type="button"
                    onClick={() => handleSelectSimPreset("")}
                    className="h-7 px-2 rounded-md border border-amber-300 bg-white hover:bg-amber-100 text-amber-800 font-bold text-[11px] cursor-pointer transition-colors"
                  >
                    Reset
                  </button>
                )}
              </div>
              <span className="text-[11px] font-bold text-amber-800 whitespace-nowrap">
                Profile: <code className="px-1.5 py-0.5 rounded bg-white border border-amber-200 font-black">{closingProfile}</code>
              </span>
            </div>
          )}

          {/* Completed-but-NOT-Shop-Paid Alert Panel */}
          {hasUnpaidCompleted && (
            <div className="bg-red-50/90 border-2 border-red-400 rounded-xl p-3.5 space-y-2.5 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-red-800">
                  <AlertTriangle size={20} className="text-red-600 shrink-0" />
                  <span className="text-base font-black">
                    พบงานที่ยังไม่กด Shop Paid (Completed / Online CSO Paid) ({unpaidCompletedJobs.length} งาน)
                  </span>
                </div>
                <span className="text-sm font-black text-red-700 bg-white border border-red-300 px-2.5 py-1 rounded-lg whitespace-nowrap self-start sm:self-auto">
                  ยอดค้างกด Shop Paid: ฿{formatThb(unpaidCompletedTotal)}
                </span>
              </div>
              <div className="max-h-[220px] overflow-y-auto space-y-2 pr-1">
                {unpaidCompletedJobs.map(({ job, alertDate, alertReason, branchName, sourceType, amount }) => (
                  <div
                    key={job.id}
                    className="border-2 border-red-400 bg-white rounded-lg px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-2xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-black text-xs text-slate-900">
                          {formatJobDisplayId(job.id)}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0 rounded text-[10px] font-bold ${
                            sourceType === "POS"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-sky-100 text-sky-800"
                          }`}
                        >
                          {sourceType === "POS" ? <Monitor size={9} /> : <Globe size={9} />}
                          {sourceType === "POS" ? "Walk-In" : "Online"}
                        </span>
                        {job.isPaid ? (
                          <span className="px-1.5 py-0 rounded text-[10px] font-bold bg-amber-100 text-amber-800">
                            CSO Paid
                          </span>
                        ) : (
                          <span className="px-1.5 py-0 rounded text-[10px] font-bold bg-red-100 text-red-700">
                            Unpaid
                          </span>
                        )}
                        <span className="text-[11px] font-bold text-slate-800 truncate max-w-[200px]">
                          {job.customerName || "ลูกค้าทั่วไป"}
                        </span>
                        {job.customerPhone && (
                          <span className="text-[10px] text-slate-500">{job.customerPhone}</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-2 flex-wrap">
                        <span>{branchName}</span>
                        <span>•</span>
                        {alertReason === "cso_paid" ? (
                          <>
                            <span>CSO Paid {format(alertDate, "dd MMM HH:mm")}</span>
                            <span>•</span>
                            <span className="font-semibold text-amber-700 capitalize">
                              สถานะ: {job.status}
                            </span>
                          </>
                        ) : (
                          <span>Completed {format(alertDate, "dd MMM HH:mm")}</span>
                        )}
                        {job.paymentChannel && (
                          <>
                            <span>•</span>
                            <span className="font-semibold text-slate-600">
                              {normalizeChannelName(job.paymentChannel)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
                      <span className="text-sm font-black text-red-600 whitespace-nowrap">
                        ฿{formatThb(amount)}
                      </span>
                      {onViewJob && (
                        <button
                          type="button"
                          onClick={() => handleOpenJobFromDailySale(job)}
                          className="bg-red-600 hover:bg-red-700 text-white font-bold text-xs px-3 h-8 rounded-lg inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                        >
                          <ExternalLink size={12} />
                          Edit Job
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[10.5px] text-red-700/90 font-medium">
                * งานกลุ่มนี้ยังไม่ถูกนำมาบวกในยอด Total Sales ด้านล่าง จนกว่าจะกดยืนยัน Shop Paid
              </p>
            </div>
          )}

          {/* Summary Cards (Dynamic: Total Sales + Active Payment Channels only) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
            {/* Grand Total */}
            <button
              type="button"
              onClick={() => setFilterChannel("all")}
              className={`col-span-2 sm:col-span-3 lg:col-span-1 text-left bg-white p-3.5 rounded-xl border shadow-xs flex flex-col justify-between transition-all cursor-pointer ${
                filterChannel === "all"
                  ? "border-slate-300"
                  : "border-slate-200/80 hover:border-indigo-300"
              }`}
              title="Click to show all channels"
            >
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <ShoppingBag size={13} className="text-slate-400 shrink-0" />
                Total Sales
              </span>
              <div className="mt-2">
                <div className="text-2xl font-black text-slate-900 tracking-tight">
                  ฿{formatThb(stats.totalRevenue)}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                  <span className="font-semibold text-slate-700">{stats.jobCount} Jobs</span>
                  <span>•</span>
                  <span className="font-semibold text-purple-700">{stats.topupCount} Top-ups</span>
                </div>
              </div>
            </button>

            {/* Active Payment Channel Cards (total > 0 only) */}
            {channelSummaryCards.map(({ channel, total, count }) => {
              const theme = getChannelCardTheme(channel);
              const isSelected = filterChannel === channel;
              return (
                <button
                  key={channel}
                  type="button"
                  onClick={() => setFilterChannel(prev => (prev === channel ? "all" : channel))}
                  className={`text-left p-3.5 rounded-xl border shadow-xs flex flex-col justify-between transition-all cursor-pointer ${theme.cardClass} ${
                    isSelected ? "ring-2 ring-indigo-500 border-indigo-400" : ""
                  }`}
                  title={`Click to filter by ${channel}`}
                >
                  <span className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${theme.labelClass}`}>
                    {theme.icon}
                    <span className="truncate">{channel}</span>
                  </span>
                  <div className="mt-2">
                    <div className={`text-xl font-black ${theme.amountClass}`}>
                      ฿{formatThb(total)}
                    </div>
                    <div className={`text-[10px] font-semibold mt-0.5 ${theme.subClass}`}>
                      {count} รายการ
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Filter Bar & Search */}
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              {/* Type Filter Buttons */}
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setFilterType("all")}
                  className={`px-3 py-1.5 rounded-md transition-all cursor-pointer font-bold whitespace-nowrap ${
                    filterType === "all"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  All ({sourceScopedItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterType("job")}
                  className={`px-3 py-1.5 rounded-md transition-all cursor-pointer font-bold whitespace-nowrap ${
                    filterType === "job"
                      ? "bg-white text-indigo-700 shadow-sm"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  Jobs ({stats.jobCount})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterType("topup")}
                  className={`px-3 py-1.5 rounded-md transition-all cursor-pointer font-bold whitespace-nowrap ${
                    filterType === "topup"
                      ? "bg-white text-purple-700 shadow-sm"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  Top-ups ({stats.topupCount})
                </button>
              </div>

              {/* Source Filter Buttons (All / POS / Online) */}
              {closingProfile === "15sr" && onlineCount === 0 ? (
                <div className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-bold whitespace-nowrap">
                  <Monitor size={11} />
                  Walk-In Only ({posCount})
                </div>
              ) : (
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setFilterSource("all")}
                    className={`px-2.5 py-1.5 rounded-md transition-all cursor-pointer font-bold whitespace-nowrap ${
                      filterSource === "all"
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    All ({allItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterSource("POS")}
                    className={`px-2.5 py-1.5 rounded-md transition-all cursor-pointer font-bold inline-flex items-center gap-1 whitespace-nowrap ${
                      filterSource === "POS"
                        ? "bg-white text-emerald-700 shadow-sm"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <Monitor size={11} />
                    {closingProfile === "pk" ? `Walk-In (PK) (${posCount})` : `Walk-In (${posCount})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterSource("ONLINE")}
                    className={`px-2.5 py-1.5 rounded-md transition-all cursor-pointer font-bold inline-flex items-center gap-1 whitespace-nowrap ${
                      filterSource === "ONLINE"
                        ? "bg-white text-sky-700 shadow-sm"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <Globe size={11} />
                    Online ({onlineCount})
                  </button>
                </div>
              )}
            </div>

            {/* Payment Channel Filter & Search */}
            <div className="flex items-center gap-2">
              <select
                value={filterChannel}
                onChange={e => setFilterChannel(e.target.value)}
                className="h-8 text-xs border border-slate-200 rounded-lg px-2.5 bg-white font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
              >
                <option value="all">All Channels</option>
                {availableFilterChannels.map(ch => (
                  <option key={ch} value={ch}>
                    {ch}
                  </option>
                ))}
              </select>

              <div className="relative flex-1 sm:w-52">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
                <Input
                  placeholder="Search bill, customer, phone..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="pl-8 h-8 text-xs bg-slate-50 border-slate-200"
                />
              </div>
            </div>
          </div>

          {/* Transactions Table */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto max-h-[380px]">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3">Time</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Job Order / Ref</th>
                    <th className="py-2.5 px-3">Customer</th>
                    <th className="py-2.5 px-3">Channel</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    {onViewJob && <th className="py-2.5 px-3 text-center">View</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {filteredDisplayItems.length === 0 ? (
                    <tr>
                      <td colSpan={onViewJob ? 7 : 6} className="py-12 text-center text-slate-400">
                        <ShoppingBag size={28} className="mx-auto text-slate-300 mb-2" />
                        <p className="font-semibold text-slate-600">No store payment transactions found for the selected date</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">Showing Shop Paid orders and Top-up transactions for selected branches</p>
                      </td>
                    </tr>
                  ) : (
                    filteredDisplayItems.map(item => {
                      const isTopup = item.type === "topup";
                      return (
                        <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                            {format(item.timestamp, "HH:mm:ss")}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              {isTopup ? (
                                <Badge className="bg-purple-100 text-purple-800 border-none text-[10px] font-bold px-1.5 py-0 h-4.5">
                                  Top-up
                                </Badge>
                              ) : (
                                <Badge className="bg-blue-100 text-blue-800 border-none text-[10px] font-bold px-1.5 py-0 h-4.5">
                                  Job
                                </Badge>
                              )}
                              <span
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0 rounded text-[9.5px] font-bold ${
                                  item.sourceType === "POS"
                                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200/70"
                                    : "bg-sky-50 text-sky-700 border border-sky-200/70"
                                }`}
                              >
                                {item.sourceType === "POS" ? "Walk-In" : "Online"}
                              </span>
                            </div>
                          </td>
                          <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                            <div>{item.referenceNo}</div>
                            {item.delayRemark && (
                              <div className="mt-0.5">
                                <span className="inline-flex items-center px-1.5 py-0 rounded text-[9.5px] font-bold bg-amber-100 text-amber-800 border border-amber-200/80">
                                  {item.delayRemark}
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-bold text-slate-900 line-clamp-1 flex items-center gap-1.5">
                              {item.customerName}
                              {item.isVIP && (
                                <Badge className="text-[8px] px-1 py-0 h-3 bg-amber-200 text-amber-900 border-none font-black">
                                  VIP
                                </Badge>
                              )}
                              {item.isMember && (
                                <Badge className="text-[8px] px-1 py-0 h-3 bg-blue-100 text-blue-700 border-none font-bold">
                                  MEMBER
                                </Badge>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400">{item.customerPhone}</div>
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-bold ${
                                item.paymentChannel === "Cash / COD"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : item.paymentChannel === "Transfer"
                                  ? "bg-indigo-100 text-indigo-800"
                                  : item.paymentChannel === "PromptPay" || item.paymentChannel === "EDC QR Code"
                                  ? "bg-blue-100 text-blue-800"
                                  : item.paymentChannel === "EDC Credit Card"
                                  ? "bg-sky-100 text-sky-800"
                                  : item.paymentChannel === "Beam Gateway" || item.paymentChannel === "KBank Gateway"
                                  ? "bg-cyan-100 text-cyan-800"
                                  : item.paymentChannel === "Deduct Member"
                                  ? "bg-purple-100 text-purple-800"
                                  : item.paymentChannel === "HQ/Credit"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {item.paymentChannel}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-black text-slate-900 whitespace-nowrap text-sm">
                            ฿{formatThb(item.amount)}
                          </td>
                          {onViewJob && (
                            <td className="py-2 px-3 text-center whitespace-nowrap">
                              {item.rawJob ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleOpenJobFromDailySale(item.rawJob!)}
                                  className="h-6 w-6 p-0 text-slate-400 hover:text-indigo-600"
                                  title="View Job Details"
                                >
                                  <ExternalLink size={12} />
                                </Button>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            
            {/* Table Footer */}
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between text-xs text-slate-500 gap-2">
              <span className="font-semibold">
                Showing {filteredDisplayItems.length} of {sourceScopedItems.length} transactions
              </span>
              <div className="flex items-center gap-3 font-bold text-slate-800">
                <span>Table Total:</span>
                <span className="text-base text-indigo-700 font-black">
                  ฿{formatThb(filteredDisplayItems.reduce((sum, it) => sum + (it.amount || 0), 0))}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <DialogFooter className="p-3 bg-white border-t border-slate-200 shrink-0 flex items-center justify-between">
          <div className="text-[11px] text-slate-400 hidden sm:block">
            * Filtered to Shop Paid orders only (Corporate customers excluded automatically)
          </div>
          <Button
            variant="secondary"
            onClick={onClose}
            className="h-8 px-4 text-xs font-bold rounded-lg cursor-pointer"
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Dedicated Print-Only Portal (measured A4 pagination with repeating header, Page X of Y & Continued footer) */}
    {isOpen &&
      mounted &&
      createPortal(
        <div className="hidden print:block print-root bg-white text-slate-900 p-0 w-full text-[11px] leading-snug">
          {effectivePrintPages.map((page, pageIdx) => {
            const totalPages = effectivePrintPages.length;
            const isLastPage = pageIdx === totalPages - 1;
            const skipTxTableOnDedicatedAlertPage =
              page.rows.length === 0 && (flatPrintRows.length > 0 || !isLastPage);
            return (
              <div
                key={pageIdx}
                className="w-full pt-2 px-3 pb-1 flex flex-col box-border bg-white"
                style={{
                  height: "282mm",
                  pageBreakAfter: isLastPage ? "auto" : "always",
                  breakAfter: isLastPage ? "auto" : "page",
                }}
              >
                {renderPrintHeader()}
                {page.alertSlice &&
                  page.alertSlice.items.length > 0 &&
                  renderPrintUnpaidAlert(page.alertSlice.items, page.alertSlice.continued)}
                {!skipTxTableOnDedicatedAlertPage && (
                  <div className="flex-1 min-h-0">
                    <table className="w-full table-fixed border-collapse text-[10px]">
                      {renderPrintColGroup()}
                      {renderPrintTableHead()}
                      <tbody>
                        {flatPrintRows.length === 0 ? (
                          <tr>
                            <td colSpan={printColCount} className="py-6 text-center text-slate-500 border-b border-slate-200">
                              No transactions found for selected filters
                            </td>
                          </tr>
                        ) : (
                          page.rows.map(row => renderPrintTableRow(row))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
                {skipTxTableOnDedicatedAlertPage && <div className="flex-1" />}
                {renderPrintFooter(pageIdx + 1, totalPages)}
              </div>
            );
          })}
        </div>,
        document.body
      )}

    {/* Off-screen Measurement Probe (screen-only invisible, never printed) */}
    {isOpen &&
      mounted &&
      createPortal(
        <div
          aria-hidden="true"
          className="fixed -left-[99999px] top-0 w-[186mm] px-3 box-border invisible pointer-events-none print:hidden text-[11px] leading-snug"
        >
          <div ref={measureHeaderRef}>{renderPrintHeader()}</div>
          {hasUnpaidCompleted && <div ref={measureAlertRef}>{renderPrintUnpaidAlert()}</div>}
          <table className="w-full table-fixed border-collapse text-[10px]">
            {renderPrintColGroup()}
            {renderPrintTableHead(measureTheadRef)}
            <tbody ref={measureBodyRef}>
              {flatPrintRows.map((row, idx) => renderPrintTableRow(row, idx))}
            </tbody>
          </table>
          <div ref={measureFooterRef}>{renderPrintFooter(1, 2)}</div>
        </div>,
        document.body
      )}
    </>
  );
}
