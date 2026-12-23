import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function cleanProformaNumber(raw: string | null | undefined): string {
  if (!raw) return "";
  let cleaned = raw.trim();
  // Strip trailing repeated -R1, -R2, -R1-R1 suffixes
  cleaned = cleaned.replace(/(-R\d+)+$/i, "");
  // Replace invalid characters (brackets, parentheses etc.)
  cleaned = cleaned.replace(/[^A-Z0-9-]/gi, "");
  // Strip RF- if attached to PR- e.g. PR-RF-2026004284 -> PR-2026004284
  cleaned = cleaned.replace(/^PR-RF-/i, "PR-");
  // Collapse multiple hyphens
  cleaned = cleaned.replace(/-+/g, "-");
  return cleaned;
}

export function formatProformaNumber(rawBase: string | null | undefined, revision: number = 0): string {
  const cleanBase = cleanProformaNumber(rawBase);
  if (!cleanBase) return "PROFORMA";
  return revision > 0 ? `${cleanBase}-R${revision}` : cleanBase;
}

/**
 * Resolves the issue date of the very first Proforma Invoice (INV) for a job so subsequent
 * revisions (rev1, rev2, ...) preserve the original INV issue date instead of today's date.
 */
export function resolveFirstProformaIssuedAt(job: {
  adminNotesJson?: string | null;
  billImageUrl?: string | null;
  createdAt?: Date | string | null;
} | null | undefined): Date | null {
  if (!job) return null;

  if (job.adminNotesJson) {
    try {
      const parsed = JSON.parse(job.adminNotesJson);
      if (parsed?.proformaIssuedAt) {
        const dt = new Date(parsed.proformaIssuedAt);
        if (!isNaN(dt.getTime())) return dt;
      }
    } catch {}
  }

  if (job.billImageUrl) {
    try {
      const parsedUrls = JSON.parse(job.billImageUrl);
      const urlList: string[] = Array.isArray(parsedUrls)
        ? parsedUrls
        : typeof parsedUrls === "string"
          ? [parsedUrls]
          : [];
      const proformaUrls = urlList.filter((u) => typeof u === "string" && u.includes("proforma-"));
      if (proformaUrls.length > 0) {
        const rev0 = proformaUrls.find((u) => /-rev0\.png/i.test(u));
        const candidates = rev0 ? [rev0] : proformaUrls;
        let earliestTs: number | null = null;
        for (const u of candidates) {
          const m = u.match(/[?&]v=(\d+)/);
          if (!m) continue;
          const ts = parseInt(m[1], 10);
          if (Number.isFinite(ts) && ts > 1577836800000 && (earliestTs === null || ts < earliestTs)) {
            earliestTs = ts;
          }
        }
        if (earliestTs !== null) {
          const dt = new Date(earliestTs);
          if (!isNaN(dt.getTime())) return dt;
        }
      }
    } catch {}
  }

  return null;
}

/**
 * Format a number as Thai Baht currency with two decimals.
 */
export function formatCurrency(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(amount)) return "0.00";
  return amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Format currency with Thai Baht sign, properly placing negative sign before the ฿ symbol.
 * e.g. -1549.00 -> "-฿1,549.00", 1549.00 -> "฿1,549.00"
 */
export function formatBaht(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(amount)) return "฿0.00";
  const abs = Math.abs(amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return amount < 0 ? `-฿${abs}` : `฿${abs}`;
}

/**
 * Format a job ID for display.
 * Handles RF- prefix, UUIDs (shows first 8 chars), and sequential annual IDs (shows full ID).
 * e.g. "RF-2026004284" -> "RF-2026004284"
 * e.g. "2026004284" -> "2026004284"
 * e.g. "891d5f55-xxxx" -> "891D5F55"
 * e.g. "RF-891d5f55-xxxx" -> "RF-891D5F55"
 */
export function formatJobDisplayId(id: string | null | undefined): string {
  if (!id) return "";
  const upper = String(id).toUpperCase();
  if (upper.startsWith("RF-")) {
    const withoutRf = upper.slice(3);
    const short = withoutRf.includes("-") ? withoutRf.split("-")[0] : withoutRf;
    return `RF-${short}`;
  }
  if (upper.startsWith("JOB-") || upper.startsWith("NNL-")) {
    return upper;
  }
  return upper.split("-")[0];
}

/**
 * Generate a receipt number from a job ID.
 * Format: RE-{jobId}  e.g. RE-2026002711
 */
export function generateReceiptNumber(jobId: string): string {
  return `RE-${jobId}`;
}

/**
 * Generate a proforma base number from a job ID.
 * Format: PR-{cleanJobId}  e.g. PR-2026002711 (always strips RF- prefix)
 * Append -R{n} with formatProformaNumber() when revision > 0.
 */
export function generateProformaBaseNumber(jobId: string): string {
  const cleanId = formatJobDisplayId(jobId).replace(/^RF-/i, "");
  return `PR-${cleanId}`;
}

/**
 * Compute a deterministic hash of the cart and order state to detect changes
 * between proforma revisions.
 */
export function computeCartHash(data: {
  items?: Array<{ id?: string; serviceId?: string; name?: string; quantity?: number; price?: number }>;
  serviceSpeed?: string | null;
  fee?: number;
  discountPercent?: number;
  promoCode?: string | null;
  promoDiscount?: number;
  vatType?: string | null;
  vatRate?: number;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAt?: string | Date | null;
}): string {
  const vatType = (data.vatType || "none").toLowerCase();
  const vatRate = vatType === "none" ? 0 : (Number(data.vatRate) || 0);

  return JSON.stringify({
    items: (data.items || [])
      .map(i => ({
        key: String(i.name || i.serviceId || i.id || "").trim(),
        qty: Number(i.quantity) || 1,
        price: Number(i.price) || 0,
      }))
      .sort((a, b) => a.key.localeCompare(b.key)),
    speed: data.serviceSpeed || "standard",
    fee: Number(data.fee) || 0,
    disc: Number(data.discountPercent) || 0,
    promo: data.promoCode ? `${data.promoCode}:${Number(data.promoDiscount) || 0}` : "",
    vatType,
    vatRate,
  });
}

/**
 * Global Top-Up sequence key stored in the Setting table.
 */
export const TOPUP_SEQ_KEY = "topUpSeq_global";

/**
 * Generate a Top-Up receipt number from a sequential counter.
 * Format: TU-{YYMM}-{00001}  e.g. TU-2608-00001
 */
export const generateTopUpReceiptNumber = (counter: number, date: Date = new Date()): string => {
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const seq = String(counter).padStart(5, '0');
  return `TU-${yy}${mm}-${seq}`;
};

/**
 * Global Credit Note sequence key stored in the Setting table.
 */
export const CREDIT_NOTE_SEQ_KEY = "creditNoteSeq_global";

/**
 * Generate a Credit Note number.
 * If a job/receipt ID is passed: Format: CN-{jobId} e.g. CN-2026004284
 * If a sequential counter is passed: Format: CN-{YYMM}-{00001} e.g. CN-2609-00001
 */
export const generateCreditNoteNumber = (counterOrJobId: number | string, date: Date = new Date()): string => {
  if (typeof counterOrJobId === "string") {
    const cleanId = formatJobDisplayId(counterOrJobId).replace(/^RF-/i, "");
    return `CN-${cleanId}`;
  }
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const seq = String(counterOrJobId).padStart(5, '0');
  return `CN-${yy}${mm}-${seq}`;
};

export interface TransportFeeItem {
  name: string;
  nameTh: string;
  price: number;
  qty: number;
  total: number;
}

/**
 * Split or format delivery/pickup transport fee for receipt display.
 * If 2-way (full_service or default): splits final fee into Pickup Fee (50%) and Delivery Fee (50%).
 * If delivery-only or pickup-only: displays single line item.
 */
export function getTransportFeeBreakdown(deliveryFee?: number, jobType?: string): TransportFeeItem[] {
  const fee = Number(deliveryFee) || 0;
  if (fee <= 0) {
    return [];
  }

  if (jobType === "delivery") {
    return [
      { name: "Delivery Fee", nameTh: "ค่าจัดส่ง", price: fee, qty: 1, total: fee }
    ];
  }

  if (jobType === "pickup") {
    return [
      { name: "Pickup Fee", nameTh: "ค่าบริการรับผ้า", price: fee, qty: 1, total: fee }
    ];
  }

  // Default for 2-way jobs (full_service or default): Split fee by 2
  const pickupAmount = Math.round((fee / 2) * 100) / 100;
  const deliveryAmount = Math.round((fee - pickupAmount) * 100) / 100;

  return [
    { name: "Pickup Fee", nameTh: "ค่าบริการรับผ้า", price: pickupAmount, qty: 1, total: pickupAmount },
    { name: "Delivery Fee", nameTh: "ค่าบริการจัดส่งผ้า", price: deliveryAmount, qty: 1, total: deliveryAmount },
  ];
}

