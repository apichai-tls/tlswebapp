import {
  format,
  subDays,
  addDays,
  startOfDay,
  eachDayOfInterval,
  getDay,
} from "date-fns";

export interface ForecastJobInput {
  id: string;
  createdAt: string | Date;
  shopPaidAt?: string | Date | null;
  branchId?: string | null;
  totalAmount?: number | null;
  fee?: number | null;
  discount?: number | null;
  status?: string | null;
  isShopPaid?: boolean | null;
  isPaid?: boolean | null;
  remark?: string | null;
  paymentChannel?: string | null;
  paymentMethod?: string | null;
  customerId?: string | null;
  customerPhone?: string | null;
  itemsJson?: string | null;
  adminNotesJson?: string | null;
}

export interface ForecastTopUpInput {
  id: string;
  createdAt: string | Date;
  amount: number;
  bonusAmount?: number | null;
  branchId?: string | null;
  paymentChannel?: string | null;
  customerId?: string | null;
}

export interface ForecastBranchInput {
  id: string;
  name: string;
}

export interface ForecastServiceInput {
  id: string;
  name: string;
  nameEn?: string | null;
  category?: string | null;
}

export interface ForecastCustomerSets {
  corporateIds: Set<string>;
  corporatePhones: Set<string>;
}

export type ForecastSegment = "all" | "retail" | "corporate";
export type ForecastHorizon = 7 | 30 | 90;

export interface DailySeriesPoint {
  date: string; // yyyy-MM-dd
  label: string; // e.g. "Nov 28"
  dayOfWeek: number; // 0=Sun..6=Sat
  dayName: string;
  isForecast: boolean;
  // Actual Sales Income = retailPosSales + corporateSales + topUps + transportFees
  actualSalesIncome: number;
  retailPosSales: number;
  corporateSales: number;
  topUps: number;
  transportFees: number;
  // Legacy / operational metrics
  netSales: number;
  grossSales: number;
  orders: number;
  walletDeductions: number;
  cashInflow: number;
  // Forecast-specific fields
  lowerBound?: number;
  upperBound?: number;
  dowIndex?: number;
}

export interface IncomeStreamForecastRow {
  key: "retail_pos" | "corporate_sales" | "member_topup" | "transport_fee";
  label: string;
  subtitle: string;
  historical30d: number;
  prev30d: number;
  growthRatePct: number;
  dailyAvg: number;
  projected: number;
  sharePct: number;
}

export interface BranchForecastRow {
  branchId: string;
  branchName: string;
  historical30dSales: number;
  historical30dOrders: number;
  dailyAvgSales: number;
  growthRatePct: number;
  projectedSales: number;
  projectedOrders: number;
  sharePct: number;
}

export interface SegmentForecastRow {
  segment: "retail" | "corporate";
  label: string;
  historical30dSales: number;
  historical30dOrders: number;
  aov: number;
  growthRatePct: number;
  projectedSales: number;
  projectedOrders: number;
  sharePct: number;
}

export interface CategoryForecastRow {
  category: string;
  historical30dSales: number;
  historical30dQty: number;
  projectedSales: number;
  projectedQty: number;
  sharePct: number;
}

export interface TopItemForecastRow {
  itemName: string;
  category: string;
  historical30dQty: number;
  historical30dSales: number;
  projectedQty: number;
  projectedSales: number;
}

export interface PaymentChannelForecastRow {
  channel: string;
  isWalletDeduction: boolean;
  historical30dAmount: number;
  projectedAmount: number;
  sharePct: number;
}

export interface ForecastAnomaly {
  date: string;
  label: string;
  actualSales: number;
  expectedSales: number;
  deviationPct: number;
  direction: "spike" | "drop";
  orders: number;
}

export interface DowSeasonalityItem {
  dayOfWeek: number;
  dayName: string;
  shortName: string;
  index: number; // 1.0 = average
  avgSales: number;
  avgOrders: number;
}

