import { prisma } from "@/lib/prisma";

/**
 * That Laundry Shop launched the website in June 2026 as a testing/setup period.
 * Actual full production usage started October 1, 2026 (Bangkok UTC+7).
 * All AI Brain analytics, fraud checks, compliance audits, and system studies
 * exclude pre-October 2026 test records.
 */
export const PRODUCTION_DATA_START_ISO = "2026-10-01T00:00:00+07:00";
export const PRODUCTION_DATA_START_DATE = new Date(PRODUCTION_DATA_START_ISO);

export function clampToProductionStart(since: Date): Date {
  return since.getTime() < PRODUCTION_DATA_START_DATE.getTime()
    ? new Date(PRODUCTION_DATA_START_DATE.getTime())
    : since;
}

export interface FraudRiskAlert {
  id: string;
  severity: "critical" | "warning" | "info";
  category:
    | "wallet_manipulation"
    | "paid_unlock"
    | "cash_shift_variance"
    | "petty_cash_anomaly"
    | "billing_leak"
    | "discount_refund_abuse";
  title: string;
  summary: string;
  amountAtRisk: number;
  count: number;
  actors: string[];
  evidenceIds: string[];
  recommendation: string;
}

export interface ComplianceCheckItem {
  id: string;
  pillar:
    | "Tax & Billing"
    | "Accounting Docs"
    | "Cashier Controls"
    | "Wallet Governance"
    | "Service QC Proofs"
    | "Access & Security";
  title: string;
  status: "pass" | "warning" | "fail";
  ratePct: number;
  detail: string;
  actionRequired: string;
}

export interface AutomationOpportunityItem {
  id: string;
  area: string;
  title: string;
  status: "active" | "ready_next" | "learning";
  liveMetric: string;
  description: string;
}

export interface FraudComplianceAndAnalyticsReport {
  generatedAt: string;
  windowDays: number;
  financialAnalytics: {
    totalRevenue: number;
    completedOrders: number;
    avgOrderValue: number;
    cancelledOrders: number;
    cancelRatePct: number;
    totalRefundAmount: number;
    refundCount: number;
    totalPettyCashExpense: number;
    pettyCashExpenseCount: number;
    pettyCashTopCategories: Array<{ category: string; amount: number; count: number }>;
    supplyChemicalSpendInWindow: number;
    supplyTotalSpendInWindow: number;
    paymentChannelBreakdown: Array<{ channel: string; count: number; amount: number }>;
  };
  fraudWatch: {
    riskScore: number; // 0 (safest) to 100 (highest risk)
    riskLevel: "low" | "medium" | "high";
    totalAmountFlagged: number;
    alerts: FraudRiskAlert[];
    metrics: {
      walletAdjustAddCount: number;
      walletAdjustAddAmount: number;
      walletTopupCount: number;
      walletUnlockPaidCount: number;
      shiftShortageCount: number;
      shiftShortageTotal: number;
      pettyCashNoReceiptCount: number;
      pettyCashNoReceiptAmount: number;
      pettyCashDuplicateCount: number;
      highDiscountJobsCount: number;
      unpaidCompletedJobsCount: number;
      unpaidCompletedAmount: number;
    };
  };
  complianceAudit: {
    complianceScore: number; // 0-100
    passCount: number;
    warningCount: number;
    failCount: number;
    checks: ComplianceCheckItem[];
  };
  automationReadiness: AutomationOpportunityItem[];
}