/**
 * Clean floating point arithmetic noise (e.g. 11.3 * 90 = 1017.0000000000001)
 * before rounding up with Math.ceil.
 */
export function safeCeil(val: number): number {
  if (isNaN(val) || !val) return 0;
  return Math.ceil(Math.round(val * 10000) / 10000);
}

/**
 * Round Grand Total:
 * - For Exclude VAT (vatType === "exclusive"), preserve exact 2-decimal satang (no ceiling).
 * - For all other VAT types ("none", "inclusive"), round up with safeCeil.
 */
export function roundGrandTotal(val: number, vatType?: string | null): number {
  if (isNaN(val) || !val) return 0;
  if (vatType && vatType.toLowerCase() === "exclusive") {
    return Math.round(val * 100) / 100;
  }
  return safeCeil(val);
}

/**
 * Calculate Wallet Expiration Date (6 months minus 1 day from given date, set to 23:59:59.999).
 * E.g., Topup: 2026-10-01 -> Expiry: 2027-03-31 23:59:59.999
 */
export function calculateWalletExpiryDate(fromDate: Date = new Date()): Date {
  const date = new Date(fromDate);
  const targetMonth = date.getMonth() + 6;
  const targetYear = date.getFullYear() + Math.floor(targetMonth / 12);
  const normalizedMonth = targetMonth % 12;
  const originalDay = date.getDate();
  const daysInTargetMonth = new Date(targetYear, normalizedMonth + 1, 0).getDate();
  const clampedDay = Math.min(originalDay, daysInTargetMonth);
  const expiry = new Date(targetYear, normalizedMonth, clampedDay);
  expiry.setDate(expiry.getDate() - 1);
  expiry.setHours(23, 59, 59, 999);
  return expiry;
}

/**
 * Compute membership expiry date (6 months minus 1 day from start date).
 * E.g., Start: 2026-10-07 -> Expiry: 2027-04-06
 */
export function computeMembershipExpiryDate(startDateInput: Date | string = new Date()): string {
  let date: Date;
  if (typeof startDateInput === 'string') {
    const parts = startDateInput.split('-').map(Number);
    if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      date = new Date(parts[0], parts[1] - 1, parts[2]);
    } else {
      date = new Date(startDateInput);
    }
  } else {
    date = new Date(startDateInput);
  }
  if (isNaN(date.getTime())) return '';
  const expiry = calculateWalletExpiryDate(date);
  const yyyy = expiry.getFullYear();
  const mm = String(expiry.getMonth() + 1).padStart(2, '0');
  const dd = String(expiry.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Check if customer's member wallet is expired.
 */
export function isWalletExpired(customer?: { memberExpiryDate?: Date | string | null; isMember?: boolean } | null): boolean {
  if (!customer || !customer.isMember) return false;
  if (!customer.memberExpiryDate) return false;
  const expiryTime = new Date(customer.memberExpiryDate).getTime();
  return expiryTime < Date.now();
}

export type WalletStatusType = 'active' | 'expiring_soon' | 'expired' | 'non_member';

/**
 * Get comprehensive wallet status and remaining days.
 */
export function getWalletStatus(customer?: { memberExpiryDate?: Date | string | null; isMember?: boolean; creditBalance?: number } | null): {
  status: WalletStatusType;
  daysRemaining: number;
  expiryDate: Date | null;
  isExpired: boolean;
} {
  if (!customer || !customer.isMember) {
    return { status: 'non_member', daysRemaining: 0, expiryDate: null, isExpired: false };
  }
  if (!customer.memberExpiryDate) {
    return { status: 'active', daysRemaining: 180, expiryDate: null, isExpired: false };
  }

  const expiry = new Date(customer.memberExpiryDate);
  const now = new Date();
  const diffMs = expiry.getTime() - now.getTime();
  const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  const isExpired = diffMs < 0;

  if (isExpired) {
    return { status: 'expired', daysRemaining: 0, expiryDate: expiry, isExpired: true };
  }
  if (daysRemaining <= 15) {
    return { status: 'expiring_soon', daysRemaining, expiryDate: expiry, isExpired: false };
  }
  return { status: 'active', daysRemaining, expiryDate: expiry, isExpired: false };
}

/**
 * Check if a job is fully paid based on isShopPaid, or adminNotesJson.payments >= totalAmount.
 */
export interface JobPaymentEntry {
  id?: string;
  amount: number;
  channel?: string;
  method?: string;
  timestamp: string;
  shiftId?: string | null;
  paidBy?: string;
  slipUrl?: string | null;
  note?: string | null;
  received?: number;
  change?: number;
}

export function getCashSuggestions(totalVal: number): number[] {
  const cleanTotal = Math.max(0, Math.round(totalVal * 100) / 100);
  if (cleanTotal <= 0) return [];
  const suggestions = new Set<number>();
  const standardBills = [100, 500, 1000];
  standardBills.forEach(bill => {
    if (bill > cleanTotal) suggestions.add(bill);
  });
  const next100 = Math.ceil(cleanTotal / 100) * 100;
  const next500 = Math.ceil(cleanTotal / 500) * 500;
  const next1000 = Math.ceil(cleanTotal / 1000) * 1000;
  if (next100 > cleanTotal) suggestions.add(next100);
  if (next500 > cleanTotal) suggestions.add(next500);
  if (next1000 > cleanTotal) suggestions.add(next1000);
  const sortedBills = Array.from(suggestions).sort((a, b) => a - b).slice(0, 4);
  return [cleanTotal, ...sortedBills];
}

export interface JobPaymentBreakdown {
  total: number;
  totalPaid: number;
  remaining: number;
  isFullyPaid: boolean;
  isPartial: boolean;
  isSplit: boolean;
  payments: JobPaymentEntry[];
  channels: string[];
}

const adminNotesParseCache = new Map<string, any>();
export function parseAdminNotesCached(raw: unknown): any {
  if (!raw) return null;
  if (typeof raw !== "string") return raw;
  const cached = adminNotesParseCache.get(raw);
  if (cached !== undefined) return cached;
  try {
    const parsed = JSON.parse(raw);
    if (adminNotesParseCache.size > 3000) {
      adminNotesParseCache.clear();
    }
    adminNotesParseCache.set(raw, parsed);
    return parsed;
  } catch {
    adminNotesParseCache.set(raw, null);
    return null;
  }
}

export function isSplitDeliveryChildJob(job?: {
  remark?: string | null;
  paymentChannel?: string | null;
  adminNotesJson?: string | null;
} | null): boolean {
  if (!job) return false;
  if (job.paymentChannel === "Pre-paid / Split Delivery") return true;
  if (typeof job.remark === "string" && /Split Delivery\s*\(Part\s*2\)/i.test(job.remark)) return true;
  if (job.adminNotesJson) {
    try {
      const parsed = parseAdminNotesCached(job.adminNotesJson);
      if (parsed && typeof parsed === "object" && parsed.isSplitDelivery === true) return true;
    } catch {}
  }
  return false;
}

export function isRewashOrNoChargeJob(job?: {
  remark?: string | null;
  paymentChannel?: string | null;
  adminNotesJson?: string | null;
} | null): boolean {
  if (!job) return false;
  if (isSplitDeliveryChildJob(job)) return false;
  if (job.paymentChannel === "Rewash / No Charge") return true;
  if (typeof job.remark === "string" && /\bRewash\b/i.test(job.remark)) return true;
  if (job.adminNotesJson) {
    try {
      const parsed = parseAdminNotesCached(job.adminNotesJson);
      if (parsed && typeof parsed === "object" && parsed.isRewash === true) return true;
    } catch {}
  }
  return false;
}

export function isSplitDeliveryJob(job?: {
  remark?: string | null;
  paymentChannel?: string | null;
  adminNotesJson?: string | null;
} | null): boolean {
  if (!job) return false;
  if (isSplitDeliveryChildJob(job)) return true;
  if (typeof job.remark === "string" && /\bSplit Deliv/i.test(job.remark)) return true;
  if (job.adminNotesJson) {
    try {
      const parsed = parseAdminNotesCached(job.adminNotesJson);
      if (
        parsed &&
        typeof parsed === "object" &&
        (parsed.isSplitDelivery === true || Boolean(parsed.splitFromJobId) || Boolean(parsed.splitToJobId))
      ) {
        return true;
      }
    } catch {}
  }
  return false;
}

export function getSplitDeliveryFromJobId(job?: {
  remark?: string | null;
  note?: string | null;
  adminNotesJson?: string | null;
} | null): string | null {
  if (!job) return null;
  if (job.adminNotesJson) {
    try {
      const parsed = parseAdminNotesCached(job.adminNotesJson);
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.splitFromJobId === "string" && parsed.splitFromJobId.trim()) {
          return parsed.splitFromJobId.trim();
        }
        if (typeof parsed.splitToJobId === "string" && parsed.splitToJobId.trim()) {
          return parsed.splitToJobId.trim();
        }
      }
    } catch {}
  }
  const text = `${job.remark || ""} ${job.note || ""}`;
  const match = text.match(/Split Deliv(?:ery)?(?:\s+Part\s*\d+)?(?:\s+from)?[:\s]+#?([A-Za-z0-9_-]+)/i);
  return match ? match[1] : null;
}

