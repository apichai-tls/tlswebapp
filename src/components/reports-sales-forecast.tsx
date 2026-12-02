"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import {
  TrendingUp,
  TrendingDown,
  Sparkles,
  Store,
  Users,
  Wallet,
  ShoppingBag,
  Layers,
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  Printer,
  RefreshCw,
  Loader2,
  Calendar,
  ShieldCheck,
  Target,
  Zap,
  Building2,
  CreditCard,
  ArrowUpRight,
  ArrowDownRight,
  Truck,
} from "lucide-react";
import { getClientAuthHeaders } from "@/lib/client-auth";
import type {
  SalesForecastResult,
  ForecastHorizon,
  ForecastSegment,
  DailySeriesPoint,
} from "@/lib/sales-forecast-engine";
import type { ForecastAiInsights } from "@/app/api/reports/sales-forecast/ai-insights/route";

interface ReportsSalesForecastProps {
  selectedBranch?: string;
}

type ChartMetric = "actualSalesIncome" | "retailPosSales" | "corporateSales" | "topUps" | "transportFees" | "orders";
type BreakdownTab = "branches" | "categories" | "cashflow" | "seasonality";

function formatMoney(val: number): string {
  const num = Number.isFinite(val) ? val : 0;
  return `฿${num.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function formatMoneyPrecise(val: number): string {
  const num = Number.isFinite(val) ? val : 0;
  return `฿${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPct(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(1)}%`;
}

export function ReportsSalesForecast({ selectedBranch = "all" }: ReportsSalesForecastProps) {
  const [horizon, setHorizon] = useState<ForecastHorizon>(30);
  const [branchId, setBranchId] = useState<string>(selectedBranch || "all");
  const [segment, setSegment] = useState<ForecastSegment>("all");
  const [chartMetric, setChartMetric] = useState<ChartMetric>("actualSalesIncome");
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>("branches");

  const [forecast, setForecast] = useState<SalesForecastResult | null>(null);
  const [availableBranches, setAvailableBranches] = useState<Array<{ id: string; name: string }>>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // AI Insights state
  const [aiInsights, setAiInsights] = useState<ForecastAiInsights | null>(null);
  const [isLoadingAi, setIsLoadingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Chart hover state
  const [hoveredPoint, setHoveredPoint] = useState<{
    point: DailySeriesPoint;
    xPct: number;
  } | null>(null);

  useEffect(() => {
    if (selectedBranch) {
      setBranchId(selectedBranch);
    }
  }, [selectedBranch]);

  const fetchForecast = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        horizon: String(horizon),
        branchId,
        segment,
      });
      const res = await fetch(`/api/reports/sales-forecast?${params.toString()}`, {
        headers: {
          ...getClientAuthHeaders(),
        },
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `Request failed (${res.status})`);
      }
      setForecast(data.forecast);
      if (Array.isArray(data.availableBranches)) {
        setAvailableBranches(data.availableBranches);
      }
      // Clear stale AI insights when parameters change
      setAiInsights(null);
      setAiError(null);
    } catch (err) {
      console.error("[ReportsSalesForecast] Failed to fetch forecast:", err);
      setError(err instanceof Error ? err.message : "Failed to load sales forecast");
    } finally {
      setIsLoading(false);
    }
  }, [horizon, branchId, segment]);

  useEffect(() => {
    fetchForecast();
  }, [fetchForecast]);

  const handleGenerateAiInsights = async () => {
    if (!forecast) return;
    setIsLoadingAi(true);
    setAiError(null);
    try {
      const res = await fetch("/api/reports/sales-forecast/ai-insights", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getClientAuthHeaders(),
        },
        credentials: "include",
        body: JSON.stringify({ forecast }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `AI insights request failed (${res.status})`);
      }
      setAiInsights(data.insights);
    } catch (err) {
      console.error("[ReportsSalesForecast] AI insights error:", err);
      setAiError(err instanceof Error ? err.message : "Failed to generate AI insights");
    } finally {
      setIsLoadingAi(false);
    }
  };

  const handleExportCsv = () => {
    if (!forecast) return;
    const headers = [
      "Date",
      "Day",
      "Type",
      "Actual Sales Income (THB)",
      "Retail Sales POS (THB)",
      "Corporate Sales (THB)",
      "Member Top Up / New Members (THB)",
      "Transport Fees (THB)",
      "Lower Bound 80% (THB)",
      "Upper Bound 80% (THB)",
      "Orders",
      "Wallet Deductions (THB)",
      "Net Cash Inflow (THB)",
      "DoW Seasonality Index",
    ];
    const rows = forecast.series.map((p) => [
      p.date,
      p.dayName,
      p.isForecast ? "Forecast" : "Actual",
      p.actualSalesIncome.toFixed(2),
      p.retailPosSales.toFixed(2),
      p.corporateSales.toFixed(2),
      p.topUps.toFixed(2),
      p.transportFees.toFixed(2),
      p.lowerBound !== undefined ? p.lowerBound.toFixed(2) : "",
      p.upperBound !== undefined ? p.upperBound.toFixed(2) : "",
      String(p.orders),
      p.walletDeductions.toFixed(2),
      p.cashInflow.toFixed(2),
      p.dowIndex !== undefined ? p.dowIndex.toFixed(2) : "",
    ]);

    const csv =
      "\uFEFF" +
      [headers.join(","), ...rows.map((r) => r.map((c) => `"${c}"`).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sales-forecast-${horizon}d-${branchId}-${segment}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Peak weekday
  const peakDay = useMemo(() => {
    if (!forecast?.dowSeasonality?.length) return null;
    return [...forecast.dowSeasonality].sort((a, b) => b.index - a.index)[0];
  }, [forecast]);

  const slowestDay = useMemo(() => {
    if (!forecast?.dowSeasonality?.length) return null;
    return [...forecast.dowSeasonality].sort((a, b) => a.index - b.index)[0];
  }, [forecast]);

  // SVG Chart geometry
  const chartGeom = useMemo(() => {
    if (!forecast?.series?.length) return null;
    const series = forecast.series;
    const width = 960;
    const height = 300;
    const padL = 64;
    const padR = 20;
    const padT = 24;
    const padB = 38;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const getVal = (p: DailySeriesPoint) =>
      chartMetric === "actualSalesIncome"
        ? p.actualSalesIncome
        : chartMetric === "retailPosSales"
          ? p.retailPosSales
          : chartMetric === "corporateSales"
            ? p.corporateSales
            : chartMetric === "topUps"
              ? p.topUps
              : chartMetric === "transportFees"
                ? p.transportFees
                : p.orders;

    let maxVal = 0;
    for (const p of series) {
      const v = getVal(p);
      if (v > maxVal) maxVal = v;
      if (chartMetric === "actualSalesIncome" && p.isForecast && p.upperBound && p.upperBound > maxVal) {
        maxVal = p.upperBound;
      }
    }
    maxVal = maxVal > 0 ? maxVal * 1.12 : 100;

    const n = series.length;
    const xAt = (idx: number) =>
      n <= 1 ? padL + plotW / 2 : padL + (idx / (n - 1)) * plotW;
    const yAt = (val: number) => padT + plotH - (Math.max(0, val) / maxVal) * plotH;

    const firstForecastIdx = series.findIndex((p) => p.isForecast);

    const histPoints = series
      .map((p, i) => ({ p, i, x: xAt(i), y: yAt(getVal(p)) }))
      .filter((pt) => !pt.p.isForecast);

    const fcPoints = series
      .map((p, i) => ({ p, i, x: xAt(i), y: yAt(getVal(p)) }))
      .filter((pt) => pt.p.isForecast);

    // Connect last historical point to first forecast point for visual continuity
    const fcLinePoints =
      histPoints.length > 0 && fcPoints.length > 0
        ? [histPoints[histPoints.length - 1], ...fcPoints]
        : fcPoints;

    const histPath = histPoints
      .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(" ");

    const histAreaPath =
      histPoints.length > 1
        ? `${histPath} L ${histPoints[histPoints.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${histPoints[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
        : "";

    const fcPath = fcLinePoints
      .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(" ");

    // Confidence band polygon (for actualSalesIncome)
    let bandPath = "";
    if (chartMetric === "actualSalesIncome" && fcPoints.length > 0) {
      const upperPts = fcPoints.map(
        (pt) => `${pt.x.toFixed(1)},${yAt(pt.p.upperBound ?? pt.p.actualSalesIncome).toFixed(1)}`
      );
      const lowerPts = [...fcPoints]
        .reverse()
        .map((pt) => `${pt.x.toFixed(1)},${yAt(pt.p.lowerBound ?? pt.p.actualSalesIncome).toFixed(1)}`);
      bandPath = `M ${upperPts.join(" L ")} L ${lowerPts.join(" L ")} Z`;
    }

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => ({
      val: maxVal * frac,
      y: yAt(maxVal * frac),
    }));

    const xLabelStep = Math.max(1, Math.ceil(n / 10));
    const xLabels = series
      .map((p, i) => ({ p, i, x: xAt(i) }))
      .filter((_, i) => i % xLabelStep === 0 || i === n - 1);

    const dividerX = firstForecastIdx > 0 ? xAt(firstForecastIdx - 0.5) : null;

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      histPath,
      histAreaPath,
      fcPath,
      bandPath,
      yTicks,
      xLabels,
      dividerX,
      allPoints: series.map((p, i) => ({
        p,
        i,
        x: xAt(i),
        y: yAt(getVal(p)),
      })),
    };
  }, [forecast, chartMetric]);

  return (
    <div className="space-y-5">
      {/* 1. CONTROL BAR */}
      <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Left: Title & Horizon Selector */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                <TrendingUp size={18} />
              </div>
              <div>
                <h2 className="text-sm font-black text-slate-900 dark:text-white tracking-tight">
                  Sales &amp; Cashflow Forecast
                </h2>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Damped trend + day-of-week seasonality model with 80% confidence band
                </p>
              </div>
            </div>

            {/* Horizon Switcher */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
              {([7, 30, 90] as ForecastHorizon[]).map((h) => (
                <button
                  key={h}
                  onClick={() => setHorizon(h)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                    horizon === h
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {h} Days
                </button>
              ))}
            </div>
          </div>

          {/* Right: Filters & Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Branch Dropdown */}
            <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5">
              <Store size={14} className="text-slate-400" />
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
              >
                <option value="all">All Branches</option>
                {availableBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Segment Switcher */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "retail", label: "Retail" },
                  { id: "corporate", label: "Corporate" },
                ] as const
              ).map((seg) => (
                <button
                  key={seg.id}
                  onClick={() => setSegment(seg.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-all cursor-pointer ${
                    segment === seg.id
                      ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                >
                  {seg.label}
                </button>
              ))}
            </div>

            <button
              onClick={fetchForecast}
              disabled={isLoading}
              className="flex items-center gap-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750 text-xs font-bold text-slate-700 dark:text-slate-200 rounded-xl px-3 py-2 cursor-pointer transition-all disabled:opacity-50"
            >
              <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
              Refresh
            </button>

            <button
              onClick={handleExportCsv}
              disabled={!forecast}
              className="flex items-center gap-1.5 bg-white dark:bg-slate-800 border border-emerald-500/40 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400 text-xs font-extrabold rounded-xl px-3 py-2 cursor-pointer transition-all disabled:opacity-50"
            >
              <Download size={13} />
              Export CSV
            </button>

            <button
              onClick={() => {
                document.body.classList.add("printing-report");
                setTimeout(() => window.print(), 50);
              }}
              className="flex items-center gap-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750 text-xs font-bold text-slate-700 dark:text-slate-200 rounded-xl px-3 py-2 cursor-pointer transition-all"
            >
              <Printer size={13} className="text-slate-500" />
              Print
            </button>
          </div>
        </div>
      </div>

      {/* Loading / Error states */}
      {isLoading && !forecast && (
        <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200 dark:border-slate-800 p-16 flex flex-col items-center justify-center gap-3">
          <Loader2 size={28} className="animate-spin text-indigo-600" />
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
            Computing {horizon}-day statistical sales &amp; cashflow forecast...
          </p>
        </div>
      )}

      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 rounded-2xl p-4 flex items-center gap-3 text-rose-700 dark:text-rose-300 text-xs font-bold">
          <AlertTriangle size={16} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {forecast && (
        <>
          {/* 2. EXECUTIVE KPI STRIP */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* Projected Actual Sales Income */}
            <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Actual Sales Income ({horizon}d)
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 text-[11px] font-black px-2 py-0.5 rounded-full ${
                    forecast.kpis.projectedGrowthPct >= 0
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                      : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-400"
                  }`}
                >
                  {forecast.kpis.projectedGrowthPct >= 0 ? (
                    <ArrowUpRight size={12} />
                  ) : (
                    <ArrowDownRight size={12} />
                  )}
                  {formatPct(forecast.kpis.projectedGrowthPct)}
                </span>
              </div>
              <div className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                {formatMoney(forecast.kpis.projectedActualIncome)}
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                <span>80% Band:</span>
                <span className="font-bold text-slate-700 dark:text-slate-300">
                  {formatMoney(forecast.kpis.projectedActualIncomeLower)} –{" "}
                  {formatMoney(forecast.kpis.projectedActualIncomeUpper)}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                <span>Daily Run-Rate:</span>
                <span className="font-bold text-indigo-600 dark:text-indigo-400">
                  {formatMoney(forecast.kpis.dailyRunRate)} / day
                </span>
              </div>
            </div>

            {/* Projected Orders & Trends */}
            <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Projected Orders ({horizon}d)
                </span>
                <ShoppingBag size={15} className="text-indigo-500" />
              </div>
              <div className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                {forecast.kpis.projectedOrders.toLocaleString()}
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                <span>Projected AOV:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  {formatMoneyPrecise(forecast.kpis.projectedAov)}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2 text-[10px] font-extrabold">
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  MoM: {formatPct(forecast.kpis.momGrowthPct)}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  YoY: {formatPct(forecast.kpis.yoyGrowthPct)}
                </span>
              </div>
            </div>

            {/* Projected Cash Inflow */}
            <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Projected Cash Inflow ({horizon}d)
                </span>
                <Wallet size={15} className="text-emerald-500" />
              </div>
              <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 tracking-tight">
                {formatMoney(forecast.kpis.projectedCashInflow)}
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                <span>Wallet Top-Ups:</span>
                <span className="font-bold text-purple-600 dark:text-purple-400">
                  +{formatMoney(forecast.kpis.projectedTopUps)}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                <span>Wallet Redemptions:</span>
                <span className="font-bold text-slate-600 dark:text-slate-300">
                  {formatMoney(forecast.kpis.projectedWalletDeductions)}
                </span>
              </div>
            </div>

            {/* Model Confidence & Peak Day */}
            <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Model Confidence
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                    forecast.accuracy.confidenceGrade === "High"
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                      : forecast.accuracy.confidenceGrade === "Medium"
                        ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
                        : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  <ShieldCheck size={11} />
                  {forecast.accuracy.confidenceGrade}
                </span>
              </div>
              <div className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                {forecast.accuracy.mapePct !== null
                  ? `${Math.max(0, 100 - forecast.accuracy.mapePct).toFixed(1)}% Acc`
                  : `${forecast.historyDaysUsed}d History`}
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                <span>Backtest MAPE:</span>
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  {forecast.accuracy.mapePct !== null
                    ? `${forecast.accuracy.mapePct.toFixed(1)}% (${forecast.accuracy.backtestDays}d)`
                    : "Building history"}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                <span>Peak Day:</span>
                <span className="font-bold text-indigo-600 dark:text-indigo-400">
                  {peakDay ? `${peakDay.dayName} (${peakDay.index.toFixed(2)}x)` : "—"}
                </span>
              </div>
            </div>
          </div>

          {/* 2.5 ACTUAL SALES INCOME — 4-PILLAR BREAKDOWN */}
          <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Actual Sales Income Breakdown ({horizon}-Day Projection)
                </h3>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Actual Sales Income = Retail Sales (POS) + Corporate Sales + Member Top Up / New Members + Transport Fees
                </p>
              </div>
              <span className="text-xs font-black text-indigo-600 dark:text-indigo-400">
                Total: {formatMoney(forecast.kpis.projectedActualIncome)}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {(forecast.incomeStreams || []).map((stream) => {
                const style =
                  stream.key === "retail_pos"
                    ? {
                        icon: Store,
                        badge: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400",
                        bar: "bg-emerald-500",
                        val: "text-emerald-600 dark:text-emerald-400",
                      }
                    : stream.key === "corporate_sales"
                      ? {
                          icon: Building2,
                          badge: "bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400",
                          bar: "bg-amber-500",
                          val: "text-amber-600 dark:text-amber-400",
                        }
                      : stream.key === "member_topup"
                        ? {
                            icon: Wallet,
                            badge: "bg-purple-50 text-purple-600 dark:bg-purple-950/60 dark:text-purple-400",
                            bar: "bg-purple-500",
                            val: "text-purple-600 dark:text-purple-400",
                          }
                        : {
                            icon: Truck,
                            badge: "bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400",
                            bar: "bg-sky-500",
                            val: "text-sky-600 dark:text-sky-400",
                          };
                const Icon = style.icon;
                return (
                  <div
                    key={stream.key}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${style.badge}`}>
                          <Icon size={14} />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-black text-slate-800 dark:text-slate-100 truncate">
                            {stream.label}
                          </div>
                          <div className="text-[10px] font-medium text-slate-400 truncate">
                            {stream.subtitle}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-black px-1.5 py-0.5 rounded-full shrink-0 ${
                          stream.growthRatePct >= 0
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                            : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-400"
                        }`}
                      >
                        {formatPct(stream.growthRatePct)}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between mt-1">
                      <span className={`text-lg font-black ${style.val}`}>
                        {formatMoney(stream.projected)}
                      </span>
                      <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                        {stream.sharePct.toFixed(1)}% share
                      </span>
                    </div>

                    <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden my-2">
                      <div
                        className={`h-full rounded-full ${style.bar}`}
                        style={{ width: `${Math.min(100, stream.sharePct)}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                      <span>30d Actual: {formatMoney(stream.historical30d)}</span>
                      <span>Avg: {formatMoney(stream.dailyAvg)}/day</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. INTERACTIVE ACTUAL VS FORECAST CHART */}
          <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  Historical Actuals (30d) &amp; {horizon}-Day Forecast Trajectory
                </h3>
                <div className="flex flex-wrap items-center gap-4 mt-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-0.5 bg-emerald-500 inline-block rounded" />
                    Actual
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3 h-0.5 border-t-2 border-dashed border-indigo-500 inline-block" />
                    Forecast
                  </span>
                  {chartMetric === "actualSalesIncome" && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-2.5 bg-indigo-500/15 border border-indigo-400/30 inline-block rounded-xs" />
                      80% Confidence Band
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl gap-0.5">
                {(
                  [
                    { id: "actualSalesIncome", label: "Actual Income" },
                    { id: "retailPosSales", label: "Retail (POS)" },
                    { id: "corporateSales", label: "Corporate" },
                    { id: "topUps", label: "Top-Up" },
                    { id: "transportFees", label: "Transport" },
                    { id: "orders", label: "Orders" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setChartMetric(m.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-all cursor-pointer ${
                      chartMetric === m.id
                        ? "bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-400 shadow-2xs"
                        : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {chartGeom && (
              <div className="relative w-full overflow-x-auto">
                <svg
                  viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
                  className="w-full h-[290px] min-w-[640px] select-none"
                  onMouseLeave={() => setHoveredPoint(null)}
                >
                  <defs>
                    <linearGradient id="fcHistGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#10b981" stopOpacity="0.01" />
                    </linearGradient>
                  </defs>

                  {/* Horizontal Gridlines & Y Labels */}
                  {chartGeom.yTicks.map((t, idx) => (
                    <g key={idx}>
                      <line
                        x1={chartGeom.padL}
                        x2={chartGeom.width - chartGeom.padR}
                        y1={t.y}
                        y2={t.y}
                        stroke="currentColor"
                        className="text-slate-200 dark:text-slate-800"
                        strokeDasharray={idx === 0 ? undefined : "3 3"}
                      />
                      <text
                        x={chartGeom.padL - 8}
                        y={t.y + 4}
                        textAnchor="end"
                        className="fill-slate-400 text-[10px] font-bold"
                      >
                        {chartMetric === "orders"
                          ? Math.round(t.val).toLocaleString()
                          : t.val >= 1000
                            ? `฿${(t.val / 1000).toFixed(0)}k`
                            : `฿${Math.round(t.val)}`}
                      </text>
                    </g>
                  ))}

                  {/* Forecast Confidence Band */}
                  {chartGeom.bandPath && (
                    <path d={chartGeom.bandPath} fill="#6366f1" fillOpacity="0.14" />
                  )}

                  {/* Historical Area & Line */}
                  {chartGeom.histAreaPath && (
                    <path d={chartGeom.histAreaPath} fill="url(#fcHistGrad)" />
                  )}
                  {chartGeom.histPath && (
                    <path
                      d={chartGeom.histPath}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  )}

                  {/* Forecast Divider */}
                  {chartGeom.dividerX !== null && (
                    <g>
                      <line
                        x1={chartGeom.dividerX}
                        x2={chartGeom.dividerX}
                        y1={chartGeom.padT}
                        y2={chartGeom.padT + chartGeom.plotH}
                        stroke="#6366f1"
                        strokeWidth="1.5"
                        strokeDasharray="4 4"
                      />
                      <rect
                        x={chartGeom.dividerX - 36}
                        y={4}
                        width={72}
                        height={16}
                        rx={8}
                        fill="#6366f1"
                      />
                      <text
                        x={chartGeom.dividerX}
                        y={15}
                        textAnchor="middle"
                        className="fill-white text-[9px] font-black uppercase"
                      >
                        Forecast
                      </text>
                    </g>
                  )}

                  {/* Forecast Dashed Line */}
                  {chartGeom.fcPath && (
                    <path
                      d={chartGeom.fcPath}
                      fill="none"
                      stroke="#6366f1"
                      strokeWidth="2.5"
                      strokeDasharray="6 4"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  )}

                  {/* X Axis Labels */}
                  {chartGeom.xLabels.map((xl) => (
                    <text
                      key={xl.i}
                      x={xl.x}
                      y={chartGeom.height - 10}
                      textAnchor="middle"
                      className="fill-slate-400 text-[10px] font-bold"
                    >
                      {xl.p.label}
                    </text>
                  ))}

                  {/* Interactive Hover Columns */}
                  {chartGeom.allPoints.map((pt, idx) => {
                    const colW = chartGeom.plotW / Math.max(1, chartGeom.allPoints.length);
                    const isHovered = hoveredPoint?.point.date === pt.p.date;
                    return (
                      <g key={pt.p.date}>
                        {isHovered && (
                          <>
                            <line
                              x1={pt.x}
                              x2={pt.x}
                              y1={chartGeom.padT}
                              y2={chartGeom.padT + chartGeom.plotH}
                              stroke={pt.p.isForecast ? "#6366f1" : "#10b981"}
                              strokeWidth="1.2"
                              strokeDasharray="2 2"
                            />
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r="5"
                              fill={pt.p.isForecast ? "#6366f1" : "#10b981"}
                              stroke="#ffffff"
                              strokeWidth="2"
                            />
                          </>
                        )}
                        <rect
                          x={pt.x - colW / 2}
                          y={chartGeom.padT}
                          width={Math.max(4, colW)}
                          height={chartGeom.plotH}
                          fill="transparent"
                          className="cursor-crosshair"
                          onMouseEnter={() =>
                            setHoveredPoint({
                              point: pt.p,
                              xPct: (idx / Math.max(1, chartGeom.allPoints.length - 1)) * 100,
                            })
                          }
                        />
                      </g>
                    );
                  })}
                </svg>

                {/* Floating Tooltip */}
                {hoveredPoint && (
                  <div
                    className="pointer-events-none absolute top-3 z-20 bg-slate-900 text-white rounded-xl px-3.5 py-2.5 shadow-xl border border-slate-700 text-xs min-w-[205px]"
                    style={{
                      left:
                        hoveredPoint.xPct > 65
                          ? `calc(${hoveredPoint.xPct}% - 220px)`
                          : `calc(${hoveredPoint.xPct}% + 16px)`,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-slate-700/80">
                      <span className="font-extrabold">
                        {hoveredPoint.point.label} ({hoveredPoint.point.dayName})
                      </span>
                      <span
                        className={`text-[10px] font-black uppercase px-1.5 py-0.5 rounded ${
                          hoveredPoint.point.isForecast
                            ? "bg-indigo-500/30 text-indigo-300"
                            : "bg-emerald-500/30 text-emerald-300"
                        }`}
                      >
                        {hoveredPoint.point.isForecast ? "Forecast" : "Actual"}
                      </span>
                    </div>
                    <div className="space-y-1 text-[11px]">
                      <div className="flex justify-between gap-4">
                        <span className="text-slate-400">Actual Income:</span>
                        <span className="font-black text-emerald-400">
                          {formatMoney(hoveredPoint.point.actualSalesIncome)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-4 text-[10px]">
                        <span className="text-slate-400">• Retail (POS):</span>
                        <span className="font-bold text-slate-200">
                          {formatMoney(hoveredPoint.point.retailPosSales)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-4 text-[10px]">
                        <span className="text-slate-400">• Corporate:</span>
                        <span className="font-bold text-amber-300">
                          {formatMoney(hoveredPoint.point.corporateSales)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-4 text-[10px]">
                        <span className="text-slate-400">• Member Top-Up:</span>
                        <span className="font-bold text-purple-300">
                          {formatMoney(hoveredPoint.point.topUps)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-4 text-[10px]">
                        <span className="text-slate-400">• Transport Fees:</span>
                        <span className="font-bold text-sky-300">
                          {formatMoney(hoveredPoint.point.transportFees)}
                        </span>
                      </div>
                      {hoveredPoint.point.isForecast &&
                        hoveredPoint.point.lowerBound !== undefined &&
                        hoveredPoint.point.upperBound !== undefined && (
                          <div className="flex justify-between gap-4 text-[10px] pt-1 border-t border-slate-700/70">
                            <span className="text-slate-400">80% Range:</span>
                            <span className="font-bold text-indigo-300">
                              {formatMoney(hoveredPoint.point.lowerBound)} –{" "}
                              {formatMoney(hoveredPoint.point.upperBound)}
                            </span>
                          </div>
                        )}
                      <div className="flex justify-between gap-4">
                        <span className="text-slate-400">Orders:</span>
                        <span className="font-bold">{hoveredPoint.point.orders}</span>
                      </div>
                      {hoveredPoint.point.dowIndex !== undefined && (
                        <div className="flex justify-between gap-4 text-[10px]">
                          <span className="text-slate-400">Weekday Factor:</span>
                          <span className="font-bold text-amber-300">
                            {hoveredPoint.point.dowIndex.toFixed(2)}x
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 4. GEMINI AI BRAIN FORECAST INSIGHTS */}
          <div className="bg-gradient-to-br from-indigo-50/80 via-white to-purple-50/60 dark:from-indigo-950/30 dark:via-slate-850 dark:to-purple-950/20 rounded-2xl border border-indigo-200/70 dark:border-indigo-800/50 p-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
                  <Sparkles size={17} />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    AI Brain Forecast Analyst
                    {aiInsights && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300">
                        {aiInsights.modelUsed}
                      </span>
                    )}
                  </h3>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    On-demand Gemini analysis of seasonality, anomalies, branch momentum &amp; action items
                  </p>
                </div>
              </div>

              <button
                onClick={handleGenerateAiInsights}
                disabled={isLoadingAi}
                className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold px-4 py-2.5 rounded-xl shadow-sm transition-all cursor-pointer disabled:opacity-60 shrink-0"
              >
                {isLoadingAi ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Analyzing Forecast...
                  </>
                ) : (
                  <>
                    <Sparkles size={14} />
                    {aiInsights ? "Regenerate AI Insights" : "Generate AI Insights"}
                  </>
                )}
              </button>
            </div>

            {aiError && (
              <div className="mt-4 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl p-3 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle size={14} className="shrink-0" />
                <span>{aiError}</span>
              </div>
            )}

            {aiInsights && (
              <div className="mt-5 space-y-4">
                {/* Executive Summary */}
                <div className="bg-white/90 dark:bg-slate-900/70 rounded-xl border border-indigo-100 dark:border-indigo-900/50 p-4">
                  <div className="text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-1.5">
                    Executive Summary
                  </div>
                  <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200 font-medium">
                    {aiInsights.executiveSummary}
                  </p>
                </div>

                {/* Opportunities & Risks */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-white/90 dark:bg-slate-900/70 rounded-xl border border-emerald-100 dark:border-emerald-900/40 p-4 space-y-2.5">
                    <div className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      <Zap size={12} />
                      Growth Opportunities
                    </div>
                    {aiInsights.growthOpportunities.map((op, i) => (
                      <div key={i} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800 pb-2 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                            {op.title}
                          </span>
                          <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                            {op.expectedImpact} Impact
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                          {op.detail}
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="bg-white/90 dark:bg-slate-900/70 rounded-xl border border-amber-100 dark:border-amber-900/40 p-4 space-y-2.5">
                    <div className="text-[10px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                      <AlertTriangle size={12} />
                      Risk Alerts &amp; Seasonality Notes
                    </div>
                    {aiInsights.riskAlerts.map((r, i) => (
                      <div key={i} className="border-b last:border-b-0 border-slate-100 dark:border-slate-800 pb-2 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                            {r.title}
                          </span>
                          <span
                            className={`text-[10px] font-black uppercase px-1.5 py-0.5 rounded ${
                              r.severity === "high"
                                ? "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                : "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                            }`}
                          >
                            {r.severity}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                          {r.detail}
                        </p>
                      </div>
                    ))}
                    {aiInsights.seasonalityInsights.length > 0 && (
                      <ul className="pt-1 space-y-1 text-[11px] text-slate-600 dark:text-slate-300 list-disc pl-4">
                        {aiInsights.seasonalityInsights.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* Action Items */}
                {aiInsights.actionItems.length > 0 && (
                  <div className="bg-white/90 dark:bg-slate-900/70 rounded-xl border border-slate-200/80 dark:border-slate-800 p-4">
                    <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                      <Target size={12} className="text-indigo-500" />
                      Recommended Action Plan
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {aiInsights.actionItems.map((item, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/60 p-3 flex flex-col justify-between gap-2"
                        >
                          <div className="flex items-start gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                            <CheckCircle2 size={14} className="text-indigo-500 shrink-0 mt-0.5" />
                            <span>{item.action}</span>
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
                            <span>Owner: {item.owner}</span>
                            <span className="text-indigo-600 dark:text-indigo-400">{item.timeframe}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 5. MULTI-DIMENSIONAL BREAKDOWN TABS */}
          <div className="bg-white dark:bg-slate-850 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden">
            <div className="flex items-center gap-1.5 p-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 overflow-x-auto">
              {(
                [
                  { id: "branches", label: "Branches & Segments", icon: Building2 },
                  { id: "categories", label: "Categories & Top Items", icon: Layers },
                  { id: "cashflow", label: "Cashflow & Channels", icon: CreditCard },
                  { id: "seasonality", label: "Seasonality & Anomalies", icon: Activity },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = breakdownTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setBreakdownTab(tab.id)}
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

            {/* TAB A: BRANCHES & SEGMENTS */}
            {breakdownTab === "branches" && (
              <div className="p-5 space-y-6">
                {/* Retail vs Corporate Cards */}
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-1.5">
                    <Users size={13} />
                    Retail vs. Corporate Segment Projection ({horizon} Days)
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {forecast.segments.map((seg) => (
                      <div
                        key={seg.segment}
                        className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-4"
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-black text-slate-800 dark:text-slate-100">
                            {seg.label}
                          </span>
                          <span
                            className={`text-[11px] font-black px-2 py-0.5 rounded-full ${
                              seg.growthRatePct >= 0
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
                                : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400"
                            }`}
                          >
                            MoM {formatPct(seg.growthRatePct)}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between">
                          <span className="text-xl font-black text-indigo-600 dark:text-indigo-400">
                            {formatMoney(seg.projectedSales)}
                          </span>
                          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                            {seg.sharePct.toFixed(1)}% share
                          </span>
                        </div>
                        <div className="w-full h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden mt-2.5 mb-3">
                          <div
                            className={seg.segment === "corporate" ? "h-full bg-amber-500" : "h-full bg-indigo-500"}
                            style={{ width: `${Math.min(100, seg.sharePct)}%` }}
                          />
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div>
                            <div className="text-slate-400 font-semibold">30d Actual</div>
                            <div className="font-extrabold text-slate-700 dark:text-slate-200">
                              {formatMoney(seg.historical30dSales)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-400 font-semibold">Proj. Orders</div>
                            <div className="font-extrabold text-slate-700 dark:text-slate-200">
                              {seg.projectedOrders.toLocaleString()}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-400 font-semibold">Avg Ticket</div>
                            <div className="font-extrabold text-slate-700 dark:text-slate-200">
                              {formatMoney(seg.aov)}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Per-Branch Forecast Table */}
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-1.5">
                    <Store size={13} />
                    Per-Branch Revenue &amp; Order Forecast ({horizon} Days)
                  </h4>
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[10px] font-black uppercase tracking-wider text-slate-500">
                          <th className="py-3 px-4">Branch</th>
                          <th className="py-3 px-4 text-right">30d Actual</th>
                          <th className="py-3 px-4 text-right">Daily Avg</th>
                          <th className="py-3 px-4 text-right">MoM Trend</th>
                          <th className="py-3 px-4 text-right">Projected ({horizon}d)</th>
                          <th className="py-3 px-4 text-right">Proj. Orders</th>
                          <th className="py-3 px-4 text-right">Share</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {forecast.branches.map((b) => (
                          <tr
                            key={b.branchId}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-3 px-4 font-extrabold text-slate-800 dark:text-slate-100">
                              {b.branchName}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-slate-600 dark:text-slate-300">
                              {formatMoney(b.historical30dSales)}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-slate-500 dark:text-slate-400">
                              {formatMoney(b.dailyAvgSales)}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <span
                                className={`inline-flex items-center gap-0.5 font-extrabold ${
                                  b.growthRatePct >= 0
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-rose-600 dark:text-rose-400"
                                }`}
                              >
                                {b.growthRatePct >= 0 ? (
                                  <TrendingUp size={12} />
                                ) : (
                                  <TrendingDown size={12} />
                                )}
                                {formatPct(b.growthRatePct)}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right font-black text-indigo-600 dark:text-indigo-400">
                              {formatMoney(b.projectedSales)}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-slate-700 dark:text-slate-200">
                              {b.projectedOrders.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <div className="w-16 h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-indigo-500"
                                    style={{ width: `${Math.min(100, b.sharePct)}%` }}
                                  />
                                </div>
                                <span className="font-bold text-slate-600 dark:text-slate-300 w-10">
                                  {b.sharePct.toFixed(1)}%
                                </span>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {forecast.branches.length === 0 && (
                          <tr>
                            <td colSpan={7} className="py-8 text-center text-slate-400 font-semibold">
                              No branch sales history available in the last 60 days
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB B: CATEGORIES & TOP ITEMS */}
            {breakdownTab === "categories" && (
              <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Category Forecast */}
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
                    Service Category Demand ({horizon} Days)
                  </h4>
                  <div className="space-y-3">
                    {forecast.categories.map((cat) => (
                      <div
                        key={cat.category}
                        className="rounded-xl border border-slate-200/70 dark:border-slate-800 p-3 bg-slate-50/40 dark:bg-slate-800/30"
                      >
                        <div className="flex items-center justify-between text-xs mb-1.5">
                          <span className="font-black text-slate-800 dark:text-slate-100">
                            {cat.category}
                          </span>
                          <span className="font-black text-indigo-600 dark:text-indigo-400">
                            {formatMoney(cat.projectedSales)}
                          </span>
                        </div>
                        <div className="w-full h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden mb-1.5">
                          <div
                            className="h-full bg-indigo-500 rounded-full"
                            style={{ width: `${Math.min(100, cat.sharePct)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                          <span>Proj. Volume: {cat.projectedQty.toLocaleString()} units</span>
                          <span>{cat.sharePct.toFixed(1)}% share</span>
                        </div>
                      </div>
                    ))}
                    {forecast.categories.length === 0 && (
                      <p className="text-xs text-slate-400 font-semibold py-6 text-center">
                        No categorized item sales found in the last 30 days.
                      </p>
                    )}
                  </div>
                </div>

                {/* Top Items Forecast */}
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
                    Top 12 Items Projected Demand ({horizon} Days)
                  </h4>
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[10px] font-black uppercase text-slate-500">
                          <th className="py-2.5 px-3">Item</th>
                          <th className="py-2.5 px-3">Category</th>
                          <th className="py-2.5 px-3 text-right">Proj. Qty</th>
                          <th className="py-2.5 px-3 text-right">Proj. Sales</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {forecast.topItems.map((it, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-3 font-bold text-slate-800 dark:text-slate-100">
                              {it.itemName}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                {it.category}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-slate-600 dark:text-slate-300">
                              {it.projectedQty.toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-right font-black text-emerald-600 dark:text-emerald-400">
                              {formatMoney(it.projectedSales)}
                            </td>
                          </tr>
                        ))}
                        {forecast.topItems.length === 0 && (
                          <tr>
                            <td colSpan={4} className="py-6 text-center text-slate-400 font-semibold">
                              No item-level breakdown available
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB C: CASHFLOW & CHANNELS */}
            {breakdownTab === "cashflow" && (
              <div className="p-5 space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/50 dark:bg-slate-800/30">
                    <div className="text-[11px] font-black uppercase text-slate-400">
                      Direct Paid Sales (Excl. Wallet Deduct)
                    </div>
                    <div className="text-xl font-black text-slate-900 dark:text-white mt-1">
                      {formatMoney(
                        Math.max(
                          0,
                          forecast.kpis.projectedSales - forecast.kpis.projectedWalletDeductions
                        )
                      )}
                    </div>
                  </div>
                  <div className="rounded-xl border border-purple-200/70 dark:border-purple-900/50 p-4 bg-purple-50/40 dark:bg-purple-950/20">
                    <div className="text-[11px] font-black uppercase text-purple-500">
                      Projected Member Wallet Top-Ups
                    </div>
                    <div className="text-xl font-black text-purple-600 dark:text-purple-400 mt-1">
                      +{formatMoney(forecast.kpis.projectedTopUps)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-emerald-200/70 dark:border-emerald-900/50 p-4 bg-emerald-50/40 dark:bg-emerald-950/20">
                    <div className="text-[11px] font-black uppercase text-emerald-600">
                      Net Cash Inflow ({horizon} Days)
                    </div>
                    <div className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                      {formatMoney(forecast.kpis.projectedCashInflow)}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[10px] font-black uppercase text-slate-500">
                        <th className="py-3 px-4">Payment Channel</th>
                        <th className="py-3 px-4">Cashflow Type</th>
                        <th className="py-3 px-4 text-right">30d Actual</th>
                        <th className="py-3 px-4 text-right">Projected ({horizon}d)</th>
                        <th className="py-3 px-4 text-right">Mix Share</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {forecast.cashflowChannels.map((ch) => (
                        <tr key={ch.channel} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-extrabold text-slate-800 dark:text-slate-100">
                            {ch.channel}
                          </td>
                          <td className="py-3 px-4">
                            {ch.isWalletDeduction ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-300">
                                Prepaid Redemption
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-300">
                                Direct Cash Inflow
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-semibold text-slate-600 dark:text-slate-300">
                            {formatMoney(ch.historical30dAmount)}
                          </td>
                          <td className="py-3 px-4 text-right font-black text-indigo-600 dark:text-indigo-400">
                            {formatMoney(ch.projectedAmount)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-slate-600 dark:text-slate-300">
                            {ch.sharePct.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB D: SEASONALITY & ANOMALIES */}
            {breakdownTab === "seasonality" && (
              <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Day-of-week seasonality */}
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-1.5">
                    <Calendar size={13} />
                    Day-of-Week Seasonality Index (1.00x = Avg)
                  </h4>
                  <div className="space-y-2.5">
                    {forecast.dowSeasonality.map((d) => {
                      const isPeak = peakDay?.dayOfWeek === d.dayOfWeek;
                      const isSlow = slowestDay?.dayOfWeek === d.dayOfWeek;
                      const widthPct = Math.min(100, Math.max(12, (d.index / 1.5) * 100));
                      return (
                        <div key={d.dayOfWeek} className="flex items-center gap-3 text-xs">
                          <span className="w-20 font-extrabold text-slate-700 dark:text-slate-200 shrink-0">
                            {d.dayName}
                          </span>
                          <div className="flex-1 h-6 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-hidden relative">
                            <div
                              className={`h-full rounded-lg transition-all ${
                                isPeak
                                  ? "bg-emerald-500"
                                  : isSlow
                                    ? "bg-amber-400"
                                    : "bg-indigo-500/80"
                              }`}
                              style={{ width: `${widthPct}%` }}
                            />
                            <span className="absolute inset-y-0 left-2.5 flex items-center text-[10px] font-black text-white drop-shadow-xs">
                              {d.index.toFixed(2)}x
                            </span>
                          </div>
                          <span className="w-24 text-right font-bold text-slate-600 dark:text-slate-300 shrink-0">
                            {formatMoney(d.avgSales)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Detected Anomalies */}
                <div>
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-1.5">
                    <AlertTriangle size={13} />
                    Detected Anomalies (Last 30 Days)
                  </h4>
                  {forecast.anomalies.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-6 text-center text-xs font-semibold text-slate-400">
                      No statistically significant spikes or drops detected in the last 30 days.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {forecast.anomalies.map((an) => (
                        <div
                          key={an.date}
                          className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-3 flex items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-800/30"
                        >
                          <div>
                            <div className="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                              <span>{an.label}</span>
                              <span
                                className={`text-[10px] font-black uppercase px-1.5 py-0.5 rounded ${
                                  an.direction === "spike"
                                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                    : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                                }`}
                              >
                                {an.direction === "spike" ? "Spike" : "Drop"} {formatPct(an.deviationPct)}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold mt-0.5">
                              Actual: {formatMoney(an.actualSales)} vs Expected: {formatMoney(an.expectedSales)} ({an.orders} orders)
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
