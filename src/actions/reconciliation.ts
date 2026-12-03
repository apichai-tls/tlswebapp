"use server";

import { prisma } from "@/lib/prisma";
import { assertServerActionAuthorized } from "@/lib/server-auth";
import {
  reconcileStatementAgainstSystem,
  type RawStatementRow,
  type ReconciliationReportData,
  type SystemPaymentCandidate,
} from "@/lib/reconciliation-engine";

const RECON_HISTORY_KEY = "TLS_RECONCILIATION_HISTORY_V1";

async function assertAccountingAuthorized(requireWrite: boolean = false) {
  const actor = await assertServerActionAuthorized({
    requireWrite,
    forbidRoles: ["rider"],
  });
  const role = (actor.role || "").toLowerCase();
  const perms = actor.permissions || [];
  const allowed =
    role === "admin" ||
    role === "superadmin" ||
    role === "accounting" ||
    actor.department === "management" ||
    actor.department === "accounting" ||
    perms.includes("reports") ||
    perms.includes("petty-cash") ||
    perms.includes("reconciliation");
  if (!allowed) {
    throw new Error("Forbidden: Bank Reconciliation is restricted to Accounting, Reports, and Management.");
  }
  return actor;
}

function toBkkDateStr(d: Date): string {
  const bkk = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return bkk.toISOString().slice(0, 10);
}

export async function runBankReconciliationAction(params: {
  rows: RawStatementRow[];
  sourceFiles: string[];
  dateFrom: string;
  dateTo: string;
  branchId?: string; // "all" or specific ShopLocation.id
}): Promise<{
  success: boolean;
  data?: ReconciliationReportData;
  error?: string;
}> {
  try {
    const actor = await assertAccountingAuthorized(false);

    if (!Array.isArray(params.rows) || params.rows.length === 0) {
      return { success: false, error: "No statement transactions found to reconcile." };
    }

    const fromDate = new Date(`${params.dateFrom}T00:00:00+07:00`);
    const toDate = new Date(`${params.dateTo}T23:59:59+07:00`);
    if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) {
      return { success: false, error: "Invalid date range." };
    }

    // Add ±3 days buffer to catch T+1/T+2 payment gateway settlements and late-night transfers
    const queryFrom = new Date(fromDate.getTime() - 3 * 24 * 60 * 60 * 1000);
    const queryTo = new Date(toDate.getTime() + 3 * 24 * 60 * 60 * 1000);
    const branchFilter = params.branchId && params.branchId !== "all" ? params.branchId : undefined;

    const [branches, jobs, walletTopups] = await Promise.all([
      prisma.shopLocation.findMany({ select: { id: true, name: true } }),
      prisma.job.findMany({
        where: {
          status: { notIn: ["cancel", "cancelled"] },
          ...(branchFilter ? { branchId: branchFilter } : {}),
          OR: [
            { createdAt: { gte: queryFrom, lte: queryTo } },
            { csoPaidAt: { gte: queryFrom, lte: queryTo } },
            { shopPaidAt: { gte: queryFrom, lte: queryTo } },
          ],
        },
        select: {
          id: true,
          billNo: true,
          customerName: true,
          customerPhone: true,
          branchId: true,
          totalAmount: true,
          fee: true,
          paymentChannel: true,
          paymentMethod: true,
          isPaid: true,
          isShopPaid: true,
          csoPaidAt: true,
          shopPaidAt: true,
          createdAt: true,
          status: true,
        },
        orderBy: { createdAt: "desc" },
        take: 4000,
      }),
      prisma.walletTransaction.findMany({
        where: {
          type: "TOPUP",
          approvalStatus: { not: "REJECTED" },
          createdAt: { gte: queryFrom, lte: queryTo },
        },
        select: {
          id: true,
          amount: true,
          customerName: true,
          referenceId: true,
          createdAt: true,
          approvalStatus: true,
        },
        orderBy: { createdAt: "desc" },
        take: 1500,
      }),
    ]);

    const branchMap = new Map(branches.map((b) => [b.id, b.name]));
    const candidates: SystemPaymentCandidate[] = [];

    for (const j of jobs) {
      const amt = Math.round(Number(j.totalAmount || j.fee || 0) * 100) / 100;
      if (amt <= 0) continue;
      const effectiveDate = j.csoPaidAt || j.shopPaidAt || j.createdAt;
      candidates.push({
        kind: "order",
        id: j.id,
        displayRef: `#${j.id}${j.billNo ? ` (${j.billNo})` : ""}`,
        billNo: j.billNo,
        customerName: j.customerName || "Walk-in / Unknown",
        customerPhone: j.customerPhone,
        branchName: j.branchId ? branchMap.get(j.branchId) || j.branchId : "Unassigned",
        amount: amt,
        paymentChannel: j.paymentChannel || j.paymentMethod || "Unspecified",
        isPaid: Boolean(j.isPaid),
        isShopPaid: Boolean(j.isShopPaid),
        date: toBkkDateStr(effectiveDate),
        timestampMs: effectiveDate.getTime(),
        status: j.status,
      });
    }

    for (const w of walletTopups) {
      const amt = Math.round(Number(w.amount || 0) * 100) / 100;
      if (amt <= 0) continue;
      candidates.push({
        kind: "wallet_topup",
        id: w.id,
        displayRef: `WALLET-TOPUP${w.referenceId ? ` (${w.referenceId})` : ""}`,
        billNo: w.referenceId,
        customerName: w.customerName || "Member",
        branchName: "Member Wallet",
        amount: amt,
        paymentChannel: "Wallet Top-Up",
        isPaid: w.approvalStatus === "APPROVED",
        isShopPaid: w.approvalStatus === "APPROVED",
        date: toBkkDateStr(w.createdAt),
        timestampMs: w.createdAt.getTime(),
        status: w.approvalStatus || "APPROVED",
      });
    }

    const report = reconcileStatementAgainstSystem({
      rows: params.rows,
      candidates,
      sourceFiles: params.sourceFiles,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      branchFilter: branchFilter ? branchMap.get(branchFilter) || branchFilter : "All Branches",
      createdByName: actor.name || actor.email?.split("@")[0] || "Accounting",
    });

    return { success: true, data: report };
  } catch (error: any) {
    console.error("runBankReconciliationAction failed:", error);
    return {
      success: false,
      error: error?.message || "Failed to run bank reconciliation.",
    };
  }
}