export function getRewashFromJobId(job?: {
  remark?: string | null;
  note?: string | null;
  adminNotesJson?: string | null;
} | null): string | null {
  if (!job) return null;
  if (job.adminNotesJson) {
    try {
      const parsed = parseAdminNotesCached(job.adminNotesJson);
      if (parsed && typeof parsed === "object" && typeof parsed.rewashFromJobId === "string" && parsed.rewashFromJobId.trim()) {
        return parsed.rewashFromJobId.trim();
      }
    } catch {}
  }
  const text = `${job.remark || ""} ${job.note || ""}`;
  const match = text.match(/Rewash(?:\s+from)?\s+#?([A-Za-z0-9-_]+)/i);
  return match ? match[1] : null;
}

export function isNoRiderCommissionJob(job?: {
  remark?: string | null;
  paymentChannel?: string | null;
  adminNotesJson?: string | null;
} | null): boolean {
  if (!job) return false;
  if (job.paymentChannel === "Rewash / No Charge" || (typeof job.remark === "string" && /\bRewash\b/i.test(job.remark))) return true;
  if (typeof job.remark === "string" && /\bNo Rider Comm\b/i.test(job.remark)) return true;
  if (job.adminNotesJson) {
    try {
      const parsed = parseAdminNotesCached(job.adminNotesJson);
      if (parsed && typeof parsed === "object") {
        if (parsed.isRewash === true || parsed.noRiderCommission === true) return true;
      }
    } catch {}
  }
  return false;
}

export function getJobPackingCounts(job?: {
  remark?: string | null;
  adminNotesJson?: string | null;
} | null): { hangerCount: number; foldedCount: number } {
  if (!job) return { hangerCount: 0, foldedCount: 0 };

  if (job.adminNotesJson) {
    try {
      const parsed = parseAdminNotesCached(job.adminNotesJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (parsed.hangerCount !== undefined || parsed.foldedCount !== undefined) {
          return {
            hangerCount: Math.max(0, parseInt(String(parsed.hangerCount), 10) || 0),
            foldedCount: Math.max(0, parseInt(String(parsed.foldedCount), 10) || 0),
          };
        }
      }
      // Fallback: check notes array for legacy patterns like "H5 F4" or "H5" or "F4"
      const notesList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.notes) ? parsed.notes : []);
      for (let i = notesList.length - 1; i >= 0; i--) {
        const txt = String(notesList[i]?.text || "").trim();
        if (!txt || txt.startsWith("[Audit]")) continue;
        const hMatch = txt.match(/(?:^|\s|[,/|])H\s*[:=-]?\s*(\d{1,3})(?=$|\s|[,/|]|[Ff])/i);
        const fMatch = txt.match(/(?:^|\s|[,/|]|[Hh]\d+\s*)F\s*[:=-]?\s*(\d{1,3})(?=$|\s|[,/|])/i);
        if (hMatch || fMatch) {
          return {
            hangerCount: hMatch ? Math.max(0, parseInt(hMatch[1], 10) || 0) : 0,
            foldedCount: fMatch ? Math.max(0, parseInt(fMatch[1], 10) || 0) : 0,
          };
        }
      }
    } catch {}
  }

  return { hangerCount: 0, foldedCount: 0 };
}

export function getJobProcessingBranchId(job?: {
  branchId?: string | null;
  adminNotesJson?: string | null;
} | null): string | null {
  if (!job?.adminNotesJson) return null;
  try {
    const parsed = parseAdminNotesCached(job.adminNotesJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.processingBranchId) {
      const val = String(parsed.processingBranchId).trim();
      return val || null;
    }
  } catch {}
  return null;
}

const jobPaymentBreakdownCache = new WeakMap<object, { key: string; result: JobPaymentBreakdown }>();

export function getJobPaymentBreakdown(job?: {
  totalAmount?: number | null;
  isPaid?: boolean | null;
  isShopPaid?: boolean | null;
  paymentChannel?: string | null;
  paymentMethod?: string | null;
  remark?: string | null;
  adminNotesJson?: string | null;
} | null): JobPaymentBreakdown {
  const cacheKey = job
    ? `${job.totalAmount ?? ""}|${job.isPaid ?? ""}|${job.isShopPaid ?? ""}|${(job as any).source ?? ""}|${job.paymentChannel ?? ""}|${job.paymentMethod ?? ""}|${job.remark ?? ""}|${job.adminNotesJson ?? ""}`
    : "";
  if (job && typeof job === "object") {
    const cached = jobPaymentBreakdownCache.get(job);
    if (cached && cached.key === cacheKey) {
      return cached.result;
    }
  }

  const total = Math.max(0, Number(job?.totalAmount) || 0);
  let payments: JobPaymentEntry[] = [];
  const isRewash = isRewashOrNoChargeJob(job);
  const isSplitChild = isSplitDeliveryChildJob(job);
  const isNoChargePrepaid = isRewash || isSplitChild;
  
  if (job?.adminNotesJson) {
    try {
      const parsed = parseAdminNotesCached(job.adminNotesJson);
      if (parsed && typeof parsed === "object" && Array.isArray(parsed.payments)) {
        payments = parsed.payments
          .filter((p: any) => p && typeof p === "object" && Number(p.amount) > 0)
          .map((p: any) => ({
            id: p.id || undefined,
            amount: Number(p.amount) || 0,
            channel: p.channel || undefined,
            method: p.method || undefined,
            timestamp: p.timestamp || new Date().toISOString(),
            shiftId: p.shiftId || null,
            paidBy: p.paidBy || undefined,
            slipUrl: p.slipUrl || null,
            note: p.note || null,
            received: p.received != null && !isNaN(Number(p.received)) ? Number(p.received) : undefined,
            change: p.change != null && !isNaN(Number(p.change)) ? Number(p.change) : undefined,
          }));
      }
    } catch {}
  }
  
  let totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
  
  const isShopOrPosPaid = Boolean(job?.isShopPaid === true || ((job as any)?.source === "pos" && job?.isPaid === true) || isNoChargePrepaid);

  // Fallback for legacy jobs marked paid without payments array
  if (payments.length === 0 && isShopOrPosPaid && total > 0) {
    totalPaid = total;
    payments = [{
      amount: total,
      channel: job?.paymentChannel || "Unspecified",
      method: job?.paymentMethod || "cash",
      timestamp: new Date().toISOString(),
      paidBy: "Legacy Record",
    }];
  }

  const remaining = Math.max(0, Math.round((total - totalPaid) * 100) / 100);
  const isFullyPaid = isNoChargePrepaid || isShopOrPosPaid || (total > 0 && totalPaid >= total - 0.01);
  const isPartial = !isFullyPaid && totalPaid > 0 && remaining > 0;
  
  const channels = isNoChargePrepaid && payments.length === 0
    ? [isSplitChild ? "Pre-paid / Split Delivery" : "Rewash / No Charge"]
    : Array.from(new Set(payments.map(p => p.channel || p.method || "Unspecified").filter(Boolean)));
  const isSplit = channels.length > 1;

  const result: JobPaymentBreakdown = {
    total,
    totalPaid,
    remaining,
    isFullyPaid,
    isPartial,
    isSplit,
    payments,
    channels,
  };

  if (job && typeof job === "object") {
    jobPaymentBreakdownCache.set(job, { key: cacheKey, result });
  }
  return result;
}

