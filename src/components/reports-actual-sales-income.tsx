"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import {
  Store,
  Wallet,
  Truck,
  Building2,
  Receipt,
  Percent,
  CheckCircle2,
  Download,
  Printer,
  RefreshCw,
  Loader2,
  AlertTriangle,
  Search,
  ChevronLeft,
  ChevronRight,
  Calculator,
  Calendar,
  Globe,
  MapPin,
  Gift,
  Coins,
  TrendingUp,
  ArrowLeftRight,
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
import { getClientAuthHeaders } from "@/lib/client-auth";
import type { ActualSalesIncomeReport } from "@/app/api/reports/actual-sales-income/route";

interface ReportsActualSalesIncomeProps {
  selectedBranch?: string;
}

type DatePreset = "today" | "yesterday" | "7days" | "30days" | "thisMonth" | "lastMonth" | "custom";
type WorkspaceTab = "branches" | "bkk-split" | "statement" | "redemptions" | "topups";
type BkkRevenueBasis = "job_value" | "cash_only";
type BkkOnlineMode = "by_processing" | "separate_online";

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

interface OperatingInputs {
  unusedPackageBf: number;
  expenses: number;
  salary: number;
  commission: number;
  staffDebts: number;
}

const DEFAULT_OPERATING_INPUTS: OperatingInputs = {
  unusedPackageBf: 0,
  expenses: 0,
  salary: 0,
  commission: 0,
  staffDebts: 0,
};