function parseJsonArraySafe(raw: string | null | undefined): any[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function collectFraudComplianceAndAnalytics(
  windowDays: number = 30
): Promise<FraudComplianceAndAnalyticsReport> {
  const safeDays = Math.min(Math.max(Math.round(Number(windowDays) || 30), 1), 90);
  const now = new Date();
  const since = clampToProductionStart(new Date(now.getTime() - safeDays * 24 * 60 * 60 * 1000));
  const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const [
    jobs,
    walletTxs,
    shifts,
    pettyCashTxs,
    refunds,
    unlockLogs,
    negativeWalletCount,
    stalePendingWalletCount,
    corporateTotal,
    corporateWithTaxId,
    activeUsers,
    supplyOrdersSetting,
    socialMsgCount,
  ] = await Promise.all([
    prisma.job.findMany({
      where: { createdAt: { gte: since } },
      select: {
        id: true,
        status: true,
        totalAmount: true,
        fee: true,
        discountPercent: true,
        isPaid: true,
        isShopPaid: true,
        paymentChannel: true,
        paymentMethod: true,
        billNo: true,
        billImageUrl: true,
        bagImageUrl: true,
        createdBy: true,
        customerName: true,
        branchId: true,
      },
      orderBy: { createdAt: "desc" },
      take: 3000,
    }),
    prisma.walletTransaction.findMany({
      where: { createdAt: { gte: since } },
      select: {
        id: true,
        type: true,
        amount: true,
        customerId: true,
        customerName: true,
        reason: true,
        createdByName: true,
        approvedByName: true,
        approvalStatus: true,
        referenceId: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 1000,
    }),
    prisma.cashierShift.findMany({
      where: {
        openedAt: { gte: PRODUCTION_DATA_START_DATE },
        OR: [{ openedAt: { gte: since } }, { status: "open" }],
      },
      select: {
        id: true,
        branchId: true,
        userName: true,
        status: true,
        openedAt: true,
        closedAt: true,
        expectedCash: true,
        actualCash: true,
        shortageOverage: true,
      },
      orderBy: { openedAt: "desc" },
      take: 300,
    }),
    prisma.pettyCashTransaction.findMany({
      where: {
        transactionDate: { gte: since },
        status: { notIn: ["VOID", "REJECTED"] },
      },
      select: {
        id: true,
        txNumber: true,
        type: true,
        amount: true,
        holderName: true,
        category: true,
        description: true,
        invoiceNo: true,
        receiptUrls: true,
        status: true,
        transactionDate: true,
        createdByName: true,
      },
      orderBy: { transactionDate: "desc" },
      take: 800,
    }),
    prisma.jobRefund.findMany({
      where: { createdAt: { gte: since } },
      select: {
        id: true,
        jobId: true,
        refundAmount: true,
        originalAmount: true,
        refundChannel: true,
        reason: true,
        createdByName: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
    prisma.activityLog.findMany({
      where: {
        createdAt: { gte: since },
        OR: [
          { action: { contains: "UNLOCK", mode: "insensitive" } },
          { action: { contains: "DELETE", mode: "insensitive" } },
          { action: { contains: "VOID", mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        entityId: true,
        entityType: true,
        action: true,
        userName: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 300,
    }),
    prisma.customer.count({ where: { creditBalance: { lt: -0.01 } } }),
    prisma.walletTransaction.count({
      where: {
        approvalStatus: "PENDING",
        createdAt: { gte: PRODUCTION_DATA_START_DATE, lt: twentyFourHoursAgo },
      },
    }),
    prisma.customer.count({ where: { isCorporate: true } }),
    prisma.customer.count({
      where: { isCorporate: true, taxId: { not: null }, NOT: { taxId: "" } },
    }),
    prisma.adminUser.findMany({
      where: { isActive: true },
      select: { id: true, name: true, role: true, branchId: true, department: true },
    }),
    prisma.setting.findUnique({ where: { key: "TLS_SUPPLY_ORDERS_V1" } }),
    prisma.socialMessage.count({ where: { createdAt: { gte: since } } }).catch(() => 0),
  ]);

  // ---------------------------------------------------------------------------
  // 1. FINANCIAL & DATA ANALYTICS
  // ---------------------------------------------------------------------------
  let totalRevenue = 0;
  let completedOrders = 0;
  let cancelledOrders = 0;
  let unpaidCompletedJobsCount = 0;
  let unpaidCompletedAmount = 0;
  const unpaidCompletedJobIds: string[] = [];
  let csoPaidShopUnpaidCount = 0;
  let highDiscountJobsCount = 0;
  const highDiscountJobIds: string[] = [];
  const highDiscountActors = new Set<string>();
  let eligibleBillJobs = 0;
  let jobsWithBillNo = 0;
  let jobsWithPhotos = 0;

  const channelMap = new Map<string, { channel: string; count: number; amount: number }>();

  for (const j of jobs) {
    const st = (j.status || "").toLowerCase();
    const amt = Number(j.totalAmount || j.fee || 0);
    const isCancelled = st === "cancel" || st === "cancelled";

    if (isCancelled) {
      cancelledOrders += 1;
      continue;
    }

    const needsBillOrPhoto = ["billing", "process", "in_process", "delivery", "ready", "completed"].includes(st);
    if (needsBillOrPhoto) {
      eligibleBillJobs += 1;
      if (j.billNo && j.billNo !== "-" && j.billNo !== "--") jobsWithBillNo += 1;
      if (j.billImageUrl || j.bagImageUrl) jobsWithPhotos += 1;
    }

    if (j.isPaid && !j.isShopPaid) {
      csoPaidShopUnpaidCount += 1;
    }

    if (Number(j.discountPercent || 0) >= 30) {
      highDiscountJobsCount += 1;
      if (highDiscountJobIds.length < 10) highDiscountJobIds.push(j.id);
      if (j.createdBy) highDiscountActors.add(j.createdBy);
    }

    if (st === "completed") {
      completedOrders += 1;
      totalRevenue += amt;
      if (!j.isPaid && !j.isShopPaid && amt > 0) {
        unpaidCompletedJobsCount += 1;
        unpaidCompletedAmount += amt;
        if (unpaidCompletedJobIds.length < 10) unpaidCompletedJobIds.push(j.id);
      }
    }

    const ch = (j.paymentChannel || j.paymentMethod || "Unspecified").trim();
    const chEntry = channelMap.get(ch) || { channel: ch, count: 0, amount: 0 };
    chEntry.count += 1;
    chEntry.amount += amt;
    channelMap.set(ch, chEntry);
  }

  const totalRefundAmount = refunds.reduce((s, r) => s + Number(r.refundAmount || 0), 0);
  const avgOrderValue = completedOrders > 0 ? Math.round(totalRevenue / completedOrders) : 0;
  const cancelRatePct =
    jobs.length > 0 ? Math.round((cancelledOrders / jobs.length) * 1000) / 10 : 0;

  // Petty Cash Analytics & Anomalies
  const expenseTxs = pettyCashTxs.filter((t) => t.type === "EXPENSE");
  const totalPettyCashExpense = expenseTxs.reduce((s, t) => s + Number(t.amount || 0), 0);
  const pcCatMap = new Map<string, { category: string; amount: number; count: number }>();

  let pettyCashNoReceiptCount = 0;
  let pettyCashNoReceiptAmount = 0;
  const pettyCashNoReceiptIds: string[] = [];
  const pettyCashNoReceiptActors = new Set<string>();
  const highValuePcIds: string[] = [];
  const dupKeyMap = new Map<string, string[]>();

  for (const t of expenseTxs) {
    const amt = Number(t.amount || 0);
    const cat = (t.category || "General").trim();
    const cur = pcCatMap.get(cat) || { category: cat, amount: 0, count: 0 };
    cur.amount += amt;
    cur.count += 1;
    pcCatMap.set(cat, cur);

    const receipts = parseJsonArraySafe(t.receiptUrls);
    if (receipts.length === 0) {
      pettyCashNoReceiptCount += 1;
      pettyCashNoReceiptAmount += amt;
      if (pettyCashNoReceiptIds.length < 10) pettyCashNoReceiptIds.push(t.txNumber || t.id);
      if (t.holderName) pettyCashNoReceiptActors.add(t.holderName);
    }

    if (amt >= 3000 && highValuePcIds.length < 10) {
      highValuePcIds.push(`${t.txNumber || t.id.slice(0, 8)} (฿${amt.toLocaleString()})`);
    }

    const dayKey = new Date(t.transactionDate).toISOString().slice(0, 10);
    const dupKey = `${t.holderName}|${dayKey}|${Math.round(amt)}`;
    const arr = dupKeyMap.get(dupKey) || [];
    arr.push(t.txNumber || t.id);
    dupKeyMap.set(dupKey, arr);
  }

  const duplicatePcGroups = Array.from(dupKeyMap.entries()).filter(([, ids]) => ids.length >= 2);
  const pettyCashDuplicateCount = duplicatePcGroups.length;

  // Supply & Chemical spend from TLS_SUPPLY_ORDERS_V1
  const CHEMICAL_CATS = new Set(["chemical", "spotting", "dry_clean", "cleaning"]);
  let supplyChemicalSpendInWindow = 0;
  let supplyTotalSpendInWindow = 0;
  const supplyOrders = parseJsonArraySafe(supplyOrdersSetting?.value);
  for (const so of supplyOrders) {
    if (so?.status === "cancelled") continue;
    const t = new Date(so?.createdAt || 0).getTime();
    if (t < since.getTime()) continue;
    for (const it of so?.items || []) {
      const q = Number(it.receivedQuantity ?? it.quantity) || 0;
      const p = Number(it.actualUnitPrice ?? it.estimatedPrice) || 0;
      const c = q * p;
      supplyTotalSpendInWindow += c;
      if (CHEMICAL_CATS.has(it.category || "chemical")) {
        supplyChemicalSpendInWindow += c;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2. FRAUD DETECTION ENGINE (DETERMINISTIC RED-FLAG SIGNALS)
  // ---------------------------------------------------------------------------
  const alerts: FraudRiskAlert[] = [];

  // Signal A: Manual Wallet Credit Additions (ADJUST_ADD) vs Real TOPUP
  const adjustAddTxs = walletTxs.filter((w) => w.type === "ADJUST_ADD");
  const topupTxs = walletTxs.filter((w) => w.type === "TOPUP");
  const walletAdjustAddCount = adjustAddTxs.length;
  const walletAdjustAddAmount = adjustAddTxs.reduce((s, w) => s + Number(w.amount || 0), 0);
  const walletTopupCount = topupTxs.length;

  if (walletAdjustAddCount > 0) {
    const actors = Array.from(
      new Set(adjustAddTxs.map((w) => w.createdByName || "Unknown Staff"))
    ).slice(0, 6);
    const selfApproved = adjustAddTxs.filter(
      (w) => w.createdByName && w.approvedByName && w.createdByName === w.approvedByName
    ).length;
    const isHighRisk =
      walletAdjustAddCount >= walletTopupCount ||
      walletAdjustAddAmount >= 10000 ||
      selfApproved > 0;
    alerts.push({
      id: "fraud-wallet-adjust-add",
      severity: isHighRisk ? "critical" : "warning",
      category: "wallet_manipulation",
      title: `${walletAdjustAddCount} Manual Wallet Credit Adjustments (ADJUST_ADD) totaling ฿${Math.round(walletAdjustAddAmount).toLocaleString()}`,
      summary: `Staff manually credited customer wallets ${walletAdjustAddCount} time(s) vs ${walletTopupCount} standard TOPUP(s) in the last ${safeDays} days${selfApproved > 0 ? `, including ${selfApproved} self-approved credit(s)` : ""}.`,
      amountAtRisk: Math.round(walletAdjustAddAmount),
      count: walletAdjustAddCount,
      actors,
      evidenceIds: adjustAddTxs.slice(0, 8).map((w) => `${w.customerName} (+฿${w.amount})`),
      recommendation:
        "Audit every ADJUST_ADD entry against bank transfer slips or approved compensation tickets, and enforce dual-approval so the creator cannot approve their own wallet credit.",
    });
  }

  // Signal B: Paid Order Unlocks (UNLOCK_PAID)
  const unlockWalletTxs = walletTxs.filter((w) =>
    String(w.type || "").toUpperCase().includes("UNLOCK")
  );
  const unlockActLogs = unlockLogs.filter((l) =>
    String(l.action || "").toUpperCase().includes("UNLOCK")
  );
  const walletUnlockPaidCount = Math.max(unlockWalletTxs.length, unlockActLogs.length);
  if (walletUnlockPaidCount > 0) {
    const actors = Array.from(
      new Set([
        ...unlockWalletTxs.map((w) => w.createdByName || "Unknown"),
        ...unlockActLogs.map((l) => l.userName || "Unknown"),
      ])
    ).slice(0, 6);
    const unlockAmount = unlockWalletTxs.reduce((s, w) => s + Number(w.amount || 0), 0);
    alerts.push({
      id: "fraud-unlock-paid",
      severity: walletUnlockPaidCount >= 5 ? "critical" : "warning",
      category: "paid_unlock",
      title: `${walletUnlockPaidCount} Paid Order Unlock Event(s) Detected`,
      summary: `Already-paid orders were unlocked ${walletUnlockPaidCount} time(s) in the last ${safeDays} days. Unlocking paid receipts is a primary vector for post-payment price reductions or cash skimming.`,
      amountAtRisk: Math.round(unlockAmount),
      count: walletUnlockPaidCount,
      actors,
      evidenceIds: [
        ...unlockActLogs.slice(0, 6).map((l) => `#${l.entityId}`),
        ...unlockWalletTxs.slice(0, 4).map((w) => w.referenceId || w.id.slice(0, 8)),
      ].slice(0, 8),
      recommendation:
        "Require Management sign-off and mandatory reason codes on every Paid Order Unlock, and compare original vs post-unlock bill totals.",
    });
  }

  // Signal C: Cashier Shift Cash Shortages / Variances
  const varianceShifts = shifts.filter(
    (s) => s.status !== "open" && s.shortageOverage !== null && Math.abs(Number(s.shortageOverage)) >= 50
  );
  const shiftShortageCount = varianceShifts.length;
  const shiftShortageTotal = varianceShifts.reduce(
    (sum, s) => sum + Math.abs(Number(s.shortageOverage || 0)),
    0
  );
  if (shiftShortageCount > 0) {
    alerts.push({
      id: "fraud-cash-shift-variance",
      severity: shiftShortageTotal >= 1000 ? "critical" : "warning",
      category: "cash_shift_variance",
      title: `${shiftShortageCount} Cashier Shift(s) Closed With Cash Variance (฿${Math.round(shiftShortageTotal).toLocaleString()})`,
      summary: `${shiftShortageCount} closed POS cashier shifts had a cash drawer discrepancy ≥ ฿50 between expected cash and counted actual cash.`,
      amountAtRisk: Math.round(shiftShortageTotal),
      count: shiftShortageCount,
      actors: Array.from(new Set(varianceShifts.map((s) => s.userName))).slice(0, 6),
      evidenceIds: varianceShifts
        .slice(0, 6)
        .map((s) => `${s.userName} (${Number(s.shortageOverage) >= 0 ? "+" : ""}฿${Math.round(Number(s.shortageOverage))})`),
      recommendation:
        "Review CCTV / cash drawer handover logs for variance shifts and enforce blind cash counts at shift close.",
    });
  }

  // Signal D: Petty Cash Missing Receipts & Duplicate Claims
  if (pettyCashNoReceiptCount > 0) {
    alerts.push({
      id: "fraud-petty-cash-no-receipt",
      severity: pettyCashNoReceiptAmount >= 5000 ? "critical" : "warning",
      category: "petty_cash_anomaly",
      title: `${pettyCashNoReceiptCount} Petty Cash Expense(s) Missing Receipt Photos (฿${Math.round(pettyCashNoReceiptAmount).toLocaleString()})`,
      summary: `${pettyCashNoReceiptCount} approved/pending petty cash disbursements totaling ฿${Math.round(pettyCashNoReceiptAmount).toLocaleString()} have no receipt image uploaded.`,
      amountAtRisk: Math.round(pettyCashNoReceiptAmount),
      count: pettyCashNoReceiptCount,
      actors: Array.from(pettyCashNoReceiptActors).slice(0, 6),
      evidenceIds: pettyCashNoReceiptIds,
      recommendation:
        "Enforce mandatory receipt photo uploads before Accounting approves Petty Cash replenishments to prevent phantom expenses and ensure Thai Revenue Dept audit readiness.",
    });
  }

  if (pettyCashDuplicateCount > 0) {
    alerts.push({
      id: "fraud-petty-cash-duplicates",
      severity: "warning",
      category: "petty_cash_anomaly",
      title: `${pettyCashDuplicateCount} Potential Duplicate Petty Cash Claim(s) Detected`,
      summary: `Found ${pettyCashDuplicateCount} case(s) where the same staff holder submitted identical expense amounts on the same calendar day.`,
      amountAtRisk: 0,
      count: pettyCashDuplicateCount,
      actors: duplicatePcGroups.map(([k]) => k.split("|")[0]).slice(0, 5),
      evidenceIds: duplicatePcGroups.flatMap(([, ids]) => ids).slice(0, 8),
      recommendation:
        "Verify whether these same-day identical petty cash claims are separate valid receipts or accidental/duplicate reimbursements.",
    });
  }

  // Signal E: Unpaid Completed Orders (Cash/COD Leakage)
  if (unpaidCompletedJobsCount > 0) {
    alerts.push({
      id: "fraud-unpaid-completed",
      severity: unpaidCompletedAmount >= 3000 || unpaidCompletedJobsCount >= 5 ? "critical" : "warning",
      category: "billing_leak",
      title: `${unpaidCompletedJobsCount} Completed Order(s) Still Unpaid (฿${Math.round(unpaidCompletedAmount).toLocaleString()} Uncollected)`,
      summary: `${unpaidCompletedJobsCount} orders were marked Completed/Delivered in the last ${safeDays} days without being settled in CSO or Shop POS.`,
      amountAtRisk: Math.round(unpaidCompletedAmount),
      count: unpaidCompletedJobsCount,
      actors: ["Branch POS / Rider COD"],
      evidenceIds: unpaidCompletedJobIds.map((id) => `#${id}`),
      recommendation:
        "Audit rider COD cash handovers and corporate credit flags on these completed orders immediately to rule out unremitted cash.",
    });
  }

  // Signal F: High Discount Overrides (>= 30%) or Refund Concentration
  if (highDiscountJobsCount > 0) {
    alerts.push({
      id: "fraud-high-discounts",
      severity: highDiscountJobsCount >= 8 ? "warning" : "info",
      category: "discount_refund_abuse",
      title: `${highDiscountJobsCount} Order(s) With Heavy Discount Overrides (≥30%)`,
      summary: `${highDiscountJobsCount} orders received a discount of 30% or more in the last ${safeDays} days.`,
      amountAtRisk: 0,
      count: highDiscountJobsCount,
      actors: Array.from(highDiscountActors).slice(0, 6),
      evidenceIds: highDiscountJobIds.map((id) => `#${id}`),
      recommendation:
        "Spot-check heavy discount orders to ensure they correspond to valid promotional campaigns or management-approved VIP concessions.",
    });
  }

  const totalAmountFlagged = alerts.reduce((s, a) => s + (a.amountAtRisk || 0), 0);
  const rawRisk =
    alerts.filter((a) => a.severity === "critical").length * 28 +
    alerts.filter((a) => a.severity === "warning").length * 12 +
    alerts.filter((a) => a.severity === "info").length * 4;
  const riskScore = Math.min(100, rawRisk);
  const riskLevel: "low" | "medium" | "high" =
    riskScore >= 55 ? "high" : riskScore >= 25 ? "medium" : "low";

  // ---------------------------------------------------------------------------
  // 3. SYSTEM-WIDE COMPLIANCE AUDIT (6 GOVERNANCE PILLARS)
  // ---------------------------------------------------------------------------
  const billCompliancePct =
    eligibleBillJobs > 0 ? Math.round((jobsWithBillNo / eligibleBillJobs) * 100) : 100;
  const photoCompliancePct =
    eligibleBillJobs > 0 ? Math.round((jobsWithPhotos / eligibleBillJobs) * 100) : 100;
  const pcReceiptCompliancePct =
    expenseTxs.length > 0
      ? Math.round(((expenseTxs.length - pettyCashNoReceiptCount) / expenseTxs.length) * 100)
      : 100;
  const corpTaxCompliancePct =
    corporateTotal > 0 ? Math.round((corporateWithTaxId / corporateTotal) * 100) : 100;

  const staleOpenShifts = shifts.filter(
    (s) => s.status === "open" && new Date(s.openedAt).getTime() < twentyFourHoursAgo.getTime()
  ).length;
  const shiftControlPct =
    shifts.length > 0
      ? Math.max(
          0,
          Math.round(((shifts.length - staleOpenShifts - shiftShortageCount) / shifts.length) * 100)
        )
      : 100;

  const walletGovernancePct =
    negativeWalletCount > 0 ? 50 : stalePendingWalletCount > 5 ? 75 : stalePendingWalletCount > 0 ? 90 : 100;

  const adminUsersCount = activeUsers.filter((u) =>
    ["admin", "superadmin"].includes(String(u.role || "").toLowerCase())
  ).length;
  const unassignedStaffCount = activeUsers.filter((u) => !u.department).length;
  const accessGovPct =
    activeUsers.length > 0
      ? Math.max(
          50,
          100 -
            (adminUsersCount > 5 ? 15 : 0) -
            Math.min(30, Math.round((unassignedStaffCount / activeUsers.length) * 40))
        )
      : 100;

  const checks: ComplianceCheckItem[] = [
    {
      id: "comp-bill-numbers",
      pillar: "Tax & Billing",
      title: "Bill / Receipt Number Issuance Compliance",
      status: billCompliancePct >= 95 ? "pass" : billCompliancePct >= 80 ? "warning" : "fail",
      ratePct: billCompliancePct,
      detail: `${jobsWithBillNo}/${eligibleBillJobs} processed/completed jobs have a valid Bill No. (${csoPaidShopUnpaidCount} CSO-paid vs Shop-unpaid sync gap(s)).`,
      actionRequired:
        billCompliancePct < 95
          ? "Require POS Bill No. entry before moving jobs into Washing/Delivery."
          : "All billing receipts are properly numbered.",
    },
    {
      id: "comp-petty-cash-docs",
      pillar: "Accounting Docs",
      title: "Petty Cash Tax-Receipt Documentation (Thai Accounting)",
      status: pcReceiptCompliancePct >= 95 ? "pass" : pcReceiptCompliancePct >= 75 ? "warning" : "fail",
      ratePct: pcReceiptCompliancePct,
      detail: `${expenseTxs.length - pettyCashNoReceiptCount}/${expenseTxs.length} petty cash expense claims have receipt photos attached.`,
      actionRequired:
        pettyCashNoReceiptCount > 0
          ? `Upload missing receipt photos for ${pettyCashNoReceiptCount} petty cash disbursement(s).`
          : "100% of petty cash expenses have receipt documentation.",
    },
    {
      id: "comp-cashier-shifts",
      pillar: "Cashier Controls",
      title: "POS Cashier Shift Closure & Cash Reconciliation",
      status: staleOpenShifts === 0 && shiftShortageCount === 0 ? "pass" : staleOpenShifts > 0 ? "fail" : "warning",
      ratePct: shiftControlPct,
      detail: `${staleOpenShifts} shift(s) open >24h without closing; ${shiftShortageCount} closed shift(s) with cash variance ≥ ฿50.`,
      actionRequired:
        staleOpenShifts > 0 || shiftShortageCount > 0
          ? "Enforce mandatory daily shift close at end of business day and reconcile cash variances."
          : "All cashier shifts are closed and reconciled on schedule.",
    },
    {
      id: "comp-wallet-gov",
      pillar: "Wallet Governance",
      title: "Customer Wallet Ledger & Approval Controls",
      status: negativeWalletCount > 0 ? "fail" : stalePendingWalletCount > 0 ? "warning" : "pass",
      ratePct: walletGovernancePct,
      detail: `${negativeWalletCount} negative wallet balance(s) (<฿0); ${stalePendingWalletCount} wallet approval(s) pending >24h.`,
      actionRequired:
        negativeWalletCount > 0 || stalePendingWalletCount > 0
          ? "Resolve negative member balances and clear pending wallet approvals within 24 hours."
          : "Wallet ledger balances and approvals are fully compliant.",
    },
    {
      id: "comp-service-proofs",
      pillar: "Service QC Proofs",
      title: "Garment Bag & Bill Photo Evidence Compliance",
      status: photoCompliancePct >= 85 ? "pass" : photoCompliancePct >= 65 ? "warning" : "fail",
      ratePct: photoCompliancePct,
      detail: `${jobsWithPhotos}/${eligibleBillJobs} processed jobs have Bag or Bill photo evidence uploaded.`,
      actionRequired:
        photoCompliancePct < 85
          ? "Remind branch intake staff & riders to upload bag/bill photos to protect against missing-item claims."
          : "Photo evidence coverage meets quality compliance standard.",
    },
    {
      id: "comp-access-tax",
      pillar: "Access & Security",
      title: "Role Governance & Corporate Tax ID Hygiene",
      status: corpTaxCompliancePct >= 80 && adminUsersCount <= 5 ? "pass" : "warning",
      ratePct: Math.round((corpTaxCompliancePct + accessGovPct) / 2),
      detail: `${adminUsersCount}/${activeUsers.length} active staff hold Admin/Superadmin privileges; ${corporateWithTaxId}/${corporateTotal} corporate clients have Tax IDs recorded.`,
      actionRequired:
        corporateWithTaxId < corporateTotal
          ? `Collect missing 13-digit Tax IDs for ${corporateTotal - corporateWithTaxId} corporate account(s) for 7% VAT invoicing.`
          : "Access roles and corporate tax profiles are cleanly maintained.",
    },
  ];

  const passCount = checks.filter((c) => c.status === "pass").length;
  const warningCount = checks.filter((c) => c.status === "warning").length;
  const failCount = checks.filter((c) => c.status === "fail").length;
  const complianceScore = Math.round(
    checks.reduce((s, c) => s + c.ratePct, 0) / Math.max(1, checks.length)
  );

  // ---------------------------------------------------------------------------
  // 4. FUTURE BUSINESS AUTOMATION ROADMAP
  // ---------------------------------------------------------------------------
  const automationReadiness: AutomationOpportunityItem[] = [
    {
      id: "auto-whatsapp-line-cs",
      area: "Customer Service (CSO)",
      title: "AI Auto-Replies & Booking Capture (WhatsApp Cloud API + LINE OA)",
      status: socialMsgCount >= 50 ? "ready_next" : "learning",
      liveMetric: `${socialMsgCount.toLocaleString()} social chat messages synced (${safeDays}d)`,
      description:
        "Train on live WhatsApp/LINE transcripts so AI can auto-quote prices, answer pickup status, and draft new laundry orders from chat.",
    },
    {
      id: "auto-dispatch",
      area: "Logistics & Fleet",
      title: "Autonomous Rider Auto-Dispatch & Route Optimization",
      status: "active",
      liveMetric: `${jobs.length.toLocaleString()} jobs routed (${safeDays}d)`,
      description:
        "Auto-assign pickup and delivery riders by branch zone, express priority, and live rider load with Telegram SLA delay escalations.",
    },
    {
      id: "auto-fraud-recon",
      area: "Finance & Fraud Control",
      title: "Automated Daily Cash, Wallet & Petty Cash Reconciliation",
      status: "ready_next",
      liveMetric: `${alerts.length} active risk signal(s) monitored`,
      description:
        "Automatically flag ADJUST_ADD credits, UNLOCK_PAID overrides, cash shift variances, and missing petty cash receipts to Management Telegram.",
    },
    {
      id: "auto-supply-restock",
      area: "Inventory & Procurement",
      title: "Predictive Chemical & Supply Monthly Auto-Restock",
      status: "active",
      liveMetric: `฿${Math.round(supplyChemicalSpendInWindow).toLocaleString()} chemical spend tracked (${safeDays}d)`,
      description:
        "Track storefront stock counts monthly, compute average chemical cost per job, and auto-generate low-stock PO drafts for Head Office.",
    },
    {
      id: "auto-recurring-crm",
      area: "Retention & Revenue",
      title: "Automated Recurring Pickup Orders & Member Top-Up Reminders",
      status: "active",
      liveMetric: `${completedOrders.toLocaleString()} completed orders (฿${avgOrderValue.toLocaleString()} AOV)`,
      description:
        "Auto-create scheduled recurring orders and proactively notify members when their wallet balance drops below their average order value.",
    },
  ];

  return {
    generatedAt: now.toISOString(),
    windowDays: safeDays,
    financialAnalytics: {
      totalRevenue: Math.round(totalRevenue),
      completedOrders,
      avgOrderValue,
      cancelledOrders,
      cancelRatePct,
      totalRefundAmount: Math.round(totalRefundAmount),
      refundCount: refunds.length,
      totalPettyCashExpense: Math.round(totalPettyCashExpense),
      pettyCashExpenseCount: expenseTxs.length,
      pettyCashTopCategories: Array.from(pcCatMap.values())
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 6)
        .map((c) => ({ ...c, amount: Math.round(c.amount) })),
      supplyChemicalSpendInWindow: Math.round(supplyChemicalSpendInWindow),
      supplyTotalSpendInWindow: Math.round(supplyTotalSpendInWindow),
      paymentChannelBreakdown: Array.from(channelMap.values())
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 8)
        .map((c) => ({ ...c, amount: Math.round(c.amount) })),
    },
    fraudWatch: {
      riskScore,
      riskLevel,
      totalAmountFlagged: Math.round(totalAmountFlagged),
      alerts,
      metrics: {
        walletAdjustAddCount,
        walletAdjustAddAmount: Math.round(walletAdjustAddAmount),
        walletTopupCount,
        walletUnlockPaidCount,
        shiftShortageCount,
        shiftShortageTotal: Math.round(shiftShortageTotal),
        pettyCashNoReceiptCount,
        pettyCashNoReceiptAmount: Math.round(pettyCashNoReceiptAmount),
        pettyCashDuplicateCount,
        highDiscountJobsCount,
        unpaidCompletedJobsCount,
        unpaidCompletedAmount: Math.round(unpaidCompletedAmount),
      },
    },
    complianceAudit: {
      complianceScore,
      passCount,
      warningCount,
      failCount,
      checks,
    },
    automationReadiness,
  };
}