export function isJobFullyPaid(job?: {
  isPaid?: boolean | null;
  isShopPaid?: boolean | null;
  source?: string | null;
  totalAmount?: number | null;
  remark?: string | null;
  paymentChannel?: string | null;
  adminNotesJson?: string | null;
} | null): boolean {
  if (!job) return false;
  if (isRewashOrNoChargeJob(job) || isSplitDeliveryChildJob(job)) return true;
  if (job.isShopPaid === true || ((job as any).source === "pos" && job.isPaid === true)) return true;
  const jobTotal = Number(job.totalAmount) || 0;
  if (jobTotal <= 0) return false;
  if (job.adminNotesJson) {
    try {
      const parsed = parseAdminNotesCached(job.adminNotesJson);
      if (parsed && typeof parsed === "object" && Array.isArray(parsed.payments) && parsed.payments.length > 0) {
        const totalPaid = parsed.payments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
        if (totalPaid >= jobTotal - 0.01) {
          return true;
        }
      }
    } catch {}
  }
  return false;
}

/**
 * Checks whether a phone string represents a valid, real phone number
 * (i.e. not a dummy placeholder like '+66 --', '--', 'N/A', etc. and has at least 8 digits)
 */
export function isValidPhoneNumber(phone: string | null | undefined): phone is string {
  if (!phone) return false;
  const trimmed = phone.trim();
  if (!trimmed || trimmed === "-" || trimmed === "--" || trimmed === "+66 --" || trimmed === "+66 -" || trimmed.toLowerCase() === "n/a" || trimmed.toLowerCase() === "null") return false;
  const digits = trimmed.replace(/\D/g, "");
  if (/^0+$/.test(digits)) return false; // reject dummy like "0000000000"
  return digits.length >= 8;
}

/**
 * Normalizes a Thai phone number into standard 10-digit mobile or 9-digit landline format.
 * Examples:
 * - "838181944" -> "0838181944"
 * - "+66 838181944" -> "0838181944"
 * - "+66 0855355636" -> "0855355636"
 * - "93-060-4517" -> "0930604517"
 * - "26901900" -> "026901900"
 */
export function normalizeThaiPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  const trimmed = phone.trim();
  if (trimmed === "-" || trimmed === "--" || trimmed === "+66 --" || trimmed.toLowerCase() === "n/a" || trimmed.toLowerCase() === "null") return "";

  const digits = trimmed.replace(/\D/g, "");
  // Malformed +66 08x... (12 digits)
  if (digits.startsWith("660") && digits.length >= 11) {
    return "0" + digits.slice(3);
  }
  // Standard +66 8x... (11 digits)
  if (digits.startsWith("66") && digits.length === 11) {
    return "0" + digits.slice(2);
  }
  // 9 digits starting with 6, 8, 9 (Thai mobile typed without leading 0)
  if (digits.length === 9 && /^[689]/.test(digits)) {
    return "0" + digits;
  }
  // 8 digits starting with 2, 3, 4, 5, 7 (Thai landline typed without leading 0)
  if (digits.length === 8 && /^[2-57]/.test(digits)) {
    return "0" + digits;
  }
  // Standard 10 digits starting with 0
  if (digits.length === 10 && digits.startsWith("0")) {
    return digits;
  }
  // Standard 9 digits landline starting with 0
  if (digits.length === 9 && digits.startsWith("0")) {
    return digits;
  }
  return trimmed;
}

/**
 * Checks whether a phone string represents a valid Thai phone number.
 * Supports:
 * - Starts with +66 or 66 (10-12 digits)
 * - Starts with 0 (9-10 digits)
 * - 9 digits starting with 6, 8, 9 (Thai mobile typed without leading 0)
 * - 8 digits starting with 2, 3, 4, 5, 7 (Thai landline typed without leading 0)
 */
export function isThaiPhoneNumber(phone: string | null | undefined): boolean {
  if (!isValidPhoneNumber(phone)) return false;
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (/^0+$/.test(digits)) return false;

  if (trimmed.startsWith("+66") || trimmed.startsWith("66")) return true;
  if (digits.startsWith("66") && (digits.length === 10 || digits.length === 11 || digits.length === 12)) return true;
  if (digits.startsWith("0") && (digits.length === 9 || digits.length === 10)) return true;
  if (digits.length === 9 && /^[689]/.test(digits)) return true;
  if (digits.length === 8 && /^[2-57]/.test(digits)) return true;
  return false;
}

interface CustomerLookupIndex<T> {
  length: number;
  byId: Map<string, T>;
  byNameLower: Map<string, T>;
  byRawPhone: Map<string, T>;
  byNormPhone: Map<string, T>;
}

const customerLookupIndexCache = new WeakMap<object, CustomerLookupIndex<any>>();

function getCustomerLookupIndex<T extends { id: string; name?: string | null; phone?: string | null; secondaryPhone?: string | null }>(
  customers: T[]
): CustomerLookupIndex<T> {
  const existing = customerLookupIndexCache.get(customers);
  if (existing && existing.length === customers.length) {
    return existing;
  }
  const byId = new Map<string, T>();
  const byNameLower = new Map<string, T>();
  const byRawPhone = new Map<string, T>();
  const byNormPhone = new Map<string, T>();

  for (let i = 0; i < customers.length; i++) {
    const c = customers[i];
    if (!c) continue;
    if (c.id && !byId.has(c.id)) {
      byId.set(c.id, c);
    }
    if (c.name) {
      const n = c.name.trim().toLowerCase();
      if (n && !byNameLower.has(n)) {
        byNameLower.set(n, c);
      }
    }
    if (c.phone) {
      const p = c.phone.trim();
      if (p && !byRawPhone.has(p)) byRawPhone.set(p, c);
      const pNorm = normalizePhone(p);
      if (pNorm && pNorm.length >= 8 && !byNormPhone.has(pNorm)) {
        byNormPhone.set(pNorm, c);
      }
    }
    if (c.secondaryPhone) {
      const sp = c.secondaryPhone.trim();
      if (sp && !byRawPhone.has(sp)) byRawPhone.set(sp, c);
      const spNorm = normalizePhone(sp);
      if (spNorm && spNorm.length >= 8 && !byNormPhone.has(spNorm)) {
        byNormPhone.set(spNorm, c);
      }
    }
  }

  const index: CustomerLookupIndex<T> = {
    length: customers.length,
    byId,
    byNameLower,
    byRawPhone,
    byNormPhone,
  };
  customerLookupIndexCache.set(customers, index);
  return index;
}

/**
 * Finds the best matching customer for a job or search parameters in O(1) time via WeakMap index cache.
 * Prioritizes ID match (with name validation fallback), then Name match, then valid Phone/secondaryPhone match.
 */
export function findMatchingCustomer<T extends { id: string; name?: string | null; phone?: string | null; secondaryPhone?: string | null }>(
  customers: T[],
  lookup: { customerId?: string | null; customerName?: string | null; customerPhone?: string | null }
): T | null {
  if (!customers || customers.length === 0) return null;

  const index = getCustomerLookupIndex(customers);
  const targetId = lookup.customerId?.trim();
  const targetName = lookup.customerName?.trim().toLowerCase();
  const targetPhone = lookup.customerPhone?.trim();

  // 1. If customerId is provided, check if it matches
  if (targetId) {
    const byId = index.byId.get(targetId);
    if (byId) {
      const cName = (byId.name || "").trim().toLowerCase();
      if (!targetName || cName === targetName || targetName.includes(cName) || cName.includes(targetName)) {
        return byId;
      }
      if (targetName) {
        const byName = index.byNameLower.get(targetName);
        if (byName) return byName;
      }
      return byId;
    }
  }

  // 2. Match by exact Name
  if (targetName) {
    const byName = index.byNameLower.get(targetName);
    if (byName) return byName;
  }

  // 3. Match by Phone or Secondary Phone (ONLY if phone is a valid real phone number)
  if (isValidPhoneNumber(targetPhone)) {
    const byPhone = index.byRawPhone.get(targetPhone);
    if (byPhone) return byPhone;

    const targetNorm = normalizePhone(targetPhone);
    if (targetNorm && targetNorm.length >= 8) {
      const byNormPhone = index.byNormPhone.get(targetNorm);
      if (byNormPhone) return byNormPhone;
    }
  }

  return null;
}