function formatMoney(val: number): string {
  const num = Number.isFinite(val) ? val : 0;
  return `฿${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatMoneyCompact(val: number): string {
  const num = Number.isFinite(val) ? val : 0;
  return `฿${num.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

export function ReportsActualSalesIncome({
  selectedBranch = "all",
}: ReportsActualSalesIncomeProps) {
  const [datePreset, setDatePreset] = useState<DatePreset>("thisMonth");
  const [startDate, setStartDate] = useState<Date>(() => startOfMonth(new Date()));
  const [endDate, setEndDate] = useState<Date>(() => endOfDay(new Date()));
  const [customStart, setCustomStart] = useState(() =>
    format(startOfMonth(new Date()), "yyyy-MM-dd")
  );
  const [customEnd, setCustomEnd] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [branchId, setBranchId] = useState<string>(selectedBranch || "all");
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("branches");
  const [bkkRevenueBasis, setBkkRevenueBasis] = useState<BkkRevenueBasis>("job_value");
  const [bkkWalkInStorePct, setBkkWalkInStorePct] = useState<number>(40);
  const [bkkOnlineMode, setBkkOnlineMode] = useState<BkkOnlineMode>("by_processing");

  const [report, setReport] = useState<ActualSalesIncomeReport | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Editable operating inputs for Profit Estimate (auto-saved per month/branch)
  const periodStorageKey = useMemo(
    () => `tls_excel_pnl_${format(startDate, "yyyy-MM")}_${branchId}`,
    [startDate, branchId]
  );
  const [opInputs, setOpInputs] = useState<OperatingInputs>(DEFAULT_OPERATING_INPUTS);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(periodStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        setOpInputs({
          unusedPackageBf: Number(parsed?.unusedPackageBf) || 0,
          expenses: Number(parsed?.expenses) || 0,
          salary: Number(parsed?.salary) || 0,
          commission: Number(parsed?.commission) || 0,
          staffDebts: Number(parsed?.staffDebts) || 0,
        });
      } else {
        setOpInputs(DEFAULT_OPERATING_INPUTS);
      }
    } catch {
      setOpInputs(DEFAULT_OPERATING_INPUTS);
    }
  }, [periodStorageKey]);

  const updateOpInput = (field: keyof OperatingInputs, raw: string) => {
    const val = Math.max(0, parseFloat(raw) || 0);
    setOpInputs((prev) => {
      const next = { ...prev, [field]: val };
      try {
        localStorage.setItem(periodStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Search & pagination for Redemptions / Top-Ups tabs
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 12;

  useEffect(() => {
    if (selectedBranch) setBranchId(selectedBranch);
  }, [selectedBranch]);

  const applyPreset = (preset: DatePreset) => {
    const today = new Date();
    setDatePreset(preset);
    if (preset === "today") {
      setStartDate(startOfDay(today));
      setEndDate(endOfDay(today));
    } else if (preset === "yesterday") {
      const y = subDays(today, 1);
      setStartDate(startOfDay(y));
      setEndDate(endOfDay(y));
    } else if (preset === "7days") {
      setStartDate(startOfDay(subDays(today, 6)));
      setEndDate(endOfDay(today));
    } else if (preset === "30days") {
      setStartDate(startOfDay(subDays(today, 29)));
      setEndDate(endOfDay(today));
    } else if (preset === "thisMonth") {
      setStartDate(startOfMonth(today));
      setEndDate(endOfDay(today));
    } else if (preset === "lastMonth") {
      const lm = subMonths(today, 1);
      setStartDate(startOfMonth(lm));
      setEndDate(endOfMonth(lm));
    }
  };

  const applyCustomRange = () => {
    if (!customStart || !customEnd) return;
    const s = startOfDay(new Date(customStart));
    const e = endOfDay(new Date(customEnd));
    if (s <= e) {
      setStartDate(s);
      setEndDate(e);
      setDatePreset("custom");
    }
  };

  const fetchReport = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        branchId,
      });
      const res = await fetch(`/api/reports/actual-sales-income?${params.toString()}`, {
        headers: { ...getClientAuthHeaders() },
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `Request failed (${res.status})`);
      }
      setReport(data.report);
      setPage(1);
    } catch (err) {
      console.error("[ReportsActualSalesIncome] Fetch error:", err);
      setError(err instanceof Error ? err.message : "Failed to load Actual Sales Income report");
    } finally {
      setIsLoading(false);
    }
  }, [startDate, endDate, branchId]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const derived = useMemo(() => {
    if (!report) return null;
    const totalIncome = report.summary.totalActualSalesIncome;
    const pct = (part: number) => (totalIncome > 0 ? (part / totalIncome) * 100 : 0);

    const pillars = [
      {
        key: "retail",
        label: "Retail Sales (POS)",
        sub: `${report.retailSales.directOrderCount} orders • Excl. transport`,
        amount: report.summary.directRetailSalesExclTransport,
        pct: pct(report.summary.directRetailSalesExclTransport),
        barColor: "bg-emerald-500",
        dotColor: "bg-emerald-500",
        textColor: "text-emerald-600 dark:text-emerald-400",
      },
      {
        key: "topup",
        label: "Member Top-Up (Cash Paid)",
        sub: `${report.memberTopUps.transactionCount} top-ups • Excl. bonus`,
        amount: report.summary.memberTopUpCashPaid,
        pct: pct(report.summary.memberTopUpCashPaid),
        barColor: "bg-indigo-500",
        dotColor: "bg-indigo-500",
        textColor: "text-indigo-600 dark:text-indigo-400",
      },
      {
        key: "corporate",
        label: "Corporate Sales",
        sub: `${report.corporateSales.orderCount} orders • Excl. transport`,
        amount: report.summary.corporateSalesExclTransport,
        pct: pct(report.summary.corporateSalesExclTransport),
        barColor: "bg-amber-500",
        dotColor: "bg-amber-500",
        textColor: "text-amber-600 dark:text-amber-400",
      },
      {
        key: "transport",
        label: "Transport Fees (Retail)",
        sub: `${report.transportFees.retailDeliveryOrderCount} deliveries`,
        amount: report.summary.retailTransportFees,
        pct: pct(report.summary.retailTransportFees),
        barColor: "bg-sky-500",
        dotColor: "bg-sky-500",
        textColor: "text-sky-600 dark:text-sky-400",
      },
    ];

    const totalOperatingCosts =
      opInputs.expenses + opInputs.salary + opInputs.commission + opInputs.staffDebts;
    const finalProfitEstimate =
      Math.round((report.netBalanceAfterVat - totalOperatingCosts) * 100) / 100;
    const profitMarginPct =
      totalIncome > 0 ? Math.round((finalProfitEstimate / totalIncome) * 1000) / 10 : 0;

    // Grand totals across all branch rows + corporate
    const rows = report.branchRows;
    const sum = (fn: (r: (typeof rows)[number]) => number) =>
      Math.round(rows.reduce((s, r) => s + fn(r), 0) * 100) / 100;

    const bkkSplit = report.bkkBranchSplit;
    let bkkSplitDerived: {
      rows: Array<{
        key: string;
        label: string;
        origin: "walkin_15sr" | "walkin_pk" | "online_bkk";
        processedAt: "15sr" | "pk";
        isCrossBranchWalkIn: boolean;
        orderCount: number;
        retailCashAmt: number;
        packageUsageAmt: number;
        corporateAmt: number;
        transportAmt: number;
        basisTotal: number;
        alloc15sr: number;
        allocPk: number;
        allocOnline: number;
      }>;
      totals: {
        orderCount: number;
        retailCashAmt: number;
        packageUsageAmt: number;
        corporateAmt: number;
        transportAmt: number;
        basisTotal: number;
        alloc15sr: number;
        allocPk: number;
        allocOnline: number;
      };
      breakdown15sr: {
        walkInOwn: number;
        crossBranchShare: number;
        onlineWashedHere: number;
        interBranchNet: number;
        total: number;
      };
      breakdownPk: {
        walkInOwn: number;
        crossBranchShare: number;
        onlineWashedHere: number;
        interBranchNet: number;
        total: number;
      };
      onlineWashedAtPk: number;
      onlineWashedAt15sr: number;
      onlineTotal: number;
      grandTotal: number;
      reconciledDiff: number;
      crossBranchRows: Array<{
        id: string;
        billNo: string;
        date: string;
        customerName: string;
        origin: "walkin_15sr" | "walkin_pk";
        processedAt: "15sr" | "pk";
        basisAmt: number;
        storeAmt: number;
        laundryAmt: number;
        isCorporate: boolean;
      }>;
    } | null = null;

    if (bkkSplit) {
      const storeRatio = bkkWalkInStorePct / 100;
      const splitRows = bkkSplit.flows.map((f) => {
        const basisTotal =
          bkkRevenueBasis === "job_value" ? f.totalJobValueAmt : f.totalCashRevenueAmt;
        let alloc15sr = 0;
        let allocPk = 0;
        let allocOnline = 0;

        if (f.origin === "online_bkk") {
          if (bkkOnlineMode === "separate_online") {
            allocOnline = basisTotal;
          } else if (f.processedAt === "pk") {
            allocPk = basisTotal;
          } else {
            alloc15sr = basisTotal;
          }
        } else if (!f.isCrossBranchWalkIn) {
          if (f.origin === "walkin_15sr") alloc15sr = basisTotal;
          else allocPk = basisTotal;
        } else {
          const storeAmt = round2(basisTotal * storeRatio);
          const laundryAmt = round2(basisTotal - storeAmt);
          if (f.origin === "walkin_15sr") {
            alloc15sr = storeAmt;
            allocPk = laundryAmt;
          } else {
            allocPk = storeAmt;
            alloc15sr = laundryAmt;
          }
        }

        return {
          key: f.key,
          label: f.label,
          origin: f.origin,
          processedAt: f.processedAt,
          isCrossBranchWalkIn: f.isCrossBranchWalkIn,
          orderCount: f.orderCount,
          retailCashAmt: f.retailCashAmt,
          packageUsageAmt: f.packageUsageAmt,
          corporateAmt: f.corporateAmt,
          transportAmt: f.transportAmt,
          basisTotal: round2(basisTotal),
          alloc15sr: round2(alloc15sr),
          allocPk: round2(allocPk),
          allocOnline: round2(allocOnline),
        };
      });

      const totals = splitRows.reduce(
        (acc, r) => ({
          orderCount: acc.orderCount + r.orderCount,
          retailCashAmt: round2(acc.retailCashAmt + r.retailCashAmt),
          packageUsageAmt: round2(acc.packageUsageAmt + r.packageUsageAmt),
          corporateAmt: round2(acc.corporateAmt + r.corporateAmt),
          transportAmt: round2(acc.transportAmt + r.transportAmt),
          basisTotal: round2(acc.basisTotal + r.basisTotal),
          alloc15sr: round2(acc.alloc15sr + r.alloc15sr),
          allocPk: round2(acc.allocPk + r.allocPk),
          allocOnline: round2(acc.allocOnline + r.allocOnline),
        }),
        {
          orderCount: 0,
          retailCashAmt: 0,
          packageUsageAmt: 0,
          corporateAmt: 0,
          transportAmt: 0,
          basisTotal: 0,
          alloc15sr: 0,
          allocPk: 0,
          allocOnline: 0,
        }
      );

      const getRow = (k: string) => splitRows.find((r) => r.key === k);
      const r15Own = getRow("walkin_15sr_to_15sr");
      const r15ToPk = getRow("walkin_15sr_to_pk");
      const rPkOwn = getRow("walkin_pk_to_pk");
      const rPkTo15 = getRow("walkin_pk_to_15sr");
      const rOnlinePk = getRow("online_to_pk");
      const rOnline15 = getRow("online_to_15sr");

      const transferOut15 = r15ToPk ? r15ToPk.allocPk : 0;
      const transferIn15 = rPkTo15 ? rPkTo15.alloc15sr : 0;
      const interBranchNet15sr = round2(transferIn15 - transferOut15);
      const interBranchNetPk = round2(transferOut15 - transferIn15);

      const onlineWashedAtPk = rOnlinePk ? rOnlinePk.basisTotal : 0;
      const onlineWashedAt15sr = rOnline15 ? rOnline15.basisTotal : 0;
      const onlineTotal = round2(onlineWashedAtPk + onlineWashedAt15sr);
      const grandTotal = round2(totals.alloc15sr + totals.allocPk + totals.allocOnline);
      const reconciledDiff = round2(grandTotal - totals.basisTotal);

      const crossBranchRows = bkkSplit.crossBranchJobs.map((j) => {
        const basisAmt =
          bkkRevenueBasis === "job_value" ? j.totalJobValueAmt : j.totalCashRevenueAmt;
        const storeAmt = round2(basisAmt * storeRatio);
        const laundryAmt = round2(basisAmt - storeAmt);
        return {
          id: j.id,
          billNo: j.billNo,
          date: j.date,
          customerName: j.customerName,
          origin: j.origin,
          processedAt: j.processedAt,
          basisAmt: round2(basisAmt),
          storeAmt,
          laundryAmt,
          isCorporate: j.isCorporate,
        };
      });

      bkkSplitDerived = {
        rows: splitRows,
        totals,
        breakdown15sr: {
          walkInOwn: r15Own ? r15Own.basisTotal : 0,
          crossBranchShare: round2((r15ToPk?.alloc15sr || 0) + (rPkTo15?.alloc15sr || 0)),
          onlineWashedHere: bkkOnlineMode === "by_processing" ? onlineWashedAt15sr : 0,
          interBranchNet: interBranchNet15sr,
          total: totals.alloc15sr,
        },
        breakdownPk: {
          walkInOwn: rPkOwn ? rPkOwn.basisTotal : 0,
          crossBranchShare: round2((r15ToPk?.allocPk || 0) + (rPkTo15?.allocPk || 0)),
          onlineWashedHere: bkkOnlineMode === "by_processing" ? onlineWashedAtPk : 0,
          interBranchNet: interBranchNetPk,
          total: totals.allocPk,
        },
        onlineWashedAtPk,
        onlineWashedAt15sr,
        onlineTotal,
        grandTotal,
        reconciledDiff,
        crossBranchRows,
      };
    }

    return {
      pillars,
      totalOperatingCosts,
      finalProfitEstimate,
      profitMarginPct,
      dailyRunRate: totalIncome / Math.max(1, report.daySpan),
      branchTotals: {
        retailAmt: sum((r) => r.retailAmt),
        packageAmt: sum((r) => r.packageTotalAmt),
        fuelAmt: sum((r) => r.fuelAmt),
        pkgUsageAmt: sum((r) => r.packageUsageAmt),
        grossIncome:
          sum((r) => r.salesEntryGrossBal) + report.corporateSales.totalSalesExclTransport,
        vat: sum((r) => r.taxVat) + report.corporateSales.vatAmount,
        nett: sum((r) => r.taxNett) + report.corporateSales.nettAfterVat,
        avgPerDay:
          Math.round((sum((r) => r.countBalance) / Math.max(1, report.daySpan)) * 100) / 100,
      },
      bkkSplitDerived,
    };
  }, [report, opInputs, bkkRevenueBasis, bkkWalkInStorePct, bkkOnlineMode]);

  const filteredRedemptions = useMemo(() => {
    const list = report?.memberRedemptions.transactions || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) =>
        t.customerName.toLowerCase().includes(q) ||
        t.billNo.toLowerCase().includes(q) ||
        t.branchName.toLowerCase().includes(q) ||
        t.customerPhone.includes(q)
    );
  }, [report, searchQuery]);

  const filteredTopUps = useMemo(() => {
    const list = report?.memberTopUps.transactions || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) =>
        t.customerName.toLowerCase().includes(q) ||
        t.packageName.toLowerCase().includes(q) ||
        t.branchName.toLowerCase().includes(q) ||
        t.paymentChannel.toLowerCase().includes(q) ||
        t.packageType.toLowerCase().includes(q)
    );
  }, [report, searchQuery]);

  const activeTxCount =
    activeTab === "redemptions" ? filteredRedemptions.length : filteredTopUps.length;
  const totalPages = Math.max(1, Math.ceil(activeTxCount / pageSize));
  const paginatedRedemptions = filteredRedemptions.slice((page - 1) * pageSize, page * pageSize);
  const paginatedTopUps = filteredTopUps.slice((page - 1) * pageSize, page * pageSize);

  const handleExportExcel = () => {
    if (!report || !derived) return;
    const lines: string[] = [];
    lines.push(
      `ACTUAL SALES INCOME REPORT,"${format(startDate, "yyyy-MM-dd")} to ${format(endDate, "yyyy-MM-dd")}"`
    );
    lines.push("");

    lines.push("=== BRANCH & ONLINE BREAKDOWN ===");
    lines.push(
      "Branch / Channel,Region,Retail POS,Packages (New),Packages (Renew),Packages Total,Transport Fees,Member Redemptions (Non-Cash),Gross Income,VAT (7%),Nett After VAT,Avg Orders/Day"
    );
    report.branchRows.forEach((b) => {
      lines.push(
        `"${b.branchName}","${b.region}",${b.retailAmt.toFixed(2)},${b.packageNewAmt.toFixed(2)},${b.packageRenewAmt.toFixed(2)},${b.packageTotalAmt.toFixed(2)},${b.fuelAmt.toFixed(2)},${b.packageUsageAmt.toFixed(2)},${b.salesEntryGrossBal.toFixed(2)},${b.taxVat.toFixed(2)},${b.taxNett.toFixed(2)},${b.countAvgPerDay.toFixed(2)}`
      );
    });
    lines.push(
      `"Corporate Sales (B2B)","All",${report.corporateSales.totalSalesExclTransport.toFixed(2)},0.00,0.00,0.00,0.00,0.00,${report.corporateSales.totalSalesExclTransport.toFixed(2)},${report.corporateSales.vatAmount.toFixed(2)},${report.corporateSales.nettAfterVat.toFixed(2)},${(report.corporateSales.orderCount / Math.max(1, report.daySpan)).toFixed(2)}`
    );
    lines.push("");

    lines.push("=== FINAL P&L SUMMARY (SECTIONS 1 - 8) ===");
    lines.push("Line Item,Amount (THB)");
    lines.push(`1. Retail Sales (Direct excl. transport),${report.summary.directRetailSalesExclTransport.toFixed(2)}`);
    lines.push(`2. Member Redemptions (Non-Cash),${report.summary.memberRedemptionsNonCash.toFixed(2)}`);
    lines.push(`3. Member Top-Up Cash Paid (Excl. Bonus),${report.summary.memberTopUpCashPaid.toFixed(2)}`);
    lines.push(`   Member Bonus Credits (Non-Cash),${report.summary.memberBonusCreditsNonCash.toFixed(2)}`);
    lines.push(`   Total Member Credits Issued,${report.memberTopUps.totalCreditsIssued.toFixed(2)}`);
    lines.push(`4. Transport Fees (Retail),${report.summary.retailTransportFees.toFixed(2)}`);
    lines.push(`5. Corporate Sales (Excl. Transport),${report.summary.corporateSalesExclTransport.toFixed(2)}`);
    lines.push(`6. TOTAL ACTUAL SALES INCOME,${report.summary.totalActualSalesIncome.toFixed(2)}`);
    lines.push(`7. Less: VAT Expense (7% Inclusive),${report.vat.vatAmount.toFixed(2)}`);
    lines.push(`8. NET BALANCE INCOME AFTER VAT,${report.netBalanceAfterVat.toFixed(2)}`);
    lines.push(`Unused Package Cash on Hand,${report.summary.unusedPackageCashOnHand.toFixed(2)}`);
    lines.push(`Operating Deductions (Expenses/Salary/Comm/Debts),${derived.totalOperatingCosts.toFixed(2)}`);
    lines.push(`FINAL PROFIT ESTIMATE,${derived.finalProfitEstimate.toFixed(2)}`);

    const csv = "\uFEFF" + lines.join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `actual-sales-income-${format(startDate, "yyyy-MM-dd")}_to_${format(endDate, "yyyy-MM-dd")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* HEADER & FILTER BAR */}
      <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-emerald-500 text-white flex items-center justify-center shadow-sm">
              <Calculator size={19} />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                Actual Sales Income &amp; Branch P&amp;L
              </h2>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {format(startDate, "MMM d, yyyy")} – {format(endDate, "MMM d, yyyy")} •{" "}
                {report?.daySpan || 1} days • Online (Bangkok &amp; Pattaya) + Physical Branches
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5">
              <Store size={14} className="text-slate-400" />
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
              >
                <option value="all">All Branches &amp; Online</option>
                <option value="ONLINE">Online Only (BKK + PTY)</option>
                {(report?.availableBranches || []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={fetchReport}
              disabled={isLoading}
              className="flex items-center gap-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750 text-xs font-bold text-slate-700 dark:text-slate-200 rounded-xl px-3 py-2 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
              Refresh
            </button>

            <button
              onClick={handleExportExcel}
              disabled={!report}
              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold rounded-xl px-3.5 py-2 cursor-pointer shadow-xs disabled:opacity-50"
            >
              <Download size={13} />
              Export Excel
            </button>

            <button
              onClick={() => {
                document.body.classList.add("printing-report");
                setTimeout(() => window.print(), 50);
              }}
              className="flex items-center gap-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750 text-xs font-bold text-slate-700 dark:text-slate-200 rounded-xl px-3 py-2 cursor-pointer"
            >
              <Printer size={13} className="text-slate-500" />
              Print / PDF
            </button>
          </div>
        </div>

        {/* Date Presets + Custom Picker */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: "thisMonth", label: "This Month" },
                { id: "lastMonth", label: "Last Month" },
                { id: "30days", label: "30 Days" },
                { id: "7days", label: "7 Days" },
                { id: "today", label: "Today" },
                { id: "yesterday", label: "Yesterday" },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                onClick={() => applyPreset(p.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                  datePreset === p.id
                    ? "bg-indigo-600 text-white shadow-2xs"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Calendar size={13} className="text-slate-400" />
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 dark:text-slate-200"
            />
            <span className="text-slate-400 font-bold">–</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 dark:text-slate-200"
            />
            <button
              onClick={applyCustomRange}
              className="px-2.5 py-1 rounded-lg bg-slate-800 dark:bg-indigo-600 text-white text-xs font-extrabold hover:opacity-90 cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>
      </div>

      {/* Loading / Error */}
      {isLoading && !report && (
        <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200 dark:border-slate-800 p-16 flex flex-col items-center justify-center gap-3">
          <Loader2 size={28} className="animate-spin text-indigo-600" />
          <p className="text-xs font-bold text-slate-500">
            Calculating Actual Sales Income &amp; branch breakdown...
          </p>
        </div>
      )}

      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-2xl p-4 flex items-center gap-3 text-rose-700 dark:text-rose-300 text-xs font-bold">
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}

      {report && derived && (
        <>
          {/* 1. HERO KPI STRIP */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* Total Actual Sales Income */}
            <div className="rounded-2xl bg-gradient-to-br from-indigo-600 to-indigo-700 text-white p-5 shadow-md">
              <div className="flex items-center justify-between text-indigo-100 text-[11px] font-black uppercase tracking-wider">
                <span>Total Actual Sales Income</span>
                <TrendingUp size={15} />
              </div>
              <div className="text-2xl font-black mt-2 tracking-tight">
                {formatMoney(report.summary.totalActualSalesIncome)}
              </div>
              <div className="mt-3 pt-2.5 border-t border-white/15 flex items-center justify-between text-[11px] text-indigo-100 font-semibold">
                <span>Daily Run-Rate</span>
                <span className="font-black text-white">
                  {formatMoneyCompact(derived.dailyRunRate)} / day
                </span>
              </div>
            </div>

            {/* VAT Expense (7%) */}
            <div className="bg-white dark:bg-slate-850 rounded-2xl border border-rose-200/80 dark:border-rose-900/50 p-5 shadow-xs">
              <div className="flex items-center justify-between text-rose-600 dark:text-rose-400 text-[11px] font-black uppercase tracking-wider">
                <span>VAT Expense (7% Inclusive)</span>
                <Percent size={15} />
              </div>
              <div className="text-2xl font-black text-rose-600 dark:text-rose-400 mt-2 tracking-tight">
                -{formatMoney(report.vat.vatAmount)}
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 font-semibold">
                <span>Formula</span>
                <span className="font-bold text-slate-700 dark:text-slate-300">
                  Income × 7 / 107
                </span>
              </div>
            </div>

            {/* Net Balance After VAT */}
            <div className="bg-white dark:bg-slate-850 rounded-2xl border border-emerald-200/80 dark:border-emerald-900/50 p-5 shadow-xs">
              <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400 text-[11px] font-black uppercase tracking-wider">
                <span>Net Balance After VAT</span>
                <CheckCircle2 size={15} />
              </div>
              <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-2 tracking-tight">
                {formatMoney(report.netBalanceAfterVat)}
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 font-semibold">
                <span>Profit Est. (after opex)</span>
                <span className="font-black text-slate-800 dark:text-slate-100">
                  {formatMoneyCompact(derived.finalProfitEstimate)}
                </span>
              </div>
            </div>

            {/* Member Wallet & Package Cash Health */}
            <div className="bg-white dark:bg-slate-850 rounded-2xl border border-purple-200/80 dark:border-purple-900/50 p-5 shadow-xs">
              <div className="flex items-center justify-between text-purple-600 dark:text-purple-400 text-[11px] font-black uppercase tracking-wider">
                <span>Unused Package Cash</span>
                <Wallet size={15} />
              </div>
              <div
                className={`text-2xl font-black mt-2 tracking-tight ${
                  report.summary.unusedPackageCashOnHand >= 0
                    ? "text-purple-600 dark:text-purple-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {formatMoney(report.summary.unusedPackageCashOnHand)}
              </div>
              <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 font-semibold">
                <span>Top-Up vs Redemptions</span>
                <span className="font-bold text-slate-700 dark:text-slate-300">
                  {formatMoneyCompact(report.memberTopUps.actualCashPaid)} −{" "}
                  {formatMoneyCompact(report.memberRedemptions.totalRedeemed)}
                </span>
              </div>
            </div>
          </div>

          {/* 2. VISUAL 4-PILLAR INCOME COMPOSITION */}
          <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Actual Sales Income Composition
                </h3>
                <p className="text-[11px] font-medium text-slate-500">
                  Excludes non-cash Member Redemptions ({formatMoney(report.memberRedemptions.totalRedeemed)})
                  and Bonus Credits ({formatMoney(report.memberTopUps.bonusCredits)}) to prevent
                  double-counting
                </p>
              </div>
            </div>

            {/* Stacked Bar */}
            <div className="w-full h-3.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              {derived.pillars.map((p) =>
                p.pct > 0 ? (
                  <div
                    key={p.key}
                    className={`${p.barColor} h-full transition-all`}
                    style={{ width: `${p.pct}%` }}
                    title={`${p.label}: ${formatMoney(p.amount)} (${p.pct.toFixed(1)}%)`}
                  />
                ) : null
              )}
            </div>

            {/* 4 Pillar Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {derived.pillars.map((p) => (
                <div
                  key={p.key}
                  className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${p.dotColor}`} />
                      <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100 truncate">
                        {p.label}
                      </span>
                    </div>
                    <span className="text-[11px] font-black text-slate-500">
                      {p.pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className={`text-lg font-black mt-1.5 ${p.textColor}`}>
                    {formatMoney(p.amount)}
                  </div>
                  <div className="text-[10px] font-semibold text-slate-400 mt-0.5">{p.sub}</div>
                </div>
              ))}
            </div>
          </div>

          {/* 3. CLEAN WORKSPACE TABS */}
          <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
            <div className="flex items-center gap-1.5 p-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 overflow-x-auto">
              {(
                [
                  { id: "branches", label: "Branches & Online (BKK / PTY)", icon: MapPin },
                  { id: "bkk-split", label: "BKK Split (15SR vs PK)", icon: ArrowLeftRight },
                  { id: "statement", label: "P&L Statement & Profit Calculator", icon: Calculator },
                  {
                    id: "redemptions",
                    label: `Member Redemptions (${report.memberRedemptions.transactionCount})`,
                    icon: Receipt,
                  },
                  {
                    id: "topups",
                    label: `Member Top-Ups (${report.memberTopUps.transactionCount})`,
                    icon: Wallet,
                  },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setSearchQuery("");
                      setPage(1);
                    }}
                    className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all shrink-0 cursor-pointer ${
                      active
                        ? "bg-indigo-600 text-white shadow-xs"
                        : "text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                    }`}
                  >
                    <Icon size={14} />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* TAB 1: BRANCHES & ONLINE (BANGKOK / PATTAYA) */}
            {activeTab === "branches" && (
              <div className="p-5 space-y-6">
                {/* Online Business Split: Bangkok vs Pattaya */}
                <div className="rounded-2xl border border-indigo-200/70 dark:border-indigo-900/50 bg-gradient-to-br from-indigo-50/60 via-white to-sky-50/50 dark:from-indigo-950/20 dark:via-slate-850 dark:to-sky-950/20 p-4 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
                        <Globe size={16} />
                      </div>
                      <div>
                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                          Online Business Breakdown — Bangkok vs. Pattaya
                        </h4>
                        <p className="text-[11px] font-medium text-slate-500">
                          Combined Online Income:{" "}
                          <strong className="text-indigo-600 dark:text-indigo-400">
                            {formatMoney(report.onlineBreakdown.totalIncome)}
                          </strong>{" "}
                          ({report.onlineBreakdown.totalOrders.toLocaleString()} transactions)
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Bangkok vs Pattaya Split Bar */}
                  <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                    <div
                      className="bg-indigo-600 h-full"
                      style={{ width: `${report.onlineBreakdown.bangkokSharePct}%` }}
                    />
                    <div
                      className="bg-sky-500 h-full"
                      style={{ width: `${report.onlineBreakdown.pattayaSharePct}%` }}
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {[
                      {
                        row: report.onlineBreakdown.bangkok,
                        share: report.onlineBreakdown.bangkokSharePct,
                        accent: "text-indigo-600 dark:text-indigo-400",
                        badge: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
                      },
                      {
                        row: report.onlineBreakdown.pattaya,
                        share: report.onlineBreakdown.pattayaSharePct,
                        accent: "text-sky-600 dark:text-sky-400",
                        badge: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
                      },
                    ].map(({ row, share, accent, badge }) => (
                      <div
                        key={row.branchId}
                        className="rounded-xl bg-white dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-4"
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-black text-slate-900 dark:text-white">
                            {row.branchName}
                          </span>
                          <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${badge}`}>
                            {share.toFixed(1)}% of Online
                          </span>
                        </div>
                        <div className={`text-xl font-black ${accent}`}>
                          {formatMoney(row.salesEntryGrossBal)}
                        </div>
                        <div className="mt-3 grid grid-cols-3 gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                          <div>
                            <div className="text-slate-400 font-semibold">Retail POS</div>
                            <div className="font-extrabold text-slate-700 dark:text-slate-200">
                              {formatMoneyCompact(row.retailAmt)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-400 font-semibold">Top-Ups</div>
                            <div className="font-extrabold text-slate-700 dark:text-slate-200">
                              {formatMoneyCompact(row.packageTotalAmt)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-400 font-semibold">Transport</div>
                            <div className="font-extrabold text-slate-700 dark:text-slate-200">
                              {formatMoneyCompact(row.fuelAmt)}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Unified Branch Performance Table */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      All Branches &amp; Channels Performance
                    </h4>
                    <span className="text-[11px] font-semibold text-slate-400">
                      VAT calculated at 7% inclusive on Gross Income
                    </span>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[10px] font-black uppercase tracking-wider text-slate-500">
                          <th className="py-3 px-4">Branch / Channel</th>
                          <th className="py-3 px-3 text-right">Retail (POS)</th>
                          <th className="py-3 px-3 text-right">Packages (New/Ren)</th>
                          <th className="py-3 px-3 text-right">Transport</th>
                          <th className="py-3 px-3 text-right">Pkg Usage (Non-Cash)</th>
                          <th className="py-3 px-3 text-right">Gross Income</th>
                          <th className="py-3 px-3 text-right">VAT (7%)</th>
                          <th className="py-3 px-3 text-right">Nett After VAT</th>
                          <th className="py-3 px-4 text-right">Avg/Day</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {report.branchRows.map((b) => (
                          <tr
                            key={b.branchId}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded ${
                                    b.channelType === "online"
                                      ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                                      : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  }`}
                                >
                                  {b.channelType === "online" ? "Online" : "Store"}
                                </span>
                                <span className="font-extrabold text-slate-800 dark:text-slate-100">
                                  {b.branchName}
                                </span>
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right font-semibold">
                              {formatMoney(b.retailAmt)}
                              <span className="block text-[10px] text-slate-400">
                                {b.retailCount} ord
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right font-semibold">
                              {formatMoney(b.packageTotalAmt)}
                              <span className="block text-[10px] text-slate-400">
                                {b.packageNewCount}N / {b.packageRenewCount}R
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right font-semibold text-sky-600 dark:text-sky-400">
                              {formatMoney(b.fuelAmt)}
                            </td>
                            <td className="py-3 px-3 text-right font-semibold text-purple-600 dark:text-purple-400">
                              {formatMoney(b.packageUsageAmt)}
                            </td>
                            <td className="py-3 px-3 text-right font-black text-slate-900 dark:text-white">
                              {formatMoney(b.salesEntryGrossBal)}
                            </td>
                            <td className="py-3 px-3 text-right font-bold text-rose-600 dark:text-rose-400">
                              {formatMoney(b.taxVat)}
                            </td>
                            <td className="py-3 px-3 text-right font-black text-emerald-600 dark:text-emerald-400">
                              {formatMoney(b.taxNett)}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-slate-500">
                              {b.countAvgPerDay.toFixed(1)}
                            </td>
                          </tr>
                        ))}

                        {/* Corporate B2B Row */}
                        <tr className="bg-amber-50/40 dark:bg-amber-950/15 hover:bg-amber-50/70 dark:hover:bg-amber-950/25">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300">
                                B2B
                              </span>
                              <span className="font-extrabold text-slate-800 dark:text-slate-100">
                                Corporate Sales (Excl. Transport)
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-semibold text-amber-700 dark:text-amber-400">
                            {formatMoney(report.corporateSales.totalSalesExclTransport)}
                            <span className="block text-[10px] text-slate-400">
                              {report.corporateSales.orderCount} ord
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right text-slate-400">—</td>
                          <td className="py-3 px-3 text-right text-slate-400">—</td>
                          <td className="py-3 px-3 text-right text-slate-400">—</td>
                          <td className="py-3 px-3 text-right font-black text-slate-900 dark:text-white">
                            {formatMoney(report.corporateSales.totalSalesExclTransport)}
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-rose-600 dark:text-rose-400">
                            {formatMoney(report.corporateSales.vatAmount)}
                          </td>
                          <td className="py-3 px-3 text-right font-black text-emerald-600 dark:text-emerald-400">
                            {formatMoney(report.corporateSales.nettAfterVat)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-slate-500">
                            {(report.corporateSales.orderCount / Math.max(1, report.daySpan)).toFixed(1)}
                          </td>
                        </tr>

                        {/* Grand Total Row */}
                        <tr className="bg-slate-100/90 dark:bg-slate-800/90 font-black border-t-2 border-slate-300 dark:border-slate-700">
                          <td className="py-3.5 px-4 uppercase text-slate-900 dark:text-white">
                            Grand Total
                          </td>
                          <td className="py-3.5 px-3 text-right">
                            {formatMoney(
                              derived.branchTotals.retailAmt +
                                report.corporateSales.totalSalesExclTransport
                            )}
                          </td>
                          <td className="py-3.5 px-3 text-right">
                            {formatMoney(derived.branchTotals.packageAmt)}
                          </td>
                          <td className="py-3.5 px-3 text-right text-sky-600 dark:text-sky-400">
                            {formatMoney(derived.branchTotals.fuelAmt)}
                          </td>
                          <td className="py-3.5 px-3 text-right text-purple-600 dark:text-purple-400">
                            {formatMoney(derived.branchTotals.pkgUsageAmt)}
                          </td>
                          <td className="py-3.5 px-3 text-right text-indigo-600 dark:text-indigo-400">
                            {formatMoney(report.summary.totalActualSalesIncome)}
                          </td>
                          <td className="py-3.5 px-3 text-right text-rose-600 dark:text-rose-400">
                            {formatMoney(report.vat.vatAmount)}
                          </td>
                          <td className="py-3.5 px-3 text-right text-emerald-600 dark:text-emerald-400">
                            {formatMoney(report.netBalanceAfterVat)}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            {derived.branchTotals.avgPerDay.toFixed(1)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 1B: BKK SPLIT PROTOTYPE (15 SUKHUMVIT VS PHATTANAKARN) */}
            {activeTab === "bkk-split" && report.bkkBranchSplit && derived.bkkSplitDerived && (
              <div className="p-5 space-y-5">
                {/* Interactive Simulation Controls */}
                <div className="rounded-2xl border border-indigo-200/80 dark:border-indigo-900/60 bg-gradient-to-br from-indigo-50/60 via-white to-amber-50/40 dark:from-indigo-950/20 dark:via-slate-850 dark:to-amber-950/10 p-4 space-y-3.5">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                        <ArrowLeftRight size={16} />
                      </div>
                      <div>
                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                          BKK Revenue Split Prototype — 15 Sukhumvit vs Phattanakarn
                        </h4>
                        <p className="text-[11px] font-medium text-slate-500">
                          ดึงจากข้อมูลจริงในระบบ (branchId + source + processingBranchId) • ทดลองปรับสัดส่วนเพื่อเปรียบเทียบตัวเลขได้ทันที
                        </p>
                      </div>
                    </div>
                    {branchId !== "all" && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[10.5px] font-bold">
                        <AlertTriangle size={12} /> แนะนำเลือก Branch: All Branches เพื่อเห็นยอดข้ามสาขาครบ
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 pt-1">
                    {/* Basis Selector */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                        1. ฐานยอดรายได้ (Revenue Basis)
                      </div>
                      <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => setBkkRevenueBasis("job_value")}
                          className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                            bkkRevenueBasis === "job_value"
                              ? "bg-indigo-600 text-white shadow-2xs"
                              : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                          }`}
                        >
                          ยอดบริการรวม (รวมใช้แพ็กเกจ)
                        </button>
                        <button
                          type="button"
                          onClick={() => setBkkRevenueBasis("cash_only")}
                          className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                            bkkRevenueBasis === "cash_only"
                              ? "bg-indigo-600 text-white shadow-2xs"
                              : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                          }`}
                        >
                          เฉพาะเงินสด/ขายตรง
                        </button>
                      </div>
                    </div>

                    {/* Walk-In Cross-Branch Split */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                        2. สัดส่วน Walk-In ข้ามสาขา (หน้าร้าน / โรงซัก)
                      </div>
                      <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        {[
                          { pct: 100, label: "100/0" },
                          { pct: 50, label: "50/50" },
                          { pct: 40, label: "40/60" },
                          { pct: 30, label: "30/70" },
                          { pct: 0, label: "0/100" },
                        ].map((opt) => (
                          <button
                            key={opt.pct}
                            type="button"
                            onClick={() => setBkkWalkInStorePct(opt.pct)}
                            className={`flex-1 py-1.5 px-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                              bkkWalkInStorePct === opt.pct
                                ? "bg-amber-500 text-white shadow-2xs"
                                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                            }`}
                            title={
                              opt.pct === 100
                                ? "ยึดสาขาที่รับผ้า 100%"
                                : opt.pct === 0
                                  ? "ยึดสาขาที่ซักจริง 100%"
                                  : `หน้าร้าน ${opt.pct}% / โรงซัก ${100 - opt.pct}%`
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Online BKK Mode */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                        3. การปันยอด Online BKK
                      </div>
                      <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => setBkkOnlineMode("by_processing")}
                          className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                            bkkOnlineMode === "by_processing"
                              ? "bg-emerald-600 text-white shadow-2xs"
                              : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                          }`}
                        >
                          ปันเข้าสาขาที่ซักจริง
                        </button>
                        <button
                          type="button"
                          onClick={() => setBkkOnlineMode("separate_online")}
                          className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                            bkkOnlineMode === "separate_online"
                              ? "bg-emerald-600 text-white shadow-2xs"
                              : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                          }`}
                        >
                          แยกคอลัมน์ Online
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Reconciliation Summary Cards */}
                <div
                  className={`grid grid-cols-1 md:grid-cols-2 ${
                    bkkOnlineMode === "separate_online" ? "xl:grid-cols-4" : "xl:grid-cols-3"
                  } gap-4`}
                >
                  {/* 15 Sukhumvit Card */}
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-850 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                        15 Sukhumvit Residences
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                          derived.bkkSplitDerived.breakdown15sr.interBranchNet < 0
                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                            : derived.bkkSplitDerived.breakdown15sr.interBranchNet > 0
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        Inter-Branch:{" "}
                        {derived.bkkSplitDerived.breakdown15sr.interBranchNet > 0 ? "+" : ""}
                        {formatMoneyCompact(derived.bkkSplitDerived.breakdown15sr.interBranchNet)}
                      </span>
                    </div>
                    <div className="text-2xl font-black text-slate-900 dark:text-white">
                      {formatMoney(derived.bkkSplitDerived.breakdown15sr.total)}
                    </div>
                    <div className="text-[11px] text-slate-500 space-y-0.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex justify-between">
                        <span>Walk-In ซักเอง</span>
                        <span className="font-bold text-slate-700 dark:text-slate-300">
                          {formatMoney(derived.bkkSplitDerived.breakdown15sr.walkInOwn)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>ส่วนแบ่ง Walk-In ข้ามสาขา ({bkkWalkInStorePct}%)</span>
                        <span className="font-bold text-amber-700 dark:text-amber-400">
                          {formatMoney(derived.bkkSplitDerived.breakdown15sr.crossBranchShare)}
                        </span>
                      </div>
                      {bkkOnlineMode === "by_processing" && (
                        <div className="flex justify-between">
                          <span>Online ที่ซักที่ 15SR</span>
                          <span className="font-bold text-indigo-600 dark:text-indigo-400">
                            {formatMoney(derived.bkkSplitDerived.breakdown15sr.onlineWashedHere)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Phattanakarn Card */}
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-850 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                        Phattanakarn (PK Hub)
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                          derived.bkkSplitDerived.breakdownPk.interBranchNet > 0
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : derived.bkkSplitDerived.breakdownPk.interBranchNet < 0
                              ? "bg-rose-50 text-rose-700 border border-rose-200"
                              : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        Inter-Branch:{" "}
                        {derived.bkkSplitDerived.breakdownPk.interBranchNet > 0 ? "+" : ""}
                        {formatMoneyCompact(derived.bkkSplitDerived.breakdownPk.interBranchNet)}
                      </span>
                    </div>
                    <div className="text-2xl font-black text-slate-900 dark:text-white">
                      {formatMoney(derived.bkkSplitDerived.breakdownPk.total)}
                    </div>
                    <div className="text-[11px] text-slate-500 space-y-0.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex justify-between">
                        <span>Walk-In ซักเอง</span>
                        <span className="font-bold text-slate-700 dark:text-slate-300">
                          {formatMoney(derived.bkkSplitDerived.breakdownPk.walkInOwn)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>รับโอนซักจาก 15SR ({100 - bkkWalkInStorePct}%)</span>
                        <span className="font-bold text-amber-700 dark:text-amber-400">
                          {formatMoney(derived.bkkSplitDerived.breakdownPk.crossBranchShare)}
                        </span>
                      </div>
                      {bkkOnlineMode === "by_processing" && (
                        <div className="flex justify-between">
                          <span>Online ที่ซักที่ PK</span>
                          <span className="font-bold text-indigo-600 dark:text-indigo-400">
                            {formatMoney(derived.bkkSplitDerived.breakdownPk.onlineWashedHere)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Online BKK Separate Card */}
                  {bkkOnlineMode === "separate_online" && (
                    <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                          Online BKK (แยกช่องทาง)
                        </span>
                        <Globe size={14} className="text-indigo-600" />
                      </div>
                      <div className="text-2xl font-black text-indigo-900 dark:text-indigo-100">
                        {formatMoney(derived.bkkSplitDerived.onlineTotal)}
                      </div>
                      <div className="text-[11px] text-slate-500 space-y-0.5 pt-1 border-t border-indigo-200/60 dark:border-indigo-900/40">
                        <div className="flex justify-between">
                          <span>ซักที่ PK</span>
                          <span className="font-bold text-slate-700 dark:text-slate-300">
                            {formatMoney(derived.bkkSplitDerived.onlineWashedAtPk)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>ซักที่ 15SR</span>
                          <span className="font-bold text-slate-700 dark:text-slate-300">
                            {formatMoney(derived.bkkSplitDerived.onlineWashedAt15sr)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Grand Total Reconciliation Card */}
                  <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                        BKK Grand Total
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                        <CheckCircle2 size={11} />
                        {Math.abs(derived.bkkSplitDerived.reconciledDiff) < 0.01
                          ? "ตรง 100% ไม่นับซ้ำ"
                          : `Diff ${formatMoney(derived.bkkSplitDerived.reconciledDiff)}`}
                      </span>
                    </div>
                    <div className="text-2xl font-black text-emerald-900 dark:text-emerald-100">
                      {formatMoney(derived.bkkSplitDerived.grandTotal)}
                    </div>
                    <div className="text-[11px] text-emerald-900/80 dark:text-emerald-200/80 space-y-0.5 pt-1 border-t border-emerald-200/70 dark:border-emerald-900/40">
                      <div className="flex justify-between">
                        <span>จำนวนบิลทั้งหมด</span>
                        <span className="font-bold">
                          {derived.bkkSplitDerived.totals.orderCount.toLocaleString()} บิล
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>อ้างอิง: เติมแพ็กเกจ BKK (ไม่รวมด้านบน)</span>
                        <span className="font-bold">
                          {formatMoney(report.bkkBranchSplit.bkkTopUpCash.total)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Data Audit Callout for Online orders defaulting to 15SR */}
                {report.bkkBranchSplit.onlineDefaultedTo15srCount > 0 && (
                  <div className="flex items-start gap-2.5 p-3.5 rounded-2xl border border-amber-200 bg-amber-50/80 dark:bg-amber-950/20 dark:border-amber-900/50 text-xs text-amber-900 dark:text-amber-200">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600" />
                    <div className="space-y-0.5">
                      <div className="font-black">
                        จุดตรวจสอบข้อมูล: งาน Online BKK จำนวน{" "}
                        {report.bkkBranchSplit.onlineDefaultedTo15srCount.toLocaleString()} บิล
                        ไม่ได้ระบุสาขาที่ซักจริง (processingBranchId ว่าง)
                      </div>
                      <div className="text-[11px] opacity-90">
                        ระบบจึงจัดไปอยู่ฝั่ง <strong>15 Sukhumvit</strong> โดยอัตโนมัติ (มูลค่า{" "}
                        <strong>
                          {formatMoney(
                            bkkRevenueBasis === "job_value"
                              ? report.bkkBranchSplit.onlineDefaultedTo15srJobValueAmt
                              : report.bkkBranchSplit.onlineDefaultedTo15srCashAmt
                          )}
                        </strong>
                        ) — แนะนำเช็คกับทีมว่าบิลกลุ่มนี้ซักที่ 15SR จริงทั้งหมดหรือไม่ หากบางส่วนซักที่ PK ให้กดเลือก{" "}
                        <strong>Processing Branch = Phattanakarn</strong> เพื่อความแม่นยำครับ
                      </div>
                    </div>
                  </div>
                )}

                {/* Table 1: BKK Revenue Flow Matrix */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-850">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40">
                    <h5 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                      1. ตารางแยกยอดตามเส้นทางผ้า (จุดรับงาน × สาขาที่ซักจริง)
                    </h5>
                    <span className="text-[10.5px] font-bold text-slate-500">
                      {bkkRevenueBasis === "job_value"
                        ? "ฐาน: ขายตรง + ใช้แพ็กเกจ + Corporate + ค่าส่ง"
                        : "ฐาน: เฉพาะเงินสด/ขายตรง + Corporate + ค่าส่ง"}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-700 text-[10px] font-black uppercase tracking-wider text-slate-500 bg-slate-50/40 dark:bg-slate-800/20">
                          <th className="py-2.5 px-4">ช่องทาง / เส้นทางผ้า</th>
                          <th className="py-2.5 px-2 text-right">บิล</th>
                          <th className="py-2.5 px-2 text-right">ขายตรง</th>
                          <th className="py-2.5 px-2 text-right">ใช้แพ็กเกจ</th>
                          <th className="py-2.5 px-2 text-right">Corporate</th>
                          <th className="py-2.5 px-2 text-right">ค่าส่ง</th>
                          <th className="py-2.5 px-3 text-right">ยอดรวม (ฐานที่เลือก)</th>
                          <th className="py-2.5 px-3 text-right text-indigo-700 dark:text-indigo-400">
                            ปันเข้า 15SR
                          </th>
                          <th className="py-2.5 px-3 text-right text-amber-700 dark:text-amber-400">
                            ปันเข้า PK
                          </th>
                          {bkkOnlineMode === "separate_online" && (
                            <th className="py-2.5 px-3 text-right text-emerald-700 dark:text-emerald-400">
                              Online BKK
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {derived.bkkSplitDerived.rows.map((r) => (
                          <tr
                            key={r.key}
                            className={
                              r.isCrossBranchWalkIn
                                ? "bg-amber-50/50 dark:bg-amber-950/15"
                                : "hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
                            }
                          >
                            <td className="py-2.5 px-4 font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <span>{r.label}</span>
                                {r.isCrossBranchWalkIn && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-200/80 text-amber-900 text-[9.5px] font-black">
                                    โอนซักข้ามสาขา ({bkkWalkInStorePct}/{100 - bkkWalkInStorePct})
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono text-slate-600 dark:text-slate-300">
                              {r.orderCount.toLocaleString()}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono">
                              {formatMoney(r.retailCashAmt)}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono text-slate-500">
                              {formatMoney(r.packageUsageAmt)}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono">
                              {formatMoney(r.corporateAmt)}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono">
                              {formatMoney(r.transportAmt)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-black text-slate-900 dark:text-white">
                              {formatMoney(r.basisTotal)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-indigo-700 dark:text-indigo-400">
                              {formatMoney(r.alloc15sr)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-700 dark:text-amber-400">
                              {formatMoney(r.allocPk)}
                            </td>
                            {bkkOnlineMode === "separate_online" && (
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                                {formatMoney(r.allocOnline)}
                              </td>
                            )}
                          </tr>
                        ))}
                        <tr className="bg-slate-100/90 dark:bg-slate-800/80 font-black text-slate-900 dark:text-white border-t-2 border-slate-300 dark:border-slate-600">
                          <td className="py-3 px-4">รวมทั้งหมด (BKK Total)</td>
                          <td className="py-3 px-2 text-right font-mono">
                            {derived.bkkSplitDerived.totals.orderCount.toLocaleString()}
                          </td>
                          <td className="py-3 px-2 text-right font-mono">
                            {formatMoney(derived.bkkSplitDerived.totals.retailCashAmt)}
                          </td>
                          <td className="py-3 px-2 text-right font-mono">
                            {formatMoney(derived.bkkSplitDerived.totals.packageUsageAmt)}
                          </td>
                          <td className="py-3 px-2 text-right font-mono">
                            {formatMoney(derived.bkkSplitDerived.totals.corporateAmt)}
                          </td>
                          <td className="py-3 px-2 text-right font-mono">
                            {formatMoney(derived.bkkSplitDerived.totals.transportAmt)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono">
                            {formatMoney(derived.bkkSplitDerived.totals.basisTotal)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-indigo-700 dark:text-indigo-300">
                            {formatMoney(derived.bkkSplitDerived.totals.alloc15sr)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-amber-700 dark:text-amber-300">
                            {formatMoney(derived.bkkSplitDerived.totals.allocPk)}
                          </td>
                          {bkkOnlineMode === "separate_online" && (
                            <td className="py-3 px-3 text-right font-mono text-emerald-700 dark:text-emerald-300">
                              {formatMoney(derived.bkkSplitDerived.totals.allocOnline)}
                            </td>
                          )}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Table 2: Cross-Branch Walk-In Drilldown */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-850">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40">
                    <h5 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                      2. รายการบิล Walk-In ที่โอนซักข้ามสาขา (
                      {report.bkkBranchSplit.crossBranchTotalCount.toLocaleString()} บิล)
                    </h5>
                    {report.bkkBranchSplit.crossBranchTotalCount >
                      report.bkkBranchSplit.crossBranchJobs.length && (
                      <span className="text-[10.5px] font-bold text-slate-500">
                        แสดงล่าสุด {report.bkkBranchSplit.crossBranchJobs.length} รายการ
                      </span>
                    )}
                  </div>
                  {derived.bkkSplitDerived.crossBranchRows.length === 0 ? (
                    <div className="py-10 text-center text-xs font-semibold text-slate-400">
                      ไม่พบบิล Walk-In ที่โอนซักข้ามสาขาในช่วงวันที่ที่เลือก
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-96 overflow-y-auto">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 z-10">
                          <tr className="border-b border-slate-200 dark:border-slate-700 text-[10px] font-black uppercase tracking-wider text-slate-500">
                            <th className="py-2.5 px-4">วันที่</th>
                            <th className="py-2.5 px-3">เลขบิล</th>
                            <th className="py-2.5 px-3">ลูกค้า</th>
                            <th className="py-2.5 px-3">เส้นทาง</th>
                            <th className="py-2.5 px-3 text-right">ยอดรวมบิล</th>
                            <th className="py-2.5 px-3 text-right">
                              ส่วนหน้าร้าน ({bkkWalkInStorePct}%)
                            </th>
                            <th className="py-2.5 px-4 text-right">
                              ส่วนโรงซัก ({100 - bkkWalkInStorePct}%)
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {derived.bkkSplitDerived.crossBranchRows.map((j) => (
                            <tr
                              key={j.id}
                              className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                            >
                              <td className="py-2 px-4 font-mono text-slate-500 whitespace-nowrap">
                                {format(new Date(j.date), "dd MMM yyyy, HH:mm")}
                              </td>
                              <td className="py-2 px-3 font-mono font-bold text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                                {j.billNo}
                              </td>
                              <td className="py-2 px-3 font-semibold text-slate-800 dark:text-slate-100">
                                {j.customerName}
                                {j.isCorporate && (
                                  <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[9px] font-black">
                                    CORP
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                                  {j.origin === "walkin_15sr" ? "15SR → PK" : "PK → 15SR"}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-bold">
                                {formatMoney(j.basisAmt)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono text-indigo-700 dark:text-indigo-400 font-bold">
                                {formatMoney(j.storeAmt)}
                              </td>
                              <td className="py-2 px-4 text-right font-mono text-amber-700 dark:text-amber-400 font-bold">
                                {formatMoney(j.laundryAmt)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: P&L STATEMENT & PROFIT CALCULATOR */}
            {activeTab === "statement" && (
              <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Official 8-Part Income Statement */}
                <div className="lg:col-span-7 bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 text-white rounded-2xl p-6 space-y-3 text-sm">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-700/80">
                    <h4 className="font-black text-base">
                      Actual Sales Income Statement (1 – 8)
                    </h4>
                    <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300">
                      VAT 7% Inclusive
                    </span>
                  </div>

                  <div className="space-y-2 text-xs sm:text-sm">
                    <div className="flex justify-between py-1 text-slate-300">
                      <span>1. Retail Sales (POS, excl. transport &amp; member redemptions)</span>
                      <span className="font-extrabold text-white">
                        {formatMoney(report.summary.directRetailSalesExclTransport)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 text-purple-300/90">
                      <span>2. Member Redemptions (Non-cash, excluded from income)</span>
                      <span className="font-bold">
                        {formatMoney(report.summary.memberRedemptionsNonCash)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 text-slate-300">
                      <span>
                        3. Member Top-Up Cash Paid (Excl. {formatMoney(report.memberTopUps.bonusCredits)}{" "}
                        bonus)
                      </span>
                      <span className="font-extrabold text-white">
                        {formatMoney(report.summary.memberTopUpCashPaid)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 text-slate-300">
                      <span>4. Transport Fees (Collected from retail sales)</span>
                      <span className="font-extrabold text-white">
                        {formatMoney(report.summary.retailTransportFees)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 text-slate-300">
                      <span>5. Corporate Sales (Excluding transport fees)</span>
                      <span className="font-extrabold text-white">
                        {formatMoney(report.summary.corporateSalesExclTransport)}
                      </span>
                    </div>
                  </div>

                  <div className="flex justify-between items-center py-3 px-4 rounded-xl bg-white/10 border border-white/15 font-black">
                    <span>6. TOTAL ACTUAL SALES INCOME</span>
                    <span className="text-lg text-indigo-300">
                      {formatMoney(report.summary.totalActualSalesIncome)}
                    </span>
                  </div>

                  <div className="flex justify-between items-center py-2.5 px-4 rounded-xl bg-rose-500/15 border border-rose-400/25 font-bold">
                    <span className="text-rose-200">7. LESS: VAT EXPENSE (7% Inclusive)</span>
                    <span className="text-lg text-rose-300 font-black">
                      -{formatMoney(report.vat.vatAmount)}
                    </span>
                  </div>

                  <div className="flex justify-between items-center py-3.5 px-4 rounded-xl bg-emerald-500/20 border border-emerald-400/40 font-black">
                    <span className="text-emerald-200">8. NET BALANCE INCOME AFTER VAT TAX</span>
                    <span className="text-xl text-emerald-300">
                      {formatMoney(report.netBalanceAfterVat)}
                    </span>
                  </div>
                </div>

                {/* Profit Estimator & Operating Costs */}
                <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-4">
                    <div>
                      <h4 className="text-sm font-black text-slate-900 dark:text-white">
                        Monthly Profit Estimator
                      </h4>
                      <p className="text-[11px] font-medium text-slate-500">
                        Enter monthly operating costs to estimate net profit (auto-saved per month)
                      </p>
                    </div>

                    <div className="space-y-2.5">
                      {(
                        [
                          { key: "expenses", label: "Operating Expenses" },
                          { key: "salary", label: "Staff Salary" },
                          { key: "commission", label: "Staff Commission" },
                          { key: "staffDebts", label: "Staff Debts / Other" },
                          { key: "unusedPackageBf", label: "Unused Package B/F (Reference)" },
                        ] as const
                      ).map((item) => (
                        <div key={item.key} className="flex items-center justify-between gap-3">
                          <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                            {item.label}
                          </label>
                          <div className="relative w-36">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                              ฿
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={opInputs[item.key] || ""}
                              onChange={(e) => updateOpInput(item.key, e.target.value)}
                              placeholder="0.00"
                              className="w-full pl-6 pr-2.5 py-1.5 text-right rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-extrabold text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-700">
                    <div className="flex justify-between text-xs font-bold text-slate-500">
                      <span>Total Operating Costs</span>
                      <span className="text-rose-600 dark:text-rose-400">
                        -{formatMoney(derived.totalOperatingCosts)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60">
                      <div>
                        <div className="text-[10px] font-black uppercase text-amber-700 dark:text-amber-400">
                          Final Profit Estimate
                        </div>
                        <div className="text-[11px] font-bold text-slate-500">
                          Est. Margin: {derived.profitMarginPct.toFixed(1)}%
                        </div>
                      </div>
                      <div className="text-xl font-black text-amber-700 dark:text-amber-300">
                        {formatMoney(derived.finalProfitEstimate)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: MEMBER REDEMPTIONS */}
            {activeTab === "redemptions" && (
              <div className="p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-black text-slate-900 dark:text-white">
                      Member Redemptions Report — {formatMoney(report.memberRedemptions.totalRedeemed)}
                    </h4>
                    <p className="text-[11px] font-medium text-slate-500">
                      {report.memberRedemptions.transactionCount} redemption transactions • Avg{" "}
                      {formatMoney(report.memberRedemptions.avgPerCustomer)} / tx (Excluded from
                      cash income)
                    </p>
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setPage(1);
                      }}
                      placeholder="Search customer, bill, branch..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold outline-none"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[10px] font-black uppercase text-slate-500">
                        <th className="py-2.5 px-4">Date &amp; Time</th>
                        <th className="py-2.5 px-4">Bill / Ref</th>
                        <th className="py-2.5 px-4">Customer</th>
                        <th className="py-2.5 px-4">Branch / Channel</th>
                        <th className="py-2.5 px-4 text-right">Redeemed Amt</th>
                        <th className="py-2.5 px-4 text-right">Balance After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {paginatedRedemptions.map((tx) => (
                        <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-4 font-semibold text-slate-500 whitespace-nowrap">
                            {format(new Date(tx.date), "MMM d, yyyy HH:mm")}
                          </td>
                          <td className="py-2.5 px-4 font-extrabold text-slate-700 dark:text-slate-200">
                            {tx.billNo}
                          </td>
                          <td className="py-2.5 px-4 font-bold">{tx.customerName}</td>
                          <td className="py-2.5 px-4 font-semibold text-slate-600 dark:text-slate-300">
                            {tx.branchName}
                          </td>
                          <td className="py-2.5 px-4 text-right font-black text-purple-600 dark:text-purple-400">
                            {formatMoney(tx.amount)}
                          </td>
                          <td className="py-2.5 px-4 text-right text-slate-500 font-semibold">
                            {tx.balanceAfter !== null ? formatMoney(tx.balanceAfter) : "—"}
                          </td>
                        </tr>
                      ))}
                      {paginatedRedemptions.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-400 font-semibold">
                            No member redemption transactions found
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>
                      Page {page} of {totalPages} ({filteredRedemptions.length} records)
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 cursor-pointer"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <button
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 cursor-pointer"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: MEMBER TOP-UPS & PACKAGES */}
            {activeTab === "topups" && (
              <div className="p-5 space-y-4">
                {/* Summary Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5">
                    <div className="flex items-center justify-between text-[10px] font-black uppercase text-emerald-700 dark:text-emerald-400">
                      <span>Cash Paid (Actual Income)</span>
                      <Coins size={14} />
                    </div>
                    <div className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                      {formatMoney(report.memberTopUps.actualCashPaid)}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-500 mt-0.5">
                      New: {report.packagesSummary.new.count} • Renew:{" "}
                      {report.packagesSummary.renew.count} • Special:{" "}
                      {report.packagesSummary.special.count}
                    </div>
                  </div>

                  <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 p-3.5">
                    <div className="flex items-center justify-between text-[10px] font-black uppercase text-amber-700 dark:text-amber-400">
                      <span>Bonus Credits (Non-Income)</span>
                      <Gift size={14} />
                    </div>
                    <div className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1">
                      {formatMoney(report.memberTopUps.bonusCredits)}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-500 mt-0.5">
                      Excluded from Actual Sales Income
                    </div>
                  </div>

                  <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/50 bg-indigo-50/40 dark:bg-indigo-950/20 p-3.5">
                    <div className="flex items-center justify-between text-[10px] font-black uppercase text-indigo-700 dark:text-indigo-400">
                      <span>Total Credits Issued</span>
                      <Wallet size={14} />
                    </div>
                    <div className="text-xl font-black text-indigo-600 dark:text-indigo-400 mt-1">
                      {formatMoney(report.memberTopUps.totalCreditsIssued)}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-500 mt-0.5">
                      Cash Paid + Bonus Credits
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <div className="relative w-full sm:w-64">
                    <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setPage(1);
                      }}
                      placeholder="Search member, package, branch..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold outline-none"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[10px] font-black uppercase text-slate-500">
                        <th className="py-2.5 px-4">Date &amp; Time</th>
                        <th className="py-2.5 px-4">Member / Branch</th>
                        <th className="py-2.5 px-4">Type</th>
                        <th className="py-2.5 px-4">Package</th>
                        <th className="py-2.5 px-4 text-right">Cash Paid (Income)</th>
                        <th className="py-2.5 px-4 text-right">Bonus Credit</th>
                        <th className="py-2.5 px-4 text-right">Total Credit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {paginatedTopUps.map((tx) => (
                        <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-4 font-semibold text-slate-500 whitespace-nowrap">
                            {format(new Date(tx.date), "MMM d, yyyy HH:mm")}
                          </td>
                          <td className="py-2.5 px-4 font-bold">
                            {tx.customerName}
                            <span className="block text-[10px] text-slate-400 font-medium">
                              {tx.branchName}
                            </span>
                          </td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                                tx.packageType === "NEW"
                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  : tx.packageType === "RENEW"
                                    ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                                    : "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                              }`}
                            >
                              {tx.packageType}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-600 dark:text-slate-300">
                            {tx.packageName}
                          </td>
                          <td className="py-2.5 px-4 text-right font-black text-emerald-600 dark:text-emerald-400">
                            {formatMoney(tx.cashPaid)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-bold text-amber-600 dark:text-amber-400">
                            {tx.bonusCredit > 0 ? `+${formatMoney(tx.bonusCredit)}` : "฿0.00"}
                          </td>
                          <td className="py-2.5 px-4 text-right font-black text-indigo-600 dark:text-indigo-400">
                            {formatMoney(tx.totalCredit)}
                          </td>
                        </tr>
                      ))}
                      {paginatedTopUps.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-400 font-semibold">
                            No member top-up transactions found
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>
                      Page {page} of {totalPages} ({filteredTopUps.length} records)
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 cursor-pointer"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <button
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 cursor-pointer"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
