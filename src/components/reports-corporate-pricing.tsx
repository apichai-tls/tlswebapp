"use client";

import { useState, useMemo, useEffect, useSyncExternalStore } from "react";
import {
  Building,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  Loader2,
  Printer,
  Search,
  Store,
  TrendingDown,
  Calculator,
  Calendar as CalendarIcon,
  CheckCircle2,
  Info,
  Receipt,
} from "lucide-react";
import {
  format,
  subDays,
  startOfDay,
  endOfDay,
  startOfMonth,
  endOfMonth,
  subMonths,
} from "date-fns";
import {
  shopStore,
  priceListStore,
  jobStore,
  type Job,
  type Customer,
  type PriceList,
  type PriceListItem,
} from "@/lib/store";
import {
  safeCeil,
  roundGrandTotal,
  isExpressIncludedInItemPrice,
  isExpressExcludedItem,
} from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

interface ReportsCorporatePricingProps {
  jobs: Job[];
  customers: Customer[];
  selectedBranch?: string;
  onViewJob?: (job: any) => void;
}

type DatePreset =
  | "today"
  | "7days"
  | "30days"
  | "thisMonth"
  | "lastMonth"
  | "custom";

type StatusFilter = "all" | "completed" | "open";

type LinePriceStatus =
  | "matched"
  | "member-zero"
  | "zero-billed"
  | "custom"
  | "unmatched";

interface DualPriceListPair {
  key: string;
  baseName: string;
  standard: PriceList;
  member: PriceList;
}

interface PriceLookup {
  byServiceId: Map<string, number>;
  byItemId: Map<string, number>;
  byCatName: Map<string, number>;
  byName: Map<string, number>;
  items: Array<{
    key: string;
    serviceId: string;
    name: string;
    category: string;
    price: number;
  }>;
}

interface ZeroAuditItem {
  category: string;
  name: string;
  serviceId: string;
  standardPrice: number;
  memberPrice: number | null;
}

interface PairZeroAudit {
  pairKey: string;
  baseName: string;
  standardName: string;
  memberName: string;
  memberZeroWithStdPrice: ZeroAuditItem[];
  bothZero: ZeroAuditItem[];
  stdOnly: ZeroAuditItem[];
}

interface BreakdownLineItem {
  name: string;
  serviceId: string;
  category: string;
  unit: string;
  qty: number;
  actualUnitPrice: number;
  memberUnitPrice: number;
  stdLine: number;
  memLine: number;
  diffLine: number;
  status: LinePriceStatus;
}

interface CorporatePriceRow {
  job: Job;
  customer: Customer;
  pair: DualPriceListPair;
  branchName: string;
  createdAt: Date;
  expressPercent: number;
  expressIncluded: boolean;
  isFreeDelivery: boolean;
  effectiveFee: number;
  vatType: "none" | "inclusive" | "exclusive";
  vatRate: number;
  discountAmt: number;
  discountPct: number;
  stdSubtotal: number;
  memSubtotal: number;
  stdExpress: number;
  memExpress: number;
  stdDiscount: number;
  memDiscount: number;
  stdVatExcl: number;
  memVatExcl: number;
  computedStdTotal: number;
  computedMemTotal: number;
  standardTotal: number;
  memberTotal: number;
  diffAmount: number;
  diffPercent: number;
  lines: BreakdownLineItem[];
  matchedCount: number;
  memberZeroItems: string[];
  hasCustomLines: boolean;
  hasUnmatchedLines: boolean;
  hasNoItems: boolean;
  priceStatusLabel: string;
  itemsSummary: string;
}

const STANDARD_RE = /^(.+?)\s*\(\s*standard\s*\)\s*$/i;
const MEMBER_RE = /^(.+?)\s*\(\s*member\s*\)\s*$/i;

function normalizePhoneTail(phone?: string | null): string {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length >= 8 ? digits.slice(-9) : "";
}

function buildPriceLookup(pl: PriceList): PriceLookup {
  const byServiceId = new Map<string, number>();
  const byItemId = new Map<string, number>();
  const byCatName = new Map<string, number>();
  const byName = new Map<string, number>();
  const items: PriceLookup["items"] = [];

  if (Array.isArray(pl.customItems)) {
    for (const it of pl.customItems as PriceListItem[]) {
      const price = Number(it.price) || 0;
      const sid = String(it.serviceId || "").trim().toUpperCase();
      const iid = String(it.id || "").trim().toUpperCase();
      const cat = String(it.category || "").trim();
      const name = String(it.name || "").trim();
      const catKey = `${cat.toLowerCase()}||${name.toLowerCase()}`;
      const nameKey = name.toLowerCase();

      if (sid && !byServiceId.has(sid)) byServiceId.set(sid, price);
      if (iid && !byItemId.has(iid)) byItemId.set(iid, price);
      if (name && !byCatName.has(catKey)) byCatName.set(catKey, price);
      if (name && !byName.has(nameKey)) byName.set(nameKey, price);

      items.push({
        key: sid || catKey || iid,
        serviceId: sid || String(it.id || "").trim(),
        name,
        category: cat,
        price,
      });
    }
  }

  if (pl.servicePrices && typeof pl.servicePrices === "object") {
    for (const [k, v] of Object.entries(pl.servicePrices)) {
      const sid = String(k || "").trim().toUpperCase();
      const price = Number(v) || 0;
      if (sid && !byServiceId.has(sid)) {
        byServiceId.set(sid, price);
      }
    }
  }

  return { byServiceId, byItemId, byCatName, byName, items };
}

function lookupMemberPrice(
  lookup: PriceLookup,
  item: { serviceId?: string; id?: string; category?: string; name?: string }
): { found: boolean; price: number } {
  const sid = String(item.serviceId || "").trim().toUpperCase();
  const iid = String(item.id || "").trim().toUpperCase();
  const cat = String(item.category || "").trim().toLowerCase();
  const name = String(item.name || "").trim().toLowerCase();

  if (sid && lookup.byServiceId.has(sid)) {
    return { found: true, price: lookup.byServiceId.get(sid)! };
  }
  if (iid && lookup.byServiceId.has(iid)) {
    return { found: true, price: lookup.byServiceId.get(iid)! };
  }
  if (iid && lookup.byItemId.has(iid)) {
    return { found: true, price: lookup.byItemId.get(iid)! };
  }
  if (sid && lookup.byItemId.has(sid)) {
    return { found: true, price: lookup.byItemId.get(sid)! };
  }
  if (name) {
    const catKey = `${cat}||${name}`;
    if (lookup.byCatName.has(catKey)) {
      return { found: true, price: lookup.byCatName.get(catKey)! };
    }
    if (lookup.byName.has(name)) {
      return { found: true, price: lookup.byName.get(name)! };
    }
  }
  return { found: false, price: 0 };
}

function computeZeroAudit(
  pair: DualPriceListPair,
  stdLookup: PriceLookup,
  memLookup: PriceLookup
): PairZeroAudit {
  const memberZeroWithStdPrice: ZeroAuditItem[] = [];
  const bothZero: ZeroAuditItem[] = [];
  const stdOnly: ZeroAuditItem[] = [];

  for (const sItem of stdLookup.items) {
    const stdPrice = Number(sItem.price) || 0;
    const match = lookupMemberPrice(memLookup, {
      serviceId: sItem.serviceId,
      category: sItem.category,
      name: sItem.name,
    });
    const entry: ZeroAuditItem = {
      category: sItem.category || "-",
      name: sItem.name || "-",
      serviceId: sItem.serviceId || "-",
      standardPrice: stdPrice,
      memberPrice: match.found ? match.price : null,
    };

    if (!match.found) {
      stdOnly.push(entry);
      if (stdPrice > 0) {
        memberZeroWithStdPrice.push(entry);
      }
    } else if (stdPrice > 0 && match.price === 0) {
      memberZeroWithStdPrice.push(entry);
    } else if (stdPrice === 0 && match.price === 0) {
      bothZero.push(entry);
    }
  }

  return {
    pairKey: pair.key,
    baseName: pair.baseName,
    standardName: pair.standard.name,
    memberName: pair.member.name,
    memberZeroWithStdPrice,
    bothZero,
    stdOnly,
  };
}