/**
 * Resolves the primary and secondary/alternate phone numbers for a customer/job.
 * In case customer has an international number and no Thai number, it looks for
 * secondaryPhone or address contactPhone to display.
 */
export function resolveCustomerPhones(params: {
  customerPhone?: string | null;
  customer?: {
    phone?: string | null;
    secondaryPhone?: string | null;
    isSecondaryWhatsapp?: boolean;
    whatsappId?: string | null;
    lineId?: string | null;
    addresses?: Array<{ contactPhone?: string | null }>;
  } | null;
}): {
  primaryPhone: string;
  secondaryPhone: string | null;
  hasThaiPhone: boolean;
  isIntlPrimary: boolean;
  isSecondaryWhatsapp: boolean;
} {
  const { customerPhone, customer } = params;

  const rawPhone = isValidPhoneNumber(customerPhone) ? customerPhone.trim() : "";
  const profilePhone = isValidPhoneNumber(customer?.phone) ? customer?.phone!.trim() : "";
  const secPhone = isValidPhoneNumber(customer?.secondaryPhone) ? customer?.secondaryPhone!.trim() : "";
  const addrPhone = customer?.addresses?.map(a => a.contactPhone?.trim()).find(p => isValidPhoneNumber(p)) || "";

  // 1. Candidate Thai phone (normalize to standard 08x/02x format):
  let thaiPhone = "";
  if (isThaiPhoneNumber(rawPhone)) thaiPhone = normalizeThaiPhone(rawPhone);
  else if (isThaiPhoneNumber(profilePhone)) thaiPhone = normalizeThaiPhone(profilePhone);
  else if (isThaiPhoneNumber(secPhone)) thaiPhone = normalizeThaiPhone(secPhone);
  else if (isThaiPhoneNumber(addrPhone)) thaiPhone = normalizeThaiPhone(addrPhone);

  // 2. Candidate International/Other phone (must NOT be Thai):
  let intlPhone = "";
  if (secPhone && !isThaiPhoneNumber(secPhone)) intlPhone = secPhone;
  else if (profilePhone && !isThaiPhoneNumber(profilePhone)) intlPhone = profilePhone;
  else if (rawPhone && !isThaiPhoneNumber(rawPhone)) intlPhone = rawPhone;
  else if (addrPhone && !isThaiPhoneNumber(addrPhone)) intlPhone = addrPhone;

  // 3. Alternate phone (if different from primary/thaiPhone)
  let alternatePhone: string | null = null;
  if (intlPhone && intlPhone !== thaiPhone) {
    alternatePhone = intlPhone;
  } else if (secPhone && secPhone !== thaiPhone && !isThaiPhoneNumber(secPhone)) {
    alternatePhone = secPhone;
  } else if (profilePhone && profilePhone !== thaiPhone && !isThaiPhoneNumber(profilePhone)) {
    alternatePhone = profilePhone;
  } else if (addrPhone && addrPhone !== thaiPhone) {
    alternatePhone = addrPhone;
  }

  // If customer has NO Thai phone:
  if (!thaiPhone) {
    const rawStr = String(customerPhone || "").trim();
    const rawNonPhone = rawStr && !isValidPhoneNumber(rawStr) && rawStr !== "-" && rawStr !== "--" ? rawStr : "";
    const waFallback = customer?.whatsappId?.trim()
      ? (customer.whatsappId.trim().toUpperCase().startsWith("WA:") ? customer.whatsappId.trim() : `WA: ${customer.whatsappId.trim()}`)
      : "";
    const lineFallback = customer?.lineId?.trim()
      ? (customer.lineId.trim().toUpperCase().startsWith("LINE:") ? customer.lineId.trim() : `LINE: ${customer.lineId.trim()}`)
      : "";
    const fallback = intlPhone || addrPhone || rawPhone || profilePhone || waFallback || rawNonPhone || lineFallback || "";
    return {
      primaryPhone: fallback,
      secondaryPhone: (alternatePhone && alternatePhone !== fallback) ? alternatePhone : null,
      hasThaiPhone: false,
      isIntlPrimary: Boolean(fallback && !isThaiPhoneNumber(fallback)),
      isSecondaryWhatsapp: Boolean(customer?.isSecondaryWhatsapp),
    };
  }

  // Customer has Thai phone:
  return {
    primaryPhone: thaiPhone,
    secondaryPhone: alternatePhone,
    hasThaiPhone: true,
    isIntlPrimary: false,
    isSecondaryWhatsapp: Boolean(customer?.isSecondaryWhatsapp),
  };
}

/**
 * Returns a normalized location string for a Job without overwriting or injecting
 * a customer's CRM room number (since a job may be at a different hotel or have
 * its room number intentionally left blank).
 */
export function formatLocationWithRoom(
  location: string | null | undefined,
  _customer?: { roomNo?: string | null; secondaryAddress?: string | null } | null,
  _shopLocations?: Array<{ address?: string | null; name?: string | null }>
): string {
  if (!location || !location.trim() || location === "-") return location || "-";
  return location.trim();
}

/**
 * Returns customer's default address formatted with room number if present.
 */
export function formatCustomerFullAddress(
  customer?: { defaultAddress?: string | null; roomNo?: string | null; secondaryAddress?: string | null } | null
): string {
  if (!customer) return "";
  const base = customer.defaultAddress?.trim() || "";
  const room = customer.roomNo?.trim() || (customer.secondaryAddress ? customer.secondaryAddress.replace(/^Room\s*/i, '').trim() : "");

  if (!base && !room) return "";
  if (!base) return room.toLowerCase().startsWith("room") ? room : `Room ${room}`;
  if (!room) return base;

  // If base already contains room
  if (/\(Room\s*.*?\)/i.test(base) || /\b(room|ห้อง|#)\s*\w+/i.test(base)) {
    return base;
  }

  const cleanRoom = room.replace(/^Room\s*/i, '').trim();
  return cleanRoom ? `${base} (Room ${cleanRoom})` : base;
}

/**
 * Checks whether a payment date falls on today or yesterday (in Thailand timezone UTC+7).
 */
export function isPaidTodayOrYesterday(paidAt: Date | string | number | null | undefined): boolean {
  if (!paidAt) return false;
  const targetDate = new Date(paidAt);
  if (isNaN(targetDate.getTime())) return false;

  // Convert current time to Thailand timezone (UTC+7)
  const nowUtc = Date.now();
  const THAILAND_OFFSET_MS = 7 * 60 * 60 * 1000;
  const thTime = new Date(nowUtc + THAILAND_OFFSET_MS);

  // Start of yesterday in Thailand (00:00:00.000):
  const thYear = thTime.getUTCFullYear();
  const thMonth = thTime.getUTCMonth();
  const thDate = thTime.getUTCDate();

  // Midnight of yesterday in Thailand, converted back to UTC timestamp:
  const startOfYesterdayThUtc = Date.UTC(thYear, thMonth, thDate - 1, 0, 0, 0, 0) - THAILAND_OFFSET_MS;

  return targetDate.getTime() >= startOfYesterdayThUtc;
}

/**
 * Extracts the effective payment date from a Job object or adminNotesJson
 */
export function getJobPaymentDate(job: any): Date | null {
  if (!job) return null;
  if (job.shopPaidAt) return new Date(job.shopPaidAt);
  if (job.csoPaidAt) return new Date(job.csoPaidAt);
  if (job.adminNotesJson) {
    try {
      const parsed = parseAdminNotesCached(job.adminNotesJson);
      if (Array.isArray(parsed?.payments) && parsed.payments.length > 0) {
        const lastPay = parsed.payments[parsed.payments.length - 1];
        if (lastPay?.timestamp) return new Date(lastPay.timestamp);
      }
    } catch {}
  }
  if (job.completedAt) return new Date(job.completedAt);
  if (job.updatedAt) return new Date(job.updatedAt);
  if (job.createdAt) return new Date(job.createdAt);
  return null;
}

/**
 * Normalizes a phone number for duplicate detection and comparison.
 * Extracts digits only and standardizes Thailand country code (66 -> 0).
 */
export function normalizePhone(raw: string | null | undefined): string {
  if (!raw) return "";
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("660") && digits.length >= 11) {
    digits = "0" + digits.slice(3);
  } else if (digits.startsWith("66") && digits.length >= 10) {
    digits = "0" + digits.slice(2);
  }
  return digits;
}

