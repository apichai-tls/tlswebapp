"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { format, isSameDay, subDays } from "date-fns";
import {
  Wallet,
  RefreshCw,
  Search,
  CheckCircle2,
  Clock,
  XCircle,
  Copy,
  ExternalLink,
  Zap,
  Image as ImageIcon,
  Banknote,
  Loader2,
  Ban,
  LayoutGrid,
  LayoutList,
  Store,
  User,
  Plus,
} from "lucide-react";
import { toast } from "sonner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getCleanBranchName } from "@/components/branch-filter-dropdown";
import { customerStore } from "@/lib/store";
import {
  getAllJobsTopUpListAction,
  checkTopUpPaymentStatusAction,
  cancelPendingBeamTopUpAction,
  type AllJobsTopUpItem,
} from "@/actions/online-payment";

interface AdminAllJobsTopUpTabProps {
  shopLocations: Array<{ id: string; name: string }>;
  selectedBranchIds?: string[];
  allBranchesSelected?: boolean;
  onPendingCountChange?: (count: number) => void;
  onTopUp?: () => void;
}

type StatusFilter = "ALL" | "PENDING" | "COMPLETED" | "CANCELLED";
type ChannelFilter = "ALL" | "BEAM" | "WISE" | "TRANSFER" | "CASH_OTHER";
type DateFilter = "today" | "yesterday" | "7days" | "30days" | "all";
type DisplayMode = "kanban" | "table";

