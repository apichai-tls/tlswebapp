import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveRequestUser, canAccessFinancialData } from "@/lib/server-auth";
import { isThirdPartyRiderId } from "@/lib/third-party-vendor";
import { normalizePaymentChannel } from "@/lib/sales-forecast-engine";

export const dynamic = "force-dynamic";

type FinancePeriod = "this_month" | "last_month" | "this_year" | "all_time";
type CustomerSegment = "all" | "retail" | "corporate" | "member" | "vip";

const BKK_OFFSET_MS = 7 * 60 * 60 * 1000;

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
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

function resolvePeriodRangeBkk(period: FinancePeriod): {
  start: Date | null;
  end: Date | null;
} {
  if (period === "all_time") {
    return { start: null, end: null };
  }

  const nowBkk = new Date(Date.now() + BKK_OFFSET_MS);
  const year = nowBkk.getUTCFullYear();
  const month = nowBkk.getUTCMonth();

  if (period === "this_month") {
    return {
      start: new Date(Date.UTC(year, month, 1) - BKK_OFFSET_MS),
      end: new Date(Date.UTC(year, month + 1, 1) - BKK_OFFSET_MS),
    };
  }
  if (period === "last_month") {
    return {
      start: new Date(Date.UTC(year, month - 1, 1) - BKK_OFFSET_MS),
      end: new Date(Date.UTC(year, month, 1) - BKK_OFFSET_MS),
    };
  }
  // this_year
  return {
    start: new Date(Date.UTC(year, 0, 1) - BKK_OFFSET_MS),
    end: new Date(Date.UTC(year + 1, 0, 1) - BKK_OFFSET_MS),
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
      return NextResponse.json(
        { error: "Forbidden: Account is deactivated" },
        { status: 403 }
      );
    }
    if (!canAccessFinancialData(user)) {
      return NextResponse.json(
        { error: "Forbidden: Insufficient permissions for financial summary" },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const rawPeriod = (searchParams.get("period") || "this_month").trim();
    const period: FinancePeriod = (
      ["this_month", "last_month", "this_year", "all_time"].includes(rawPeriod)
        ? rawPeriod
        : "this_month"
    ) as FinancePeriod;

    const rawBranchId = (searchParams.get("branchId") || "ALL").trim();
    const rawSegment = (searchParams.get("segment") || "all").trim();
    const segment: CustomerSegment = (
      ["all", "retail", "corporate", "member", "vip"].includes(rawSegment)
        ? rawSegment
        : "all"
    ) as CustomerSegment;

    // Enforce branch access restrictions (including virtual "BANGKOK ONLINE" / "PATTAYA ONLINE" / "ONLINE" filters)
    const allShops = await prisma.shopLocation.findMany({
      select: { id: true, name: true, area: true },
    });
    const onlineFilter = {
      AND: [
        { OR: [{ source: null }, { source: { not: "pos" } }] },
        { OR: [{ type: null }, { type: { not: "in_store" } }] },
      ],
    };

    let branchFilter: Record<string, any> = {};
    const selectedShop = rawBranchId !== "ALL" ? allShops.find((s) => s.id === rawBranchId) : undefined;
    const isVirtualOnlineShop = Boolean(
      selectedShop && selectedShop.name.toLowerCase().includes("online")
    );

    if (rawBranchId.toUpperCase() === "ONLINE") {
      branchFilter =
        user.allowedBranchIds !== "ALL"
          ? { branchId: { in: user.allowedBranchIds }, ...onlineFilter }
          : onlineFilter;
    } else if (isVirtualOnlineShop && selectedShop) {
      const targetArea = (selectedShop.area || "").toUpperCase();
      let areaShopIds = allShops
        .filter((s) => (s.area || "").toUpperCase() === targetArea)
        .map((s) => s.id);
      if (user.allowedBranchIds !== "ALL") {
        areaShopIds = areaShopIds.filter((id) => user.allowedBranchIds.includes(id));
        if (areaShopIds.length === 0) {
          return NextResponse.json({
            success: true,
            period,
            branchId: rawBranchId,
            segment,
            completedCount: 0,
            grossRevenue: 0,
            memberUsage: 0,
            memberUsageOrders: 0,
            riderCommissions: 0,
            netPlatformEarnings: 0,
            unpaidCompletedCount: 0,
            unpaidCompletedAmount: 0,
          });
        }
      }
      branchFilter = { branchId: { in: areaShopIds }, ...onlineFilter };
    } else if (user.allowedBranchIds !== "ALL") {
      if (rawBranchId !== "ALL") {
        if (!user.allowedBranchIds.includes(rawBranchId)) {
          return NextResponse.json({
            success: true,
            period,
            branchId: rawBranchId,
            segment,
            completedCount: 0,
            grossRevenue: 0,
            memberUsage: 0,
            memberUsageOrders: 0,
            riderCommissions: 0,
            netPlatformEarnings: 0,
            unpaidCompletedCount: 0,
            unpaidCompletedAmount: 0,
          });
        }
        branchFilter = { branchId: rawBranchId };
      } else {
        branchFilter = { branchId: { in: user.allowedBranchIds } };
      }
    } else if (rawBranchId !== "ALL") {
      branchFilter = { branchId: rawBranchId };
    }

    const { start, end } = resolvePeriodRangeBkk(period);

    const whereClause: any = {
      AND: [
        { status: "completed" },
        branchFilter,
        ...(start && end
          ? [
              {
                OR: [
                  { completedAt: { gte: start, lt: end } },
                  { completedAt: null, createdAt: { gte: start, lt: end } },
                ],
              },
            ]
          : []),
      ],
    };

    const completedJobs = await prisma.job.findMany({
      where: whereClause,
      select: {
        id: true,
        status: true,
        isPaid: true,
        isShopPaid: true,
        totalAmount: true,
        pickupCommission: true,
        deliveryCommission: true,
        pickupRiderId: true,
        deliveryRiderId: true,
        customerId: true,
        customerPhone: true,
        paymentChannel: true,
        paymentMethod: true,
        itemsJson: true,
        remark: true,
        adminNotesJson: true,
        refundedFromId: true,
      },
    });

    // Exclude Top-Up records
    let filtered = completedJobs.filter((j) => !isTopUpJobRecord(j));

    // Apply Customer Segment filter if requested
    if (segment !== "all" && filtered.length > 0) {
      const customers = await prisma.customer.findMany({
        select: {
          id: true,
          phone: true,
          secondaryPhone: true,
          isCorporate: true,
          isVIP: true,
          isMember: true,
          tier: true,
          creditBalance: true,
        },
      });

      const customerIdMap = new Map<string, (typeof customers)[number]>();
      const customerPhoneMap = new Map<string, (typeof customers)[number]>();
      for (const c of customers) {
        if (c.id) customerIdMap.set(c.id, c);
        const p1 = (c.phone || "").replace(/\D/g, "");
        if (p1.length >= 8) customerPhoneMap.set(p1.slice(-9), c);
        const p2 = (c.secondaryPhone || "").replace(/\D/g, "");
        if (p2.length >= 8) customerPhoneMap.set(p2.slice(-9), c);
      }

      filtered = filtered.filter((job) => {
        let c = job.customerId ? customerIdMap.get(job.customerId) : undefined;
        if (!c) {
          const cleanPhone = (job.customerPhone || "").replace(/\D/g, "");
          if (cleanPhone.length >= 8) {
            c = customerPhoneMap.get(cleanPhone.slice(-9));
          }
        }
        const isCorp = Boolean(c && (c.isCorporate || c.tier === "corporate"));
        const isVIP = Boolean(c && (c.isVIP || c.tier === "vip"));
        const isMember = Boolean(
          (c && (c.isMember || (c.creditBalance ?? 0) > 0)) ||
            (job.paymentChannel || "").toLowerCase().includes("member") ||
            (job.paymentMethod || "").toLowerCase().includes("credit")
        );

        if (segment === "corporate") return isCorp;
        if (segment === "retail") return !isCorp;
        if (segment === "member") return isMember;
        if (segment === "vip") return isVIP;
        return true;
      });
    }

    // Split paid vs unpaid completed orders (exclude unpaid completed orders from financial totals)
    const paidCompleted = filtered.filter((j) => Boolean(j.isPaid || j.isShopPaid));
    const unpaidCompleted = filtered.filter((j) => !j.isPaid && !j.isShopPaid);
    const unpaidCompletedAmount = round2(
      unpaidCompleted.reduce((s, j) => s + Math.max(0, Number(j.totalAmount) || 0), 0)
    );

    // Fetch actual recorded RiderTransaction commission payouts for these paid completed jobs (chunked for safety)
    const txCommissionByJobId = new Map<string, number>();
    const jobIds = paidCompleted.map((j) => j.id);
    const CHUNK_SIZE = 4000;
    for (let i = 0; i < jobIds.length; i += CHUNK_SIZE) {
      const chunk = jobIds.slice(i, i + CHUNK_SIZE);
      const grouped = await prisma.riderTransaction.groupBy({
        by: ["jobId"],
        where: {
          jobId: { in: chunk },
          type: { in: ["commission_pickup", "commission_delivery"] },
        },
        _sum: {
          amount: true,
        },
      });
      for (const row of grouped) {
        if (row.jobId) {
          txCommissionByJobId.set(
            row.jobId,
            Math.max(0, Number(row._sum.amount) || 0)
          );
        }
      }
    }

    let grossRevenueSum = 0;
    let memberUsageSum = 0;
    let memberUsageOrders = 0;
    let riderCommissionsSum = 0;

    for (const job of paidCompleted) {
      grossRevenueSum += Math.max(0, Number(job.totalAmount) || 0);

      const usedMember = extractMemberUsageAmount(job);
      if (usedMember > 0) {
        memberUsageSum += usedMember;
        memberUsageOrders += 1;
      }

      if (txCommissionByJobId.has(job.id)) {
        riderCommissionsSum += txCommissionByJobId.get(job.id) || 0;
      } else if (!isZeroCommissionJob(job)) {
        const pickupComm = isThirdPartyRiderId(job.pickupRiderId)
          ? 0
          : Math.max(0, Number(job.pickupCommission) || 0);
        const deliveryComm = isThirdPartyRiderId(job.deliveryRiderId)
          ? 0
          : Math.max(0, Number(job.deliveryCommission) || 0);
        riderCommissionsSum += pickupComm + deliveryComm;
      }
    }

    const grossRevenue = round2(grossRevenueSum);
    const memberUsage = round2(memberUsageSum);
    const riderCommissions = round2(riderCommissionsSum);
    const netPlatformEarnings = round2(grossRevenue - memberUsage - riderCommissions);

    return NextResponse.json(
      {
        success: true,
        period,
        branchId: rawBranchId,
        segment,
        completedCount: paidCompleted.length,
        grossRevenue,
        memberUsage,
        memberUsageOrders,
        riderCommissions,
        netPlatformEarnings,
        unpaidCompletedCount: unpaidCompleted.length,
        unpaidCompletedAmount,
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (err: any) {
    console.error("[GET /api/dashboard/financial-summary] Error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to compute financial summary" },
      { status: 500 }
    );
  }
}
