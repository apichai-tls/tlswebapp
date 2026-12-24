import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveRequestUser, canAccessFinancialData } from "@/lib/server-auth";
import { isThirdPartyRiderId } from "@/lib/third-party-vendor";
import { normalizePaymentChannel } from "@/lib/sales-forecast-engine";

export const dynamic = "force-dynamic";

const BKK_OFFSET_MS = 7 * 60 * 60 * 1000;
const SNAPSHOT_PREFIX = "orders_report_snapshot:";

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function toBkkDateKey(d: Date): string {
  const bkk = new Date(d.getTime() + BKK_OFFSET_MS);
  const y = bkk.getUTCFullYear();
  const m = String(bkk.getUTCMonth() + 1).padStart(2, "0");
  const day = String(bkk.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toBkkMonthKey(d: Date): string {
  const bkk = new Date(d.getTime() + BKK_OFFSET_MS);
  const y = bkk.getUTCFullYear();
  const m = String(bkk.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function isTopUpJobRecord(job: {
  id: string;
  status: string;
  itemsJson: string | null;
}): boolean {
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
      // ignore invalid JSON
    }
  }
  return false;
}

function isZeroCommissionJob(job: {
  refundedFromId?: string | null;
  paymentChannel?: string | null;
  remark?: string | null;
  adminNotesJson?: string | null;
}): boolean {
  if (job.refundedFromId) return true;
  if (job.paymentChannel === "Rewash / No Charge") return true;
  if (
    typeof job.remark === "string" &&
    (/\bRewash\b/i.test(job.remark) || /\bNo Rider Comm\b/i.test(job.remark))
  ) {
    return true;
  }
  if (job.adminNotesJson) {
    try {
      const parsed = JSON.parse(job.adminNotesJson);
      if (parsed && (parsed.isRewash === true || parsed.noRiderCommission === true)) {
        return true;
      }
    } catch {
      // ignore invalid JSON
    }
  }
  return false;
}

function extractMemberUsageAmount(job: {
  totalAmount?: number | null;
  paymentChannel?: string | null;
  paymentMethod?: string | null;
  adminNotesJson?: string | null;
}): number {
  const total = Math.max(0, Number(job.totalAmount) || 0);
  if (total <= 0) return 0;

  if (job.adminNotesJson) {
    try {
      const parsed = JSON.parse(job.adminNotesJson);
      if (Array.isArray(parsed?.payments) && parsed.payments.length > 0) {
        let memberSum = 0;
        for (const p of parsed.payments) {
          const amt = Math.max(0, Number(p?.amount) || 0);
          if (amt <= 0) continue;
          const ch = normalizePaymentChannel(
            p?.channel ||
            (job.paymentChannel && job.paymentChannel !== "Split Payment" ? job.paymentChannel : undefined) ||
            p?.method
          );
          if (ch === "Deduct Member") {
            memberSum += amt;
          }
        }
        return Math.min(total, memberSum);
      }
    } catch {
      // ignore invalid JSON
    }
  }

  const ch = normalizePaymentChannel(job.paymentChannel || job.paymentMethod);
  return ch === "Deduct Member" ? total : 0;
}

export interface OrdersReportRow {
  periodKey: string; // YYYY-MM-DD (daily) or YYYY-MM (monthly)
  newOrders: number;
  newOrdersAmount: number;
  onlineOrders: number;
  posOrders: number;
  completedOrders: number;
  grossRevenue: number;
  memberUsage: number;
  riderCommissions: number;
  netPlatformEarnings: number;
  unpaidNotCompleted: number;
  unpaidNotCompletedAmount: number;
  openNotCompleted: number;
  openNotCompletedAmount: number;
  cancelledOrders: number;
  recordedSnapshot?: RecordedOrderSnapshot | null;
}

export interface RecordedOrderSnapshot {
  key: string;
  granularity: "daily" | "monthly";
  periodKey: string;
  branchId: string;
  recordedAt: string;
  recordedBy: string;
  note?: string;
  metrics: Omit<OrdersReportRow, "recordedSnapshot">;
}

function createEmptyRow(periodKey: string): OrdersReportRow {
  return {
    periodKey,
    newOrders: 0,
    newOrdersAmount: 0,
    onlineOrders: 0,
    posOrders: 0,
    completedOrders: 0,
    grossRevenue: 0,
    memberUsage: 0,
    riderCommissions: 0,
    netPlatformEarnings: 0,
    unpaidNotCompleted: 0,
    unpaidNotCompletedAmount: 0,
    openNotCompleted: 0,
    openNotCompletedAmount: 0,
    cancelledOrders: 0,
    recordedSnapshot: null,
  };
}

function finalizeRow(r: OrdersReportRow): OrdersReportRow {
  const grossRevenue = round2(r.grossRevenue);
  const memberUsage = round2(r.memberUsage);
  const riderCommissions = round2(r.riderCommissions);
  return {
    ...r,
    newOrdersAmount: round2(r.newOrdersAmount),
    grossRevenue,
    memberUsage,
    riderCommissions,
    netPlatformEarnings: round2(grossRevenue - memberUsage - riderCommissions),
    unpaidNotCompletedAmount: round2(r.unpaidNotCompletedAmount),
    openNotCompletedAmount: round2(r.openNotCompletedAmount),
  };
}

async function buildBranchWhere(
  allowedBranchIds: string[] | "ALL",
  requestedBranchId: string
): Promise<{
  blocked: boolean;
  where: Record<string, any>;
  effectiveBranchKey: string;
}> {
  const clean = requestedBranchId && requestedBranchId !== "all" ? requestedBranchId : "ALL";
  const allShops = await prisma.shopLocation.findMany({
    select: { id: true, name: true, area: true },
  });

  const onlineFilter = {
    AND: [
      { OR: [{ source: null }, { source: { not: "pos" } }] },
      { OR: [{ type: null }, { type: { not: "in_store" } }] },
    ],
  };

  // Special virtual option: "ONLINE" (all online orders across allowed branches)
  if (clean.toUpperCase() === "ONLINE") {
    if (allowedBranchIds !== "ALL") {
      return {
        blocked: false,
        where: { branchId: { in: allowedBranchIds }, ...onlineFilter },
        effectiveBranchKey: "ONLINE",
      };
    }
    return {
      blocked: false,
      where: onlineFilter,
      effectiveBranchKey: "ONLINE",
    };
  }

  // Check if the selected branch is a virtual "ONLINE" shop (e.g. "BANGKOK ONLINE", "PATTAYA ONLINE")
  const selectedShop = clean !== "ALL" ? allShops.find((s) => s.id === clean) : undefined;
  const isVirtualOnlineShop = Boolean(
    selectedShop && selectedShop.name.toLowerCase().includes("online")
  );

  if (isVirtualOnlineShop && selectedShop) {
    const targetArea = (selectedShop.area || "").toUpperCase();
    let areaShopIds = allShops
      .filter((s) => (s.area || "").toUpperCase() === targetArea)
      .map((s) => s.id);

    if (allowedBranchIds !== "ALL") {
      areaShopIds = areaShopIds.filter((id) => allowedBranchIds.includes(id));
      if (areaShopIds.length === 0) {
        return { blocked: true, where: {}, effectiveBranchKey: clean };
      }
    }

    return {
      blocked: false,
      where: {
        branchId: { in: areaShopIds },
        ...onlineFilter,
      },
      effectiveBranchKey: clean,
    };
  }

  if (allowedBranchIds !== "ALL") {
    if (clean !== "ALL") {
      if (!allowedBranchIds.includes(clean)) {
        return { blocked: true, where: {}, effectiveBranchKey: clean };
      }
      return { blocked: false, where: { branchId: clean }, effectiveBranchKey: clean };
    }
    return {
      blocked: false,
      where: { branchId: { in: allowedBranchIds } },
      effectiveBranchKey: allowedBranchIds.length === 1 ? allowedBranchIds[0] : "ALL",
    };
  }
  if (clean !== "ALL") {
    return { blocked: false, where: { branchId: clean }, effectiveBranchKey: clean };
  }
  return { blocked: false, where: {}, effectiveBranchKey: "ALL" };
}

async function computeReportRows(params: {
  granularity: "daily" | "monthly";
  monthParam: string; // YYYY-MM
  yearParam: number; // YYYY
  branchWhere: Record<string, any>;
  effectiveBranchKey: string;
}): Promise<{
  rows: OrdersReportRow[];
  totals: Omit<OrdersReportRow, "periodKey" | "recordedSnapshot">;
  liveOpenBacklog: {
    openNotCompleted: number;
    openNotCompletedAmount: number;
    unpaidNotCompleted: number;
    unpaidNotCompletedAmount: number;
  };
}> {
  const { granularity, monthParam, yearParam, branchWhere, effectiveBranchKey } = params;

  let rangeStart: Date;
  let rangeEnd: Date;
  const rowMap = new Map<string, OrdersReportRow>();

  if (granularity === "daily") {
    const [yStr, mStr] = monthParam.split("-");
    const y = Number(yStr) || new Date(Date.now() + BKK_OFFSET_MS).getUTCFullYear();
    const m = (Number(mStr) || 1) - 1;
    rangeStart = new Date(Date.UTC(y, m, 1) - BKK_OFFSET_MS);
    rangeEnd = new Date(Date.UTC(y, m + 1, 1) - BKK_OFFSET_MS);

    const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${y}-${String(m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      rowMap.set(key, createEmptyRow(key));
    }
  } else {
    rangeStart = new Date(Date.UTC(yearParam, 0, 1) - BKK_OFFSET_MS);
    rangeEnd = new Date(Date.UTC(yearParam + 1, 0, 1) - BKK_OFFSET_MS);
    for (let m = 1; m <= 12; m++) {
      const key = `${yearParam}-${String(m).padStart(2, "0")}`;
      rowMap.set(key, createEmptyRow(key));
    }
  }

  // Fetch all jobs either created in range OR completed in range
  const jobs = await prisma.job.findMany({
    where: {
      AND: [
        branchWhere,
        {
          OR: [
            { createdAt: { gte: rangeStart, lt: rangeEnd } },
            { status: "completed", completedAt: { gte: rangeStart, lt: rangeEnd } },
          ],
        },
      ],
    },
    select: {
      id: true,
      status: true,
      source: true,
      type: true,
      totalAmount: true,
      isPaid: true,
      isShopPaid: true,
      pickupCommission: true,
      deliveryCommission: true,
      pickupRiderId: true,
      deliveryRiderId: true,
      paymentChannel: true,
      paymentMethod: true,
      itemsJson: true,
      remark: true,
      adminNotesJson: true,
      refundedFromId: true,
      createdAt: true,
      completedAt: true,
    },
  });

  const nonTopupJobs = jobs.filter((j) => !isTopUpJobRecord(j));

  // Fetch RiderTransaction commissions for paid completed jobs in range
  const completedIdsInRange: string[] = [];
  for (const j of nonTopupJobs) {
    if (j.status !== "completed" || (!j.isPaid && !j.isShopPaid)) continue;
    const compDate = j.completedAt || j.createdAt;
    if (compDate >= rangeStart && compDate < rangeEnd) {
      completedIdsInRange.push(j.id);
    }
  }

  const txCommissionByJobId = new Map<string, number>();
  const CHUNK_SIZE = 4000;
  for (let i = 0; i < completedIdsInRange.length; i += CHUNK_SIZE) {
    const chunk = completedIdsInRange.slice(i, i + CHUNK_SIZE);
    const grouped = await prisma.riderTransaction.groupBy({
      by: ["jobId"],
      where: {
        jobId: { in: chunk },
        type: { in: ["commission_pickup", "commission_delivery"] },
      },
      _sum: { amount: true },
    });
    for (const row of grouped) {
      if (row.jobId) {
        txCommissionByJobId.set(row.jobId, Math.max(0, Number(row._sum.amount) || 0));
      }
    }
  }

  // Aggregate into rows
  for (const j of nonTopupJobs) {
    const amt = Math.max(0, Number(j.totalAmount) || 0);
    const isPaid = Boolean(j.isPaid || j.isShopPaid);
    const isPos = j.source === "pos" || j.type === "in_store";
    const isCancelled = j.status === "cancel" || j.status === "return";

    // A. Creation-date metrics (New Orders, Online/POS, Cancelled, Created-then-still-open)
    if (j.createdAt >= rangeStart && j.createdAt < rangeEnd) {
      const createdKey =
        granularity === "daily" ? toBkkDateKey(j.createdAt) : toBkkMonthKey(j.createdAt);
      const row = rowMap.get(createdKey);
      if (row) {
        if (isCancelled) {
          row.cancelledOrders += 1;
        } else {
          row.newOrders += 1;
          row.newOrdersAmount += amt;
          if (isPos) row.posOrders += 1;
          else row.onlineOrders += 1;

          if (j.status !== "completed") {
            row.openNotCompleted += 1;
            row.openNotCompletedAmount += amt;
            if (!isPaid) {
              row.unpaidNotCompleted += 1;
              row.unpaidNotCompletedAmount += amt;
            }
          }
        }
      }
    }

    // B. Completion-date metrics (Paid Completed Orders, Gross Revenue, Member Usage, Rider Comm, Net Earnings)
    if (j.status === "completed" && isPaid) {
      const compDate = j.completedAt || j.createdAt;
      if (compDate >= rangeStart && compDate < rangeEnd) {
        const compKey =
          granularity === "daily" ? toBkkDateKey(compDate) : toBkkMonthKey(compDate);
        const row = rowMap.get(compKey);
        if (row) {
          row.completedOrders += 1;
          row.grossRevenue += amt;
          row.memberUsage += extractMemberUsageAmount(j);

          if (txCommissionByJobId.has(j.id)) {
            row.riderCommissions += txCommissionByJobId.get(j.id) || 0;
          } else if (!isZeroCommissionJob(j)) {
            const pickupComm = isThirdPartyRiderId(j.pickupRiderId)
              ? 0
              : Math.max(0, Number(j.pickupCommission) || 0);
            const deliveryComm = isThirdPartyRiderId(j.deliveryRiderId)
              ? 0
              : Math.max(0, Number(j.deliveryCommission) || 0);
            row.riderCommissions += pickupComm + deliveryComm;
          }
        }
      }
    }
  }

  // Load saved snapshots from Setting table for this granularity & branch
  const snapPrefix = `${SNAPSHOT_PREFIX}${granularity}:`;
  const savedSettings = await prisma.setting.findMany({
    where: {
      key: { startsWith: snapPrefix },
    },
  });

  const snapshotByPeriodKey = new Map<string, RecordedOrderSnapshot>();
  for (const s of savedSettings) {
    try {
      const parsed = JSON.parse(s.value) as RecordedOrderSnapshot;
      if (parsed && parsed.branchId === effectiveBranchKey && parsed.periodKey) {
        snapshotByPeriodKey.set(parsed.periodKey, parsed);
      }
    } catch {
      // ignore
    }
  }

  // Compute live all-time open backlog (regardless of selected month/year)
  const openJobs = await prisma.job.findMany({
    where: {
      AND: [
        branchWhere,
        { status: { notIn: ["completed", "topup", "cancel", "return"] } },
      ],
    },
    select: {
      id: true,
      status: true,
      totalAmount: true,
      isPaid: true,
      isShopPaid: true,
      itemsJson: true,
    },
  });

  let liveOpenNotCompleted = 0;
  let liveOpenNotCompletedAmount = 0;
  let liveUnpaidNotCompleted = 0;
  let liveUnpaidNotCompletedAmount = 0;

  for (const oj of openJobs) {
    if (isTopUpJobRecord(oj)) continue;
    const amt = Math.max(0, Number(oj.totalAmount) || 0);
    liveOpenNotCompleted += 1;
    liveOpenNotCompletedAmount += amt;
    if (!oj.isPaid && !oj.isShopPaid) {
      liveUnpaidNotCompleted += 1;
      liveUnpaidNotCompletedAmount += amt;
    }
  }

  const rows = Array.from(rowMap.values()).map((r) => {
    const finalized = finalizeRow(r);
    finalized.recordedSnapshot = snapshotByPeriodKey.get(r.periodKey) || null;
    return finalized;
  });

  const totalsAcc = createEmptyRow("TOTAL");
  for (const r of rows) {
    totalsAcc.newOrders += r.newOrders;
    totalsAcc.newOrdersAmount += r.newOrdersAmount;
    totalsAcc.onlineOrders += r.onlineOrders;
    totalsAcc.posOrders += r.posOrders;
    totalsAcc.completedOrders += r.completedOrders;
    totalsAcc.grossRevenue += r.grossRevenue;
    totalsAcc.memberUsage += r.memberUsage;
    totalsAcc.riderCommissions += r.riderCommissions;
    totalsAcc.unpaidNotCompleted += r.unpaidNotCompleted;
    totalsAcc.unpaidNotCompletedAmount += r.unpaidNotCompletedAmount;
    totalsAcc.openNotCompleted += r.openNotCompleted;
    totalsAcc.openNotCompletedAmount += r.openNotCompletedAmount;
    totalsAcc.cancelledOrders += r.cancelledOrders;
  }
  const finalizedTotals = finalizeRow(totalsAcc);
  const { periodKey: _pk, recordedSnapshot: _rs, ...totals } = finalizedTotals;

  return {
    rows,
    totals,
    liveOpenBacklog: {
      openNotCompleted: liveOpenNotCompleted,
      openNotCompletedAmount: round2(liveOpenNotCompletedAmount),
      unpaidNotCompleted: liveUnpaidNotCompleted,
      unpaidNotCompletedAmount: round2(liveUnpaidNotCompletedAmount),
    },
  };
}

export async function GET(request: NextRequest) {
  try {
    const { user, explicitCredentialsProvided } = await resolveRequestUser(request);
    if (!user) {
      return NextResponse.json(
        {
          error: explicitCredentialsProvided
            ? "Unauthorized: Invalid or expired staff session"
            : "Unauthorized: Valid server-verified staff session required",
        },
        { status: 401 }
      );
    }
    if (!user.isActive) {
      return NextResponse.json({ error: "Forbidden: Account deactivated" }, { status: 403 });
    }
    if (!canAccessFinancialData(user)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const granularity = searchParams.get("granularity") === "monthly" ? "monthly" : "daily";
    const nowBkk = new Date(Date.now() + BKK_OFFSET_MS);
    const defaultMonth = `${nowBkk.getUTCFullYear()}-${String(nowBkk.getUTCMonth() + 1).padStart(2, "0")}`;
    const defaultYear = nowBkk.getUTCFullYear();

    const rawMonth = (searchParams.get("month") || defaultMonth).trim();
    const monthParam = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : defaultMonth;
    const rawYear = Number(searchParams.get("year") || defaultYear);
    const yearParam = Number.isInteger(rawYear) && rawYear >= 2020 && rawYear <= 2100 ? rawYear : defaultYear;
    const rawBranchId = (searchParams.get("branchId") || "ALL").trim();

    const { blocked, where: branchWhere, effectiveBranchKey } = await buildBranchWhere(
      user.allowedBranchIds,
      rawBranchId
    );
    if (blocked) {
      return NextResponse.json({
        success: true,
        granularity,
        month: monthParam,
        year: yearParam,
        branchId: effectiveBranchKey,
        rows: [],
        totals: finalizeRow(createEmptyRow("TOTAL")),
        liveOpenBacklog: {
          openNotCompleted: 0,
          openNotCompletedAmount: 0,
          unpaidNotCompleted: 0,
          unpaidNotCompletedAmount: 0,
        },
        recordedSnapshots: [],
      });
    }

    const { rows, totals, liveOpenBacklog } = await computeReportRows({
      granularity,
      monthParam,
      yearParam,
      branchWhere,
      effectiveBranchKey,
    });

    return NextResponse.json(
      {
        success: true,
        granularity,
        month: monthParam,
        year: yearParam,
        branchId: effectiveBranchKey,
        rows,
        totals,
        liveOpenBacklog,
        recordedSnapshots: [],
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (err: any) {
    console.error("[GET /api/reports/daily-monthly-orders] Error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to load daily & monthly orders report" },
      { status: 500 }
    );
  }
}
