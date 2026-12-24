import { NextRequest, NextResponse } from "next/server";
import { startOfDay, endOfDay, subDays, differenceInCalendarDays } from "date-fns";
import { prisma } from "@/lib/prisma";
import { resolveRequestUser, canAccessFinancialData } from "@/lib/server-auth";
import { normalizePaymentChannel } from "@/lib/sales-forecast-engine";
import { getJobProcessingBranchId } from "@/lib/utils";

export const dynamic = "force-dynamic";

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function isTopUpJobRecord(job: { id: string; status: string; itemsJson: string | null }): boolean {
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

function extractJobPayments(job: {
  totalAmount: number | null;
  paymentChannel: string | null;
  paymentMethod: string | null;
  adminNotesJson: string | null;
}): Array<{ channel: string; amount: number; isMemberRedemption: boolean }> {
  const total = Math.max(0, Number(job.totalAmount) || 0);
  if (job.adminNotesJson) {
    try {
      const parsed = JSON.parse(job.adminNotesJson);
      if (Array.isArray(parsed?.payments) && parsed.payments.length > 0) {
        const list = parsed.payments
          .map((p: any) => {
            const amt = Math.max(0, Number(p?.amount) || 0);
            const ch = normalizePaymentChannel(
              p?.channel ||
              (job.paymentChannel && job.paymentChannel !== "Split Payment" ? job.paymentChannel : undefined) ||
              p?.method
            );
            return {
              channel: ch,
              amount: amt,
              isMemberRedemption: ch === "Deduct Member",
            };
          })
          .filter((p: any) => p.amount > 0);
        if (list.length > 0) return list;
      }
    } catch {
      // ignore
    }
  }
  const ch = normalizePaymentChannel(job.paymentChannel || job.paymentMethod);
  return [
    {
      channel: ch,
      amount: total,
      isMemberRedemption: ch === "Deduct Member",
    },
  ];
}

function isPattayaLocation(params: {
  branchArea?: string | null;
  branchName?: string | null;
  pickupLocation?: string | null;
  dropoffLocation?: string | null;
  lat?: number | null;
  lng?: number | null;
}): boolean {
  if ((params.branchArea || "").toUpperCase() === "PTY") return true;
  const text = `${params.branchName || ""} ${params.pickupLocation || ""} ${params.dropoffLocation || ""}`.toLowerCase();
  if (
    text.includes("pattaya") ||
    text.includes("พัทยา") ||
    text.includes("jomtien") ||
    text.includes("จอมเทียน") ||
    text.includes("naklua") ||
    text.includes("นาเกลือ") ||
    text.includes("chonburi") ||
    text.includes("ชลบุรี") ||
    text.includes("bang lamung") ||
    text.includes("บางละมุง") ||
    text.includes("20150") ||
    text.includes("20260") ||
    text.includes("tlspty") ||
    text.includes("pty")
  ) {
    return true;
  }
  if (
    typeof params.lat === "number" &&
    typeof params.lng === "number" &&
    params.lat >= 12.6 &&
    params.lat <= 13.2 &&
    params.lng >= 100.7 &&
    params.lng <= 101.2
  ) {
    return true;
  }
  return false;
}

function isOnlineOrder(params: {
  branchId?: string | null;
  branchName?: string | null;
  source?: string | null;
}): boolean {
  const bId = (params.branchId || "").trim().toUpperCase();
  const bName = (params.branchName || "").trim().toLowerCase();
  const src = (params.source || "").trim().toLowerCase();

  if (!bId || bId === "ONLINE") return true;
  if (bName.includes("online") || bName.includes("tlsof") || bName.includes("office")) return true;
  if (
    src === "online" ||
    src === "web" ||
    src === "portal" ||
    src === "customer_portal" ||
    src === "line" ||
    src === "whatsapp" ||
    src === "app"
  ) {
    return true;
  }
  return false;
}

function resolveCanonicalPhysicalBranch(rawName?: string | null, rawId?: string | null): {
  key: string;
  label: string;
  region: "Bangkok" | "Pattaya";
} {
  const lower = (rawName || "").toLowerCase();
  if (lower.includes("15") && (lower.includes("sukhumvit") || lower.includes("sr") || lower.includes("residence"))) {
    return { key: "branch_15_sukhumvit", label: "15 Sukhumvit Residences", region: "Bangkok" };
  }
  if (lower.includes("tlssr") || lower.includes("sukhumvit 15")) {
    return { key: "branch_15_sukhumvit", label: "15 Sukhumvit Residences", region: "Bangkok" };
  }
  if (lower.includes("phattanakarn") || lower.includes("pattanakarn") || lower.includes("พัฒนาการ")) {
    return { key: "branch_phattanakarn", label: "Phattanakarn", region: "Bangkok" };
  }
  if (lower.includes("pattaya") || lower.includes("พัทยา") || lower.includes("tlspty")) {
    return { key: "branch_pattaya", label: "Pattaya", region: "Pattaya" };
  }
  return {
    key: rawId ? `branch_${rawId}` : "branch_other",
    label: rawName || "Other Branch",
    region: "Bangkok",
  };
}

export interface BranchExcelRow {
  branchId: string;
  branchName: string;
  channelType: "online" | "branch";
  region: "Bangkok" | "Pattaya";
  sortOrder: number;
  // Packages (New / Renew / Special)
  packageNewCount: number;
  packageNewAmt: number;
  packageRenewCount: number;
  packageRenewAmt: number;
  packageSpecialCount: number;
  packageSpecialAmt: number;
  packageTotalCount: number;
  packageTotalAmt: number;
  packageBonusCredits: number;
  packageTotalCredits: number;
  // Retail Sales (POS, excl. transport & package usage)
  retailCount: number;
  retailAvg: number;
  retailAmt: number;
  // Actual Package Usage Sales (Member Redemptions)
  packageUsageCount: number;
  packageUsageAvg: number;
  packageUsageAmt: number;
  // Fuel Income (Retail Transport Fees)
  fuelCount: number;
  fuelAvg: number;
  fuelAmt: number;
  // Sales Entry (Total POS Entry - Package Use = Gross Bal)
  salesEntryTotal: number;
  salesEntryPackageUse: number;
  salesEntryGrossBal: number;
  // Taxes Expenses (VAT 7% inclusive on Gross Bal)
  taxGross: number;
  taxVat: number;
  taxNett: number;
  // Count Breakdown
  countTotal: number;
  countPackageUse: number;
  countFuel: number;
  countPackage: number;
  countBalance: number;
  countAvgPerDay: number;
  // Branch Monthly Sales Report (Package + Retail)
  mthDeductPackage: number;
  mthPackage: number;
  mthRetail: number;
  mthTotal: number;
  mthVat: number;
  mthNett: number;
}

export interface ActualSalesIncomeReport {
  generatedAt: string;
  startDate: string;
  endDate: string;
  daySpan: number;
  branchId: string;
  availableBranches: Array<{ id: string; name: string; area: string }>;
  branchRows: BranchExcelRow[];
  onlineBreakdown: {
    bangkok: BranchExcelRow;
    pattaya: BranchExcelRow;
    totalIncome: number;
    totalOrders: number;
    bangkokSharePct: number;
    pattayaSharePct: number;
  };
  packagesSummary: {
    new: { count: number; avg: number; amt: number };
    renew: { count: number; avg: number; amt: number };
    special: { count: number; avg: number; amt: number };
    total: { count: number; avg: number; amt: number; bonusCredits: number; totalCredits: number };
  };
  retailSales: {
    totalServiceValue: number;
    directSalesIncome: number;
    memberRedeemedPortion: number;
    orderCount: number;
    directOrderCount: number;
    redemptionOrderCount: number;
    avgPerCustomer: number;
    channelBreakdown: Array<{ channel: string; amount: number; count: number; isRedemption: boolean }>;
  };
  memberRedemptions: {
    totalRedeemed: number;
    transactionCount: number;
    avgPerCustomer: number;
    transactions: Array<{
      id: string;
      date: string;
      billNo: string;
      customerName: string;
      customerPhone: string;
      branchName: string;
      amount: number;
      balanceAfter: number | null;
      source: "pos_job" | "wallet_deduct";
    }>;
  };
  memberTopUps: {
    actualCashPaid: number;
    bonusCredits: number;
    totalCreditsIssued: number;
    transactionCount: number;
    transactions: Array<{
      id: string;
      date: string;
      customerName: string;
      customerPhone: string;
      branchName: string;
      packageName: string;
      packageType: "NEW" | "RENEW" | "SPECIAL";
      cashPaid: number;
      bonusCredit: number;
      totalCredit: number;
      paymentChannel: string;
    }>;
  };
  transportFees: {
    retailTransportFees: number;
    retailDeliveryOrderCount: number;
    avgRetailTransportFee: number;
    corporateTransportFees: number;
    corporateDeliveryOrderCount: number;
  };
  corporateSales: {
    totalSalesExclTransport: number;
    orderCount: number;
    avgTicket: number;
    vatAmount: number;
    nettAfterVat: number;
    topAccounts: Array<{
      customerName: string;
      orders: number;
      amountExclTransport: number;
      transportFees: number;
    }>;
  };
  summary: {
    directRetailSalesExclTransport: number;
    memberTopUpCashPaid: number;
    retailTransportFees: number;
    corporateSalesExclTransport: number;
    totalActualSalesIncome: number;
    finalGrossSalesInclusive: number;
    unusedPackageCashOnHand: number;
    memberRedemptionsNonCash: number;
    memberBonusCreditsNonCash: number;
  };
  vat: {
    ratePct: number;
    method: "inclusive";
    vatAmount: number;
  };
  netBalanceAfterVat: number;
  bkkBranchSplit?: BkkBranchSplitSummary;
}

export interface BkkBranchFlowCell {
  key:
    | "walkin_15sr_to_15sr"
    | "walkin_15sr_to_pk"
    | "walkin_pk_to_pk"
    | "walkin_pk_to_15sr"
    | "online_to_pk"
    | "online_to_15sr";
  label: string;
  origin: "walkin_15sr" | "walkin_pk" | "online_bkk";
  processedAt: "15sr" | "pk";
  isCrossBranchWalkIn: boolean;
  orderCount: number;
  retailCashAmt: number;
  packageUsageAmt: number;
  corporateAmt: number;
  transportAmt: number;
  totalCashRevenueAmt: number;
  totalJobValueAmt: number;
}

export interface BkkCrossBranchJobItem {
  id: string;
  billNo: string;
  date: string;
  customerName: string;
  origin: "walkin_15sr" | "walkin_pk";
  processedAt: "15sr" | "pk";
  retailCashAmt: number;
  packageUsageAmt: number;
  corporateAmt: number;
  transportAmt: number;
  totalCashRevenueAmt: number;
  totalJobValueAmt: number;
  isCorporate: boolean;
}

export interface BkkBranchSplitSummary {
  flows: BkkBranchFlowCell[];
  crossBranchJobs: BkkCrossBranchJobItem[];
  crossBranchTotalCount: number;
  onlineDefaultedTo15srCount: number;
  onlineDefaultedTo15srJobValueAmt: number;
  onlineDefaultedTo15srCashAmt: number;
  bkkTopUpCash: {
    walkin15sr: number;
    walkinPk: number;
    onlineBkk: number;
    total: number;
  };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveRequestUser(request);
    if (!auth.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!canAccessFinancialData(auth.user)) {
      return NextResponse.json(
        { error: "Forbidden: financial report access required" },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const now = new Date();
    const rawStart = searchParams.get("startDate");
    const rawEnd = searchParams.get("endDate");
    const requestedBranchId = (searchParams.get("branchId") || "all").trim();

    const startDate = rawStart ? startOfDay(new Date(rawStart)) : startOfDay(subDays(now, 29));
    const endDate = rawEnd ? endOfDay(new Date(rawEnd)) : endOfDay(now);
    const daySpan = Math.max(1, differenceInCalendarDays(endDate, startDate) + 1);

    const allowedBranches = auth.user.allowedBranchIds;
    if (allowedBranches !== "ALL") {
      if (allowedBranches.length === 0) {
        return NextResponse.json({ error: "No branch access configured" }, { status: 403 });
      }
      if (
        requestedBranchId !== "all" &&
        requestedBranchId !== "ONLINE" &&
        !allowedBranches.includes(requestedBranchId)
      ) {
        return NextResponse.json({ error: "Forbidden branch scope" }, { status: 403 });
      }
    }

    const branchScopeWhere =
      requestedBranchId !== "all" && requestedBranchId !== "ONLINE"
        ? { branchId: requestedBranchId }
        : allowedBranches !== "ALL"
          ? { branchId: { in: allowedBranches } }
          : {};

    const [
      jobs,
      walletTopUps,
      walletDeducts,
      legacyTopUps,
      branches,
      corporateCustomers,
    ] = await Promise.all([
      prisma.job.findMany({
        where: {
          status: { not: "cancel" },
          OR: [{ isShopPaid: true }, { isPaid: true }],
          AND: [
            {
              OR: [
                { shopPaidAt: { gte: startDate, lte: endDate } },
                {
                  shopPaidAt: null,
                  createdAt: { gte: startDate, lte: endDate },
                },
              ],
            },
          ],
          ...branchScopeWhere,
        },
        select: {
          id: true,
          billNo: true,
          createdAt: true,
          shopPaidAt: true,
          branchId: true,
          source: true,
          pickupLocation: true,
          dropoffLocation: true,
          pickupLat: true,
          pickupLng: true,
          customerId: true,
          customerName: true,
          customerPhone: true,
          totalAmount: true,
          fee: true,
          discount: true,
          status: true,
          isShopPaid: true,
          isPaid: true,
          paymentChannel: true,
          paymentMethod: true,
          itemsJson: true,
          adminNotesJson: true,
          walletBalanceAfter: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.walletTransaction.findMany({
        where: {
          type: "TOPUP",
          approvalStatus: "APPROVED",
          createdAt: { gte: startDate, lte: endDate },
          ...branchScopeWhere,
        },
        select: {
          id: true,
          createdAt: true,
          customerId: true,
          customerName: true,
          amount: true,
          bonusAmount: true,
          packageName: true,
          paymentChannel: true,
          branchId: true,
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.walletTransaction.findMany({
        where: {
          type: "DEDUCT",
          approvalStatus: { not: "REJECTED" },
          createdAt: { gte: startDate, lte: endDate },
          ...branchScopeWhere,
        },
        select: {
          id: true,
          createdAt: true,
          customerId: true,
          customerName: true,
          amount: true,
          balanceAfter: true,
          referenceId: true,
          branchId: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.transaction.findMany({
        where: {
          type: "TOPUP",
          status: { notIn: ["REJECTED", "VOID", "CANCELLED", "rejected", "void", "cancelled"] },
          createdAt: { gte: startDate, lte: endDate },
        },
        select: {
          id: true,
          createdAt: true,
          amount: true,
          memberId: true,
          description: true,
          Customer: {
            select: {
              name: true,
              phone: true,
              branchId: true,
              defaultAddress: true,
            },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.shopLocation.findMany({
        where: allowedBranches !== "ALL" ? { id: { in: allowedBranches } } : undefined,
        select: { id: true, name: true, area: true },
        orderBy: { name: "asc" },
      }),
      prisma.customer.findMany({
        where: { OR: [{ isCorporate: true }, { tier: "corporate" }] },
        select: { id: true, phone: true, secondaryPhone: true, companyName: true, name: true },
      }),
    ]);

    const topUpCustomerIds = new Set<string>();
    walletTopUps.forEach((w) => {
      if (w.customerId) topUpCustomerIds.add(w.customerId);
    });
    legacyTopUps.forEach((l) => {
      if (l.memberId) topUpCustomerIds.add(l.memberId);
    });
    jobs.forEach((j) => {
      if (isTopUpJobRecord(j) && j.customerId) topUpCustomerIds.add(j.customerId);
    });

    const priorTopUpCustomers = new Set<string>();
    if (topUpCustomerIds.size > 0) {
      const idsArr = Array.from(topUpCustomerIds);
      const [priorWallet, priorLegacy] = await Promise.all([
        prisma.walletTransaction.findMany({
          where: {
            type: "TOPUP",
            approvalStatus: "APPROVED",
            customerId: { in: idsArr },
            createdAt: { lt: startDate },
          },
          select: { customerId: true },
          distinct: ["customerId"],
        }),
        prisma.transaction.findMany({
          where: {
            type: "TOPUP",
            status: { notIn: ["REJECTED", "VOID", "CANCELLED", "rejected", "void", "cancelled"] },
            memberId: { in: idsArr },
            createdAt: { lt: startDate },
          },
          select: { memberId: true },
          distinct: ["memberId"],
        }),
      ]);
      priorWallet.forEach((p) => {
        if (p.customerId) priorTopUpCustomers.add(p.customerId);
      });
      priorLegacy.forEach((p) => {
        if (p.memberId) priorTopUpCustomers.add(p.memberId);
      });
    }

    const shopMap = new Map<string, { id: string; name: string; area: string }>();
    branches.forEach((b) => shopMap.set(b.id, b));

    type BranchAcc = {
      branchId: string;
      branchName: string;
      channelType: "online" | "branch";
      region: "Bangkok" | "Pattaya";
      sortOrder: number;
      packageNewCount: number;
      packageNewAmt: number;
      packageRenewCount: number;
      packageRenewAmt: number;
      packageSpecialCount: number;
      packageSpecialAmt: number;
      packageBonusCredits: number;
      retailCount: number;
      retailAmt: number;
      packageUsageCount: number;
      packageUsageAmt: number;
      fuelCount: number;
      fuelAmt: number;
    };

    const branchAccMap = new Map<string, BranchAcc>();

    const ensureBucket = (
      key: string,
      label: string,
      channelType: "online" | "branch",
      region: "Bangkok" | "Pattaya",
      sortOrder: number
    ): BranchAcc => {
      if (!branchAccMap.has(key)) {
        branchAccMap.set(key, {
          branchId: key,
          branchName: label,
          channelType,
          region,
          sortOrder,
          packageNewCount: 0,
          packageNewAmt: 0,
          packageRenewCount: 0,
          packageRenewAmt: 0,
          packageSpecialCount: 0,
          packageSpecialAmt: 0,
          packageBonusCredits: 0,
          retailCount: 0,
          retailAmt: 0,
          packageUsageCount: 0,
          packageUsageAmt: 0,
          fuelCount: 0,
          fuelAmt: 0,
        });
      }
      return branchAccMap.get(key)!;
    };

    // Always pre-seed the user's 5 canonical rows:
    // Online (Bangkok), Online (Pattaya), 15 Sukhumvit Residences, Phattanakarn, Pattaya
    ensureBucket("online_bkk", "Online — Bangkok", "online", "Bangkok", 1);
    ensureBucket("online_pty", "Online — Pattaya", "online", "Pattaya", 2);
    ensureBucket("branch_15_sukhumvit", "15 Sukhumvit Residences", "branch", "Bangkok", 3);
    ensureBucket("branch_phattanakarn", "Phattanakarn", "branch", "Bangkok", 4);
    ensureBucket("branch_pattaya", "Pattaya", "branch", "Pattaya", 5);

    const resolveBucketForRecord = (params: {
      branchId?: string | null;
      source?: string | null;
      pickupLocation?: string | null;
      dropoffLocation?: string | null;
      lat?: number | null;
      lng?: number | null;
    }): BranchAcc => {
      const shop = params.branchId ? shopMap.get(params.branchId) : undefined;
      const online = isOnlineOrder({
        branchId: params.branchId,
        branchName: shop?.name,
        source: params.source,
      });

      if (online) {
        const isPty = isPattayaLocation({
          branchArea: shop?.area,
          branchName: shop?.name,
          pickupLocation: params.pickupLocation,
          dropoffLocation: params.dropoffLocation,
          lat: params.lat,
          lng: params.lng,
        });
        return isPty
          ? branchAccMap.get("online_pty")!
          : branchAccMap.get("online_bkk")!;
      }

      const canonical = resolveCanonicalPhysicalBranch(shop?.name, params.branchId);
      const order =
        canonical.key === "branch_15_sukhumvit"
          ? 3
          : canonical.key === "branch_phattanakarn"
            ? 4
            : canonical.key === "branch_pattaya"
              ? 5
              : 10;
      return ensureBucket(canonical.key, canonical.label, "branch", canonical.region, order);
    };

    const corporateIds = new Set<string>();
    const corporatePhones = new Set<string>();
    for (const c of corporateCustomers) {
      if (c.id) corporateIds.add(c.id);
      const p1 = (c.phone || "").replace(/\D/g, "");
      if (p1.length >= 8) corporatePhones.add(p1.slice(-9));
      const p2 = (c.secondaryPhone || "").replace(/\D/g, "");
      if (p2.length >= 8) corporatePhones.add(p2.slice(-9));
    }

    const isCorporate = (customerId?: string | null, phone?: string | null) => {
      if (customerId && corporateIds.has(customerId)) return true;
      const tail = (phone || "").replace(/\D/g, "").slice(-9);
      return tail.length >= 8 && corporatePhones.has(tail);
    };

    let retailTotalServiceValue = 0;
    let retailDirectSalesIncome = 0;
    let retailMemberRedeemedPortion = 0;
    let retailOrderCount = 0;
    let retailDirectOrderCount = 0;
    let retailRedemptionOrderCount = 0;
    const retailChannelMap = new Map<
      string,
      { channel: string; amount: number; count: number; isRedemption: boolean }
    >();

    let retailTransportFees = 0;
    let retailDeliveryOrderCount = 0;
    let corporateTransportFees = 0;
    let corporateDeliveryOrderCount = 0;

    let corporateSalesExclTransport = 0;
    let corporateOrderCount = 0;
    const corporateAccountMap = new Map<
      string,
      { customerName: string; orders: number; amountExclTransport: number; transportFees: number }
    >();

    const redemptionTransactions: ActualSalesIncomeReport["memberRedemptions"]["transactions"] = [];
    const seenRedemptionJobIds = new Set<string>();

    const topUpTransactions: ActualSalesIncomeReport["memberTopUps"]["transactions"] = [];
    const seenTopUpKeys = new Set<string>();
    const seenCustomerInPeriod = new Set<string>();

    const classifyPackageType = (
      customerId: string | null | undefined,
      pkgName: string
    ): "NEW" | "RENEW" | "SPECIAL" => {
      const lower = (pkgName || "").toLowerCase();
      if (lower.includes("special") || lower.includes("promo") || lower.includes("พิเศษ")) {
        return "SPECIAL";
      }
      if (customerId) {
        if (priorTopUpCustomers.has(customerId) || seenCustomerInPeriod.has(customerId)) {
          return "RENEW";
        }
        seenCustomerInPeriod.add(customerId);
        return "NEW";
      }
      return "NEW";
    };

    // Pre-seed the 6 canonical BKK Revenue Flow cells (Origin × Processing Branch)
    const bkkFlowOrder: Array<{
      key: BkkBranchFlowCell["key"];
      label: string;
      origin: BkkBranchFlowCell["origin"];
      processedAt: BkkBranchFlowCell["processedAt"];
      isCrossBranchWalkIn: boolean;
    }> = [
      {
        key: "walkin_15sr_to_15sr",
        label: "Walk-In 15 Sukhumvit → ซักที่ 15 Sukhumvit",
        origin: "walkin_15sr",
        processedAt: "15sr",
        isCrossBranchWalkIn: false,
      },
      {
        key: "walkin_15sr_to_pk",
        label: "Walk-In 15 Sukhumvit → โอนซักที่ Phattanakarn",
        origin: "walkin_15sr",
        processedAt: "pk",
        isCrossBranchWalkIn: true,
      },
      {
        key: "walkin_pk_to_pk",
        label: "Walk-In Phattanakarn → ซักที่ Phattanakarn",
        origin: "walkin_pk",
        processedAt: "pk",
        isCrossBranchWalkIn: false,
      },
      {
        key: "walkin_pk_to_15sr",
        label: "Walk-In Phattanakarn → โอนซักที่ 15 Sukhumvit",
        origin: "walkin_pk",
        processedAt: "15sr",
        isCrossBranchWalkIn: true,
      },
      {
        key: "online_to_pk",
        label: "Online BKK → ซักที่ Phattanakarn",
        origin: "online_bkk",
        processedAt: "pk",
        isCrossBranchWalkIn: false,
      },
      {
        key: "online_to_15sr",
        label: "Online BKK → ซักที่ 15 Sukhumvit",
        origin: "online_bkk",
        processedAt: "15sr",
        isCrossBranchWalkIn: false,
      },
    ];
    const bkkFlowMap = new Map<BkkBranchFlowCell["key"], BkkBranchFlowCell>();
    for (const def of bkkFlowOrder) {
      bkkFlowMap.set(def.key, {
        ...def,
        orderCount: 0,
        retailCashAmt: 0,
        packageUsageAmt: 0,
        corporateAmt: 0,
        transportAmt: 0,
        totalCashRevenueAmt: 0,
        totalJobValueAmt: 0,
      });
    }
    const bkkCrossBranchJobs: BkkCrossBranchJobItem[] = [];
    let bkkCrossBranchTotalCount = 0;
    let bkkOnlineDefaultedTo15srCount = 0;
    let bkkOnlineDefaultedTo15srJobValueAmt = 0;
    let bkkOnlineDefaultedTo15srCashAmt = 0;
    const bkkTopUpCash = {
      walkin15sr: 0,
      walkinPk: 0,
      onlineBkk: 0,
    };

    const recordBucketTopUp = (
      bucket: BranchAcc,
      pkgType: "NEW" | "RENEW" | "SPECIAL",
      cashPaid: number,
      bonus: number
    ) => {
      if (pkgType === "NEW") {
        bucket.packageNewCount += 1;
        bucket.packageNewAmt += cashPaid;
      } else if (pkgType === "RENEW") {
        bucket.packageRenewCount += 1;
        bucket.packageRenewAmt += cashPaid;
      } else {
        bucket.packageSpecialCount += 1;
        bucket.packageSpecialAmt += cashPaid;
      }
      bucket.packageBonusCredits += bonus;
      if (bucket.branchId === "branch_15_sukhumvit") {
        bkkTopUpCash.walkin15sr += cashPaid;
      } else if (bucket.branchId === "branch_phattanakarn") {
        bkkTopUpCash.walkinPk += cashPaid;
      } else if (bucket.branchId === "online_bkk") {
        bkkTopUpCash.onlineBkk += cashPaid;
      }
    };

    // 1. WalletTransaction TOPUPs
    for (const wt of walletTopUps) {
      const cashPaid = Math.max(0, Number(wt.amount) || 0);
      const bonus = Math.max(0, Number(wt.bonusAmount) || 0);
      if (cashPaid <= 0 && bonus <= 0) continue;
      const bucket = resolveBucketForRecord({ branchId: wt.branchId });
      if (requestedBranchId === "ONLINE" && bucket.channelType !== "online") continue;

      const minuteBucket = Math.floor(new Date(wt.createdAt).getTime() / 60000);
      seenTopUpKeys.add(`${wt.customerId || ""}|${minuteBucket}|${Math.round(cashPaid)}`);
      const pkgName = wt.packageName || "Member Top-Up";
      const pkgType = classifyPackageType(wt.customerId, pkgName);
      recordBucketTopUp(bucket, pkgType, cashPaid, bonus);

      topUpTransactions.push({
        id: wt.id,
        date: wt.createdAt.toISOString(),
        customerName: wt.customerName || "Member",
        customerPhone: "",
        branchName: bucket.branchName,
        packageName: pkgName,
        packageType: pkgType,
        cashPaid: round2(cashPaid),
        bonusCredit: round2(bonus),
        totalCredit: round2(cashPaid + bonus),
        paymentChannel: normalizePaymentChannel(wt.paymentChannel),
      });
    }

    // 2. Legacy Transaction TOPUPs
    for (const lt of legacyTopUps) {
      const bId = lt.Customer?.branchId || null;
      if (requestedBranchId !== "all" && requestedBranchId !== "ONLINE" && bId !== requestedBranchId) {
        continue;
      }
      if (allowedBranches !== "ALL" && bId && !allowedBranches.includes(bId)) continue;
      const cashPaid = Math.max(0, Number(lt.amount) || 0);
      if (cashPaid <= 0) continue;

      const bucket = resolveBucketForRecord({
        branchId: bId,
        pickupLocation: lt.Customer?.defaultAddress,
      });
      if (requestedBranchId === "ONLINE" && bucket.channelType !== "online") continue;

      const minuteBucket = Math.floor(new Date(lt.createdAt).getTime() / 60000);
      const key = `${lt.memberId || ""}|${minuteBucket}|${Math.round(cashPaid)}`;
      if (seenTopUpKeys.has(key)) continue;
      seenTopUpKeys.add(key);

      let bonus = 0;
      const bonusMatch = (lt.description || "").match(/bonus[:\s]+(\d+(?:\.\d+)?)/i);
      if (bonusMatch) bonus = Math.max(0, Number(bonusMatch[1]) || 0);

      const pkgName = lt.description || "Member Top-Up";
      const pkgType = classifyPackageType(lt.memberId, pkgName);
      recordBucketTopUp(bucket, pkgType, cashPaid, bonus);

      topUpTransactions.push({
        id: lt.id,
        date: lt.createdAt.toISOString(),
        customerName: lt.Customer?.name || "Member",
        customerPhone: lt.Customer?.phone || "",
        branchName: bucket.branchName,
        packageName: pkgName,
        packageType: pkgType,
        cashPaid: round2(cashPaid),
        bonusCredit: round2(bonus),
        totalCredit: round2(cashPaid + bonus),
        paymentChannel: "Top-Up",
      });
    }

    // 3. Paid Jobs
    for (const job of jobs) {
      const paidDate = job.shopPaidAt || job.createdAt;
      const total = Math.max(0, Number(job.totalAmount) || 0);
      const rawFee = Math.max(0, Number(job.fee) || 0);
      const corp = isCorporate(job.customerId, job.customerPhone);

      const bucket = resolveBucketForRecord({
        branchId: job.branchId,
        source: job.source,
        pickupLocation: job.pickupLocation,
        dropoffLocation: job.dropoffLocation,
        lat: job.pickupLat,
        lng: job.pickupLng,
      });
      if (requestedBranchId === "ONLINE" && bucket.channelType !== "online") continue;

      if (isTopUpJobRecord(job)) {
        if (total > 0) {
          const minuteBucket = Math.floor(new Date(paidDate).getTime() / 60000);
          const key = `${job.customerId || ""}|${minuteBucket}|${Math.round(total)}`;
          if (!seenTopUpKeys.has(key)) {
            seenTopUpKeys.add(key);
            const pkgName = job.billNo ? `Top-Up (${job.billNo})` : "POS Member Top-Up";
            const pkgType = classifyPackageType(job.customerId, pkgName);
            recordBucketTopUp(bucket, pkgType, total, 0);
            topUpTransactions.push({
              id: job.id,
              date: paidDate.toISOString(),
              customerName: job.customerName || "Member",
              customerPhone: job.customerPhone || "",
              branchName: bucket.branchName,
              packageName: pkgName,
              packageType: pkgType,
              cashPaid: round2(total),
              bonusCredit: 0,
              totalCredit: round2(total),
              paymentChannel: normalizePaymentChannel(job.paymentChannel || job.paymentMethod),
            });
          }
        }
        continue;
      }

      const transportFee = rawFee;
      const serviceExclTransport = total >= rawFee ? total - rawFee : total;
      const payments = extractJobPayments(job);
      let jobDirectServiceShare = 0;
      let jobRedemptionServiceShare = 0;

      if (corp) {
        corporateSalesExclTransport += serviceExclTransport;
        corporateOrderCount += 1;
        if (transportFee > 0) {
          corporateTransportFees += transportFee;
          corporateDeliveryOrderCount += 1;
        }
        const acctName = (job.customerName || "Corporate Account").trim();
        const existing = corporateAccountMap.get(acctName) || {
          customerName: acctName,
          orders: 0,
          amountExclTransport: 0,
          transportFees: 0,
        };
        existing.orders += 1;
        existing.amountExclTransport += serviceExclTransport;
        existing.transportFees += transportFee;
        corporateAccountMap.set(acctName, existing);
      } else {
        retailOrderCount += 1;
        retailTotalServiceValue += serviceExclTransport;

        if (transportFee > 0) {
          retailTransportFees += transportFee;
          retailDeliveryOrderCount += 1;
          bucket.fuelCount += 1;
          bucket.fuelAmt += transportFee;
        }

        let totalPaySum = payments.reduce((s, p) => s + p.amount, 0);
        if (totalPaySum <= 0) totalPaySum = total || serviceExclTransport;

        let jobRedeemedTotal = 0;
        for (const p of payments) {
          if (p.isMemberRedemption) jobRedeemedTotal += p.amount;
        }

        const redemptionServiceShare =
          totalPaySum > 0
            ? Math.min(serviceExclTransport, (jobRedeemedTotal / totalPaySum) * serviceExclTransport)
            : 0;
        const directServiceShare = Math.max(0, serviceExclTransport - redemptionServiceShare);
        jobDirectServiceShare = directServiceShare;
        jobRedemptionServiceShare = redemptionServiceShare;

        retailMemberRedeemedPortion += redemptionServiceShare;
        retailDirectSalesIncome += directServiceShare;

        if (jobRedeemedTotal > 0) {
          retailRedemptionOrderCount += 1;
          bucket.packageUsageCount += 1;
          bucket.packageUsageAmt += jobRedeemedTotal;
          seenRedemptionJobIds.add(job.id);
          redemptionTransactions.push({
            id: job.id,
            date: paidDate.toISOString(),
            billNo: job.billNo || job.id.slice(0, 8).toUpperCase(),
            customerName: job.customerName || "Member",
            customerPhone: job.customerPhone || "",
            branchName: bucket.branchName,
            amount: round2(jobRedeemedTotal),
            balanceAfter: job.walletBalanceAfter ?? null,
            source: "pos_job",
          });
        }
        if (directServiceShare > 0) {
          retailDirectOrderCount += 1;
          bucket.retailCount += 1;
          bucket.retailAmt += directServiceShare;
        }

        for (const p of payments) {
          const ratio = totalPaySum > 0 ? p.amount / totalPaySum : 1;
          const chServiceAmt = serviceExclTransport * ratio;
          if (chServiceAmt <= 0) continue;
          const cur = retailChannelMap.get(p.channel) || {
            channel: p.channel,
            amount: 0,
            count: 0,
            isRedemption: p.isMemberRedemption,
          };
          cur.amount += chServiceAmt;
          cur.count += 1;
          retailChannelMap.set(p.channel, cur);
        }
      }

      // Track BKK 2-branch split (Origin × Processing Branch) for prototype evaluation report
      if (
        bucket.branchId === "branch_15_sukhumvit" ||
        bucket.branchId === "branch_phattanakarn" ||
        bucket.branchId === "online_bkk"
      ) {
        const origin: BkkBranchFlowCell["origin"] =
          bucket.branchId === "branch_15_sukhumvit"
            ? "walkin_15sr"
            : bucket.branchId === "branch_phattanakarn"
              ? "walkin_pk"
              : "online_bkk";
        const explicitProcId = getJobProcessingBranchId(job);
        const effectiveProcId = explicitProcId || job.branchId;
        const procCanonical = resolveCanonicalPhysicalBranch(
          effectiveProcId ? shopMap.get(effectiveProcId)?.name : null,
          effectiveProcId
        );
        const processedAt: "15sr" | "pk" =
          procCanonical.key === "branch_phattanakarn" ? "pk" : "15sr";
        const flowKey: BkkBranchFlowCell["key"] =
          origin === "walkin_15sr"
            ? processedAt === "pk"
              ? "walkin_15sr_to_pk"
              : "walkin_15sr_to_15sr"
            : origin === "walkin_pk"
              ? processedAt === "pk"
                ? "walkin_pk_to_pk"
                : "walkin_pk_to_15sr"
              : processedAt === "pk"
                ? "online_to_pk"
                : "online_to_15sr";

        const cell = bkkFlowMap.get(flowKey)!;
        const jobRetailCash = corp ? 0 : jobDirectServiceShare;
        const jobPkgUsage = corp ? 0 : jobRedemptionServiceShare;
        const jobCorp = corp ? serviceExclTransport : 0;
        const jobTransport = transportFee;
        const jobCashRevenue = jobRetailCash + jobCorp + jobTransport;
        const jobTotalValue = jobRetailCash + jobPkgUsage + jobCorp + jobTransport;

        cell.orderCount += 1;
        cell.retailCashAmt += jobRetailCash;
        cell.packageUsageAmt += jobPkgUsage;
        cell.corporateAmt += jobCorp;
        cell.transportAmt += jobTransport;
        cell.totalCashRevenueAmt += jobCashRevenue;
        cell.totalJobValueAmt += jobTotalValue;

        if (origin === "online_bkk" && !explicitProcId && processedAt === "15sr") {
          bkkOnlineDefaultedTo15srCount += 1;
          bkkOnlineDefaultedTo15srJobValueAmt += jobTotalValue;
          bkkOnlineDefaultedTo15srCashAmt += jobCashRevenue;
        }

        if (cell.isCrossBranchWalkIn && (origin === "walkin_15sr" || origin === "walkin_pk")) {
          bkkCrossBranchTotalCount += 1;
          if (bkkCrossBranchJobs.length < 100) {
            bkkCrossBranchJobs.push({
              id: job.id,
              billNo: job.billNo || job.id.slice(0, 8).toUpperCase(),
              date: paidDate.toISOString(),
              customerName: job.customerName || "Walk-In Customer",
              origin,
              processedAt,
              retailCashAmt: round2(jobRetailCash),
              packageUsageAmt: round2(jobPkgUsage),
              corporateAmt: round2(jobCorp),
              transportAmt: round2(jobTransport),
              totalCashRevenueAmt: round2(jobCashRevenue),
              totalJobValueAmt: round2(jobTotalValue),
              isCorporate: corp,
            });
          }
        }
      }
    }

    // 4. Standalone WalletTransaction DEDUCT entries
    for (const wd of walletDeducts) {
      if (wd.referenceId && seenRedemptionJobIds.has(wd.referenceId)) continue;
      const amt = Math.max(0, Number(wd.amount) || 0);
      if (amt <= 0) continue;
      const bucket = resolveBucketForRecord({ branchId: wd.branchId });
      if (requestedBranchId === "ONLINE" && bucket.channelType !== "online") continue;
      bucket.packageUsageCount += 1;
      bucket.packageUsageAmt += amt;
      redemptionTransactions.push({
        id: wd.id,
        date: wd.createdAt.toISOString(),
        billNo: wd.referenceId ? wd.referenceId.slice(0, 12) : "WALLET-DEDUCT",
        customerName: wd.customerName || "Member",
        customerPhone: "",
        branchName: bucket.branchName,
        amount: round2(amt),
        balanceAfter: wd.balanceAfter ?? null,
        source: "wallet_deduct",
      });
    }

    redemptionTransactions.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    topUpTransactions.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const toBranchRow = (b: BranchAcc): BranchExcelRow => {
      const pkgTotalCount = b.packageNewCount + b.packageRenewCount + b.packageSpecialCount;
      const pkgTotalAmt = round2(b.packageNewAmt + b.packageRenewAmt + b.packageSpecialAmt);
      const retailAmt = round2(b.retailAmt);
      const pkgUseAmt = round2(b.packageUsageAmt);
      const fuelAmt = round2(b.fuelAmt);

      const salesEntryTotal = round2(retailAmt + pkgUseAmt + pkgTotalAmt + fuelAmt);
      const salesEntryGrossBal = round2(Math.max(0, salesEntryTotal - pkgUseAmt));
      const taxVat = round2((salesEntryGrossBal * 7) / 107);
      const taxNett = round2(salesEntryGrossBal - taxVat);

      const mthTotal = round2(pkgTotalAmt + retailAmt + fuelAmt);
      const mthVat = round2((mthTotal * 7) / 107);
      const mthNett = round2(mthTotal - mthVat);

      const countTotal = b.retailCount + b.packageUsageCount + pkgTotalCount;

      return {
        branchId: b.branchId,
        branchName: b.branchName,
        channelType: b.channelType,
        region: b.region,
        sortOrder: b.sortOrder,
        packageNewCount: b.packageNewCount,
        packageNewAmt: round2(b.packageNewAmt),
        packageRenewCount: b.packageRenewCount,
        packageRenewAmt: round2(b.packageRenewAmt),
        packageSpecialCount: b.packageSpecialCount,
        packageSpecialAmt: round2(b.packageSpecialAmt),
        packageTotalCount: pkgTotalCount,
        packageTotalAmt: pkgTotalAmt,
        packageBonusCredits: round2(b.packageBonusCredits),
        packageTotalCredits: round2(pkgTotalAmt + b.packageBonusCredits),
        retailCount: b.retailCount,
        retailAvg: b.retailCount > 0 ? round2(retailAmt / b.retailCount) : 0,
        retailAmt,
        packageUsageCount: b.packageUsageCount,
        packageUsageAvg: b.packageUsageCount > 0 ? round2(pkgUseAmt / b.packageUsageCount) : 0,
        packageUsageAmt: pkgUseAmt,
        fuelCount: b.fuelCount,
        fuelAvg: b.fuelCount > 0 ? round2(fuelAmt / b.fuelCount) : 0,
        fuelAmt,
        salesEntryTotal,
        salesEntryPackageUse: pkgUseAmt,
        salesEntryGrossBal,
        taxGross: salesEntryGrossBal,
        taxVat,
        taxNett,
        countTotal,
        countPackageUse: b.packageUsageCount,
        countFuel: b.fuelCount,
        countPackage: pkgTotalCount,
        countBalance: b.retailCount,
        countAvgPerDay: round2(b.retailCount / daySpan),
        mthDeductPackage: pkgUseAmt,
        mthPackage: pkgTotalAmt,
        mthRetail: retailAmt,
        mthTotal,
        mthVat,
        mthNett,
      };
    };

    const branchRows = Array.from(branchAccMap.values())
      .map(toBranchRow)
      .sort((a, b) => a.sortOrder - b.sortOrder || b.salesEntryGrossBal - a.salesEntryGrossBal);

    const onlineBkk = branchRows.find((r) => r.branchId === "online_bkk")!;
    const onlinePty = branchRows.find((r) => r.branchId === "online_pty")!;
    const onlineTotalIncome = round2(onlineBkk.salesEntryGrossBal + onlinePty.salesEntryGrossBal);
    const onlineTotalOrders = onlineBkk.countTotal + onlinePty.countTotal;

    const pkgNewCount = branchRows.reduce((s, r) => s + r.packageNewCount, 0);
    const pkgNewAmt = round2(branchRows.reduce((s, r) => s + r.packageNewAmt, 0));
    const pkgRenewCount = branchRows.reduce((s, r) => s + r.packageRenewCount, 0);
    const pkgRenewAmt = round2(branchRows.reduce((s, r) => s + r.packageRenewAmt, 0));
    const pkgSpecCount = branchRows.reduce((s, r) => s + r.packageSpecialCount, 0);
    const pkgSpecAmt = round2(branchRows.reduce((s, r) => s + r.packageSpecialAmt, 0));

    const totalTopUpCashPaid = round2(pkgNewAmt + pkgRenewAmt + pkgSpecAmt);
    const totalTopUpCount = pkgNewCount + pkgRenewCount + pkgSpecCount;
    const totalTopUpBonusCredits = round2(
      topUpTransactions.reduce((s, t) => s + t.bonusCredit, 0)
    );
    const totalTopUpCreditsIssued = round2(totalTopUpCashPaid + totalTopUpBonusCredits);

    const totalMemberRedemptions = round2(
      redemptionTransactions.reduce((s, t) => s + t.amount, 0)
    );
    const directRetailSalesExclTransport = round2(retailDirectSalesIncome);
    const retailTransportFeesRounded = round2(retailTransportFees);
    const corporateSalesRounded = round2(corporateSalesExclTransport);
    const corporateVat = round2((corporateSalesRounded * 7) / 107);
    const corporateNett = round2(corporateSalesRounded - corporateVat);

    const totalActualSalesIncome = round2(
      directRetailSalesExclTransport +
        totalTopUpCashPaid +
        retailTransportFeesRounded +
        corporateSalesRounded
    );
    const finalGrossSalesInclusive = round2(
      totalActualSalesIncome + totalMemberRedemptions
    );
    const unusedPackageCashOnHand = round2(totalTopUpCashPaid - totalMemberRedemptions);

    const vatAmount = round2((totalActualSalesIncome * 7) / 107);
    const netBalanceAfterVat = round2(totalActualSalesIncome - vatAmount);

    const report: ActualSalesIncomeReport = {
      generatedAt: now.toISOString(),
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      daySpan,
      branchId: requestedBranchId,
      availableBranches: branches,
      branchRows,
      onlineBreakdown: {
        bangkok: onlineBkk,
        pattaya: onlinePty,
        totalIncome: onlineTotalIncome,
        totalOrders: onlineTotalOrders,
        bangkokSharePct:
          onlineTotalIncome > 0
            ? round2((onlineBkk.salesEntryGrossBal / onlineTotalIncome) * 100)
            : 0,
        pattayaSharePct:
          onlineTotalIncome > 0
            ? round2((onlinePty.salesEntryGrossBal / onlineTotalIncome) * 100)
            : 0,
      },
      packagesSummary: {
        new: {
          count: pkgNewCount,
          avg: pkgNewCount > 0 ? round2(pkgNewAmt / pkgNewCount) : 0,
          amt: pkgNewAmt,
        },
        renew: {
          count: pkgRenewCount,
          avg: pkgRenewCount > 0 ? round2(pkgRenewAmt / pkgRenewCount) : 0,
          amt: pkgRenewAmt,
        },
        special: {
          count: pkgSpecCount,
          avg: pkgSpecCount > 0 ? round2(pkgSpecAmt / pkgSpecCount) : 0,
          amt: pkgSpecAmt,
        },
        total: {
          count: totalTopUpCount,
          avg: totalTopUpCount > 0 ? round2(totalTopUpCashPaid / totalTopUpCount) : 0,
          amt: totalTopUpCashPaid,
          bonusCredits: totalTopUpBonusCredits,
          totalCredits: totalTopUpCreditsIssued,
        },
      },
      retailSales: {
        totalServiceValue: round2(retailTotalServiceValue),
        directSalesIncome: directRetailSalesExclTransport,
        memberRedeemedPortion: round2(retailMemberRedeemedPortion),
        orderCount: retailOrderCount,
        directOrderCount: retailDirectOrderCount,
        redemptionOrderCount: retailRedemptionOrderCount,
        avgPerCustomer:
          retailDirectOrderCount > 0
            ? round2(directRetailSalesExclTransport / retailDirectOrderCount)
            : 0,
        channelBreakdown: Array.from(retailChannelMap.values())
          .map((c) => ({ ...c, amount: round2(c.amount) }))
          .sort((a, b) => b.amount - a.amount),
      },
      memberRedemptions: {
        totalRedeemed: totalMemberRedemptions,
        transactionCount: redemptionTransactions.length,
        avgPerCustomer:
          redemptionTransactions.length > 0
            ? round2(totalMemberRedemptions / redemptionTransactions.length)
            : 0,
        transactions: redemptionTransactions,
      },
      memberTopUps: {
        actualCashPaid: totalTopUpCashPaid,
        bonusCredits: totalTopUpBonusCredits,
        totalCreditsIssued: totalTopUpCreditsIssued,
        transactionCount: topUpTransactions.length,
        transactions: topUpTransactions,
      },
      transportFees: {
        retailTransportFees: retailTransportFeesRounded,
        retailDeliveryOrderCount,
        avgRetailTransportFee:
          retailDeliveryOrderCount > 0
            ? round2(retailTransportFeesRounded / retailDeliveryOrderCount)
            : 0,
        corporateTransportFees: round2(corporateTransportFees),
        corporateDeliveryOrderCount,
      },
      corporateSales: {
        totalSalesExclTransport: corporateSalesRounded,
        orderCount: corporateOrderCount,
        avgTicket:
          corporateOrderCount > 0 ? round2(corporateSalesRounded / corporateOrderCount) : 0,
        vatAmount: corporateVat,
        nettAfterVat: corporateNett,
        topAccounts: Array.from(corporateAccountMap.values())
          .map((a) => ({
            ...a,
            amountExclTransport: round2(a.amountExclTransport),
            transportFees: round2(a.transportFees),
          }))
          .sort((a, b) => b.amountExclTransport - a.amountExclTransport)
          .slice(0, 15),
      },
      summary: {
        directRetailSalesExclTransport,
        memberTopUpCashPaid: totalTopUpCashPaid,
        retailTransportFees: retailTransportFeesRounded,
        corporateSalesExclTransport: corporateSalesRounded,
        totalActualSalesIncome,
        finalGrossSalesInclusive,
        unusedPackageCashOnHand,
        memberRedemptionsNonCash: totalMemberRedemptions,
        memberBonusCreditsNonCash: totalTopUpBonusCredits,
      },
      vat: {
        ratePct: 7,
        method: "inclusive",
        vatAmount,
      },
      netBalanceAfterVat,
      bkkBranchSplit: {
        flows: bkkFlowOrder.map((def) => {
          const c = bkkFlowMap.get(def.key)!;
          return {
            ...c,
            retailCashAmt: round2(c.retailCashAmt),
            packageUsageAmt: round2(c.packageUsageAmt),
            corporateAmt: round2(c.corporateAmt),
            transportAmt: round2(c.transportAmt),
            totalCashRevenueAmt: round2(c.totalCashRevenueAmt),
            totalJobValueAmt: round2(c.totalJobValueAmt),
          };
        }),
        crossBranchJobs: bkkCrossBranchJobs,
        crossBranchTotalCount: bkkCrossBranchTotalCount,
        onlineDefaultedTo15srCount: bkkOnlineDefaultedTo15srCount,
        onlineDefaultedTo15srJobValueAmt: round2(bkkOnlineDefaultedTo15srJobValueAmt),
        onlineDefaultedTo15srCashAmt: round2(bkkOnlineDefaultedTo15srCashAmt),
        bkkTopUpCash: {
          walkin15sr: round2(bkkTopUpCash.walkin15sr),
          walkinPk: round2(bkkTopUpCash.walkinPk),
          onlineBkk: round2(bkkTopUpCash.onlineBkk),
          total: round2(
            bkkTopUpCash.walkin15sr + bkkTopUpCash.walkinPk + bkkTopUpCash.onlineBkk
          ),
        },
      },
    };

    return NextResponse.json({ report });
  } catch (err) {
    console.error("[API /reports/actual-sales-income] Error:", err);
    return NextResponse.json(
      { error: "Failed to generate Actual Sales Income report" },
      { status: 500 }
    );
  }
}