/**
 * Universal search matcher for customers.
 * Supports:
 * - Customer Name & Nickname (case-insensitive, multi-word matching)
 * - Member ID (case-insensitive, stripped prefix '#' or spaces, alphanumeric matching)
 * - Phone & Secondary Phone & Address Contact Phone:
 *   - Direct substring match
 *   - Clean digits matching (ignores hyphens, spaces, parentheses, +)
 *   - Thai country-code normalization (+66 / 66 <-> 0, and handling malformed +66 0...)
 *   - International country-code normalization (e.g. domestic 0-prefixed <-> intl +41, +44, +1, +61, etc.)
 *   - Partial digit matching (e.g. last 4+ digits)
 * - Email and Line ID
 * - Company Name and Tax ID
 */
interface PrecomputedCustomerSearchProfile {
  key: string;
  name: string;
  nick: string;
  comp: string;
  combinedName: string;
  mId: string;
  mIdAlnum: string;
  tIdDigits: string;
  emailLower: string;
  lineLower: string;
  waLower: string;
  cleanWa: string;
  phoneLowers: string[];
  phoneVariantSets: string[][];
}

const customerSearchProfileCache = new WeakMap<object, PrecomputedCustomerSearchProfile>();

function getCustomerSearchProfile(customer: {
  id?: string | null;
  name?: string | null;
  nickName?: string | null;
  phone?: string | null;
  secondaryPhone?: string | null;
  memberId?: string | null;
  email?: string | null;
  lineId?: string | null;
  whatsappId?: string | null;
  companyName?: string | null;
  taxId?: string | null;
  addresses?: Array<{ contactPhone?: string | null }> | null;
}): PrecomputedCustomerSearchProfile {
  const key = `${customer.name || ""}|${customer.nickName || ""}|${customer.phone || ""}|${customer.secondaryPhone || ""}|${customer.memberId || ""}|${customer.email || ""}|${customer.lineId || ""}|${customer.whatsappId || ""}|${customer.companyName || ""}|${customer.taxId || ""}|${customer.addresses?.length || 0}`;
  const cached = customerSearchProfileCache.get(customer);
  if (cached && cached.key === key) {
    return cached;
  }

  const name = (customer.name || "").toLowerCase();
  const nick = (customer.nickName || "").toLowerCase();
  const comp = (customer.companyName || "").toLowerCase();
  const combinedName = `${name} ${nick} ${comp}`.trim();
  const mId = customer.memberId ? customer.memberId.trim().toLowerCase() : "";
  const mIdAlnum = mId ? mId.replace(/[^a-z0-9]/g, "") : "";
  const tIdDigits = customer.taxId ? customer.taxId.replace(/\D/g, "") : "";
  const emailLower = customer.email ? customer.email.toLowerCase() : "";
  const lineLower = customer.lineId ? customer.lineId.toLowerCase() : "";
  const waLower = customer.whatsappId ? customer.whatsappId.toLowerCase().trim() : "";
  const cleanWa = waLower ? waLower.replace(/^(@|wa:\s*)/i, "").trim() : "";

  const phonesToCheck: string[] = [];
  if (customer.phone) phonesToCheck.push(customer.phone);
  if (customer.secondaryPhone) phonesToCheck.push(customer.secondaryPhone);
  if (customer.addresses && Array.isArray(customer.addresses)) {
    for (const addr of customer.addresses) {
      if (addr.contactPhone) phonesToCheck.push(addr.contactPhone);
    }
  }

  const phoneLowers: string[] = [];
  const phoneVariantSets: string[][] = [];

  for (const rawPhone of phonesToCheck) {
    if (!rawPhone) continue;
    phoneLowers.push(rawPhone.toLowerCase().trim());
    const pDigits = rawPhone.replace(/\D/g, "");
    if (!pDigits || pDigits.length < 4) continue;

    const variants = new Set<string>();
    variants.add(pDigits);

    if (pDigits.startsWith("660") && pDigits.length >= 11) {
      variants.add("0" + pDigits.slice(3));
      variants.add("66" + pDigits.slice(3));
      variants.add(pDigits.slice(3));
    } else if (pDigits.startsWith("66") && pDigits.length >= 10) {
      variants.add("0" + pDigits.slice(2));
      variants.add(pDigits.slice(2));
    } else if (pDigits.startsWith("0") && pDigits.length >= 9) {
      variants.add("66" + pDigits.slice(1));
      variants.add(pDigits.slice(1));
    }

    if (pDigits.length >= 10 && !pDigits.startsWith("0")) {
      for (const ccLen of [1, 2, 3]) {
        if (pDigits.length > ccLen + 6) {
          const localPart = pDigits.slice(ccLen);
          variants.add(localPart);
          variants.add("0" + localPart);
        }
      }
    }
    phoneVariantSets.push(Array.from(variants));
  }

  const profile: PrecomputedCustomerSearchProfile = {
    key,
    name,
    nick,
    comp,
    combinedName,
    mId,
    mIdAlnum,
    tIdDigits,
    emailLower,
    lineLower,
    waLower,
    cleanWa,
    phoneLowers,
    phoneVariantSets,
  };
  customerSearchProfileCache.set(customer, profile);
  return profile;
}

