/**
 * Bank & Payment Gateway Reconciliation Engine for That Laundry Shop.
 * Supports Bangkok Bank (BBL), KBank, SCB, PromptPay, Beam, Wise, and generic CSV statements.
 */

export type StatementSourceType = "bank_csv" | "gateway_csv";

export interface RawStatementRow {
  rowId: string;
  sourceFile: string;
  sourceType: StatementSourceType;
  date: string; // YYYY-MM-DD
  time?: string;
  description: string;
  reference?: string;
  credit: number; // Inflow (money received)
  debit: number; // Outflow (ignored for sales inflow matching, kept for report)
  fee?: number; // Gateway MDR/fee if present
  grossAmount?: number; // credit + fee when gateway reports net payout
  balance?: number | null;
  channelHint?: string;
}

export interface SystemPaymentCandidate {
  kind: "order" | "wallet_topup";
  id: string;
  displayRef: string; // e.g. #2026008982 or WALLET-TOPUP
  billNo?: string | null;
  customerName: string;
  customerPhone?: string | null;
  branchName: string;
  amount: number;
  paymentChannel: string;
  isPaid: boolean;
  isShopPaid: boolean;
  date: string; // YYYY-MM-DD
  timestampMs: number;
  status: string;
}

export type ReconciliationMatchStatus =
  | "matched"
  | "needs_review"
  | "unlocated"
  | "debit_outflow";

export interface ReconciledStatementRow extends RawStatementRow {
  matchStatus: ReconciliationMatchStatus;
  confidence: number; // 0-100
  matchReason: string;
  matchedCandidate?: SystemPaymentCandidate;
  alternateCandidates?: SystemPaymentCandidate[];
  amountDifference?: number;
  accountingNote?: string;
}

export interface ReconciliationSummary {
  totalRows: number;
  inflowCount: number;
  inflowTotal: number;
  outflowCount: number;
  outflowTotal: number;
  gatewayFeeTotal: number;
  matchedCount: number;
  matchedAmount: number;
  needsReviewCount: number;
  needsReviewAmount: number;
  unlocatedCount: number;
  unlocatedAmount: number;
  unmatchedSystemCount: number;
  unmatchedSystemAmount: number;
  matchRatePct: number;
}

export interface ReconciliationReportData {
  id: string;
  createdAt: string;
  createdByName?: string;
  sourceFiles: string[];
  dateFrom: string;
  dateTo: string;
  branchFilter: string;
  summary: ReconciliationSummary;
  rows: ReconciledStatementRow[];
  unmatchedSystemPayments: SystemPaymentCandidate[];
}

/**
 * Parse Thai Buddhist Era (2569 -> 2026), DD/MM/YYYY, YYYY-MM-DD, or ISO date strings into YYYY-MM-DD.
 */
export function normalizeStatementDate(raw: string): { date: string; time?: string } | null {
  const s = String(raw || "").trim();
  if (!s) return null;

  const timeMatch = s.match(/(\d{1,2}:\d{2}(?::\d{2})?)/);
  const time = timeMatch ? timeMatch[1] : undefined;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (m) {
    let yr = parseInt(m[1], 10);
    if (yr > 2400) yr -= 543; // Buddhist Era
    const mo = String(parseInt(m[2], 10)).padStart(2, "0");
    const da = String(parseInt(m[3], 10)).padStart(2, "0");
    return { date: `${yr}-${mo}-${da}`, time };
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD/MM/YY
  m = s.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/);
  if (m) {
    const da = String(parseInt(m[1], 10)).padStart(2, "0");
    const mo = String(parseInt(m[2], 10)).padStart(2, "0");
    let yr = parseInt(m[3], 10);
    if (yr < 100) yr += 2000;
    if (yr > 2400) yr -= 543;
    return { date: `${yr}-${mo}-${da}`, time };
  }

  // Fallback JS Date parse (e.g. "03 Dec 2026", "Dec 3, 2026")
  const d = new Date(s);
  if (!isNaN(d.getTime()) && d.getFullYear() >= 2020 && d.getFullYear() <= 2100) {
    const yr = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, "0");
    const da = String(d.getDate()).padStart(2, "0");
    return { date: `${yr}-${mo}-${da}`, time };
  }

  return null;
}

