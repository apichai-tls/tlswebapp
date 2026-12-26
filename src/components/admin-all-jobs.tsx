"use client";

import React, { useState, useMemo, useEffect, useRef, useSyncExternalStore } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow 
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { CalendarDays, Clock, MapPin, Navigation, Truck, Package, CheckCircle2, Search, Filter, User, Zap, XCircle, Edit2, MoreHorizontal, LayoutList, LayoutGrid, Receipt, Droplets, Wind, Shirt, Banknote, Download, Printer, ArrowUpDown, RefreshCw, Wallet, RotateCcw, CreditCard, Send, AlertCircle, ArrowRight, FileCheck2, FileWarning, Maximize2, Minimize2, Monitor, SlidersHorizontal, ZoomIn, ZoomOut, Columns, Split, Camera, ExternalLink, Copy, MessageCircle, ShieldAlert, Store, History, Lock, Loader2, BarChart3 } from "lucide-react";
import Papa from "papaparse";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { format, differenceInMinutes, isSameDay, subDays } from "date-fns";

import { useRiders } from "@/lib/use-riders";
import { Dialog, DialogContent, DialogTitle, DialogHeader, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/providers/auth-provider";
import { jobStore, shopStore, customerStore, settingsStore, realtimeStore, shiftStore, computeLiveShiftStats, type Job, type JobStatus, type CashierShift } from "@/lib/store";
import { isJobFullyPaid, findMatchingCustomer, formatJobDisplayId, getJobPaymentBreakdown, formatLocationWithRoom, isRewashOrNoChargeJob, getRewashFromJobId, isNoRiderCommissionJob, isSplitDeliveryJob, isSplitDeliveryChildJob, getSplitDeliveryFromJobId, getJobPackingCounts, getJobProcessingBranchId } from "@/lib/utils";
import { getPaymentChannels } from "@/lib/payment-channels";
import { isBeamPaymentChannel } from "@/lib/beam";
import { BranchFilterDropdown, getUserAssignedBranchIds, getCleanBranchName } from "@/components/branch-filter-dropdown";
import { OnlinePaymentDialog } from "@/components/online-payment-dialog";
import { ThermalReceiptDialog, formatJobToReceiptData } from "@/components/thermal-receipt-dialog";
import { A5ReceiptDialog } from "@/components/a5-receipt-dialog";
import { DailySaleDialog } from "@/components/daily-sale-dialog";
import { LaundryChecklistDialog, parseJobChecklist, getStageMeta } from "@/components/admin-laundry-checklist";
import { ClipboardCheck } from "lucide-react";
import { sendDeliveryProofViaLineAction, getLineOaContactsAction, linkLineUserToCustomerAction, syncLineOaFollowersAction } from "@/actions/line";
import type { LineContactRecord } from "@/lib/line";

// Module-level session cache so the 1.8 MB LINE OA followers list is only fetched on demand
// when an admin actually opens the Delivery Photo -> Send via LINE dialog.
let cachedLineOaContacts: LineContactRecord[] | null = null;
let cachedLineTotalFollowersCount = 0;
import { AdminAllJobsTopUpTab } from "@/components/admin-all-jobs-topup-tab";
import { getPendingTopUpCountAction } from "@/actions/online-payment";
import {
  THIRD_PARTY_VENDOR_OPTIONS,
  FILTER_ALL_THIRD_PARTY,
  isThirdPartyRiderId,
  getThirdPartyVendorMeta,
  getThirdPartyDisplayName,
  parseJobThirdPartyInfo,
  getThirdPartySummaryText,
  formatRiderOrVendorName,
} from "@/lib/third-party-vendor";
import { extractTaskHandoverMode } from "@/lib/route-optimizer";

export type KanbanColumnId = "tba" | "pending" | "pickup" | "billing" | "process" | "delivery" | "completed" | "cancel" | "return" | "topup";

const statusConfig: Record<KanbanColumnId, { label: string; className: string; topBorder: string; headerBadge: string }> = {
  tba: { label: "TBA", className: "bg-slate-100 text-slate-600 border-slate-300", topBorder: "border-t-slate-400", headerBadge: "bg-slate-100 text-slate-700" },
  pending: { label: "Pending", className: "bg-amber-50 text-amber-700 border-amber-200", topBorder: "border-t-amber-400", headerBadge: "bg-amber-100/80 text-amber-800" },
  pickup: { label: "Pickup", className: "bg-orange-50 text-orange-700 border-orange-200", topBorder: "border-t-orange-500", headerBadge: "bg-orange-100/80 text-orange-800" },
  billing: { label: "Billing", className: "bg-violet-50 text-violet-700 border-violet-200", topBorder: "border-t-violet-500", headerBadge: "bg-violet-100/80 text-violet-800" },
  process: { label: "Process", className: "bg-blue-50 text-blue-700 border-blue-200", topBorder: "border-t-blue-500", headerBadge: "bg-blue-100/80 text-blue-800" },
  delivery: { label: "Delivery", className: "bg-teal-50 text-teal-700 border-teal-200", topBorder: "border-t-teal-500", headerBadge: "bg-teal-100/80 text-teal-800" },
  completed: { label: "Completed", className: "bg-emerald-50 text-emerald-700 border-emerald-200", topBorder: "border-t-emerald-500", headerBadge: "bg-emerald-100/80 text-emerald-800" },
  cancel: { label: "Cancel", className: "bg-slate-100 text-slate-500 border-slate-300", topBorder: "border-t-slate-400", headerBadge: "bg-slate-200/80 text-slate-600" },
  return: { label: "Return", className: "bg-red-50 text-red-700 border-red-200", topBorder: "border-t-red-500", headerBadge: "bg-red-100 text-red-700" },
  topup: { label: "Top-up", className: "bg-blue-50 text-blue-700 border-blue-200", topBorder: "border-t-blue-400", headerBadge: "bg-blue-100 text-blue-700" },
};

const statusIcon: Record<KanbanColumnId, React.ReactNode> = {
  tba: <Clock size={13} />,
  pending: <Clock size={13} />,
  pickup: <Package size={13} />,
  billing: <Receipt size={13} />,
  process: <Droplets size={13} />,
  delivery: <Truck size={13} />,
  completed: <CheckCircle2 size={13} />,
  cancel: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>,
  return: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6" /></svg>,
  topup: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>,
};

type FilterDate = "today" | "yesterday" | "custom";
type BillingFilterMode = "ALL" | "NO_BILL" | "UNSENT_BILL" | "UNSENT_PHOTO";

const KANBAN_COLUMNS: KanbanColumnId[] = ['tba', 'pending', 'pickup', 'billing', 'process', 'delivery', 'completed', 'cancel'];

function parseUploadedBillPhotoUrls(raw: string | null | undefined): string[] {
  if (!raw || raw === "[]") return [];
  try {
    let parsed = JSON.parse(raw);
    if (typeof parsed === "string") {
      try { parsed = JSON.parse(parsed); } catch { /* ignore */ }
    }
    const urls: string[] = Array.isArray(parsed) ? parsed : [parsed];
    return urls.filter((u): u is string => typeof u === "string" && Boolean(u.trim()) && !u.includes("proforma-") && !u.includes("receipt-"));
  } catch {
    if (typeof raw === "string" && !raw.includes("proforma-") && !raw.includes("receipt-")) return [raw];
    return [];
  }
}

/**
 * Detects if a paid job was settled via Beam at or after 19:00 Thailand time (UTC+7),
 * rolling its settlement date over from `actualPaidDate` (Day D) to `effectivePaidDate` (Day D+1 09:00 BKK).
 */
function getBeamPostCutoffRolloverDates(job: Job): { actualPaidDate: Date; effectivePaidDate: Date } | null {
  if (!job.isPaid && !job.isShopPaid) return null;

  let parsedAdmin: any = null;
  if (job.adminNotesJson) {
    try {
      const p = JSON.parse(job.adminNotesJson);
      if (p && typeof p === "object" && !Array.isArray(p)) {
        parsedAdmin = p;
      }
    } catch {}
  }

  const payments: any[] = Array.isArray(parsedAdmin?.payments) ? parsedAdmin.payments : [];
  if (payments.length > 0) {
    const latestPayment = payments[payments.length - 1];
    if (
      latestPayment &&
      isBeamPaymentChannel(latestPayment.channel || job.paymentChannel) &&
      latestPayment.actualPaidAt
    ) {
      const actualPaidDate = new Date(latestPayment.actualPaidAt);
      const effRaw = latestPayment.timestamp || job.shopPaidAt || job.csoPaidAt;
      const effectivePaidDate = effRaw ? new Date(effRaw) : new Date(NaN);
      if (
        !isNaN(actualPaidDate.getTime()) &&
        !isNaN(effectivePaidDate.getTime()) &&
        effectivePaidDate.getTime() > actualPaidDate.getTime() &&
        !isSameDay(actualPaidDate, effectivePaidDate)
      ) {
        return { actualPaidDate, effectivePaidDate };
      }
    }
    return null;
  }

  if (!isBeamPaymentChannel(job.paymentChannel)) return null;

  if (parsedAdmin?.beamCutoffActualPaidAt) {
    const actualPaidDate = new Date(parsedAdmin.beamCutoffActualPaidAt);
    const effRaw = parsedAdmin.beamCutoffEffectivePaidAt || job.shopPaidAt || job.csoPaidAt;
    const effectivePaidDate = effRaw ? new Date(effRaw) : new Date(NaN);
    if (
      !isNaN(actualPaidDate.getTime()) &&
      !isNaN(effectivePaidDate.getTime()) &&
      effectivePaidDate.getTime() > actualPaidDate.getTime() &&
      !isSameDay(actualPaidDate, effectivePaidDate)
    ) {
      return { actualPaidDate, effectivePaidDate };
    }
  }

  // Fallback for historical manual Beam-paid jobs whose shopPaidAt/csoPaidAt was rolled over to exact 09:00:00.000 BKK (02:00:00.000Z UTC)
  const effRaw = job.shopPaidAt || job.csoPaidAt;
  if (effRaw) {
    const effectivePaidDate = new Date(effRaw);
    if (
      !isNaN(effectivePaidDate.getTime()) &&
      effectivePaidDate.getUTCHours() === 2 &&
      effectivePaidDate.getUTCMinutes() === 0 &&
      effectivePaidDate.getUTCSeconds() === 0 &&
      effectivePaidDate.getUTCMilliseconds() === 0
    ) {
      const actualPaidDate = new Date(effectivePaidDate.getTime() - 12 * 60 * 60 * 1000);
      if (!isSameDay(actualPaidDate, effectivePaidDate)) {
        return { actualPaidDate, effectivePaidDate };
      }
    }
  }

  return null;
}

function isHiddenByBeamCutoffOnSelectedDate(
  job: Job,
  dateFilter: FilterDate,
  today: Date,
  yesterday: Date,
  customRangeStart: Date | null,
  customRangeEnd: Date | null
): boolean {
  const rollover = getBeamPostCutoffRolloverDates(job);
  if (!rollover) return false;
  const { actualPaidDate, effectivePaidDate } = rollover;

  if (dateFilter === "today") {
    return isSameDay(actualPaidDate, today) && !isSameDay(effectivePaidDate, today);
  }
  if (dateFilter === "yesterday") {
    return isSameDay(actualPaidDate, yesterday) && !isSameDay(effectivePaidDate, yesterday);
  }
  if (dateFilter === "custom" && customRangeStart && customRangeEnd) {
    const actualInRange = actualPaidDate >= customRangeStart && actualPaidDate <= customRangeEnd;
    const effectiveInRange = effectivePaidDate >= customRangeStart && effectivePaidDate <= customRangeEnd;
    return actualInRange && !effectiveInRange;
  }
  return false;
}

export interface JobBillingMeta {
  hasBillNo: boolean;
  billNoText: string;
  hasBillPhoto: boolean;
  billPhotoCount: number;
  hasProforma: boolean;
  proformaText: string;
  hasPricedItems: boolean;
  isBillIssued: boolean;
  billIssuedLabel: string;
  isBillSent: boolean;
  billSentAt: string | null;
  billSentBy: string | null;
  kanbanStage: "billing" | "process" | null;
  hasDeliveryPhoto: boolean;
  deliveryPhotoCount: number;
  deliveryPhotoUrls: string[];
  isDeliveryPhotoSent: boolean;
  deliveryPhotoSentAt: string | null;
  deliveryPhotoSentBy: string | null;
  isRiderDelivered: boolean;
  deliveredAt: string | null;
  isLoadedOnVehicle: boolean;
  loadedOnVehicleAt: string | null;
  loadedOnVehicleBy: string | null;
  loadedOnVehiclePhotoUrls: string[];
  contactChannel: "line" | "whatsapp" | "phone" | null;
  customerLineId: string | null;
  customerWhatsappId: string | null;
}

const jobBillingMetaCache = new Map<string, JobBillingMeta>();
export function getJobBillingMeta(job: Job): JobBillingMeta {
  const cacheKey = `${job.id}|${job.billNo || ""}|${job.totalAmount || 0}|${job.fee || 0}|${job.items?.length || 0}|${(job as any).proformaNumber || ""}|${job.remark || ""}|${(job.billImageUrl || "").length}|${(job.deliveryProofImageUrl || "").length}|${job.adminNotesJson || ""}`;
  const cachedMeta = jobBillingMetaCache.get(cacheKey);
  if (cachedMeta) return cachedMeta;
  const billNoText = (job.billNo || "").trim();
  const hasBillNo = billNoText.length > 0;
  const billPhotos = parseUploadedBillPhotoUrls(job.billImageUrl);
  const hasBillPhoto = billPhotos.length > 0;
  const proformaMatch = job.remark?.match(/Proforma:\s*(PR-[^\s|]+)/i);
  const proformaText = ((job as any).proformaNumber || (proformaMatch ? proformaMatch[1] : "") || "").trim();
  const hasProforma = proformaText.length > 0;
  const isSplitDeliv = isSplitDeliveryChildJob(job);
  const isRewash = isRewashOrNoChargeJob(job) && !isSplitDeliv;
  const netLaundryTotal = (job.totalAmount || 0) - (job.fee || 0);
  const hasPricedItems = Boolean(Array.isArray(job.items) && job.items.length > 0 && netLaundryTotal > 0);

  const isBillIssued = isRewash || isSplitDeliv || hasBillNo || hasBillPhoto || hasProforma || hasPricedItems;

  let billIssuedLabel = "No Bill";
  if (isSplitDeliv) {
    billIssuedLabel = "Split Deliv (฿0)";
  } else if (isRewash) {
    billIssuedLabel = "Rewash (฿0)";
  } else if (hasBillNo) {
    billIssuedLabel = `Bill #${billNoText}`;
  } else if (hasProforma) {
    billIssuedLabel = proformaText;
  } else if (hasBillPhoto) {
    billIssuedLabel = `Bill Photo (${billPhotos.length})`;
  } else if (hasPricedItems) {
    billIssuedLabel = "Bill Priced";
  }

  let isBillSent = isRewash || isSplitDeliv;
  let billSentAt: string | null = null;
  let billSentBy: string | null = null;
  let kanbanStage: "billing" | "process" | null = null;
  let isDeliveryPhotoSent = false;
  let deliveryPhotoSentAt: string | null = null;
  let deliveryPhotoSentBy: string | null = null;
  let isRiderDeliveredFlag = false;
  let deliveredAt: string | null = null;
  let isLoadedOnVehicle = false;
  let loadedOnVehicleAt: string | null = null;
  let loadedOnVehicleBy: string | null = null;
  let loadedOnVehiclePhotoUrls: string[] = [];
  let contactChannel: "line" | "whatsapp" | "phone" | null = null;
  let customerLineId: string | null = null;
  let customerWhatsappId: string | null = null;

  let deliveryPhotoUrls: string[] = [];
  if (job.deliveryProofImageUrl && job.deliveryProofImageUrl !== "[]") {
    try {
      let parsedUrls = JSON.parse(job.deliveryProofImageUrl);
      if (typeof parsedUrls === "string") {
        try { parsedUrls = JSON.parse(parsedUrls); } catch {}
      }
      const urls = Array.isArray(parsedUrls) ? parsedUrls : [parsedUrls];
      const billPhotoSet = new Set(billPhotos.map((b) => b.trim()));
      deliveryPhotoUrls = urls.filter((u): u is string => {
        if (typeof u !== "string" || !u.trim()) return false;
        const lower = u.trim().toLowerCase();
        if (
          lower.includes("/bills/") ||
          lower.includes("/bills-") ||
          lower.includes("subtype=bills") ||
          lower.includes("proforma-") ||
          lower.includes("receipt-") ||
          billPhotoSet.has(u.trim())
        ) {
          return false;
        }
        return true;
      });
    } catch {
      if (typeof job.deliveryProofImageUrl === "string" && job.deliveryProofImageUrl.trim()) {
        const lower = job.deliveryProofImageUrl.trim().toLowerCase();
        if (
          !lower.includes("/bills/") &&
          !lower.includes("/bills-") &&
          !lower.includes("proforma-") &&
          !lower.includes("receipt-")
        ) {
          deliveryPhotoUrls = [job.deliveryProofImageUrl.trim()];
        }
      }
    }
  }

  if (job.adminNotesJson) {
    try {
      const parsed = JSON.parse(job.adminNotesJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (typeof parsed.isBillSent === "boolean") {
          isBillSent = parsed.isBillSent;
          billSentAt = parsed.billSentAt || null;
          billSentBy = parsed.billSentBy || null;
        }
        if (typeof parsed.isDeliveryPhotoSent === "boolean") {
          isDeliveryPhotoSent = parsed.isDeliveryPhotoSent;
          deliveryPhotoSentAt = parsed.deliveryPhotoSentAt || null;
          deliveryPhotoSentBy = parsed.deliveryPhotoSentBy || null;
        }
        if (parsed.isRiderDelivered === true || parsed.kanbanStage === "delivered" || Boolean(parsed.deliveredAt)) {
          isRiderDeliveredFlag = true;
          deliveredAt = parsed.deliveredAt || null;
        }
        if (parsed.deliveryLoadedOnVehicleAt || (Array.isArray(parsed.deliveryLoadedImageUrls) && parsed.deliveryLoadedImageUrls.length > 0)) {
          isLoadedOnVehicle = true;
          loadedOnVehicleAt = parsed.deliveryLoadedOnVehicleAt || null;
          loadedOnVehicleBy = parsed.deliveryLoadedByRiderName || null;
          loadedOnVehiclePhotoUrls = Array.isArray(parsed.deliveryLoadedImageUrls) ? parsed.deliveryLoadedImageUrls : [];
        }
        if (parsed.kanbanStage === "billing" || parsed.kanbanStage === "process") {
          kanbanStage = parsed.kanbanStage;
        }
        if (parsed.contactChannel === "line" || parsed.contactChannel === "whatsapp" || parsed.contactChannel === "phone") {
          contactChannel = parsed.contactChannel;
        }
        if (typeof parsed.customerLineId === "string" && parsed.customerLineId.trim()) {
          customerLineId = parsed.customerLineId.trim();
        }
        if (typeof parsed.customerWhatsappId === "string" && parsed.customerWhatsappId.trim()) {
          customerWhatsappId = parsed.customerWhatsappId.trim();
        }
      }
    } catch {
      // ignore malformed JSON
    }
  }

  if (!contactChannel && job.remark) {
    if (/Channel:\s*LINE/i.test(job.remark)) contactChannel = "line";
    else if (/Channel:\s*(?:WhatsApp|WA)/i.test(job.remark)) contactChannel = "whatsapp";
  }

  const resultMeta: JobBillingMeta = {
    hasBillNo,
    billNoText,
    hasBillPhoto,
    billPhotoCount: billPhotos.length,
    hasProforma,
    proformaText,
    hasPricedItems,
    isBillIssued,
    billIssuedLabel,
    isBillSent,
    billSentAt,
    billSentBy,
    kanbanStage,
    hasDeliveryPhoto: deliveryPhotoUrls.length > 0,
    deliveryPhotoCount: deliveryPhotoUrls.length,
    deliveryPhotoUrls,
    isDeliveryPhotoSent,
    deliveryPhotoSentAt,
    deliveryPhotoSentBy,
    isRiderDelivered: deliveryPhotoUrls.length > 0 || isRiderDeliveredFlag || job.legs?.deliveryOutbound?.status === "completed" || job.status === "completed",
    deliveredAt: deliveredAt || (job.legs?.deliveryOutbound?.completedAt ? String(job.legs.deliveryOutbound.completedAt) : null) || (job.completedAt ? String(job.completedAt) : null),
    isLoadedOnVehicle,
    loadedOnVehicleAt,
    loadedOnVehicleBy,
    loadedOnVehiclePhotoUrls,
    contactChannel,
    customerLineId,
    customerWhatsappId,
  };
  if (jobBillingMetaCache.size > 4000) jobBillingMetaCache.clear();
  jobBillingMetaCache.set(cacheKey, resultMeta);
  return resultMeta;
}

export function getCustomerContactChannels(
  job: Job,
  matchedCustomer?: {
    lineId?: string | null;
    whatsappId?: string | null;
    isWhatsapp?: boolean | null;
    isSecondaryWhatsapp?: boolean | null;
  } | null,
  bMeta?: JobBillingMeta
): {
  primary: "line" | "whatsapp" | "phone" | null;
  hasLine: boolean;
  hasWhatsApp: boolean;
} {
  const explicit = bMeta?.contactChannel || null;
  const hasLine = Boolean(
    explicit === "line" ||
      (bMeta?.customerLineId && bMeta.customerLineId.trim()) ||
      (matchedCustomer?.lineId && matchedCustomer.lineId.trim()) ||
      (job.customerPhone && /^LINE:/i.test(job.customerPhone.trim()))
  );
  const hasWhatsApp = Boolean(
    explicit === "whatsapp" ||
      (bMeta?.customerWhatsappId && bMeta.customerWhatsappId.trim()) ||
      matchedCustomer?.isWhatsapp ||
      matchedCustomer?.isSecondaryWhatsapp ||
      (matchedCustomer?.whatsappId && matchedCustomer.whatsappId.trim()) ||
      (job.customerPhone && /^WA:/i.test(job.customerPhone.trim()))
  );

  const primary =
    explicit ||
    (hasLine ? "line" : hasWhatsApp ? "whatsapp" : null);

  return { primary, hasLine, hasWhatsApp };
}

export function getJobKanbanColumn(job: Job): KanbanColumnId {
  if (job.status !== "billing") {
    return job.status as KanbanColumnId;
  }
  const meta = getJobBillingMeta(job);
  if (meta.kanbanStage === "process") return "process";
  if (meta.kanbanStage === "billing") return "billing";
  if (false && job.subStatus && ["wash", "dry", "iron", "ready", "process"].includes(job.subStatus || "")) {
    return "process";
  }
  return "billing";
}

export function getBranchShortName(nameOrShop?: string | { name?: string } | null): string {
  if (!nameOrShop) return "";
  const name = typeof nameOrShop === "string" ? nameOrShop : (nameOrShop.name || "");
  if (!name) return "";

  const lower = name.toLowerCase();
  if (lower.includes("15 sukhumvit") || lower.includes("sukhumvit 15")) {
    return "15 Sukhumvit";
  }
  if (lower.includes("phattanakarn") || lower.includes("pattanakarn")) {
    return "Phattanakarn";
  }
  if (lower.includes("pattaya")) {
    return "Pattaya";
  }

  // If inside parentheses e.g. "That Laundry Shop (Asoke)"
  const match = name.match(/\((.*?)\)/);
  if (match && match[1]?.trim()) {
    return match[1].trim();
  }

  // Fallback: strip common prefix
  const cleaned = name.replace(/^(That Laundry Shop|TLS)\s*[-:—–]?\s*/i, '').trim();
  return cleaned || name;
}

export function isRiderDeliveryJob(job: Job): boolean {
  if (["cancel", "topup", "return"].includes(job.status)) return false;
  const isWalkIn =
    (job.type as string) === "in_store" ||
    (job.source === "pos" && (job.type as string) !== "delivery" && (job.type as string) !== "full_service");
  if (isWalkIn && !job.deliveryRiderId && !job.deliveryProofImageUrl) return false;
  if (job.dropoffLocation === "Customer Pickup at Shop" && !job.deliveryRiderId && !job.deliveryProofImageUrl) return false;
  return true;
}

export function isRiderDeliveryCompletedJob(job: Job): boolean {
  if (!isRiderDeliveryJob(job)) return false;
  if (job.status === "completed") return true;
  if (job.status === "delivery") {
    const meta = getJobBillingMeta(job);
    return meta.hasDeliveryPhoto || meta.isRiderDelivered;
  }
  return false;
}

function isLegacyCompletedOnly_unused(job: Job): boolean {
  if (job.status !== "completed") return false;
  const isWalkIn =
    (job.type as string) === "in_store" ||
    (job.source === "pos" && (job.type as string) !== "delivery" && (job.type as string) !== "full_service");
  if (isWalkIn && !job.deliveryRiderId && !job.deliveryProofImageUrl) return false;
  if (job.dropoffLocation === "Customer Pickup at Shop" && !job.deliveryRiderId && !job.deliveryProofImageUrl) return false;
  return true;
}

export function isRiderCashDeliveryJob(job: Job): boolean {
  if (job.status === "cancel" || job.status === "topup") return false;
  // 1. Must have a rider assigned for delivery
  const hasDeliveryRider = Boolean(job.deliveryRiderId || (!job.pickupRiderId && job.riderId));
  if (!hasDeliveryRider) return false;

  // 2. Must be Cash / COD payment channel
  const breakdown = getJobPaymentBreakdown(job);
  const isCash = job.paymentChannel === "Cash / COD" || 
                 (job.paymentMethod || "").toLowerCase() === "cash" ||
                 breakdown.channels.some(c => c.toUpperCase() === "CASH" || c.toUpperCase() === "CASH / COD");
  if (!isCash) return false;

  return true;
}

export const AdminAllJobs = React.memo(function AdminAllJobs({ 
  jobs, 
  onEditJob, 
  onCreateJob,
  onTopUp,
  onSplitDelivery,
  savingJobIds,
  isEditJobDialogOpen,
}: { 
  jobs: Job[], 
  onEditJob?: (job: Job) => void, 
  onCreateJob?: () => void,
  onTopUp?: () => void,
  onSplitDelivery?: (job: Job) => void,
  savingJobIds?: Set<string>,
  isEditJobDialogOpen?: boolean,
}) {
  const riders = useRiders();
  const systemSettings = useSyncExternalStore(settingsStore.subscribe, settingsStore.getSnapshot, settingsStore.getSnapshot);
  const realtimeState = useSyncExternalStore(realtimeStore.subscribe, realtimeStore.getSnapshot, realtimeStore.getSnapshot);
  const [quickChecklistJobId, setQuickChecklistJobId] = useState<string | null>(null);
  const quickChecklistJob = useMemo(
    () => (quickChecklistJobId ? jobs.find((j) => j.id === quickChecklistJobId) || null : null),
    [jobs, quickChecklistJobId]
  );
  const [viewMode, setViewMode] = useState<"list" | "kanban" | "topup">("kanban");
  const [pendingBeamTopUpCount, setPendingBeamTopUpCount] = useState<number>(0);
  // Screen Layout Fit & Zoom scaling for different device screens
  const [screenFit, setScreenFit] = useState<"fit" | "standard">("fit");
  const [zoomLevel, setZoomLevel] = useState<number>(100);

  // Initialize and persist screen layout preferences from localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedFit = localStorage.getItem("tls_kanban_screen_fit");
      if (savedFit === "fit" || savedFit === "standard") {
        setScreenFit(savedFit);
      } else {
        // Auto-detect screen: if < 1920px width, default to "fit" so all columns fit without scrolling
        setScreenFit(window.innerWidth < 2560 ? "fit" : "standard");
      }
      const savedZoom = localStorage.getItem("tls_kanban_zoom") || localStorage.getItem("tls_global_zoom");
      if (savedZoom) {
        const parsed = parseInt(savedZoom, 10);
        if (!isNaN(parsed) && parsed >= 70 && parsed <= 125) {
          setZoomLevel(parsed);
        }
      }

      const handleSync = (e: any) => {
        if (e.detail?.fit) setScreenFit(e.detail.fit);
        if (typeof e.detail?.zoom === 'number') setZoomLevel(e.detail.zoom);
      };
      window.addEventListener("tls-screen-fit-changed", handleSync);
      return () => window.removeEventListener("tls-screen-fit-changed", handleSync);
    }
  }, []);
  const [searchTerm, setSearchTerm] = useState("");
  const deferredSearchTerm = React.useDeferredValue(searchTerm);
  const [dateFilter, setDateFilter] = useState<FilterDate>("today");
  const [statusFilter, setStatusFilter] = useState<KanbanColumnId | "all">("all");
  const [billingFilterMode, setBillingFilterMode] = useState<BillingFilterMode>("ALL");
  const [selectedBrand, setSelectedBrand] = useState<"ALL" | "that_laundry_shop" | "noname_laundry">("ALL");
  const [paymentChannelFilter, setPaymentChannelFilter] = useState<string>("ALL");
  const [csoPaidFilter, setCsoPaidFilter] = useState<"ALL" | "PAID" | "UNPAID" | "SHOP_UNPAID" | "CSO_PAID_SHOP_UNPAID" | "POS_SHOP_UNPAID" | "RIDER_CASH">("ALL");
  const [expressFilter, setExpressFilter] = useState<"ALL" | "EXP50" | "EXP100">("ALL");
  const [isAfterSixPm, setIsAfterSixPm] = useState<boolean>(() => new Date().getHours() >= 18);

  useEffect(() => {
    const checkClock = () => {
      const after = new Date().getHours() >= 18;
      setIsAfterSixPm((prev) => (prev === after ? prev : after));
    };
    checkClock();
    const timer = setInterval(checkClock, 30000);
    return () => clearInterval(timer);
  }, []);
  const [selectedRiderId, setSelectedRiderId] = useState<string>("ALL");
  const [startDate, setStartDate] = useState<string>(format(new Date(), "yyyy-MM-dd"));
  const [endDate, setEndDate] = useState<string>(format(new Date(), "yyyy-MM-dd"));
  
  const [cancellingJob, setCancellingJob] = useState<Job | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [onlinePaymentJob, setOnlinePaymentJob] = useState<Job | null>(null);
  const [receiptJob, setReceiptJob] = useState<Job | null>(null);
  const [showReceipt, setShowReceipt] = useState(false);
  const [showDailySale, setShowDailySale] = useState(false);
  const reopenDailySaleAfterEditRef = useRef(false);
  const prevEditJobDialogOpenRef = useRef(Boolean(isEditJobDialogOpen));

  useEffect(() => {
    const wasOpen = prevEditJobDialogOpenRef.current;
    prevEditJobDialogOpenRef.current = Boolean(isEditJobDialogOpen);
    if (wasOpen && !isEditJobDialogOpen && reopenDailySaleAfterEditRef.current) {
      reopenDailySaleAfterEditRef.current = false;
      setShowDailySale(true);
    }
  }, [isEditJobDialogOpen]);

  useEffect(() => {
    if (showDailySale) {
      reopenDailySaleAfterEditRef.current = false;
    }
  }, [showDailySale]);
  const [deliveryPhotoPreviewJobId, setDeliveryPhotoPreviewJobId] = useState<string | null>(null);
  const deliveryPhotoPreviewJob = useMemo(
    () => (deliveryPhotoPreviewJobId ? jobs.find((j) => j.id === deliveryPhotoPreviewJobId) || null : null),
    [deliveryPhotoPreviewJobId, jobs]
  );
  const [isSendingLineProof, setIsSendingLineProof] = useState(false);
  const [isSyncingLineFollowers, setIsSyncingLineFollowers] = useState(false);
  const [lineTotalFollowersCount, setLineTotalFollowersCount] = useState<number>(() => cachedLineTotalFollowersCount);
  const [isCopyingPhoto, setIsCopyingPhoto] = useState(false);
  const [lineOaContacts, setLineOaContacts] = useState<LineContactRecord[]>(() => cachedLineOaContacts || []);
  const [selectedLineUserId, setSelectedLineUserId] = useState<string>("");
  const [lineContactSearch, setLineContactSearch] = useState<string>("");

  // Lazy-load @thatlaundryshop LINE OA followers ONLY when the Delivery Photo dialog is opened
  // (avoids downloading ~1.8 MB on every AdminAllJobs mount).
  useEffect(() => {
    if (!deliveryPhotoPreviewJobId) return;
    if (cachedLineOaContacts && cachedLineOaContacts.length > 0 && !isSyncingLineFollowers) {
      if (lineOaContacts.length === 0) {
        setLineOaContacts(cachedLineOaContacts);
        setLineTotalFollowersCount(cachedLineTotalFollowersCount);
      }
      return;
    }

    let isCancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    const fetchAndAutoSyncFollowers = async () => {
      try {
        const res = await getLineOaContactsAction();
        if (isCancelled) return;
        if (res.success) {
          const contacts = res.contacts || [];
          cachedLineOaContacts = contacts;
          setLineOaContacts(contacts);
          if (res.totalFollowersCount) {
            cachedLineTotalFollowersCount = res.totalFollowersCount;
            setLineTotalFollowersCount(res.totalFollowersCount);
          }
          const stillSyncing = Boolean(res.isAutoSyncing || (res.remainingUnsyncedCount ?? 0) > 0);
          setIsSyncingLineFollowers(stillSyncing);
          if (stillSyncing) {
            pollTimer = setTimeout(fetchAndAutoSyncFollowers, 3000);
          }
        }
      } catch {
        // silent
      }
    };

    fetchAndAutoSyncFollowers();

    return () => {
      isCancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [deliveryPhotoPreviewJobId]);

  useEffect(() => {
    setSelectedLineUserId("");
    setLineContactSearch("");
  }, [deliveryPhotoPreviewJobId]);

  useEffect(() => {
    const refreshBadgeCount = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      getPendingTopUpCountAction()
        .then((res) => {
          if (res.success) setPendingBeamTopUpCount(res.count);
        })
        .catch(() => {});
    };

    refreshBadgeCount();

    const interval = setInterval(() => {
      if (viewMode !== "topup") refreshBadgeCount();
    }, 60_000);

    return () => {
      clearInterval(interval);
    };
  }, [viewMode]);
  
  const [reopenDialog, setReopenDialog] = useState<{
    isOpen: boolean;
    jobId: string;
    targetStatus: string;
    reason: string;
  }>({
    isOpen: false,
    jobId: "",
    targetStatus: "",
    reason: "",
  });
  
  const [jobSourceFilter, setJobSourceFilter] = useState<"ALL" | "ONLINE" | "POS">("ALL");
  const [showCompleted, setShowCompleted] = useState(false);
  const [showCancelled, setShowCancelled] = useState(true);
  const [stuckOnly, setStuckOnly] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [paymentSort, setPaymentSort] = useState<'asc' | 'desc' | null>(null);
  const [selectedBranchIds, setSelectedBranchIds] = useState<string[]>([]);
  const isInitialBranchSetRef = useRef(false);
  const prevUserIdRef = useRef<string | undefined>(undefined);
  const [activeKanbanColumn, setActiveKanbanColumn] = useState<KanbanColumnId>("billing");
  
  const { user, isLoading: isAuthLoading, isSimulating, workingBranchId } = useAuth();
  const isCSO = user?.role === 'cso' || Boolean(user?.permissions?.includes('cso'));
  const isAdmin = user?.role === 'admin' || Boolean(user?.permissions?.includes('admin'));
  const isBranchManager = user?.role === 'manager' || Boolean(user?.permissions?.includes('manager') || user?.permissions?.includes('branch_manager'));
  const isCsoOrAdmin = isCSO || isAdmin;
  const canAdvanceBilling = isAdmin || isCSO || isBranchManager;
  const canManageJobs = Boolean(
    user?.role === 'admin' ||
    isCSO ||
    user?.permissions?.includes('jobs') ||
    user?.permissions?.includes('dashboard')
  );
  const shopLocations = useSyncExternalStore(shopStore.subscribe, shopStore.getSnapshot, shopStore.getSnapshot);
  const customers = useSyncExternalStore(customerStore.subscribe, customerStore.getSnapshot, customerStore.getSnapshot);
  const { activeShift, branchActiveShift, allOpenShifts, hasLoaded: hasLoadedShift } = useSyncExternalStore(
    shiftStore.subscribe,
    shiftStore.getSnapshot,
    shiftStore.getSnapshot
  );

  // Shift UI & Modal States for All Jobs
  const [shiftOnlyFilter, setShiftOnlyFilter] = useState(false);
  const [shiftSpectatorBypass, setShiftSpectatorBypass] = useState(false);
  const [isOpenShiftModalOpen, setIsOpenShiftModalOpen] = useState(false);
  const [isCloseShiftModalOpen, setIsCloseShiftModalOpen] = useState(false);
  const [shiftModalBranchId, setShiftModalBranchId] = useState<string>("");
  const [startingCashInput, setStartingCashInput] = useState<string>("");
  const [openShiftNotesInput, setOpenShiftNotesInput] = useState<string>("");
  const [actualCashInput, setActualCashInput] = useState<string>("");
  const [closeShiftNotesInput, setCloseShiftNotesInput] = useState<string>("");
  const [isShiftSubmitting, setIsShiftSubmitting] = useState(false);

  const buildUpdatedAdminNotesJson = (
    job: Job,
    patch: Record<string, any>,
    logText?: string
  ): string => {
    let baseObj: Record<string, any> = {};
    let notes: any[] = [];
    let payments: any[] = [];

    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          baseObj = { ...parsed };
          notes = Array.isArray(parsed.notes) ? [...parsed.notes] : [];
          payments = Array.isArray(parsed.payments) ? [...parsed.payments] : [];
        } else if (Array.isArray(parsed)) {
          notes = [...parsed];
        }
      } catch {
        notes = [];
      }
    }

    if (logText) {
      notes.push({
        id: Math.random().toString(36).substring(2, 9),
        userId: user?.id || "unknown",
        userName: (user as any)?.name || user?.email || "Staff",
        text: logText,
        imageUrls: [],
        timestamp: new Date().toISOString(),
      });
    }

    const finalObj: Record<string, any> = {
      ...baseObj,
      ...patch,
      notes,
    };
    if (!("payments" in patch) && (payments.length > 0 || Array.isArray(baseObj.payments))) {
      finalObj.payments = payments;
    }
    return JSON.stringify(finalObj);
  };

  const handleToggleBillSent = async (job: Job, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!isCsoOrAdmin) {
      toast.error("Only CSO and Admin positions can update Bill Sent status");
      return;
    }
    const meta = getJobBillingMeta(job);
    const nextSent = !meta.isBillSent;
    const staffName = (user as any)?.name || user?.email || "Staff";
    const nowIso = new Date().toISOString();

    try {
      const updatedAdminNotesJson = buildUpdatedAdminNotesJson(
        job,
        {
          isBillSent: nextSent,
          billSentAt: nextSent ? nowIso : null,
          billSentBy: nextSent ? staffName : null,
        },
        nextSent
          ? `Bill sent to customer by ${staffName}`
          : `Bill sent status unmarked by ${staffName}`
      );
      const actorDetails = user ? { actorId: user.id, actorName: staffName, actorRole: user.role } : undefined;
      await jobStore.updateJobDetails(
        job.id,
        { adminNotesJson: updatedAdminNotesJson },
        actorDetails
      );
      toast.success(
        nextSent
          ? `Order #${formatJobDisplayId(job.id)}: Marked as Bill Sent to Customer`
          : `Order #${formatJobDisplayId(job.id)}: Marked as Bill Not Sent`
      );
    } catch (err: any) {
      toast.error(err.message || "Failed to update bill sent status");
    }
  };

  const handleToggleDeliveryPhotoSent = async (job: Job, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!canManageJobs) {
      toast.error("You do not have permission to update Delivery Photo Sent status");
      return;
    }
    const meta = getJobBillingMeta(job);
    const nextSent = !meta.isDeliveryPhotoSent;
    const staffName = (user as any)?.name || user?.email || "Staff";
    const nowIso = new Date().toISOString();

    try {
      const updatedAdminNotesJson = buildUpdatedAdminNotesJson(
        job,
        {
          isDeliveryPhotoSent: nextSent,
          deliveryPhotoSentAt: nextSent ? nowIso : null,
          deliveryPhotoSentBy: nextSent ? staffName : null,
        },
        nextSent
          ? `Delivery photo sent to customer by ${staffName}`
          : `Delivery photo sent status unmarked by ${staffName}`
      );
      const actorDetails = user ? { actorId: user.id, actorName: staffName, actorRole: user.role } : undefined;
      await jobStore.updateJobDetails(
        job.id,
        { adminNotesJson: updatedAdminNotesJson },
        actorDetails
      );
      toast.success(
        nextSent
          ? `Order #${formatJobDisplayId(job.id)}: Marked as Delivery Photo Sent to Customer`
          : `Order #${formatJobDisplayId(job.id)}: Marked as Delivery Photo Not Sent`
      );
    } catch (err: any) {
      toast.error(err.message || "Failed to update delivery photo sent status");
    }
  };

  const handleMoveJobToColumn = async (job: Job, targetCol: KanbanColumnId) => {
    const currentCol = getJobKanbanColumn(job);
    if (currentCol === targetCol) return;

    // Billing stage transition guard:
    // Orders in Billing stage can ONLY be moved to the next stage (process, delivery, completed, etc.)
    // by employees in CSO, ADMIN, or Branch Manager positions, AND ONLY IF the bill has been marked as Sent to Customer.
    const isAdvancingFromDelivery = currentCol === "delivery" && targetCol === "completed" && isRiderDeliveryJob(job);
    if (isAdvancingFromDelivery) {
      const bMeta = getJobBillingMeta(job);
      if (!bMeta.isDeliveryPhotoSent) {
        toast.error("Cannot complete order yet: Please send delivery photo & mark 'Customer Notified / Photo Sent ✓' first");
        return;
      }
    }

    const isAdvancingFromBilling = currentCol === "billing" && !["cancel", "tba", "pending", "pickup"].includes(targetCol);
    if (isAdvancingFromBilling) {
      if (!canAdvanceBilling) {
        toast.error("Orders in Billing stage can only be moved to the next stage by CSO, Admin, or Branch Managers");
        return;
      }
      const bMeta = getJobBillingMeta(job);
      if (!bMeta.isBillSent) {
        toast.error("Cannot move to next stage: Bill must be marked as Sent to Customer first (Bill Sent ✓)");
        return;
      }
    }

    if (targetCol === "cancel") {
      setCancellingJob(job);
      setCancelReason("");
      return;
    }

    if (job.status === "completed") {
      setReopenDialog({
        isOpen: true,
        jobId: job.id,
        targetStatus: targetCol,
        reason: "",
      });
      return;
    }

    const actorDetails = user ? { actorId: user.id, actorName: user.name || user.email, actorRole: user.role } : undefined;
    const updates: any = {};

    if (targetCol === "billing") {
      updates.status = "billing";
      updates.subStatus = "billing";
      updates.adminNotesJson = buildUpdatedAdminNotesJson(job, { kanbanStage: "billing" });
    } else if (targetCol === "process") {
      updates.status = "billing";
      updates.subStatus = (job.subStatus && ["wash", "dry", "iron", "ready"].includes(job.subStatus))
        ? job.subStatus
        : "wash";
      updates.adminNotesJson = buildUpdatedAdminNotesJson(job, { kanbanStage: "process" });
    } else {
      updates.status = targetCol as JobStatus;
      if (targetCol === "completed") {
        updates.completedAt = job.completedAt || new Date().toISOString();
        updates.adminNotesJson = buildUpdatedAdminNotesJson(job, { kanbanStage: "completed" }, "Order officially completed after customer notification");
      }
      if (["tba", "pending", "pickup"].includes(targetCol)) {
        updates.subStatus = null;
        updates.adminNotesJson = buildUpdatedAdminNotesJson(job, { kanbanStage: null });
      }
    }

    await jobStore.updateJobDetails(job.id, updates, actorDetails);
    toast.success(`Order #${formatJobDisplayId(job.id)} moved to ${statusConfig[targetCol]?.label || targetCol}`);
  };

  const handleCollectRiderCash = async (job: Job, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!isBranchManager) {
      toast.error("เฉพาะผู้จัดการหน้าร้าน (Branch Manager) เท่านั้นที่สามารถกดรับชำระเงินได้");
      return;
    }
    if (job.status === "cancel" || (job.status as string) === "cancelled") {
      toast.error("งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้");
      return;
    }

    const jobBranch = shopLocations.find(s => s.id === job.branchId);
    const jobBranchShift = getOpenShiftForBranch(job.branchId);
    if (jobBranch?.isPosEnabled) {
      if (jobBranchShift?.openedAt) {
        const openedDate = new Date(jobBranchShift.openedAt);
        const now = new Date();
        const isPrevDay =
          openedDate.getFullYear() !== now.getFullYear() ||
          openedDate.getMonth() !== now.getMonth() ||
          openedDate.getDate() !== now.getDate();
        if (isPrevDay) {
          toast.error(`สาขา ${getBranchShortName(jobBranch.name)} มีกะค้างของวันที่ ${format(openedDate, "dd/MM/yyyy")} กรุณาปิดกะเก่าก่อนรับเงินสด`);
          setShiftModalBranchId(jobBranch.id);
          setActualCashInput("");
          setCloseShiftNotesInput("");
          setIsCloseShiftModalOpen(true);
          return;
        }
      }
      if (!jobBranchShift) {
        toast.error(`สาขา ${getBranchShortName(jobBranch.name)} ยังไม่ได้เปิดกะลิ้นชักเงินสดของวันนี้ กรุณาเปิดกะก่อนรับเงินสดจากไรเดอร์`);
        setShiftModalBranchId(jobBranch.id);
        setStartingCashInput("");
        setOpenShiftNotesInput("");
        setIsOpenShiftModalOpen(true);
        return;
      }
    }

    const staffName = (user as any)?.name || user?.email || "Staff";
    const actorDetails = user ? { actorId: user.id, actorName: staffName, actorRole: user.role } : undefined;
    const deliveryRider = riders.find(r => r.id === (job.deliveryRiderId || job.riderId));
    const riderLabel = deliveryRider?.nickname || deliveryRider?.name || "Rider";
    const amountVal = Number(job.totalAmount) || 0;
    const amountFmt = amountVal.toLocaleString();
    const targetShiftId = (jobBranch?.isPosEnabled && jobBranchShift?.id) ? jobBranchShift.id : ((job as any).shiftId || null);

    try {
      let existingPayments: any[] = [];
      if (job.adminNotesJson) {
        try {
          const parsed = JSON.parse(job.adminNotesJson);
          if (parsed && Array.isArray(parsed.payments)) {
            existingPayments = [...parsed.payments];
          }
        } catch {}
      }
      const alreadyPaidSum = existingPayments.reduce((s, p) => s + (Number(p?.amount) || 0), 0);
      const remainingCash = Math.max(0, Math.round((amountVal - alreadyPaidSum) * 100) / 100);
      if (remainingCash > 0) {
        existingPayments.push({
          id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `pay-${Date.now()}`,
          amount: remainingCash,
          method: "cash",
          channel: job.paymentChannel || "Cash / COD",
          timestamp: new Date().toISOString(),
          shiftId: targetShiftId,
          paidBy: staffName,
          note: `Collected from rider ${riderLabel}`,
          received: remainingCash,
          change: 0,
        });
      }

      const updatedAdminNotesJson = buildUpdatedAdminNotesJson(
        job,
        {
          isShopPaid: true,
          shopPaidBy: staffName,
          cashPlaced: true,
          cashCollectedFromRiderAt: new Date().toISOString(),
          cashCollectedBy: staffName,
          cashCollectedFromRider: riderLabel,
          ...(existingPayments.length > 0 ? { payments: existingPayments } : {}),
        },
        `Cash ฿${amountFmt} collected from rider ${riderLabel} by ${staffName}`
      );
      await jobStore.updateJobDetails(
        job.id,
        {
          isShopPaid: true,
          shopPaidAt: new Date().toISOString(),
          cashPlaced: true,
          shiftId: targetShiftId,
          adminNotesJson: updatedAdminNotesJson,
        } as any,
        actorDetails
      );
      toast.success(`Order #${formatJobDisplayId(job.id)}: Cash ฿${amountFmt} collected from ${riderLabel}`);

      // Immediately generate & attach REC image in the background when rider cash is collected
      const targetJobId = job.id;
      Promise.resolve().then(async () => {
        try {
          let itemsArr: any[] = [];
          try {
            if (Array.isArray(job.items)) {
              itemsArr = job.items;
            } else if (typeof job.items === "string") {
              itemsArr = JSON.parse(job.items);
            } else if ((job as any).itemsJson) {
              itemsArr = JSON.parse((job as any).itemsJson);
            }
          } catch {}
          const hasLaundryItems = itemsArr.some(
            (item: any) => item.category !== "PACKAGE" && !String(item.name || "").toLowerCase().includes("package")
          );
          if (!hasLaundryItems) return;

          const receiptFilename = `receipt-${targetJobId}.png`;
          const { generateA5ReceiptImage, markReceiptCaptureStarted, clearReceiptCaptureLock } = await import("@/lib/a5-canvas-generator");
          const { generateThermalReceiptImage, uploadReceiptImage } = await import("@/lib/thermal-canvas-generator");
          clearReceiptCaptureLock(receiptFilename);
          if (!markReceiptCaptureStarted(receiptFilename)) return;

          const currentJob = jobStore.getSnapshot().find((j) => j.id === targetJobId) || job;
          const activeShop = shopLocations.find((s) => s.id === currentJob.branchId) || shopLocations[0];
          const recData = formatJobToReceiptData({
            ...currentJob,
            isPaid: true,
            isShopPaid: true,
            adminNotesJson: updatedAdminNotesJson,
          } as any);
          recData.isDraft = false;
          recData.isPaid = true;
          recData.autoCapture = true;

          const isA5 = settingsStore.getSnapshot()?.receiptPaperSize === "A5";
          const recBlob = isA5
            ? await generateA5ReceiptImage(recData, activeShop)
            : await generateThermalReceiptImage(recData, activeShop);
          if (!recBlob) {
            clearReceiptCaptureLock(receiptFilename);
            return;
          }
          const recUrl = await uploadReceiptImage(recBlob, targetJobId, receiptFilename);
          if (!recUrl) {
            clearReceiptCaptureLock(receiptFilename);
            return;
          }

          let existingBills: string[] = [];
          try {
            const latestJob = jobStore.getSnapshot().find((j) => j.id === targetJobId) || currentJob;
            if (latestJob.billImageUrl) {
              const parsed = JSON.parse(latestJob.billImageUrl);
              existingBills = Array.isArray(parsed) ? parsed : [parsed];
            }
          } catch {}
          const cleanFiltered = existingBills.filter((u: string) => !u.includes(receiptFilename) && !u.includes("/receipt-"));
          const mergedBills = Array.from(new Set([recUrl, ...cleanFiltered]));
          await jobStore.updateJobDetails(
            targetJobId,
            { billImageUrl: JSON.stringify(mergedBills) } as any,
            actorDetails
          );
        } catch (recErr) {
          console.warn(`[CollectRiderCash] Failed to auto-generate receipt for Job #${targetJobId}:`, recErr);
        }
      });
    } catch (err: any) {
      toast.error(err.message || "Failed to record cash collection");
    }
  };

  // Area restriction check: true if user is not global admin and has area or branch assignment
  const isAreaRestricted = useMemo(() => {
    if (!user || user.role === 'admin') return false;
    return Boolean((user.area && user.area !== 'ALL') || user.branchId);
  }, [user]);

  // Compute allowed branches strictly for current user
  const allowedBranches = useMemo(() => {
    if (!isAreaRestricted) return shopLocations;
    const assignedIds = getUserAssignedBranchIds(user, shopLocations);
    return shopLocations.filter((s) => assignedIds.includes(s.id));
  }, [isAreaRestricted, user, shopLocations]);

  const allowedBranchIdSet = useMemo(() => {
    return new Set(allowedBranches.map((s) => s.id));
  }, [allowedBranches]);

  const sr15BranchId = useMemo(
    () =>
      shopLocations.find(
        (s) => s.id === "shop-head" || /15\s*sukhumvit/i.test(String(s.name || ""))
      )?.id || "shop-head",
    [shopLocations]
  );

  const activeWorkingBranchId = useMemo(() => {
    const roleLower = String(user?.role || "").toLowerCase();
    if (
      roleLower === "admin" ||
      roleLower === "superadmin" ||
      roleLower === "accounting" ||
      roleLower === "cso"
    ) {
      return null;
    }
    if (workingBranchId && allowedBranchIdSet.has(workingBranchId)) {
      return workingBranchId;
    }
    if (allowedBranches.length === 1) {
      return allowedBranches[0].id;
    }
    if (user?.branchId && allowedBranchIdSet.has(user.branchId)) {
      return user.branchId;
    }
    return null;
  }, [user?.role, user?.branchId, workingBranchId, allowedBranches, allowedBranchIdSet]);

  const is15SrWalkInOnlyMode = Boolean(activeWorkingBranchId && activeWorkingBranchId === sr15BranchId);
  const effectiveJobSourceFilter: "ALL" | "ONLINE" | "POS" = is15SrWalkInOnlyMode ? "POS" : jobSourceFilter;

  useEffect(() => {
    if (!is15SrWalkInOnlyMode && csoPaidFilter === "POS_SHOP_UNPAID") {
      setCsoPaidFilter("ALL");
    } else if (is15SrWalkInOnlyMode && csoPaidFilter === "CSO_PAID_SHOP_UNPAID") {
      setCsoPaidFilter("ALL");
    }
  }, [is15SrWalkInOnlyMode, csoPaidFilter]);

  const effectiveSelectedBranchIds = useMemo(() => {
    if (!isAreaRestricted) return selectedBranchIds;
    return selectedBranchIds.filter((id) => allowedBranchIdSet.has(id));
  }, [isAreaRestricted, selectedBranchIds, allowedBranchIdSet]);

  // Determine the active branch for Shift management in All Jobs
  const activeShiftBranch = useMemo(() => {
    if (effectiveSelectedBranchIds.length === 1) {
      return shopLocations.find(s => s.id === effectiveSelectedBranchIds[0]) || null;
    }
    if (allowedBranches.length === 1) {
      return allowedBranches[0] || null;
    }
    if (user?.branchId && user.branchId !== "all") {
      return shopLocations.find(s => s.id === user.branchId) || null;
    }
    if (activeShift) {
      return shopLocations.find(s => s.id === activeShift.branchId) || null;
    }
    return null;
  }, [effectiveSelectedBranchIds, allowedBranches, user?.branchId, activeShift, shopLocations]);

  const isShiftEnabledForActiveBranch = Boolean(activeShiftBranch?.isPosEnabled);

  const getOpenShiftForBranch = React.useCallback((branchId?: string | null): CashierShift | null => {
    if (!branchId) return null;
    if (activeShift && activeShift.branchId === branchId && activeShift.status === "open") return activeShift;
    if (branchActiveShift && branchActiveShift.branchId === branchId && branchActiveShift.status === "open") return branchActiveShift;
    return allOpenShifts.find(s => s.branchId === branchId && s.status === "open") || null;
  }, [activeShift, branchActiveShift, allOpenShifts]);

  const currentBranchShift = useMemo(
    () => getOpenShiftForBranch(activeShiftBranch?.id),
    [getOpenShiftForBranch, activeShiftBranch?.id]
  );

  const modalTargetBranch = useMemo(() => {
    if (shiftModalBranchId) {
      return shopLocations.find(s => s.id === shiftModalBranchId) || activeShiftBranch;
    }
    return activeShiftBranch;
  }, [shiftModalBranchId, shopLocations, activeShiftBranch]);

  const modalTargetShift = useMemo(
    () => getOpenShiftForBranch(modalTargetBranch?.id) || currentBranchShift,
    [getOpenShiftForBranch, modalTargetBranch?.id, currentBranchShift]
  );

  const isShiftFromPreviousDay = useMemo(() => {
    if (!currentBranchShift?.openedAt) return false;
    const openedDateStr = new Date(currentBranchShift.openedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    const nowDateStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    return openedDateStr !== nowDateStr;
  }, [currentBranchShift]);

  const currentBranchShiftStats = useMemo(
    () => computeLiveShiftStats(currentBranchShift, jobs),
    [currentBranchShift, jobs]
  );

  const modalShiftStats = useMemo(
    () => computeLiveShiftStats(modalTargetShift, jobs),
    [modalTargetShift, jobs]
  );

  // Fetch active shift and all open shifts on mount / branch change
  useEffect(() => {
    if (user?.id) {
      shiftStore.fetchActiveShift(user.id, activeShiftBranch?.id);
      shiftStore.getOpenShifts();
    }
  }, [user?.id, activeShiftBranch?.id]);

  // Listen for shift actions dispatched from page.tsx (Create Job / Pay Guard)
  useEffect(() => {
    const handleShiftEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail) return;
      if (detail.branchId) {
        setShiftModalBranchId(detail.branchId);
      }
      if (detail.action === "open") {
        setStartingCashInput("");
        setOpenShiftNotesInput("");
        setIsOpenShiftModalOpen(true);
      } else if (detail.action === "close") {
        setActualCashInput("");
        setCloseShiftNotesInput("");
        setIsCloseShiftModalOpen(true);
      }
    };
    window.addEventListener("alljobs-shift-action", handleShiftEvent);
    return () => window.removeEventListener("alljobs-shift-action", handleShiftEvent);
  }, []);

  const handleOpenBranchShiftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetBranch = modalTargetBranch || activeShiftBranch;
    if (!user?.id || !targetBranch?.id) {
      toast.error("กรุณาเลือกสาขาที่ต้องการเปิดกะ");
      return;
    }
    const cashVal = parseFloat(startingCashInput === "" ? "0" : startingCashInput);
    if (isNaN(cashVal) || cashVal < 0) {
      toast.error("กรุณาระบุเงินทอนเริ่มต้นให้ถูกต้อง (ต้องไม่น้อยกว่า 0)");
      return;
    }
    setIsShiftSubmitting(true);
    try {
      await shiftStore.openShift(
        user.id,
        (user as any).name || user.email || "Staff",
        targetBranch.id,
        cashVal,
        openShiftNotesInput.trim() || undefined
      );
      await shiftStore.getOpenShifts();
      toast.success(`เปิดรอบลิ้นชักเงินสดสาขา ${getBranchShortName(targetBranch.name)} สำเร็จแล้ว`);
      setStartingCashInput("");
      setOpenShiftNotesInput("");
      setIsOpenShiftModalOpen(false);
    } catch (err: any) {
      toast.error(err?.message || "ไม่สามารถเปิดรอบลิ้นชักเงินสดได้");
    } finally {
      setIsShiftSubmitting(false);
    }
  };

  const handleCloseBranchShiftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetShift = modalTargetShift || currentBranchShift;
    if (!targetShift?.id) return;
    const cashVal = parseFloat(actualCashInput);
    if (isNaN(cashVal) || cashVal < 0) {
      toast.error("กรุณาระบุเงินสดนับจริงในลิ้นชักให้ถูกต้อง (ต้องไม่น้อยกว่า 0)");
      return;
    }
    setIsShiftSubmitting(true);
    try {
      await shiftStore.closeShift(targetShift.id, cashVal, closeShiftNotesInput.trim() || undefined);
      await shiftStore.getOpenShifts();
      toast.success("ปิดรอบลิ้นชักเงินสดและส่งรายงานกะเรียบร้อยแล้ว");
      setActualCashInput("");
      setCloseShiftNotesInput("");
      setIsCloseShiftModalOpen(false);
      setShiftOnlyFilter(false);
    } catch (err: any) {
      toast.error(err?.message || "ไม่สามารถปิดรอบลิ้นชักเงินสดได้");
    } finally {
      setIsShiftSubmitting(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancellingJob || !cancelReason.trim()) return;
    try {
      const actorDetails = user ? { actorId: user.id, actorName: user.name || user.email, actorRole: user.role } : undefined;
      await jobStore.updateJobDetails(cancellingJob.id, { 
        status: "cancel", 
        remark: `${cancellingJob.remark || ''} | Cancelled Reason: ${cancelReason.trim()}`.trim() 
      }, actorDetails);
      toast.success(`Job #${formatJobDisplayId(cancellingJob.id)} has been cancelled.`);
      setCancellingJob(null);
      setCancelReason("");
    } catch (e: any) {
      toast.error(`Error: ${e.message}`);
    }
  };

  const todayDayKey = format(new Date(), "yyyy-MM-dd");
  const today = useMemo(() => new Date(), [todayDayKey]);
  const yesterday = useMemo(() => subDays(today, 1), [today]);

  const checkIsPinned = (j: Job, u: any) => {
    if (j.status !== 'completed') return false;
    const isAdmin = u?.role === 'admin' || u?.role === 'superadmin';
    const isCSOUser = u?.role === 'cso' || Boolean(u?.permissions?.includes('cso'));
    const walkIn = j.source === 'pos' || (j.type as string) === 'in_store';
    const missingBill = !j.billNo || j.billNo.trim() === '';
    
    const isPaid = isJobFullyPaid(j);
    
    if (isAdmin) {
      if (walkIn) return !isPaid || missingBill;
      else return !j.isPaid || !isPaid || missingBill;
    }
    if (isCSOUser) {
      if (walkIn) return !isPaid || missingBill;
      else return !j.isPaid || missingBill;
    }
    if (u?.role === 'manager') {
      if (walkIn) return !isPaid || missingBill;
      else return !isPaid;
    }
    return false;
  };

  const visibleKanbanColumns = KANBAN_COLUMNS.filter(
    status => {
      if (user?.role === 'manager' && !isCSO && status === 'tba') return false;
      if (status === 'completed' && !showCompleted && billingFilterMode !== "UNSENT_PHOTO") return false;
      if (status === 'cancel' && !showCancelled) return false;
      return true;
    }
  );

  useEffect(() => {
    if (visibleKanbanColumns.length > 0 && !visibleKanbanColumns.includes(activeKanbanColumn)) {
      setActiveKanbanColumn(visibleKanbanColumns[0]);
    }
  }, [visibleKanbanColumns, activeKanbanColumn]);

  const parseLocalDayDate = (ymdStr: string, isEnd: boolean): Date => {
    const parts = (ymdStr || "").split("-").map(Number);
    if (parts.length === 3 && !parts.some(isNaN)) {
      return isEnd
        ? new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999)
        : new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
    }
    const d = new Date(ymdStr);
    if (isEnd) d.setHours(23, 59, 59, 999);
    else d.setHours(0, 0, 0, 0);
    return d;
  };

  const [kanbanVisibleLimit, setKanbanVisibleLimit] = useState<Record<string, number>>({});
  const [listVisibleLimit, setListVisibleLimit] = useState<number>(80);

  useEffect(() => {
    setKanbanVisibleLimit({});
    setListVisibleLimit(80);
    if (dateFilter === "today") {
      // Today focuses on active work — hide completed/cancelled by default
      setShowCompleted(false);
      setShowCancelled(false);
      // /api/db + SSE/Delta already includes all active jobs and 48h of completed/cancelled jobs.
      // Prune any multi-month historical jobs loaded in Reports so memoryDb stays fast.
      jobStore.pruneHistoricalJobs();
      setIsLoadingHistory(false);
      return;
    }

    let start: Date;
    let end: Date;
    if (dateFilter === "yesterday") {
      start = new Date(yesterday);
      start.setHours(0, 0, 0, 0);
      end = new Date(yesterday);
      end.setHours(23, 59, 59, 999);
      setShowCompleted(true);
      setShowCancelled(true);
    } else if (dateFilter === "custom") {
      start = parseLocalDayDate(startDate, false);
      end = parseLocalDayDate(endDate, true);
      setShowCompleted(true);
      setShowCancelled(true);
    } else {
      return;
    }

    const timer = setTimeout(() => {
      setIsLoadingHistory(true);
      jobStore.fetchHistoricalJobs(start, end).finally(() => setIsLoadingHistory(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [dateFilter, startDate, endDate]);

  useEffect(() => {
    if (isAuthLoading || shopLocations.length === 0) return;

    const userScopeKey = `${user?.id || ""}|${isSimulating ? "sim" : "real"}`;
    if (prevUserIdRef.current !== userScopeKey) {
      prevUserIdRef.current = userScopeKey;
      isInitialBranchSetRef.current = false;
    }

    if (isInitialBranchSetRef.current) return;

    if (typeof window !== "undefined" && user?.id && !isSimulating) {
      try {
        const savedRaw = localStorage.getItem(`tls_alljobs_branches_${user.id}`);
        if (savedRaw) {
          const parsed = JSON.parse(savedRaw);
          if (Array.isArray(parsed)) {
            const validPool = isAreaRestricted ? allowedBranches : shopLocations;
            const validSet = new Set(validPool.map((s) => s.id));
            const filteredSaved = parsed.filter((id: any) => typeof id === "string" && validSet.has(id));
            if (filteredSaved.length > 0 || parsed.length === 0) {
              setSelectedBranchIds(filteredSaved);
              isInitialBranchSetRef.current = true;
              return;
            }
          }
        }
      } catch {}
    }

    if (isAreaRestricted) {
      const initialIds = allowedBranches.map((s) => s.id);
      setSelectedBranchIds(initialIds);
      isInitialBranchSetRef.current = true;
      return;
    }

    if (user?.role === 'manager') {
      const userBranches = getUserAssignedBranchIds(user, shopLocations);
      if (userBranches.length > 0 && userBranches.length < shopLocations.length) {
        setSelectedBranchIds(userBranches);
        isInitialBranchSetRef.current = true;
        return;
      }
    }

    setSelectedBranchIds(shopLocations.map((s) => s.id));
    isInitialBranchSetRef.current = true;
  }, [isAuthLoading, user, isSimulating, shopLocations, isAreaRestricted, allowedBranches]);

  const availablePaymentChannels = useMemo(() => {
    const configured = getPaymentChannels(systemSettings).map((c) => c.name);
    const fromJobs = jobs
      .map((j) => j.paymentChannel?.trim())
      .filter((pc): pc is string => Boolean(pc));
    return Array.from(new Set([...configured, ...fromJobs]));
  }, [systemSettings, jobs]);

  const hasActiveSearch = Boolean(deferredSearchTerm.trim());

  // 1. Scoped Overview Jobs: filters jobs by Global Context (Branch, Brand, Source, Role, Date, Active/ShowCompleted)
  // This forms the consistent baseline for BOTH the quick filter pill badges AND the final job view.
  const scopedOverviewJobs = useMemo(() => {
    const customStartBound = dateFilter === "custom" && startDate ? parseLocalDayDate(startDate, false) : null;
    const customEndBound = dateFilter === "custom" && endDate ? parseLocalDayDate(endDate, true) : null;

    return jobs.filter((job) => {
      // 0. Hard Area / Assigned Branches Boundary (Prevents cross-branch/area viewing)
      if (isAreaRestricted) {
        if (!job.branchId || !allowedBranchIdSet.has(job.branchId)) return false;
      }

      // 0.1 Manager Role Filter
      if (user?.role === 'manager' && !isCSO) {
        if (job.status === 'tba') return false;
      }

      // 0.2 Brand Filter
      if (selectedBrand !== "ALL") {
        const jobBrand = job.brand || "that_laundry_shop";
        if (jobBrand !== selectedBrand) return false;
      }

      // Job Source Filter: ALL | ONLINE | POS (locked to POS/Walk-In for 15SR login)
      if (effectiveJobSourceFilter === "ONLINE") {
        const isPos = job.source === 'pos' || (job.type as string) === 'in_store';
        if (isPos) return false;
      } else if (effectiveJobSourceFilter === "POS") {
        const isPos = job.source === 'pos' || (job.type as string) === 'in_store';
        if (!isPos) return false;
      }

      // Branch Filter (Excel-style Multi-Select)
      const currentSelectedBranchIds = isAreaRestricted ? effectiveSelectedBranchIds : selectedBranchIds;
      const totalBranchCount = isAreaRestricted ? allowedBranches.length : shopLocations.length;
      const isAllBranchesSelected = currentSelectedBranchIds.length >= totalBranchCount;
      if (!isAllBranchesSelected && currentSelectedBranchIds.length > 0) {
        if (!job.branchId || !currentSelectedBranchIds.includes(job.branchId)) return false;
      } else if (currentSelectedBranchIds.length === 0) {
        return false;
      }

      if (job.status === 'topup') return false;

      // Beam Post-19:00 Cutoff Rule:
      // Hide Beam-paid jobs on the actual payment day (Day D) once paid at/after 19:00 BKK (they roll over to Day D+1 09:00 BKK),
      // unless staff is actively searching in the search box.
      if (
        !hasActiveSearch &&
        isHiddenByBeamCutoffOnSelectedDate(job, dateFilter, today, yesterday, customStartBound, customEndBound)
      ) {
        return false;
      }

      // Date Filter
      let matchesDate = true;
      const isActive = !['completed', 'cancel', 'return'].includes(job.status);
      if (dateFilter === "today") {
        matchesDate = isActive ||
                      isSameDay(new Date(job.createdAt), today) || 
                      (job.completedAt ? isSameDay(new Date(job.completedAt), today) : false) ||
                      (job.scheduledAt ? isSameDay(new Date(job.scheduledAt), today) : false) ||
                      (job.pickupScheduledAt ? isSameDay(new Date(job.pickupScheduledAt), today) : false) ||
                      (job.deliveryScheduledAt ? isSameDay(new Date(job.deliveryScheduledAt), today) : false) ||
                      (job.shopPaidAt ? isSameDay(new Date(job.shopPaidAt), today) : false) ||
                      (job.csoPaidAt ? isSameDay(new Date(job.csoPaidAt), today) : false) ||
                      (!job.completedAt && job.status === 'completed' && job.updatedAt ? isSameDay(new Date(job.updatedAt), today) : false);
      } else if (dateFilter === "yesterday") {
        matchesDate = isSameDay(new Date(job.createdAt), yesterday) || 
                      (job.completedAt ? isSameDay(new Date(job.completedAt), yesterday) : false) ||
                      (job.scheduledAt ? isSameDay(new Date(job.scheduledAt), yesterday) : false) ||
                      (job.pickupScheduledAt ? isSameDay(new Date(job.pickupScheduledAt), yesterday) : false) ||
                      (job.deliveryScheduledAt ? isSameDay(new Date(job.deliveryScheduledAt), yesterday) : false) ||
                      (job.shopPaidAt ? isSameDay(new Date(job.shopPaidAt), yesterday) : false) ||
                      (job.csoPaidAt ? isSameDay(new Date(job.csoPaidAt), yesterday) : false) ||
                      (!job.completedAt && job.status === 'completed' && job.updatedAt ? isSameDay(new Date(job.updatedAt), yesterday) : false);
      } else if (dateFilter === "custom") {
        const jobDate = new Date(job.createdAt);
        const start = customStartBound || parseLocalDayDate(startDate, false);
        const end = customEndBound || parseLocalDayDate(endDate, true);
        matchesDate = (jobDate >= start && jobDate <= end) || 
                      (job.completedAt ? (new Date(job.completedAt) >= start && new Date(job.completedAt) <= end) : false) ||
                      (job.scheduledAt ? (new Date(job.scheduledAt) >= start && new Date(job.scheduledAt) <= end) : false) ||
                      (job.pickupScheduledAt ? (new Date(job.pickupScheduledAt) >= start && new Date(job.pickupScheduledAt) <= end) : false) ||
                      (job.deliveryScheduledAt ? (new Date(job.deliveryScheduledAt) >= start && new Date(job.deliveryScheduledAt) <= end) : false) ||
                      (job.shopPaidAt ? (new Date(job.shopPaidAt) >= start && new Date(job.shopPaidAt) <= end) : false) ||
                      (job.csoPaidAt ? (new Date(job.csoPaidAt) >= start && new Date(job.csoPaidAt) <= end) : false) ||
                      (!job.completedAt && job.status === 'completed' && job.updatedAt ? (new Date(job.updatedAt) >= start && new Date(job.updatedAt) <= end) : false);
      }
      if (!matchesDate) return false;

      // Status Filter (supports both 'billing' and 'process' virtual Kanban columns)
      const jobCol = getJobKanbanColumn(job);
      if (statusFilter !== "all") {
        if (jobCol !== statusFilter) return false;
      } else {
        if (job.status === 'completed' && !showCompleted && billingFilterMode !== "UNSENT_PHOTO") return false;
        if (job.status === 'cancel' && !showCancelled) return false;
      }

      return true;
    });
  }, [
    jobs, isAreaRestricted, allowedBranchIdSet, user?.role, isCSO, selectedBrand,
    effectiveJobSourceFilter, effectiveSelectedBranchIds, selectedBranchIds, allowedBranches,
    shopLocations, dateFilter, today, yesterday, startDate, endDate, statusFilter,
    showCompleted, showCancelled, billingFilterMode, hasActiveSearch
  ]);

  // 2. Quick summary counts for Billing, Stuck, CSO Paid, and Shop Unpaid
  // Accurately computed from scopedOverviewJobs so pill badges reflect current operational scope
  const billingOverview = useMemo(() => {
    let noBillCount = 0;
    let unsentBillCount = 0;
    let stuckCount = 0;
    let csoPaidCount = 0;
    let shopUnpaidCount = 0;
    let csoPaidShopUnpaidCount = 0;
    let riderCashCount = 0;
    let unsentPhotoCount = 0;

    const currentSelectedBranchIds = isAreaRestricted ? effectiveSelectedBranchIds : selectedBranchIds;
    const totalBranchCount = isAreaRestricted ? allowedBranches.length : shopLocations.length;
    const isAllBranchesSelected = currentSelectedBranchIds.length >= totalBranchCount;
    const customStartBound = dateFilter === "custom" && startDate ? parseLocalDayDate(startDate, false) : null;
    const customEndBound = dateFilter === "custom" && endDate ? parseLocalDayDate(endDate, true) : null;

    for (const job of jobs) {
      if (!isRiderDeliveryCompletedJob(job)) continue;
      if (
        !hasActiveSearch &&
        isHiddenByBeamCutoffOnSelectedDate(job, dateFilter, today, yesterday, customStartBound, customEndBound)
      ) {
        continue;
      }
      if (isAreaRestricted && (!job.branchId || !allowedBranchIdSet.has(job.branchId))) continue;
      if (selectedBrand !== "ALL" && (job.brand || "that_laundry_shop") !== selectedBrand) continue;
      if (effectiveJobSourceFilter === "ONLINE") {
        const isPos = job.source === 'pos' || (job.type as string) === 'in_store';
        if (isPos) continue;
      } else if (effectiveJobSourceFilter === "POS") {
        const isPos = job.source === 'pos' || (job.type as string) === 'in_store';
        if (!isPos) continue;
      }
      if (!isAllBranchesSelected && currentSelectedBranchIds.length > 0) {
        if (!job.branchId || !currentSelectedBranchIds.includes(job.branchId)) continue;
      } else if (currentSelectedBranchIds.length === 0) {
        continue;
      }
      let matchesDate = true;
      if (dateFilter === "today") {
        matchesDate = isSameDay(new Date(job.createdAt), today) ||
                      (job.completedAt ? isSameDay(new Date(job.completedAt), today) : false) ||
                      (job.scheduledAt ? isSameDay(new Date(job.scheduledAt), today) : false) ||
                      (job.deliveryScheduledAt ? isSameDay(new Date(job.deliveryScheduledAt), today) : false) ||
                      (!job.completedAt && job.updatedAt ? isSameDay(new Date(job.updatedAt), today) : false) || job.status === "delivery";
      } else if (dateFilter === "yesterday") {
        matchesDate = isSameDay(new Date(job.createdAt), yesterday) ||
                      (job.completedAt ? isSameDay(new Date(job.completedAt), yesterday) : false) ||
                      (job.scheduledAt ? isSameDay(new Date(job.scheduledAt), yesterday) : false) ||
                      (job.deliveryScheduledAt ? isSameDay(new Date(job.deliveryScheduledAt), yesterday) : false) ||
                      (!job.completedAt && job.updatedAt ? isSameDay(new Date(job.updatedAt), yesterday) : false);
      } else if (dateFilter === "custom") {
        const jobDate = new Date(job.createdAt);
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        matchesDate = (jobDate >= start && jobDate <= end) ||
                      (job.completedAt ? (new Date(job.completedAt) >= start && new Date(job.completedAt) <= end) : false) ||
                      (job.scheduledAt ? (new Date(job.scheduledAt) >= start && new Date(job.scheduledAt) <= end) : false) ||
                      (job.deliveryScheduledAt ? (new Date(job.deliveryScheduledAt) >= start && new Date(job.deliveryScheduledAt) <= end) : false);
      }
      if (!matchesDate) continue;
      if (statusFilter !== "all" && statusFilter !== "completed" && statusFilter !== "delivery") continue;
      const bm = getJobBillingMeta(job);
      if (!bm.isDeliveryPhotoSent) {
        unsentPhotoCount++;
      }
    }

    for (const j of scopedOverviewJobs) {
      if (j.isStuck && (showCompleted || !['completed', 'cancel', 'return'].includes(j.status))) {
        stuckCount++;
      }
      // Never include cancelled orders in CSO Paid / Shop Unpaid / Rider Cash payment counts or alerts
      const isCancelledJob = j.status === 'cancel' || (j.status as string) === 'cancelled';
      if (!isCancelledJob) {
        const breakdown = getJobPaymentBreakdown(j);
        const isShopPaid = breakdown.isFullyPaid || Boolean(j.isShopPaid);

        if (j.isPaid) {
          csoPaidCount++;
          if (!isShopPaid) {
            csoPaidShopUnpaidCount++;
          }
        }

        if (!isShopPaid) {
          shopUnpaidCount++;
        }

        if (isRiderCashDeliveryJob(j)) {
          riderCashCount++;
        }
      }

      // Billing alerts: only relevant for in-shop and delivery stages (not tba, pending, pickup, completed, cancel, return, topup)
      if (!["tba", "pending", "pickup", "cancel", "return", "completed", "topup"].includes(j.status)) {
        const bm = getJobBillingMeta(j);
        if (!bm.isBillIssued) noBillCount++;
        if (!bm.isBillSent) unsentBillCount++;
      }
    }
    return { noBillCount, unsentBillCount, stuckCount, csoPaidCount, shopUnpaidCount, csoPaidShopUnpaidCount, riderCashCount, unsentPhotoCount };
  }, [scopedOverviewJobs, showCompleted, jobs, isAreaRestricted, allowedBranchIdSet, selectedBrand, effectiveJobSourceFilter, effectiveSelectedBranchIds, selectedBranchIds, allowedBranches, shopLocations, dateFilter, today, yesterday, startDate, endDate, statusFilter, hasActiveSearch]);

  // 3. Payment counts across scoped jobs for quick filter pill badges
  const csoOverviewCounts = useMemo(() => {
    let csoPaidTotal = 0;
    let shopUnpaidTotal = 0;
    let csoPaidShopUnpaidTotal = 0;
    let posShopUnpaidTotal = 0;
    let riderCashTotal = 0;
    let riderCashPendingTotal = 0;
    let riderCashPendingAmount = 0;
    let exp50Total = 0;
    let exp100Total = 0;

    for (const j of scopedOverviewJobs) {
      // Never include cancelled orders in CSO Paid / Shop Unpaid / Rider Cash payment alerts or quick counts
      if (j.status === 'cancel' || (j.status as string) === 'cancelled') continue;

      if (j.remark?.includes("Express 50%") || j.serviceSpeed === "express_50") exp50Total++;
      if (j.remark?.includes("Express 100%") || j.serviceSpeed === "express_100") exp100Total++;
      const breakdown = getJobPaymentBreakdown(j);
      const isShopPaid = breakdown.isFullyPaid || Boolean(j.isShopPaid);

      if (j.isPaid) {
        csoPaidTotal++;
        if (!isShopPaid) {
          csoPaidShopUnpaidTotal++;
        }
      }

      if (!isShopPaid) {
        shopUnpaidTotal++;
      }

      if (j.status !== "return") {
        const isPosJob = j.source === "pos" || (j.type as string) === "in_store";
        const isPayableJob =
          (Number(j.totalAmount) || 0) > 0 &&
          !isRewashOrNoChargeJob(j) &&
          !isSplitDeliveryChildJob(j);
        if (isPosJob && isPayableJob && !isShopPaid) {
          posShopUnpaidTotal++;
        }
      }

      if (isRiderCashDeliveryJob(j)) {
        riderCashTotal++;
        if (!isShopPaid && !j.cashPlaced) {
          riderCashPendingTotal++;
          riderCashPendingAmount += (j.totalAmount || 0);
        }
      }
    }

    return { 
      csoPaidTotal, 
      shopUnpaidTotal, 
      csoPaidShopUnpaidTotal,
      posShopUnpaidTotal,
      riderCashTotal,
      riderCashPendingTotal,
      riderCashPendingAmount,
      exp50Total,
      exp100Total,
    };
  }, [scopedOverviewJobs]);

  // 4. Final Filtered Jobs for Display (List & Kanban)
  const filteredJobs = useMemo(() => {
    const searchLower = deferredSearchTerm.toLowerCase().trim();

    return scopedOverviewJobs.filter((job) => {
      // Current Shift Quick Filter
      if (shiftOnlyFilter && currentBranchShift) {
        const matchesShift =
          (job as any).shiftId === currentBranchShift.id ||
          currentBranchShiftStats.shiftJobIds.has(job.id);
        if (!matchesShift) return false;
      }

      // Stuck Filter: when checked, show ONLY stuck jobs (exclude completed/cancelled unless showCompleted is checked)
      if (stuckOnly && (!job.isStuck || (!showCompleted && ['completed', 'cancel', 'return'].includes(job.status)))) return false;

      // CSO, Shop & Rider Payment Quick Filter (always exclude cancelled jobs)
      const isJobCancelled = job.status === "cancel" || (job.status as string) === "cancelled";
      if (csoPaidFilter !== "ALL" && isJobCancelled) return false;
      if (csoPaidFilter === "PAID" && !job.isPaid) return false;
      if (csoPaidFilter === "UNPAID" && job.isPaid) return false;
      if (csoPaidFilter === "SHOP_UNPAID") {
        const breakdown = getJobPaymentBreakdown(job);
        if (breakdown.isFullyPaid || job.isShopPaid) return false;
      }
      if (csoPaidFilter === "CSO_PAID_SHOP_UNPAID") {
        const breakdown = getJobPaymentBreakdown(job);
        if (!job.isPaid || breakdown.isFullyPaid || job.isShopPaid) return false;
      }
      if (csoPaidFilter === "POS_SHOP_UNPAID") {
        const isPosJob = job.source === "pos" || (job.type as string) === "in_store";
        const breakdown = getJobPaymentBreakdown(job);
        const isPayableJob =
          (Number(job.totalAmount) || 0) > 0 &&
          !isRewashOrNoChargeJob(job) &&
          !isSplitDeliveryChildJob(job);
        if (job.status === "return" || !isPosJob || !isPayableJob || breakdown.isFullyPaid || job.isShopPaid) return false;
      }
      if (csoPaidFilter === "RIDER_CASH" && !isRiderCashDeliveryJob(job)) return false;

      // Express Speed Quick Filter (Exp50 / Exp100)
      if (expressFilter === "EXP50" && !(job.remark?.includes("Express 50%") || job.serviceSpeed === "express_50")) return false;
      if (expressFilter === "EXP100" && !(job.remark?.includes("Express 100%") || job.serviceSpeed === "express_100")) return false;

      // Specific Rider or 3rd-Party Vendor Filter
      if (selectedRiderId !== "ALL") {
        const matchesRider =
          selectedRiderId === FILTER_ALL_THIRD_PARTY
            ? isThirdPartyRiderId(job.deliveryRiderId) ||
              isThirdPartyRiderId(job.pickupRiderId) ||
              isThirdPartyRiderId(job.riderId)
            : job.deliveryRiderId === selectedRiderId ||
              job.pickupRiderId === selectedRiderId ||
              job.riderId === selectedRiderId;
        if (!matchesRider) return false;
      }

      // Billing Quick Filter (No Bill Issued / Bill Not Sent to Customer)
      if (billingFilterMode === "UNSENT_PHOTO") {
        if (!isRiderDeliveryCompletedJob(job)) return false;
        const bMeta = getJobBillingMeta(job);
        if (bMeta.isDeliveryPhotoSent) return false;
      } else if (billingFilterMode !== "ALL") {
        // Focus on active in-shop / delivery jobs after pickup (excluding completed)
        if (["tba", "pending", "pickup", "cancel", "return", "completed", "topup"].includes(job.status)) return false;
        const bMeta = getJobBillingMeta(job);
        if (billingFilterMode === "NO_BILL" && bMeta.isBillIssued) return false;
        if (billingFilterMode === "UNSENT_BILL" && bMeta.isBillSent) return false;
      }

      // Payment Channel & CSO / Shop Status Filter
      if (paymentChannelFilter.startsWith("STATUS_") && isJobCancelled) return false;
      if (paymentChannelFilter === "STATUS_CSO_PAID") {
        if (!job.isPaid) return false;
      } else if (paymentChannelFilter === "STATUS_CSO_UNPAID") {
        if (job.isPaid) return false;
      } else if (paymentChannelFilter === "STATUS_SHOP_UNPAID") {
        const breakdown = getJobPaymentBreakdown(job);
        if (breakdown.isFullyPaid || job.isShopPaid) return false;
      } else if (paymentChannelFilter === "STATUS_CSO_PAID_SHOP_UNPAID") {
        const breakdown = getJobPaymentBreakdown(job);
        if (!job.isPaid || breakdown.isFullyPaid || job.isShopPaid) return false;
      } else if (paymentChannelFilter === "STATUS_RIDER_CASH") {
        if (!isRiderCashDeliveryJob(job)) return false;
      } else if (paymentChannelFilter !== "ALL") {
        const breakdown = getJobPaymentBreakdown(job);
        const allChannels = [job.paymentChannel, ...breakdown.channels].filter(Boolean).map(c => c!.toUpperCase());
        
        if (paymentChannelFilter === "Cash / COD") {
          if (!allChannels.some(c => c === "CASH / COD" || c === "CASH")) return false;
        } else if (paymentChannelFilter === "Transfer") {
          if (!allChannels.some(c => c === "TRANSFER" || c === "BANK TRANSFER")) return false;
        } else if (paymentChannelFilter === "Credit Card") {
          if (!allChannels.some(c => c === "CREDIT CARD" || c === "CREDIT")) return false;
        } else if (paymentChannelFilter === "Split / Mixed" || paymentChannelFilter === "Split Payment") {
          if (!breakdown.isSplit && job.paymentChannel !== "Split Payment") return false;
        } else {
          if (!allChannels.includes(paymentChannelFilter.toUpperCase())) return false;
        }
      }

      // Search Filter: only evaluate heavy lookups if search query is NOT empty!
      if (!searchLower) return true;

      const jobCol = getJobKanbanColumn(job);
      const statusLabel = statusConfig[jobCol]?.label || "";
      const pickupRiderObj = riders.find(r => r.id === job.pickupRiderId);
      const deliveryRiderObj = riders.find(r => r.id === job.deliveryRiderId);
      const shopObj = shopLocations.find(s => s.id === job.branchId);

      const itemsMatch = Array.isArray(job.items) && job.items.some((item: any) => 
        item && item.name && typeof item.name === 'string' && item.name.toLowerCase().includes(searchLower)
      );

      const adminLogsMatch = Array.isArray(job.adminLogs) && job.adminLogs.some((log: any) => 
        (log && log.text && typeof log.text === 'string' && log.text.toLowerCase().includes(searchLower)) ||
        (log && log.userName && typeof log.userName === 'string' && log.userName.toLowerCase().includes(searchLower))
      );

      const basicMatch = 
        job.id.toLowerCase().includes(searchLower) ||
        (job.billNo && job.billNo.toLowerCase().includes(searchLower)) ||
        (job.customerName && job.customerName.toLowerCase().includes(searchLower)) ||
        (job.customerPhone && job.customerPhone.includes(searchLower)) ||
        (job.pickupLocation && job.pickupLocation.toLowerCase().includes(searchLower)) ||
        (job.pickupRoom && job.pickupRoom.toLowerCase().includes(searchLower)) ||
        (job.dropoffLocation && job.dropoffLocation.toLowerCase().includes(searchLower)) ||
        (job.dropoffRoom && job.dropoffRoom.toLowerCase().includes(searchLower)) ||
        (job.remark && job.remark.toLowerCase().includes(searchLower)) ||
        (job.adminNote && job.adminNote.toLowerCase().includes(searchLower)) ||
        (job.adminNotesJson && job.adminNotesJson.toLowerCase().includes(searchLower)) ||
        adminLogsMatch ||
        itemsMatch ||
        (pickupRiderObj && pickupRiderObj.name && pickupRiderObj.name.toLowerCase().includes(searchLower)) ||
        (deliveryRiderObj && deliveryRiderObj.name && deliveryRiderObj.name.toLowerCase().includes(searchLower)) ||
        (job.pickupRiderId && job.pickupRiderId.toLowerCase().includes(searchLower)) ||
        (job.deliveryRiderId && job.deliveryRiderId.toLowerCase().includes(searchLower)) ||
        statusLabel.toLowerCase().includes(searchLower) ||
        job.status.toLowerCase().includes(searchLower) ||
        (job.serviceType && job.serviceType.toLowerCase().includes(searchLower)) ||
        (job.serviceSpeed && job.serviceSpeed.toLowerCase().includes(searchLower)) ||
        (job.paymentChannel && job.paymentChannel.toLowerCase().includes(searchLower)) ||
        (job.paymentMethod && job.paymentMethod.toLowerCase().includes(searchLower)) ||
        (shopObj && (
          (shopObj.name && shopObj.name.toLowerCase().includes(searchLower)) ||
          getBranchShortName(shopObj.name).toLowerCase().includes(searchLower)
        ));

      if (basicMatch) return true;

      // Only search customer DB if not matched above
      const customer = findMatchingCustomer(customers, {
        customerId: job.customerId,
        customerName: job.customerName,
        customerPhone: job.customerPhone,
      });

      return Boolean(customer && (
        (customer.name && customer.name.toLowerCase().includes(searchLower)) ||
        (customer.phone && customer.phone.includes(searchLower)) ||
        (customer.memberId && customer.memberId.toLowerCase().includes(searchLower)) ||
        (customer.lineId && customer.lineId.toLowerCase().includes(searchLower)) ||
        (customer.email && customer.email.toLowerCase().includes(searchLower)) ||
        (customer.defaultAddress && customer.defaultAddress.toLowerCase().includes(searchLower)) ||
        (customer.secondaryAddress && customer.secondaryAddress.toLowerCase().includes(searchLower)) ||
        (customer.roomNo && customer.roomNo.toLowerCase().includes(searchLower)) ||
        (customer.companyName && customer.companyName.toLowerCase().includes(searchLower)) ||
        (customer.taxId && customer.taxId.toLowerCase().includes(searchLower)) ||
        (customer.remark && customer.remark.toLowerCase().includes(searchLower))
      ));
    });
  }, [
    scopedOverviewJobs, shiftOnlyFilter, currentBranchShift, currentBranchShiftStats.shiftJobIds,
    stuckOnly, showCompleted, csoPaidFilter, expressFilter, selectedRiderId,
    billingFilterMode, paymentChannelFilter, deferredSearchTerm, riders, customers,
    shopLocations
  ]);

  const sortedJobs = useMemo(() => {
    const list = [...filteredJobs];
    if (paymentSort === 'asc') {
      list.sort((a, b) => (a.isPaid === b.isPaid ? 0 : a.isPaid ? -1 : 1));
    } else if (paymentSort === 'desc') {
      list.sort((a, b) => (a.isPaid === b.isPaid ? 0 : a.isPaid ? 1 : -1));
    }
    return list;
  }, [filteredJobs, paymentSort]);

  const getTotalDuration = (start: Date, end: Date) => {
    const diffMs = end.getTime() - start.getTime();
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffMinutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    
    if (diffHours >= 24) {
      const days = Math.floor(diffHours / 24);
      const hours = diffHours % 24;
      return `${days} วัน ${hours} ชั่วโมง`;
    }
    return `${diffHours} ชั่วโมง ${diffMinutes} นาที`;
  };

  // Jobs strictly filtered to "Shop Paid on the selected date" for Excel Export & PDF Report
  const shopPaidReportJobs = useMemo(() => {
    const searchLower = deferredSearchTerm.toLowerCase().trim();
    const currentSelectedBranchIds = isAreaRestricted ? effectiveSelectedBranchIds : selectedBranchIds;
    const totalBranchCount = isAreaRestricted ? allowedBranches.length : shopLocations.length;
    const isAllBranchesSelected = currentSelectedBranchIds.length >= totalBranchCount;

    const resolveShopPaidDate = (job: Job): Date | null => {
      if (!job.isShopPaid || !job.shopPaidAt) return null;
      const d = new Date(job.shopPaidAt);
      return isNaN(d.getTime()) ? null : d;
    };

    const list = jobs.filter((job) => {
      if (job.status === 'topup' || job.status === 'cancel') return false;

      if (isAreaRestricted) {
        if (!job.branchId || !allowedBranchIdSet.has(job.branchId)) return false;
      }
      if (user?.role === 'manager' && !isCSO && job.status === 'tba') return false;
      if (selectedBrand !== "ALL") {
        const jobBrand = job.brand || "that_laundry_shop";
        if (jobBrand !== selectedBrand) return false;
      }
      if (effectiveJobSourceFilter === "ONLINE") {
        const isPos = job.source === 'pos' || (job.type as string) === 'in_store';
        if (isPos) return false;
      } else if (effectiveJobSourceFilter === "POS") {
        const isPos = job.source === 'pos' || (job.type as string) === 'in_store';
        if (!isPos) return false;
      }
      if (!isAllBranchesSelected && currentSelectedBranchIds.length > 0) {
        if (!job.branchId || !currentSelectedBranchIds.includes(job.branchId)) return false;
      } else if (currentSelectedBranchIds.length === 0) {
        return false;
      }

      // Strictly check that the job is Shop Paid AND its Shop Paid timestamp matches the selected date
      const paidDate = resolveShopPaidDate(job);
      if (!paidDate) return false;

      let matchesPaidDate = true;
      if (dateFilter === "today") {
        matchesPaidDate = isSameDay(paidDate, today);
      } else if (dateFilter === "yesterday") {
        matchesPaidDate = isSameDay(paidDate, yesterday);
      } else if (dateFilter === "custom") {
        if (startDate && endDate) {
          const start = parseLocalDayDate(startDate, false);
          const end = parseLocalDayDate(endDate, true);
          matchesPaidDate = paidDate >= start && paidDate <= end;
        }
      }
      if (!matchesPaidDate) return false;

      if (selectedRiderId !== "ALL") {
        const matchesRider =
          selectedRiderId === FILTER_ALL_THIRD_PARTY
            ? isThirdPartyRiderId(job.deliveryRiderId) ||
              isThirdPartyRiderId(job.pickupRiderId) ||
              isThirdPartyRiderId(job.riderId)
            : job.deliveryRiderId === selectedRiderId ||
              job.pickupRiderId === selectedRiderId ||
              job.riderId === selectedRiderId;
        if (!matchesRider) return false;
      }

      if (
        paymentChannelFilter !== "ALL" &&
        !paymentChannelFilter.startsWith("STATUS_")
      ) {
        const breakdown = getJobPaymentBreakdown(job);
        const hasChannelInSplit = breakdown.payments.some(
          (p) => (p.channel || "").toLowerCase() === paymentChannelFilter.toLowerCase()
        );
        if ((job.paymentChannel || "") !== paymentChannelFilter && !hasChannelInSplit) {
          return false;
        }
      }

      if (searchLower) {
        const c = findMatchingCustomer(customers, {
          customerId: job.customerId,
          customerName: job.customerName,
          customerPhone: job.customerPhone,
        });
        const pRider = job.pickupRiderId ? riders.find((r) => r.id === job.pickupRiderId) : null;
        const dRider = job.deliveryRiderId ? riders.find((r) => r.id === job.deliveryRiderId) : null;
        const aRider = job.riderId ? riders.find((r) => r.id === job.riderId) : null;
        const matchesSearch =
          job.id.toLowerCase().includes(searchLower) ||
          formatJobDisplayId(job.id).toLowerCase().includes(searchLower) ||
          (job.billNo || "").toLowerCase().includes(searchLower) ||
          ((job as any).proformaNumber || "").toLowerCase().includes(searchLower) ||
          (job.customerName || "").toLowerCase().includes(searchLower) ||
          (job.customerPhone || "").toLowerCase().includes(searchLower) ||
          (c?.memberId || "").toLowerCase().includes(searchLower) ||
          (job.pickupLocation || "").toLowerCase().includes(searchLower) ||
          (job.dropoffLocation || "").toLowerCase().includes(searchLower) ||
          (pRider?.name || "").toLowerCase().includes(searchLower) ||
          (dRider?.name || "").toLowerCase().includes(searchLower) ||
          (aRider?.name || "").toLowerCase().includes(searchLower);
        if (!matchesSearch) return false;
      }

      return true;
    });

    return list.sort((a, b) => {
      const dA = resolveShopPaidDate(a)?.getTime() || new Date(a.createdAt).getTime();
      const dB = resolveShopPaidDate(b)?.getTime() || new Date(b.createdAt).getTime();
      return dB - dA;
    });
  }, [
    jobs,
    isAreaRestricted,
    effectiveSelectedBranchIds,
    selectedBranchIds,
    allowedBranches,
    shopLocations,
    allowedBranchIdSet,
    user?.role,
    isCSO,
    selectedBrand,
    effectiveJobSourceFilter,
    dateFilter,
    today,
    yesterday,
    startDate,
    endDate,
    selectedRiderId,
    paymentChannelFilter,
    deferredSearchTerm,
    customers,
    riders,
  ]);

  const getJobShopPaidBy = (job: Job): string => {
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
          }
        }
      } catch {}
    }
    if ((job as any).shopPaidBy && typeof (job as any).shopPaidBy === "string") {
      return (job as any).shopPaidBy;
    }
    return job.source === "pos" ? (job.createdBy || "-") : "-";
  };

  const exportToCSV = () => {
    if (shopPaidReportJobs.length === 0) {
      toast.info("ไม่พบรายการงานที่เป็น Shop Paid ในวันที่เลือก");
      return;
    }
    const csvData = shopPaidReportJobs.map(job => {
      const customer = findMatchingCustomer(customers, {
        customerId: job.customerId,
        customerName: job.customerName,
        customerPhone: job.customerPhone,
      });
      const branch = shopLocations.find(s => s.id === job.branchId);
      const bMeta = getJobBillingMeta(job);
      const col = getJobKanbanColumn(job);
      const paidAtRaw = job.shopPaidAt;
      const totalAmt = Number(job.totalAmount) || 0;
      const deliveryFee = Number(job.fee) || 0;
      const serviceAmt = Math.max(0, Math.round((totalAmt - deliveryFee) * 100) / 100);
      return {
        // 1. ข้อมูลอ้างอิงออเดอร์และสาขา (Order & Branch Identification)
        "Job ID": formatJobDisplayId(job.id),
        "Bill No": job.billNo || "-",
        "Branch": branch?.name || "-",
        "Order Source": job.source === "pos" ? "POS (Walk-in)" : "ONLINE",
        "Status": statusConfig[col]?.label || job.status,
        // 2. ข้อมูลการชำระเงินหน้าร้านและยอดเงิน (Shop Payment & Financial Summary)
        "SHOP Pay Status": "PAID",
        "SHOP Paid At": paidAtRaw ? format(new Date(paidAtRaw), "dd/MM/yyyy HH:mm") : "-",
        "SHOP Paid By": getJobShopPaidBy(job),
        "Payment Channel": job.paymentChannel || "-",
        "Service Amount (THB)": serviceAmt,
        "Delivery Fee (THB)": deliveryFee,
        "Total Amount (THB)": totalAmt,
        // 3. ข้อมูลลูกค้าและสถานะบิล/CSO (Customer, Billing & CSO Payment)
        "Customer Name": job.customerName || "Walk-in Guest",
        "Customer Phone": job.customerPhone || "-",
        "Bill Issued": bMeta.isBillIssued ? "YES" : "NO",
        "Bill Sent to Customer": bMeta.isBillSent ? "SENT" : "NOT SENT",
        "CSO Pay Status": job.isPaid ? "PAID" : "UNPAID",
        "CSO Paid At": job.csoPaidAt ? format(new Date(job.csoPaidAt), "dd/MM/yyyy HH:mm") : "-",
        // 4. ข้อมูลวันเวลา การจัดส่ง และไรเดอร์ (Timeline, Riders & Locations)
        "Created Date": format(new Date(job.createdAt), "dd/MM/yyyy HH:mm"),
        "Completed Date": job.completedAt ? format(new Date(job.completedAt), "dd/MM/yyyy HH:mm") : "-",
        "Total Duration": job.completedAt ? getTotalDuration(new Date(job.createdAt), new Date(job.completedAt)) : "-",
        "Month": paidAtRaw ? format(new Date(paidAtRaw), "MM") : format(new Date(job.createdAt), "MM"),
        "Pickup Rider": job.pickupRiderId ? (() => {
          const tp = parseJobThirdPartyInfo(job.adminNotesJson);
          return isThirdPartyRiderId(job.pickupRiderId)
            ? `${getThirdPartyDisplayName(job.pickupRiderId, tp.pickup)} (3rd Party)`
            : formatRiderOrVendorName(job.pickupRiderId, riders, tp.pickup);
        })() : "-",
        "Delivery Rider": job.deliveryRiderId ? (() => {
          const tp = parseJobThirdPartyInfo(job.adminNotesJson);
          return isThirdPartyRiderId(job.deliveryRiderId)
            ? `${getThirdPartyDisplayName(job.deliveryRiderId, tp.delivery)} (3rd Party)`
            : formatRiderOrVendorName(job.deliveryRiderId, riders, tp.delivery);
        })() : "-",
        "Assigned Rider": (!job.pickupRiderId && !job.deliveryRiderId && job.riderId) ? formatRiderOrVendorName(job.riderId, riders) : "-",
        "3rd-Party Pickup Tracking URL": isThirdPartyRiderId(job.pickupRiderId) ? (parseJobThirdPartyInfo(job.adminNotesJson).pickup?.trackingUrl || "-") : "-",
        "3rd-Party Pickup Cost (THB)": isThirdPartyRiderId(job.pickupRiderId) ? (parseJobThirdPartyInfo(job.adminNotesJson).pickup?.cost ?? 0) : "",
        "3rd-Party Delivery Tracking URL": isThirdPartyRiderId(job.deliveryRiderId) ? (parseJobThirdPartyInfo(job.adminNotesJson).delivery?.trackingUrl || "-") : "-",
        "3rd-Party Delivery Cost (THB)": isThirdPartyRiderId(job.deliveryRiderId) ? (parseJobThirdPartyInfo(job.adminNotesJson).delivery?.cost ?? 0) : "",
        "Pickup Location": formatLocationWithRoom(job.pickupLocation, customer, shopLocations),
        "Dropoff Location": formatLocationWithRoom(job.dropoffLocation, customer, shopLocations),
      };
    });
    const csv = Papa.unparse(csvData);
    const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const dateSuffix =
      dateFilter === "today"
        ? format(today, "yyyyMMdd")
        : dateFilter === "yesterday"
        ? format(yesterday, "yyyyMMdd")
        : `${startDate}_to_${endDate}`;
    link.setAttribute("download", `shop_paid_jobs_${dateSuffix}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`ส่งออกรายการ Shop Paid จำนวน ${shopPaidReportJobs.length} รายการเรียบร้อยแล้ว`);
  };

  const printToPDF = () => {
    if (shopPaidReportJobs.length === 0) {
      toast.info("ไม่พบรายการงานที่เป็น Shop Paid ในวันที่เลือก");
      return;
    }

    const escapeHtml = (val: any) =>
      String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

    const datePeriodLabel =
      dateFilter === "today"
        ? `Today (${format(today, "dd/MM/yyyy")})`
        : dateFilter === "yesterday"
        ? `Yesterday (${format(yesterday, "dd/MM/yyyy")})`
        : `${startDate ? format(parseLocalDayDate(startDate, false), "dd/MM/yyyy") : "-"} – ${endDate ? format(parseLocalDayDate(endDate, true), "dd/MM/yyyy") : "-"}`;

    const currentSelectedBranchIds = isAreaRestricted ? effectiveSelectedBranchIds : selectedBranchIds;
    const totalBranchCount = isAreaRestricted ? allowedBranches.length : shopLocations.length;
    const isAllBranchesSelected = currentSelectedBranchIds.length >= totalBranchCount;
    const branchLabel = isAllBranchesSelected
      ? "All Branches (ทุกสาขา)"
      : currentSelectedBranchIds
          .map((id) => getBranchShortName(shopLocations.find((s) => s.id === id)?.name) || id)
          .join(", ");

    let totalRevenue = 0;
    let totalDeliveryFee = 0;
    const channelTotals: Record<string, { count: number; amount: number }> = {};

    shopPaidReportJobs.forEach((job) => {
      const amt = Number(job.totalAmount) || 0;
      const fee = Number(job.fee) || 0;
      totalRevenue += amt;
      totalDeliveryFee += fee;
      const ch = (job.paymentChannel || "Unspecified").trim();
      if (!channelTotals[ch]) channelTotals[ch] = { count: 0, amount: 0 };
      channelTotals[ch].count += 1;
      channelTotals[ch].amount += amt;
    });

    const channelCardsHtml = Object.entries(channelTotals)
      .sort((a, b) => b[1].amount - a[1].amount)
      .map(
        ([ch, stat]) => `
          <div class="summary-card">
            <div class="summary-label">${escapeHtml(ch)}</div>
            <div class="summary-value">฿${stat.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            <div class="summary-sub">${stat.count} ออเดอร์</div>
          </div>
        `
      )
      .join("");

    const rowsHtml = shopPaidReportJobs
      .map((job, idx) => {
        const branch = shopLocations.find((s) => s.id === job.branchId);
        const branchShort = getBranchShortName(branch?.name) || branch?.name || "-";
        const col = getJobKanbanColumn(job);
        const statusLabel = statusConfig[col]?.label || job.status;
        const paidAtRaw = job.shopPaidAt;
        const paidAtStr = paidAtRaw ? format(new Date(paidAtRaw), "dd/MM/yyyy HH:mm") : "-";
        const paidByStr = getJobShopPaidBy(job);
        const createdAtStr = format(new Date(job.createdAt), "dd/MM/yyyy HH:mm");
        const amt = Number(job.totalAmount) || 0;
        const fee = Number(job.fee) || 0;

        return `
          <tr>
            <td style="text-align:center;color:#64748b;">${idx + 1}</td>
            <td style="font-family:monospace;font-weight:700;color:#0f172a;">#${escapeHtml(formatJobDisplayId(job.id))}</td>
            <td style="font-family:monospace;font-weight:600;color:#334155;">${escapeHtml(job.billNo || "-")}</td>
            <td>${escapeHtml(branchShort)}</td>
            <td style="text-align:center;"><span class="status-badge">${escapeHtml(statusLabel)}</span></td>
            <td style="white-space:nowrap;font-weight:600;color:#047857;">${escapeHtml(paidAtStr)}</td>
            <td style="font-weight:600;color:#1e293b;">${escapeHtml(paidByStr)}</td>
            <td><span class="channel-badge">${escapeHtml(job.paymentChannel || "Unspecified")}</span></td>
            <td>
              <div style="font-weight:700;color:#0f172a;">${escapeHtml(job.customerName || "Walk-in Guest")}</div>
              <div style="font-size:10px;color:#64748b;">${escapeHtml(job.customerPhone || "-")}</div>
            </td>
            <td style="white-space:nowrap;color:#64748b;">${escapeHtml(createdAtStr)}</td>
            <td style="text-align:right;color:#475569;">฿${fee.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td style="text-align:right;font-weight:800;color:#0f172a;">฿${amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          </tr>
        `;
      })
      .join("");

    const printWin = window.open("", "_blank", "width=1150,height=850");
    if (!printWin) {
      toast.error("เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาต Pop-up เพื่อพิมพ์ PDF");
      return;
    }

    const html = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>Shop Paid Report - ${escapeHtml(datePeriodLabel)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Sarabun', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 16px;
      background: #ffffff;
      font-size: 11.5px;
    }
    .report-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 12px;
      margin-bottom: 14px;
    }
    .report-title {
      font-size: 20px;
      font-weight: 800;
      color: #0f172a;
      margin: 0 0 4px 0;
    }
    .report-subtitle {
      font-size: 12px;
      color: #475569;
      font-weight: 600;
    }
    .report-meta {
      text-align: right;
      font-size: 11px;
      color: #475569;
      line-height: 1.5;
    }
    .summary-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-bottom: 14px;
    }
    .summary-card {
      flex: 1 1 140px;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 8px 12px;
      background: #f8fafc;
    }
    .summary-card.primary {
      background: #ecfdf5;
      border-color: #a7f3d0;
    }
    .summary-label {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      color: #64748b;
    }
    .summary-card.primary .summary-label {
      color: #047857;
    }
    .summary-value {
      font-size: 16px;
      font-weight: 800;
      color: #0f172a;
      margin-top: 2px;
    }
    .summary-card.primary .summary-value {
      color: #065f46;
    }
    .summary-sub {
      font-size: 10px;
      color: #64748b;
      font-weight: 600;
      margin-top: 1px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    th {
      background: #f1f5f9;
      color: #334155;
      font-weight: 800;
      text-transform: uppercase;
      font-size: 10px;
      letter-spacing: 0.03em;
      padding: 8px 8px;
      border-top: 1px solid #cbd5e1;
      border-bottom: 1px solid #cbd5e1;
      text-align: left;
    }
    td {
      padding: 7px 8px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: middle;
    }
    tr:nth-child(even) td {
      background: #fafafa;
    }
    .channel-badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 5px;
      font-size: 10px;
      font-weight: 700;
      background: #eef2ff;
      color: #3730a3;
      border: 1px solid #c7d2fe;
    }
    .status-badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 5px;
      font-size: 9.5px;
      font-weight: 700;
      text-transform: uppercase;
      background: #f1f5f9;
      color: #334155;
      border: 1px solid #cbd5e1;
    }
    tfoot td {
      background: #f8fafc !important;
      font-weight: 800;
      border-top: 2px solid #0f172a;
      border-bottom: 2px solid #0f172a;
      padding: 9px 8px;
      font-size: 12px;
    }
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="report-header">
    <div>
      <h1 class="report-title">รายงานสรุปงานที่รับชำระเงินแล้ว (Shop Paid Jobs Report)</h1>
      <div class="report-subtitle">แสดงเฉพาะรายการที่มีสถานะ Shop Paid ในวันที่เลือก • สาขา: ${escapeHtml(branchLabel)}</div>
    </div>
    <div class="report-meta">
      <div><strong>วันที่รับชำระ (Shop Paid Date):</strong> ${escapeHtml(datePeriodLabel)}</div>
      <div><strong>จำนวนรายการทั้งหมด:</strong> ${shopPaidReportJobs.length} ออเดอร์</div>
      <div><strong>พิมพ์เมื่อ:</strong> ${format(new Date(), "dd/MM/yyyy HH:mm")}</div>
    </div>
  </div>

  <div class="summary-grid">
    <div class="summary-card primary">
      <div class="summary-label">ยอดรวม Shop Paid ทั้งสิ้น (Grand Total)</div>
      <div class="summary-value">฿${totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
      <div class="summary-sub">${shopPaidReportJobs.length} ออเดอร์ (ค่าส่งรวม ฿${totalDeliveryFee.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</div>
    </div>
    ${channelCardsHtml}
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:32px;text-align:center;">#</th>
        <th style="width:90px;">Job ID</th>
        <th style="width:85px;">Bill No</th>
        <th style="width:95px;">Branch</th>
        <th style="width:80px;text-align:center;">Status</th>
        <th style="width:110px;">Shop Paid At</th>
        <th style="width:105px;">Shop Paid By</th>
        <th style="width:115px;">Payment Channel</th>
        <th>Customer</th>
        <th style="width:105px;">Created At</th>
        <th style="width:80px;text-align:right;">Delivery Fee</th>
        <th style="width:100px;text-align:right;">Total Amount</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="10" style="text-align:right;">รวมทั้งสิ้น (${shopPaidReportJobs.length} ออเดอร์)</td>
        <td style="text-align:right;">฿${totalDeliveryFee.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
        <td style="text-align:right;color:#065f46;">฿${totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>
    </tfoot>
  </table>

  <script>
    window.onload = function() {
      setTimeout(function() {
        window.focus();
        window.print();
      }, 250);
    };
  </script>
</body>
</html>`;

    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
  };

  return (
    <div className="flex-1 overflow-auto p-4 sm:p-6 lg:p-7 space-y-4">
        {/* Top Page Header & View Switcher */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">All Jobs</h2>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                  {filteredJobs.length} {filteredJobs.length === 1 ? "Order" : "Orders"}
                </span>
                {isLoadingHistory && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-indigo-600 font-semibold animate-pulse">
                    <RefreshCw size={11} className="animate-spin" /> Syncing...
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Track pickups, billing status, customer bill notifications, and laundry workflow in real time.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Cashier Shift Drawer Status & Quick Controls */}
            {isShiftEnabledForActiveBranch && activeShiftBranch && (
              currentBranchShift ? (
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white border border-slate-200/90 shadow-2xs shrink-0 print:hidden">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 border border-emerald-200/70 shrink-0">
                    <Banknote size={14} />
                  </div>
                  <div className="text-left leading-none pr-1">
                    <div className="flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      <span className="text-[9.5px] text-slate-500 font-bold">
                        {getBranchShortName(activeShiftBranch.name)} • {currentBranchShift.userName}
                      </span>
                    </div>
                    <p className="text-xs font-black text-emerald-700 mt-0.5">
                      ลิ้นชัก: ฿{currentBranchShiftStats.expectedCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShiftOnlyFilter(prev => !prev)}
                    className={`h-7 px-2.5 text-[10.5px] font-bold rounded-lg border transition-all cursor-pointer flex items-center gap-1 ${
                      shiftOnlyFilter
                        ? "bg-indigo-600 text-white border-indigo-600 shadow-2xs"
                        : "bg-indigo-50/80 text-indigo-700 border-indigo-200/80 hover:bg-indigo-100"
                    }`}
                    title="Filter All Jobs to show only orders in the current active shift"
                  >
                    <span>กะนี้ ({currentBranchShiftStats.totalOrders})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShiftModalBranchId(activeShiftBranch.id);
                      setActualCashInput("");
                      setCloseShiftNotesInput("");
                      setIsCloseShiftModalOpen(true);
                    }}
                    className="h-7 px-2.5 text-[10.5px] font-black text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200/80 rounded-lg cursor-pointer transition-colors"
                    title="Count cash & close current shift"
                  >
                    ปิดกะ (Close Shift)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      window.location.hash = "#reports";
                      setTimeout(() => {
                        window.dispatchEvent(new CustomEvent("open-reports-tab", { detail: { tab: "shift" } }));
                      }, 60);
                    }}
                    className="h-7 px-2 text-[10.5px] font-bold text-slate-600 bg-slate-100 hover:bg-slate-200/80 border border-slate-200/80 rounded-lg cursor-pointer transition-colors flex items-center gap-1"
                    title="Open Shift Report"
                  >
                    <History size={11} />
                    <span className="hidden xl:inline">Shift Report</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-50/90 border border-amber-200/90 shadow-2xs shrink-0 print:hidden">
                  <ShieldAlert size={14} className="text-amber-600 shrink-0" />
                  <span className="text-[11px] font-bold text-amber-900">
                    {getBranchShortName(activeShiftBranch.name)}: ยังไม่เปิดกะ
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShiftModalBranchId(activeShiftBranch.id);
                      setStartingCashInput("");
                      setOpenShiftNotesInput("");
                      setIsOpenShiftModalOpen(true);
                    }}
                    className="h-7 px-2.5 text-[10.5px] font-black text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer transition-colors shadow-2xs"
                  >
                    + เปิดกะลิ้นชัก
                  </button>
                </div>
              )
            )}
            {!activeShiftBranch && shopLocations.some(s => s.isPosEnabled) && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white border border-slate-200/90 shadow-2xs shrink-0 print:hidden">
                <Banknote size={14} className="text-emerald-600 shrink-0" />
                <span className="text-[11px] font-bold text-slate-700">
                  กะที่เปิดอยู่: {allOpenShifts.length}/{shopLocations.filter(s => s.isPosEnabled).length} สาขา
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const firstPosBranch = shopLocations.find(s => s.isPosEnabled);
                    if (firstPosBranch) {
                      setShiftModalBranchId(firstPosBranch.id);
                      const openSh = getOpenShiftForBranch(firstPosBranch.id);
                      if (openSh) {
                        setActualCashInput("");
                        setCloseShiftNotesInput("");
                        setIsCloseShiftModalOpen(true);
                      } else {
                        setStartingCashInput("");
                        setOpenShiftNotesInput("");
                        setIsOpenShiftModalOpen(true);
                      }
                    }
                  }}
                  className="h-7 px-2 text-[10.5px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 rounded-lg cursor-pointer transition-colors"
                >
                  จัดการกะ
                </button>
                <button
                  type="button"
                  onClick={() => {
                    window.location.hash = "#reports";
                    setTimeout(() => {
                      window.dispatchEvent(new CustomEvent("open-reports-tab", { detail: { tab: "shift" } }));
                    }, 60);
                  }}
                  className="h-7 px-2 text-[10.5px] font-bold text-slate-600 bg-slate-100 hover:bg-slate-200/80 border border-slate-200/80 rounded-lg cursor-pointer transition-colors flex items-center gap-1"
                >
                  <BarChart3 size={11} />
                  <span>Shift Report</span>
                </button>
              </div>
            )}

            {viewMode === "list" && (
              <div className="flex gap-1.5 shrink-0 print:hidden">
                {systemSettings?.cashDrawerShowManualButton !== "false" && (
                  <button
                    onClick={async () => {
                      const { kickCashDrawer } = await import("@/lib/cash-drawer");
                      const res = await kickCashDrawer();
                      if (res.success) {
                        toast.success("Cash drawer opened");
                      } else {
                        toast.error(res.error || "Failed to open cash drawer. Please check device pairing.");
                      }
                    }}
                    className="flex items-center gap-1.5 px-3 h-9 text-xs font-semibold rounded-xl bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200/80 transition-colors shadow-2xs cursor-pointer"
                    title="Open Cash Drawer"
                  >
                    <Banknote size={14} />
                    <span className="hidden sm:inline">Open Drawer</span>
                  </button>
                )}
                <button
                  onClick={exportToCSV}
                  className="flex items-center gap-1.5 px-3 h-9 text-xs font-semibold rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200/80 transition-colors shadow-2xs cursor-pointer"
                  title="Export as CSV"
                >
                  <Download size={14} />
                  <span className="hidden sm:inline">Excel</span>
                </button>
                <button
                  onClick={printToPDF}
                  className="flex items-center gap-1.5 px-3 h-9 text-xs font-semibold rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200/80 transition-colors shadow-2xs cursor-pointer"
                  title="Print to PDF"
                >
                  <Printer size={14} />
                  <span className="hidden sm:inline">PDF</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowDailySale(true)}
              className="flex items-center gap-1.5 px-3 h-9 text-xs font-bold rounded-xl bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200/80 transition-colors shadow-2xs cursor-pointer shrink-0 print:hidden"
              title="Daily Sales Summary (Shop Paid & Top-up)"
            >
              <Banknote size={14} className="text-indigo-600" />
              <span>Daily Sales</span>
            </button>

            <div className="flex rounded-xl border border-slate-200/90 bg-slate-100/90 p-1 shrink-0">
              <button
                onClick={() => setViewMode("kanban")}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${viewMode === "kanban" ? "bg-white text-indigo-700 shadow-2xs font-bold" : "text-slate-500 hover:text-slate-800"}`}
              >
                <LayoutGrid size={14} />
                Board
              </button>
              <button
                onClick={() => setViewMode("list")}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${viewMode === "list" ? "bg-white text-indigo-700 shadow-2xs font-bold" : "text-slate-500 hover:text-slate-800"}`}
              >
                <LayoutList size={14} />
                Table
              </button>
              <button
                onClick={() => setViewMode("topup")}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${viewMode === "topup" ? "bg-white text-indigo-700 shadow-2xs font-bold" : "text-slate-500 hover:text-slate-800"}`}
                title="ดูรายการ Top-Up ทั้งหมด และเช็คสถานะการชำระผ่าน Beam"
              >
                <Wallet size={14} />
                <span>Top-Up</span>
                {pendingBeamTopUpCount > 0 && (
                  <span className="px-1.5 py-0 rounded-full text-[10px] font-black bg-amber-500 text-white leading-tight">
                    {pendingBeamTopUpCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Policy C Shift Guard Overlay for Shift-Enabled Branch */}
        {isShiftEnabledForActiveBranch && activeShiftBranch && hasLoadedShift && !shiftSpectatorBypass && (isShiftFromPreviousDay || !currentBranchShift) && (
          <div className="bg-white rounded-2xl border-2 border-indigo-200/90 shadow-xl p-6 sm:p-8 max-w-xl mx-auto my-6 relative overflow-hidden">
            <div className={`absolute top-0 left-0 right-0 h-1.5 ${isShiftFromPreviousDay ? "bg-gradient-to-r from-rose-500 to-amber-500" : "bg-gradient-to-r from-emerald-500 to-teal-500"}`} />
            {isShiftFromPreviousDay && currentBranchShift ? (
              <div className="text-center space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
                  <ShieldAlert size={28} />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-900">
                    ตรวจพบกะค้างของวันก่อนหน้า ({getBranchShortName(activeShiftBranch.name)})
                  </h3>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    มีกะลิ้นชักเงินสดของวันที่ <strong>{format(new Date(currentBranchShift.openedAt), "dd/MM/yyyy HH:mm")}</strong> (โดย {currentBranchShift.userName}) ที่ยังไม่ได้ปิดกะ
                    กรุณาตรวจนับเงินสดในลิ้นชักและกดปิดกะเก่าก่อนเริ่มสร้างบิลหรือรับชำระเงินในวันนี้
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200/80 text-xs">
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase">เงินทอนตั้งต้น</div>
                    <div className="font-black text-slate-800 mt-0.5">฿{currentBranchShift.startingCash.toLocaleString()}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase">รับเงินสดในกะ</div>
                    <div className="font-black text-emerald-600 mt-0.5">+฿{currentBranchShiftStats.cashSales.toLocaleString()}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase">เงินสดควรมีในลิ้นชัก</div>
                    <div className="font-black text-indigo-700 mt-0.5">฿{currentBranchShiftStats.expectedCash.toLocaleString()}</div>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
                  <Button
                    type="button"
                    onClick={() => {
                      setShiftModalBranchId(activeShiftBranch.id);
                      setActualCashInput("");
                      setCloseShiftNotesInput("");
                      setIsCloseShiftModalOpen(true);
                    }}
                    className="h-10 px-6 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl cursor-pointer shadow-md flex items-center justify-center gap-2"
                  >
                    <Banknote size={16} />
                    <span>ปิดกะค้างและนับเงินสด (Close Pending Shift)</span>
                  </Button>
                  {isCsoOrAdmin && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setShiftSpectatorBypass(true)}
                      className="h-10 px-4 text-xs font-bold text-slate-600 border-slate-200 rounded-xl cursor-pointer"
                    >
                      ดูบอร์ดงานก่อน (View Board)
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={handleOpenBranchShiftSubmit} className="space-y-4">
                <div className="text-center">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto mb-3">
                    <Banknote size={28} />
                  </div>
                  <h3 className="text-lg font-black text-slate-900">
                    เปิดรอบลิ้นชักเงินสดประจำวัน ({getBranchShortName(activeShiftBranch.name)})
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    กรุณาระบุเงินทอนตั้งต้นในลิ้นชัก (Starting Float) เพื่อเปิดกะก่อนสร้างบิลหรือรับชำระเงินในระบบ All Jobs และ POS
                  </p>
                </div>

                <div className="space-y-3 bg-slate-50/80 p-4 rounded-xl border border-slate-200/80">
                  <div>
                    <Label className="text-xs font-bold text-slate-700">
                      เงินทอนเริ่มต้นในลิ้นชัก (Starting Cash Float ฿) *
                    </Label>
                    <div className="relative mt-1">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-black text-slate-400">฿</span>
                      <Input
                        type="number"
                        step="any"
                        min="0"
                        required
                        placeholder="0.00"
                        value={startingCashInput}
                        onChange={(e) => setStartingCashInput(e.target.value)}
                        className="pl-8 h-10 bg-white border-slate-200 font-black text-base text-slate-900 rounded-xl"
                      />
                    </div>
                  </div>
                  <div>
                    <Label className="text-xs font-bold text-slate-700">
                      หมายเหตุเปิดกะ (Optional Notes)
                    </Label>
                    <Input
                      type="text"
                      placeholder="เช่น นับเงินทอนครบถ้วน..."
                      value={openShiftNotesInput}
                      onChange={(e) => setOpenShiftNotesInput(e.target.value)}
                      className="mt-1 h-9 bg-white border-slate-200 text-xs rounded-xl"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
                  <Button
                    type="submit"
                    disabled={isShiftSubmitting}
                    className="h-10 px-6 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl cursor-pointer shadow-md flex-1 flex items-center justify-center gap-2"
                  >
                    {isShiftSubmitting ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                    <span>เปิดกะและเริ่มงาน (Open Shift)</span>
                  </Button>
                  {isCsoOrAdmin && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setShiftSpectatorBypass(true)}
                      className="h-10 px-4 text-xs font-bold text-slate-600 border-slate-200 rounded-xl cursor-pointer"
                    >
                      ดูบอร์ดงานอย่างเดียว (Spectator)
                    </Button>
                  )}
                </div>
              </form>
            )}
          </div>
        )}

        {/* Clean Two-Row SaaS Command & Filter Bar */}
        {viewMode !== "topup" && (
        <div className="bg-white rounded-2xl border border-slate-200/85 shadow-2xs p-3.5 space-y-3 print:hidden">
          {/* Row 1: Search, Date Range, Job Source, and Quick Billing/Stuck Toggles */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[220px] sm:max-w-[360px] lg:max-w-[420px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <Input 
                  placeholder="Search order #, bill #, customer, phone..." 
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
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

              {/* Date Filter Segmented Pill */}
              <div className="inline-flex rounded-xl border border-slate-200/80 bg-slate-100/80 p-0.5 h-9 items-center text-xs shrink-0" role="group">
                <button
                  type="button"
                  onClick={() => setDateFilter("today")}
                  className={`h-full px-3 rounded-lg font-semibold transition-all cursor-pointer ${dateFilter === "today" ? "bg-white text-indigo-700 shadow-2xs font-bold" : "text-slate-500 hover:text-slate-800"}`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setDateFilter("yesterday")}
                  className={`h-full px-3 rounded-lg font-semibold transition-all cursor-pointer ${dateFilter === "yesterday" ? "bg-white text-indigo-700 shadow-2xs font-bold" : "text-slate-500 hover:text-slate-800"}`}
                >
                  Yesterday
                </button>
                <button
                  type="button"
                  onClick={() => setDateFilter("custom")}
                  className={`h-full px-3 rounded-lg font-semibold transition-all cursor-pointer ${dateFilter === "custom" ? "bg-white text-indigo-700 shadow-2xs font-bold" : "text-slate-500 hover:text-slate-800"}`}
                >
                  Custom
                </button>
              </div>

              {dateFilter === "custom" && (
                <div className="flex items-center gap-1.5">
                  <Input 
                    type="date" 
                    className="w-[128px] text-xs h-9 bg-slate-50/70 rounded-xl border-slate-200/80" 
                    value={startDate} 
                    onChange={e => setStartDate(e.target.value)} 
                  />
                  <span className="text-slate-400 text-xs font-medium">–</span>
                  <Input 
                    type="date" 
                    className="w-[128px] text-xs h-9 bg-slate-50/70 rounded-xl border-slate-200/80" 
                    value={endDate} 
                    onChange={e => setEndDate(e.target.value)} 
                  />
                </div>
              )}

              {/* Job Source Filter: ALL | ONLINE | POS (locked to Walk-In Only when logged in at 15SR) */}
              {is15SrWalkInOnlyMode ? (
                <div
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-bold shrink-0"
                  title="สาขา 15 Sukhumvit Residences แสดงเฉพาะงาน Walk-In (POS) เท่านั้น"
                >
                  <Monitor size={12} className="text-emerald-600 shrink-0" />
                  <span>Walk-In Only</span>
                  <Lock size={11} className="text-emerald-500 shrink-0" />
                </div>
              ) : (
                <div className="inline-flex rounded-xl border border-slate-200/80 bg-slate-100/80 p-0.5 h-9 items-center text-xs font-bold shrink-0">
                  <button
                    type="button"
                    onClick={() => setJobSourceFilter("ALL")}
                    className={`h-full px-2.5 rounded-lg transition-all cursor-pointer font-semibold flex items-center justify-center ${
                      jobSourceFilter === "ALL"
                        ? "bg-white text-slate-900 shadow-2xs font-bold"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    ALL
                  </button>
                  <button
                    type="button"
                    onClick={() => setJobSourceFilter("ONLINE")}
                    className={`h-full px-2.5 rounded-lg transition-all cursor-pointer font-semibold flex items-center justify-center ${
                      jobSourceFilter === "ONLINE"
                        ? "bg-white text-indigo-600 shadow-2xs font-bold"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    ONLINE
                  </button>
                  <button
                    type="button"
                    onClick={() => setJobSourceFilter("POS")}
                    className={`h-full px-2.5 rounded-lg transition-all cursor-pointer font-semibold flex items-center justify-center ${
                      jobSourceFilter === "POS"
                        ? "bg-white text-amber-600 shadow-2xs font-bold"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    POS
                  </button>
                </div>
              )}
            </div>

            {/* Quick Action Filter Pills: No Bill Issued | Bill Not Sent | Stuck */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {/* 1. CSO Paid (Sky Blue) */}
              <button
                type="button"
                onClick={() => setCsoPaidFilter(prev => prev === "PAID" ? "ALL" : "PAID")}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  csoPaidFilter === "PAID"
                    ? "bg-sky-600 text-white border-sky-600 shadow-xs"
                    : "bg-sky-50/90 text-sky-800 border-sky-200/90 hover:bg-sky-100/80"
                }`}
                title="Show orders where Customer has Paid and CSO confirmed Paid (ลูกค้าชำระเงินแล้ว / CSO กด Paid)"
              >
                <CheckCircle2 size={13} className={csoPaidFilter === "PAID" ? "text-white" : "text-sky-600"} />
                <span>CSO Paid</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  csoPaidFilter === "PAID" ? "bg-white/20 text-white" : "bg-sky-200/90 text-sky-900"
                }`}>
                  {csoOverviewCounts.csoPaidTotal}
                </span>
              </button>

              {/* 2. Shop Unpaid (Orange) */}
              <button
                type="button"
                onClick={() => setCsoPaidFilter(prev => prev === "SHOP_UNPAID" ? "ALL" : "SHOP_UNPAID")}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  csoPaidFilter === "SHOP_UNPAID"
                    ? "bg-orange-600 text-white border-orange-600 shadow-xs"
                    : "bg-orange-50/90 text-orange-800 border-orange-200/90 hover:bg-orange-100/80"
                }`}
                title="Show all bills / orders where the Shop is NOT paid yet (หน้าร้านยังไม่ได้รับชำระเงิน)"
              >
                <Banknote size={12} className={csoPaidFilter === "SHOP_UNPAID" ? "text-white" : "text-orange-600"} />
                <span>Shop Unpaid</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  csoPaidFilter === "SHOP_UNPAID" ? "bg-white/20 text-white" : "bg-orange-200/90 text-orange-950"
                }`}>
                  {csoOverviewCounts.shopUnpaidTotal}
                </span>
              </button>

              {/* 3. CSO Paid • Shop Unpaid (or POS Shop Unpaid for 15SR Walk-In Only mode) with 3-state Siren/Alert for Branch Managers */}
              {(() => {
                const isPosAlertMode = is15SrWalkInOnlyMode;
                const filterKey = isPosAlertMode ? "POS_SHOP_UNPAID" : "CSO_PAID_SHOP_UNPAID";
                const label = isPosAlertMode ? "POS Shop Unpaid" : "CSO Paid • Shop Unpaid";
                const pendingCount = isPosAlertMode
                  ? csoOverviewCounts.posShopUnpaidTotal
                  : csoOverviewCounts.csoPaidShopUnpaidTotal;
                const hasPendingShopPay = pendingCount > 0;
                const isSelected = csoPaidFilter === filterKey;
                const showManagerAlertStyle = isPosAlertMode || (isBranchManager && !isAdmin);
                const isSirenMode = showManagerAlertStyle && hasPendingShopPay && isAfterSixPm;

                if (!showManagerAlertStyle) {
                  return (
                    <button
                      type="button"
                      onClick={() => setCsoPaidFilter(prev => prev === filterKey ? "ALL" : filterKey)}
                      className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                        isSelected
                          ? "bg-teal-600 text-white border-teal-600 shadow-xs"
                          : "bg-teal-50/90 text-teal-800 border-teal-200/90 hover:bg-teal-100/80"
                      }`}
                      title="Customer has paid CSO, waiting for Shop settlement (CSO รับเงินแล้ว • หน้าร้านรอเคลียร์เงิน)"
                    >
                      <Wallet size={12} className={isSelected ? "text-white" : "text-teal-600"} />
                      <span>{label}</span>
                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                        isSelected ? "bg-white/20 text-white" : "bg-teal-200/90 text-teal-950"
                      }`}>
                        {pendingCount}
                      </span>
                    </button>
                  );
                }

                return (
                  <>
                    {isSirenMode && (
                      <style>{`
                        @keyframes tlsCsoShopSirenStrobe {
                          0%, 100% {
                            background-color: #dc2626;
                            border-color: #ef4444;
                            color: #ffffff;
                            box-shadow: 0 0 24px 7px rgba(239, 68, 68, 0.88), 0 0 0 3px rgba(248, 113, 113, 0.55);
                            transform: scale(1.02);
                          }
                          50% {
                            background-color: #facc15;
                            border-color: #f59e0b;
                            color: #7f1d1d;
                            box-shadow: 0 0 28px 9px rgba(250, 204, 21, 0.95), 0 0 0 5px rgba(251, 191, 36, 0.6);
                            transform: scale(1.05);
                          }
                        }
                        .tls-cso-shop-siren {
                          animation: tlsCsoShopSirenStrobe 0.65s infinite steps(2, jump-none);
                        }
                      `}</style>
                    )}
                    <button
                      type="button"
                      onClick={() => setCsoPaidFilter(prev => prev === filterKey ? "ALL" : filterKey)}
                      className={`relative inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] border transition-all cursor-pointer ${
                        !hasPendingShopPay
                          ? isSelected
                            ? "font-extrabold bg-emerald-950 text-white border-emerald-950 ring-2 ring-emerald-700 ring-offset-1 shadow-xs"
                            : "font-extrabold bg-emerald-800 hover:bg-emerald-900 text-emerald-50 border-emerald-900 shadow-xs"
                          : isSirenMode
                            ? `font-black border-2 tls-cso-shop-siren ${isSelected ? "ring-2 ring-red-900 ring-offset-1" : ""}`
                            : isSelected
                              ? "font-bold bg-rose-600 text-white border-rose-600 shadow-xs"
                              : "font-bold bg-rose-50/95 hover:bg-rose-100/90 text-rose-700 border-rose-200/90"
                      }`}
                      title={
                        isPosAlertMode
                          ? !hasPendingShopPay
                            ? "เคลียร์ครบแล้ว: ไม่มีบิล POS (Walk-In) ที่ค้างกด Pay หน้าร้าน"
                            : isSirenMode
                              ? `🚨 หลัง 18:00 น.! ยังมี ${pendingCount} บิล POS (Walk-In) ที่หน้าร้านยังไม่ได้กด Pay!`
                              : `มี ${pendingCount} บิล POS (Walk-In) รอหน้าร้านกด Pay`
                          : !hasPendingShopPay
                            ? "เคลียร์ครบแล้ว: ไม่มีบิล CSO Paid ที่ค้างกด Pay หน้าร้าน"
                            : isSirenMode
                              ? `🚨 หลัง 18:00 น.! ยังมี ${pendingCount} บิลที่ CSO รับเงินแล้ว แต่หน้าร้านยังไม่ได้กด Pay!`
                              : `มี ${pendingCount} บิลที่ CSO รับเงินแล้ว รอหน้าร้านกด Pay`
                      }
                    >
                      {isSirenMode && (
                        <span className="pointer-events-none absolute -inset-1 rounded-xl border-2 border-red-500 animate-ping opacity-75" />
                      )}
                      {!hasPendingShopPay ? (
                        <CheckCircle2 size={13} className="text-emerald-300 shrink-0" />
                      ) : isSirenMode ? (
                        <AlertCircle size={13} className="shrink-0" />
                      ) : (
                        <Wallet size={12} className={isSelected ? "text-white" : "text-rose-500"} />
                      )}
                      <span>{label}</span>
                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                        !hasPendingShopPay
                          ? "bg-emerald-950/60 text-emerald-100"
                          : isSirenMode
                            ? "bg-white text-red-700 shadow-xs"
                            : isSelected
                              ? "bg-white/20 text-white"
                              : "bg-rose-200/80 text-rose-900"
                      }`}>
                        {pendingCount}
                      </span>
                    </button>
                  </>
                );
              })()}

              {/* 4. Rider Cash (Emerald Green) */}
              <button
                type="button"
                onClick={() => setCsoPaidFilter(prev => prev === "RIDER_CASH" ? "ALL" : "RIDER_CASH")}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  csoPaidFilter === "RIDER_CASH"
                    ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                    : "bg-emerald-50/90 text-emerald-800 border-emerald-200/90 hover:bg-emerald-100/80"
                }`}
                title={`Delivery Rider Cash Collection: ${csoOverviewCounts.riderCashTotal} orders (฿${Math.round(csoOverviewCounts.riderCashPendingAmount).toLocaleString()} pending collection)`}
              >
                <Banknote size={13} className={csoPaidFilter === "RIDER_CASH" ? "text-white" : "text-emerald-600"} />
                <span>Rider Cash</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  csoPaidFilter === "RIDER_CASH" ? "bg-white/20 text-white" : "bg-emerald-200/90 text-emerald-950"
                }`}>
                  {csoOverviewCounts.riderCashTotal}
                </span>
              </button>

              {/* 4b. Express 50% (Exp50) */}
              <button
                type="button"
                onClick={() => setExpressFilter(prev => prev === "EXP50" ? "ALL" : "EXP50")}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  expressFilter === "EXP50"
                    ? "bg-amber-500 text-white border-amber-500 shadow-xs"
                    : "bg-amber-50/90 text-amber-900 border-amber-200/90 hover:bg-amber-100/80"
                }`}
                title="Show Express 50% Surcharge orders (งานด่วน 50%)"
              >
                <Zap size={13} className={expressFilter === "EXP50" ? "text-white" : "text-amber-600"} />
                <span>Exp50</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  expressFilter === "EXP50" ? "bg-white/20 text-white" : "bg-amber-200/90 text-amber-950"
                }`}>
                  {csoOverviewCounts.exp50Total}
                </span>
              </button>

              {/* 4c. Express 100% (Exp100) */}
              <button
                type="button"
                onClick={() => setExpressFilter(prev => prev === "EXP100" ? "ALL" : "EXP100")}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  expressFilter === "EXP100"
                    ? "bg-rose-600 text-white border-rose-600 shadow-xs"
                    : "bg-rose-50/90 text-rose-800 border-rose-200/90 hover:bg-rose-100/80"
                }`}
                title="Show Express 100% Surcharge orders (งานด่วนพิเศษ 100%)"
              >
                <Zap size={13} className={expressFilter === "EXP100" ? "text-white" : "text-rose-600"} />
                <span>Exp100</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  expressFilter === "EXP100" ? "bg-white/20 text-white" : "bg-rose-200/90 text-rose-950"
                }`}>
                  {csoOverviewCounts.exp100Total}
                </span>
              </button>

              {/* 5. No Bill Issued (Amber / Gold) */}
              <button
                type="button"
                onClick={() => setBillingFilterMode(prev => prev === "NO_BILL" ? "ALL" : "NO_BILL")}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  billingFilterMode === "NO_BILL"
                    ? "bg-amber-600 text-white border-amber-600 shadow-xs"
                    : "bg-amber-50/90 text-amber-900 border-amber-200/90 hover:bg-amber-100/80"
                }`}
                title="Show orders that have not issued any bill yet"
              >
                <FileWarning size={13} className={billingFilterMode === "NO_BILL" ? "text-white" : "text-amber-600"} />
                <span>No Bill Issued</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  billingFilterMode === "NO_BILL" ? "bg-white/20 text-white" : "bg-amber-200/90 text-amber-950"
                }`}>
                  {billingOverview.noBillCount}
                </span>
              </button>

              {/* 6. Bill Not Sent (Violet / Purple) */}
              <button
                type="button"
                onClick={() => setBillingFilterMode(prev => prev === "UNSENT_BILL" ? "ALL" : "UNSENT_BILL")}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  billingFilterMode === "UNSENT_BILL"
                    ? "bg-violet-600 text-white border-violet-600 shadow-xs"
                    : "bg-violet-50/90 text-violet-800 border-violet-200/90 hover:bg-violet-100/80"
                }`}
                title="Show orders where the bill has not been sent to the customer yet"
              >
                <Send size={12} className={billingFilterMode === "UNSENT_BILL" ? "text-white" : "text-violet-600"} />
                <span>Bill Not Sent</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  billingFilterMode === "UNSENT_BILL" ? "bg-white/20 text-white" : "bg-violet-200/90 text-violet-900"
                }`}>
                  {billingOverview.unsentBillCount}
                </span>
              </button>

              {/* 6.5 Delivery Photo Not Sent (Cyan / Indigo) */}
              <button
                type="button"
                onClick={() => {
                  setBillingFilterMode(prev => {
                    const next = prev === "UNSENT_PHOTO" ? "ALL" : "UNSENT_PHOTO";
                    if (next === "UNSENT_PHOTO") {
                      const hasDeliveryUnsent = jobs.some(j => j.status === "delivery" && isRiderDeliveryCompletedJob(j) && !getJobBillingMeta(j).isDeliveryPhotoSent);
                      setActiveKanbanColumn(hasDeliveryUnsent ? "delivery" : "completed");
                    }
                    return next;
                  });
                }}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  billingFilterMode === "UNSENT_PHOTO"
                    ? "bg-cyan-600 text-white border-cyan-600 shadow-xs"
                    : "bg-cyan-50/90 text-cyan-900 border-cyan-200/90 hover:bg-cyan-100/80"
                }`}
                title="Show completed delivery orders where the delivery photo has not been sent to the customer yet"
              >
                <Camera size={13} className={billingFilterMode === "UNSENT_PHOTO" ? "text-white" : "text-cyan-600"} />
                <span>Photo Not Sent</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  billingFilterMode === "UNSENT_PHOTO" ? "bg-white/20 text-white" : "bg-cyan-200/90 text-cyan-950"
                }`}>
                  {billingOverview.unsentPhotoCount}
                </span>
              </button>

              {/* 7. Stuck (Rose / Red) */}
              <button
                type="button"
                onClick={() => setStuckOnly(prev => !prev)}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  stuckOnly
                    ? "bg-rose-600 text-white border-rose-600 shadow-xs"
                    : "bg-rose-50/90 text-rose-800 border-rose-200/90 hover:bg-rose-100/80"
                }`}
                title="Show only Stuck orders"
              >
                <AlertCircle size={12} className={stuckOnly ? "text-white" : "text-rose-600"} />
                <span>Stuck</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                  stuckOnly ? "bg-white/20 text-white" : "bg-rose-200/90 text-rose-900"
                }`}>
                  {billingOverview.stuckCount}
                </span>
              </button>
            </div>
          </div>

          {/* Row 2: Secondary Dropdowns & Visibility Toggles */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-2">
              <BranchFilterDropdown
                branches={allowedBranches}
                selectedIds={isAreaRestricted ? effectiveSelectedBranchIds : selectedBranchIds}
                onChange={(ids) => {
                  setSelectedBranchIds(ids);
                  if (typeof window !== "undefined" && user?.id && !isSimulating) {
                    try {
                      localStorage.setItem(`tls_alljobs_branches_${user.id}`, JSON.stringify(ids));
                    } catch {}
                  }
                }}
                placeholder={isAreaRestricted && allowedBranches.length === 1 ? getCleanBranchName(allowedBranches[0]?.name) : "All Branches"}
              />

              <select
                value={selectedBrand}
                onChange={(e) => setSelectedBrand(e.target.value as any)}
                className="h-8 px-2.5 text-xs font-semibold border border-slate-200/80 rounded-xl hover:bg-white bg-slate-50/70 text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer transition-colors"
              >
                <option value="ALL">All Brands</option>
                <option value="that_laundry_shop">That Laundry Shop</option>
                <option value="noname_laundry">Noname Laundry</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="h-8 px-2.5 text-xs font-semibold border border-slate-200/80 rounded-xl hover:bg-white bg-slate-50/70 text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer transition-colors"
              >
                <option value="all">All Stages</option>
                <option value="tba">TBA</option>
                <option value="pending">Pending</option>
                <option value="pickup">Pickup</option>
                <option value="billing">Billing</option>
                <option value="process">Process</option>
                <option value="delivery">Delivery</option>
                <option value="completed">Completed</option>
                <option value="cancel">Cancelled</option>
                <option value="return">Returned</option>
              </select>

              <select
                value={paymentChannelFilter}
                onChange={(e) => setPaymentChannelFilter(e.target.value)}
                className="h-8 text-xs border border-slate-200/80 rounded-xl px-2.5 bg-slate-50/70 hover:bg-white font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer text-slate-700 transition-colors"
              >
                <option value="ALL">All Payments</option>
                <option value="STATUS_CSO_PAID">🔵 CSO Paid (Customer Paid)</option>
                <option value="STATUS_CSO_UNPAID">⚪ CSO Unpaid (Pending)</option>
                <option value="STATUS_SHOP_UNPAID">🟠 Shop Unpaid (หน้าร้านยังไม่ได้รับชำระ)</option>
                <option value="STATUS_CSO_PAID_SHOP_UNPAID">🟢 CSO Paid • Shop Unpaid</option>
                <option value="STATUS_RIDER_CASH">💵 Rider Cash / COD (ไรเดอร์เก็บเงินสด)</option>
                <option disabled>──────────</option>
                {availablePaymentChannels.map(channel => (
                  <option key={channel} value={channel}>{channel}</option>
                ))}
              </select>

              <select
                value={selectedRiderId}
                onChange={(e) => setSelectedRiderId(e.target.value)}
                className="h-8 text-xs border border-slate-200/80 rounded-xl px-2.5 bg-slate-50/70 hover:bg-white font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer text-slate-700 transition-colors"
                title="Filter jobs assigned to a specific Rider or 3rd-Party Vendor"
              >
                <option value="ALL">All Riders</option>
                <optgroup label="3rd-Party Vendors">
                  <option value={FILTER_ALL_THIRD_PARTY}>📦 All 3rd-Party Vendors</option>
                  {THIRD_PARTY_VENDOR_OPTIONS.map((v) => (
                    <option key={v.id} value={v.id}>🛵 {v.label} (3rd Party)</option>
                  ))}
                </optgroup>
                <optgroup label="In-House Riders">
                  {riders.filter(r => r.isActive !== false).map(r => (
                    <option key={r.id} value={r.id}>🛵 {r.nickname || r.name}</option>
                  ))}
                </optgroup>
              </select>

              {(searchTerm || statusFilter !== "all" || paymentChannelFilter !== "ALL" || billingFilterMode !== "ALL" || stuckOnly || csoPaidFilter !== "ALL" || expressFilter !== "ALL" || (!is15SrWalkInOnlyMode && jobSourceFilter !== "ALL") || selectedRiderId !== "ALL") && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm("");
                    setStatusFilter("all");
                    setPaymentChannelFilter("ALL");
                    setBillingFilterMode("ALL");
                    setCsoPaidFilter("ALL");
                    setExpressFilter("ALL");
                    setSelectedRiderId("ALL");
                    setStuckOnly(false);
                    setJobSourceFilter("ALL");
                  }}
                  className="h-8 px-2.5 text-[11px] font-bold text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer inline-flex items-center gap-1"
                >
                  <XCircle size={12} />
                  <span>Reset</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowCompleted(!showCompleted)}
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl text-[11px] font-semibold border transition-all cursor-pointer ${
                  showCompleted
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200/90"
                    : "bg-slate-50 text-slate-400 border-slate-200/70 hover:text-slate-600"
                }`}
              >
                <CheckCircle2 size={12} className={showCompleted ? "text-emerald-600" : "text-slate-400"} />
                <span>Show Completed</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCancelled(!showCancelled)}
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl text-[11px] font-semibold border transition-all cursor-pointer ${
                  showCancelled
                    ? "bg-rose-50 text-rose-700 border-rose-200/90"
                    : "bg-slate-50 text-slate-400 border-slate-200/70 hover:text-slate-600"
                }`}
              >
                <XCircle size={12} className={showCancelled ? "text-rose-500" : "text-slate-400"} />
                <span>Show Cancelled</span>
              </button>
            </div>
          </div>
        </div>
        )}

      {viewMode === "topup" ? (
        <AdminAllJobsTopUpTab
          shopLocations={shopLocations}
          selectedBranchIds={effectiveSelectedBranchIds}
          allBranchesSelected={effectiveSelectedBranchIds.length >= (isAreaRestricted ? allowedBranches.length : shopLocations.length)}
          onPendingCountChange={setPendingBeamTopUpCount}
          onTopUp={onTopUp}
        />
      ) : viewMode === "list" ? (
      <div 
        style={zoomLevel !== 100 ? ({ zoom: `${zoomLevel}%` } as React.CSSProperties) : undefined}
        className="rounded-2xl border border-slate-200/90 bg-white shadow-2xs overflow-x-auto print:overflow-visible print:border-none print:shadow-none"
      >
        <Table className="print:text-xs">
          <TableHeader>
            <TableRow className="bg-slate-50/90 hover:bg-slate-50/90 border-b border-slate-200/80">
              <TableHead className="w-[155px] py-3 pl-4 text-[11px] font-bold uppercase tracking-wider text-slate-500">Order & Schedule</TableHead>
              <TableHead className="min-w-[175px] py-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">Customer</TableHead>
              <TableHead className="min-w-[210px] py-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">Route / Address</TableHead>
              <TableHead className="w-[165px] py-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">Billing & Sent Status</TableHead>
              <TableHead 
                className="w-[215px] py-3 text-[11px] font-bold uppercase tracking-wider text-slate-500 cursor-pointer hover:bg-slate-100/80 select-none transition-colors"
                onClick={() => setPaymentSort(prev => prev === 'asc' ? 'desc' : prev === 'desc' ? null : 'asc')}
              >
                <div className="flex items-center gap-1.5">
                  <span>Payment & Status</span>
                  <ArrowUpDown size={12} className={paymentSort ? "text-indigo-600" : "text-slate-400"} />
                </div>
              </TableHead>
              <TableHead className="text-right w-[105px] py-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">Amount</TableHead>
              <TableHead className="w-[145px] py-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">Rider & SLA</TableHead>
              <TableHead className="text-center w-[130px] py-3 pr-4 text-[11px] font-bold uppercase tracking-wider text-slate-500">Stage</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
              {sortedJobs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="h-52 text-center text-slate-500">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <div className="w-11 h-11 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-400">
                        <Search size={22} />
                      </div>
                      <p className="text-sm font-semibold text-slate-600">No orders found matching your filters</p>
                      <p className="text-xs text-slate-400">Try adjusting your date range, search term, or stage filter.</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                <>
                {sortedJobs.slice(0, listVisibleLimit).map((job) => {
                  const createdDate = new Date(job.createdAt);
                  
                  let durationMin = null;
                  if (job.completedAt) {
                    durationMin = differenceInMinutes(new Date(job.completedAt), createdDate);
                  }

                  const matchedCustomer = findMatchingCustomer(customers, {
                    customerId: job.customerId,
                    customerName: job.customerName,
                    customerPhone: job.customerPhone,
                  });

                  const customerDisplayName = job.customerName || "Walk-in Guest";
                  const customerInitials = customerDisplayName
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map(part => part[0]?.toUpperCase() || "")
                    .join("") || "G";

                  const rowBreakdown = getJobPaymentBreakdown(job);
                  const rowIsCsoPaid = Boolean(job.isPaid);
                  const rowIsShopPaid = rowBreakdown.isFullyPaid || Boolean(job.isShopPaid);

                  let rowThemeClass = "hover:bg-indigo-50/25 border-l-[4px] border-l-slate-200/70";
                  if (stuckOnly || job.isStuck) {
                    rowThemeClass = "bg-rose-50/60 hover:bg-rose-100/60 border-l-[4px] border-l-rose-500";
                  } else if (csoPaidFilter === "RIDER_CASH") {
                    rowThemeClass = "bg-emerald-50/35 hover:bg-emerald-50/70 border-l-[4px] border-l-emerald-500";
                  } else if (csoPaidFilter === "CSO_PAID_SHOP_UNPAID") {
                    rowThemeClass = "bg-teal-50/35 hover:bg-teal-50/70 border-l-[4px] border-l-teal-500";
                  } else if (csoPaidFilter === "SHOP_UNPAID") {
                    rowThemeClass = "bg-orange-50/35 hover:bg-orange-50/70 border-l-[4px] border-l-orange-500";
                  } else if (csoPaidFilter === "PAID") {
                    rowThemeClass = "bg-sky-50/35 hover:bg-sky-50/70 border-l-[4px] border-l-sky-500";
                  } else if (billingFilterMode === "NO_BILL") {
                    rowThemeClass = "bg-amber-50/35 hover:bg-amber-50/70 border-l-[4px] border-l-amber-500";
                  } else if (billingFilterMode === "UNSENT_BILL") {
                    rowThemeClass = "bg-violet-50/35 hover:bg-violet-50/70 border-l-[4px] border-l-violet-500";
                  } else if (rowIsCsoPaid && !rowIsShopPaid) {
                    rowThemeClass = "hover:bg-teal-50/25 border-l-[4px] border-l-teal-500";
                  } else if (rowIsCsoPaid && rowIsShopPaid) {
                    rowThemeClass = "hover:bg-sky-50/25 border-l-[4px] border-l-sky-500";
                  } else if (!rowIsShopPaid) {
                    rowThemeClass = "hover:bg-orange-50/25 border-l-[4px] border-l-orange-400";
                  } else {
                    rowThemeClass = "hover:bg-emerald-50/25 border-l-[4px] border-l-emerald-500";
                  }

                  return (
                    <tr
                      key={job.id}
                      onClick={() => { if (onEditJob) onEditJob(job); }}
                      className={`group border-b border-slate-100/90 cursor-pointer transition-colors ${rowThemeClass}`}
                    >
                      {/* Column 1: Order & Schedule */}
                      <TableCell className="align-middle py-3 pl-4">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-[12.5px] font-extrabold text-slate-900 group-hover:text-indigo-700 transition-colors">
                              #{formatJobDisplayId(job.id)}
                            </span>
                            {job.branchId && (() => {
                              const shop = shopLocations.find(s => s.id === job.branchId);
                              const shortName = getBranchShortName(shop?.name);
                              const procBranchId = getJobProcessingBranchId(job);
                              const procShop = procBranchId && procBranchId !== job.branchId ? shopLocations.find(s => s.id === procBranchId) : null;
                              const procShortName = getBranchShortName(procShop?.name);
                              if (!shortName && !procShortName) return null;
                              return (
                                <>
                                  {shortName && (
                                    <span 
                                      title={`Origin Branch: ${shop?.name}`}
                                      className="text-[9px] font-bold uppercase tracking-wider bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded-md truncate max-w-[110px] border border-slate-200/70"
                                    >
                                      {shortName}
                                    </span>
                                  )}
                                  {procShortName && (
                                    <span
                                      title={`Processing Branch (ซักที่สาขา): ${procShop?.name}`}
                                      className="text-[9px] font-extrabold uppercase tracking-wider bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded-md truncate max-w-[125px] border border-indigo-200 inline-flex items-center gap-0.5"
                                    >
                                      <span>➔ {procShortName}</span>
                                    </span>
                                  )}
                                </>
                              );
                            })()}
                            <Badge variant="secondary" className="text-[9px] font-bold bg-purple-50 text-purple-700 border-purple-200/70 px-1.5 py-0 h-4">
                              {job.serviceType === 'wash_iron_fold' ? 'W/I/F' : 'W/F'}
                            </Badge>
                          </div>

                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="text-[10.5px] text-slate-600 inline-flex items-center gap-1 font-semibold bg-slate-50 px-1.5 py-0.5 rounded-md border border-slate-200/70">
                              <Clock size={10} className="text-amber-500 shrink-0" />
                              {format(new Date(job.scheduledAt), "dd MMM, HH:mm")}
                            </span>
                            {(() => {
                              const js = realtimeState.jobSaveStates?.[job.id];
                              const isSavingRow = savingJobIds?.has(job.id) || js?.status === 'saving';
                              if (isSavingRow) {
                                return (
                                  <span className="inline-flex items-center gap-1 text-[9px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded-md animate-pulse">
                                    <RefreshCw size={9} className="animate-spin text-blue-600" />
                                    Saving
                                  </span>
                                );
                              }
                              if (js?.status === 'saved') {
                                return (
                                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-md">
                                    ✓ Saved
                                  </span>
                                );
                              }
                              if (js?.status === 'conflict' || js?.status === 'failed') {
                                return (
                                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded-md">
                                    ⚠ {js.status === 'conflict' ? 'Conflict' : 'Failed'}
                                  </span>
                                );
                              }
                              return null;
                            })()}
                            {job.isStuck && (
                              <Badge className="text-[9px] uppercase font-bold px-1.5 py-0 h-4 bg-red-100 text-red-700 border-red-200 shrink-0">
                                Stuck
                              </Badge>
                            )}
                            {job.source === 'pos' && (
                              <Badge className="text-[9px] uppercase font-bold px-1.5 py-0 h-4 bg-amber-50 text-amber-700 border-amber-200">
                                POS
                              </Badge>
                            )}
                            {job.brand === "noname_laundry" && (
                              <Badge className="text-[9px] font-black px-1.5 py-0 h-4 bg-amber-100 text-amber-900 border-amber-300">
                                Noname
                              </Badge>
                            )}
                            {((job.source as string) === "hotel_qr" ||
                              (job.source as string) === "hotel_reception" ||
                              Boolean(job.createdBy && String(job.createdBy).startsWith("hotel_")) ||
                              Boolean(job.remark && /\[HOTEL\s+(QR|RECEPTION)\s+ORDER/i.test(job.remark))) && (() => {
                              const hotelMatch = job.remark?.match(/Hotel:\s*([^\n(]+)(?:\(([^)]+)\))?/i);
                              const shortLabel = hotelMatch?.[2]?.trim()
                                ? `HOTEL • ${hotelMatch[2].trim().toUpperCase()}`
                                : hotelMatch?.[1]?.trim()
                                ? `HOTEL • ${hotelMatch[1].trim().slice(0, 18).toUpperCase()}`
                                : "HOTEL PARTNER";
                              return (
                                <Badge className="text-[9px] font-black px-1.5 py-0 h-4 bg-[#1d3c96] text-white border-[#142a6e] shadow-2xs shrink-0">
                                  🏨 {shortLabel}
                                </Badge>
                              );
                            })()}
                            {job.remark?.includes("Express 50%") && (
                              <Badge className="text-[9px] font-bold px-1.5 py-0 h-4 bg-orange-50 text-orange-600 border-orange-200">
                                EXP 50%
                              </Badge>
                            )}
                            {job.remark?.includes("Express 100%") && (
                              <Badge className="text-[9px] font-bold px-1.5 py-0 h-4 bg-red-50 text-red-600 border-red-200">
                                EXP 100%
                              </Badge>
                            )}
                            {isSplitDeliveryJob(job) && (
                              <Badge
                                className="text-[9px] uppercase font-black px-1.5 py-0 h-4 bg-purple-100 text-purple-800 border-purple-300 inline-flex items-center gap-1 shrink-0"
                                title={(() => {
                                  const linked = getSplitDeliveryFromJobId(job);
                                  return linked ? `Split Delivery Order (Linked: #${linked})` : "Split Delivery Order";
                                })()}
                              >
                                <Split size={9.5} className="shrink-0" />
                                <span>SPLIT</span>
                              </Badge>
                            )}
                            {isRewashOrNoChargeJob(job) && !isSplitDeliveryJob(job) && (
                              <Badge className="text-[9px] uppercase font-black px-1.5 py-0 h-4 bg-cyan-100 text-cyan-800 border-cyan-300">
                                🔄 REWASH{getRewashFromJobId(job) ? ` #${getRewashFromJobId(job)}` : ""}
                              </Badge>
                            )}
                            {job.refundId && (
                              <Badge className="text-[9px] uppercase font-bold px-1.5 py-0 h-4 bg-rose-100 text-rose-700 border-rose-200">
                                {job.status === "cancel" ? "REFUNDED" : "REFUNDED"}
                              </Badge>
                            )}
                            {(job.refundedFromId || job.id.startsWith("RF-")) && (
                              <Badge className="text-[9px] uppercase font-bold px-1.5 py-0 h-4 bg-blue-100 text-blue-700 border-blue-200">
                                REISSUED
                              </Badge>
                            )}
                            {job.subStatus === 'wash'  && <span title="Washing" className="w-4 h-4 rounded flex items-center justify-center bg-blue-100 text-blue-700 border border-blue-200"><Droplets size={10} /></span>}
                            {job.subStatus === 'dry'   && <span title="Drying" className="w-4 h-4 rounded flex items-center justify-center bg-orange-100 text-orange-700 border border-orange-200"><Wind size={10} /></span>}
                            {job.subStatus === 'iron'  && <span title="Ironing" className="w-4 h-4 rounded flex items-center justify-center bg-indigo-100 text-indigo-700 border border-indigo-200"><Shirt size={10} /></span>}
                            {job.subStatus === 'ready' && <span title="Ready" className="w-4 h-4 rounded flex items-center justify-center bg-emerald-100 text-emerald-700 border border-emerald-200"><CheckCircle2 size={10} /></span>}
                            {systemSettings.enableItemCountQc !== "false" && (() => {
                              const chk = parseJobChecklist(job, systemSettings);
                              const pcs = (chk?.items || []).reduce((s, it) => s + (Number(it.checkerQty) || 0), 0);
                              const activeStaff = chk?.activeAssignee?.staffName;
                              if (!chk || (pcs === 0 && chk.stage !== "recheck_required" && !activeStaff)) return null;
                              const sMeta = getStageMeta(chk.stage);
                              return (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setQuickChecklistJobId(job.id);
                                  }}
                                  title={`${sMeta.label} (${sMeta.labelTh}) • ${pcs} pcs${activeStaff ? ` • Managed by: ${activeStaff}` : ""} — Click to open Item Checklist`}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-black border cursor-pointer transition-transform hover:scale-105 ${sMeta.badgeClass}`}
                                >
                                  <ClipboardCheck size={10} className="shrink-0" />
                                  <span>
                                    {sMeta.labelTh} ({pcs}){activeStaff ? ` • 👤 ${activeStaff}` : ""}
                                  </span>
                                </button>
                              );
                            })()}
                          </div>
                        </div>
                      </TableCell>
                      
                      {/* Column 2: Customer */}
                      <TableCell className="align-middle py-3">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-extrabold shrink-0 border ${
                            matchedCustomer?.isVIP
                              ? "bg-amber-100 text-amber-800 border-amber-300"
                              : matchedCustomer?.isMember
                                ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                : "bg-slate-100 text-slate-600 border-slate-200/80"
                          }`}>
                            {customerInitials}
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-xs text-slate-900 flex items-center gap-1.5 flex-wrap leading-snug">
                              <span className="truncate max-w-[155px]">{customerDisplayName}</span>
                              {matchedCustomer?.isVIP && (
                                <Badge className="text-[8.5px] px-1.5 py-0 h-3.5 bg-gradient-to-r from-amber-200 to-amber-400 text-amber-900 border-none font-black">
                                  VIP
                                </Badge>
                              )}
                              {matchedCustomer?.isMember && (
                                <Badge className="text-[8.5px] px-1.5 py-0 h-3.5 bg-blue-100 text-blue-700 border-none font-bold">
                                  MEMBER
                                </Badge>
                              )}
                            </div>
                            <div className="text-[10.5px] text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                              {(() => {
                                const rawPhone = job.customerPhone && job.customerPhone !== "-" ? job.customerPhone : "";
                                const displayContact = rawPhone || (matchedCustomer?.whatsappId ? `WA: ${matchedCustomer.whatsappId}` : (matchedCustomer?.lineId ? `LINE: ${matchedCustomer.lineId}` : "No Phone"));
                                const bMeta = getJobBillingMeta(job);
                                const chInfo = getCustomerContactChannels(job, matchedCustomer, bMeta);
                                return (
                                  <>
                                    <span className="truncate max-w-[140px]">{displayContact}</span>
                                    {chInfo.hasLine && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const nextChannel = bMeta.contactChannel === "line" ? null : "line";
                                          const nextJson = buildUpdatedAdminNotesJson(job, { contactChannel: nextChannel });
                                          jobStore.updateJobDetails(job.id, { adminNotesJson: nextJson });
                                          toast.success(nextChannel ? "Marked order contact channel as LINE OA 💚" : "Cleared explicit contact channel");
                                        }}
                                        title="Customer contacted via LINE OA (Click to toggle priority)"
                                        className={`inline-flex items-center gap-0.5 text-[8.5px] font-black px-1.5 py-0 rounded border cursor-pointer transition-all ${
                                          chInfo.primary === "line"
                                            ? "bg-[#06C755] text-white border-[#06C755] shadow-2xs"
                                            : "bg-emerald-50 text-[#06C755] border-emerald-200 hover:bg-emerald-100"
                                        }`}
                                      >
                                        <span>LINE OA</span>
                                      </button>
                                    )}
                                    {chInfo.hasWhatsApp && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const nextChannel = bMeta.contactChannel === "whatsapp" ? null : "whatsapp";
                                          const nextJson = buildUpdatedAdminNotesJson(job, { contactChannel: nextChannel });
                                          jobStore.updateJobDetails(job.id, { adminNotesJson: nextJson });
                                          toast.success(nextChannel ? "Marked order contact channel as WhatsApp 💬" : "Cleared explicit contact channel");
                                        }}
                                        title="Customer contacted via WhatsApp (Click to toggle priority)"
                                        className={`inline-flex items-center gap-0.5 text-[8.5px] font-black px-1.5 py-0 rounded border cursor-pointer transition-all ${
                                          chInfo.primary === "whatsapp"
                                            ? "bg-teal-600 text-white border-teal-600 shadow-2xs"
                                            : "bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100"
                                        }`}
                                      >
                                        <span>WhatsApp</span>
                                      </button>
                                    )}
                                    {!chInfo.hasLine && !chInfo.hasWhatsApp && (
                                      <span className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            const nextJson = buildUpdatedAdminNotesJson(job, { contactChannel: "line" });
                                            jobStore.updateJobDetails(job.id, { adminNotesJson: nextJson });
                                            toast.success("Marked order contact channel as LINE OA 💚");
                                          }}
                                          className="text-[8px] font-bold text-slate-400 hover:text-[#06C755] bg-slate-50 hover:bg-emerald-50 px-1 py-0 rounded border border-slate-200 hover:border-emerald-200 cursor-pointer"
                                          title="Click to tag this order as LINE OA"
                                        >
                                          +LINE
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            const nextJson = buildUpdatedAdminNotesJson(job, { contactChannel: "whatsapp" });
                                            jobStore.updateJobDetails(job.id, { adminNotesJson: nextJson });
                                            toast.success("Marked order contact channel as WhatsApp 💬");
                                          }}
                                          className="text-[8px] font-bold text-slate-400 hover:text-teal-700 bg-slate-50 hover:bg-teal-50 px-1 py-0 rounded border border-slate-200 hover:border-teal-200 cursor-pointer"
                                          title="Click to tag this order as WhatsApp"
                                        >
                                          +WA
                                        </button>
                                      </span>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          </div>
                        </div>
                      </TableCell>

                      {/* Column 3: Route / Address (Deduplicates when Pickup & Delivery are identical) */}
                      <TableCell className="align-middle py-3">
                        {(() => {
                          const pLoc = formatLocationWithRoom(job.pickupLocation, matchedCustomer, shopLocations);
                          const dLoc = formatLocationWithRoom(job.dropoffLocation, matchedCustomer, shopLocations);
                          const isSameAddress = pLoc.trim().toLowerCase() === dLoc.trim().toLowerCase();

                          if (isSameAddress) {
                            return (
                              <div className="flex items-start gap-1.5 max-w-[230px]" title={`Pickup & Return: ${pLoc}`}>
                                <MapPin size={13} className="shrink-0 text-emerald-600 mt-0.5" />
                                <div className="min-w-0">
                                  <span className="text-[11.5px] font-medium text-slate-700 leading-snug line-clamp-2">
                                    {pLoc}
                                  </span>
                                  <span className="inline-flex items-center gap-1 mt-0.5 text-[9px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200/70">
                                    รับ-ส่งที่เดียวกัน
                                  </span>
                                </div>
                              </div>
                            );
                          }

                          return (
                            <div className="flex flex-col gap-1 max-w-[230px]">
                              <div className="flex items-center gap-1.5" title={`Pickup: ${pLoc}`}>
                                <span className="text-[8.5px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1 py-0 rounded shrink-0">รับ</span>
                                <span className="text-[11px] text-slate-700 font-medium truncate">{pLoc}</span>
                              </div>
                              <div className="flex items-center gap-1.5" title={`Delivery: ${dLoc}`}>
                                <span className="text-[8.5px] font-extrabold text-rose-700 bg-rose-50 border border-rose-200 px-1 py-0 rounded shrink-0">ส่ง</span>
                                <span className="text-[11px] text-slate-700 font-medium truncate">{dLoc}</span>
                              </div>
                            </div>
                          );
                        })()}
                      </TableCell>

                      {/* Column 4: Billing & Customer Sent Status */}
                      {/* Column 4: Billing & Customer Sent Status */}
                      <TableCell className="align-middle py-3" onClick={(e) => e.stopPropagation()}>
                        {((job.status === "delivery" && isRiderDeliveryJob(job)) || (job.status === "completed" && isRiderDeliveryCompletedJob(job))) && (() => {
                          const bMeta = getJobBillingMeta(job);
                          const hasPhoto = bMeta.hasDeliveryPhoto;
                          const isDelivered = bMeta.isRiderDelivered || hasPhoto || job.status === "completed";
                          const isPhotoSent = bMeta.isDeliveryPhotoSent;
                          const isLoaded = bMeta.isLoadedOnVehicle;
                          const loadedTimeStr = bMeta.loadedOnVehicleAt ? (() => {
                            try { return format(new Date(bMeta.loadedOnVehicleAt), "HH:mm"); } catch { return ""; }
                          })() : "";
                          return (
                            <div className="flex flex-col gap-1 mb-1.5 pb-1.5 border-b border-slate-100">
                              {!isDelivered && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (onEditJob) onEditJob(job);
                                  }}
                                  className={`inline-flex items-center gap-1 text-[9.5px] font-black px-2 py-0.5 rounded-lg border w-fit cursor-pointer transition-colors ${
                                    isLoaded
                                      ? "bg-teal-600 text-white border-teal-700 shadow-2xs"
                                      : "bg-amber-50 text-amber-800 border-amber-300"
                                  }`}
                                  title={
                                    isLoaded
                                      ? `Loaded on vehicle (เอาผ้าขึ้นรถแล้ว)${loadedTimeStr ? ` at ${loadedTimeStr}` : ""}${bMeta.loadedOnVehicleBy ? ` (${bMeta.loadedOnVehicleBy})` : ""}`
                                      : "Waiting for vehicle loading photo (รอถ่ายรูปขึ้นรถ)"
                                  }
                                >
                                  <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    width="12"
                                    height="12"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2.4"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    className="shrink-0"
                                  >
                                    <path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14" />
                                    <path d="m7.5 4.27 9 5.15" />
                                    <polyline points="3.29 7 12 12 20.71 7" />
                                    <line x1="12" x2="12" y1="22" y2="12" />
                                    <path d="M19 22v-7" strokeWidth="2.8" />
                                    <path d="m16 18 3-3 3 3" strokeWidth="2.8" />
                                  </svg>
                                  <span>{isLoaded ? `Loaded (ขึ้นรถแล้ว)${loadedTimeStr ? ` ${loadedTimeStr}` : ""}` : "Wait Load (รอขึ้นรถ)"}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (hasPhoto) {
                                    setDeliveryPhotoPreviewJobId(job.id);
                                  } else if (onEditJob) {
                                    onEditJob(job);
                                  }
                                }}
                                className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-lg border w-fit cursor-pointer transition-colors ${
                                  hasPhoto
                                    ? "bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100/80"
                                    : isDelivered
                                      ? "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100/80"
                                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                                }`}
                                title={hasPhoto ? `Rider Delivered — Click to preview ${bMeta.deliveryPhotoCount} delivery photo(s)` : "Delivery status — Click to open job"}
                              >
                                <Camera size={10.5} className={hasPhoto ? "text-teal-600 shrink-0" : "text-slate-400 shrink-0"} />
                                <span>{hasPhoto ? `Rider Photo (${bMeta.deliveryPhotoCount})` : isDelivered ? "Rider Delivered ✓" : "Out for Delivery"}</span>
                              </button>
                              <div className="flex items-center gap-1 flex-wrap">
                                <button
                                  type="button"
                                  disabled={!canManageJobs}
                                  onClick={(e) => handleToggleDeliveryPhotoSent(job, e)}
                                  className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg border transition-all w-fit ${
                                    !canManageJobs
                                      ? "opacity-60 cursor-not-allowed " + (isPhotoSent ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-cyan-50/70 text-cyan-800 border-cyan-200")
                                      : isPhotoSent
                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 cursor-pointer"
                                        : "bg-cyan-50 text-cyan-800 border-cyan-200 hover:bg-cyan-100/80 cursor-pointer"
                                  }`}
                                  title={isPhotoSent ? "Customer Notified & Photo Sent — Click to unmark" : "Click to mark Delivery Photo as Sent to Customer"}
                                >
                                  {isPhotoSent ? <CheckCircle2 size={10} className="text-emerald-600 shrink-0" /> : <Send size={9.5} className="text-cyan-600 shrink-0" />}
                                  <span>{isPhotoSent ? "Photo Sent ✓" : "Photo Not Sent"}</span>
                                </button>
                                {job.status === "delivery" && canManageJobs && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleMoveJobToColumn(job, "completed");
                                    }}
                                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg border transition-all cursor-pointer ${
                                      isPhotoSent
                                        ? "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-2xs"
                                        : "bg-slate-100 hover:bg-slate-200 text-slate-500 border-slate-200"
                                    }`}
                                    title={isPhotoSent ? "Complete Order (Move to Completed)" : "Mark Photo Sent first before completing order"}
                                  >
                                    <span>Complete ✓</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                        {(() => {
                          const bMeta = getJobBillingMeta(job);
                          return (
                            <div className="flex flex-col gap-1.5">
                              <span
                                onClick={() => onEditJob && onEditJob(job)}
                                className={`inline-flex items-center gap-1.5 text-[10.5px] font-bold px-2 py-0.5 rounded-lg border w-fit cursor-pointer transition-colors ${
                                  bMeta.isBillIssued
                                    ? "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100/80"
                                    : "bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100/80"
                                }`}
                                title={bMeta.isBillIssued ? `Bill Issued: ${bMeta.billIssuedLabel}` : "No bill issued yet — Click to open job"}
                              >
                                {bMeta.isBillIssued ? <FileCheck2 size={11} className="text-emerald-600 shrink-0" /> : <FileWarning size={11} className="text-amber-600 shrink-0" />}
                                <span className="truncate max-w-[125px]">{bMeta.isBillIssued ? bMeta.billIssuedLabel : "No Bill Issued"}</span>
                              </span>
                              <button
                                type="button"
                                disabled={!isCsoOrAdmin}
                                onClick={(e) => handleToggleBillSent(job, e)}
                                className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-lg border transition-all w-fit ${
                                  !isCsoOrAdmin
                                    ? "opacity-60 cursor-not-allowed " + (bMeta.isBillSent ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-violet-50/70 text-violet-800 border-violet-200")
                                    : bMeta.isBillSent
                                      ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 cursor-pointer"
                                      : "bg-violet-50 text-violet-800 border-violet-200 hover:bg-violet-100/80 cursor-pointer"
                                }`}
                                title={
                                  !isCsoOrAdmin
                                    ? `Customer Bill Status: ${bMeta.isBillSent ? "Bill Sent" : "Not Sent"} (Only CSO and Admin can change)`
                                    : bMeta.isBillSent
                                      ? `Bill Sent${bMeta.billSentBy ? ` by ${bMeta.billSentBy}` : ""}${bMeta.billSentAt ? ` (${format(new Date(bMeta.billSentAt), "dd/MM HH:mm")})` : ""} — Click to unmark`
                                      : "Click to mark Bill as Sent to Customer"
                                }
                              >
                                {bMeta.isBillSent ? <CheckCircle2 size={10} className="text-emerald-600 shrink-0" /> : <Send size={9.5} className="text-violet-600 shrink-0" />}
                                <span>{bMeta.isBillSent ? "Bill Sent ✓" : "Not Sent"}</span>
                              </button>
                            </div>
                          );
                        })()}
                      </TableCell>

                      {/* Column 5: Consolidated Payment Channel + CSO & Shop Payment Status */}
                      <TableCell className="align-middle py-3">
                        {(() => {
                          const breakdown = getJobPaymentBreakdown(job);
                          const isPos = job.source === 'pos' || (job.type as string) === 'in_store';
                          const isCsoPaid = Boolean(job.isPaid);
                          const isShopPaid = breakdown.isFullyPaid || Boolean(job.isShopPaid);
                          const isCsoPaidShopUnpaid = isCsoPaid && !isShopPaid;
                          const isCash = job.paymentChannel === "Cash / COD" || (job.paymentMethod || "").toLowerCase() === "cash";
                          const isProcessOrLater = !['tba', 'pending', 'pickup'].includes(job.status);

                          return (
                            <div className="flex flex-col gap-1.5">
                              {/* Top Line: Channel + Tax Req + COD Warning */}
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {breakdown.isSplit ? (
                                  <div className="relative group inline-block">
                                    <Badge className="bg-indigo-50 text-indigo-700 border-indigo-200 text-[10px] px-1.5 py-0.5 font-bold cursor-default flex items-center gap-1 shadow-none">
                                      <CreditCard size={10} className="text-indigo-500" />
                                      SPLIT ({breakdown.payments.length})
                                    </Badge>
                                    <div className="absolute left-0 top-full mt-1 hidden group-hover:block z-30 bg-slate-900 text-white text-[9.5px] rounded-lg p-2 shadow-xl border border-slate-700 w-44 pointer-events-none">
                                      <div className="font-bold border-b border-slate-700 pb-1 mb-1 text-slate-300">
                                        Payment Breakdown:
                                      </div>
                                      {breakdown.payments.map((p, idx) => (
                                        <div key={idx} className="flex justify-between py-0.5">
                                          <span className="text-slate-300 truncate max-w-[90px]">{p.channel || p.method}:</span>
                                          <span className="font-mono font-bold text-emerald-400">฿{p.amount.toLocaleString()}</span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-[11.5px] font-bold text-slate-800">
                                    {job.paymentChannel || "Unspecified"}
                                  </span>
                                )}

                                {(job.remark?.includes("ขอใบกำกับภาษี") || (job.remark && (job.remark.includes("Tax Invoice") || job.remark.includes("Req Tax Inv")))) && (
                                  <Badge className="bg-amber-100 text-amber-800 border border-amber-300 text-[8.5px] px-1.5 py-0 h-4 font-black tracking-wider shadow-none">
                                    TAX REQ
                                  </Badge>
                                )}

                                {isCash && !breakdown.isFullyPaid && !job.isPaid && isProcessOrLater && (
                                  <span title={`Collect Cash (COD)${job.totalAmount ? ` ฿${Math.round(job.totalAmount).toLocaleString()}` : ""}`} className="inline-flex items-center gap-0.5 px-1.5 py-0 h-4 rounded bg-rose-100 text-rose-700 border border-rose-200 text-[9px] font-bold">
                                    <Banknote size={10} /> COD
                                  </span>
                                )}
                                {(() => {
                                  const cashWithChange = breakdown.payments.find(p => ((p.method || "").toLowerCase() === "cash" || (p.channel || "").toLowerCase().includes("cash")) && p.received !== undefined && p.received > 0 && p.change !== undefined && p.change > 0);
                                  if (!cashWithChange) return null;
                                  return (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0 h-4 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-mono font-bold" title={`รับเงินสด ฿${cashWithChange.received?.toLocaleString()} / เงินทอน ฿${cashWithChange.change?.toLocaleString()}`}>
                                      รับ ฿{cashWithChange.received?.toLocaleString()} • ทอน ฿{cashWithChange.change?.toLocaleString()}
                                    </span>
                                  );
                                })()}
                              </div>

                              {/* Bottom Line: CSO & Shop Status Pills with Timestamps */}
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {!isPos && (
                                  <span
                                    title={job.csoPaidAt ? `CSO Paid At: ${format(new Date(job.csoPaidAt), "dd/MM/yyyy HH:mm")}` : "CSO Payment Status"}
                                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                      isCsoPaid
                                        ? (isCsoPaidShopUnpaid && csoPaidFilter !== "PAID")
                                          ? "bg-teal-100 text-teal-800 border-teal-300 shadow-2xs font-bold"
                                          : "bg-sky-100 text-sky-800 border-sky-300 shadow-2xs font-bold"
                                        : breakdown.isPartial
                                          ? "bg-amber-50 text-amber-800 border-amber-200"
                                          : "bg-slate-100 text-slate-600 border-slate-200"
                                    }`}
                                  >
                                    {isCsoPaid ? (
                                      <CheckCircle2 size={10} className={(isCsoPaidShopUnpaid && csoPaidFilter !== "PAID") ? "text-teal-600 shrink-0" : "text-sky-600 shrink-0"} />
                                    ) : (
                                      <Clock size={10} className="text-slate-400 shrink-0" />
                                    )}
                                    <span className="opacity-70">CSO:</span>
                                    <span>{isCsoPaid ? "PAID" : breakdown.isPartial ? `฿${Math.round(breakdown.totalPaid).toLocaleString()}` : "UNPAID"}</span>
                                    {job.csoPaidAt && (
                                      <span className="text-[8.5px] opacity-75 font-mono">
                                        ({format(new Date(job.csoPaidAt), "HH:mm")})
                                      </span>
                                    )}
                                  </span>
                                )}

                                <span
                                  title={job.shopPaidAt ? `Shop Paid At: ${format(new Date(job.shopPaidAt), "dd/MM/yyyy HH:mm")}` : "Shop Payment Status"}
                                  className={`inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.5 rounded-md border ${
                                    breakdown.isFullyPaid
                                      ? "bg-emerald-50 text-emerald-700 border-emerald-200/90"
                                      : breakdown.isPartial
                                        ? "bg-amber-50 text-amber-800 border-amber-200"
                                        : "bg-orange-100 text-orange-800 border-orange-300"
                                  }`}
                                >
                                  {breakdown.isFullyPaid && <CheckCircle2 size={9} className="text-emerald-600 shrink-0" />}
                                  <span className="opacity-70">SHOP:</span>
                                  <span>{breakdown.isFullyPaid ? "PAID" : breakdown.isPartial ? "PARTIAL" : "UNPAID"}</span>
                                  {(() => {
                                    let shopTime: string | null = null;
                                    if (breakdown.isFullyPaid) {
                                      if (job.shopPaidAt) {
                                        try { shopTime = format(new Date(job.shopPaidAt), "HH:mm"); } catch {}
                                      } else if (breakdown.payments.length > 0) {
                                        const last = breakdown.payments[breakdown.payments.length - 1];
                                        if (last?.timestamp) {
                                          try { shopTime = format(new Date(last.timestamp), "HH:mm"); } catch {}
                                        }
                                      }
                                    }
                                    if (!shopTime) return null;
                                    return (
                                      <span className="text-[8.5px] opacity-75 font-mono font-bold">
                                        ({shopTime})
                                      </span>
                                    );
                                  })()}
                                </span>
                              </div>

                              {isRiderCashDeliveryJob(job) && (() => {
                                const dRider = riders.find(r => r.id === (job.deliveryRiderId || job.riderId));
                                const riderName = dRider?.nickname || dRider?.name || "Rider";
                                const isCollected = Boolean(job.isShopPaid || job.cashPlaced);
                                return (
                                  <div className="flex items-center gap-1.5 mt-0.5" onClick={(e) => e.stopPropagation()}>
                                    {isCollected ? (
                                      <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-300">
                                        <CheckCircle2 size={10} className="text-emerald-600" />
                                        <span>Cash Collected ({riderName})</span>
                                      </span>
                                    ) : isBranchManager ? (
                                      <button
                                        type="button"
                                        onClick={(e) => handleCollectRiderCash(job, e)}
                                        className="inline-flex items-center gap-1 text-[9.5px] font-bold px-2 py-0.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 shadow-2xs transition-colors cursor-pointer"
                                        title={`Collect ฿${Math.round(job.totalAmount || 0).toLocaleString()} from ${riderName}`}
                                      >
                                        <Banknote size={10} />
                                        <span>Collect Cash ({riderName})</span>
                                      </button>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-300">
                                        <Clock size={10} className="text-amber-600" />
                                        <span>Pending Rider Cash ({riderName})</span>
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          );
                        })()}
                      </TableCell>

                      {/* Column 6: Amount */}
                      <TableCell className="align-middle py-3 text-right">
                        <div className="flex flex-col items-end justify-center">
                          {(job.totalAmount || 0) - (job.fee || 0) > 0 ? (
                            <div className="font-extrabold text-[13.5px] text-slate-900">
                              ฿{(job.totalAmount || 0).toLocaleString(undefined, {
                                minimumFractionDigits: ((job.totalAmount || 0) % 1 !== 0 || /VAT:\s*exclusive/i.test(job.remark || "")) ? 2 : 0,
                                maximumFractionDigits: 2,
                              })}
                            </div>
                          ) : (
                            <div className="flex items-center gap-1">
                              <span className="text-xs text-slate-600 font-bold">฿{job.fee}</span>
                              <Badge variant="outline" className="text-[8.5px] px-1 bg-amber-50 text-amber-700 border-amber-200 py-0 h-3.5 font-bold">
                                TBD
                              </Badge>
                            </div>
                          )}
                          <div className="text-[10px] text-slate-400 font-medium mt-0.5">
                            {(job.distance || job.deliveryDistance || job.pickupDistance || 0)} km
                          </div>
                        </div>
                      </TableCell>

                      {/* Column 7: Rider & SLA */}
                      <TableCell className="align-middle py-3">
                        {(() => {
                          const tpInfo = parseJobThirdPartyInfo(job.adminNotesJson);
                          const pickupIsTP = isThirdPartyRiderId(job.pickupRiderId);
                          const deliveryIsTP = isThirdPartyRiderId(job.deliveryRiderId);
                          const pMeta = pickupIsTP ? getThirdPartyVendorMeta(job.pickupRiderId) : null;
                          const dMeta = deliveryIsTP ? getThirdPartyVendorMeta(job.deliveryRiderId) : null;
                          return (
                            <div className="flex flex-col gap-1">
                              <div className="flex flex-col gap-1">
                                {job.pickupRiderId && (
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[9.5px] font-extrabold text-amber-700 bg-amber-100 px-1.5 py-0.2 rounded border border-amber-200/80">P</span>
                                    {pickupIsTP ? (
                                      <span
                                        className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded border text-[10px] font-bold ${pMeta?.tableBadgeClass || "bg-emerald-50 text-emerald-800 border-emerald-200"}`}
                                        title={getThirdPartySummaryText(job.pickupRiderId, tpInfo.pickup)}
                                      >
                                        🛵 {getThirdPartyDisplayName(job.pickupRiderId, tpInfo.pickup)}
                                        {tpInfo.pickup?.cost ? <span className="opacity-80">฿{Number(tpInfo.pickup.cost).toLocaleString()}</span> : null}
                                      </span>
                                    ) : (
                                      <span className="font-semibold text-[11.5px] text-slate-800 truncate max-w-[105px]">
                                        {riders.find(r => r.id === job.pickupRiderId)?.name || job.pickupRiderId}
                                      </span>
                                    )}
                                    {pickupIsTP && tpInfo.pickup?.trackingUrl && (
                                      <a
                                        href={tpInfo.pickup.trackingUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={(e) => e.stopPropagation()}
                                        title="Open 3rd-party pickup tracking link"
                                        className="text-indigo-600 hover:text-indigo-800"
                                      >
                                        <ExternalLink size={11} />
                                      </a>
                                    )}
                                  </div>
                                )}
                                {job.deliveryRiderId && (
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[9.5px] font-extrabold text-indigo-700 bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-200/80">D</span>
                                    {deliveryIsTP ? (
                                      <span
                                        className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded border text-[10px] font-bold ${dMeta?.tableBadgeClass || "bg-emerald-50 text-emerald-800 border-emerald-200"}`}
                                        title={getThirdPartySummaryText(job.deliveryRiderId, tpInfo.delivery)}
                                      >
                                        🛵 {getThirdPartyDisplayName(job.deliveryRiderId, tpInfo.delivery)}
                                        {tpInfo.delivery?.cost ? <span className="opacity-80">฿{Number(tpInfo.delivery.cost).toLocaleString()}</span> : null}
                                      </span>
                                    ) : (
                                      <span className="font-semibold text-[11.5px] text-indigo-700 truncate max-w-[105px]">
                                        {riders.find(r => r.id === job.deliveryRiderId)?.name || job.deliveryRiderId}
                                      </span>
                                    )}
                                    {deliveryIsTP && tpInfo.delivery?.trackingUrl && (
                                      <a
                                        href={tpInfo.delivery.trackingUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={(e) => e.stopPropagation()}
                                        title="Open 3rd-party delivery tracking link"
                                        className="text-indigo-600 hover:text-indigo-800"
                                      >
                                        <ExternalLink size={11} />
                                      </a>
                                    )}
                                  </div>
                                )}
                                {!job.pickupRiderId && !job.deliveryRiderId && job.riderId && (
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-semibold text-[11.5px] text-slate-800 truncate max-w-[115px]">
                                      {formatRiderOrVendorName(job.riderId, riders) || 'Unknown'}
                                    </span>
                                  </div>
                                )}
                                {!job.pickupRiderId && !job.deliveryRiderId && !job.riderId && (
                                  <span className="text-[11px] text-slate-400 italic">Unassigned</span>
                                )}
                                {!((job.type as string) === "in_store" || (job.source === "pos" && (job.type as string) !== "delivery" && (job.type as string) !== "full_service")) && (
                                  (() => {
                                    const activeLeg: "pickup" | "delivery" =
                                      ["tba", "pending", "pickup"].includes(job.status) ? "pickup" : "delivery";
                                    const mode = extractTaskHandoverMode({ job, legType: activeLeg });
                                    return (
                                      <span
                                        className={`inline-flex w-fit items-center text-[9px] font-bold px-1.5 py-0.2 rounded border ${
                                          mode === "meetup"
                                            ? "bg-rose-50 text-rose-700 border-rose-200"
                                            : "bg-slate-50 text-slate-600 border-slate-200"
                                        }`}
                                        title={`${activeLeg === "pickup" ? "Pickup" : "Delivery"} handover: ${mode === "meetup" ? "Meet up" : "Lobby"}`}
                                      >
                                        {mode === "meetup" ? "Meet up" : "Lobby"}
                                      </span>
                                    );
                                  })()
                                )}
                              </div>
                              <div className="text-[10px] font-medium">
                                {durationMin !== null ? (
                                  <span className="text-emerald-700 font-semibold">Done in {durationMin}m</span>
                                ) : (
                                  <span className="text-slate-400">Active order</span>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </TableCell>

                      {/* Column 8: Stage */}
                      <TableCell className="align-middle py-3 pr-4 text-center" onClick={(e) => e.stopPropagation()}>
                        {(() => {
                          const currentCol = getJobKanbanColumn(job);
                          return (
                            <>
                              <div className="print:hidden">
                                {canManageJobs ? (
                                  <select 
                                    value={currentCol}
                                    onChange={(e) => {
                                      const newCol = e.target.value as KanbanColumnId;
                                      handleMoveJobToColumn(job, newCol);
                                    }}
                                    className={`w-full text-[11px] font-bold rounded-xl border py-1.5 px-2.5 text-center focus:ring-2 focus:ring-indigo-500/25 focus:outline-none cursor-pointer transition-all shadow-2xs ${statusConfig[currentCol]?.className || ''}`}
                                  >
                                    <option value="tba">TBA</option>
                                    <option value="pending">Pending</option>
                                    <option value="pickup">Pickup</option>
                                    <option value="billing">Billing</option>
                                    <option value="process">Process</option>
                                    <option value="delivery">Delivery</option>
                                    <option value="completed">Completed</option>
                                    <option value="cancel">Cancelled</option>
                                    <option value="return">Return</option>
                                  </select>
                                ) : (
                                  <Badge variant="outline" className={`text-[10.5px] uppercase font-bold justify-center w-fit mx-auto px-2.5 py-1 rounded-xl ${statusConfig[currentCol]?.className || ''}`}>
                                    {statusConfig[currentCol]?.label || currentCol}
                                  </Badge>
                                )}
                              </div>
                              <span className="hidden print:inline-block text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border border-slate-300">
                                {statusConfig[currentCol]?.label || currentCol}
                              </span>
                            </>
                          );
                        })()}
                      </TableCell>
                    </tr>
                  );
                })}
                {sortedJobs.length > listVisibleLimit && (
                  <TableRow>
                    <TableCell colSpan={8} className="py-4 text-center bg-slate-50/70">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setListVisibleLimit((prev) => prev + 100)}
                        className="font-bold text-xs text-indigo-700 border-indigo-200 hover:bg-indigo-50 cursor-pointer"
                      >
                        Show More Orders ({sortedJobs.length - listVisibleLimit} remaining of {sortedJobs.length})
                      </Button>
                    </TableCell>
                  </TableRow>
                )}
                </>
              )}
          </TableBody>
        </Table>
      </div>
      ) : (
        <div className="flex-1 flex flex-col gap-3">
          {/* Kanban Column Selector for Mobile & Tablet */}
          <div className="flex lg:hidden overflow-x-auto gap-2 pb-2 hide-scrollbar border-b border-slate-200/70 shrink-0">
            {visibleKanbanColumns.map(status => {
              const jobsInCol = filteredJobs.filter(j => getJobKanbanColumn(j) === status);
              const isActive = activeKanbanColumn === status;
              return (
                <button
                  key={status}
                  onClick={() => setActiveKanbanColumn(status)}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap border cursor-pointer ${
                    isActive 
                      ? "bg-indigo-600 text-white border-indigo-600 shadow-sm" 
                      : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
                  }`}
                >
                  <span>{statusConfig[status]?.label || status}</span>
                  <span className={`h-4 min-w-4 px-1.5 flex items-center justify-center text-[10px] rounded-full font-black ${
                    isActive ? "bg-white text-indigo-700" : "bg-slate-100 text-slate-600"
                  }`}>
                    {jobsInCol.length}
                  </span>
                </button>
              );
            })}
          </div>

          <div className={`flex-1 pb-4 ${(screenFit === "fit" || dateFilter !== "today") ? "overflow-x-auto lg:overflow-x-hidden" : "overflow-x-auto custom-scrollbar"}`}>
            <div 
              style={zoomLevel !== 100 ? ({ zoom: `${zoomLevel}%` } as React.CSSProperties) : undefined}
              className={`flex h-full min-h-[640px] transition-all duration-200 ${
                (screenFit === "fit" || dateFilter !== "today")
                  ? "w-full min-w-0 gap-2 xl:gap-2.5"
                  : "gap-3.5 min-w-full lg:min-w-max"
              }`}
            >
              {visibleKanbanColumns.map(status => {
                const isTabActive = activeKanbanColumn === status;
                const colJobs = filteredJobs.filter(j => getJobKanbanColumn(j) === status);
                const colNoBillCount = status === "billing" ? colJobs.filter(j => !getJobBillingMeta(j).isBillIssued).length : 0;
                const colUnsentCount = status === "billing" ? colJobs.filter(j => !getJobBillingMeta(j).isBillSent).length : 0;
                const colUnsentPhotoCount = (status === "completed" || status === "delivery") ? colJobs.filter(j => isRiderDeliveryCompletedJob(j) && !getJobBillingMeta(j).isDeliveryPhotoSent).length : 0;
                const colRiderDeliveredCount = status === "delivery" ? colJobs.filter(j => isRiderDeliveryCompletedJob(j)).length : 0;

                return (
                  <div 
                    key={status} 
                    data-status={status}
                    className={`flex flex-col bg-slate-100/70 rounded-2xl border border-slate-200/85 border-t-4 ${statusConfig[status].topBorder} h-full max-h-[76vh] shadow-2xs transition-all ${
                      (screenFit === "fit" || dateFilter !== "today")
                        ? "w-full lg:flex-1 lg:min-w-0 min-w-0 shrink"
                        : "w-full lg:w-[292px] shrink-0"
                    } ${
                      isTabActive ? "flex" : "hidden lg:flex"
                    }`}
                    onDragOver={(e) => {
                      if (status === 'completed' || (status === 'process' && !isCsoOrAdmin)) return;
                      e.preventDefault();
                      e.currentTarget.classList.add('bg-indigo-50/50', 'ring-2', 'ring-indigo-400/30');
                    }}
                    onDragLeave={(e) => {
                      e.currentTarget.classList.remove('bg-indigo-50/50', 'ring-2', 'ring-indigo-400/30');
                    }}
                    onDrop={async (e) => {
                      e.preventDefault();
                      e.currentTarget.classList.remove('bg-indigo-50/50', 'ring-2', 'ring-indigo-400/30');
                      
                      if (status === 'completed') {
                        toast.error("Cannot drag and drop jobs directly to Completed status.");
                        return;
                      }

                      const jobId = e.dataTransfer.getData('jobId');
                      if (status === 'process' && !isCsoOrAdmin) {
                        toast.error("กรุณากดปุ่ม 'Move to Process' บนการ์ดเพื่อย้ายงานไปช่อง Process เท่านั้น");
                        return;
                      }
                      if (jobId) {
                        try {
                          const job = filteredJobs.find(j => j.id === jobId);
                          if (!job) return;
                          await handleMoveJobToColumn(job, status);
                        } catch (err: any) {
                          toast.error(err.message || "Failed to update job status");
                        }
                      }
                    }}
                  >
                    {/* Modern Column Header */}
                    <div className={`${screenFit === "fit" ? "px-2.5 py-2.5" : "px-3.5 py-3"} border-b border-slate-200/80 bg-white rounded-t-xl shrink-0`}>
                      <div className="flex justify-between items-center">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`${statusConfig[status].className} w-6 h-6 flex items-center justify-center rounded-lg border shrink-0`}>
                            {statusIcon[status]}
                          </span>
                          <div className="min-w-0">
                            <span className={`font-extrabold ${screenFit === "fit" ? "text-xs" : "text-[13px]"} text-slate-900 tracking-tight truncate block`}>
                              {statusConfig[status].label}
                            </span>
                            {status === "completed" && (
                              <span className="hidden sm:block text-[9px] font-medium text-slate-400 leading-none mt-0.5 truncate">
                                Done • Send Photo
                              </span>
                            )}
                            {status === "billing" && (
                              <span className="hidden sm:block text-[9px] font-medium text-slate-400 leading-none mt-0.5 truncate">
                                Issue & Send Bill
                              </span>
                            )}
                            {status === "process" && (
                              <span className="hidden sm:block text-[9px] font-medium text-slate-400 leading-none mt-0.5 truncate">
                                Wash • Dry • Iron
                              </span>
                            )}
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full font-black text-xs shrink-0 ${statusConfig[status].headerBadge}`}>
                          {colJobs.length}
                        </span>
                      </div>

                      {/* Delivery Column Summary Sub-bar */}
                      {status === "delivery" && colJobs.length > 0 && (
                        <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-slate-100 flex-wrap">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                            colRiderDeliveredCount > 0 ? "bg-teal-50 text-teal-900 border-teal-200" : "bg-slate-50 text-slate-600 border-slate-200"
                          }`}>
                            <Truck size={10} className={colRiderDeliveredCount > 0 ? "text-teal-600" : "text-slate-400"} />
                            {colRiderDeliveredCount} Rider Done
                          </span>
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                            colUnsentPhotoCount > 0 ? "bg-cyan-50 text-cyan-900 border-cyan-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}>
                            <Camera size={10} className={colUnsentPhotoCount > 0 ? "text-cyan-600" : "text-emerald-600"} />
                            {colUnsentPhotoCount > 0 ? `${colUnsentPhotoCount} Photo Not Sent` : "All Notified ✓"}
                          </span>
                        </div>
                      )}

                      {/* Completed Column Summary Sub-bar */}
                      {status === "completed" && colJobs.length > 0 && (
                        <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-slate-100">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                            colUnsentPhotoCount > 0 ? "bg-cyan-50 text-cyan-900 border-cyan-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}>
                            <Camera size={10} className={colUnsentPhotoCount > 0 ? "text-cyan-600" : "text-emerald-600"} />
                            {colUnsentPhotoCount > 0 ? `${colUnsentPhotoCount} Photo Not Sent` : "All Photos Sent ✓"}
                          </span>
                        </div>
                      )}

                      {/* Billing Column Summary Sub-bar */}
                      {status === "billing" && colJobs.length > 0 && (
                        <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-slate-100">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                            colNoBillCount > 0 ? "bg-amber-50 text-amber-900 border-amber-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}>
                            <FileWarning size={10} className={colNoBillCount > 0 ? "text-amber-600" : "text-emerald-600"} />
                            {colNoBillCount} No Bill
                          </span>
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                            colUnsentCount > 0 ? "bg-violet-50 text-violet-800 border-violet-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}>
                            <Send size={9} className={colUnsentCount > 0 ? "text-violet-600" : "text-emerald-600"} />
                            {colUnsentCount} Not Sent
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Cards Container */}
                    <div className="p-2.5 flex-1 overflow-y-auto flex flex-col gap-2.5 min-h-[150px]">
                      {colJobs.length === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center py-12 text-center px-4">
                          <div className="w-9 h-9 rounded-full bg-white border border-slate-200/80 flex items-center justify-center text-slate-300 mb-2 shadow-2xs">
                            {statusIcon[status]}
                          </div>
                          <p className="text-xs font-semibold text-slate-400">No orders in {statusConfig[status].label}</p>
                        </div>
                      ) : (() => {
                        const colLimit = kanbanVisibleLimit[status] || 50;
                        const sortedColJobs = [...colJobs].sort((a, b) => {
                          if (status === 'delivery') {
                            const bmA = getJobBillingMeta(a);
                            const bmB = getJobBillingMeta(b);
                            const riderDoneA = bmA.hasDeliveryPhoto || bmA.isRiderDelivered;
                            const riderDoneB = bmB.hasDeliveryPhoto || bmB.isRiderDelivered;
                            const scoreA = (riderDoneA && !bmA.isDeliveryPhotoSent ? 3 : 0) + (riderDoneA && bmA.isDeliveryPhotoSent ? 2 : 0);
                            const scoreB = (riderDoneB && !bmB.isDeliveryPhotoSent ? 3 : 0) + (riderDoneB && bmB.isDeliveryPhotoSent ? 2 : 0);
                            if (scoreA !== scoreB) return scoreB - scoreA;
                          }
                          if (status === 'completed') {
                            const unsentPhotoA = isRiderDeliveryCompletedJob(a) && !getJobBillingMeta(a).isDeliveryPhotoSent;
                            const unsentPhotoB = isRiderDeliveryCompletedJob(b) && !getJobBillingMeta(b).isDeliveryPhotoSent;
                            if (unsentPhotoA && !unsentPhotoB) return -1;
                            if (!unsentPhotoA && unsentPhotoB) return 1;
                            const isPinnedA = checkIsPinned(a, user);
                            const isPinnedB = checkIsPinned(b, user);
                            if (isPinnedA && !isPinnedB) return -1;
                            if (!isPinnedA && isPinnedB) return 1;
                          }
                          if (status === 'billing') {
                            // Prioritize orders with No Bill or Bill Not Sent at the top of Billing column
                            const bmA = getJobBillingMeta(a);
                            const bmB = getJobBillingMeta(b);
                            const scoreA = (!bmA.isBillIssued ? 2 : 0) + (!bmA.isBillSent ? 1 : 0);
                            const scoreB = (!bmB.isBillIssued ? 2 : 0) + (!bmB.isBillSent ? 1 : 0);
                            if (scoreA !== scoreB) return scoreB - scoreA;
                          }
                          const timeA = a.updatedAt ? new Date(a.updatedAt).getTime() : (a.createdAt ? new Date(a.createdAt).getTime() : 0);
                          const timeB = b.updatedAt ? new Date(b.updatedAt).getTime() : (b.createdAt ? new Date(b.createdAt).getTime() : 0);
                          return timeB - timeA;
                        });
                        const visibleColJobs = sortedColJobs.slice(0, colLimit);
                        const remainingColCount = sortedColJobs.length - visibleColJobs.length;
                        return (
                          <>
                            {visibleColJobs.map(job => {
                        let durationMin = null;
                        if (job.completedAt) {
                          durationMin = differenceInMinutes(new Date(job.completedAt), new Date(job.createdAt));
                        }
                        
                        const isPinned = checkIsPinned(job, user);
                        const jobSaveState = realtimeState.jobSaveStates?.[job.id];
                        const isSaving = savingJobIds?.has(job.id) || jobSaveState?.status === 'saving';
                        const isSaveFailed = jobSaveState?.status === 'failed' || jobSaveState?.status === 'conflict';
                        const bMeta = getJobBillingMeta(job);
                        const cardBreakdown = getJobPaymentBreakdown(job);
                        const isCsoPaid = Boolean(job.isPaid);
                        const isShopPaid = cardBreakdown.isFullyPaid || Boolean(job.isShopPaid);
                        const isCsoPaidShopUnpaid = isCsoPaid && !isShopPaid;

                        // Dynamic Left Border & Card Background matching the 7 Filter Themes
                        let csoBorderAccent = "border-l-[4px] border-l-slate-200/70";
                        let cardBgClass = "bg-white border-slate-200/90 hover:border-indigo-300/80";

                        if (isSaving) {
                          cardBgClass = "bg-blue-50/40 border-blue-300 ring-2 ring-blue-400/40 animate-pulse";
                          csoBorderAccent = "border-l-[4px] border-l-blue-500";
                        } else if (isSaveFailed) {
                          cardBgClass = "bg-rose-50/70 border-rose-400 ring-2 ring-rose-400/40";
                          csoBorderAccent = "border-l-[4px] border-l-rose-500";
                        } else if (job.isStuck || stuckOnly) {
                          cardBgClass = "bg-rose-50/85 border-rose-300 text-rose-950 hover:bg-rose-100/70";
                          csoBorderAccent = "border-l-[4px] border-l-rose-500 shadow-rose-500/10";
                        } else if (csoPaidFilter === "RIDER_CASH") {
                          cardBgClass = "bg-emerald-50/45 border-emerald-300/90 hover:border-emerald-400";
                          csoBorderAccent = "border-l-[4px] border-l-emerald-500 shadow-emerald-500/10";
                        } else if (csoPaidFilter === "POS_SHOP_UNPAID") {
                          cardBgClass = "bg-rose-50/45 border-rose-300/90 hover:border-rose-400";
                          csoBorderAccent = "border-l-[4px] border-l-rose-500 shadow-rose-500/10";
                        } else if (csoPaidFilter === "CSO_PAID_SHOP_UNPAID") {
                          cardBgClass = "bg-teal-50/45 border-teal-300/90 hover:border-teal-400";
                          csoBorderAccent = "border-l-[4px] border-l-teal-500 shadow-teal-500/10";
                        } else if (csoPaidFilter === "SHOP_UNPAID") {
                          cardBgClass = "bg-orange-50/45 border-orange-300/90 hover:border-orange-400";
                          csoBorderAccent = "border-l-[4px] border-l-orange-500 shadow-orange-500/10";
                        } else if (csoPaidFilter === "PAID") {
                          cardBgClass = "bg-sky-50/45 border-sky-300/90 hover:border-sky-400";
                          csoBorderAccent = "border-l-[4px] border-l-sky-500 shadow-sky-500/10";
                        } else if (billingFilterMode === "NO_BILL") {
                          cardBgClass = "bg-amber-50/45 border-amber-300/90 hover:border-amber-400";
                          csoBorderAccent = "border-l-[4px] border-l-amber-500 shadow-amber-500/10";
                        } else if (billingFilterMode === "UNSENT_PHOTO") {
                          cardBgClass = "bg-cyan-50/45 border-cyan-300/90 hover:border-cyan-400";
                          csoBorderAccent = "border-l-[4px] border-l-cyan-500 shadow-cyan-500/10";
                        } else if (billingFilterMode === "UNSENT_BILL") {
                          cardBgClass = "bg-violet-50/45 border-violet-300/90 hover:border-violet-400";
                          csoBorderAccent = "border-l-[4px] border-l-violet-500 shadow-violet-500/10";
                        } else if (isPinned) {
                          cardBgClass = "bg-orange-50/90 border-orange-300 text-orange-950 hover:bg-orange-100/70";
                          csoBorderAccent = "border-l-[4px] border-l-orange-500";
                        } else if (isCsoPaidShopUnpaid) {
                          csoBorderAccent = "border-l-[4px] border-l-teal-500 shadow-teal-500/10";
                        } else if (isCsoPaid && isShopPaid) {
                          csoBorderAccent = "border-l-[4px] border-l-sky-500 shadow-sky-500/10";
                        } else if (!isShopPaid) {
                          csoBorderAccent = "border-l-[4px] border-l-orange-400 shadow-orange-500/5";
                        } else {
                          csoBorderAccent = "border-l-[4px] border-l-emerald-500 shadow-emerald-500/5";
                        }

                        const showBillingPanel = status === 'billing' || status === 'process' || status === 'delivery' || bMeta.isBillIssued || bMeta.isBillSent;

                        return (
                          <div 
                            key={job.id}
                            draggable={canManageJobs}
                            onDragStart={(e) => {
                              e.dataTransfer.setData('jobId', job.id);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onClick={() => onEditJob && onEditJob(job)}
                            className={`${cardBgClass} ${csoBorderAccent} ${screenFit === "fit" ? "p-2.5 space-y-2" : "p-3 space-y-2.5"} rounded-xl border shadow-2xs hover:shadow-md cursor-pointer transition-all ${canManageJobs ? 'active:cursor-grabbing' : ''}`}
                          >
                            {/* Row 1: Order ID, Branch & Status Badges */}
                            <div className="flex items-start justify-between gap-1.5">
                              <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                <span className="font-mono text-xs font-extrabold text-slate-900 tracking-tight">
                                  #{formatJobDisplayId(job.id)}
                                </span>
                                {isCsoPaid ? (
                                  <Badge 
                                    className={`${
                                      isCsoPaidShopUnpaid && csoPaidFilter !== "PAID"
                                        ? "bg-teal-100 text-teal-800 border-teal-300"
                                        : "bg-sky-100 text-sky-800 border-sky-300"
                                    } font-extrabold text-[9px] px-1.5 py-0 h-4.5 rounded-md shadow-2xs flex items-center gap-1 shrink-0`} 
                                    title={`CSO Confirmed Customer Paid${job.csoPaidAt ? ` (${format(new Date(job.csoPaidAt), "dd/MM HH:mm")})` : ""}`}
                                  >
                                    <CheckCircle2 size={10} className={`${isCsoPaidShopUnpaid && csoPaidFilter !== "PAID" ? "text-teal-600" : "text-sky-600"} shrink-0`} />
                                    <span>CSO PAID</span>
                                    {job.csoPaidAt && (
                                      <span className="opacity-75 font-mono text-[8px]">
                                        {format(new Date(job.csoPaidAt), "HH:mm")}
                                      </span>
                                    )}
                                  </Badge>
                                ) : (
                                  <span 
                                    title="Customer has not paid CSO yet"
                                    className="text-[8px] font-bold uppercase tracking-wider text-slate-400 bg-slate-100 border border-slate-200/80 px-1 py-0.5 rounded shrink-0"
                                  >
                                    CSO UNPAID
                                  </span>
                                )}
                                {job.branchId && (() => {
                                  const shop = shopLocations.find(s => s.id === job.branchId);
                                  const shortName = getBranchShortName(shop?.name);
                                  const procBranchId = getJobProcessingBranchId(job);
                                  const procShop = procBranchId && procBranchId !== job.branchId ? shopLocations.find(s => s.id === procBranchId) : null;
                                  const procShortName = getBranchShortName(procShop?.name);
                                  if (!shortName && !procShortName) return null;
                                  return (
                                    <>
                                      {shortName && (
                                        <span 
                                          title={`Origin Branch: ${shop?.name}`}
                                          className="text-[9px] font-bold uppercase tracking-wider bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded-md truncate max-w-[110px] border border-slate-200/70"
                                        >
                                          {shortName}
                                        </span>
                                      )}
                                      {procShortName && (
                                        <span
                                          title={`Processing Branch (ซักที่สาขา): ${procShop?.name}`}
                                          className="text-[9px] font-extrabold uppercase tracking-wider bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded-md truncate max-w-[125px] border border-indigo-200 inline-flex items-center gap-0.5"
                                        >
                                          <span>➔ {procShortName}</span>
                                        </span>
                                      )}
                                    </>
                                  );
                                })()}
                                {job.laundryTypes && job.laundryTypes.length > 0 && (
                                  <span className="text-[9px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded-md border border-indigo-100">
                                    {job.laundryTypes.join(', ')}
                                  </span>
                                )}
                                {(() => {
                                  const packing = getJobPackingCounts(job);
                                  if (packing.hangerCount <= 0 && packing.foldedCount <= 0) return null;
                                  return (
                                    <>
                                      {packing.hangerCount > 0 && (
                                        <span className="text-[9px] font-extrabold text-indigo-500 bg-transparent px-1.5 py-0.5 rounded-md border border-indigo-200">
                                          {packing.hangerCount}H
                                        </span>
                                      )}
                                      {packing.foldedCount > 0 && (
                                        <span className="text-[9px] font-extrabold text-emerald-500 bg-transparent px-1.5 py-0.5 rounded-md border border-emerald-200">
                                          {packing.foldedCount}F
                                        </span>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>

                              <div className="flex gap-1 items-center flex-wrap justify-end shrink-0">
                                {isSaving && (
                                  <span className="inline-flex items-center gap-1 text-[9px] font-bold text-blue-700 bg-blue-100/80 border border-blue-300 px-1.5 py-0.5 rounded-md">
                                    <RefreshCw size={9} className="animate-spin text-blue-600" />
                                    Saving
                                  </span>
                                )}
                                {!isSaving && jobSaveState?.status === 'saved' && (
                                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-md">
                                    ✓ Saved
                                  </span>
                                )}
                                {isSaveFailed && (
                                  <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-rose-700 bg-rose-100 border border-rose-300 px-1.5 py-0.5 rounded-md">
                                    ⚠ {jobSaveState?.status === 'conflict' ? 'Conflict' : 'Failed'}
                                  </span>
                                )}
                                {job.isStuck && (
                                  <Badge className="text-[9px] uppercase font-bold px-1.5 py-0 h-4 bg-rose-100 text-rose-700 border-rose-200">Stuck</Badge>
                                )}
                                {job.source === 'pos' && (
                                  <Badge className="text-[9px] uppercase font-bold px-1.5 py-0 h-4 bg-amber-50 text-amber-700 border-amber-200">POS</Badge>
                                )}
                                {job.brand === "noname_laundry" && (
                                  <Badge className="text-[9px] uppercase font-black px-1.5 py-0 h-4 bg-amber-100 text-amber-900 border-amber-300">Noname</Badge>
                                )}
                                {((job.source as string) === "hotel_qr" ||
                                  (job.source as string) === "hotel_reception" ||
                                  Boolean(job.createdBy && String(job.createdBy).startsWith("hotel_")) ||
                                  Boolean(job.remark && /\[HOTEL\s+(QR|RECEPTION)\s+ORDER/i.test(job.remark))) && (() => {
                                  const hotelMatch = job.remark?.match(/Hotel:\s*([^\n(]+)(?:\(([^)]+)\))?/i);
                                  const shortLabel = hotelMatch?.[2]?.trim()
                                    ? `HOTEL • ${hotelMatch[2].trim().toUpperCase()}`
                                    : hotelMatch?.[1]?.trim()
                                    ? `HOTEL • ${hotelMatch[1].trim().slice(0, 18).toUpperCase()}`
                                    : "HOTEL PARTNER";
                                  return (
                                    <Badge className="text-[9px] uppercase font-black px-1.5 py-0 h-4 bg-[#1d3c96] text-white border-[#142a6e] shadow-2xs shrink-0">
                                      🏨 {shortLabel}
                                    </Badge>
                                  );
                                })()}
                                {isSplitDeliveryJob(job) && (
                                  <Badge
                                    className="text-[9px] uppercase font-black px-1.5 py-0 h-4 bg-purple-100 text-purple-800 border-purple-300 inline-flex items-center gap-1 shrink-0"
                                    title={(() => {
                                      const linked = getSplitDeliveryFromJobId(job);
                                      return linked ? `Split Delivery Order (Linked: #${linked})` : "Split Delivery Order";
                                    })()}
                                  >
                                    <Split size={9.5} className="shrink-0" />
                                    <span>SPLIT</span>
                                  </Badge>
                                )}
                                {isRewashOrNoChargeJob(job) && !isSplitDeliveryJob(job) && (
                                  <Badge className="text-[9px] uppercase font-black px-1.5 py-0 h-4 bg-cyan-100 text-cyan-800 border-cyan-300">
                                    🔄 REWASH{getRewashFromJobId(job) ? ` #${getRewashFromJobId(job)}` : ""}
                                  </Badge>
                                )}
                                {job.refundId && (
                                  <Badge className="text-[9px] uppercase font-bold px-1.5 py-0 h-4 bg-rose-100 text-rose-700 border-rose-200">
                                    REFUNDED
                                  </Badge>
                                )}
                                {(job.refundedFromId || job.id.startsWith("RF-")) && (
                                  <Badge className="text-[9px] uppercase font-bold px-1.5 py-0 h-4 bg-blue-100 text-blue-700 border-blue-200">
                                    REISSUED
                                  </Badge>
                                )}
                                {job.subStatus === 'wash'    && <span title="Washing" className="w-5 h-5 rounded-md flex items-center justify-center bg-blue-100 text-blue-700 border border-blue-200"><Droplets size={11} /></span>}
                                {job.subStatus === 'dry'     && <span title="Drying" className="w-5 h-5 rounded-md flex items-center justify-center bg-orange-100 text-orange-700 border border-orange-200"><Wind size={11} /></span>}
                                {job.subStatus === 'iron'    && <span title="Ironing" className="w-5 h-5 rounded-md flex items-center justify-center bg-indigo-100 text-indigo-700 border border-indigo-200"><Shirt size={11} /></span>}
                                {job.subStatus === 'ready'   && <span title="Ready" className="w-5 h-5 rounded-md flex items-center justify-center bg-emerald-100 text-emerald-700 border border-emerald-200"><CheckCircle2 size={11} /></span>}
                                {systemSettings.enableItemCountQc !== "false" && (() => {
                                  const chk = parseJobChecklist(job, systemSettings);
                                  const pcs = (chk?.items || []).reduce((s, it) => s + (Number(it.checkerQty) || 0), 0);
                                  const activeStaff = chk?.activeAssignee?.staffName;
                                  if (!chk || (pcs === 0 && chk.stage !== "recheck_required" && !activeStaff)) return null;
                                  const sMeta = getStageMeta(chk.stage);
                                  return (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setQuickChecklistJobId(job.id);
                                      }}
                                      title={`${sMeta.label} (${sMeta.labelTh}) • ${pcs} pcs${activeStaff ? ` • Managed by: ${activeStaff}` : ""} — Click to open Item Checklist`}
                                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9.5px] font-black border cursor-pointer transition-transform hover:scale-105 ${sMeta.badgeClass}`}
                                    >
                                      <ClipboardCheck size={10} className="shrink-0" />
                                      <span className="truncate max-w-[165px]">
                                        {sMeta.labelTh} ({pcs}){activeStaff ? ` • 👤 ${activeStaff}` : ""}
                                      </span>
                                    </button>
                                  );
                                })()}
                              </div>
                            </div>

                            {/* Row 2: Customer Name & Tier */}
                            <div>
                              <div className="text-[13px] font-bold text-slate-900 flex items-center gap-1.5 flex-wrap leading-snug">
                                <span className={`truncate ${screenFit === "fit" ? "max-w-[125px] 2xl:max-w-[180px]" : "max-w-[180px]"}`}>{job.customerName || "Walk-in Guest"}</span>
                                {(() => {
                                  const c = findMatchingCustomer(customers, {
                                    customerId: job.customerId,
                                    customerName: job.customerName,
                                    customerPhone: job.customerPhone,
                                  });
                                  const chInfo = getCustomerContactChannels(job, c, bMeta);
                                  return (
                                    <>
                                      {c?.isVIP && <Badge className="text-[8px] px-1.5 py-0 h-3.5 bg-gradient-to-r from-amber-200 to-amber-400 text-amber-900 border-none font-black">VIP</Badge>}
                                      {c?.isMember && <Badge className="text-[8px] px-1.5 py-0 h-3.5 bg-blue-100 text-blue-700 border-none font-bold">MEMBER</Badge>}
                                      {chInfo.primary === "line" && (
                                        <Badge className="text-[8px] px-1.5 py-0 h-3.5 bg-[#06C755] text-white border-none font-black">
                                          LINE OA
                                        </Badge>
                                      )}
                                      {chInfo.primary === "whatsapp" && (
                                        <Badge className="text-[8px] px-1.5 py-0 h-3.5 bg-teal-600 text-white border-none font-black">
                                          WhatsApp
                                        </Badge>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>
                            </div>

                            {/* Row 3: Dedicated Billing & Customer Notification Panel */}
                            {showBillingPanel && (
                              <div
                                className="rounded-xl p-2 bg-slate-50/90 border border-slate-200/80 space-y-1.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="grid grid-cols-2 gap-1.5">
                                  {/* Indicator 1: Bill Issued vs No Bill Issued (Amber matches Filter #4) */}
                                  <div
                                    onClick={() => onEditJob && onEditJob(job)}
                                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[10px] font-bold transition-colors cursor-pointer ${
                                      bMeta.isBillIssued
                                        ? "bg-white text-slate-700 border-slate-200/90 shadow-2xs"
                                        : "bg-amber-50 text-amber-900 border-amber-300/90"
                                    }`}
                                    title={
                                      bMeta.isBillIssued
                                        ? `Bill Issued: ${bMeta.billIssuedLabel}${bMeta.hasBillPhoto ? ` (${bMeta.billPhotoCount} photo)` : ""}`
                                        : "No bill issued yet — Click to open job and issue bill"
                                    }
                                  >
                                    {bMeta.isBillIssued ? (
                                      <FileCheck2 size={12} className="text-emerald-600 shrink-0" />
                                    ) : (
                                      <FileWarning size={12} className="text-amber-600 shrink-0" />
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <div className="text-[8.5px] uppercase tracking-wider opacity-75 leading-none">
                                        {bMeta.isBillIssued ? "Bill Issued" : "Bill Status"}
                                      </div>
                                      <div className="truncate leading-tight mt-0.5">
                                        {bMeta.isBillIssued ? bMeta.billIssuedLabel : "No Bill Yet"}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Indicator 2: Sent to Customer vs Not Sent (Violet matches Filter #5) - Only CSO & Admin */}
                                  <button
                                    type="button"
                                    disabled={!isCsoOrAdmin}
                                    onClick={(e) => handleToggleBillSent(job, e)}
                                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-left text-[10px] font-bold transition-all ${
                                      !isCsoOrAdmin
                                        ? "opacity-60 cursor-not-allowed " + (bMeta.isBillSent ? "bg-emerald-50 text-emerald-700 border-emerald-200/90" : "bg-violet-50/70 text-violet-800 border-violet-200/70")
                                        : bMeta.isBillSent
                                          ? "bg-emerald-50 text-emerald-700 border-emerald-200/90 hover:bg-emerald-100/80 shadow-2xs cursor-pointer"
                                          : "bg-violet-50/90 text-violet-800 border-violet-200/90 hover:bg-violet-100/80 cursor-pointer"
                                    }`}
                                    title={
                                      !isCsoOrAdmin
                                        ? `Customer Bill Status: ${bMeta.isBillSent ? "Bill Sent" : "Not Sent"} (Only CSO and Admin can change)`
                                        : bMeta.isBillSent
                                          ? `Sent to Customer${bMeta.billSentBy ? ` by ${bMeta.billSentBy}` : ""}${bMeta.billSentAt ? ` (${format(new Date(bMeta.billSentAt), "dd/MM HH:mm")})` : ""} — Click to toggle`
                                          : "Bill not sent to customer yet — Click to mark as Sent"
                                    }
                                  >
                                    {bMeta.isBillSent ? (
                                      <CheckCircle2 size={12} className="text-emerald-600 shrink-0" />
                                    ) : (
                                      <Send size={11} className="text-violet-600 shrink-0" />
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <div className="text-[8.5px] uppercase tracking-wider opacity-75 leading-none">
                                        Customer
                                      </div>
                                      <div className="truncate leading-tight mt-0.5">
                                        {bMeta.isBillSent ? "Bill Sent ✓" : "Not Sent"}
                                      </div>
                                    </div>
                                  </button>
                                </div>

                                {/* Quick Advance Button when inside Billing Column - Restricted to CSO, Admin, Branch Manager with Bill Sent */}
                                {status === "billing" && canManageJobs && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleMoveJobToColumn(job, "process");
                                    }}
                                    className={`w-full flex items-center justify-center gap-1.5 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                                      canAdvanceBilling && bMeta.isBillSent
                                        ? "bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-2xs"
                                        : "bg-slate-100 hover:bg-slate-200 text-slate-500 border-slate-200/80"
                                    }`}
                                    title={
                                      !canAdvanceBilling
                                        ? "Only CSO, Admin, and Branch Managers can advance order to Process"
                                        : !bMeta.isBillSent
                                          ? "Bill must be marked as Sent to Customer before advancing to Process"
                                          : "Move order from Billing to Process stage"
                                    }
                                  >
                                    <span>Move to Process</span>
                                    <ArrowRight size={11} />
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Row 4: Schedule & Route */}
                            <div className="space-y-1 text-xs">
                              <div className="flex items-center gap-2 flex-wrap">
                                <div className="inline-flex items-center gap-1 text-[10.5px] bg-slate-50 px-1.5 py-0.5 rounded-md border border-slate-200/60 text-slate-600 font-medium">
                                  <span className="text-[9px] font-extrabold text-emerald-600 uppercase">P:</span>
                                  <span>
                                    {job.scheduledAt
                                      ? isSameDay(new Date(job.scheduledAt), new Date())
                                        ? format(new Date(job.scheduledAt), "HH:mm")
                                      : format(new Date(job.scheduledAt), "dd MMM, HH:mm")
                                      : "-"}
                                  </span>
                                </div>
                                {job.deliveryScheduledAt && (
                                  <div className="inline-flex items-center gap-1 text-[10.5px] bg-slate-50 px-1.5 py-0.5 rounded-md border border-slate-200/60 text-slate-600 font-medium">
                                    <span className="text-[9px] font-extrabold text-rose-600 uppercase">D:</span>
                                    <span>
                                      {isSameDay(new Date(job.deliveryScheduledAt), new Date())
                                        ? format(new Date(job.deliveryScheduledAt), "HH:mm")
                                        : format(new Date(job.deliveryScheduledAt), "dd MMM, HH:mm")}
                                    </span>
                                  </div>
                                )}
                                {job.remark?.includes("Express 50%") && (
                                  <Badge className="text-[9px] font-bold px-1.5 py-0 h-4 bg-orange-50 text-orange-600 border-orange-200">
                                    EXP 50%
                                  </Badge>
                                )}
                                {job.remark?.includes("Express 100%") && (
                                  <Badge className="text-[9px] font-bold px-1.5 py-0 h-4 bg-red-50 text-red-600 border-red-200">
                                    EXP 100%
                                  </Badge>
                                )}
                              </div>

                              {job.type === 'full_service' && job.pickupLocation && job.dropoffLocation && 
                               job.pickupLocation.trim().toLowerCase() !== job.dropoffLocation.trim().toLowerCase() && (
                                <Badge className="text-[8.5px] font-extrabold px-1.5 py-0 h-4 bg-rose-100 text-rose-700 border border-rose-200 inline-flex items-center gap-0.5 shadow-2xs uppercase">
                                  <MapPin size={9} className="text-rose-600 shrink-0" />
                                  รับ-ส่งคนละที่
                                </Badge>
                              )}

                              {(() => {
                                const c = findMatchingCustomer(customers, {
                                  customerId: job.customerId,
                                  customerName: job.customerName,
                                  customerPhone: job.customerPhone,
                                });
                                if (['billing', 'process', 'delivery', 'completed'].includes(job.status)) {
                                  const dLoc = formatLocationWithRoom(job.dropoffLocation, c, shopLocations);
                                  return (
                                    <div className="text-[11px] text-slate-600 flex items-start gap-1 pt-0.5" title="Delivery Address">
                                      <Navigation size={11} className="shrink-0 mt-0.5 text-rose-500" />
                                      <span className="line-clamp-2 font-medium text-slate-700 leading-snug">
                                        <span className="text-[8.5px] font-bold text-rose-600 uppercase mr-1 bg-rose-50 px-1 py-0.2 rounded border border-rose-200">ส่ง</span>
                                        {dLoc}
                                      </span>
                                    </div>
                                  );
                                } else {
                                  const pLoc = formatLocationWithRoom(job.pickupLocation, c, shopLocations);
                                  return (
                                    <div className="text-[11px] text-slate-600 flex items-start gap-1 pt-0.5" title="Pickup Address">
                                      <MapPin size={11} className="shrink-0 mt-0.5 text-emerald-600" />
                                      <span className="line-clamp-2 leading-snug">
                                        <span className="text-[8.5px] font-bold text-emerald-600 uppercase mr-1 bg-emerald-50 px-1 py-0.2 rounded border border-emerald-200">รับ</span>
                                        {pLoc}
                                      </span>
                                    </div>
                                  );
                                }
                              })()}
                            </div>

                            {/* Rider Cash Settlement Panel */}
                            {isRiderCashDeliveryJob(job) && (() => {
                              const dRider = riders.find(r => r.id === (job.deliveryRiderId || job.riderId));
                              const riderName = dRider?.nickname || dRider?.name || "Rider";
                              const isCollected = Boolean(job.isShopPaid || job.cashPlaced);
                              const amountFmt = (job.totalAmount || 0).toLocaleString(undefined, {
                                minimumFractionDigits: (job.totalAmount || 0) % 1 !== 0 ? 2 : 0,
                                maximumFractionDigits: 2,
                              });

                              return (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className={`rounded-xl p-2 border transition-all ${
                                    isCollected
                                      ? "bg-emerald-50/70 border-emerald-200/90 text-emerald-900"
                                      : "bg-emerald-50/90 border-emerald-300 text-emerald-950 shadow-2xs"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <div className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                                        isCollected ? "bg-emerald-200/80 text-emerald-800" : "bg-emerald-600 text-white"
                                      }`}>
                                        <Banknote size={13} />
                                      </div>
                                      <div className="min-w-0">
                                        <div className="text-[9px] font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1">
                                          <span>Rider Cash</span>
                                          <span className="text-slate-400 font-normal">•</span>
                                          <span className="truncate max-w-[90px] font-extrabold">{riderName}</span>
                                        </div>
                                        <div className="text-[11px] font-black font-mono text-emerald-950 leading-tight">
                                          ฿{amountFmt}
                                        </div>
                                      </div>
                                    </div>

                                    {isCollected ? (
                                      <span className="inline-flex items-center gap-1 text-[9.5px] font-bold px-2 py-1 rounded-lg bg-white/90 text-emerald-700 border border-emerald-300 shadow-2xs shrink-0">
                                        <CheckCircle2 size={11} className="text-emerald-600" />
                                        <span>Collected</span>
                                      </span>
                                    ) : isBranchManager ? (
                                      <button
                                        type="button"
                                        onClick={(e) => handleCollectRiderCash(job, e)}
                                        className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-all cursor-pointer shrink-0 active:scale-95"
                                        title={`Collect ฿${amountFmt} cash from ${riderName}`}
                                      >
                                        <Banknote size={11} />
                                        <span>Collect Cash</span>
                                      </button>
                                    ) : (
                                      <span className="text-[9.5px] font-bold text-amber-700 bg-amber-100/80 px-2 py-0.5 rounded border border-amber-300 shrink-0">
                                        Pending Cash
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })()}

                            {/* Row 5: Price & Payment Status */}
                            <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-100">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-extrabold text-slate-900">
                                  ฿{(job.totalAmount || 0).toLocaleString(undefined, {
                                    minimumFractionDigits: ((job.totalAmount || 0) % 1 !== 0 || /VAT:\s*exclusive/i.test(job.remark || "")) ? 2 : 0,
                                    maximumFractionDigits: 2,
                                  })}
                                </span>
                                {(() => {
                                  const breakdown = getJobPaymentBreakdown(job);
                                  const isPos = job.source === 'pos' || (job.type as string) === 'in_store';
                                  const fmtPaid = breakdown.totalPaid.toLocaleString(undefined, {
                                    minimumFractionDigits: breakdown.totalPaid % 1 !== 0 ? 2 : 0,
                                    maximumFractionDigits: 2,
                                  });
                                  const statusLabel = breakdown.isFullyPaid ? 'PAID' : breakdown.isPartial ? `PARTIAL (฿${fmtPaid})` : 'UNPAID';
                                  const colorClass = breakdown.isFullyPaid ? 'bg-emerald-100 text-emerald-800 border-emerald-300' : breakdown.isPartial ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-orange-100 text-orange-800 border-orange-300';
                                  const channelLabel = breakdown.isSplit ? `SPLIT (${breakdown.payments.length})` : (job.paymentChannel || '');

                                  // Extract Shop Paid timestamp if paid
                                  let shopPaidTime: string | null = null;
                                  if (breakdown.isFullyPaid) {
                                    if (job.shopPaidAt) {
                                      try {
                                        shopPaidTime = format(new Date(job.shopPaidAt), "HH:mm");
                                      } catch {}
                                    } else if (breakdown.payments.length > 0) {
                                      const lastPayment = breakdown.payments[breakdown.payments.length - 1];
                                      if (lastPayment?.timestamp) {
                                        try {
                                          shopPaidTime = format(new Date(lastPayment.timestamp), "HH:mm");
                                        } catch {}
                                      }
                                    }
                                  }

                                  return (
                                    <div className="inline-flex items-center gap-1 flex-wrap text-[9px]">
                                      {/* Shop Payment Breakdown Badge */}
                                      <span 
                                        title={shopPaidTime ? `Shop Payment Recorded at ${shopPaidTime}` : undefined}
                                        className={`px-1.5 py-0.5 rounded-md uppercase font-bold tracking-wider inline-flex items-center gap-1 border ${colorClass}`}
                                      >
                                        {breakdown.isFullyPaid && <CheckCircle2 size={10} className="text-emerald-600 shrink-0" />}
                                        <span>
                                          {channelLabel ? `${channelLabel} • ` : ''}{isPos ? `SHOP ${statusLabel}` : statusLabel}
                                        </span>
                                        {shopPaidTime && (
                                          <span className="font-mono text-[8px] opacity-80 font-bold">
                                            ({shopPaidTime})
                                          </span>
                                        )}
                                      </span>
                                    </div>
                                  );
                                })()}
                              </div>

                              {(() => {
                                const isCash = job.paymentChannel === "Cash / COD" || (job.paymentMethod || "").toLowerCase() === "cash";
                                const isProcessOrLater = !['tba', 'pending', 'pickup'].includes(job.status);
                                if (isCash && !isJobFullyPaid(job) && !job.isPaid && isProcessOrLater) {
                                  return (
                                    <span title="Collect Cash (COD)" className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 border border-rose-200 text-[9px] font-bold shrink-0">
                                      <Banknote size={10} /> COD
                                    </span>
                                  );
                                }
                                return null;
                              })()}
                            </div>

                            {/* Row 6: Riders & Timestamp Footer */}
                            <div className="flex items-center justify-between pt-1.5 border-t border-slate-100/80">
                              <div className="flex gap-1 flex-wrap items-center">
                                {(job.source as string) === 'recurring_automation' ||
                                job.createdBy === 'System (Auto-Recurring)' ||
                                Boolean(job.remark && job.remark.includes('[Auto-Recurring Order]')) ? (
                                  <span
                                    className="text-[9px] font-bold text-amber-800 bg-amber-50/90 px-1.5 py-0.5 rounded-md border border-amber-200/80 flex items-center gap-1 shrink-0"
                                    title="Automatically created by Recurring Order Schedule (ระบบสร้างให้อัตโนมัติ)"
                                  >
                                    <Zap size={9} className="text-amber-600" /> Auto-Recurring
                                  </span>
                                ) : job.createdBy ? (
                                  <span className="text-[9px] font-bold text-indigo-700 bg-indigo-50/80 px-1.5 py-0.5 rounded-md border border-indigo-200/70 flex items-center gap-1 shrink-0" title={`Created by ${job.createdBy}`}>
                                    <User size={9} className="text-indigo-500" /> {job.createdBy}
                                  </span>
                                ) : null}
                                {job.pickupRiderId && (() => {
                                  const tpInfo = parseJobThirdPartyInfo(job.adminNotesJson);
                                  if (isThirdPartyRiderId(job.pickupRiderId)) {
                                    const pMeta = getThirdPartyVendorMeta(job.pickupRiderId);
                                    const label = getThirdPartyDisplayName(job.pickupRiderId, tpInfo.pickup);
                                    return (
                                      <span
                                        className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-md border flex items-center gap-1 ${pMeta?.badgeClass || "bg-emerald-100 text-emerald-800 border-emerald-300"}`}
                                        title={`3rd-Party Pickup: ${getThirdPartySummaryText(job.pickupRiderId, tpInfo.pickup)}`}
                                      >
                                        <Package size={9} /> 🛵 {label}
                                        {tpInfo.pickup?.cost ? <span>฿{Number(tpInfo.pickup.cost).toLocaleString()}</span> : null}
                                      </span>
                                    );
                                  }
                                  return (
                                    <span className="text-[9px] font-bold text-amber-800 bg-amber-100/80 px-1.5 py-0.5 rounded-md border border-amber-200 flex items-center gap-1" title="Pickup Rider Assigned">
                                      <Package size={9} /> {(() => { const r = riders.find(r => r.id === job.pickupRiderId); return r?.nickname || r?.name || job.pickupRiderId; })()}
                                    </span>
                                  );
                                })()}
                                {job.deliveryRiderId && (() => {
                                  const tpInfo = parseJobThirdPartyInfo(job.adminNotesJson);
                                  if (isThirdPartyRiderId(job.deliveryRiderId)) {
                                    const dMeta = getThirdPartyVendorMeta(job.deliveryRiderId);
                                    const label = getThirdPartyDisplayName(job.deliveryRiderId, tpInfo.delivery);
                                    return (
                                      <span
                                        className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-md border flex items-center gap-1 ${dMeta?.badgeClass || "bg-emerald-100 text-emerald-800 border-emerald-300"}`}
                                        title={`3rd-Party Delivery: ${getThirdPartySummaryText(job.deliveryRiderId, tpInfo.delivery)}`}
                                      >
                                        <Truck size={9} /> 🛵 {label}
                                        {tpInfo.delivery?.cost ? <span>฿{Number(tpInfo.delivery.cost).toLocaleString()}</span> : null}
                                      </span>
                                    );
                                  }
                                  return (
                                    <span className="text-[9px] font-bold text-teal-800 bg-teal-100/80 px-1.5 py-0.5 rounded-md border border-teal-200 flex items-center gap-1" title="Delivery Rider Assigned">
                                      <Truck size={9} /> {(() => { const r = riders.find(r => r.id === job.deliveryRiderId); return r?.nickname || r?.name || job.deliveryRiderId; })()}
                                    </span>
                                  );
                                })()}
                                {status === 'delivery' && isRiderDeliveryJob(job) && !isThirdPartyRiderId(job.deliveryRiderId) && !bMeta.isRiderDelivered && !bMeta.hasDeliveryPhoto && (
                                  bMeta.isLoadedOnVehicle ? (
                                    <span
                                      className="text-[9px] font-black text-white bg-teal-600 p-1 rounded-md border border-teal-700 flex items-center justify-center shadow-2xs"
                                      title={`Loaded on vehicle (${bMeta.loadedOnVehiclePhotoUrls.length} photo(s))${bMeta.loadedOnVehicleAt ? ` at ${format(new Date(bMeta.loadedOnVehicleAt), "HH:mm")}` : ""} • เอาผ้าขึ้นรถแล้ว`}
                                    >
                                      <svg
                                        xmlns="http://www.w3.org/2000/svg"
                                        width="11"
                                        height="11"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="2.4"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        className="shrink-0"
                                      >
                                        <path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14" />
                                        <path d="m7.5 4.27 9 5.15" />
                                        <polyline points="3.29 7 12 12 20.71 7" />
                                        <line x1="12" x2="12" y1="22" y2="12" />
                                        <path d="M19 22v-7" strokeWidth="2.8" />
                                        <path d="m16 18 3-3 3 3" strokeWidth="2.8" />
                                      </svg>
                                    </span>
                                  ) : (
                                    <span
                                      className="text-[9px] font-bold text-amber-800 bg-amber-50 p-1 rounded-md border border-amber-300 flex items-center justify-center"
                                      title="Waiting for vehicle loading photo (รอถ่ายรูปขึ้นรถ)"
                                    >
                                      <Camera size={10} />
                                    </span>
                                  )
                                )}
                                {!job.pickupRiderId && !job.deliveryRiderId && job.riderId && (
                                  <span className="text-[9px] font-bold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded-md border border-slate-200 flex items-center gap-1" title="Rider Assigned"><Truck size={9} /> {(() => { const r = riders.find(r => r.id === job.riderId); return r?.nickname || r?.name || job.riderId; })()}</span>
                                )}
                                {!((job.type as string) === "in_store" || (job.source === "pos" && (job.type as string) !== "delivery" && (job.type as string) !== "full_service")) && (() => {
                                  const activeLeg: "pickup" | "delivery" =
                                    ["tba", "pending", "pickup"].includes(status) ? "pickup" : "delivery";
                                  const mode = extractTaskHandoverMode({ job, legType: activeLeg });
                                  return (
                                    <span
                                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded-md border flex items-center gap-0.5 ${
                                        mode === "meetup"
                                          ? "bg-rose-50 text-rose-700 border-rose-200"
                                          : "bg-slate-50 text-slate-600 border-slate-200"
                                      }`}
                                      title={`${activeLeg === "pickup" ? "Pickup" : "Delivery"} handover: ${mode === "meetup" ? "Meet up" : "Lobby"}`}
                                    >
                                      {mode === "meetup" ? "Meet up" : "Lobby"}
                                    </span>
                                  );
                                })()}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                 {durationMin !== null ? (
                                   <span className="text-[10px] font-semibold text-slate-600">{durationMin}m</span>
                                 ) : (
                                   <span className="text-[10px] text-slate-400 font-medium">{format(new Date(job.createdAt), "HH:mm")}</span>
                                 )}
                              </div>
                            </div>

                            {(isThirdPartyRiderId(job.pickupRiderId) || isThirdPartyRiderId(job.deliveryRiderId)) && (() => {
                              const tpInfo = parseJobThirdPartyInfo(job.adminNotesJson);
                              const legs: Array<{
                                legLabel: "Pickup" | "Delivery";
                                riderId: string;
                                info: typeof tpInfo.pickup;
                              }> = [];
                              if (isThirdPartyRiderId(job.pickupRiderId) && job.pickupRiderId) {
                                legs.push({ legLabel: "Pickup", riderId: job.pickupRiderId, info: tpInfo.pickup });
                              }
                              if (isThirdPartyRiderId(job.deliveryRiderId) && job.deliveryRiderId) {
                                legs.push({ legLabel: "Delivery", riderId: job.deliveryRiderId, info: tpInfo.delivery });
                              }
                              const legsWithDetails = legs.filter(
                                (l) => Boolean(l.info?.trackingUrl)
                              );
                              if (legsWithDetails.length === 0) return null;
                              return (
                                <div className="pt-1 border-t border-slate-100 space-y-1">
                                  {legsWithDetails.map((l) => {
                                    const vMeta = getThirdPartyVendorMeta(l.riderId);
                                    return (
                                      <div
                                        key={`${job.id}-tp-${l.legLabel}`}
                                        className={`flex items-center justify-between gap-1.5 px-1.5 py-1 rounded-md border text-[9.5px] ${vMeta?.accentBgClass || "bg-emerald-50/70"} ${vMeta?.accentBorderClass || "border-emerald-200"}`}
                                      >
                                        <div className="min-w-0 flex items-center gap-1 text-slate-700 truncate">
                                          <span className={`font-extrabold shrink-0 ${vMeta?.accentTextClass || "text-emerald-800"}`}>
                                            {l.legLabel === "Pickup" ? "P" : "D"}·{getThirdPartyDisplayName(l.riderId, l.info)}
                                          </span>
                                          {l.info?.cost ? (
                                            <span className="font-bold text-slate-800 shrink-0">฿{Number(l.info.cost).toLocaleString()}</span>
                                          ) : null}
                                        </div>
                                        {l.info?.trackingUrl && (
                                          <a
                                            href={l.info.trackingUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={(e) => e.stopPropagation()}
                                            className="shrink-0 inline-flex items-center gap-0.5 font-bold text-indigo-600 hover:text-indigo-800 bg-white/80 px-1 py-0.5 rounded border border-indigo-200/80"
                                            title="Open 3rd-party tracking link"
                                          >
                                            Track <ExternalLink size={8.5} />
                                          </a>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              );
                            })()}

                            {((status === 'delivery' && isRiderDeliveryJob(job)) || (status === 'completed' && isRiderDeliveryCompletedJob(job))) && (() => {
                              const isPhotoSent = bMeta.isDeliveryPhotoSent;
                              const hasPhoto = bMeta.hasDeliveryPhoto;
                              return (
                                <div
                                  className={`rounded-xl p-2 border space-y-1.5 ${(bMeta.hasDeliveryPhoto || bMeta.isRiderDelivered) && !isPhotoSent ? "bg-cyan-50/50 border-cyan-300/90 ring-1 ring-cyan-400/20" : "bg-slate-50/90 border-slate-200/80"}`}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <div className="grid grid-cols-2 gap-1.5">
                                    {/* Left: View Delivery Proof Photo */}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (hasPhoto && bMeta.deliveryPhotoUrls[0]) {
                                          setDeliveryPhotoPreviewJobId(job.id);
                                        } else if (onEditJob) {
                                          onEditJob(job);
                                        }
                                      }}
                                      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-left text-[10px] font-bold transition-colors cursor-pointer ${
                                        hasPhoto
                                          ? "bg-white text-slate-700 border-slate-200/90 hover:bg-slate-50 shadow-2xs"
                                          : "bg-white/80 text-slate-400 border-slate-200/70 hover:bg-white"
                                      }`}
                                      title={
                                        hasPhoto
                                          ? `Click to view rider delivery photo (${bMeta.deliveryPhotoCount} photo)`
                                          : "No delivery photo uploaded yet — Click to open job details"
                                      }
                                    >
                                      <Camera size={12} className={hasPhoto ? "text-emerald-600 shrink-0" : "text-slate-400 shrink-0"} />
                                      <div className="min-w-0 flex-1">
                                        <div className="text-[8.5px] uppercase tracking-wider opacity-75 leading-none">
                                          {bMeta.isRiderDelivered || hasPhoto ? "Rider Delivered ✓" : "Delivery Proof"}
                                        </div>
                                        <div className="truncate leading-tight mt-0.5 flex items-center gap-0.5">
                                          <span>{hasPhoto ? `View Photo (${bMeta.deliveryPhotoCount})` : bMeta.isRiderDelivered ? "Delivered" : "Wait Rider"}</span>
                                          {hasPhoto && <ExternalLink size={9} className="opacity-60 shrink-0" />}
                                        </div>
                                      </div>
                                    </button>

                                    {/* Right: Checklist Toggle Photo Sent to Customer */}
                                    <button
                                      type="button"
                                      disabled={!canManageJobs}
                                      onClick={(e) => handleToggleDeliveryPhotoSent(job, e)}
                                      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-left text-[10px] font-bold transition-all ${
                                        !canManageJobs
                                          ? "opacity-60 cursor-not-allowed " + (isPhotoSent ? "bg-emerald-50 text-emerald-700 border-emerald-200/90" : "bg-cyan-50/70 text-cyan-800 border-cyan-200/70")
                                          : isPhotoSent
                                            ? "bg-emerald-50 text-emerald-700 border-emerald-200/90 hover:bg-emerald-100/80 shadow-2xs cursor-pointer"
                                            : "bg-cyan-50/90 text-cyan-800 border-cyan-200/90 hover:bg-cyan-100/80 cursor-pointer"
                                      }`}
                                      title={
                                        isPhotoSent
                                          ? `Sent to Customer${bMeta.deliveryPhotoSentBy ? ` by ${bMeta.deliveryPhotoSentBy}` : ""}${bMeta.deliveryPhotoSentAt ? ` (${format(new Date(bMeta.deliveryPhotoSentAt), "dd/MM HH:mm")})` : ""} — Click to toggle`
                                          : "Delivery photo not sent to customer yet — Click to mark as Sent"
                                      }
                                    >
                                      {isPhotoSent ? (
                                        <CheckCircle2 size={12} className="text-emerald-600 shrink-0" />
                                      ) : (
                                        <Send size={11} className="text-cyan-600 shrink-0" />
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="text-[8.5px] uppercase tracking-wider opacity-75 leading-none">
                                          Customer
                                        </div>
                                        <div className="truncate leading-tight mt-0.5">
                                          {isPhotoSent ? "Photo Sent ✓" : "Not Sent"}
                                        </div>
                                      </div>
                                    </button>
                                  </div>
                                </div>
                              );
                            })()}

                            {status === 'delivery' && isRiderDeliveryJob(job) && canManageJobs && (() => {
                              const isPhotoSent = bMeta.isDeliveryPhotoSent;
                              const isRiderDone = bMeta.hasDeliveryPhoto || bMeta.isRiderDelivered;
                              return (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleMoveJobToColumn(job, "completed");
                                  }}
                                  className={`w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[10.5px] font-bold border transition-all cursor-pointer ${
                                    isPhotoSent
                                      ? "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-xs"
                                      : isRiderDone
                                        ? "bg-cyan-100/80 hover:bg-cyan-200/80 text-cyan-900 border-cyan-300"
                                        : "bg-slate-100 hover:bg-slate-200 text-slate-500 border-slate-200/80"
                                  }`}
                                  title={
                                    isPhotoSent
                                      ? "Customer notified & photo sent — Click to officially Complete Order (Move to Completed)"
                                      : "Please send delivery photo to customer and mark 'Photo Sent ✓' before completing order"
                                  }
                                >
                                  <CheckCircle2 size={12} className={isPhotoSent ? "text-white" : isRiderDone ? "text-cyan-700" : "text-slate-400"} />
                                  <span>{isPhotoSent ? "Complete Order ✓ (Move to Completed)" : "Notify Customer First → Complete"}</span>
                                  <ArrowRight size={11} />
                                </button>
                              );
                            })()}

                            {status === 'delivery' && ((job.type as string) === 'in_store' || (job.source === 'pos' && (job.type as string) !== 'delivery' && (job.type as string) !== 'full_service')) && (() => {
                              const isPaid = isJobFullyPaid(job);
                              return (
                                <div className="pt-2 border-t border-slate-100">
                                  <Button
                                    size="sm"
                                    type="button"
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      if (!isPaid) {
                                        const breakdown = getJobPaymentBreakdown(job);
                                        const remainingStr = breakdown.isPartial ? ` (คงเหลือ ฿${breakdown.remaining.toLocaleString()})` : '';
                                        toast.error(`ไม่สามารถปิดงานได้: Order #${formatJobDisplayId(job.id)} ยังไม่ได้ชำระเงิน${remainingStr} กรุณาบันทึกการชำระเงินก่อน`);
                                        return;
                                      }
                                      try {
                                        const actorDetails = user ? { actorId: user.id, actorName: user.name || user.email, actorRole: user.role } : undefined;
                                        await jobStore.completeJob(job.id, undefined, "delivery", actorDetails);
                                        toast.success(`Order #${formatJobDisplayId(job.id)}: Customer Picked Up (Completed)`);
                                      } catch (err: any) {
                                        toast.error(`ไม่สามารถปิดงานได้: ${err.message}`);
                                      }
                                    }}
                                    className={`w-full h-7 text-[11px] font-bold rounded-lg flex items-center justify-center gap-1.5 shadow-xs cursor-pointer border transition-all ${
                                      isPaid
                                        ? "bg-emerald-600 hover:bg-emerald-700 text-white border-transparent"
                                        : "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300"
                                    }`}
                                    title={isPaid ? "Customer Picked Up (ลูกค้ารับผ้าแล้ว)" : "ยังไม่ได้ชำระเงิน - กรุณาบันทึกการชำระเงินก่อนส่งมอบผ้า"}
                                  >
                                    <CheckCircle2 size={13} className={isPaid ? "text-white" : "text-slate-400"} />
                                    <span>Customer Picked Up</span>
                                    {!isPaid && <span className="text-[9px] font-extrabold text-rose-600 ml-0.5">(ยังไม่ชำระ)</span>}
                                  </Button>
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })}
                      {remainingColCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setKanbanVisibleLimit((prev) => ({
                              ...prev,
                              [status]: (prev[status] || 50) + 60,
                            }))
                          }
                          className="w-full py-2.5 px-3 rounded-xl border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 font-bold text-xs shadow-2xs transition-colors cursor-pointer shrink-0"
                        >
                          Show More (+{Math.min(60, remainingColCount)} of {remainingColCount} remaining)
                        </button>
                      )}
                    </>
                  );
                })()}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <Dialog open={!!cancellingJob} onOpenChange={(open) => {
        if (!open) {
          setCancellingJob(null);
          setCancelReason("");
        }
      }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel Job {cancellingJob ? `#${formatJobDisplayId(cancellingJob.id)}` : ""}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Reason for cancellation <span className="text-red-500">*</span></Label>
              <Input 
                value={cancelReason} 
                onChange={e => setCancelReason(e.target.value)} 
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && cancelReason.trim()) {
                    e.preventDefault();
                    handleConfirmCancel();
                  }
                }}
                placeholder="e.g. Customer requested, Invalid location..."
                autoFocus
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setCancellingJob(null); setCancelReason(""); }}>Keep Job</Button>
            <Button 
              disabled={!cancelReason.trim()}
              onClick={handleConfirmCancel} 
              className="bg-red-600 text-white hover:bg-red-700"
            >
              Confirm Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={reopenDialog.isOpen} onOpenChange={(open) => !open && setReopenDialog(prev => ({ ...prev, isOpen: false }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reopen Job</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Reason for moving job out of completed <span className="text-red-500">*</span></Label>
              <Input 
                id="reopen-reason-input"
                value={reopenDialog.reason} 
                onChange={e => setReopenDialog(prev => ({ ...prev, reason: e.target.value }))} 
                placeholder="e.g. Laundry needs rewashing, Customer changed request..."
                autoFocus
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReopenDialog(prev => ({ ...prev, isOpen: false }))}>Cancel</Button>
            <Button 
              id="confirm-reopen-btn"
              disabled={!reopenDialog.reason.trim()}
              onClick={async () => {
                const { jobId, targetStatus, reason } = reopenDialog;
                if (!jobId || !targetStatus) return;
                try {
                  const job = filteredJobs.find(j => j.id === jobId);
                  if (!job) return;

                  const targetCol = targetStatus as KanbanColumnId;
                  const dbStatus: JobStatus = (targetCol === "billing" || targetCol === "process") ? "billing" : (targetCol as JobStatus);
                  const stagePatch: Record<string, any> =
                    targetCol === "billing"
                      ? { kanbanStage: "billing" }
                      : targetCol === "process"
                      ? { kanbanStage: "process" }
                      : {};

                  const updatedJson = buildUpdatedAdminNotesJson(
                    job,
                    stagePatch,
                    `Reopened Job: Status changed from Completed to ${statusConfig[targetCol]?.label || targetCol}. Reason: ${reason.trim()}`
                  );

                  const updates: any = {
                    status: dbStatus,
                    adminNotesJson: updatedJson,
                  };
                  if (targetCol === "billing") updates.subStatus = "billing";
                  else if (targetCol === "process") updates.subStatus = "wash";

                  const actorDetails = user ? { actorId: user.id, actorName: user.name || user.email, actorRole: user.role } : undefined;
                  await jobStore.updateJobDetails(jobId, updates, actorDetails);
                  toast.success(`Job updated to ${statusConfig[targetCol]?.label || targetCol}`);
                  setReopenDialog({ isOpen: false, jobId: "", targetStatus: "", reason: "" });
                } catch (e: any) {
                  toast.error(`Error: ${e.message}`);
                }
              }} 
              className="bg-indigo-600 text-white hover:bg-indigo-700"
            >
              Confirm Reopen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delivery Proof Photos & Customer Notification Dialog */}
      <Dialog open={!!deliveryPhotoPreviewJob} onOpenChange={(open) => !open && setDeliveryPhotoPreviewJobId(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          {deliveryPhotoPreviewJob && (() => {
            const bMeta = getJobBillingMeta(deliveryPhotoPreviewJob);
            const isPhotoSent = bMeta.isDeliveryPhotoSent;
            const photos = bMeta.deliveryPhotoUrls;
            const riderObj = riders.find(r => r.id === (deliveryPhotoPreviewJob.deliveryRiderId || deliveryPhotoPreviewJob.riderId));
            const riderName = riderObj?.nickname || riderObj?.name || deliveryPhotoPreviewJob.deliveryRiderId || deliveryPhotoPreviewJob.riderId || "Rider";
            const matchedCustomer = findMatchingCustomer(customers, {
              customerId: deliveryPhotoPreviewJob.customerId,
              customerPhone: deliveryPhotoPreviewJob.customerPhone,
              customerName: deliveryPhotoPreviewJob.customerName,
            });
            const cleanLineHandle = (s?: string | null) => {
              if (!s) return "";
              const v = s.trim().toLowerCase().replace(/^@+/, "").trim();
              if (!v || v.length < 2 || v === "-" || v === "--" || v === "n/a" || v === "none" || v === "line user" || !/[a-z0-9\u0E00-\u0E7F]/i.test(v)) return "";
              return v;
            };
            const customerLineId = bMeta.customerLineId || matchedCustomer?.lineId || "";
            const isLinkedLineUserId = /^U[0-9a-f]{32}$/i.test(customerLineId.trim());
            const normTargetLineHandle = cleanLineHandle(customerLineId);
            const normTargetCustName = cleanLineHandle(matchedCustomer?.name || deliveryPhotoPreviewJob.customerName);
            const autoMatchedLineContact = !isLinkedLineUserId
              ? (() => {
                  if (matchedCustomer) {
                    const byLinkedId = lineOaContacts.filter((c) => c.linkedCustomerId === matchedCustomer.id);
                    if (byLinkedId.length === 1) return byLinkedId[0];
                  }
                  if (normTargetLineHandle) {
                    const byHandle = lineOaContacts.filter(
                      (c) => cleanLineHandle(c.displayName) === normTargetLineHandle
                    );
                    if (byHandle.length === 1) return byHandle[0];
                  }
                  if (normTargetCustName) {
                    const sameNameCustomers = customers.filter(
                      (c) => cleanLineHandle(c.name) === normTargetCustName
                    );
                    const byName = lineOaContacts.filter(
                      (c) => cleanLineHandle(c.displayName) === normTargetCustName
                    );
                    if (sameNameCustomers.length === 1 && byName.length === 1) {
                      return byName[0];
                    }
                  }
                  return undefined;
                })()
              : undefined;
            const effectiveLineUserId =
              selectedLineUserId ||
              (isLinkedLineUserId ? customerLineId.trim() : autoMatchedLineContact?.userId || "");
            const linkedLineContact = lineOaContacts.find(
              (c) =>
                c.userId === effectiveLineUserId ||
                (matchedCustomer && c.linkedCustomerId === matchedCustomer.id)
            );

            const copyPhotoBlobToClipboard = async (photoUrl: string): Promise<boolean> => {
              if (!photoUrl) return false;
              const img = new Image();
              img.crossOrigin = "anonymous";
              await new Promise<void>((resolve, reject) => {
                img.onload = () => resolve();
                img.onerror = () => reject(new Error("Failed to load image"));
                img.src = photoUrl;
              });
              const canvas = document.createElement("canvas");
              canvas.width = img.naturalWidth || img.width;
              canvas.height = img.naturalHeight || img.height;
              const ctx = canvas.getContext("2d");
              if (!ctx) throw new Error("Canvas unavailable");
              ctx.drawImage(img, 0, 0);
              const blob = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob((b) => resolve(b), "image/png")
              );
              if (!blob) throw new Error("Failed to convert image");
              await navigator.clipboard.write([
                new ClipboardItem({ "image/png": blob }),
              ]);
              return true;
            };

            const handleCopyPhotoToClipboard = async (photoUrl: string) => {
              setIsCopyingPhoto(true);
              try {
                await copyPhotoBlobToClipboard(photoUrl);
                toast.success("Copied delivery photo to clipboard! Press Ctrl+V in LINE or WhatsApp chat.");
              } catch {
                const fullUrl = photoUrl.startsWith("http")
                  ? photoUrl
                  : `${window.location.origin}${photoUrl}`;
                await navigator.clipboard.writeText(fullUrl);
                toast.success("Copied delivery photo link to clipboard!");
              } finally {
                setIsCopyingPhoto(false);
              }
            };

            const handleSendViaWhatsApp = async (photoUrl?: string) => {
              const targetPhoto = photoUrl || photos[0] || "";
              const rawCandidate = (
                bMeta.customerWhatsappId ||
                matchedCustomer?.whatsappId ||
                deliveryPhotoPreviewJob.customerPhone ||
                matchedCustomer?.phone ||
                ""
              ).trim();
              const digits = rawCandidate.replace(/\D/g, "");
              let formattedPhone = "";
              if (digits.startsWith("00") && digits.length > 4) {
                formattedPhone = digits.slice(2);
              } else if (digits.startsWith("0") && digits.length === 10) {
                formattedPhone = "66" + digits.slice(1);
              } else if (digits.length >= 8) {
                formattedPhone = digits;
              }

              const jobBranch = shopLocations.find((s) => s.id === deliveryPhotoPreviewJob.branchId);
              const locSignal = [
                deliveryPhotoPreviewJob.dropoffLocation || "",
                deliveryPhotoPreviewJob.pickupLocation || "",
                deliveryPhotoPreviewJob.deliveryAddress || "",
                matchedCustomer?.defaultAddress || "",
                jobBranch?.name || "",
                jobBranch?.area || "",
                deliveryPhotoPreviewJob.branchId || "",
              ].join(" ");
              const dLat = Number(deliveryPhotoPreviewJob.dropoffCoords?.lat || deliveryPhotoPreviewJob.pickupCoords?.lat || 0);
              const dLng = Number(deliveryPhotoPreviewJob.dropoffCoords?.lng || deliveryPhotoPreviewJob.pickupCoords?.lng || 0);
              const isPattayaCoords = dLat > 12.5 && dLat < 13.35 && dLng > 100.75 && dLng < 101.15;
              const isPattayaOrder =
                (jobBranch?.area || "").toUpperCase() === "PTY" ||
                isPattayaCoords ||
                /pattaya|พัทยา|chonburi|ชลบุรี|jomtien|จอมเทียน|naklua|นาเกลือ|pratumnak|พระตำหนัก|banglamung|บางละมุง/i.test(locSignal);
              const googleReviewUrl = isPattayaOrder
                ? "https://g.page/r/Ca87xY1AD8r3EBE/review"
                : "https://g.page/r/CRQrSI5dp5a8EBE/review";

              const msg = `✨ Hello ${deliveryPhotoPreviewJob.customerName || "Valued Customer"},\nYour laundry order #${formatJobDisplayId(deliveryPhotoPreviewJob.id)} has been delivered! 🧺🚚${
                deliveryPhotoPreviewJob.dropoffLocation ? `\n📍 Location: ${deliveryPhotoPreviewJob.dropoffLocation}` : ""
              }\n\nThank you for choosing That Laundry Shop! 💚\nIf you are happy with our service, please give us an honest good review on Google:\n${googleReviewUrl}`;
              const waUrl = formattedPhone
                ? `https://wa.me/${formattedPhone}?text=${encodeURIComponent(msg)}`
                : `https://wa.me/?text=${encodeURIComponent(msg)}`;

              // Open WhatsApp window synchronously first so browser popup blocker never blocks it
              window.open(waUrl, "_blank", "noopener,noreferrer");

              // Copy actual PNG image into clipboard so admin can immediately press Ctrl+V in WhatsApp
              if (targetPhoto) {
                setIsCopyingPhoto(true);
                try {
                  await copyPhotoBlobToClipboard(targetPhoto);
                  toast.success(
                    "📸 Copied actual photo to clipboard & opened WhatsApp! Just press Ctrl+V and Enter in WhatsApp chat.",
                    { duration: 6000 }
                  );
                } catch {
                  toast.info("Opened WhatsApp chat! (Click 'Copy Photo' if you need to copy the image again)");
                } finally {
                  setIsCopyingPhoto(false);
                }
              }

              // Also mark order contact channel as WhatsApp & mark Delivery Photo Sent if user has permission
              if (canManageJobs && !isPhotoSent) {
                const staffName = (user as any)?.name || user?.email || "Staff";
                const nowIso = new Date().toISOString();
                const updatedAdminNotesJson = buildUpdatedAdminNotesJson(
                  deliveryPhotoPreviewJob,
                  {
                    contactChannel: bMeta.contactChannel || "whatsapp",
                    isDeliveryPhotoSent: true,
                    deliveryPhotoSentAt: nowIso,
                    deliveryPhotoSentBy: `${staffName} (WhatsApp)`,
                  },
                  `Delivery photo sent to customer via WhatsApp by ${staffName}`
                );
                const actorDetails = user ? { actorId: user.id, actorName: staffName, actorRole: user.role } : undefined;
                jobStore.updateJobDetails(
                  deliveryPhotoPreviewJob.id,
                  { adminNotesJson: updatedAdminNotesJson },
                  actorDetails
                ).catch(() => {});
              }
            };

            const handleSendViaLineOa = async () => {
              setIsSendingLineProof(true);
              try {
                const res = await sendDeliveryProofViaLineAction({
                  jobId: deliveryPhotoPreviewJob.id,
                  overrideLineUserId: effectiveLineUserId || undefined,
                  actorName: (user as any)?.name || user?.email || "Staff",
                });
                if (res.success) {
                  const { refreshDb } = await import("@/lib/api");
                  await refreshDb();
                  toast.success(
                    `Sent delivery proof photo(s) to customer via LINE OA! ✓`
                  );
                } else {
                  toast.error(res.error || "Failed to send via LINE OA");
                }
              } catch (err: any) {
                toast.error(err?.message || "Error sending via LINE OA");
              } finally {
                setIsSendingLineProof(false);
              }
            };

            return (
              <>
                <DialogHeader>
                  <DialogTitle className="flex items-center justify-between gap-2 pr-6">
                    <div className="flex items-center gap-2">
                      <Camera className="w-5 h-5 text-teal-600" />
                      <span>Delivery Proof & Customer Notification — #{formatJobDisplayId(deliveryPhotoPreviewJob.id)}</span>
                    </div>
                    <Badge className={isPhotoSent ? "bg-emerald-100 text-emerald-800 border-emerald-300" : "bg-cyan-100 text-cyan-900 border-cyan-300"}>
                      {isPhotoSent ? "Customer Notified (Photo Sent ✓)" : "Photo Not Sent Yet"}
                    </Badge>
                  </DialogTitle>
                </DialogHeader>

                <div className="space-y-4 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-slate-500 font-medium">Customer: </span>
                      <span className="font-bold text-slate-900">{deliveryPhotoPreviewJob.customerName || "Walk-in"}</span>
                      {deliveryPhotoPreviewJob.customerPhone && (
                        <span className="text-slate-500">({deliveryPhotoPreviewJob.customerPhone})</span>
                      )}
                      {(() => {
                        const chInfo = getCustomerContactChannels(deliveryPhotoPreviewJob, matchedCustomer, bMeta);
                        return (
                          <span className="inline-flex items-center gap-1 ml-1">
                            <button
                              type="button"
                              onClick={() => {
                                const nextJson = buildUpdatedAdminNotesJson(deliveryPhotoPreviewJob, { contactChannel: "line" });
                                jobStore.updateJobDetails(deliveryPhotoPreviewJob.id, { adminNotesJson: nextJson });
                                toast.success("Set order contact channel to LINE OA 💚");
                              }}
                              className={`px-2 py-0.5 rounded text-[10px] font-black border cursor-pointer transition-all ${
                                chInfo.primary === "line"
                                  ? "bg-[#06C755] text-white border-[#06C755] shadow-2xs"
                                  : "bg-white text-slate-600 border-slate-200 hover:border-[#06C755]"
                              }`}
                            >
                              💚 Contacted via LINE OA {chInfo.primary === "line" ? "✓" : ""}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const nextJson = buildUpdatedAdminNotesJson(deliveryPhotoPreviewJob, { contactChannel: "whatsapp" });
                                jobStore.updateJobDetails(deliveryPhotoPreviewJob.id, { adminNotesJson: nextJson });
                                toast.success("Set order contact channel to WhatsApp 💬");
                              }}
                              className={`px-2 py-0.5 rounded text-[10px] font-black border cursor-pointer transition-all ${
                                chInfo.primary === "whatsapp"
                                  ? "bg-teal-600 text-white border-teal-600 shadow-2xs"
                                  : "bg-white text-slate-600 border-slate-200 hover:border-teal-600"
                              }`}
                            >
                              💬 Contacted via WhatsApp {chInfo.primary === "whatsapp" ? "✓" : ""}
                            </button>
                          </span>
                        );
                      })()}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-500 font-medium">Delivered by: </span>
                      <span className="font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200">
                        {riderName}
                      </span>
                      {bMeta.deliveredAt && (
                        <span className="text-slate-500">
                          at {format(new Date(bMeta.deliveredAt), "dd MMM HH:mm")}
                        </span>
                      )}
                    </div>
                  </div>

                  {photos.length === 0 ? (
                    <div className="py-10 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl">
                      No delivery proof photos uploaded for this order yet.
                    </div>
                  ) : (
                    <div className={`grid gap-3 ${photos.length === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"}`}>
                      {photos.map((url, idx) => (
                        <div key={idx} className="group relative rounded-xl overflow-hidden border border-slate-200 bg-slate-950/5 flex flex-col">
                          <a href={url} target="_blank" rel="noopener noreferrer" className="block relative">
                            <img
                              src={url}
                              alt={`Delivery proof ${idx + 1}`}
                              className="w-full max-h-[380px] object-contain bg-slate-900/5"
                            />
                          </a>
                           <div className="flex items-center justify-between px-3 py-2 bg-white border-t border-slate-100 text-xs">
                            <span className="font-bold text-slate-600">Photo #{idx + 1}</span>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => handleSendViaWhatsApp(url)}
                                disabled={isCopyingPhoto}
                                className="inline-flex items-center gap-1 font-bold text-teal-700 hover:text-teal-800 cursor-pointer"
                                title="Auto-copy this photo & open WhatsApp chat"
                              >
                                <MessageCircle size={12} />
                                <span>WhatsApp (Copy + Open)</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopyPhotoToClipboard(url)}
                                disabled={isCopyingPhoto}
                                className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                              >
                                <Copy size={12} />
                                <span>Copy Image</span>
                              </button>
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-bold text-indigo-600 hover:text-indigo-700"
                              >
                                <span>Open Full Image</span>
                                <ExternalLink size={12} />
                              </a>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* LINE OA & WhatsApp Quick Send Bar */}
                  {photos.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs flex-wrap">
                          <span className="px-2 py-0.5 rounded bg-[#06C755] text-white font-black text-[10px]">
                            LINE OA
                          </span>
                          <span className="font-bold text-slate-800">
                            LINE ID Lookup:
                          </span>
                          {effectiveLineUserId ? (
                            <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px] font-bold">
                              ✓ Found LINE ID ({linkedLineContact?.displayName || matchedCustomer?.name || effectiveLineUserId.slice(0, 10) + "..."})
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] text-amber-800 border-amber-300 bg-amber-50 font-bold">
                              {customerLineId ? `Saved Handle: ${customerLineId} (Awaiting Chat Sync)` : "No LINE ID on Profile"}
                            </Badge>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isCopyingPhoto}
                            onClick={() => handleCopyPhotoToClipboard(photos[0])}
                            className="h-8 text-xs font-bold border-slate-300 bg-white hover:bg-slate-100 cursor-pointer"
                          >
                            <Copy size={13} className="mr-1.5 text-slate-600" />
                            <span>Copy Photo</span>
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isCopyingPhoto}
                            onClick={() => handleSendViaWhatsApp(photos[0])}
                            className="h-8 text-xs font-bold border-emerald-300 bg-emerald-50/60 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                            title="Copies actual photo to clipboard & opens customer's WhatsApp chat"
                          >
                            <MessageCircle size={13} className="mr-1.5 text-emerald-600" />
                            <span>WhatsApp (Copy Photo + Open)</span>
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            disabled={isSendingLineProof || !effectiveLineUserId}
                            onClick={handleSendViaLineOa}
                            className="h-8 text-xs font-bold bg-[#06C755] hover:bg-[#05b34c] text-white shadow-2xs disabled:opacity-50 cursor-pointer"
                          >
                            <Send size={13} className="mr-1.5" />
                            <span>{isSendingLineProof ? "Sending..." : "Send via LINE OA"}</span>
                          </Button>
                        </div>
                      </div>

                      {/* Verified Recipient Identity Card */}
                      {effectiveLineUserId && (
                        <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-200 text-xs">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {linkedLineContact?.pictureUrl ? (
                              <img
                                src={linkedLineContact.pictureUrl}
                                alt={linkedLineContact.displayName}
                                className="w-7 h-7 rounded-full object-cover border border-emerald-300 shrink-0"
                              />
                            ) : (
                              <div className="w-7 h-7 rounded-full bg-[#06C755] text-white font-black flex items-center justify-center text-[11px] shrink-0">
                                LINE
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="font-bold text-emerald-950 truncate">
                                Sending to LINE: {linkedLineContact?.displayName || matchedCustomer?.name || "Matched Customer"}
                              </p>
                              <p className="text-[10px] text-emerald-700 font-mono truncate">
                                CRM Customer: {matchedCustomer?.name || deliveryPhotoPreviewJob.customerName} ({deliveryPhotoPreviewJob.customerPhone || "No phone"}) • LINE ID: {effectiveLineUserId.slice(0, 14)}...
                              </p>
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-col gap-2 pt-2 border-t border-slate-200/80 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-slate-600 font-bold">
                            Look up Customer ID from @thatlaundryshop Followers ({lineOaContacts.length.toLocaleString()}
                            {lineTotalFollowersCount > lineOaContacts.length ? ` / ${lineTotalFollowersCount.toLocaleString()}` : ""} loaded):
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${
                                isSyncingLineFollowers
                                  ? "bg-amber-50 text-amber-800 border-amber-200"
                                  : "bg-emerald-50 text-emerald-800 border-emerald-200"
                              }`}
                            >
                              <RefreshCw size={10} className={isSyncingLineFollowers ? "animate-spin text-amber-600" : "text-emerald-600"} />
                              <span>{isSyncingLineFollowers ? "Auto-Syncing @thatlaundryshop..." : "Auto-Synced @thatlaundryshop"}</span>
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isSyncingLineFollowers}
                              onClick={async () => {
                                setIsSyncingLineFollowers(true);
                                try {
                                  const res = await syncLineOaFollowersAction(400);
                                  if (res.success) {
                                    setLineOaContacts(res.contacts || []);
                                    if (res.totalFollowersCount) setLineTotalFollowersCount(res.totalFollowersCount);
                                    toast.success(
                                      res.syncedCount > 0
                                        ? `Synced ${res.syncedCount} new LINE followers (${res.linkedCustomerCount} auto-matched to CRM customers)!`
                                        : `All ${res.contacts.length.toLocaleString()} @thatlaundryshop followers are up to date!`
                                    );
                                  } else {
                                    toast.error(res.error || "Failed to sync LINE followers");
                                  }
                                } catch (err: any) {
                                  toast.error(err?.message || "Sync failed");
                                } finally {
                                  setIsSyncingLineFollowers(false);
                                }
                              }}
                              className="h-7 px-2 text-[10.5px] font-bold border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                              title="Force immediate re-check of @thatlaundryshop followers"
                            >
                              <RefreshCw size={11} className={isSyncingLineFollowers ? "animate-spin" : ""} />
                            </Button>
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row gap-2">
                          <Input
                            value={lineContactSearch}
                            onChange={(e) => setLineContactSearch(e.target.value)}
                            placeholder="Search by customer's LINE name..."
                            className="h-8 text-xs sm:w-56 bg-white"
                          />
                          <select
                            value={selectedLineUserId || effectiveLineUserId}
                            onChange={(e) => setSelectedLineUserId(e.target.value)}
                            className="flex-1 h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-800"
                          >
                            <option value="">-- Select customer by LINE Display Name / ID --</option>
                            {lineOaContacts
                              .filter(
                                (c) =>
                                  !lineContactSearch.trim() ||
                                  c.displayName.toLowerCase().includes(lineContactSearch.trim().toLowerCase()) ||
                                  (c.linkedCustomerName &&
                                    c.linkedCustomerName.toLowerCase().includes(lineContactSearch.trim().toLowerCase()))
                              )
                              .slice(0, 200)
                              .map((c) => (
                                <option key={c.userId} value={c.userId}>
                                  {c.displayName} {c.linkedCustomerName ? `(CRM: ${c.linkedCustomerName})` : ""} — {c.userId.slice(0, 10)}...
                                </option>
                              ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  )}

                  {bMeta.deliveryPhotoSentAt && (
                    <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                      <span>
                        Marked as <strong>Photo Sent to Customer</strong>
                        {bMeta.deliveryPhotoSentBy ? ` by ${bMeta.deliveryPhotoSentBy}` : ""} on{" "}
                        {format(new Date(bMeta.deliveryPhotoSentAt), "dd MMM yyyy, HH:mm")}
                      </span>
                    </div>
                  )}
                </div>

                <DialogFooter className="flex flex-col sm:flex-row gap-2 sm:justify-between items-center pt-2 border-t border-slate-100">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDeliveryPhotoPreviewJobId(null)}
                  >
                    Close
                  </Button>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      disabled={!canManageJobs}
                      onClick={(e) => handleToggleDeliveryPhotoSent(deliveryPhotoPreviewJob, e)}
                      className={
                        isPhotoSent
                          ? "bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300"
                          : "bg-cyan-600 hover:bg-cyan-700 text-white"
                      }
                    >
                      {isPhotoSent ? "Unmark Photo Sent" : "Mark Photo Sent to Customer ✓"}
                    </Button>
                    {deliveryPhotoPreviewJob.status === "delivery" && canManageJobs && (
                      <Button
                        type="button"
                        onClick={async (e) => {
                          if (!isPhotoSent) {
                            await handleToggleDeliveryPhotoSent(deliveryPhotoPreviewJob, e);
                          }
                          await handleMoveJobToColumn(
                            {
                              ...deliveryPhotoPreviewJob,
                              adminNotesJson: buildUpdatedAdminNotesJson(deliveryPhotoPreviewJob, {
                                isDeliveryPhotoSent: true,
                              }),
                            } as Job,
                            "completed"
                          );
                          setDeliveryPhotoPreviewJobId(null);
                        }}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                      >
                        <CheckCircle2 className="w-4 h-4 mr-1.5" />
                        {isPhotoSent ? "Complete Order ✓" : "Mark Photo Sent & Complete Order ✓"}
                      </Button>
                    )}
                  </div>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Beam Online Payment Dialog */}
      <OnlinePaymentDialog
        isOpen={!!onlinePaymentJob}
        onClose={() => setOnlinePaymentJob(null)}
        job={onlinePaymentJob}
        customAmount={onlinePaymentJob?.totalAmount ?? undefined}
        onPaymentSuccess={async (paidInfo) => {
          if (onlinePaymentJob) {
            const { api, refreshDb } = await import("@/lib/api");
            await refreshDb();
            const updated = jobStore.getSnapshot().find(j => j.id === onlinePaymentJob.id) || onlinePaymentJob;
            api.applyServerJob(
              { ...updated, isPaid: true, isShopPaid: true, paymentChannel: paidInfo.channel },
              undefined,
              { clearSaveState: true }
            );
            jobStore.notify();
            setReceiptJob({ ...updated, isPaid: true, isShopPaid: true, paymentChannel: paidInfo.channel } as Job);
            setShowReceipt(true);
          }
          setOnlinePaymentJob(null);
        }}
      />

      {/* Receipt Viewer & Printer Dialog for AllJobs */}
      {receiptJob && (
        systemSettings?.receiptPaperSize === "A5" ? (
          <A5ReceiptDialog
            open={showReceipt}
            onOpenChange={(open) => {
              setShowReceipt(open);
              if (!open) setReceiptJob(null);
            }}
            receiptData={formatJobToReceiptData(receiptJob)}
            activeShop={shopLocations.find(s => s.id === receiptJob?.branchId) || shopLocations[0]}
            currentLanguage={systemSettings?.language || "th"}
          />
        ) : (
          <ThermalReceiptDialog
            open={showReceipt}
            onOpenChange={(open) => {
              setShowReceipt(open);
              if (!open) setReceiptJob(null);
            }}
            receiptData={formatJobToReceiptData(receiptJob)}
            activeShop={shopLocations.find(s => s.id === receiptJob?.branchId) || shopLocations[0]}
            receiptPaperSize={systemSettings?.receiptPaperSize || "80mm"}
            currentLanguage={systemSettings?.language || "th"}
          />
        )
      )}

      {/* Daily Sale Summary Dialog */}
      <DailySaleDialog
        isOpen={showDailySale}
        onClose={() => setShowDailySale(false)}
        jobs={jobs}
        user={user}
        shopLocations={shopLocations}
        selectedBranchIds={selectedBranchIds}
        customers={customers}
        onViewJob={
          onEditJob
            ? (job) => {
                reopenDailySaleAfterEditRef.current = true;
                onEditJob(job);
              }
            : undefined
        }
      />

      {/* Open Cashier Shift Dialog (for All Jobs & Create/Pay Guard) */}
      <Dialog open={isOpenShiftModalOpen} onOpenChange={setIsOpenShiftModalOpen}>
        <DialogContent className="z-[110] max-w-md p-5 bg-white border border-slate-200 shadow-2xl rounded-2xl">
          <DialogHeader className="mb-2">
            <DialogTitle className="text-base font-black text-slate-900 flex items-center gap-2">
              <Banknote className="text-emerald-600" size={18} />
              <span>เปิดรอบลิ้นชักเงินสด (Open Cashier Shift)</span>
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleOpenBranchShiftSubmit} className="space-y-4">
            {shopLocations.filter(s => s.isPosEnabled).length > 1 && (
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">สาขา (Branch)</Label>
                <select
                  value={modalTargetBranch?.id || ""}
                  onChange={(e) => setShiftModalBranchId(e.target.value)}
                  className="w-full h-9 px-3 text-xs font-bold border border-slate-200 rounded-xl bg-slate-50 text-slate-800 outline-none"
                >
                  {shopLocations.filter(s => s.isPosEnabled).map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
            )}
            {modalTargetBranch && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50/80 border border-emerald-200/80 text-xs font-bold text-emerald-900 flex items-center justify-between">
                <span>สาขา: {getBranchShortName(modalTargetBranch.name)}</span>
                <span>ผู้เปิดกะ: {(user as any)?.name || user?.email}</span>
              </div>
            )}
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-700">
                เงินทอนเริ่มต้นในลิ้นชัก (Starting Float ฿) *
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-slate-400">฿</span>
                <Input
                  type="number"
                  step="any"
                  min="0"
                  required
                  placeholder="0.00"
                  value={startingCashInput}
                  onChange={(e) => setStartingCashInput(e.target.value)}
                  className="pl-7 h-10 font-black text-base"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-700">หมายเหตุเปิดกะ (Notes)</Label>
              <Input
                type="text"
                placeholder="เช่น เงินทอนครบถ้วน..."
                value={openShiftNotesInput}
                onChange={(e) => setOpenShiftNotesInput(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
            <DialogFooter className="pt-2 border-t border-slate-100 gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setIsOpenShiftModalOpen(false)} className="h-9 rounded-xl text-xs font-bold cursor-pointer">
                ยกเลิก
              </Button>
              <Button type="submit" disabled={isShiftSubmitting} className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl cursor-pointer flex items-center gap-1.5">
                {isShiftSubmitting ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                <span>ยืนยันเปิดกะลิ้นชัก</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Close Cashier Shift & Drawer Summary Dialog */}
      <Dialog open={isCloseShiftModalOpen} onOpenChange={setIsCloseShiftModalOpen}>
        <DialogContent className="z-[110] max-w-md p-5 bg-white border border-slate-200 shadow-2xl rounded-2xl">
          <DialogHeader className="mb-2">
            <DialogTitle className="text-base font-black text-slate-900 flex items-center gap-2">
              <Banknote className="text-rose-600" size={18} />
              <span>สรุปยอดลิ้นชักและปิดกะ (Close Shift Report)</span>
            </DialogTitle>
          </DialogHeader>
          {modalTargetShift ? (
            <form onSubmit={handleCloseBranchShiftSubmit} className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2 text-xs font-semibold text-slate-700">
                <div className="flex justify-between items-center text-[10.5px] text-slate-500 font-bold border-b border-slate-200 pb-1.5">
                  <span>พนักงาน: {modalTargetShift.userName}</span>
                  <span>เปิดเมื่อ: {format(new Date(modalTargetShift.openedAt), "dd/MM/yyyy HH:mm")}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">1. เงินทอนเริ่มต้น (Starting Float):</span>
                  <span className="font-bold text-slate-900">฿{modalTargetShift.startingCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">2. ยอดรับเงินสดในกะ (Cash Sales):</span>
                  <span className="font-bold text-emerald-600">+฿{modalShiftStats.cashSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between font-black border-t border-dashed border-slate-300 pt-2 text-sm text-slate-900">
                  <span>เงินสดที่ควรมีในลิ้นชัก (Expected Cash):</span>
                  <span className="text-emerald-700">฿{modalShiftStats.expectedCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>

                <div className="border-t border-slate-200 pt-2 mt-1 space-y-1 text-[11px]">
                  <p className="text-slate-500 font-bold">ยอดรับชำระช่องทางอื่น (Non-Cash Sales):</p>
                  <div className="flex justify-between text-slate-600">
                    <span>• โอนเงิน / QR (Bank Transfer):</span>
                    <span>฿{modalShiftStats.transferSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>• บัตรเครดิต (Card):</span>
                    <span>฿{modalShiftStats.cardSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>• ตัดกระเป๋าสมาชิก (Member Wallet):</span>
                    <span>฿{modalShiftStats.creditSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                </div>

                <div className="border-t border-slate-200 pt-2 mt-1 flex items-center justify-between text-[11px] text-slate-700 font-bold">
                  <span>จำนวนบิลที่รับชำระในกะนี้:</span>
                  <span>
                    {modalShiftStats.totalOrders} ออเดอร์ (หน้าร้าน {modalShiftStats.walkInOrders} • รับ-ส่ง {modalShiftStats.deliveryOrders})
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-800">
                  เงินสดนับจริงในลิ้นชัก (Actual Cash in Drawer ฿) *
                </Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-slate-400">฿</span>
                  <Input
                    type="number"
                    step="any"
                    min="0"
                    required
                    placeholder="0.00"
                    value={actualCashInput}
                    onChange={(e) => setActualCashInput(e.target.value)}
                    className="pl-7 h-10 font-black text-base"
                  />
                </div>
              </div>

              {actualCashInput !== "" && !isNaN(parseFloat(actualCashInput)) && (() => {
                const diff = parseFloat(actualCashInput) - modalShiftStats.expectedCash;
                return (
                  <div className="flex justify-between items-center text-xs font-bold rounded-xl p-2.5 border bg-slate-50">
                    <span className="text-slate-600">ส่วนต่างลิ้นชัก (Variance):</span>
                    {diff > 0 ? (
                      <span className="text-blue-600 font-black">
                        +฿{diff.toLocaleString(undefined, { minimumFractionDigits: 2 })} (เงินเกิน / Overage)
                      </span>
                    ) : diff < 0 ? (
                      <span className="text-rose-600 font-black">
                        ฿{diff.toLocaleString(undefined, { minimumFractionDigits: 2 })} (เงินขาด / Shortage)
                      </span>
                    ) : (
                      <span className="text-emerald-600 font-black">฿0.00 (ยอดตรงพอดี / Balanced)</span>
                    )}
                  </div>
                );
              })()}

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-800">หมายเหตุปิดกะ (Closing Notes)</Label>
                <Input
                  type="text"
                  placeholder="เช่น ส่งยอดบัญชีเรียบร้อย..."
                  value={closeShiftNotesInput}
                  onChange={(e) => setCloseShiftNotesInput(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>

              <DialogFooter className="pt-2 border-t border-slate-100 gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setIsCloseShiftModalOpen(false)} className="h-9 rounded-xl text-xs font-bold cursor-pointer">
                  ยกเลิก
                </Button>
                <Button type="submit" disabled={isShiftSubmitting} className="h-9 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl cursor-pointer flex items-center gap-1.5">
                  {isShiftSubmitting ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>ยืนยันปิดกะลิ้นชัก</span>
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <div className="py-6 text-center text-xs text-slate-500">ไม่พบรอบกะที่เปิดอยู่สำหรับสาขานี้</div>
          )}
        </DialogContent>
      </Dialog>

      {/* Quick Item Checklist Modal launched from Kanban / List badge */}
      <LaundryChecklistDialog
        open={Boolean(quickChecklistJob)}
        onOpenChange={(v) => {
          if (!v) setQuickChecklistJobId(null);
        }}
        job={quickChecklistJob}
        actorName={user?.name || user?.email?.split("@")[0] || "Staff"}
      />
    </div>
  );
});