function fmtMoney(val: number): string {
  const num = Number(val) || 0;
  return num.toLocaleString("en-US", {
    minimumFractionDigits: Math.abs(num % 1) > 0.001 ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

function fmtCsvCell(val: unknown): string {
  const str = String(val ?? "");
  return `"${str.replace(/"/g, '""')}"`;
}

function parseJobItems(job: Job): any[] {
  if (Array.isArray(job.items) && job.items.length > 0) {
    return job.items;
  }
  if (job.itemsJson) {
    try {
      const parsed = JSON.parse(job.itemsJson);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return Array.isArray(job.items) ? job.items : [];
}

function computeCorporatePriceRow(
  job: Job,
  customer: Customer,
  pair: DualPriceListPair,
  memLookup: PriceLookup,
  branchMap: Map<string, string>
): CorporatePriceRow {
  const jobItems = parseJobItems(job);
  const remark = String(job.remark || "");

  const expressMatch = remark.match(/Express\s*(\d+)%/i);
  const expressPercent = expressMatch
    ? parseInt(expressMatch[1], 10)
    : job.serviceSpeed === "express_100"
      ? 100
      : job.serviceSpeed === "express_50"
        ? 50
        : 0;

  const expressIncluded = isExpressIncludedInItemPrice({
    brand: (job as any).brand,
    items: jobItems,
    adminNotesJson: job.adminNotesJson,
  });

  const isFreeDelivery = /Free\s*Delivery/i.test(remark);
  const effectiveFee = isFreeDelivery ? 0 : Number(job.fee) || 0;

  const vatMatch = remark.match(/VAT:\s*(\w+)\s*\((\d+(?:\.\d+)?)%\)/i);
  const rawVat = vatMatch ? vatMatch[1].toLowerCase() : "none";
  const vatType: "none" | "inclusive" | "exclusive" =
    rawVat === "inclusive" || rawVat === "exclusive" ? rawVat : "none";
  const vatRate = vatMatch ? parseFloat(vatMatch[2]) : 0;

  const discountAmt = Number(job.discount) || 0;
  const discountPct = Number(job.discountPercent) || 0;

  const lines: BreakdownLineItem[] = [];
  let stdSubtotal = 0;
  let memSubtotal = 0;
  let stdExpressEligible = 0;
  let memExpressEligible = 0;
  let matchedCount = 0;
  const memberZeroItems: string[] = [];
  let hasCustomLines = false;
  let hasUnmatchedLines = false;

  for (const it of jobItems) {
    const qty = Number(it?.quantity) || 0;
    const actualUnitPrice = Number(it?.price) || 0;
    const sidRaw = String(it?.serviceId || it?.id || "").trim();
    const sidLower = sidRaw.toLowerCase();
    const name = String(it?.name || it?.nameEn || "-").trim();
    const cat = String(it?.category || "").trim().toUpperCase();
    const unit = String(it?.unit || "pcs").trim();

    const stdLine = safeCeil(actualUnitPrice * qty);

    const isCustomOrDelivery =
      sidLower === "other" ||
      sidLower === "oth-oth-013" ||
      /custom/i.test(name) ||
      /delivery/i.test(sidLower) ||
      cat === "DELIVERY";

    let memUnitPrice = actualUnitPrice;
    let status: LinePriceStatus = "matched";

    if (isCustomOrDelivery) {
      memUnitPrice = actualUnitPrice;
      status = "custom";
      hasCustomLines = true;
    } else if (actualUnitPrice === 0) {
      memUnitPrice = 0;
      status = "zero-billed";
    } else {
      const lookupRes = lookupMemberPrice(memLookup, {
        serviceId: it?.serviceId,
        id: it?.id,
        category: it?.category,
        name: it?.name,
      });
      if (lookupRes.found && lookupRes.price > 0) {
        memUnitPrice = lookupRes.price;
        status = "matched";
        matchedCount++;
      } else if (lookupRes.found && lookupRes.price === 0) {
        memUnitPrice = actualUnitPrice;
        status = "member-zero";
        memberZeroItems.push(`${name} (${sidRaw || "-"})`);
      } else {
        memUnitPrice = actualUnitPrice;
        status = "unmatched";
        hasUnmatchedLines = true;
      }
    }

    const memLine = safeCeil(memUnitPrice * qty);
    stdSubtotal += stdLine;
    memSubtotal += memLine;
    const isDeliveryLine =
      sidLower === "delivery-pickup-service-item" ||
      sidLower === "delivery-only-service-item" ||
      /delivery/i.test(sidLower) ||
      cat === "DELIVERY";
    if (!isDeliveryLine && !isExpressExcludedItem(it)) {
      stdExpressEligible += stdLine;
      memExpressEligible += memLine;
    }

    lines.push({
      name,
      serviceId: sidRaw || "-",
      category: cat || "-",
      unit,
      qty,
      actualUnitPrice,
      memberUnitPrice: memUnitPrice,
      stdLine,
      memLine,
      diffLine: stdLine - memLine,
      status,
    });
  }

  const stdExpress =
    !expressIncluded && expressPercent > 0
      ? safeCeil(stdExpressEligible * (expressPercent / 100))
      : 0;
  const memExpress =
    !expressIncluded && expressPercent > 0
      ? safeCeil(memExpressEligible * (expressPercent / 100))
      : 0;

  const pctDiscountOnStd =
    discountPct > 0 ? (stdSubtotal + stdExpress) * (discountPct / 100) : 0;
  const stdDiscount = discountAmt > 0 ? discountAmt : pctDiscountOnStd;
  const fixedExtraDiscount =
    discountAmt > 0 ? Math.max(0, discountAmt - pctDiscountOnStd) : 0;
  const memDiscount =
    (discountPct > 0 ? (memSubtotal + memExpress) * (discountPct / 100) : 0) +
    fixedExtraDiscount;

  const stdBase = Math.max(0, stdSubtotal + stdExpress + effectiveFee - stdDiscount);
  const memBase = Math.max(0, memSubtotal + memExpress + effectiveFee - memDiscount);

  const stdVatExcl =
    vatType === "exclusive" && vatRate > 0 ? stdBase * (vatRate / 100) : 0;
  const memVatExcl =
    vatType === "exclusive" && vatRate > 0 ? memBase * (vatRate / 100) : 0;

  const computedStdTotal = roundGrandTotal(stdBase + stdVatExcl, vatType);
  const computedMemTotal = roundGrandTotal(memBase + memVatExcl, vatType);

  const standardTotal =
    typeof job.totalAmount === "number" && !Number.isNaN(job.totalAmount)
      ? job.totalAmount
      : computedStdTotal;

  let memberTotal = standardTotal;
  if (jobItems.length > 0 && memSubtotal !== stdSubtotal) {
    if (Math.abs(standardTotal - computedStdTotal) <= 1) {
      memberTotal = computedMemTotal;
    } else {
      memberTotal = Math.max(
        0,
        roundGrandTotal(
          computedMemTotal + (standardTotal - computedStdTotal),
          vatType
        )
      );
    }
  }

  const diffAmount = Math.round((standardTotal - memberTotal) * 100) / 100;
  const diffPercent =
    standardTotal > 0 ? (diffAmount / standardTotal) * 100 : 0;

  const hasNoItems = jobItems.length === 0;
  const statusFlags: string[] = [];
  if (hasNoItems) statusFlags.push("No Items");
  if (matchedCount > 0) statusFlags.push(`Matched ${matchedCount}`);
  if (memberZeroItems.length > 0) statusFlags.push(`Full Price (${memberZeroItems.length})`);
  if (hasCustomLines) statusFlags.push("Custom");
  if (hasUnmatchedLines) statusFlags.push("Unmatched");

  const itemsSummary = hasNoItems
    ? "-"
    : lines
        .map((l) => `${l.name} x${l.qty}`)
        .join("; ");

  const branchName = !job.branchId
    ? "Online"
    : branchMap.get(job.branchId) || job.branchId;

  return {
    job,
    customer,
    pair,
    branchName,
    createdAt: new Date(job.createdAt),
    expressPercent,
    expressIncluded,
    isFreeDelivery,
    effectiveFee,
    vatType,
    vatRate,
    discountAmt,
    discountPct,
    stdSubtotal,
    memSubtotal,
    stdExpress,
    memExpress,
    stdDiscount,
    memDiscount,
    stdVatExcl,
    memVatExcl,
    computedStdTotal,
    computedMemTotal,
    standardTotal,
    memberTotal,
    diffAmount,
    diffPercent,
    lines,
    matchedCount,
    memberZeroItems,
    hasCustomLines,
    hasUnmatchedLines,
    hasNoItems,
    priceStatusLabel: statusFlags.join(" / ") || "-",
    itemsSummary,
  };
}

export function ReportsCorporatePricing({
  jobs,
  customers,
  selectedBranch = "all",
  onViewJob,
}: ReportsCorporatePricingProps) {
  const shops = useSyncExternalStore(
    shopStore.subscribe,
    shopStore.getSnapshot,
    shopStore.getSnapshot
  );
  const priceLists = useSyncExternalStore(
    priceListStore.subscribe,
    priceListStore.getSnapshot,
    priceListStore.getSnapshot
  );

  // Filters
  const [datePreset, setDatePreset] = useState<DatePreset>("30days");
  const [customStartInput, setCustomStartInput] = useState(() =>
    format(subDays(new Date(), 30), "yyyy-MM-dd")
  );
  const [customEndInput, setCustomEndInput] = useState(() =>
    format(new Date(), "yyyy-MM-dd")
  );
  const [selectedStore, setSelectedStore] = useState<string>(selectedBranch);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [onlyComparable, setOnlyComparable] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");

  // UI state
  const [showZeroAudit, setShowZeroAudit] = useState<boolean>(false);
  const [isLoadingJobs, setIsLoadingJobs] = useState<boolean>(false);
  const [page, setPage] = useState<number>(1);
  const [rowsPerPage, setRowsPerPage] = useState<number>(25);
  const [selectedRow, setSelectedRow] = useState<CorporatePriceRow | null>(null);

  useEffect(() => {
    setSelectedStore(selectedBranch);
  }, [selectedBranch]);

  const { startDate, endDate } = useMemo(() => {
    const today = new Date();
    if (datePreset === "today") {
      return { startDate: startOfDay(today), endDate: endOfDay(today) };
    }
    if (datePreset === "7days") {
      return {
        startDate: startOfDay(subDays(today, 6)),
        endDate: endOfDay(today),
      };
    }
    if (datePreset === "30days") {
      return {
        startDate: startOfDay(subDays(today, 29)),
        endDate: endOfDay(today),
      };
    }
    if (datePreset === "thisMonth") {
      return {
        startDate: startOfDay(startOfMonth(today)),
        endDate: endOfDay(endOfMonth(today)),
      };
    }
    if (datePreset === "lastMonth") {
      const prev = subMonths(today, 1);
      return {
        startDate: startOfDay(startOfMonth(prev)),
        endDate: endOfDay(endOfMonth(prev)),
      };
    }
    const s = customStartInput
      ? startOfDay(new Date(`${customStartInput}T00:00:00`))
      : startOfDay(subDays(today, 29));
    const e = customEndInput
      ? endOfDay(new Date(`${customEndInput}T23:59:59`))
      : endOfDay(today);
    if (s.getTime() > e.getTime()) {
      return { startDate: startOfDay(e), endDate: endOfDay(s) };
    }
    return { startDate: s, endDate: e };
  }, [datePreset, customStartInput, customEndInput]);

  useEffect(() => {
    let isCancelled = false;
    setIsLoadingJobs(true);
    Promise.resolve(jobStore.fetchHistoricalJobs(startDate, endDate))
      .catch((err) => {
        console.error("[CorporateReport] Failed to load historical jobs:", err);
      })
      .finally(() => {
        if (!isCancelled) setIsLoadingJobs(false);
      });
    return () => {
      isCancelled = true;
    };
  }, [startDate, endDate]);

  useEffect(() => {
    setPage(1);
  }, [
    datePreset,
    customStartInput,
    customEndInput,
    selectedStore,
    selectedCustomerId,
    statusFilter,
    onlyComparable,
    searchQuery,
    rowsPerPage,
  ]);

  const branchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of shops) {
      map.set(s.id, s.name);
    }
    return map;
  }, [shops]);

  // Auto-pair PriceLists matching "<Base Name> (Standard)" <-> "<Base Name> (Member)"
  const {
    dualPairs,
    lookupByPairKey,
    zeroAudits,
    totalMemberZeroAlertCount,
    eligibleCustomers,
    eligibleCustomerById,
    eligibleCustomerByPhone,
  } = useMemo(() => {
    const groups = new Map<
      string,
      { baseName: string; standard?: PriceList; member?: PriceList }
    >();

    for (const pl of priceLists) {
      const stdMatch = pl.name?.match(STANDARD_RE);
      if (stdMatch) {
        const baseName = stdMatch[1].trim();
        const key = baseName.toLowerCase();
        const entry = groups.get(key) || { baseName };
        entry.standard = pl;
        groups.set(key, entry);
        continue;
      }
      const memMatch = pl.name?.match(MEMBER_RE);
      if (memMatch) {
        const baseName = memMatch[1].trim();
        const key = baseName.toLowerCase();
        const entry = groups.get(key) || { baseName };
        entry.member = pl;
        groups.set(key, entry);
      }
    }

    const pairs: DualPriceListPair[] = [];
    const pairByPlId = new Map<string, DualPriceListPair>();
    const lookups = new Map<
      string,
      { std: PriceLookup; mem: PriceLookup }
    >();
    const audits: PairZeroAudit[] = [];
    let totalAlerts = 0;

    for (const [key, g] of groups.entries()) {
      if (!g.standard || !g.member) continue;
      const pair: DualPriceListPair = {
        key,
        baseName: g.baseName,
        standard: g.standard,
        member: g.member,
      };
      pairs.push(pair);
      pairByPlId.set(pair.standard.id, pair);
      pairByPlId.set(pair.member.id, pair);

      const stdLookup = buildPriceLookup(pair.standard);
      const memLookup = buildPriceLookup(pair.member);
      lookups.set(pair.key, { std: stdLookup, mem: memLookup });

      const audit = computeZeroAudit(pair, stdLookup, memLookup);
      audits.push(audit);
      totalAlerts += audit.memberZeroWithStdPrice.length;
    }

    pairs.sort((a, b) => a.baseName.localeCompare(b.baseName));
    audits.sort((a, b) => a.baseName.localeCompare(b.baseName));

    const custList: Array<{ customer: Customer; pair: DualPriceListPair }> = [];
    const byId = new Map<string, { customer: Customer; pair: DualPriceListPair }>();
    const byPhone = new Map<string, { customer: Customer; pair: DualPriceListPair }>();

    for (const c of customers) {
      const isCorp = Boolean(c.isCorporate || c.tier === "corporate");
      if (!isCorp || !c.priceListId) continue;
      const pair = pairByPlId.get(c.priceListId);
      if (!pair) continue;

      const rec = { customer: c, pair };
      custList.push(rec);
      byId.set(c.id, rec);

      const p1 = normalizePhoneTail(c.phone);
      if (p1 && !byPhone.has(p1)) byPhone.set(p1, rec);
      const p2 = normalizePhoneTail(c.secondaryPhone);
      if (p2 && !byPhone.has(p2)) byPhone.set(p2, rec);
    }

    custList.sort((a, b) => a.customer.name.localeCompare(b.customer.name));

    return {
      dualPairs: pairs,
      lookupByPairKey: lookups,
      zeroAudits: audits,
      totalMemberZeroAlertCount: totalAlerts,
      eligibleCustomers: custList,
      eligibleCustomerById: byId,
      eligibleCustomerByPhone: byPhone,
    };
  }, [priceLists, customers]);

  const allRows = useMemo(() => {
    const startMs = startDate.getTime();
    const endMs = endDate.getTime();
    const q = searchQuery.trim().toLowerCase();

    const rows: CorporatePriceRow[] = [];

    for (const job of jobs) {
      const statusLower = String(job.status || "").toLowerCase();
      if (
        statusLower === "cancel" ||
        statusLower === "tba" ||
        statusLower === "refunded" ||
        Boolean((job as any).refundId)
      ) {
        continue;
      }

      const createdAtMs = new Date(job.createdAt).getTime();
      if (Number.isNaN(createdAtMs) || createdAtMs < startMs || createdAtMs > endMs) {
        continue;
      }

      if (selectedStore !== "all") {
        if (selectedStore === "ONLINE") {
          if (job.branchId) continue;
        } else if (job.branchId !== selectedStore) {
          continue;
        }
      }

      let match: { customer: Customer; pair: DualPriceListPair } | undefined;
      if (job.customerId) {
        if (eligibleCustomerById.has(job.customerId)) {
          match = eligibleCustomerById.get(job.customerId);
        }
      } else {
        const phoneTail = normalizePhoneTail(job.customerPhone);
        if (phoneTail && eligibleCustomerByPhone.has(phoneTail)) {
          match = eligibleCustomerByPhone.get(phoneTail);
        }
      }
      if (!match) continue;

      if (selectedCustomerId !== "all" && match.customer.id !== selectedCustomerId) {
        continue;
      }

      const isDone = job.status === "completed" || Boolean(job.isPaid);
      if (statusFilter === "completed" && !isDone) continue;
      if (statusFilter === "open" && isDone) continue;

      if (q) {
        const haystack = [
          job.id,
          job.billNo,
          job.proformaNumber,
          match.customer.name,
          job.customerName,
          match.pair.baseName,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) continue;
      }

      const pairLookup = lookupByPairKey.get(match.pair.key);
      if (!pairLookup) continue;

      const row = computeCorporatePriceRow(
        job,
        match.customer,
        match.pair,
        pairLookup.mem,
        branchMap
      );

      if (onlyComparable && row.matchedCount === 0) continue;

      rows.push(row);
    }

    rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return rows;
  }, [
    jobs,
    startDate,
    endDate,
    selectedStore,
    selectedCustomerId,
    statusFilter,
    onlyComparable,
    searchQuery,
    eligibleCustomerById,
    eligibleCustomerByPhone,
    lookupByPairKey,
    branchMap,
  ]);

  const totals = useMemo(() => {
    let standardTotal = 0;
    let memberTotal = 0;
    let matchedTx = 0;
    let customOnlyTx = 0;
    let noItemsTx = 0;
    let memberZeroTx = 0;

    for (const r of allRows) {
      standardTotal += r.standardTotal;
      memberTotal += r.memberTotal;
      if (r.matchedCount > 0) matchedTx++;
      if (r.hasNoItems) noItemsTx++;
      else if (r.matchedCount === 0 && (r.hasCustomLines || r.hasUnmatchedLines)) {
        customOnlyTx++;
      }
      if (r.memberZeroItems.length > 0) memberZeroTx++;
    }

    const diffAmount = Math.round((standardTotal - memberTotal) * 100) / 100;
    const diffPercent =
      standardTotal > 0 ? (diffAmount / standardTotal) * 100 : 0;

    return {
      standardTotal: Math.round(standardTotal * 100) / 100,
      memberTotal: Math.round(memberTotal * 100) / 100,
      diffAmount,
      diffPercent,
      txCount: allRows.length,
      matchedTx,
      customOnlyTx,
      noItemsTx,
      memberZeroTx,
    };
  }, [allRows]);

  const corporateSummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        customer: Customer;
        pair: DualPriceListPair;
        txCount: number;
        matchedTx: number;
        standardTotal: number;
        memberTotal: number;
      }
    >();

    for (const ec of eligibleCustomers) {
      map.set(ec.customer.id, {
        customer: ec.customer,
        pair: ec.pair,
        txCount: 0,
        matchedTx: 0,
        standardTotal: 0,
        memberTotal: 0,
      });
    }

    for (const r of allRows) {
      const s = map.get(r.customer.id);
      if (!s) continue;
      s.txCount++;
      if (r.matchedCount > 0) s.matchedTx++;
      s.standardTotal += r.standardTotal;
      s.memberTotal += r.memberTotal;
    }

    return Array.from(map.values()).map((s) => {
      const diffAmount = Math.round((s.standardTotal - s.memberTotal) * 100) / 100;
      const diffPercent =
        s.standardTotal > 0 ? (diffAmount / s.standardTotal) * 100 : 0;
      return {
        ...s,
        standardTotal: Math.round(s.standardTotal * 100) / 100,
        memberTotal: Math.round(s.memberTotal * 100) / 100,
        diffAmount,
        diffPercent,
      };
    });
  }, [eligibleCustomers, allRows]);

  const totalPages = Math.max(1, Math.ceil(allRows.length / rowsPerPage));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * rowsPerPage;
    return allRows.slice(start, start + rowsPerPage);
  }, [allRows, safePage, rowsPerPage]);

  const handleExportCsv = () => {
    const headers = [
      "Date",
      "Job ID",
      "Bill No",
      "Customer",
      "Branch",
      "Status",
      "Express %",
      "Delivery Fee",
      "Items Summary",
      "Price Status",
      "Standard Price (THB)",
      "Member Price (THB)",
      "Difference (THB)",
      "Difference (%)",
    ];

    const csvLines = [headers.map(fmtCsvCell).join(",")];

    for (const r of allRows) {
      csvLines.push(
        [
          format(r.createdAt, "yyyy-MM-dd HH:mm"),
          r.job.id,
          r.job.billNo || r.job.proformaNumber || "-",
          r.customer.name,
          r.branchName,
          r.job.status,
          r.expressPercent > 0
            ? r.expressIncluded
              ? `${r.expressPercent}% (incl)`
              : `${r.expressPercent}%`
            : "0%",
          r.effectiveFee.toFixed(2),
          r.itemsSummary,
          r.priceStatusLabel,
          r.standardTotal.toFixed(2),
          r.memberTotal.toFixed(2),
          r.diffAmount.toFixed(2),
          r.diffPercent.toFixed(2),
        ]
          .map(fmtCsvCell)
          .join(",")
      );
    }

    csvLines.push(
      [
        "TOTAL",
        `${totals.txCount} Transactions`,
        "",
        selectedCustomerId === "all"
          ? "All Dual-Price-List Corps"
          : eligibleCustomers.find((c) => c.customer.id === selectedCustomerId)
              ?.customer.name || "",
        selectedStore === "all"
          ? "All Branches"
          : selectedStore === "ONLINE"
            ? "Online"
            : branchMap.get(selectedStore) || selectedStore,
        "",
        "",
        "",
        "",
        `Matched: ${totals.matchedTx}`,
        totals.standardTotal.toFixed(2),
        totals.memberTotal.toFixed(2),
        totals.diffAmount.toFixed(2),
        totals.diffPercent.toFixed(2),
      ]
        .map(fmtCsvCell)
        .join(",")
    );

    const blob = new Blob(["\uFEFF" + csvLines.join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const rangeTag = `${format(startDate, "yyyyMMdd")}_${format(endDate, "yyyyMMdd")}`;
    link.download = `corporate_price_compare_${rangeTag}.csv`;
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handlePrint = () => {
    document.body.classList.add("printing-report");
    setTimeout(() => {
      window.print();
    }, 50);
  };

  const filteredZeroAudits = useMemo(() => {
    if (selectedCustomerId === "all") return zeroAudits;
    const selected = eligibleCustomerById.get(selectedCustomerId);
    if (!selected) return zeroAudits;
    return zeroAudits.filter((a) => a.pairKey === selected.pair.key);
  }, [zeroAudits, selectedCustomerId, eligibleCustomerById]);

  const displayedAuditAlertCount = useMemo(
    () =>
      filteredZeroAudits.reduce(
        (sum, a) => sum + a.memberZeroWithStdPrice.length,
        0
      ),
    [filteredZeroAudits]
  );

  return (
    <div className="space-y-5">
      {/* Header & Filter Bar */}
      <div className="bg-white dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-indigo-600 flex items-center justify-center text-white shadow-sm shrink-0">
              <Building size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-slate-100">
                  Corporate Price Comparison Report
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                  {eligibleCustomers.length} Dual-Price Corps
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                สรุปยอดสำหรับวางบิลลูกค้า Corporate ในราคา Member (รายการที่ไม่มีราคา Member จะคิดราคาเต็ม Standard ให้อัตโนมัติ รวมค่าส่งและคูณ Express ตามจริง)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden no-print">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={allRows.length === 0}
              className="flex items-center gap-1.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-50 text-xs font-bold text-emerald-700 dark:text-emerald-300 rounded-xl px-3.5 py-2 shadow-2xs cursor-pointer transition-all"
            >
              <Download size={14} />
              Export CSV
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="flex items-center gap-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750 text-xs font-bold text-slate-700 dark:text-slate-200 rounded-xl px-3.5 py-2 shadow-2xs cursor-pointer transition-all"
            >
              <Printer size={14} className="text-slate-500" />
              Print Report
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800 print:hidden no-print">
          {/* Corporate Customer */}
          <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5">
            <Building size={14} className="text-amber-600 dark:text-amber-400 shrink-0" />
            <select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer pr-4"
            >
              <option value="all">
                All Dual-Price Corps ({eligibleCustomers.length})
              </option>
              {eligibleCustomers.map(({ customer, pair }) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name} ({pair.baseName})
                </option>
              ))}
            </select>
          </div>

          {/* Branch */}
          <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5">
            <Store size={14} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
            <select
              value={selectedStore}
              onChange={(e) => setSelectedStore(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer pr-4"
            >
              <option value="all">All Branches</option>
              <option value="ONLINE">Online</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* Status */}
          <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5">
            <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer pr-3"
            >
              <option value="all">All Status</option>
              <option value="completed">Completed / Paid</option>
              <option value="open">Open / Pending</option>
            </select>
          </div>

          {/* Date Presets */}
          <div className="flex items-center flex-wrap bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 rounded-xl p-1 gap-0.5">
            {(
              [
                { id: "today", label: "Today" },
                { id: "7days", label: "7 Days" },
                { id: "30days", label: "30 Days" },
                { id: "thisMonth", label: "This Month" },
                { id: "lastMonth", label: "Last Month" },
                { id: "custom", label: "Custom" },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setDatePreset(p.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  datePreset === p.id
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Custom Date Inputs */}
          {datePreset === "custom" && (
            <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5">
              <CalendarIcon size={13} className="text-slate-400" />
              <input
                type="date"
                value={customStartInput}
                onChange={(e) => setCustomStartInput(e.target.value)}
                className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 outline-none"
              />
              <span className="text-[10px] font-bold text-slate-400">to</span>
              <input
                type="date"
                value={customEndInput}
                onChange={(e) => setCustomEndInput(e.target.value)}
                className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 outline-none"
              />
            </div>
          )}

          {/* Search */}
          <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5 flex-1 min-w-[200px] max-w-xs">
            <Search size={14} className="text-slate-400 shrink-0" />
            <input
              type="text"
              placeholder="Search Job ID, Bill No., Corp..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-transparent text-xs font-medium text-slate-700 dark:text-slate-200 placeholder:text-slate-400 outline-none w-full"
            />
          </div>

          {/* Comparable Only Toggle */}
          <label className="flex items-center gap-2 bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/60 rounded-xl px-3 py-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyComparable}
              onChange={(e) => setOnlyComparable(e.target.checked)}
              className="rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
            />
            <span className="text-[11px] font-bold text-indigo-800 dark:text-indigo-200">
              Comparable Only (มีรายการเทียบราคา)
            </span>
          </label>
        </div>

        {/* Date Period Hint */}
        <div className="text-[11px] font-semibold text-slate-400 flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            ช่วงวันที่: {format(startDate, "dd MMM yyyy")} –{" "}
            {format(endDate, "dd MMM yyyy")}
          </span>
          {dualPairs.length > 0 && (
            <span>
              คู่ Price List ที่จับคู่อัตโนมัติ:{" "}
              {dualPairs.map((p) => p.baseName).join(", ")}
            </span>
          )}
        </div>
      </div>

      {/* Zero-Price Audit Banner */}
      {filteredZeroAudits.length > 0 &&
        (displayedAuditAlertCount > 0 ||
          filteredZeroAudits.some((a) => a.bothZero.length > 0 || a.stdOnly.length > 0)) && (
          <div className="bg-slate-50/90 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden shadow-xs">
            <button
              type="button"
              onClick={() => setShowZeroAudit((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-indigo-50/50 dark:hover:bg-slate-800/70 transition-colors"
            >
              <div className="flex items-start sm:items-center gap-2.5">
                <Info
                  size={18}
                  className="text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5 sm:mt-0"
                />
                <div>
                  <div className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100">
                    หมายเหตุ: รายการที่ไม่มีราคา Member จะคิดราคาเต็ม Standard ({displayedAuditAlertCount} รายการ)
                  </div>
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    รายการที่มีราคาฝั่ง Standard แต่ฝั่ง Member เป็น ฿0 จะถูกคิดตามราคาเต็ม Standard เพื่อนำไปสรุปยอดวางบิลลูกค้า
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-indigo-700 dark:text-indigo-300 shrink-0">
                <span>{showZeroAudit ? "ซ่อนรายการ" : "ดูรายการทั้งหมด"}</span>
                {showZeroAudit ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </div>
            </button>

            {showZeroAudit && (
              <div className="px-4 pb-4 pt-2 border-t border-slate-200 dark:border-slate-700 space-y-4">
                {filteredZeroAudits.map((audit) => (
                  <div
                    key={audit.pairKey}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-black text-slate-800 dark:text-slate-100">
                        {audit.standardName} ↔ {audit.memberName}
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                        <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                          Full Price (Mem = ฿0): {audit.memberZeroWithStdPrice.length}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          Both = ฿0: {audit.bothZero.length}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          Std Only: {audit.stdOnly.length}
                        </span>
                      </div>
                    </div>

                    {audit.memberZeroWithStdPrice.length > 0 && (
                      <div className="overflow-x-auto">
                        <div className="text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-1.5">
                          รายการที่คิดราคาเต็ม Standard (ฝั่ง Member เป็น ฿0)
                        </div>
                        <table className="w-full text-xs border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden">
                          <thead className="bg-indigo-50/60 dark:bg-indigo-950/30 text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="px-2.5 py-1.5 text-left font-bold">Category</th>
                              <th className="px-2.5 py-1.5 text-left font-bold">Item</th>
                              <th className="px-2.5 py-1.5 text-left font-bold">Service ID</th>
                              <th className="px-2.5 py-1.5 text-right font-bold">Standard (฿)</th>
                              <th className="px-2.5 py-1.5 text-right font-bold">คิดราคา (฿)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {audit.memberZeroWithStdPrice.map((it, idx) => (
                              <tr key={`${it.serviceId}-${idx}`}>
                                <td className="px-2.5 py-1 text-slate-500">{it.category}</td>
                                <td className="px-2.5 py-1 font-semibold text-slate-800 dark:text-slate-100">{it.name}</td>
                                <td className="px-2.5 py-1 font-mono text-[11px] text-slate-500">{it.serviceId}</td>
                                <td className="px-2.5 py-1 text-right font-bold text-slate-800 dark:text-slate-100">
                                  ฿{fmtMoney(it.standardPrice)}
                                </td>
                                <td className="px-2.5 py-1 text-right font-bold text-sky-700 dark:text-sky-300">
                                  Full Price
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {audit.bothZero.length > 0 && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        <span className="font-bold text-amber-700 dark:text-amber-300">
                          รายการที่เป็น ฿0 ทั้งสองฝั่ง ({audit.bothZero.length}):{" "}
                        </span>
                        {audit.bothZero.map((it) => `${it.category}: ${it.name} (${it.serviceId})`).join(", ")}
                      </div>
                    )}

                    {audit.stdOnly.length > 0 && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        <span className="font-bold text-slate-700 dark:text-slate-200">
                          รายการที่มีเฉพาะฝั่ง Standard ({audit.stdOnly.length}):{" "}
                        </span>
                        {audit.stdOnly.map((it) => `${it.category}: ${it.name} (${it.serviceId})`).join(", ")}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              Total Standard Price
            </span>
            <Calculator size={15} className="text-slate-500" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            ฿{fmtMoney(totals.standardTotal)}
          </div>
          <div className="text-[11px] font-medium text-slate-500 mt-1">
            ยอดรวมจริงของทุก Transaction (รวมค่าส่ง + Express)
          </div>
        </div>

        <div className="bg-white dark:bg-slate-850 border border-indigo-200/70 dark:border-indigo-900/60 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-indigo-500">
              Total Member Price (ยอดวางบิล)
            </span>
            <Receipt size={15} className="text-indigo-500" />
          </div>
          <div className="text-2xl font-black text-indigo-700 dark:text-indigo-300 mt-1 tabular-nums">
            ฿{fmtMoney(totals.memberTotal)}
          </div>
          <div className="text-[11px] font-medium text-slate-500 mt-1">
            ยอดรวมสำหรับวางบิลลูกค้าในราคา Member
          </div>
        </div>

        <div className="bg-white dark:bg-slate-850 border border-emerald-200/80 dark:border-emerald-900/60 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              Total ส่วนต่าง (Difference)
            </span>
            <TrendingDown size={15} className="text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <span
              className={`text-2xl font-black tabular-nums ${
                totals.diffAmount > 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : totals.diffAmount < 0
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-slate-700 dark:text-slate-200"
              }`}
            >
              {totals.diffAmount > 0 ? "+" : ""}฿{fmtMoney(totals.diffAmount)}
            </span>
            <span className="text-xs font-extrabold text-emerald-600/80 dark:text-emerald-400/80 tabular-nums">
              ({totals.diffPercent.toFixed(1)}%)
            </span>
          </div>
          <div className="text-[11px] font-medium text-slate-500 mt-1">
            Standard Price − Member Price
          </div>
        </div>

        <div className="bg-white dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              Transactions
            </span>
            <Info size={15} className="text-amber-500" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {totals.txCount.toLocaleString()}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] font-bold mt-1">
            <span className="text-emerald-600">เทียบได้ {totals.matchedTx}</span>
            <span className="text-slate-300">•</span>
            <span className="text-amber-600">Custom {totals.customOnlyTx}</span>
            <span className="text-slate-300">•</span>
            <span className="text-slate-500">ไม่มีรายการ {totals.noItemsTx}</span>
          </div>
        </div>
      </div>

      {/* Per-Corporate Summary Cards (when viewing All) */}
      {selectedCustomerId === "all" && corporateSummaries.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {corporateSummaries.map((s) => (
            <button
              key={s.customer.id}
              type="button"
              onClick={() => setSelectedCustomerId(s.customer.id)}
              className="text-left bg-white dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-indigo-500 rounded-2xl p-4 shadow-xs transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-black text-sm text-slate-900 dark:text-slate-100 truncate">
                  {s.customer.name}
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                  {s.txCount} jobs
                </span>
              </div>
              <div className="text-[10.5px] text-slate-400 font-semibold mt-0.5 truncate">
                {s.pair.standard.name} ↔ {s.pair.member.name}
              </div>
              <div className="grid grid-cols-3 gap-2 mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-xs tabular-nums">
                <div>
                  <div className="text-[9.5px] font-bold uppercase text-slate-400">Standard</div>
                  <div className="font-black text-slate-800 dark:text-slate-100">
                    ฿{fmtMoney(s.standardTotal)}
                  </div>
                </div>
                <div>
                  <div className="text-[9.5px] font-bold uppercase text-indigo-500">Member</div>
                  <div className="font-black text-indigo-700 dark:text-indigo-300">
                    ฿{fmtMoney(s.memberTotal)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[9.5px] font-bold uppercase text-emerald-600">ส่วนต่าง</div>
                  <div className="font-black text-emerald-600 dark:text-emerald-400">
                    ฿{fmtMoney(s.diffAmount)}
                  </div>
                  <div className="text-[9.5px] font-bold text-emerald-600/80">
                    {s.diffPercent.toFixed(1)}%
                  </div>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Main Transaction Table */}
      <div className="bg-white dark:bg-slate-850 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
            <span>Transaction Details ({allRows.length.toLocaleString()} รายการ)</span>
            {isLoadingJobs && (
              <span className="inline-flex items-center gap-1 text-[10.5px] font-bold normal-case text-indigo-600 dark:text-indigo-400 no-print">
                <Loader2 size={12} className="animate-spin" />
                Loading...
              </span>
            )}
          </div>
          {eligibleCustomers.length === 0 && (
            <div className="text-xs font-bold text-amber-600">
              ไม่พบลูกค้า Corporate ที่ผูก Price List แบบ (Standard) / (Member) คู่กัน
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wider">
              <tr>
                <th className="px-3.5 py-3 text-left font-black">Date &amp; Time</th>
                <th className="px-3.5 py-3 text-left font-black">Job ID / Bill No.</th>
                <th className="px-3.5 py-3 text-left font-black">Corporate Customer</th>
                <th className="px-3.5 py-3 text-left font-black">Items &amp; Flags</th>
                <th className="px-3.5 py-3 text-right font-black bg-slate-100/80 dark:bg-slate-800 text-slate-800 dark:text-slate-100 whitespace-nowrap">
                  Standard Price (฿)
                </th>
                <th className="px-3.5 py-3 text-right font-black bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                  Member Price (฿)
                </th>
                <th className="px-3.5 py-3 text-right font-black bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                  ส่วนต่าง (฿ / %)
                </th>
                <th className="px-3.5 py-3 text-center font-black print:hidden no-print">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginatedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-12 text-center text-slate-400 font-semibold"
                  >
                    ไม่พบรายการ Transaction ที่ตรงกับเงื่อนไขในช่วงเวลานี้
                  </td>
                </tr>
              ) : (
                paginatedRows.map((r) => (
                  <tr
                    key={r.job.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-3.5 py-3 whitespace-nowrap align-top">
                      <div className="font-bold text-slate-800 dark:text-slate-100">
                        {format(r.createdAt, "dd/MM/yyyy")}
                      </div>
                      <div className="text-[10.5px] text-slate-400 font-medium">
                        {format(r.createdAt, "HH:mm")} • {r.branchName}
                      </div>
                    </td>

                    <td className="px-3.5 py-3 whitespace-nowrap align-top">
                      <div className="font-mono font-bold text-slate-800 dark:text-slate-100">
                        #{r.job.id}
                      </div>
                      {(r.job.billNo || r.job.proformaNumber) && (
                        <div className="text-[10.5px] text-slate-500 font-semibold">
                          Bill: {r.job.billNo || r.job.proformaNumber}
                        </div>
                      )}
                      <span
                        className={`inline-block mt-1 px-1.5 py-0.5 rounded text-[9.5px] font-black uppercase ${
                          r.job.status === "completed" || r.job.isPaid
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {r.job.status}
                      </span>
                    </td>

                    <td className="px-3.5 py-3 align-top">
                      <div className="font-black text-slate-800 dark:text-slate-100">
                        {r.customer.name}
                      </div>
                      <div className="text-[10px] text-slate-400 font-semibold mt-0.5">
                        {r.pair.baseName}
                      </div>
                    </td>

                    <td className="px-3.5 py-3 align-top max-w-[280px]">
                      <div
                        className="text-[11px] font-medium text-slate-700 dark:text-slate-200 line-clamp-2"
                        title={r.itemsSummary}
                      >
                        {r.hasNoItems ? (
                          <span className="italic text-slate-400">
                            ไม่มีรายการผ้า (No Items)
                          </span>
                        ) : (
                          r.itemsSummary
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {r.expressPercent > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300 text-[9.5px] font-black">
                            EXP {r.expressPercent}%{r.expressIncluded ? " incl." : ""}
                          </span>
                        )}
                        {r.isFreeDelivery ? (
                          <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 text-[9.5px] font-bold">
                            Free Delivery
                          </span>
                        ) : r.effectiveFee > 0 ? (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 text-[9.5px] font-bold">
                            Delivery ฿{fmtMoney(r.effectiveFee)}
                          </span>
                        ) : null}
                        {r.vatType !== "none" && r.vatRate > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 text-[9.5px] font-bold uppercase">
                            VAT {r.vatType === "exclusive" ? "Excl" : "Incl"} {r.vatRate}%
                          </span>
                        )}
                        {r.memberZeroItems.length > 0 && (
                          <span
                            className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 text-[9.5px] font-bold"
                            title={r.memberZeroItems.join(", ")}
                          >
                            Full Price ({r.memberZeroItems.length})
                          </span>
                        )}
                        {r.hasCustomLines && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[9.5px] font-bold">
                            Custom
                          </span>
                        )}
                        {r.hasUnmatchedLines && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200 text-[9.5px] font-bold">
                            Unmatched
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Column 1: Standard Price */}
                    <td className="px-3.5 py-3 text-right align-top bg-slate-50/70 dark:bg-slate-800/30 whitespace-nowrap tabular-nums">
                      <div className="text-sm font-black text-slate-900 dark:text-slate-100">
                        ฿{fmtMoney(r.standardTotal)}
                      </div>
                      {Math.abs(r.standardTotal - r.computedStdTotal) > 1 && r.lines.length > 0 && (
                        <div className="text-[9.5px] text-slate-400">
                          Calc: ฿{fmtMoney(r.computedStdTotal)}
                        </div>
                      )}
                    </td>

                    {/* Column 2: Member Price */}
                    <td className="px-3.5 py-3 text-right align-top bg-indigo-50/40 dark:bg-indigo-950/20 whitespace-nowrap tabular-nums">
                      <div className="text-sm font-black text-indigo-700 dark:text-indigo-300">
                        ฿{fmtMoney(r.memberTotal)}
                      </div>
                    </td>

                    {/* Column 3: ส่วนต่าง */}
                    <td className="px-3.5 py-3 text-right align-top bg-emerald-50/40 dark:bg-emerald-950/20 whitespace-nowrap tabular-nums">
                      <div
                        className={`text-sm font-black ${
                          r.diffAmount > 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : r.diffAmount < 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-slate-400"
                        }`}
                      >
                        {r.diffAmount > 0 ? "+" : ""}฿{fmtMoney(r.diffAmount)}
                      </div>
                      <div
                        className={`text-[10.5px] font-bold ${
                          r.diffAmount > 0
                            ? "text-emerald-600/80 dark:text-emerald-400/80"
                            : r.diffAmount < 0
                              ? "text-rose-500"
                              : "text-slate-400"
                        }`}
                      >
                        {r.diffPercent.toFixed(1)}%
                      </div>
                    </td>

                    <td className="px-3.5 py-3 text-center align-top print:hidden no-print">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedRow(r)}
                          title="ดูรายละเอียดเทียบราคาทีละรายการ"
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-indigo-100 text-slate-600 hover:text-indigo-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-indigo-950 transition-colors cursor-pointer"
                        >
                          <Eye size={14} />
                        </button>
                        {onViewJob && (
                          <button
                            type="button"
                            onClick={() => onViewJob(r.job)}
                            title="เปิดงาน"
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-amber-100 text-slate-600 hover:text-amber-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-amber-950 transition-colors cursor-pointer"
                          >
                            <ExternalLink size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>

            {allRows.length > 0 && (
              <tfoot className="bg-slate-100 dark:bg-slate-800 border-t-2 border-slate-300 dark:border-slate-700 font-black text-xs tabular-nums">
                <tr>
                  <td colSpan={4} className="px-3.5 py-3 text-right uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Grand Total ({totals.txCount.toLocaleString()} Transactions)
                  </td>
                  <td className="px-3.5 py-3 text-right text-sm text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    ฿{fmtMoney(totals.standardTotal)}
                  </td>
                  <td className="px-3.5 py-3 text-right text-sm text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                    ฿{fmtMoney(totals.memberTotal)}
                  </td>
                  <td className="px-3.5 py-3 text-right text-sm text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                    <div>
                      {totals.diffAmount > 0 ? "+" : ""}฿{fmtMoney(totals.diffAmount)}
                    </div>
                    <div className="text-[10.5px] opacity-80">
                      {totals.diffPercent.toFixed(1)}%
                    </div>
                  </td>
                  <td className="print:hidden no-print" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Pagination */}
        {allRows.length > 0 && (
          <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs print:hidden no-print">
            <div className="flex items-center gap-2 text-slate-500 font-semibold">
              <span>แสดงหน้าละ</span>
              <select
                value={rowsPerPage}
                onChange={(e) => setRowsPerPage(Number(e.target.value))}
                className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
              >
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <span>
                รายการ • {(safePage - 1) * rowsPerPage + 1}–
                {Math.min(safePage * rowsPerPage, allRows.length)} จาก{" "}
                {allRows.length}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="px-2.5 font-bold text-slate-700 dark:text-slate-200">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Breakdown Modal */}
      <Dialog
        open={Boolean(selectedRow)}
        onOpenChange={(open) => !open && setSelectedRow(null)}
      >
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          {selectedRow && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center justify-between gap-2 flex-wrap pr-6">
                  <span>
                    เทียบราคา #{selectedRow.job.id} — {selectedRow.customer.name}
                  </span>
                  <span className="text-xs font-bold text-slate-500">
                    {format(selectedRow.createdAt, "dd MMM yyyy HH:mm")}
                  </span>
                </DialogTitle>
              </DialogHeader>

              <div className="space-y-4 mt-2">
                <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    Standard PL: <strong>{selectedRow.pair.standard.name}</strong>
                  </span>
                  <span>
                    Member PL: <strong>{selectedRow.pair.member.name}</strong>
                  </span>
                  <span>
                    Branch: <strong>{selectedRow.branchName}</strong>
                  </span>
                  {selectedRow.job.billNo && (
                    <span>
                      Bill No: <strong>{selectedRow.job.billNo}</strong>
                    </span>
                  )}
                </div>

                {/* Line-by-line table */}
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left font-black">Item</th>
                        <th className="px-3 py-2 text-right font-black">Qty</th>
                        <th className="px-3 py-2 text-right font-black">Std / Unit</th>
                        <th className="px-3 py-2 text-right font-black text-indigo-600">Mem / Unit</th>
                        <th className="px-3 py-2 text-right font-black">Std Line</th>
                        <th className="px-3 py-2 text-right font-black text-indigo-600">Mem Line</th>
                        <th className="px-3 py-2 text-right font-black text-emerald-600">Diff</th>
                        <th className="px-3 py-2 text-center font-black">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                      {selectedRow.lines.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-3 py-6 text-center text-slate-400">
                            ไม่มีรายการสินค้าในบิลนี้
                          </td>
                        </tr>
                      ) : (
                        selectedRow.lines.map((line, i) => (
                          <tr key={`${line.serviceId}-${i}`}>
                            <td className="px-3 py-2">
                              <div className="font-bold text-slate-800 dark:text-slate-100">
                                {line.name}
                              </div>
                              <div className="text-[10px] font-mono text-slate-400">
                                {line.serviceId}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-semibold">
                              {line.qty} {line.unit}
                            </td>
                            <td className="px-3 py-2 text-right">
                              ฿{fmtMoney(line.actualUnitPrice)}
                            </td>
                            <td className="px-3 py-2 text-right font-bold text-indigo-600 dark:text-indigo-300">
                              ฿{fmtMoney(line.memberUnitPrice)}
                            </td>
                            <td className="px-3 py-2 text-right font-bold">
                              ฿{fmtMoney(line.stdLine)}
                            </td>
                            <td className="px-3 py-2 text-right font-bold text-indigo-600 dark:text-indigo-300">
                              ฿{fmtMoney(line.memLine)}
                            </td>
                            <td className="px-3 py-2 text-right font-black text-emerald-600 dark:text-emerald-400">
                              {line.diffLine > 0 ? "+" : ""}฿{fmtMoney(line.diffLine)}
                            </td>
                            <td className="px-3 py-2 text-center">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9.5px] font-black uppercase ${
                                  line.status === "matched"
                                    ? "bg-emerald-100 text-emerald-700"
                                    : line.status === "member-zero"
                                      ? "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300"
                                      : line.status === "custom"
                                        ? "bg-amber-100 text-amber-800"
                                        : line.status === "zero-billed"
                                          ? "bg-sky-100 text-sky-700"
                                          : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {line.status === "member-zero" ? "Full Price" : line.status}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Totals comparison */}
                <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-2 text-xs tabular-nums">
                  <div className="grid grid-cols-4 gap-2 font-black text-[10px] uppercase text-slate-400 pb-1 border-b border-slate-200 dark:border-slate-700">
                    <div>Component</div>
                    <div className="text-right">Standard (฿)</div>
                    <div className="text-right text-indigo-500">Member (฿)</div>
                    <div className="text-right text-emerald-600">Diff (฿)</div>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    <div className="font-semibold">Items Subtotal</div>
                    <div className="text-right">฿{fmtMoney(selectedRow.stdSubtotal)}</div>
                    <div className="text-right text-indigo-700 dark:text-indigo-300">
                      ฿{fmtMoney(selectedRow.memSubtotal)}
                    </div>
                    <div className="text-right font-bold text-emerald-600">
                      ฿{fmtMoney(selectedRow.stdSubtotal - selectedRow.memSubtotal)}
                    </div>
                  </div>
                  {selectedRow.expressPercent > 0 && (
                    <div className="grid grid-cols-4 gap-2">
                      <div className="font-semibold">
                        Express {selectedRow.expressPercent}%
                        {selectedRow.expressIncluded ? " (Included)" : ""}
                      </div>
                      <div className="text-right">฿{fmtMoney(selectedRow.stdExpress)}</div>
                      <div className="text-right text-indigo-700 dark:text-indigo-300">
                        ฿{fmtMoney(selectedRow.memExpress)}
                      </div>
                      <div className="text-right font-bold text-emerald-600">
                        ฿{fmtMoney(selectedRow.stdExpress - selectedRow.memExpress)}
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-4 gap-2">
                    <div className="font-semibold">
                      Delivery Fee{selectedRow.isFreeDelivery ? " (Free)" : ""}
                    </div>
                    <div className="text-right">฿{fmtMoney(selectedRow.effectiveFee)}</div>
                    <div className="text-right text-indigo-700 dark:text-indigo-300">
                      ฿{fmtMoney(selectedRow.effectiveFee)}
                    </div>
                    <div className="text-right text-slate-400">฿0</div>
                  </div>
                  {(selectedRow.stdDiscount > 0 || selectedRow.memDiscount > 0) && (
                    <div className="grid grid-cols-4 gap-2">
                      <div className="font-semibold">Discount</div>
                      <div className="text-right text-rose-600">
                        -฿{fmtMoney(selectedRow.stdDiscount)}
                      </div>
                      <div className="text-right text-rose-600">
                        -฿{fmtMoney(selectedRow.memDiscount)}
                      </div>
                      <div className="text-right text-slate-500">
                        ฿{fmtMoney(selectedRow.memDiscount - selectedRow.stdDiscount)}
                      </div>
                    </div>
                  )}
                  {selectedRow.vatType === "exclusive" && selectedRow.vatRate > 0 && (
                    <div className="grid grid-cols-4 gap-2">
                      <div className="font-semibold">
                        VAT Exclusive ({selectedRow.vatRate}%)
                      </div>
                      <div className="text-right">฿{fmtMoney(selectedRow.stdVatExcl)}</div>
                      <div className="text-right text-indigo-700 dark:text-indigo-300">
                        ฿{fmtMoney(selectedRow.memVatExcl)}
                      </div>
                      <div className="text-right font-bold text-emerald-600">
                        ฿{fmtMoney(selectedRow.stdVatExcl - selectedRow.memVatExcl)}
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-4 gap-2 pt-2 border-t-2 border-slate-300 dark:border-slate-600 font-black text-sm">
                    <div>Grand Total</div>
                    <div className="text-right text-slate-900 dark:text-slate-100">
                      ฿{fmtMoney(selectedRow.standardTotal)}
                    </div>
                    <div className="text-right text-indigo-700 dark:text-indigo-300">
                      ฿{fmtMoney(selectedRow.memberTotal)}
                    </div>
                    <div className="text-right text-emerald-600 dark:text-emerald-400">
                      {selectedRow.diffAmount > 0 ? "+" : ""}฿{fmtMoney(selectedRow.diffAmount)}{" "}
                      <span className="text-[11px]">
                        ({selectedRow.diffPercent.toFixed(1)}%)
                      </span>
                    </div>
                  </div>
                </div>

                {onViewJob && (
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const job = selectedRow.job;
                        setSelectedRow(null);
                        onViewJob(job);
                      }}
                    >
                      <ExternalLink size={14} className="mr-1.5" />
                      เปิดดูงาน #{selectedRow.job.id}
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