const KANBAN_COLUMNS: Array<{
  status: "PENDING" | "COMPLETED" | "CANCELLED";
  title: string;
  subtitle: string;
  topBorder: string;
  headerBg: string;
  badgeClass: string;
}> = [
  {
    status: "PENDING",
    title: "Pending",
    subtitle: "รอชำระเงิน",
    topBorder: "border-t-4 border-t-amber-400",
    headerBg: "bg-amber-50/70",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-200",
  },
  {
    status: "COMPLETED",
    title: "Completed",
    subtitle: "เติมเครดิตสำเร็จ",
    topBorder: "border-t-4 border-t-emerald-500",
    headerBg: "bg-emerald-50/70",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
  {
    status: "CANCELLED",
    title: "Cancelled",
    subtitle: "ยกเลิกลิงก์แล้ว",
    topBorder: "border-t-4 border-t-slate-400",
    headerBg: "bg-slate-100/80",
    badgeClass: "bg-slate-200 text-slate-700 border-slate-300",
  },
];

export function AdminAllJobsTopUpTab({
  shopLocations,
  selectedBranchIds,
  allBranchesSelected = true,
  onPendingCountChange,
  onTopUp,
}: AdminAllJobsTopUpTabProps) {
  const [items, setItems] = useState<AllJobsTopUpItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [displayMode, setDisplayMode] = useState<DisplayMode>("kanban");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("ALL");
  const [dateFilter, setDateFilter] = useState<DateFilter>("today");
  const [searchTerm, setSearchTerm] = useState("");
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [isCheckingAllPending, setIsCheckingAllPending] = useState(false);
  const [previewSlipUrl, setPreviewSlipUrl] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const inFlightRef = useRef(false);

  const loadTopUps = useCallback(
    async (silent = false) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const res = await getAllJobsTopUpListAction({ limit: 300 });
        if (res.success) {
          setItems(res.items);
          setLastUpdatedAt(new Date());
          onPendingCountChange?.(res.pendingBeamCount);
        } else if (!silent) {
          toast.error(res.error || "Failed to load top-up list (โหลดรายการ Top-Up ไม่สำเร็จ)");
        }
      } catch (err: any) {
        if (!silent) {
          toast.error(err?.message || "Failed to load top-ups");
        }
      } finally {
        inFlightRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onPendingCountChange]
  );

  useEffect(() => {
    void loadTopUps(false);

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const unsub = customerStore.subscribe(() => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void loadTopUps(true);
      }, 400);
    });

    const interval = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void loadTopUps(true);
      }
    }, 30_000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadTopUps(true);
      }
    };
    const handleTopUpUpdated = () => {
      void loadTopUps(true);
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("tls-topup-updated", handleTopUpUpdated);

    return () => {
      unsub();
      if (debounceTimer) clearTimeout(debounceTimer);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("tls-topup-updated", handleTopUpUpdated);
    };
  }, [loadTopUps]);

  // Live background sync for pending Beam Top-Ups (every 12s while visible)
  const itemsRef = useRef<AllJobsTopUpItem[]>([]);
  itemsRef.current = items;
  const autoSyncTopUpInFlightRef = useRef(false);

  useEffect(() => {
    const syncPendingBeamInBackground = async () => {
      if (autoSyncTopUpInFlightRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      const now = Date.now();
      const maxAgeMs = 24 * 60 * 60 * 1000;
      const pendingBeam = itemsRef.current.filter((it) => {
        if (it.status !== "PENDING" || !it.isBeam || !it.paymentLinkId) return false;
        const created = it.createdAt ? new Date(it.createdAt).getTime() : 0;
        return now - created <= maxAgeMs;
      });
      if (pendingBeam.length === 0) return;

      autoSyncTopUpInFlightRef.current = true;
      try {
        let paidCount = 0;
        for (const it of pendingBeam.slice(0, 5)) {
          if (!it.paymentLinkId) continue;
          const res = await checkTopUpPaymentStatusAction(it.paymentLinkId).catch(() => null);
          if (res?.success && res.isPaid) {
            paidCount += 1;
          }
        }
        if (paidCount > 0) {
          toast.success(`🎉 Beam Top-Up Synced: ${paidCount} รายการเติมเงินสำเร็จแล้ว!`);
          await loadTopUps(true);
        }
      } finally {
        autoSyncTopUpInFlightRef.current = false;
      }
    };

    const timer = setInterval(() => {
      void syncPendingBeamInBackground();
    }, 8_000);
    return () => clearInterval(timer);
  }, [loadTopUps]);

  const branchNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of shopLocations) {
      map.set(s.id, getCleanBranchName(s.name));
    }
    return map;
  }, [shopLocations]);

  const branchScopedItems = useMemo(() => {
    if (allBranchesSelected || !selectedBranchIds || selectedBranchIds.length === 0) {
      return items;
    }
    const set = new Set(selectedBranchIds);
    return items.filter((it) => !it.branchId || set.has(it.branchId));
  }, [items, selectedBranchIds, allBranchesSelected]);

  const dateChannelSearchItems = useMemo(() => {
    const now = new Date();
    const yesterday = subDays(now, 1);
    const q = searchTerm.trim().toLowerCase();
    const minDate =
      dateFilter === "7days"
        ? subDays(now, 7)
        : dateFilter === "30days"
          ? subDays(now, 30)
          : null;

    return branchScopedItems.filter((it) => {
      if (channelFilter === "BEAM" && !it.isBeam) return false;
      if (channelFilter === "WISE" && !it.isWise) return false;
      if (channelFilter === "TRANSFER") {
        const lower = it.paymentChannel.toLowerCase();
        if (it.isBeam || it.isWise || (!lower.includes("transfer") && !lower.includes("qr") && !lower.includes("โอน"))) {
          return false;
        }
      }
      if (channelFilter === "CASH_OTHER") {
        const lower = it.paymentChannel.toLowerCase();
        const isTransfer = lower.includes("transfer") || lower.includes("qr") || lower.includes("โอน");
        if (it.isBeam || it.isWise || isTransfer) return false;
      }

      const itemDate = new Date(it.createdAt);
      if (dateFilter === "today") {
        if (!isSameDay(itemDate, now)) return false;
      } else if (dateFilter === "yesterday") {
        if (!isSameDay(itemDate, yesterday)) return false;
      } else if (minDate) {
        if (itemDate < minDate) return false;
      }

      if (q) {
        const branchLabel = it.branchId ? (branchNameMap.get(it.branchId) || "") : "";
        const haystack = [
          it.receiptNo,
          it.customerName,
          it.customerPhone,
          it.customerMemberId,
          it.packageName,
          it.paymentChannel,
          it.createdBy,
          branchLabel,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [branchScopedItems, channelFilter, dateFilter, searchTerm, branchNameMap]);

  const summaryCounts = useMemo(() => {
    let pendingCount = 0;
    let pendingAmount = 0;
    let completedTotal = 0;
    let completedAmount = 0;
    let completedBeam = 0;
    let completedOther = 0;

    for (const it of dateChannelSearchItems) {
      if (it.status === "PENDING") {
        pendingCount += 1;
        pendingAmount += it.paidAmount;
      } else if (it.status === "COMPLETED") {
        completedTotal += 1;
        completedAmount += it.paidAmount;
        if (it.isBeam) completedBeam += 1;
        else completedOther += 1;
      }
    }

    const totalAllPendingBeam = branchScopedItems.filter(
      (it) => it.status === "PENDING" && it.isBeam
    ).length;

    return {
      pendingCount,
      pendingAmount,
      completedTotal,
      completedAmount,
      completedBeam,
      completedOther,
      totalAllPendingBeam,
    };
  }, [dateChannelSearchItems, branchScopedItems]);

  const filteredTableItems = useMemo(() => {
    if (statusFilter === "ALL") return dateChannelSearchItems;
    return dateChannelSearchItems.filter((it) => it.status === statusFilter);
  }, [dateChannelSearchItems, statusFilter]);

  const handleCheckBeamStatus = async (item: AllJobsTopUpItem) => {
    if (!item.paymentLinkId) {
      toast.error("Missing Payment Link ID (ไม่พบ Payment Link ID)");
      return;
    }
    setCheckingId(item.id);
    try {
      const res = await checkTopUpPaymentStatusAction(item.paymentLinkId);
      if (!res.success) {
        toast.error(res.error || "Failed to check Beam status (เช็คสถานะ Beam ไม่สำเร็จ)");
        return;
      }
      if (res.isPaid) {
        toast.success(
          `Paid: ${item.customerName} ฿${(res.paidAmount ?? item.paidAmount).toLocaleString()} (ชำระแล้ว — เติมเครดิตเข้ากระเป๋าเรียบร้อย)`
        );
        await loadTopUps(true);
      } else {
        toast.info(`Still awaiting payment from ${item.customerName} (ยังรอชำระ)`);
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to check Beam status");
    } finally {
      setCheckingId(null);
    }
  };

  const handleCheckAllPendingBeam = async () => {
    const pendingList = branchScopedItems.filter(
      (it) => it.status === "PENDING" && it.isBeam && it.paymentLinkId
    );
    if (pendingList.length === 0) return;

    setIsCheckingAllPending(true);
    let newlyPaid = 0;
    try {
      for (const it of pendingList) {
        if (!it.paymentLinkId) continue;
        const res = await checkTopUpPaymentStatusAction(it.paymentLinkId);
        if (res.success && res.isPaid) {
          newlyPaid += 1;
        }
      }
      await loadTopUps(true);
      if (newlyPaid > 0) {
        toast.success(`Synced ${newlyPaid} newly paid top-up(s) (พบชำระสำเร็จเพิ่ม ${newlyPaid} รายการ)`);
      } else {
        toast.info(`Checked ${pendingList.length} pending link(s) — none paid yet (ยังไม่มีรายการชำระเพิ่ม)`);
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed during batch Beam check");
    } finally {
      setIsCheckingAllPending(false);
    }
  };

  const handleCancelPendingBeam = async (item: AllJobsTopUpItem) => {
    const ok = window.confirm(
      `Cancel pending Beam Top-Up for "${item.customerName}" (฿${item.paidAmount.toLocaleString()})?\n(ยืนยันยกเลิกลิงก์รอชำระ?)`
    );
    if (!ok) return;

    setCancellingId(item.id);
    try {
      const res = await cancelPendingBeamTopUpAction(item.id);
      if (res.success) {
        toast.success("Cancelled pending Beam Top-Up link (ยกเลิกรายการแล้ว)");
        await loadTopUps(true);
      } else {
        toast.error(res.error || "Failed to cancel top-up link");
      }
    } catch (err: any) {
      toast.error(err?.message || "Error cancelling pending Beam top-up");
    } finally {
      setCancellingId(null);
    }
  };

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Payment link copied (คัดลอกลิงก์แล้ว)");
    } catch {
      toast.error("Failed to copy link");
    }
  };

  const renderItemActions = (it: AllJobsTopUpItem) => (
    <div className="inline-flex items-center gap-1.5">
      {it.status === "PENDING" && it.isBeam && (
        <>
          <Button
            type="button"
            size="sm"
            disabled={checkingId === it.id}
            onClick={() => void handleCheckBeamStatus(it)}
            className="h-7 px-2.5 text-[11px] font-bold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white gap-1 cursor-pointer"
            title="Check Beam payment status now (เช็คสถานะการชำระจาก Beam ทันที)"
          >
            {checkingId === it.id ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <RefreshCw size={11} />
            )}
            <span>Check Beam</span>
          </Button>
          {it.paymentUrl && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleCopyUrl(it.paymentUrl!)}
                className="h-7 px-2 text-[11px] font-bold rounded-lg border-slate-200 gap-1 cursor-pointer"
                title="Copy Beam payment link (คัดลอกลิงก์จ่ายเงิน)"
              >
                <Copy size={11} />
              </Button>
              <a
                href={it.paymentUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center h-7 w-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
                title="Open Beam payment page (เปิดหน้าชำระเงิน Beam)"
              >
                <ExternalLink size={11} />
              </a>
            </>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={cancellingId === it.id}
            onClick={() => void handleCancelPendingBeam(it)}
            className="h-7 px-2 text-[11px] font-bold rounded-lg border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
            title="Cancel pending Beam link (ยกเลิกลิงก์ Beam ที่รอชำระ)"
          >
            {cancellingId === it.id ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <XCircle size={11} />
            )}
          </Button>
        </>
      )}
      {it.slipImageUrl && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setPreviewSlipUrl(it.slipImageUrl)}
          className="h-7 px-2.5 text-[11px] font-bold rounded-lg border-slate-200 gap-1 cursor-pointer"
          title="View transfer slip (ดูรูปสลิปโอนเงิน)"
        >
          <ImageIcon size={11} />
          <span>View Slip</span>
        </Button>
      )}
    </div>
  );

  const visibleColumns =
    statusFilter === "ALL"
      ? KANBAN_COLUMNS
      : KANBAN_COLUMNS.filter((c) => c.status === statusFilter);

  return (
    <div className="space-y-4">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setStatusFilter("PENDING");
            setChannelFilter("ALL");
          }}
          className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "PENDING"
              ? "bg-amber-50 border-amber-400 ring-2 ring-amber-200"
              : "bg-white border-slate-200/90 hover:border-amber-300"
          }`}
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-amber-700 uppercase tracking-wide">
                Pending
              </div>
              <div className="text-[10px] text-amber-600/80">รอชำระเงิน</div>
            </div>
            <Clock size={15} className="text-amber-500" />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-slate-900">
              {summaryCounts.pendingCount}
            </span>
            <span className="text-xs font-bold text-amber-700">
              ฿{summaryCounts.pendingAmount.toLocaleString()}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("COMPLETED");
            setChannelFilter("ALL");
          }}
          className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "COMPLETED" && channelFilter === "ALL"
              ? "bg-emerald-50 border-emerald-400 ring-2 ring-emerald-200"
              : "bg-white border-slate-200/90 hover:border-emerald-300"
          }`}
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-emerald-700 uppercase tracking-wide">
                Completed Top-Ups
              </div>
              <div className="text-[10px] text-emerald-600/80">เติมเงินสำเร็จทั้งหมด</div>
            </div>
            <CheckCircle2 size={15} className="text-emerald-600" />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-slate-900">
              {summaryCounts.completedTotal}
            </span>
            <span className="text-xs font-bold text-emerald-700">
              ฿{summaryCounts.completedAmount.toLocaleString()}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("COMPLETED");
            setChannelFilter("BEAM");
          }}
          className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "COMPLETED" && channelFilter === "BEAM"
              ? "bg-indigo-50 border-indigo-400 ring-2 ring-indigo-200"
              : "bg-white border-slate-200/90 hover:border-indigo-300"
          }`}
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-indigo-700 uppercase tracking-wide">
                Beam Paid
              </div>
              <div className="text-[10px] text-indigo-600/80">ชำระผ่าน Beam สำเร็จ</div>
            </div>
            <Zap size={15} className="text-indigo-600" />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-slate-900">
              {summaryCounts.completedBeam}
            </span>
            <span className="text-[11px] font-semibold text-indigo-600">Beam Gateway</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("COMPLETED");
            setChannelFilter("ALL");
          }}
          className="text-left p-3.5 rounded-2xl border bg-white border-slate-200/90 hover:border-slate-300 transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">
                Other Channels
              </div>
              <div className="text-[10px] text-slate-400">โอน / เงินสด / บัตร</div>
            </div>
            <Banknote size={15} className="text-slate-500" />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-black text-slate-900">
              {summaryCounts.completedOther}
            </span>
            <span className="text-[11px] font-semibold text-slate-500">Transfer / Cash / Card</span>
          </div>
        </button>
      </div>

      {/* Filter & Actions Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[220px] sm:max-w-[320px]">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search customer, phone, ref #, staff... (ค้นหาชื่อ/เบอร์/บิล)"
                className="pl-8 pr-7 h-9 text-xs bg-slate-50/80 border-slate-200/80 focus:bg-white rounded-xl"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <XCircle size={13} />
                </button>
              )}
            </div>

            {/* Date Pills (Default: Today) */}
            <div className="inline-flex rounded-xl border border-slate-200/80 bg-slate-100/80 p-0.5 h-9 items-center text-xs">
              {(
                [
                  { id: "today", label: "Today (วันนี้)" },
                  { id: "yesterday", label: "Yesterday (เมื่อวาน)" },
                  { id: "7days", label: "7D" },
                  { id: "30days", label: "30D" },
                  { id: "all", label: "All (ทั้งหมด)" },
                ] as const
              ).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDateFilter(d.id)}
                  className={`px-2.5 h-7.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                    dateFilter === d.id
                      ? "bg-white text-indigo-700 shadow-2xs font-bold"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Kanban / Table Switcher */}
            <div className="inline-flex rounded-xl border border-slate-200/80 bg-slate-100/80 p-0.5 h-9 items-center">
              <button
                type="button"
                onClick={() => setDisplayMode("kanban")}
                className={`flex items-center gap-1 px-2.5 h-7.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                  displayMode === "kanban"
                    ? "bg-white text-indigo-700 shadow-2xs font-bold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <LayoutGrid size={13} />
                <span>Kanban</span>
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode("table")}
                className={`flex items-center gap-1 px-2.5 h-7.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                  displayMode === "table"
                    ? "bg-white text-indigo-700 shadow-2xs font-bold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <LayoutList size={13} />
                <span>Table</span>
              </button>
            </div>

            {summaryCounts.totalAllPendingBeam > 0 && (
              <Button
                type="button"
                size="sm"
                disabled={isCheckingAllPending}
                onClick={handleCheckAllPendingBeam}
                className="h-9 px-3 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5 cursor-pointer"
                title="เช็คสถานะรายการ Beam ที่รอชำระทั้งหมด"
              >
                {isCheckingAllPending ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Zap size={13} />
                )}
                <span>Sync Pending Beam ({summaryCounts.totalAllPendingBeam})</span>
              </Button>
            )}
            <span
              className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-xl border border-emerald-200/90 bg-emerald-50/80 text-emerald-700 text-[11px] font-bold select-none"
              title={
                lastUpdatedAt
                  ? `Auto-updates live & every 30s (อัปเดตล่าสุด ${format(lastUpdatedAt, "HH:mm:ss")})`
                  : "Auto-updates live & every 30s (อัปเดตอัตโนมัติ)"
              }
            >
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>Live • 30s</span>
              {lastUpdatedAt && (
                <span className="hidden sm:inline font-mono text-[10px] text-emerald-600/80">
                  ({format(lastUpdatedAt, "HH:mm:ss")})
                </span>
              )}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void loadTopUps(true)}
              className="h-9 px-3 rounded-xl text-xs font-bold border-slate-200 gap-1.5 cursor-pointer"
              title="รีเฟรชข้อมูลล่าสุด"
            >
              <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
              <span>Refresh</span>
            </Button>
            {onTopUp && (
              <Button
                type="button"
                size="sm"
                onClick={() => onTopUp()}
                className="h-9 px-3.5 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs gap-1.5 cursor-pointer"
                title="สร้างรายการเติมเครดิต (Top-Up Wallet)"
              >
                <Plus size={14} />
                <Wallet size={13} />
                <span>Top-Up (เติมเครดิต)</span>
              </Button>
            )}
          </div>
        </div>

        {/* Status & Channel Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-400 mr-1">Status:</span>
            {(
              [
                { id: "ALL", label: "All (ทั้งหมด)" },
                { id: "PENDING", label: "Pending (รอชำระ)" },
                { id: "COMPLETED", label: "Completed (ชำระแล้ว)" },
                { id: "CANCELLED", label: "Cancelled (ยกเลิก)" },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStatusFilter(s.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                  statusFilter === s.id
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-400 mr-1">Channel:</span>
            {(
              [
                { id: "ALL", label: "All (ทุกช่องทาง)" },
                { id: "BEAM", label: "Beam" },
                { id: "WISE", label: "Wise" },
                { id: "TRANSFER", label: "Transfer / QR (โอน)" },
                { id: "CASH_OTHER", label: "Cash / Other (เงินสด/อื่นๆ)" },
              ] as const
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setChannelFilter(c.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                  channelFilter === c.id
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Content: Kanban Board (Default) or Table */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200/90 bg-white py-14 text-center text-slate-500 text-xs">
          <Loader2 className="w-5 h-5 animate-spin inline mr-2 text-indigo-600" />
          Loading top-up records... (กำลังโหลดรายการ Top-Up)
        </div>
      ) : displayMode === "kanban" ? (
        <div
          className={`grid grid-cols-1 ${
            visibleColumns.length === 1 ? "lg:grid-cols-1" : "lg:grid-cols-3"
          } gap-4 items-start`}
        >
          {visibleColumns.map((col) => {
            const colItems = dateChannelSearchItems.filter((it) => it.status === col.status);
            const colSum = colItems.reduce((acc, it) => acc + it.paidAmount, 0);

            return (
              <div
                key={col.status}
                className={`rounded-2xl border border-slate-200/90 bg-slate-50/70 shadow-2xs flex flex-col overflow-hidden ${col.topBorder}`}
              >
                {/* Column Header */}
                <div className={`px-4 py-3 border-b border-slate-200/80 ${col.headerBg}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                        {col.status === "PENDING" ? (
                          <Clock size={15} className="text-amber-600 shrink-0" />
                        ) : col.status === "COMPLETED" ? (
                          <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                        ) : (
                          <Ban size={15} className="text-slate-500 shrink-0" />
                        )}
                        <span className="truncate">{col.title}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">{col.subtitle}</p>
                    </div>
                    <div className="flex flex-col items-end shrink-0">
                      <Badge
                        variant="outline"
                        className={`text-xs font-black px-2 py-0.5 ${col.badgeClass}`}
                      >
                        {colItems.length}
                      </Badge>
                      <span className="text-[11px] font-extrabold text-slate-700 mt-1">
                        ฿{colSum.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Column Cards */}
                <div className="p-3 space-y-2.5 max-h-[68vh] overflow-y-auto custom-scrollbar">
                  {colItems.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400 bg-white/70 rounded-xl border border-dashed border-slate-200">
                      No items (ไม่มีรายการในช่องนี้)
                    </div>
                  ) : (
                    colItems.map((it) => {
                      const branchLabel = it.branchId
                        ? branchNameMap.get(it.branchId) || it.branchId
                        : "-";
                      return (
                        <div
                          key={it.id}
                          className={`rounded-xl border bg-white p-3 shadow-2xs space-y-2 transition-all hover:shadow-sm ${
                            it.status === "PENDING"
                              ? "border-amber-200/90"
                              : it.status === "CANCELLED"
                                ? "border-slate-200 opacity-75"
                                : "border-slate-200/90"
                          }`}
                        >
                          {/* Top Row: Ref, Time & Channel */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-mono text-[11px] font-bold text-slate-500 truncate">
                                {it.receiptNo}
                              </span>
                              <span className="text-[10.5px] font-mono text-slate-400 shrink-0">
                                • {format(new Date(it.createdAt), "dd/MM HH:mm")}
                              </span>
                            </div>
                            <Badge
                              variant="outline"
                              className={`text-[10px] font-bold shrink-0 ${
                                it.isBeam
                                  ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                  : it.isWise
                                    ? "bg-teal-50 text-teal-700 border-teal-200"
                                    : "bg-slate-50 text-slate-700 border-slate-200"
                              }`}
                            >
                              {it.isBeam && <Zap size={9.5} className="mr-0.5 inline" />}
                              {it.paymentChannel}
                            </Badge>
                          </div>

                          {/* Customer & Amount */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-black text-slate-900 truncate">
                                {it.customerName}
                              </div>
                              <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                                {it.customerPhone && <span>{it.customerPhone}</span>}
                                {it.customerMemberId && (
                                  <span className="font-mono text-[10px] px-1 rounded bg-slate-100 text-slate-700">
                                    #{it.customerMemberId}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="text-sm font-black text-slate-900">
                                ฿{it.paidAmount.toLocaleString()}
                              </div>
                              {it.bonusAmount > 0 && (
                                <div className="text-[10px] font-bold text-emerald-600">
                                  +฿{it.bonusAmount.toLocaleString()} Bonus
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Package & Wallet */}
                          <div className="flex items-center justify-between gap-2 text-[11px] bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100">
                            <span className="font-bold text-slate-700 truncate">
                              {it.packageName}
                            </span>
                            <span className="font-bold text-indigo-700 shrink-0">
                              Wallet: ฿{it.currentWalletBalance.toLocaleString()}
                            </span>
                          </div>

                          {/* Footer: Staff, Branch & Action Buttons */}
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                            <div className="flex items-center gap-2 text-[10.5px] text-slate-500 min-w-0 truncate">
                              <span className="inline-flex items-center gap-1 truncate">
                                <User size={10} className="shrink-0" />
                                <span className="truncate">{it.createdBy}</span>
                              </span>
                              <span className="inline-flex items-center gap-1 truncate">
                                <Store size={10} className="shrink-0" />
                                <span className="truncate">{branchLabel}</span>
                              </span>
                            </div>
                            <div className="shrink-0">{renderItemActions(it)}</div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Table View */
        <div className="rounded-2xl border border-slate-200/90 bg-white shadow-2xs overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50/90 hover:bg-slate-50/90 border-b border-slate-200/80">
                <TableHead className="py-3 pl-4 text-[11px] font-bold uppercase text-slate-500">
                  Date &amp; Time
                </TableHead>
                <TableHead className="py-3 text-[11px] font-bold uppercase text-slate-500">
                  Customer &amp; Wallet
                </TableHead>
                <TableHead className="py-3 text-[11px] font-bold uppercase text-slate-500">
                  Package / Ref #
                </TableHead>
                <TableHead className="py-3 text-[11px] font-bold uppercase text-slate-500">
                  Channel
                </TableHead>
                <TableHead className="py-3 text-right text-[11px] font-bold uppercase text-slate-500">
                  Amount (+Bonus)
                </TableHead>
                <TableHead className="py-3 text-[11px] font-bold uppercase text-slate-500">
                  Status
                </TableHead>
                <TableHead className="py-3 text-[11px] font-bold uppercase text-slate-500">
                  Staff / Branch
                </TableHead>
                <TableHead className="py-3 pr-4 text-right text-[11px] font-bold uppercase text-slate-500">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredTableItems.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-12 text-center text-slate-400 text-xs">
                    <Wallet className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    No top-up records match current filters (ไม่พบรายการตามเงื่อนไขที่เลือก)
                  </TableCell>
                </TableRow>
              ) : (
                filteredTableItems.map((it) => {
                  const branchLabel = it.branchId
                    ? branchNameMap.get(it.branchId) || it.branchId
                    : "-";
                  return (
                    <TableRow key={it.id} className="hover:bg-slate-50/70">
                      <TableCell className="py-3 pl-4 whitespace-nowrap">
                        <div className="text-xs font-bold text-slate-800">
                          {format(new Date(it.createdAt), "dd/MM/yyyy")}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {format(new Date(it.createdAt), "HH:mm")}
                        </div>
                      </TableCell>

                      <TableCell className="py-3">
                        <div className="text-xs font-extrabold text-slate-900">
                          {it.customerName}
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                          {it.customerPhone && <span>{it.customerPhone}</span>}
                          {it.customerMemberId && (
                            <span className="font-mono text-[10px] px-1.5 rounded bg-slate-100 text-slate-700">
                              #{it.customerMemberId}
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] font-bold text-indigo-700 mt-0.5">
                          Wallet Balance: ฿{it.currentWalletBalance.toLocaleString()}
                        </div>
                      </TableCell>

                      <TableCell className="py-3">
                        <div className="text-xs font-bold text-slate-800">
                          {it.packageName}
                        </div>
                        <div className="text-[10.5px] font-mono text-slate-500">
                          {it.receiptNo}
                        </div>
                      </TableCell>

                      <TableCell className="py-3 whitespace-nowrap">
                        <Badge
                          variant="outline"
                          className={`text-[10.5px] font-bold ${
                            it.isBeam
                              ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                              : it.isWise
                                ? "bg-teal-50 text-teal-700 border-teal-200"
                                : "bg-slate-50 text-slate-700 border-slate-200"
                          }`}
                        >
                          {it.isBeam && <Zap size={10} className="mr-1 inline" />}
                          {it.paymentChannel}
                        </Badge>
                      </TableCell>

                      <TableCell className="py-3 text-right whitespace-nowrap">
                        <div className="text-xs font-black text-slate-900">
                          ฿{it.paidAmount.toLocaleString()}
                        </div>
                        {it.bonusAmount > 0 && (
                          <div className="text-[10.5px] font-bold text-emerald-600">
                            +฿{it.bonusAmount.toLocaleString()} Bonus (=฿
                            {it.totalCredit.toLocaleString()})
                          </div>
                        )}
                      </TableCell>

                      <TableCell className="py-3 whitespace-nowrap">
                        {it.status === "PENDING" ? (
                          <Badge className="bg-amber-100 text-amber-800 border border-amber-300 hover:bg-amber-100 text-[10.5px] font-bold gap-1">
                            <Clock size={11} />
                            Pending (รอชำระ)
                          </Badge>
                        ) : it.status === "CANCELLED" ? (
                          <Badge className="bg-slate-100 text-slate-500 border border-slate-300 hover:bg-slate-100 text-[10.5px] font-bold gap-1">
                            <Ban size={11} />
                            Cancelled (ยกเลิก)
                          </Badge>
                        ) : (
                          <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 hover:bg-emerald-100 text-[10.5px] font-bold gap-1">
                            <CheckCircle2 size={11} />
                            Paid (ชำระแล้ว)
                          </Badge>
                        )}
                      </TableCell>

                      <TableCell className="py-3">
                        <div className="text-xs font-semibold text-slate-700 truncate max-w-[140px]">
                          {it.createdBy}
                        </div>
                        <div className="text-[10.5px] text-slate-500 truncate max-w-[140px]">
                          {branchLabel}
                        </div>
                      </TableCell>

                      <TableCell className="py-3 pr-4 text-right whitespace-nowrap">
                        {renderItemActions(it)}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Slip Lightbox */}
      <Dialog
        open={Boolean(previewSlipUrl)}
        onOpenChange={(open) => {
          if (!open) setPreviewSlipUrl(null);
        }}
      >
        <DialogContent className="sm:max-w-lg rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold">
              Top-Up Payment Slip (หลักฐานการโอน)
            </DialogTitle>
          </DialogHeader>
          {previewSlipUrl && (
            <div className="flex justify-center bg-slate-50 rounded-xl p-2 border border-slate-200">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewSlipUrl}
                alt="Top-Up Slip"
                className="max-h-[70vh] w-auto object-contain rounded-lg"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