export function matchCustomerSearch(
  customer: {
    id?: string | null;
    name?: string | null;
    nickName?: string | null;
    phone?: string | null;
    secondaryPhone?: string | null;
    memberId?: string | null;
    email?: string | null;
    lineId?: string | null;
    whatsappId?: string | null;
    companyName?: string | null;
    taxId?: string | null;
    addresses?: Array<{ contactPhone?: string | null }> | null;
  } | null | undefined,
  rawQuery: string | null | undefined
): boolean {
  if (!customer || !rawQuery) return false;
  const q = rawQuery.trim().toLowerCase();
  if (!q) return false;

  const p = getCustomerSearchProfile(customer);

  // 1. Name & Nickname match (direct or all-words match)
  if (p.name.includes(q) || (p.nick && p.nick.includes(q)) || (p.comp && p.comp.includes(q))) {
    return true;
  }

  if (q.includes(" ")) {
    const qWords = q.split(/\s+/).filter(Boolean);
    if (qWords.length > 1 && qWords.every(w => p.combinedName.includes(w))) {
      return true;
    }
  }

  // 2. Member ID match
  if (p.mId) {
    const cleanQ = q.startsWith("#") ? q.slice(1).trim() : q;
    if (p.mId.includes(q) || p.mId.includes(cleanQ)) {
      return true;
    }
    const cleanQAlnum = cleanQ.replace(/[^a-z0-9]/g, "");
    if (p.mIdAlnum && cleanQAlnum) {
      if (p.mIdAlnum.includes(cleanQAlnum)) return true;
      if (p.mIdAlnum.length >= 3 && cleanQAlnum.includes(p.mIdAlnum)) return true;
    }
  }

  const qDigits = q.replace(/\D/g, "");

  // 3. Tax ID match
  if (p.tIdDigits && qDigits && p.tIdDigits.includes(qDigits)) {
    return true;
  }

  // 4. Email, Line ID & WhatsApp ID match
  if (p.emailLower && p.emailLower.includes(q)) return true;
  if (p.lineLower && p.lineLower.includes(q)) return true;
  if (p.waLower) {
    const cleanQ = q.replace(/^(@|wa:\s*)/i, "").trim();
    if (p.waLower.includes(q) || (cleanQ && p.cleanWa.includes(cleanQ))) return true;
  }

  // 5. Phone Numbers Matching (Thai & International)
  for (let i = 0; i < p.phoneLowers.length; i++) {
    if (p.phoneLowers[i].includes(q)) return true;
  }

  if (qDigits) {
    const withoutZero = qDigits.startsWith("0") && qDigits.length >= 8 ? qDigits.slice(1) : "";
    for (let i = 0; i < p.phoneVariantSets.length; i++) {
      const variants = p.phoneVariantSets[i];
      for (let j = 0; j < variants.length; j++) {
        const variant = variants[j];
        if (qDigits.length < 3 ? variant.startsWith(qDigits) : variant.includes(qDigits)) {
          return true;
        }
        if (withoutZero && variant.includes(withoutZero)) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Resolves the commission billing zone ("BKK" or "PTY") from branch / area metadata.
 */
export function resolveCommissionZone(opts?: {
  area?: string | null;
  branchId?: string | null;
  branchName?: string | null;
}): "BKK" | "PTY" {
  const areaUpper = String(opts?.area || "").trim().toUpperCase();
  const branchIdClean = String(opts?.branchId || "").trim();
  const branchNameLower = String(opts?.branchName || "").trim().toLowerCase();
  if (
    areaUpper === "PTY" ||
    areaUpper === "PATTAYA" ||
    branchIdClean === "SHOP-MOLCJ2X8" ||
    branchNameLower.includes("pattaya")
  ) {
    return "PTY";
  }
  return "BKK";
}

/**
 * Gets rider commission rate per km (supports zone overrides riderCommissionPerKm_BKK / riderCommissionPerKm_PTY,
 * falling back to global riderCommissionPerKm or default 2 THB/km).
 */
export function getCommissionRate(
  settings?: Record<string, string> | null,
  opts?: { area?: string | null; branchId?: string | null; branchName?: string | null }
): number {
  const baseRaw = settings?.riderCommissionPerKm;
  const baseParsed = baseRaw !== undefined && baseRaw !== "" ? parseFloat(baseRaw) : NaN;
  const baseRate = !isNaN(baseParsed) && baseParsed >= 0 ? baseParsed : 2;

  if (opts && (opts.area || opts.branchId || opts.branchName)) {
    const zone = resolveCommissionZone(opts);
    const zoneRaw =
      zone === "PTY" ? settings?.riderCommissionPerKm_PTY : settings?.riderCommissionPerKm_BKK;
    if (zoneRaw !== undefined && zoneRaw !== "") {
      const zoneParsed = parseFloat(zoneRaw);
      if (!isNaN(zoneParsed) && zoneParsed >= 0) {
        return zoneParsed;
      }
    }
  }

  return baseRate;
}

/**
 * Calculates Rider Commission for Pickup and Delivery based on customer profile rules
 * and zone-specific base rates (BKK / PTY), preserving Corporate B2B contract overrides.
 */
export function calculateRiderCommission({
  customer,
  isPickup,
  pickupDist,
  isDelivery,
  deliveryDist,
  systemSettings,
  area,
  branchId,
  branchName,
  isVIP = false,
  isFreeDelivery = false,
  isRewash = false,
  noRiderCommission = false,
}: {
  customer?: any | null;
  isPickup: boolean;
  pickupDist: number;
  isDelivery: boolean;
  deliveryDist: number;
  systemSettings?: Record<string, string> | null;
  area?: string | null;
  branchId?: string | null;
  branchName?: string | null;
  isVIP?: boolean;
  isFreeDelivery?: boolean;
  isRewash?: boolean;
  noRiderCommission?: boolean;
}): {
  pickupCommission: number;
  deliveryCommission: number;
  isCorporateRule: boolean;
  ruleLabel: string;
} {
  // Explicit Rewash or No Rider Commission override takes top priority (even over Corporate B2B rules)
  if (isRewash || noRiderCommission) {
    return {
      pickupCommission: 0,
      deliveryCommission: 0,
      isCorporateRule: false,
      ruleLabel: isRewash ? "Rewash / Claim (฿0)" : "No Commission (฿0)",
    };
  }

  const hasZoneCtx = Boolean(area || branchId || branchName);
  const zoneTag = hasZoneCtx ? ` ${resolveCommissionZone({ area, branchId, branchName })}` : "";
  const zoneRate = getCommissionRate(systemSettings, hasZoneCtx ? { area, branchId, branchName } : undefined);

  const isCorp = Boolean(customer?.isCorporate || customer?.tier === "corporate");
  const commType = isCorp ? (customer?.corporateCommissionType || "default") : "default";

  // Corporate rules take precedence over Free Delivery and VIP
  if (isCorp) {
    // 1. None: No commission
    if (commType === "none") {
      return {
        pickupCommission: 0,
        deliveryCommission: 0,
        isCorporateRule: true,
        ruleLabel: "Corporate: No Comm (฿0)",
      };
    }

    // 2. Fixed: Flat rate per trip (preserved even if Free Delivery is active)
    if (commType === "fixed") {
      const pComm = isPickup ? Math.max(0, Number(customer?.corporatePickupCommission) || 0) : 0;
      const dComm = isDelivery ? Math.max(0, Number(customer?.corporateDeliveryCommission) || 0) : 0;
      return {
        pickupCommission: pComm,
        deliveryCommission: dComm,
        isCorporateRule: true,
        ruleLabel: `Corporate: Fixed (P:฿${pComm} / D:฿${dComm})`,
      };
    }

    // 3. Custom Rate per KM (preserved even if Free Delivery is active)
    if (commType === "custom_km") {
      const customRate = Math.max(0, Number(customer?.corporateCommissionRatePerKm) || zoneRate);
      const pComm = isPickup ? Math.max(0, Math.floor(pickupDist) * customRate) : 0;
      const dComm = isDelivery ? Math.max(0, Math.floor(deliveryDist) * customRate) : 0;
      return {
        pickupCommission: pComm,
        deliveryCommission: dComm,
        isCorporateRule: true,
        ruleLabel: `Corporate: ฿${customRate}/km`,
      };
    }

    // 4. Default for Corporate: Standard zone rate (preserved even if Free Delivery is active)
    const pComm = isPickup ? Math.max(0, Math.floor(pickupDist) * zoneRate) : 0;
    const dComm = isDelivery ? Math.max(0, Math.floor(deliveryDist) * zoneRate) : 0;
    return {
      pickupCommission: pComm,
      deliveryCommission: dComm,
      isCorporateRule: true,
      ruleLabel: `Corporate: Standard${zoneTag} (฿${zoneRate}/km)`,
    };
  }

  // Non-corporate customers: VIP or Free Delivery zeros out commission
  if (isVIP || isFreeDelivery) {
    return {
      pickupCommission: 0,
      deliveryCommission: 0,
      isCorporateRule: false,
      ruleLabel: isVIP ? "VIP (฿0)" : "Free Delivery (฿0)",
    };
  }

  // Standard non-corporate zone rate
  const pComm = isPickup ? Math.max(0, Math.floor(pickupDist) * zoneRate) : 0;
  const dComm = isDelivery ? Math.max(0, Math.floor(deliveryDist) * zoneRate) : 0;
  return {
    pickupCommission: pComm,
    deliveryCommission: dComm,
    isCorporateRule: false,
    ruleLabel: `Standard${zoneTag} (฿${zoneRate}/km)`,
  };
}

/**
 * Compares two phone strings to determine if they represent the same phone number.
 * Supports:
 * - Direct match (trimmed)
 * - Thai mobile & landline formats (08x, +66 8x, 668x, +66 08x, hyphens/spaces)
 * - International formats (+1, +44, +65, etc. with or without spaces/symbols)
 * - Domestic zero vs country code (e.g. +44 79... vs 079...)
 */
export function isSamePhoneNumber(phoneA: string | null | undefined, phoneB: string | null | undefined): boolean {
  if (!phoneA || !phoneB) return false;
  const pA = phoneA.trim();
  const pB = phoneB.trim();
  if (!pA || !pB) return false;

  // Direct exact match
  if (pA.toLowerCase() === pB.toLowerCase()) return true;

  // Both Thai
  const isThaiA = isThaiPhoneNumber(pA);
  const isThaiB = isThaiPhoneNumber(pB);
  if (isThaiA && isThaiB) {
    return normalizeThaiPhone(pA) === normalizeThaiPhone(pB);
  }

  // Normalized digits comparison (handles Thai +66 vs 0, and clean international digits)
  const normA = normalizePhone(pA);
  const normB = normalizePhone(pB);
  if (normA && normB && normA === normB) return true;

  const digitsA = pA.replace(/\D/g, "");
  const digitsB = pB.replace(/\D/g, "");
  if (!digitsA || !digitsB) return false;
  if (digitsA === digitsB) return true;

  // International country code handling (e.g. +44 7911123456 vs 07911123456 or 7911123456)
  const checkIntlPair = (intlDigits: string, nationalDigits: string) => {
    if (intlDigits.length < 9 || nationalDigits.length < 7) return false;
    for (const ccLen of [1, 2, 3, 4]) {
      if (intlDigits.length > ccLen + 6) {
        const localPart = intlDigits.slice(ccLen);
        if (localPart === nationalDigits) return true;
        if ("0" + localPart === nationalDigits) return true;
        if (nationalDigits.startsWith("0") && nationalDigits.slice(1) === localPart) return true;
      }
    }
    return false;
  };

  if (checkIntlPair(digitsA, digitsB)) return true;
  if (checkIntlPair(digitsB, digitsA)) return true;

  return false;
}

/**
 * Searches a list of customers to see if any customer already uses the given phone number(s).
 * Checks against both primary phone and secondary phone.
 */
export function findDuplicateCustomerByPhone({
  phone,
  secondaryPhone,
  customers,
  excludeCustomerId,
}: {
  phone?: string | null;
  secondaryPhone?: string | null;
  customers: { id: string; name?: string | null; phone?: string | null; secondaryPhone?: string | null; memberId?: string | null }[];
  excludeCustomerId?: string | null;
}): {
  customer: { id: string; name?: string | null; phone?: string | null; secondaryPhone?: string | null; memberId?: string | null };
  matchedOn: "primary" | "secondary";
  matchedPhone: string;
} | null {
  if (!customers || customers.length === 0) return null;

  const candidatePhones: { value: string; type: "primary" | "secondary" }[] = [];
  if (isValidPhoneNumber(phone)) {
    candidatePhones.push({ value: phone.trim(), type: "primary" });
  }
  if (isValidPhoneNumber(secondaryPhone)) {
    candidatePhones.push({ value: secondaryPhone.trim(), type: "secondary" });
  }

  if (candidatePhones.length === 0) return null;

  for (const c of customers) {
    if (excludeCustomerId && c.id === excludeCustomerId) continue;

    for (const cand of candidatePhones) {
      if (c.phone && isSamePhoneNumber(cand.value, c.phone)) {
        return { customer: c, matchedOn: cand.type, matchedPhone: c.phone };
      }
      if (c.secondaryPhone && isSamePhoneNumber(cand.value, c.secondaryPhone)) {
        return { customer: c, matchedOn: cand.type, matchedPhone: c.secondaryPhone };
      }
    }
  }

  return null;
}


/**
 * Formats the customer phone / contact line for INV (Proforma) and REC (Receipt):
 * 1. Primary phone (`customer.phone` if valid and not `-` / `--`)
 * 2. WhatsApp / Secondary phone (`customer.secondaryPhone` if valid and not `-` / `--`)
 * 3. Direct non-WA phone entered on the job (`jobPhone` if valid and not `-` / `--` / `WA:`)
 * 4. WhatsApp ID formatted as `WA: <WhatsApp ID>`
 * 5. Fallback `-` when nothing is found
 */
export function formatReceiptCustomerPhone(params: {
  jobPhone?: string | null;
  customer?: {
    phone?: string | null;
    secondaryPhone?: string | null;
    whatsappId?: string | null;
  } | null;
}): string {
  const isCleanVal = (v?: string | null): v is string => {
    if (!v) return false;
    const t = String(v).trim();
    return t.length > 0 && t !== "-" && t !== "--";
  };

  const rawJobPhone = isCleanVal(params.jobPhone) ? String(params.jobPhone).trim() : "";
  const isJobPhoneWa = rawJobPhone.toUpperCase().startsWith("WA:");

  const custPhone = isCleanVal(params.customer?.phone) ? String(params.customer!.phone).trim() : "";
  const custSecPhone = isCleanVal(params.customer?.secondaryPhone) ? String(params.customer!.secondaryPhone).trim() : "";
  const custWaId = isCleanVal(params.customer?.whatsappId) ? String(params.customer!.whatsappId).trim() : "";

  // 1. Primary phone from CRM
  if (custPhone && !custPhone.toUpperCase().startsWith("WA:")) {
    return custPhone;
  }

  // 2. Secondary / WhatsApp phone from CRM
  if (custSecPhone && !custSecPhone.toUpperCase().startsWith("WA:")) {
    return custSecPhone;
  }

  // 3. Phone directly entered on job (e.g., Walk-In or manual phone override)
  if (rawJobPhone && !isJobPhoneWa) {
    return rawJobPhone;
  }

  // 4. WhatsApp ID -> "WA: <WhatsApp ID>"
  if (custWaId) {
    const cleanWa = custWaId.replace(/^WA:\s*/i, "").trim();
    if (cleanWa && cleanWa !== "-" && cleanWa !== "--") {
      return `WA: ${cleanWa}`;
    }
  }
  if (rawJobPhone && isJobPhoneWa) {
    const cleanWa = rawJobPhone.replace(/^WA:\s*/i, "").trim();
    if (cleanWa && cleanWa !== "-" && cleanWa !== "--") {
      return `WA: ${cleanWa}`;
    }
  }

  // 5. Fallback
  return "-";
}

/**
 * Checks whether Express surcharge (+50% / +100%) is already baked into the unit
 * prices of a job's items (e.g. synced NoName Laundry Next-Day / Same-Day orders
 * with `NNL-*-NEXT` / `NNL-*-SAME` SKUs, `brand === 'noname_laundry'`, or explicit
 * `adminNotesJson.expressPriceIncluded === true`). When true, Express tags in
 * `Job.remark` stay intact for dispatch/badges, while extra % surcharge is 0.
 */
export function isExpressIncludedInItemPrice(input?: {
  brand?: string | null;
  items?: Array<{ id?: string | null; serviceId?: string | null } | null> | null;
  itemsJson?: string | null;
  adminNotesJson?: string | null;
} | null): boolean {
  if (!input) return false;

  if (String(input.brand || "").trim().toLowerCase() === "noname_laundry") {
    return true;
  }

  if (input.adminNotesJson) {
    try {
      const notes =
        typeof input.adminNotesJson === "string"
          ? JSON.parse(input.adminNotesJson)
          : input.adminNotesJson;
      if (notes && typeof notes === "object" && !Array.isArray(notes) && notes.expressPriceIncluded === true) {
        return true;
      }
    } catch {}
  }

  let itemList: Array<{ id?: string | null; serviceId?: string | null } | null> = Array.isArray(input.items)
    ? input.items
    : [];
  if (itemList.length === 0 && input.itemsJson) {
    try {
      const parsed = JSON.parse(input.itemsJson);
      if (Array.isArray(parsed)) itemList = parsed;
    } catch {}
  }

  return itemList.some((item) => {
    if (!item) return false;
    const sid = String(item.serviceId || item.id || "").trim();
    return /^NNL-.*-(NEXT|SAME)$/i.test(sid);
  });
}

const EXPRESS_EXCLUDED_SERVICE_IDS = new Set([
  "OTH-HAN-003", // HANGERS
  "OTH-LBA-004", // LAUNDRY BAG
]);

/**
 * Returns true for non-processing add-on items that must NOT be multiplied
 * by Express surcharges (+50% / +100% / custom Express %): HANGERS and LAUNDRY BAG.
 * Explicitly does NOT match laundry services such as WASH/IRON/HANGER (KIL-WIH-003).
 */
export function isExpressExcludedItem(item?: {
  id?: string | null;
  serviceId?: string | null;
  name?: string | null;
  nameEn?: string | null;
} | null): boolean {
  if (!item) return false;

  const idUpper = String(item.serviceId || item.id || "").trim().toUpperCase();
  if (idUpper && EXPRESS_EXCLUDED_SERVICE_IDS.has(idUpper)) {
    return true;
  }

  const names = [item.name, item.nameEn];
  for (const rawName of names) {
    const n = String(rawName || "").trim().toUpperCase();
    if (!n) continue;
    if (/^HANGERS?(\s*\(.*\))?$/.test(n) || /^LAUNDRY\s+BAGS?(\s*\(.*\))?$/.test(n)) {
      return true;
    }
  }

  return false;
}

/**
 * Computes the item subtotal eligible for Express surcharge calculation,
 * excluding delivery fee line items and Express-exempt add-ons (HANGERS, LAUNDRY BAG).
 */
export function computeExpressEligibleSubtotal(
  items?: Array<{
    id?: string | null;
    serviceId?: string | null;
    name?: string | null;
    nameEn?: string | null;
    price?: number | null;
    quantity?: number | null;
  } | null> | null
): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  return items.reduce((sum, item) => {
    if (!item) return sum;
    const rawId = String(item.serviceId || item.id || "").trim().toLowerCase();
    if (rawId === "delivery-pickup-service-item" || rawId === "delivery-only-service-item") {
      return sum;
    }
    if (isExpressExcludedItem(item)) {
      return sum;
    }
    return sum + safeCeil((Number(item.price) || 0) * (Number(item.quantity) || 0));
  }, 0);
}