export async function saveReconciliationReportAction(
  report: ReconciliationReportData
): Promise<{ success: boolean; error?: string }> {
  try {
    const actor = await assertAccountingAuthorized(true);
    const existing = await prisma.setting.findUnique({
      where: { key: RECON_HISTORY_KEY },
    });
    let history: ReconciliationReportData[] = [];
    if (existing?.value) {
      try {
        const parsed = JSON.parse(existing.value);
        if (Array.isArray(parsed)) history = parsed;
      } catch {}
    }

    // Keep compact snapshot (cap rows at 500 per saved snapshot, max 24 snapshots)
    const compact: ReconciliationReportData = {
      ...report,
      createdByName: actor.name || actor.email?.split("@")[0] || report.createdByName || "Accounting",
      rows: report.rows.slice(0, 500),
      unmatchedSystemPayments: report.unmatchedSystemPayments.slice(0, 300),
    };

    const next = [compact, ...history.filter((h) => h.id !== report.id)].slice(0, 24);
    await prisma.setting.upsert({
      where: { key: RECON_HISTORY_KEY },
      create: { key: RECON_HISTORY_KEY, value: JSON.stringify(next) },
      update: { value: JSON.stringify(next) },
    });

    await prisma.activityLog
      .create({
        data: {
          entityType: "reconciliation",
          entityId: report.id,
          action: "SAVE_BANK_RECONCILIATION_REPORT",
          userId: actor.id,
          userName: compact.createdByName,
          details: JSON.stringify({
            dateFrom: report.dateFrom,
            dateTo: report.dateTo,
            sourceFiles: report.sourceFiles,
            inflowTotal: report.summary.inflowTotal,
            matchedCount: report.summary.matchedCount,
            unlocatedCount: report.summary.unlocatedCount,
          }),
        },
      })
      .catch(() => {});

    return { success: true };
  } catch (error: any) {
    console.error("saveReconciliationReportAction failed:", error);
    return { success: false, error: error?.message || "Failed to save reconciliation report." };
  }
}

export async function getSavedReconciliationReportsAction(): Promise<{
  success: boolean;
  data: ReconciliationReportData[];
  error?: string;
}> {
  try {
    await assertAccountingAuthorized(false);
    const existing = await prisma.setting.findUnique({
      where: { key: RECON_HISTORY_KEY },
    });
    if (!existing?.value) return { success: true, data: [] };
    try {
      const parsed = JSON.parse(existing.value);
      return { success: true, data: Array.isArray(parsed) ? parsed : [] };
    } catch {
      return { success: true, data: [] };
    }
  } catch (error: any) {
    return { success: false, data: [], error: error?.message || "Failed to load history." };
  }
}

export async function markOrderReconciledAction(params: {
  jobId: string;
  amount: number;
  statementDate: string;
  statementRef: string;
  paymentChannel?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const actor = await assertAccountingAuthorized(true);
    const cleanId = params.jobId.replace(/^#/, "").trim();
    const job = await prisma.job.findUnique({
      where: { id: cleanId },
      select: { id: true, isPaid: true, isShopPaid: true, adminNotesJson: true },
    });
    if (!job) return { success: false, error: `Order #${cleanId} not found.` };

    const now = new Date();
    const actorName = actor.name || actor.email?.split("@")[0] || "Accounting";
    let notes: any[] = [];
    if (job.adminNotesJson) {
      try {
        const parsed = JSON.parse(job.adminNotesJson);
        if (Array.isArray(parsed)) notes = parsed;
      } catch {}
    }

    notes.push({
      id: `recon-${Date.now()}`,
      text: `Bank Reconciled: ฿${params.amount.toLocaleString()} on ${params.statementDate} (${params.statementRef})`,
      author: `${actorName} (Bank Reconciliation)`,
      createdAt: now.toISOString(),
    });

    await prisma.job.update({
      where: { id: cleanId },
      data: {
        isPaid: true,
        isShopPaid: true,
        ...(job.isPaid ? {} : { csoPaidAt: now }),
        ...(job.isShopPaid ? {} : { shopPaidAt: now }),
        ...(params.paymentChannel ? { paymentChannel: params.paymentChannel } : {}),
        adminNotesJson: JSON.stringify(notes),
      },
    });

    await prisma.activityLog
      .create({
        data: {
          entityType: "job",
          entityId: cleanId,
          action: "RECONCILED_BANK_PAYMENT",
          userId: actor.id,
          userName: actorName,
          details: JSON.stringify({
            amount: params.amount,
            statementDate: params.statementDate,
            statementRef: params.statementRef,
          }),
        },
      })
      .catch(() => {});

    return { success: true };
  } catch (error: any) {
    return { success: false, error: error?.message || "Failed to mark order reconciled." };
  }
}
