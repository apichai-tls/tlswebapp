import { NextRequest, NextResponse } from "next/server";
import { subDays, startOfDay, endOfDay } from "date-fns";
import { prisma } from "@/lib/prisma";
import { resolveRequestUser, canAccessFinancialData } from "@/lib/server-auth";
import {
  buildSalesForecast,
  type ForecastHorizon,
  type ForecastSegment,
  type ForecastTopUpInput,
} from "@/lib/sales-forecast-engine";

export const dynamic = "force-dynamic";

function parseHorizon(raw: string | null): ForecastHorizon {
  const n = Number(raw);
  if (n === 7 || n === 30 || n === 90) return n;
  return 30;
}

function parseSegment(raw: string | null): ForecastSegment {
  if (raw === "retail" || raw === "corporate" || raw === "all") return raw;
  return "all";
}

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveRequestUser(request);
    if (!auth.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!canAccessFinancialData(auth.user)) {
      return NextResponse.json({ error: "Forbidden: financial report access required" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const horizonDays = parseHorizon(searchParams.get("horizon"));
    const segment = parseSegment(searchParams.get("segment"));
    const requestedBranchId = (searchParams.get("branchId") || "all").trim();

    // Enforce branch scope for restricted users
    const allowedBranches = auth.user.allowedBranchIds;
    const effectiveBranchId = requestedBranchId;

    if (allowedBranches !== "ALL") {
      if (allowedBranches.length === 0) {
        return NextResponse.json({ error: "No branch access configured" }, { status: 403 });
      }
      if (effectiveBranchId !== "all" && !allowedBranches.includes(effectiveBranchId)) {
        return NextResponse.json({ error: "Forbidden branch scope" }, { status: 403 });
      }
    }

    const now = new Date();
    const today = startOfDay(now);
    const trainEnd = endOfDay(subDays(today, 1));
    const trainStart = startOfDay(subDays(today, 125)); // 120+ days training window

    // YoY reference window (same 30 days last year)
    const yoyEnd = endOfDay(subDays(today, 366));
    const yoyStart = startOfDay(subDays(today, 395));

    const [
      jobs,
      walletTopUps,
      legacyTopUps,
      branches,
      services,
      corporateCustomers,
      yoyJobs,
      yoyWalletTopUps,
    ] = await Promise.all([
      prisma.job.findMany({
        where: {
          createdAt: {
            gte: trainStart,
            lte: trainEnd,
          },
          ...(allowedBranches !== "ALL" ? { branchId: { in: allowedBranches } } : {}),
        },
        select: {
          id: true,
          createdAt: true,
          shopPaidAt: true,
          branchId: true,
          totalAmount: true,
          fee: true,
          discount: true,
          status: true,
          isShopPaid: true,
          isPaid: true,
          remark: true,
          paymentChannel: true,
          paymentMethod: true,
          customerId: true,
          customerPhone: true,
          itemsJson: true,
          adminNotesJson: true,
        },
      }),
      prisma.walletTransaction.findMany({
        where: {
          type: "TOPUP",
          approvalStatus: "APPROVED",
          createdAt: {
            gte: trainStart,
            lte: trainEnd,
          },
          ...(allowedBranches !== "ALL" ? { branchId: { in: allowedBranches } } : {}),
        },
        select: {
          id: true,
          createdAt: true,
          amount: true,
          bonusAmount: true,
          branchId: true,
          paymentChannel: true,
          customerId: true,
        },
      }),
      prisma.transaction.findMany({
        where: {
          type: "TOPUP",
          status: { notIn: ["REJECTED", "VOID", "CANCELLED", "rejected", "void", "cancelled"] },
          createdAt: {
            gte: trainStart,
            lte: trainEnd,
          },
        },
        select: {
          id: true,
          createdAt: true,
          amount: true,
          memberId: true,
          description: true,
          Customer: {
            select: {
              branchId: true,
            },
          },
        },
      }),
      prisma.shopLocation.findMany({
        where: allowedBranches !== "ALL" ? { id: { in: allowedBranches } } : undefined,
        select: {
          id: true,
          name: true,
        },
        orderBy: { name: "asc" },
      }),
      prisma.serviceItem.findMany({
        select: {
          id: true,
          name: true,
          nameEn: true,
          category: true,
        },
      }),
      prisma.customer.findMany({
        where: {
          OR: [{ isCorporate: true }, { tier: "corporate" }],
        },
        select: {
          id: true,
          phone: true,
          secondaryPhone: true,
        },
      }),
      prisma.job.findMany({
        where: {
          createdAt: {
            gte: yoyStart,
            lte: yoyEnd,
          },
          OR: [{ isShopPaid: true }, { isPaid: true }],
          status: { not: "cancel" },
          ...(effectiveBranchId !== "all"
            ? { branchId: effectiveBranchId }
            : allowedBranches !== "ALL"
              ? { branchId: { in: allowedBranches } }
              : {}),
        },
        select: {
          totalAmount: true,
          fee: true,
          customerId: true,
          customerPhone: true,
        },
      }),
      prisma.walletTransaction.findMany({
        where: {
          type: "TOPUP",
          approvalStatus: "APPROVED",
          createdAt: {
            gte: yoyStart,
            lte: yoyEnd,
          },
          ...(effectiveBranchId !== "all"
            ? { branchId: effectiveBranchId }
            : allowedBranches !== "ALL"
              ? { branchId: { in: allowedBranches } }
              : {}),
        },
        select: {
          amount: true,
          customerId: true,
        },
      }),
    ]);

    // Merge WalletTransaction + legacy Transaction top-ups, deduplicating by (customerId + minute + amount)
    const seenTopUpKeys = new Set<string>();
    const mergedTopUps: ForecastTopUpInput[] = [];

    for (const wt of walletTopUps) {
      const minuteBucket = Math.floor(new Date(wt.createdAt).getTime() / 60000);
      const dedupKey = `${wt.customerId || ""}|${minuteBucket}|${Math.round(wt.amount)}`;
      seenTopUpKeys.add(dedupKey);
      mergedTopUps.push({
        id: wt.id,
        createdAt: wt.createdAt,
        amount: wt.amount,
        bonusAmount: wt.bonusAmount,
        branchId: wt.branchId,
        paymentChannel: wt.paymentChannel,
        customerId: wt.customerId,
      });
    }

    for (const lt of legacyTopUps) {
      const branch = lt.Customer?.branchId || null;
      if (allowedBranches !== "ALL" && branch && !allowedBranches.includes(branch)) {
        continue;
      }
      const minuteBucket = Math.floor(new Date(lt.createdAt).getTime() / 60000);
      const dedupKey = `${lt.memberId || ""}|${minuteBucket}|${Math.round(lt.amount)}`;
      if (seenTopUpKeys.has(dedupKey)) continue;
      seenTopUpKeys.add(dedupKey);
      mergedTopUps.push({
        id: lt.id,
        createdAt: lt.createdAt,
        amount: lt.amount,
        bonusAmount: 0,
        branchId: branch,
        paymentChannel: null,
        customerId: lt.memberId,
      });
    }

    const corporateIds = new Set<string>();
    const corporatePhones = new Set<string>();
    for (const c of corporateCustomers) {
      if (c.id) corporateIds.add(c.id);
      const p1 = (c.phone || "").replace(/\D/g, "");
      if (p1.length >= 8) corporatePhones.add(p1.slice(-9));
      const p2 = (c.secondaryPhone || "").replace(/\D/g, "");
      if (p2.length >= 8) corporatePhones.add(p2.slice(-9));
    }

    // Compute YoY reference Actual Sales Income respecting segment filter
    let yoyReferenceSales = 0;
    for (const yj of yoyJobs) {
      if (segment !== "all") {
        const tail = (yj.customerPhone || "").replace(/\D/g, "").slice(-9);
        const isCorp =
          (yj.customerId ? corporateIds.has(yj.customerId) : false) ||
          (tail.length >= 8 ? corporatePhones.has(tail) : false);
        if (segment === "corporate" && !isCorp) continue;
        if (segment === "retail" && isCorp) continue;
      }
      const total = Math.max(0, Number(yj.totalAmount) || 0);
      const fee = Math.max(0, Number(yj.fee) || 0);
      yoyReferenceSales += total >= fee ? total : total + fee;
    }

    for (const ytu of yoyWalletTopUps) {
      if (segment !== "all") {
        const isCorp = Boolean(ytu.customerId && corporateIds.has(ytu.customerId));
        if (segment === "corporate" && !isCorp) continue;
        if (segment === "retail" && isCorp) continue;
      }
      yoyReferenceSales += Math.max(0, Number(ytu.amount) || 0);
    }

    const forecast = buildSalesForecast({
      jobs,
      topUps: mergedTopUps,
      branches,
      services,
      customerSets: { corporateIds, corporatePhones },
      horizonDays,
      branchId: effectiveBranchId,
      segment,
      yoyReferenceSales: yoyReferenceSales > 0 ? yoyReferenceSales : null,
      now,
    });

    return NextResponse.json({
      forecast,
      availableBranches: branches,
    });
  } catch (err) {
    console.error("[API /reports/sales-forecast] Error:", err);
    return NextResponse.json(
      { error: "Failed to generate sales forecast" },
      { status: 500 }
    );
  }
}
