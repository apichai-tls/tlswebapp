"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { toast } from "sonner";
import {
  CalendarDays,
  CalendarRange,
  Download,
  RefreshCw,
  CheckCircle2,
  Loader2,
  ShoppingBag,
  AlertCircle,
  Clock,
  BarChart3,
  PieChart,
  TrendingUp,
  XCircle,
} from "lucide-react";

interface OrdersReportRow {
  periodKey: string;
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

interface RecordedOrderSnapshot {
  key: string;
  granularity: "daily" | "monthly";
  periodKey: string;
  branchId: string;
  recordedAt: string;
  recordedBy: string;
  note?: string;
  metrics: Omit<OrdersReportRow, "recordedSnapshot">;
}

interface ReportApiResponse {
  success: boolean;
  granularity: "daily" | "monthly";
  month: string;
  year: number;
  branchId: string;
  rows: OrdersReportRow[];
  totals: Omit<OrdersReportRow, "periodKey" | "recordedSnapshot">;
  liveOpenBacklog: {
    openNotCompleted: number;
    openNotCompletedAmount: number;
    unpaidNotCompleted: number;
    unpaidNotCompletedAmount: number;
  };
  recordedSnapshots: RecordedOrderSnapshot[];
}

function getBkkTodayStrings(): { today: string; month: string; year: number } {
  const bkk = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const y = bkk.getUTCFullYear();
  const m = String(bkk.getUTCMonth() + 1).padStart(2, "0");
  const d = String(bkk.getUTCDate()).padStart(2, "0");
  return { today: `${y}-${m}-${d}`, month: `${y}-${m}`, year: y };
}

const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function formatPeriodLabel(periodKey: string, granularity: "daily" | "monthly"): string {
  if (granularity === "monthly") {
    const [y, m] = periodKey.split("-");
    const idx = Math.max(0, Math.min(11, Number(m) - 1));
    return `${MONTH_LABELS[idx]} ${y}`;
  }
  const [y, m, d] = periodKey.split("-");
  const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  const weekday = dt.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  const idx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${d} ${MONTH_LABELS[idx]} ${y} (${weekday})`;
}

function formatShortAxisLabel(periodKey: string, granularity: "daily" | "monthly"): string {
  if (granularity === "monthly") {
    const m = Number(periodKey.split("-")[1] || 1);
    return MONTH_LABELS[Math.max(0, Math.min(11, m - 1))];
  }
  return periodKey.split("-")[2] || periodKey;
}

export function ReportsDailyMonthlyOrders({
  selectedBranch,
}: {
  selectedBranch: string;
}) {
  const bkkInit = useMemo(() => getBkkTodayStrings(), []);
  const [viewMode, setViewMode] = useState<"daily" | "monthly">("daily");
  const [selectedMonth, setSelectedMonth] = useState<string>(bkkInit.month);
  const [selectedYear, setSelectedYear] = useState<number>(bkkInit.year);
  const [hideEmptyDays, setHideEmptyDays] = useState<boolean>(true);
  const [data, setData] = useState<ReportApiResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [hoveredPeriodKey, setHoveredPeriodKey] = useState<string | null>(null);

  const effectiveGranularity: "daily" | "monthly" = viewMode;

  const fetchReport = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        granularity: effectiveGranularity,
        month: selectedMonth,
        year: String(selectedYear),
        branchId: selectedBranch === "all" ? "ALL" : selectedBranch,
      });
      const res = await fetch(`/api/reports/daily-monthly-orders?${params.toString()}`, {
        cache: "no-store",
        signal,
      });
      const json = await res.json();
      if (signal?.aborted) return;
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to load orders report");
      }
      setData(json);
    } catch (err: any) {
      if (err?.name === "AbortError" || signal?.aborted) return;
      toast.error(err?.message || "Failed to load Daily & Monthly Orders Report");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [effectiveGranularity, selectedMonth, selectedYear, selectedBranch]);

  useEffect(() => {
    const controller = new AbortController();
    fetchReport(controller.signal);
    return () => controller.abort();
  }, [fetchReport]);

  // Chronological rows for charts (oldest -> newest)
  const chartRows = useMemo(() => {
    const rows = data?.rows || [];
    if (effectiveGranularity === "monthly") return rows;
    // In daily view, stop at today if viewing current month so empty future days don't squeeze the bars
    if (selectedMonth === bkkInit.month) {
      return rows.filter((r) => r.periodKey <= bkkInit.today);
    }
    return rows;
  }, [data?.rows, effectiveGranularity, selectedMonth, bkkInit.month, bkkInit.today]);

  // Table rows (newest -> oldest)
  const visibleRows = useMemo(() => {
    const rows = data?.rows || [];
    if (effectiveGranularity === "monthly" || !hideEmptyDays) {
      return [...rows].reverse();
    }
    return [...rows]
      .filter(
        (r) =>
          r.newOrders > 0 ||
          r.completedOrders > 0 ||
          r.cancelledOrders > 0 ||
          r.recordedSnapshot ||
          r.periodKey === bkkInit.today
      )
      .reverse();
  }, [data?.rows, effectiveGranularity, hideEmptyDays, bkkInit.today]);

  const { maxBarVal, activePeriodsCount, avgNewPerPeriod, peakRow } = useMemo(() => {
    let maxV = 1;
    let activeCount = 0;
    let peak: OrdersReportRow | null = null;
    for (const r of chartRows) {
      if (r.newOrders > maxV) maxV = r.newOrders;
      if (r.completedOrders > maxV) maxV = r.completedOrders;
      if (r.newOrders > 0 || r.completedOrders > 0) activeCount++;
      if (!peak || r.newOrders > peak.newOrders) peak = r;
    }
    const totalNew = chartRows.reduce((s, r) => s + r.newOrders, 0);
    return {
      maxBarVal: maxV,
      activePeriodsCount: activeCount,
      avgNewPerPeriod: activeCount > 0 ? Math.round((totalNew / activeCount) * 10) / 10 : 0,
      peakRow: peak && peak.newOrders > 0 ? peak : null,
    };
  }, [chartRows]);

  const hoveredRow = useMemo(() => {
    if (!hoveredPeriodKey) return null;
    return chartRows.find((r) => r.periodKey === hoveredPeriodKey) || null;
  }, [chartRows, hoveredPeriodKey]);

  const handleExportCsv = () => {
    if (!data) return;
    const headers = [
      effectiveGranularity === "daily" ? "Date" : "Month",
      "New Orders",
      "Online Orders",
      "POS Orders",
      "Completed Orders",
      "Unpaid & Not Completed",
      "All Not Completed",
      "Cancelled",
    ];
    const lines = [headers.join(",")];
    for (const r of visibleRows) {
      lines.push(
        [
          r.periodKey,
          r.newOrders,
          r.onlineOrders,
          r.posOrders,
          r.completedOrders,
          r.unpaidNotCompleted,
          r.openNotCompleted,
          r.cancelledOrders,
        ].join(",")
      );
    }
    const t = data.totals;
    lines.push(
      [
        "TOTAL",
        t.newOrders,
        t.onlineOrders,
        t.posOrders,
        t.completedOrders,
        t.unpaidNotCompleted,
        t.openNotCompleted,
        t.cancelledOrders,
      ].join(",")
    );

    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `TLS-Orders-Report-${effectiveGranularity}-${effectiveGranularity === "daily" ? selectedMonth : selectedYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported Orders CSV report");
  };

  const totals = data?.totals;
  const liveOpen = data?.liveOpenBacklog;
  const yearOptions = useMemo(() => {
    const cur = bkkInit.year;
    return [cur + 1, cur, cur - 1, cur - 2];
  }, [bkkInit.year]);

  // Donut chart percentages for Online vs POS
  const totalChannelOrders = (totals?.onlineOrders || 0) + (totals?.posOrders || 0);
  const onlinePct = totalChannelOrders > 0 ? Math.round(((totals?.onlineOrders || 0) / totalChannelOrders) * 100) : 0;
  const posPct = totalChannelOrders > 0 ? 100 - onlinePct : 0;

  // Open backlog Paid vs Unpaid split
  const liveTotalOpen = liveOpen?.openNotCompleted || 0;
  const liveUnpaidOpen = liveOpen?.unpaidNotCompleted || 0;
  const livePaidOpen = Math.max(0, liveTotalOpen - liveUnpaidOpen);
  const liveUnpaidPct = liveTotalOpen > 0 ? Math.round((liveUnpaidOpen / liveTotalOpen) * 100) : 0;
  const livePaidPct = liveTotalOpen > 0 ? 100 - liveUnpaidPct : 0;

  // SVG Donut math
  const donutRadius = 42;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const onlineStrokeDash = (onlinePct / 100) * donutCircumference;

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <CalendarDays size={18} className="text-indigo-600" />
            <h2 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
              Daily & Monthly Orders Report
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Visual tracking of daily & monthly new orders, completions, Online vs POS split, and open order backlog.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View Mode Switcher */}
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200/70 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setViewMode("daily")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                viewMode === "daily"
                  ? "bg-white dark:bg-slate-700 text-indigo-700 dark:text-indigo-300 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
              }`}
            >
              <CalendarDays size={13} />
              <span>Daily</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("monthly")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                viewMode === "monthly"
                  ? "bg-white dark:bg-slate-700 text-indigo-700 dark:text-indigo-300 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
              }`}
            >
              <CalendarRange size={13} />
              <span>Monthly</span>
            </button>
          </div>

          {viewMode === "daily" && (
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-bold text-slate-800 dark:text-slate-200"
            />
          )}

          {viewMode === "monthly" && (
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  Year {y}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!data || loading}
            className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download size={13} />
            <span>CSV</span>
          </button>

          <button
            type="button"
            onClick={() => fetchReport()}
            disabled={loading}
            className="h-9 w-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer"
            title="Refresh"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Period Summary KPI Strip (Orders-Only — Clean & Scannable) */}
      {totals && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white dark:bg-slate-850 rounded-2xl border border-sky-200/80 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-sky-700">
              <span>New Orders Created</span>
              <ShoppingBag size={14} />
            </div>
            <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
              {totals.newOrders.toLocaleString()}
            </div>
            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
              <div className="bg-indigo-500 h-full" style={{ width: `${onlinePct}%` }} />
              <div className="bg-sky-400 h-full" style={{ width: `${posPct}%` }} />
            </div>
            <div className="text-[11px] font-semibold text-slate-500 mt-1">
              {totals.onlineOrders.toLocaleString()} Online ({onlinePct}%) · {totals.posOrders.toLocaleString()} POS ({posPct}%)
            </div>
          </div>

          <div className="bg-white dark:bg-slate-850 rounded-2xl border border-emerald-200/80 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-emerald-700">
              <span>Completed Orders</span>
              <CheckCircle2 size={14} />
            </div>
            <div className="text-2xl font-black text-emerald-700 mt-1">
              {totals.completedOrders.toLocaleString()}
            </div>
            <div className="text-[11px] font-semibold text-slate-500 mt-2">
              {totals.newOrders > 0
                ? `${Math.round((totals.completedOrders / totals.newOrders) * 1000) / 10}% throughput vs new`
                : "No orders in period"}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-850 rounded-2xl border border-violet-200/80 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-violet-700">
              <span>Avg / {effectiveGranularity === "daily" ? "Active Day" : "Active Month"}</span>
              <TrendingUp size={14} />
            </div>
            <div className="text-2xl font-black text-violet-900 dark:text-violet-300 mt-1">
              {avgNewPerPeriod.toLocaleString()}
            </div>
            <div className="text-[11px] font-semibold text-slate-500 mt-2 truncate">
              {peakRow
                ? `Peak: ${formatShortAxisLabel(peakRow.periodKey, effectiveGranularity)} (${peakRow.newOrders} orders)`
                : `${activePeriodsCount} active ${effectiveGranularity === "daily" ? "days" : "months"}`}
            </div>
          </div>

          <div className="bg-amber-50/70 rounded-2xl border border-amber-200/90 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-amber-800">
              <span>Unpaid & Not Completed</span>
              <AlertCircle size={14} className="text-amber-600" />
            </div>
            <div className="text-2xl font-black text-amber-900 mt-1">
              {liveUnpaidOpen.toLocaleString()}
            </div>
            <div className="text-[11px] font-semibold text-amber-800/80 mt-2">
              Live open orders awaiting payment
            </div>
          </div>

          <div className="bg-indigo-50/70 rounded-2xl border border-indigo-200/80 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-indigo-800">
              <span>All Not Completed</span>
              <Clock size={14} className="text-indigo-600" />
            </div>
            <div className="text-2xl font-black text-indigo-950 mt-1">
              {liveTotalOpen.toLocaleString()}
            </div>
            <div className="text-[11px] font-semibold text-indigo-800/80 mt-2">
              {livePaidOpen.toLocaleString()} Paid · {liveUnpaidOpen.toLocaleString()} Unpaid
            </div>
          </div>
        </div>
      )}

      {/* Visual Charts Row */}
      {data && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Bar Chart: New Orders vs Completed Orders (8 cols) */}
          <div className="xl:col-span-8 bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs flex flex-col justify-between">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <BarChart3 size={16} className="text-indigo-600" />
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-white">
                  {effectiveGranularity === "daily"
                    ? `Daily Orders Trend (${selectedMonth})`
                    : `Monthly Orders Trend (${selectedYear})`}
                </h3>
              </div>

              <div className="flex items-center gap-3 text-[11px] font-bold">
                <span className="flex items-center gap-1.5 text-slate-600">
                  <span className="w-2.5 h-2.5 rounded-sm bg-indigo-500 inline-block" />
                  New Orders
                </span>
                <span className="flex items-center gap-1.5 text-slate-600">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
                  Completed
                </span>
              </div>
            </div>

            {/* Interactive Hover Summary Strip */}
            <div className="mb-3 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 flex flex-wrap items-center justify-between gap-2 text-xs min-h-[38px]">
              {hoveredRow ? (
                <>
                  <span className="font-black text-slate-900 dark:text-white">
                    {formatPeriodLabel(hoveredRow.periodKey, effectiveGranularity)}
                  </span>
                  <div className="flex flex-wrap items-center gap-3 font-bold">
                    <span className="text-indigo-700">
                      New: {hoveredRow.newOrders} ({hoveredRow.onlineOrders} Online / {hoveredRow.posOrders} POS)
                    </span>
                    <span className="text-emerald-700">Completed: {hoveredRow.completedOrders}</span>
                    {hoveredRow.unpaidNotCompleted > 0 && (
                      <span className="text-amber-700">Unpaid Open: {hoveredRow.unpaidNotCompleted}</span>
                    )}
                    {hoveredRow.openNotCompleted > 0 && (
                      <span className="text-violet-700">Not Completed: {hoveredRow.openNotCompleted}</span>
                    )}
                    {hoveredRow.cancelledOrders > 0 && (
                      <span className="text-rose-600">Cancelled: {hoveredRow.cancelledOrders}</span>
                    )}
                  </div>
                </>
              ) : (
                <span className="text-slate-500 font-medium">
                  Hover over any bar below to inspect exact order counts for that {effectiveGranularity === "daily" ? "day" : "month"}.
                </span>
              )}
            </div>

            {/* Responsive Grouped Bar Chart */}
            <div className="relative pt-4 pb-1">
              {/* Y-Axis reference lines */}
              <div className="absolute inset-x-0 top-4 bottom-7 flex flex-col justify-between pointer-events-none">
                {[1, 0.75, 0.5, 0.25, 0].map((ratio) => (
                  <div key={ratio} className="flex items-center gap-2">
                    <span className="w-8 text-right text-[10px] font-bold text-slate-400">
                      {Math.round(maxBarVal * ratio)}
                    </span>
                    <div className="flex-1 border-b border-dashed border-slate-200/80 dark:border-slate-700/60" />
                  </div>
                ))}
              </div>

              {/* Bars container */}
              <div className="pl-10 flex items-end gap-1 sm:gap-1.5 h-52 overflow-x-auto pb-1">
                {chartRows.map((row) => {
                  const newH = Math.max(row.newOrders > 0 ? 4 : 0, Math.round((row.newOrders / maxBarVal) * 100));
                  const compH = Math.max(row.completedOrders > 0 ? 4 : 0, Math.round((row.completedOrders / maxBarVal) * 100));
                  const isHovered = hoveredPeriodKey === row.periodKey;
                  const isToday = effectiveGranularity === "daily" && row.periodKey === bkkInit.today;

                  return (
                    <div
                      key={row.periodKey}
                      onMouseEnter={() => setHoveredPeriodKey(row.periodKey)}
                      onMouseLeave={() => setHoveredPeriodKey(null)}
                      className={`flex-1 min-w-[20px] h-full flex flex-col items-center justify-end group cursor-pointer rounded-lg px-0.5 transition-colors ${
                        isHovered ? "bg-indigo-50/80 dark:bg-indigo-950/30" : ""
                      }`}
                    >
                      <div className="w-full flex-1 flex items-end justify-center gap-[2px] pb-1">
                        <div
                          className={`w-1/2 max-w-[14px] rounded-t-md transition-all duration-300 ${
                            isHovered ? "bg-indigo-600" : "bg-indigo-500/90"
                          }`}
                          style={{ height: `${newH}%` }}
                          title={`New Orders: ${row.newOrders}`}
                        />
                        <div
                          className={`w-1/2 max-w-[14px] rounded-t-md transition-all duration-300 ${
                            isHovered ? "bg-emerald-600" : "bg-emerald-500/85"
                          }`}
                          style={{ height: `${compH}%` }}
                          title={`Completed Orders: ${row.completedOrders}`}
                        />
                      </div>
                      <span
                        className={`text-[10px] font-bold mt-1 leading-none ${
                          isToday
                            ? "text-sky-600 font-black"
                            : isHovered
                            ? "text-indigo-700 font-black"
                            : "text-slate-500"
                        }`}
                      >
                        {formatShortAxisLabel(row.periodKey, effectiveGranularity)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Side Visual Cards (4 cols): Channel Donut + Open Backlog Bar */}
          <div className="xl:col-span-4 flex flex-col gap-4">
            {/* Donut Chart: Online vs POS Split */}
            <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs flex-1 flex flex-col justify-between">
              <div className="flex items-center gap-2 mb-2">
                <PieChart size={16} className="text-indigo-600" />
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-white">
                  Order Channel Mix
                </h3>
              </div>

              <div className="flex items-center justify-around gap-4 my-1">
                <div className="relative w-28 h-28 shrink-0">
                  <svg viewBox="0 0 110 110" className="w-full h-full -rotate-90">
                    <circle
                      cx="55"
                      cy="55"
                      r={donutRadius}
                      fill="transparent"
                      stroke="#e2e8f0"
                      strokeWidth="14"
                    />
                    {totalChannelOrders > 0 && (
                      <>
                        <circle
                          cx="55"
                          cy="55"
                          r={donutRadius}
                          fill="transparent"
                          stroke="#38bdf8"
                          strokeWidth="14"
                          strokeDasharray={`${donutCircumference} ${donutCircumference}`}
                        />
                        <circle
                          cx="55"
                          cy="55"
                          r={donutRadius}
                          fill="transparent"
                          stroke="#6366f1"
                          strokeWidth="14"
                          strokeDasharray={`${onlineStrokeDash} ${donutCircumference}`}
                          strokeLinecap="round"
                        />
                      </>
                    )}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-lg font-black text-slate-900 dark:text-white leading-none">
                      {totalChannelOrders.toLocaleString()}
                    </span>
                    <span className="text-[9px] font-bold uppercase text-slate-400 mt-0.5">Orders</span>
                  </div>
                </div>

                <div className="space-y-2.5 flex-1">
                  <div>
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                        <span className="w-2.5 h-2.5 rounded-full bg-indigo-500" />
                        Online Delivery
                      </span>
                      <span className="font-black text-indigo-700">{onlinePct}%</span>
                    </div>
                    <div className="text-[11px] text-slate-500 pl-4 font-semibold">
                      {(totals?.onlineOrders || 0).toLocaleString()} orders
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                        <span className="w-2.5 h-2.5 rounded-full bg-sky-400" />
                        POS Walk-In
                      </span>
                      <span className="font-black text-sky-700">{posPct}%</span>
                    </div>
                    <div className="text-[11px] text-slate-500 pl-4 font-semibold">
                      {(totals?.posOrders || 0).toLocaleString()} orders
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Live Open Backlog & Cancelled Visual Bar */}
            <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-white">
                  Live Open Backlog Split
                </span>
                <span className="text-xs font-black text-indigo-700">
                  {liveTotalOpen.toLocaleString()} Open
                </span>
              </div>

              <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                <div
                  className="bg-emerald-500 h-full transition-all duration-300"
                  style={{ width: `${livePaidPct}%` }}
                  title={`Paid Open: ${livePaidOpen}`}
                />
                <div
                  className="bg-amber-500 h-full transition-all duration-300"
                  style={{ width: `${liveUnpaidPct}%` }}
                  title={`Unpaid Open: ${liveUnpaidOpen}`}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] font-bold">
                <span className="flex items-center gap-1.5 text-emerald-700">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  Paid Open: {livePaidOpen.toLocaleString()} ({livePaidPct}%)
                </span>
                <span className="flex items-center gap-1.5 text-amber-700">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  Unpaid: {liveUnpaidOpen.toLocaleString()} ({liveUnpaidPct}%)
                </span>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 font-bold text-slate-500">
                  <XCircle size={13} className="text-rose-500" />
                  Cancelled in {effectiveGranularity === "daily" ? selectedMonth : selectedYear}
                </span>
                <span className="font-black text-rose-600">
                  {(totals?.cancelledOrders || 0).toLocaleString()} orders
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Table Section */}
      <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-white">
              {effectiveGranularity === "daily"
                ? `Daily Orders Log — ${selectedMonth}`
                : `Monthly Orders Log — Year ${selectedYear}`}
            </div>
            {effectiveGranularity === "daily" && (
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hideEmptyDays}
                  onChange={(e) => setHideEmptyDays(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                <span>Hide empty days</span>
              </label>
            )}
          </div>

          {loading && !data ? (
            <div className="p-12 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 size={18} className="animate-spin text-indigo-600" />
              <span>Loading orders report from database...</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] uppercase tracking-wider text-slate-500 font-black border-b border-slate-200/80">
                  <tr>
                    <th className="px-3 py-2.5 text-left">{effectiveGranularity === "daily" ? "Date" : "Month"}</th>
                    <th className="px-3 py-2.5 text-left min-w-[160px]">New Orders Volume</th>
                    <th className="px-3 py-2.5 text-right">Online / POS</th>
                    <th className="px-3 py-2.5 text-right">Completed</th>
                    <th className="px-3 py-2.5 text-right">Unpaid Open</th>
                    <th className="px-3 py-2.5 text-right">Not Completed</th>
                    <th className="px-3 py-2.5 text-right">Cancelled</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visibleRows.map((row) => {
                    const isToday = effectiveGranularity === "daily" && row.periodKey === bkkInit.today;
                    const barPct = maxBarVal > 0 ? Math.round((row.newOrders / maxBarVal) * 100) : 0;

                    return (
                      <tr
                        key={row.periodKey}
                        className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${
                          isToday ? "bg-sky-50/40 dark:bg-sky-950/20" : ""
                        }`}
                      >
                        <td className="px-3 py-2.5 font-extrabold text-slate-900 dark:text-white whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>{formatPeriodLabel(row.periodKey, effectiveGranularity)}</span>
                            {isToday && (
                              <span className="px-1.5 py-0.2 rounded bg-sky-100 text-sky-700 text-[9px] font-black uppercase">
                                Today
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <span className="w-8 text-right font-black text-indigo-700">
                              {row.newOrders.toLocaleString()}
                            </span>
                            <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden max-w-[140px]">
                              <div
                                className="h-full rounded-full bg-indigo-500 transition-all duration-300"
                                style={{ width: `${barPct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap font-semibold text-slate-600">
                          <span className="text-indigo-600 font-bold">{row.onlineOrders}</span>
                          <span className="text-slate-300 mx-1">/</span>
                          <span className="text-sky-600 font-bold">{row.posOrders}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-black text-emerald-700">
                          {row.completedOrders.toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {row.unpaidNotCompleted > 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-bold">
                              {row.unpaidNotCompleted}
                            </span>
                          ) : (
                            <span className="text-slate-300">0</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {row.openNotCompleted > 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold">
                              {row.openNotCompleted}
                            </span>
                          ) : (
                            <span className="text-slate-300">0</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {row.cancelledOrders > 0 ? (
                            <span className="text-rose-600 font-bold">{row.cancelledOrders}</span>
                          ) : (
                            <span className="text-slate-300">0</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {totals && (
                  <tfoot className="bg-slate-100/90 dark:bg-slate-800 border-t-2 border-slate-300 dark:border-slate-700 font-black text-slate-900 dark:text-white">
                    <tr>
                      <td className="px-3 py-3 uppercase">Total</td>
                      <td className="px-3 py-3 text-indigo-700">{totals.newOrders.toLocaleString()} orders</td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        {totals.onlineOrders} / {totals.posOrders}
                      </td>
                      <td className="px-3 py-3 text-right text-emerald-700">{totals.completedOrders.toLocaleString()}</td>
                      <td className="px-3 py-3 text-right text-amber-700">{totals.unpaidNotCompleted.toLocaleString()}</td>
                      <td className="px-3 py-3 text-right text-indigo-700">{totals.openNotCompleted.toLocaleString()}</td>
                      <td className="px-3 py-3 text-right text-rose-600">{totals.cancelledOrders.toLocaleString()}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
      </div>
    </div>
  );
}