export interface SalesForecastResult {
  generatedAt: string;
  horizonDays: ForecastHorizon;
  branchId: string;
  segment: ForecastSegment;
  historyDaysUsed: number;
  kpis: {
    // Primary headline: Actual Sales Income = Retail POS + Corporate Sales + Member Top Up + Transport Fees
    projectedActualIncome: number;
    projectedActualIncomeLower: number;
    projectedActualIncomeUpper: number;
    projectedRetailPosSales: number;
    projectedCorporateSales: number;
    projectedTopUps: number;
    projectedTransportFees: number;
    // Aliases / supporting KPIs
    projectedSales: number;
    projectedSalesLower: number;
    projectedSalesUpper: number;
    projectedOrders: number;
    projectedAov: number;
    projectedCashInflow: number;
    projectedWalletDeductions: number;
    previousEquivalentSales: number;
    projectedGrowthPct: number;
    historical30dSales: number;
    historical30dOrders: number;
    momGrowthPct: number | null;
    yoyGrowthPct: number | null;
    dailyRunRate: number;
  };
  incomeStreams: IncomeStreamForecastRow[];
  accuracy: {
    mapePct: number | null;
    confidenceGrade: "High" | "Medium" | "Low";
    backtestDays: number;
    dataPoints: number;
  };
  series: DailySeriesPoint[]; // Last 30 historical days + horizon forecast days
  dowSeasonality: DowSeasonalityItem[];
  branches: BranchForecastRow[];
  segments: SegmentForecastRow[];
  categories: CategoryForecastRow[];
  topItems: TopItemForecastRow[];
  cashflowChannels: PaymentChannelForecastRow[];
  anomalies: ForecastAnomaly[];
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function normalizePhoneTail(phone?: string | null): string {
  const clean = (phone || "").replace(/\D/g, "");
  return clean.length >= 8 ? clean.slice(-9) : "";
}

export function normalizePaymentChannel(name?: string | null): string {
  if (!name || !name.trim()) return "Unspecified";
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();

  // 1. Cash
  if (lower === "cash" || lower === "cash / cod" || lower === "cash/cod" || lower === "cod" || lower.includes("เงินสด")) {
    return "Cash / COD";
  }
  // 2. HQ/Credit (must precede Deduct/Credit/Member)
  if (lower.includes("hq/credit") || lower === "hq credit") {
    return "HQ/Credit";
  }
  // 3. Deduct Member (Member Wallet only)
  if (
    lower.includes("deduct") ||
    lower.includes("package") ||
    lower.includes("member credit") ||
    lower === "wallet" ||
    lower === "member_wallet" ||
    lower === "credit" ||
    lower.includes("member")
  ) {
    return "Deduct Member";
  }
  // 4. KBank Gateway (must precede generic gateway)
  if ((lower.includes("kbank") && (lower.includes("gateway") || lower.includes("credit"))) || lower.includes("kbank gateway")) {
    return "KBank Gateway";
  }
  // 5. Beam Gateway (must precede PromptPay/QR — captures "Gateway", "BEAM Gateway", "Beam Checkout (Thai PromptPay QR)")
  if (lower.includes("beam") || lower.includes("gateway")) {
    return "Beam Gateway";
  }
  // 6. EDC QR Code (must precede generic EDC and generic QR)
  if (lower.includes("edc") && (lower.includes("qr") || lower.includes("promptpay"))) {
    return "EDC QR Code";
  }
  // 7. EDC Credit Card
  if (
    lower.includes("edc") ||
    lower.includes("credit card") ||
    lower.includes("credit/debit") ||
    lower === "credit_card" ||
    lower === "card" ||
    lower === "debit" ||
    lower === "บัตรเครดิต"
  ) {
    return "EDC Credit Card";
  }
  // 8. PromptPay (includes Top-Up "QR Code" & "QR CODE-KBANK")
  if (
    lower === "promptpay" ||
    lower === "prompt pay" ||
    lower.includes("promptpay") ||
    lower.includes("พร้อมเพย์") ||
    lower.includes("qr")
  ) {
    return "PromptPay";
  }
  // 9. Wise
  if (lower === "wise" || lower.includes("wise") || lower.includes("transferwise")) {
    return "Wise";
  }
  // 10. Transfer (includes legacy "TRANSER-KBANK" typo)
  if (lower.includes("transfer") || lower.includes("transer") || lower === "โอน" || lower === "โอนเงิน") {
    return "Transfer";
  }
  return trimmed;
}

function resolveJobPaymentChannel(job: ForecastJobInput): string {
  if (job.adminNotesJson) {
    try {
      const parsed = JSON.parse(job.adminNotesJson);
      if (Array.isArray(parsed?.payments) && parsed.payments.length > 0) {
        const latest = parsed.payments[parsed.payments.length - 1];
        if (latest?.channel) return normalizePaymentChannel(latest.channel);
        if (latest?.method) return normalizePaymentChannel(latest.method);
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return normalizePaymentChannel(job.paymentChannel || job.paymentMethod);
}

function isTopUpJobRecord(job: ForecastJobInput): boolean {
  if (job.status === "topup" || String(job.id).toUpperCase().startsWith("TU-")) {
    return true;
  }
  if (job.itemsJson) {
    try {
      const parsed = JSON.parse(job.itemsJson);
      if (
        Array.isArray(parsed) &&
        parsed.length > 0 &&
        parsed.every(
          (it: any) =>
            String(it?.category || "").toUpperCase() === "PACKAGE" ||
            it?.serviceId === "topup-member-item" ||
            it?.id === "topup-member-item"
        )
      ) {
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

function buildServiceCategoryLookup(services: ForecastServiceInput[]) {
  const idMap = new Map<string, string>();
  const nameMap = new Map<string, string>();
  for (const s of services) {
    let cat = (s.category || "").trim().toUpperCase();
    if (cat === "PACKAGE" || cat === "TOPUP" || cat === "TOP UP") cat = "TOP UP";
    if (s.id && cat) idMap.set(s.id.toLowerCase(), cat);
    if (s.name && cat) nameMap.set(s.name.trim().toLowerCase(), cat);
    if (s.nameEn && cat) nameMap.set(s.nameEn.trim().toLowerCase(), cat);
  }
  return { idMap, nameMap };
}

function resolveItemCategory(
  item: any,
  lookup: { idMap: Map<string, string>; nameMap: Map<string, string> }
): string {
  const sid = String(item?.serviceId || item?.id || "").toLowerCase();
  if (sid && lookup.idMap.has(sid)) return lookup.idMap.get(sid)!;

  const name = String(item?.name || item?.nameEn || "").trim().toLowerCase();
  if (name && lookup.nameMap.has(name)) return lookup.nameMap.get(name)!;

  const upperSid = sid.toUpperCase();
  if (upperSid.startsWith("DRY-")) return "DRY CLEAN";
  if (upperSid.startsWith("IRO-")) return "IRON";
  if (upperSid.startsWith("KIL-")) return "KILO";
  if (upperSid.startsWith("LIN-")) return "LINENS";
  if (upperSid.startsWith("PCS-")) return "PCS";
  if (upperSid.startsWith("SHO-")) return "SHOES";
  if (upperSid.startsWith("PKG-") || upperSid.startsWith("PAC-")) return "TOP UP";

  if (name.includes("ซักพับ") || name.includes("wash/fold") || name.includes("kilo")) return "KILO";
  if (name.includes("ซักรีด") || name.includes("รีด") || name.includes("iron")) return "IRON";
  if (name.includes("dry clean") || name.includes("ซักแห้ง")) return "DRY CLEAN";
  if (name.includes("ผ้าม่าน") || name.includes("curtain") || name.includes("bed") || name.includes("linen")) {
    return "LINENS";
  }
  if (name.includes("รองเท้า") || name.includes("shoe")) return "SHOES";
  if (name.includes("package") || name.includes("top up") || name.includes("topup")) return "TOP UP";

  return "OTHERS";
}

function isCorporateJob(job: ForecastJobInput, customerSets: ForecastCustomerSets): boolean {
  if (job.customerId && customerSets.corporateIds.has(job.customerId)) return true;
  const tail = normalizePhoneTail(job.customerPhone);
  if (tail && customerSets.corporatePhones.has(tail)) return true;
  return false;
}

/**
 * Fits a weighted linear regression y = a + b * x on deseasonalized values.
 * Recent observations (last 30 days) receive 2x weight so recent momentum is captured
 * while older data stabilizes the baseline.
 */
function fitWeightedLinearTrend(values: number[]): { intercept: number; slope: number } {
  const n = values.length;
  if (n === 0) return { intercept: 0, slope: 0 };
  if (n === 1) return { intercept: Math.max(0, values[0]), slope: 0 };

  let sumW = 0;
  let sumWX = 0;
  let sumWY = 0;
  let sumWXX = 0;
  let sumWXY = 0;

  for (let i = 0; i < n; i++) {
    const w = i >= n - 30 ? 2.0 : 1.0;
    const x = i;
    const y = Math.max(0, values[i]);
    sumW += w;
    sumWX += w * x;
    sumWY += w * y;
    sumWXX += w * x * x;
    sumWXY += w * x * y;
  }

  const denom = sumW * sumWXX - sumWX * sumWX;
  if (Math.abs(denom) < 1e-9) {
    return { intercept: sumWY / Math.max(1, sumW), slope: 0 };
  }

  const slope = (sumW * sumWXY - sumWX * sumWY) / denom;
  const intercept = (sumWY - slope * sumWX) / sumW;

  // Clamp daily slope to realistic bounds (±1.5% of mean per day) so sparse data cannot explode
  const meanY = sumWY / Math.max(1, sumW);
  const maxSlope = Math.max(50, meanY * 0.015);
  const clampedSlope = Math.max(-maxSlope, Math.min(maxSlope, slope));

  return { intercept, slope: clampedSlope };
}

/**
 * Core statistical forecast projection for a daily metric series.
 */
function forecastDailySeries(
  historicalValues: number[],
  historicalDates: Date[],
  horizonDays: number
): {
  dowIndices: number[];
  predictions: Array<{ value: number; lower: number; upper: number; dowIndex: number }>;
  residualStd: number;
  expectedHistorical: number[];
} {
  const n = historicalValues.length;
  const overallMean = n > 0 ? historicalValues.reduce((s, v) => s + v, 0) / n : 0;

  // 1. Day-of-week seasonal indices
  const dowSums = new Array(7).fill(0);
  const dowCounts = new Array(7).fill(0);
  for (let i = 0; i < n; i++) {
    const dow = getDay(historicalDates[i]);
    dowSums[dow] += Math.max(0, historicalValues[i]);
    dowCounts[dow] += 1;
  }

  const rawDowIndices = dowSums.map((sum, dow) => {
    if (dowCounts[dow] === 0 || overallMean <= 0) return 1.0;
    const avg = sum / dowCounts[dow];
    const weight = Math.min(1, dowCounts[dow] / 6);
    const ratio = avg / overallMean;
    const shrunk = 1 + (ratio - 1) * weight;
    return Math.max(0.55, Math.min(1.65, shrunk));
  });

  const indexMean = rawDowIndices.reduce((s, v) => s + v, 0) / 7 || 1;
  const dowIndices = rawDowIndices.map((v) => v / indexMean);

  // 2. Deseasonalize & fit weighted trend
  const deseasonalized = historicalValues.map((v, i) => {
    const idx = dowIndices[getDay(historicalDates[i])] || 1;
    return Math.max(0, v) / idx;
  });

  const { intercept, slope } = fitWeightedLinearTrend(deseasonalized);

  // 3. Compute historical expected values and residual std dev
  const expectedHistorical: number[] = [];
  const residuals: number[] = [];
  for (let i = 0; i < n; i++) {
    const idx = dowIndices[getDay(historicalDates[i])] || 1;
    const trendVal = Math.max(0, intercept + slope * i);
    const expected = trendVal * idx;
    expectedHistorical.push(expected);
    residuals.push(historicalValues[i] - expected);
  }

  const variance =
    residuals.length > 2
      ? residuals.reduce((s, r) => s + r * r, 0) / (residuals.length - 1)
      : 0;
  const residualStd = Math.sqrt(Math.max(0, variance));

  // 4. Project forward with damped trend (phi = 0.96 per day so long horizons stabilize)
  const lastDate = historicalDates[n - 1] || startOfDay(new Date());
  const baseLevel = Math.max(0, intercept + slope * Math.max(0, n - 1));
  const phi = 0.96;

  const predictions: Array<{ value: number; lower: number; upper: number; dowIndex: number }> = [];
  let dampedCumulativeSlope = 0;

  for (let h = 1; h <= horizonDays; h++) {
    dampedCumulativeSlope += slope * Math.pow(phi, h);
    const forecastDate = addDays(lastDate, h);
    const dow = getDay(forecastDate);
    const dowIdx = dowIndices[dow] || 1;

    const trendLevel = Math.max(0, baseLevel + dampedCumulativeSlope);
    const predicted = Math.max(0, trendLevel * dowIdx);

    const margin = 1.28 * residualStd * Math.sqrt(1 + h / 30);
    const lower = Math.max(0, predicted - margin);
    const upper = Math.max(predicted, predicted + margin);

    predictions.push({
      value: round2(predicted),
      lower: round2(lower),
      upper: round2(upper),
      dowIndex: round2(dowIdx),
    });
  }

  return { dowIndices, predictions, residualStd, expectedHistorical };
}

export function buildSalesForecast(params: {
  jobs: ForecastJobInput[];
  topUps: ForecastTopUpInput[];
  branches: ForecastBranchInput[];
  services: ForecastServiceInput[];
  customerSets: ForecastCustomerSets;
  horizonDays: ForecastHorizon;
  branchId?: string;
  segment?: ForecastSegment;
  yoyReferenceSales?: number | null;
  now?: Date;
}): SalesForecastResult {
  const {
    jobs,
    topUps,
    branches,
    services,
    customerSets,
    horizonDays,
    branchId = "all",
    segment = "all",
    yoyReferenceSales = null,
    now = new Date(),
  } = params;

  const today = startOfDay(now);
  const trainEnd = subDays(today, 1);
  const trainStart = subDays(trainEnd, 119); // 120 full days
  const allTrainDates = eachDayOfInterval({ start: trainStart, end: trainEnd });
  const dateKeyToIndex = new Map<string, number>();
  allTrainDates.forEach((d, idx) => {
    dateKeyToIndex.set(format(d, "yyyy-MM-dd"), idx);
  });

  const nDays = allTrainDates.length;
  // Four pillars of Actual Sales Income:
  // 1. Retail Sales (POS) — B2C laundry/service sales excluding transport fee & top-up jobs
  // 2. Corporate Sales — B2B corporate laundry/service sales excluding transport fee & top-up jobs
  // 3. Member Top Up / New Members — wallet top-ups & member packages
  // 4. Transport Fees — delivery & pickup fees
  const dailyRetailPos = new Array<number>(nDays).fill(0);
  const dailyCorporateSales = new Array<number>(nDays).fill(0);
  const dailyTopUps = new Array<number>(nDays).fill(0);
  const dailyTransportFees = new Array<number>(nDays).fill(0);
  const dailyActualIncome = new Array<number>(nDays).fill(0);

  const dailyGrossSales = new Array<number>(nDays).fill(0);
  const dailyOrders = new Array<number>(nDays).fill(0);
  const dailyWalletDeductions = new Array<number>(nDays).fill(0);

  const last30StartIdx = Math.max(0, nDays - 30);
  const prev30StartIdx = Math.max(0, nDays - 60);

  const branchNameMap = new Map<string, string>();
  branches.forEach((b) => branchNameMap.set(b.id, b.name));

  const branchStats = new Map<
    string,
    { last30Sales: number; prev30Sales: number; last30Orders: number }
  >();
  branches.forEach((b) => {
    branchStats.set(b.id, { last30Sales: 0, prev30Sales: 0, last30Orders: 0 });
  });

  const segStats = {
    retail: { last30Sales: 0, prev30Sales: 0, last30Orders: 0 },
    corporate: { last30Sales: 0, prev30Sales: 0, last30Orders: 0 },
  };

  const serviceLookup = buildServiceCategoryLookup(services);
  const categoryStats = new Map<string, { sales: number; qty: number }>();
  const itemStats = new Map<string, { name: string; category: string; sales: number; qty: number }>();
  const channelStats = new Map<string, { amount: number; isWalletDeduction: boolean }>();

  for (const job of jobs) {
    const rawDate = job.shopPaidAt || job.createdAt;
    if (!rawDate) continue;

    const isCancel = job.status === "cancel";
    const isRefund =
      isCancel &&
      (Boolean(job.isShopPaid) ||
        Boolean(job.remark && job.remark.toLowerCase().includes("refund")));

    if (isCancel && !isRefund) continue;
    if (!isRefund && !job.isShopPaid && !job.isPaid) continue;

    const jobDate = startOfDay(new Date(rawDate));
    const key = format(jobDate, "yyyy-MM-dd");
    const idx = dateKeyToIndex.get(key);
    if (idx === undefined) continue;

    const total = Math.max(0, Number(job.totalAmount) || 0);
    const rawFee = Math.max(0, Number(job.fee) || 0);
    const discount = Math.max(0, Number(job.discount) || 0);
    const isTopUp = isTopUpJobRecord(job);
    const corp = isCorporateJob(job, customerSets);
    const jobSeg: "retail" | "corporate" = corp ? "corporate" : "retail";

    // Decompose into the 4 Actual Sales Income pillars without double-counting:
    // - Top-Up / New Member job -> Member Top Up
    // - Corporate non-topup job -> Corporate Sales (total - fee) + Transport Fees (fee)
    // - Retail non-topup job -> Retail Sales (POS) (total - fee) + Transport Fees (fee)
    let retailDelta = 0;
    let corporateDelta = 0;
    let topUpDelta = 0;
    let transportDelta = 0;

    if (isRefund) {
      if (isTopUp) {
        topUpDelta = -total;
      } else {
        const feePart = Math.min(total, rawFee);
        transportDelta = -feePart;
        const servicePart = -(total - feePart);
        if (corp) corporateDelta = servicePart;
        else retailDelta = servicePart;
      }
    } else if (isTopUp) {
      topUpDelta = total;
    } else {
      transportDelta = rawFee;
      const servicePart = total >= rawFee ? total - rawFee : total;
      if (corp) corporateDelta = servicePart;
      else retailDelta = servicePart;
    }

    const incomeDelta = retailDelta + corporateDelta + topUpDelta + transportDelta;
    const grossDelta = isRefund ? 0 : Math.max(incomeDelta, total + discount);
    const orderDelta = isRefund ? 0 : 1;

    const jBranchId = job.branchId || "unassigned";

    // Segment stats (filtered by branchId)
    if (branchId === "all" || jBranchId === branchId) {
      if (idx >= last30StartIdx) {
        segStats[jobSeg].last30Sales += incomeDelta;
        segStats[jobSeg].last30Orders += orderDelta;
      } else if (idx >= prev30StartIdx) {
        segStats[jobSeg].prev30Sales += incomeDelta;
      }
    }

    // Branch stats (filtered by segment)
    if (segment === "all" || segment === jobSeg) {
      if (!branchStats.has(jBranchId)) {
        branchStats.set(jBranchId, { last30Sales: 0, prev30Sales: 0, last30Orders: 0 });
      }
      const bs = branchStats.get(jBranchId)!;
      if (idx >= last30StartIdx) {
        bs.last30Sales += incomeDelta;
        bs.last30Orders += orderDelta;
      } else if (idx >= prev30StartIdx) {
        bs.prev30Sales += incomeDelta;
      }
    }

    // Apply both branch and segment filters for main series
    if (branchId !== "all" && jBranchId !== branchId) continue;
    if (segment !== "all" && segment !== jobSeg) continue;

    dailyRetailPos[idx] = Math.max(0, dailyRetailPos[idx] + retailDelta);
    dailyCorporateSales[idx] = Math.max(0, dailyCorporateSales[idx] + corporateDelta);
    dailyTopUps[idx] = Math.max(0, dailyTopUps[idx] + topUpDelta);
    dailyTransportFees[idx] = Math.max(0, dailyTransportFees[idx] + transportDelta);
    dailyActualIncome[idx] = Math.max(
      0,
      dailyRetailPos[idx] + dailyCorporateSales[idx] + dailyTopUps[idx] + dailyTransportFees[idx]
    );
    dailyGrossSales[idx] = Math.max(0, dailyGrossSales[idx] + grossDelta);
    dailyOrders[idx] = Math.max(0, dailyOrders[idx] + orderDelta);

    const channel = resolveJobPaymentChannel(job);
    const isWalletDeduct = channel === "Deduct Member";
    if (isWalletDeduct && !isRefund && !isTopUp) {
      dailyWalletDeductions[idx] += total;
    }

    // Last 30 days breakdowns
    if (idx >= last30StartIdx && !isRefund) {
      const chAmt = incomeDelta > 0 ? incomeDelta : total;
      const existingCh = channelStats.get(channel) || {
        amount: 0,
        isWalletDeduction: isWalletDeduct,
      };
      existingCh.amount += chAmt;
      channelStats.set(channel, existingCh);

      if (transportDelta > 0) {
        const tRow = categoryStats.get("TRANSPORT FEE") || { sales: 0, qty: 0 };
        tRow.sales += transportDelta;
        tRow.qty += 1;
        categoryStats.set("TRANSPORT FEE", tRow);
      }

      if (job.itemsJson) {
        try {
          const parsedItems = JSON.parse(job.itemsJson);
          if (Array.isArray(parsedItems)) {
            for (const item of parsedItems) {
              const qty = Math.max(0, Number(item?.quantity ?? item?.qty ?? 1) || 1);
              const price = Math.max(0, Number(item?.price ?? item?.unitPrice ?? 0) || 0);
              const lineTotal = Math.max(0, Number(item?.total ?? price * qty) || 0);
              const cat = resolveItemCategory(item, serviceLookup);
              const itemName = String(item?.name || item?.nameEn || "Unnamed Item").trim();

              const cRow = categoryStats.get(cat) || { sales: 0, qty: 0 };
              cRow.sales += lineTotal;
              cRow.qty += qty;
              categoryStats.set(cat, cRow);

              const itemKey = `${cat}::${itemName.toLowerCase()}`;
              const iRow = itemStats.get(itemKey) || {
                name: itemName,
                category: cat,
                sales: 0,
                qty: 0,
              };
              iRow.sales += lineTotal;
              iRow.qty += qty;
              itemStats.set(itemKey, iRow);
            }
          }
        } catch {
          // ignore malformed itemsJson
        }
      }
    }
  }

  // Process Member Top-Ups / New Member Transactions
  for (const tu of topUps) {
    if (!tu.createdAt) continue;
    const tuDate = startOfDay(new Date(tu.createdAt));
    const key = format(tuDate, "yyyy-MM-dd");
    const idx = dateKeyToIndex.get(key);
    if (idx === undefined) continue;

    const amt = Math.max(0, Number(tu.amount) || 0);
    if (amt <= 0) continue;

    const isCorp = Boolean(tu.customerId && customerSets.corporateIds.has(tu.customerId));
    const tuSeg: "retail" | "corporate" = isCorp ? "corporate" : "retail";
    const tuBranchId = tu.branchId || "unassigned";

    // Include top-ups in branch & segment actual sales income
    if (branchId === "all" || tuBranchId === branchId) {
      if (idx >= last30StartIdx) {
        segStats[tuSeg].last30Sales += amt;
      } else if (idx >= prev30StartIdx) {
        segStats[tuSeg].prev30Sales += amt;
      }
    }

    if (segment === "all" || segment === tuSeg) {
      if (!branchStats.has(tuBranchId)) {
        branchStats.set(tuBranchId, { last30Sales: 0, prev30Sales: 0, last30Orders: 0 });
      }
      const bs = branchStats.get(tuBranchId)!;
      if (idx >= last30StartIdx) {
        bs.last30Sales += amt;
      } else if (idx >= prev30StartIdx) {
        bs.prev30Sales += amt;
      }
    }

    if (branchId !== "all" && tuBranchId !== branchId) continue;
    if (segment !== "all" && segment !== tuSeg) continue;

    dailyTopUps[idx] += amt;
    dailyActualIncome[idx] = Math.max(
      0,
      dailyRetailPos[idx] + dailyCorporateSales[idx] + dailyTopUps[idx] + dailyTransportFees[idx]
    );

    if (idx >= last30StartIdx) {
      const cRow = categoryStats.get("TOP UP") || { sales: 0, qty: 0 };
      cRow.sales += amt;
      cRow.qty += 1;
      categoryStats.set("TOP UP", cRow);

      const ch = normalizePaymentChannel(tu.paymentChannel || "PromptPay");
      const existingCh = channelStats.get(ch) || { amount: 0, isWalletDeduction: false };
      existingCh.amount += amt;
      channelStats.set(ch, existingCh);
    }
  }

  // Trim leading empty days so brand-new branches don't dilute averages with zeros
  let firstActiveIdx = dailyActualIncome.findIndex((v) => v > 0);
  if (firstActiveIdx < 0) firstActiveIdx = Math.max(0, nDays - 30);
  firstActiveIdx = Math.min(firstActiveIdx, Math.max(0, nDays - 14));

  const trimmedDates = allTrainDates.slice(firstActiveIdx);
  const trimmedActualIncome = dailyActualIncome.slice(firstActiveIdx);
  const trimmedRetailPos = dailyRetailPos.slice(firstActiveIdx);
  const trimmedCorporate = dailyCorporateSales.slice(firstActiveIdx);
  const trimmedTopUps = dailyTopUps.slice(firstActiveIdx);
  const trimmedTransport = dailyTransportFees.slice(firstActiveIdx);
  const trimmedGrossSales = dailyGrossSales.slice(firstActiveIdx);
  const trimmedOrders = dailyOrders.slice(firstActiveIdx);
  const trimmedWalletDed = dailyWalletDeductions.slice(firstActiveIdx);

  // Run statistical forecasts for each pillar + headline Actual Sales Income
  const incomeFc = forecastDailySeries(trimmedActualIncome, trimmedDates, horizonDays);
  const retailFc = forecastDailySeries(trimmedRetailPos, trimmedDates, horizonDays);
  const corporateFc = forecastDailySeries(trimmedCorporate, trimmedDates, horizonDays);
  const topUpsFc = forecastDailySeries(trimmedTopUps, trimmedDates, horizonDays);
  const transportFc = forecastDailySeries(trimmedTransport, trimmedDates, horizonDays);
  const ordersFc = forecastDailySeries(trimmedOrders, trimmedDates, horizonDays);
  const walletDedFc = forecastDailySeries(trimmedWalletDed, trimmedDates, horizonDays);

  // Backtest accuracy on Actual Sales Income
  let mapePct: number | null = null;
  let backtestDays = 0;
  if (trimmedActualIncome.length >= 21) {
    backtestDays = trimmedActualIncome.length >= 42 ? 14 : 7;
    const splitIdx = trimmedActualIncome.length - backtestDays;
    const btFc = forecastDailySeries(
      trimmedActualIncome.slice(0, splitIdx),
      trimmedDates.slice(0, splitIdx),
      backtestDays
    );
    let absPctErrSum = 0;
    let validCount = 0;
    for (let i = 0; i < backtestDays; i++) {
      const actual = trimmedActualIncome[splitIdx + i];
      const pred = btFc.predictions[i]?.value ?? 0;
      if (actual > 100) {
        absPctErrSum += Math.abs(actual - pred) / actual;
        validCount++;
      }
    }
    if (validCount > 0) {
      mapePct = round2((absPctErrSum / validCount) * 100);
    }
  }

  const confidenceGrade: "High" | "Medium" | "Low" =
    trimmedActualIncome.length >= 45 && mapePct !== null && mapePct <= 22
      ? "High"
      : trimmedActualIncome.length >= 21 && (mapePct === null || mapePct <= 40)
        ? "Medium"
        : "Low";

  // Build combined chart series: last 30 historical days + horizonDays forecast
  const chartHistorySlice = Math.max(0, trimmedDates.length - 30);
  const series: DailySeriesPoint[] = [];

  for (let i = chartHistorySlice; i < trimmedDates.length; i++) {
    const d = trimmedDates[i];
    const dow = getDay(d);
    const retail = round2(trimmedRetailPos[i]);
    const corpVal = round2(trimmedCorporate[i]);
    const tu = round2(trimmedTopUps[i]);
    const tf = round2(trimmedTransport[i]);
    const actualInc = round2(retail + corpVal + tu + tf);
    const wd = round2(trimmedWalletDed[i]);
    series.push({
      date: format(d, "yyyy-MM-dd"),
      label: format(d, "MMM d"),
      dayOfWeek: dow,
      dayName: DAY_SHORT[dow],
      isForecast: false,
      actualSalesIncome: actualInc,
      retailPosSales: retail,
      corporateSales: corpVal,
      topUps: tu,
      transportFees: tf,
      netSales: actualInc,
      grossSales: round2(trimmedGrossSales[i]),
      orders: Math.round(trimmedOrders[i]),
      walletDeductions: wd,
      cashInflow: round2(Math.max(0, actualInc - wd)),
    });
  }

  let projectedActualIncome = 0;
  let projectedActualIncomeLower = 0;
  let projectedActualIncomeUpper = 0;
  let projectedRetailPosSales = 0;
  let projectedCorporateSales = 0;
  let projectedTopUps = 0;
  let projectedTransportFees = 0;
  let projectedOrders = 0;
  let projectedWalletDeductions = 0;

  const lastHistDate = trimmedDates[trimmedDates.length - 1] || trainEnd;
  for (let h = 0; h < horizonDays; h++) {
    const fDate = addDays(lastHistDate, h + 1);
    const dow = getDay(fDate);
    const incPred = incomeFc.predictions[h];
    const rPred = retailFc.predictions[h];
    const cPred = corporateFc.predictions[h];
    const tPred = topUpsFc.predictions[h];
    const fPred = transportFc.predictions[h];
    const oPred = ordersFc.predictions[h];
    const wPred = walletDedFc.predictions[h];

    // Reconcile 4 component sums gently to match the headline Actual Sales Income forecast
    const compSum = rPred.value + cPred.value + tPred.value + fPred.value;
    const scale = compSum > 0 ? incPred.value / compSum : 1;
    const pRetail = round2(rPred.value * scale);
    const pCorporate = round2(cPred.value * scale);
    const pTopUp = round2(tPred.value * scale);
    const pTransport = round2(fPred.value * scale);
    const pActualInc = round2(pRetail + pCorporate + pTopUp + pTransport);

    const pOrders = Math.max(0, Math.round(oPred.value));
    const pWalletDed = Math.min(pRetail + pCorporate + pTransport, wPred.value);
    const pCashIn = round2(Math.max(0, pActualInc - pWalletDed));

    projectedActualIncome += pActualInc;
    projectedActualIncomeLower += incPred.lower;
    projectedActualIncomeUpper += incPred.upper;
    projectedRetailPosSales += pRetail;
    projectedCorporateSales += pCorporate;
    projectedTopUps += pTopUp;
    projectedTransportFees += pTransport;
    projectedOrders += pOrders;
    projectedWalletDeductions += pWalletDed;

    series.push({
      date: format(fDate, "yyyy-MM-dd"),
      label: format(fDate, "MMM d"),
      dayOfWeek: dow,
      dayName: DAY_SHORT[dow],
      isForecast: true,
      actualSalesIncome: pActualInc,
      retailPosSales: pRetail,
      corporateSales: pCorporate,
      topUps: pTopUp,
      transportFees: pTransport,
      netSales: pActualInc,
      grossSales: pActualInc,
      orders: pOrders,
      walletDeductions: round2(pWalletDed),
      cashInflow: pCashIn,
      lowerBound: incPred.lower,
      upperBound: incPred.upper,
      dowIndex: incPred.dowIndex,
    });
  }

  projectedActualIncome = round2(projectedActualIncome);
  projectedActualIncomeLower = round2(projectedActualIncomeLower);
  projectedActualIncomeUpper = round2(projectedActualIncomeUpper);
  projectedRetailPosSales = round2(projectedRetailPosSales);
  projectedCorporateSales = round2(projectedCorporateSales);
  projectedTopUps = round2(projectedTopUps);
  projectedTransportFees = round2(projectedTransportFees);
  projectedWalletDeductions = round2(projectedWalletDeductions);
  const projectedCashInflow = round2(
    Math.max(0, projectedActualIncome - projectedWalletDeductions)
  );

  // 30-day & prior-30-day windows for the 4 income streams
  const sumSlice = (arr: number[], start: number, end?: number) =>
    round2(arr.slice(start, end).reduce((s, v) => s + v, 0));

  const retail30d = sumSlice(dailyRetailPos, last30StartIdx);
  const retailPrev30d = sumSlice(dailyRetailPos, prev30StartIdx, last30StartIdx);
  const corporate30d = sumSlice(dailyCorporateSales, last30StartIdx);
  const corporatePrev30d = sumSlice(dailyCorporateSales, prev30StartIdx, last30StartIdx);
  const topUp30d = sumSlice(dailyTopUps, last30StartIdx);
  const topUpPrev30d = sumSlice(dailyTopUps, prev30StartIdx, last30StartIdx);
  const transport30d = sumSlice(dailyTransportFees, last30StartIdx);
  const transportPrev30d = sumSlice(dailyTransportFees, prev30StartIdx, last30StartIdx);

  const historical30dSales = round2(retail30d + corporate30d + topUp30d + transport30d);
  const prev30dSales = round2(retailPrev30d + corporatePrev30d + topUpPrev30d + transportPrev30d);
  const historical30dOrders = Math.round(sumSlice(dailyOrders, last30StartIdx));

  const calcGrowth = (curr: number, prev: number) =>
    prev > 0 ? round2(((curr - prev) / prev) * 100) : 0;

  const incomeStreams: IncomeStreamForecastRow[] = [
    {
      key: "retail_pos",
      label: "Retail Sales (POS)",
      subtitle: "B2C laundry & dry-cleaning sales",
      historical30d: retail30d,
      prev30d: retailPrev30d,
      growthRatePct: calcGrowth(retail30d, retailPrev30d),
      dailyAvg: round2(projectedRetailPosSales / horizonDays),
      projected: projectedRetailPosSales,
      sharePct:
        projectedActualIncome > 0
          ? round2((projectedRetailPosSales / projectedActualIncome) * 100)
          : 0,
    },
    {
      key: "corporate_sales",
      label: "Corporate Sales",
      subtitle: "B2B & corporate account sales",
      historical30d: corporate30d,
      prev30d: corporatePrev30d,
      growthRatePct: calcGrowth(corporate30d, corporatePrev30d),
      dailyAvg: round2(projectedCorporateSales / horizonDays),
      projected: projectedCorporateSales,
      sharePct:
        projectedActualIncome > 0
          ? round2((projectedCorporateSales / projectedActualIncome) * 100)
          : 0,
    },
    {
      key: "member_topup",
      label: "Member Top Up / New Members",
      subtitle: "Wallet top-ups & member packages",
      historical30d: topUp30d,
      prev30d: topUpPrev30d,
      growthRatePct: calcGrowth(topUp30d, topUpPrev30d),
      dailyAvg: round2(projectedTopUps / horizonDays),
      projected: projectedTopUps,
      sharePct:
        projectedActualIncome > 0
          ? round2((projectedTopUps / projectedActualIncome) * 100)
          : 0,
    },
    {
      key: "transport_fee",
      label: "Transport Fees",
      subtitle: "Pickup & delivery service fees",
      historical30d: transport30d,
      prev30d: transportPrev30d,
      growthRatePct: calcGrowth(transport30d, transportPrev30d),
      dailyAvg: round2(projectedTransportFees / horizonDays),
      projected: projectedTransportFees,
      sharePct:
        projectedActualIncome > 0
          ? round2((projectedTransportFees / projectedActualIncome) * 100)
          : 0,
    },
  ];

  const momGrowthPct =
    prev30dSales > 0 ? round2(((historical30dSales - prev30dSales) / prev30dSales) * 100) : null;
  const yoyGrowthPct =
    yoyReferenceSales && yoyReferenceSales > 0
      ? round2(((historical30dSales - yoyReferenceSales) / yoyReferenceSales) * 100)
      : null;

  const prevEqSlice = dailyActualIncome.slice(Math.max(0, nDays - horizonDays));
  const previousEquivalentSales = round2(
    prevEqSlice.length > 0
      ? (prevEqSlice.reduce((s, v) => s + v, 0) / prevEqSlice.length) * horizonDays
      : 0
  );
  const projectedGrowthPct =
    previousEquivalentSales > 0
      ? round2(
          ((projectedActualIncome - previousEquivalentSales) / previousEquivalentSales) * 100
        )
      : 0;

  // Day-of-week seasonality summary
  const dowSalesSums = new Array(7).fill(0);
  const dowOrderSums = new Array(7).fill(0);
  const dowCounts = new Array(7).fill(0);
  for (let i = 0; i < trimmedDates.length; i++) {
    const dow = getDay(trimmedDates[i]);
    dowSalesSums[dow] += trimmedActualIncome[i];
    dowOrderSums[dow] += trimmedOrders[i];
    dowCounts[dow] += 1;
  }

  const dowSeasonality: DowSeasonalityItem[] = DAY_NAMES.map((dayName, dow) => ({
    dayOfWeek: dow,
    dayName,
    shortName: DAY_SHORT[dow],
    index: round2(incomeFc.dowIndices[dow] ?? 1),
    avgSales: round2(dowCounts[dow] > 0 ? dowSalesSums[dow] / dowCounts[dow] : 0),
    avgOrders: round2(dowCounts[dow] > 0 ? dowOrderSums[dow] / dowCounts[dow] : 0),
  }));

  // Anomaly detection on last 30 days
  const anomalies: ForecastAnomaly[] = [];
  const stdThreshold = Math.max(incomeFc.residualStd * 1.75, 1);
  for (let i = chartHistorySlice; i < trimmedDates.length; i++) {
    const actual = trimmedActualIncome[i];
    const expected = incomeFc.expectedHistorical[i] || 0;
    if (expected <= 0) continue;
    const diff = actual - expected;
    if (Math.abs(diff) >= stdThreshold && Math.abs(diff / expected) >= 0.3) {
      anomalies.push({
        date: format(trimmedDates[i], "yyyy-MM-dd"),
        label: format(trimmedDates[i], "MMM d, yyyy"),
        actualSales: round2(actual),
        expectedSales: round2(expected),
        deviationPct: round2((diff / expected) * 100),
        direction: diff >= 0 ? "spike" : "drop",
        orders: Math.round(trimmedOrders[i]),
      });
    }
  }
  anomalies.sort((a, b) => Math.abs(b.deviationPct) - Math.abs(a.deviationPct));

  const overallScale =
    historical30dSales > 0 ? projectedActualIncome / historical30dSales : horizonDays / 30;

  // Per-Branch Forecast rows
  const totalBranch30d = Array.from(branchStats.values()).reduce(
    (s, b) => s + Math.max(0, b.last30Sales),
    0
  );
  const branchRows: BranchForecastRow[] = Array.from(branchStats.entries())
    .filter(([, st]) => st.last30Sales > 0 || st.prev30Sales > 0)
    .map(([bId, st]) => {
      const growth =
        st.prev30Sales > 0
          ? round2(((st.last30Sales - st.prev30Sales) / st.prev30Sales) * 100)
          : 0;
      const clampedGrowthFactor = 1 + Math.max(-0.25, Math.min(0.35, (growth / 100) * 0.4));
      const dailyAvg = st.last30Sales / 30;
      const projSales = round2(Math.max(0, dailyAvg * horizonDays * clampedGrowthFactor));
      const projOrders = Math.max(
        0,
        Math.round((st.last30Orders / 30) * horizonDays * clampedGrowthFactor)
      );
      return {
        branchId: bId,
        branchName: branchNameMap.get(bId) || (bId === "unassigned" ? "Unassigned / Online" : bId),
        historical30dSales: round2(st.last30Sales),
        historical30dOrders: st.last30Orders,
        dailyAvgSales: round2(dailyAvg),
        growthRatePct: growth,
        projectedSales: projSales,
        projectedOrders: projOrders,
        sharePct: totalBranch30d > 0 ? round2((st.last30Sales / totalBranch30d) * 100) : 0,
      };
    })
    .sort((a, b) => b.projectedSales - a.projectedSales);

  // Retail vs Corporate Breakdown
  const totalSeg30d =
    Math.max(0, segStats.retail.last30Sales) + Math.max(0, segStats.corporate.last30Sales);
  const segmentRows: SegmentForecastRow[] = (["retail", "corporate"] as const).map((seg) => {
    const st = segStats[seg];
    const growth =
      st.prev30Sales > 0
        ? round2(((st.last30Sales - st.prev30Sales) / st.prev30Sales) * 100)
        : 0;
    const clampedFactor = 1 + Math.max(-0.25, Math.min(0.35, (growth / 100) * 0.4));
    const projSales = round2(Math.max(0, (st.last30Sales / 30) * horizonDays * clampedFactor));
    const projOrders = Math.max(
      0,
      Math.round((st.last30Orders / 30) * horizonDays * clampedFactor)
    );
    return {
      segment: seg,
      label: seg === "retail" ? "Retail Customers" : "Corporate / B2B",
      historical30dSales: round2(st.last30Sales),
      historical30dOrders: st.last30Orders,
      aov: st.last30Orders > 0 ? round2(st.last30Sales / st.last30Orders) : 0,
      growthRatePct: growth,
      projectedSales: projSales,
      projectedOrders: projOrders,
      sharePct: totalSeg30d > 0 ? round2((st.last30Sales / totalSeg30d) * 100) : 0,
    };
  });

  // Service Category Demand Forecast
  const totalCatSales = Array.from(categoryStats.values()).reduce((s, c) => s + c.sales, 0);
  const categoryRows: CategoryForecastRow[] = Array.from(categoryStats.entries())
    .map(([category, st]) => ({
      category,
      historical30dSales: round2(st.sales),
      historical30dQty: Math.round(st.qty),
      projectedSales: round2(st.sales * overallScale),
      projectedQty: Math.max(0, Math.round(st.qty * overallScale)),
      sharePct: totalCatSales > 0 ? round2((st.sales / totalCatSales) * 100) : 0,
    }))
    .sort((a, b) => b.projectedSales - a.projectedSales);

  // Top 12 Items Demand Forecast
  const topItemRows: TopItemForecastRow[] = Array.from(itemStats.values())
    .map((st) => ({
      itemName: st.name,
      category: st.category,
      historical30dQty: Math.round(st.qty),
      historical30dSales: round2(st.sales),
      projectedQty: Math.max(0, Math.round(st.qty * overallScale)),
      projectedSales: round2(st.sales * overallScale),
    }))
    .sort((a, b) => b.projectedSales - a.projectedSales)
    .slice(0, 12);

  // Cashflow & Payment Channel Forecast
  const totalChAmount = Array.from(channelStats.values()).reduce((s, c) => s + c.amount, 0);
  const cashflowChannels: PaymentChannelForecastRow[] = Array.from(channelStats.entries())
    .map(([channel, st]) => ({
      channel,
      isWalletDeduction: st.isWalletDeduction,
      historical30dAmount: round2(st.amount),
      projectedAmount: round2(st.amount * overallScale),
      sharePct: totalChAmount > 0 ? round2((st.amount / totalChAmount) * 100) : 0,
    }))
    .sort((a, b) => b.projectedAmount - a.projectedAmount);

  return {
    generatedAt: now.toISOString(),
    horizonDays,
    branchId,
    segment,
    historyDaysUsed: trimmedDates.length,
    kpis: {
      projectedActualIncome,
      projectedActualIncomeLower,
      projectedActualIncomeUpper,
      projectedRetailPosSales,
      projectedCorporateSales,
      projectedTopUps,
      projectedTransportFees,
      projectedSales: projectedActualIncome,
      projectedSalesLower: projectedActualIncomeLower,
      projectedSalesUpper: projectedActualIncomeUpper,
      projectedOrders,
      projectedAov: projectedOrders > 0 ? round2(projectedActualIncome / projectedOrders) : 0,
      projectedCashInflow,
      projectedWalletDeductions,
      previousEquivalentSales,
      projectedGrowthPct,
      historical30dSales,
      historical30dOrders,
      momGrowthPct,
      yoyGrowthPct,
      dailyRunRate: round2(projectedActualIncome / horizonDays),
    },
    incomeStreams,
    accuracy: {
      mapePct,
      confidenceGrade,
      backtestDays,
      dataPoints: trimmedDates.length,
    },
    series,
    dowSeasonality,
    branches: branchRows,
    segments: segmentRows,
    categories: categoryRows,
    topItems: topItemRows,
    cashflowChannels,
    anomalies: anomalies.slice(0, 8),
  };
}