export function parseCurrencyNumber(raw: unknown): number {
  if (typeof raw === "number") return isNaN(raw) ? 0 : raw;
  const s = String(raw || "")
    .replace(/[฿$€£,\s]/g, "")
    .replace(/^\((.+)\)$/, "-$1")
    .trim();
  if (!s || s === "-" || s === "—") return 0;
  const n = parseFloat(s);
  return isNaN(n) ? 0 : Math.round(n * 100) / 100;
}

function dayDiffAbs(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T00:00:00Z`).getTime();
  const b = new Date(`${dateB}T00:00:00Z`).getTime();
  if (isNaN(a) || isNaN(b)) return 999;
  return Math.round(Math.abs(a - b) / (24 * 60 * 60 * 1000));
}

function normalizeTokens(text: string): string[] {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

function hasCustomerOverlap(statementText: string, candidate: SystemPaymentCandidate): boolean {
  const hay = statementText.toLowerCase();
  if (candidate.customerPhone) {
    const digits = candidate.customerPhone.replace(/\D/g, "");
    if (digits.length >= 6 && hay.includes(digits.slice(-6))) return true;
  }
  const tokens = normalizeTokens(candidate.customerName);
  return tokens.some((tok) => hay.includes(tok));
}

/**
 * 4-Pass Reconciliation Engine:
 * Pass 1: Exact Order ID / Bill No / Reference match
 * Pass 2: Exact Amount (or Net+Fee Gross) + Date ±2d + Customer Name/Phone match
 * Pass 3: Exact Amount + Closest Date (±2d) match (unique = matched, multiple = needs_review)
 * Pass 4: Gateway Fee/Slight Variance (±5% or ±฿15) on same/next day -> needs_review
 */
export function reconcileStatementAgainstSystem(params: {
  rows: RawStatementRow[];
  candidates: SystemPaymentCandidate[];
  sourceFiles: string[];
  dateFrom: string;
  dateTo: string;
  branchFilter: string;
  createdByName?: string;
}): ReconciliationReportData {
  const usedCandidateKeys = new Set<string>();
  const keyOf = (c: SystemPaymentCandidate) => `${c.kind}:${c.id}`;

  const reconciledRows: ReconciledStatementRow[] = [];

  for (const row of params.rows) {
    // Non-inflow (debit / bank fee / outgoing transfer)
    if (row.credit <= 0 && row.debit > 0) {
      reconciledRows.push({
        ...row,
        matchStatus: "debit_outflow",
        confidence: 100,
        matchReason: "Outgoing bank debit / expense (excluded from sales inflow matching)",
      });
      continue;
    }

    if (row.credit <= 0) {
      continue;
    }

    const searchBlob = `${row.description} ${row.reference || ""}`.toLowerCase();
    const targetAmounts = [row.credit];
    if (row.grossAmount && Math.abs(row.grossAmount - row.credit) > 0.01) {
      targetAmounts.push(row.grossAmount);
    }

    const available = params.candidates.filter((c) => !usedCandidateKeys.has(keyOf(c)));

    // PASS 1: Exact Order ID or Bill No in statement description/reference
    const refMatch = available.find((c) => {
      if (c.id.length >= 6 && searchBlob.includes(c.id.toLowerCase())) return true;
      if (c.billNo && c.billNo.length >= 4 && searchBlob.includes(c.billNo.toLowerCase())) {
        return true;
      }
      return false;
    });

    if (refMatch) {
      const diff = Math.round((row.credit - refMatch.amount) * 100) / 100;
      const grossDiff = row.grossAmount
        ? Math.round((row.grossAmount - refMatch.amount) * 100) / 100
        : diff;
      const bestDiff = Math.abs(grossDiff) < Math.abs(diff) ? grossDiff : diff;
      usedCandidateKeys.add(keyOf(refMatch));

      reconciledRows.push({
        ...row,
        matchStatus: Math.abs(bestDiff) <= 1 ? "matched" : "needs_review",
        confidence: Math.abs(bestDiff) <= 1 ? 100 : 85,
        matchReason:
          Math.abs(bestDiff) <= 1
            ? `Exact reference match (${refMatch.displayRef})`
            : `Reference matched (${refMatch.displayRef}), amount variance ฿${bestDiff.toFixed(2)}`,
        matchedCandidate: refMatch,
        amountDifference: bestDiff,
      });
      continue;
    }

    // PASS 2: Exact Amount (within ฿1) + Date ±3 days + Customer Name/Phone overlap
    const exactAmountWindow = available
      .filter((c) => {
        const amtOk = targetAmounts.some((a) => Math.abs(a - c.amount) <= 1.0);
        const days = dayDiffAbs(row.date, c.date);
        return amtOk && days <= 3;
      })
      .sort((a, b) => dayDiffAbs(row.date, a.date) - dayDiffAbs(row.date, b.date));

    const nameMatched = exactAmountWindow.find((c) => hasCustomerOverlap(searchBlob, c));
    if (nameMatched) {
      usedCandidateKeys.add(keyOf(nameMatched));
      reconciledRows.push({
        ...row,
        matchStatus: "matched",
        confidence: 95,
        matchReason: `Exact amount + customer name/phone match (${nameMatched.customerName})`,
        matchedCandidate: nameMatched,
        amountDifference: Math.round((row.credit - nameMatched.amount) * 100) / 100,
      });
      continue;
    }

    // PASS 3: Exact Amount + Date Proximity (±2 days)
    const tightDateMatches = exactAmountWindow.filter((c) => dayDiffAbs(row.date, c.date) <= 2);
    if (tightDateMatches.length === 1) {
      const winner = tightDateMatches[0];
      const days = dayDiffAbs(row.date, winner.date);
      usedCandidateKeys.add(keyOf(winner));
      reconciledRows.push({
        ...row,
        matchStatus: "matched",
        confidence: days === 0 ? 92 : 85,
        matchReason:
          days === 0
            ? `Unique exact amount match on same date (${winner.displayRef})`
            : `Unique exact amount match (${days}d settlement offset · ${winner.displayRef})`,
        matchedCandidate: winner,
        amountDifference: Math.round((row.credit - winner.amount) * 100) / 100,
      });
      continue;
    }

    if (tightDateMatches.length > 1) {
      // Multiple orders with same amount around same date -> Needs Accounting review
      const top = tightDateMatches[0];
      usedCandidateKeys.add(keyOf(top));
      reconciledRows.push({
        ...row,
        matchStatus: "needs_review",
        confidence: 72,
        matchReason: `${tightDateMatches.length} orders have the exact amount ฿${row.credit.toLocaleString()} within ±2 days — please confirm`,
        matchedCandidate: top,
        alternateCandidates: tightDateMatches.slice(1, 5),
        amountDifference: Math.round((row.credit - top.amount) * 100) / 100,
      });
      continue;
    }

    // PASS 4: Gateway MDR / Fee Tolerance (e.g. 2.5%–3.8% card/Beam fee deducted before bank deposit)
    const feeToleranceMatches = available
      .filter((c) => {
        const days = dayDiffAbs(row.date, c.date);
        if (days > 3) return false;
        const diff = c.amount - row.credit;
        // Net deposit is slightly less than order total (up to 4.5% fee)
        return diff > 0.5 && diff <= Math.max(20, c.amount * 0.045);
      })
      .sort((a, b) => dayDiffAbs(row.date, a.date) - dayDiffAbs(row.date, b.date));

    if (feeToleranceMatches.length > 0) {
      const best = feeToleranceMatches[0];
      const feeGap = Math.round((best.amount - row.credit) * 100) / 100;
      const pct = Math.round((feeGap / Math.max(1, best.amount)) * 1000) / 10;
      reconciledRows.push({
        ...row,
        matchStatus: "needs_review",
        confidence: 65,
        matchReason: `Possible net-of-fee match with ${best.displayRef} (฿${best.amount.toLocaleString()} minus ~${pct}% / ฿${feeGap.toFixed(2)} fee)`,
        matchedCandidate: best,
        alternateCandidates: feeToleranceMatches.slice(1, 4),
        amountDifference: -feeGap,
      });
      continue;
    }

    // UNLOCATED PAYMENT
    reconciledRows.push({
      ...row,
      matchStatus: "unlocated",
      confidence: 0,
      matchReason:
        "No matching Sales Order or Wallet Top-Up found in date range — verify slip, missing POS entry, or non-sales deposit",
    });
  }

  // System sales marked paid via bank/electronic channels in date range that were NOT found in the uploaded statement
  const unmatchedSystemPayments = params.candidates.filter((c) => {
    if (usedCandidateKeys.has(keyOf(c))) return false;
    if (c.date < params.dateFrom || c.date > params.dateTo) return false;
    // Exclude Cash / COD / Deduct Member from "Missing in Bank Statement" unless it's a Wallet Top-Up
    if (c.kind === "order") {
      const ch = (c.paymentChannel || "").toLowerCase();
      if (ch.includes("cash") || ch.includes("cod") || ch.includes("deduct")) {
        return false;
      }
      if (!c.isPaid && !c.isShopPaid) return false;
    }
    return true;
  });

  const inflowRows = reconciledRows.filter((r) => r.matchStatus !== "debit_outflow");
  const outflowRows = reconciledRows.filter((r) => r.matchStatus === "debit_outflow");
  const matchedRows = inflowRows.filter((r) => r.matchStatus === "matched");
  const reviewRows = inflowRows.filter((r) => r.matchStatus === "needs_review");
  const unlocatedRows = inflowRows.filter((r) => r.matchStatus === "unlocated");

  const sumAmt = (arr: Array<{ credit: number }>) =>
    Math.round(arr.reduce((s, x) => s + (x.credit || 0), 0) * 100) / 100;

  const inflowTotal = sumAmt(inflowRows);
  const matchedAmount = sumAmt(matchedRows);

  const summary: ReconciliationSummary = {
    totalRows: reconciledRows.length,
    inflowCount: inflowRows.length,
    inflowTotal,
    outflowCount: outflowRows.length,
    outflowTotal: Math.round(outflowRows.reduce((s, x) => s + (x.debit || 0), 0) * 100) / 100,
    gatewayFeeTotal: Math.round(inflowRows.reduce((s, x) => s + (x.fee || 0), 0) * 100) / 100,
    matchedCount: matchedRows.length,
    matchedAmount,
    needsReviewCount: reviewRows.length,
    needsReviewAmount: sumAmt(reviewRows),
    unlocatedCount: unlocatedRows.length,
    unlocatedAmount: sumAmt(unlocatedRows),
    unmatchedSystemCount: unmatchedSystemPayments.length,
    unmatchedSystemAmount: Math.round(
      unmatchedSystemPayments.reduce((s, x) => s + x.amount, 0) * 100
    ) / 100,
    matchRatePct:
      inflowRows.length > 0 ? Math.round((matchedRows.length / inflowRows.length) * 100) : 100,
  };

  return {
    id: `REC-${Date.now()}`,
    createdAt: new Date().toISOString(),
    createdByName: params.createdByName,
    sourceFiles: params.sourceFiles,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
    branchFilter: params.branchFilter,
    summary,
    rows: reconciledRows,
    unmatchedSystemPayments,
  };
}
