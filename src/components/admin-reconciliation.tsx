"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import Papa from "papaparse";
import {
  Scale,
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Search,
  Download,
  Printer,
  Save,
  History,
  Trash2,
  Loader2,
  Sparkles,
  Building2,
  CreditCard,
  ExternalLink,
  Check,
  FileText,
  ShieldCheck,
  ArrowRight,
  Calendar,
  FileCheck2,
  HelpCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import {
  normalizeStatementDate,
  parseCurrencyNumber,
  type RawStatementRow,
  type ReconciliationReportData,
  type StatementSourceType,
} from "@/lib/reconciliation-engine";
import {
  runBankReconciliationAction,
  saveReconciliationReportAction,
  getSavedReconciliationReportsAction,
  markOrderReconciledAction,
} from "@/actions/reconciliation";

interface ShopOption {
  id: string;
  name: string;
}

interface AdminReconciliationProps {
  shops: ShopOption[];
  onOpenJobById?: (jobId: string) => void;
}

interface UploadedFileBatch {
  id: string;
  fileName: string;
  sourceType: StatementSourceType;
  rows: RawStatementRow[];
}

function parseUploadedStatementCsv(
  csvText: string,
  fileName: string,
  sourceType: StatementSourceType
): RawStatementRow[] {
  const parsed = Papa.parse<string[]>(csvText, {
    skipEmptyLines: true,
  });

  const matrix = (parsed.data || []).filter(
    (r) => Array.isArray(r) && r.some((cell) => String(cell || "").trim() !== "")
  );
  if (matrix.length < 2) return [];

  let headerRowIdx = 0;
  const dateHeaderRe =
    /(date|time|paid\s*at|created|updated|timestamp|settlement|วันที่|วันเวลา)/i;
  const amtHeaderRe =
    /(credit|deposit|amount|net|gross|total|paid|payout|settlement|price|value|เงินเข้า|ฝาก|จำนวนเงิน|ยอดเงิน|debit|withdrawal|เงินออก)/i;

  for (let i = 0; i < Math.min(25, matrix.length); i++) {
    const row = matrix[i].map((c) => String(c || "").trim());
    const hasDate = row.some((c) => dateHeaderRe.test(c));
    const hasAmt = row.some((c) => amtHeaderRe.test(c));
    if (hasDate && hasAmt) {
      headerRowIdx = i;
      break;
    }
  }

  const headers = matrix[headerRowIdx].map((h) =>
    String(h || "")
      .replace(/^\uFEFF/, "")
      .trim()
      .toLowerCase()
  );

  const findCol = (patterns: RegExp[], exclude?: RegExp): number => {
    for (const pat of patterns) {
      const idx = headers.findIndex((h) => pat.test(h) && (!exclude || !exclude.test(h)));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  let dateCol = findCol(
    [
      /(paid\s*at|payment\s*date|transaction\s*date|txn\s*date|transaction\s*time|settlement\s*date|value\s*date|วันที่ทำรายการ|วันที่|วันเวลา)/,
      /(created\s*at|created|date|timestamp|time)/,
    ],
    /(birth|dob|expir|due)/
  );
  const timeCol = findCol([/^(time|เวลา)$/, /(txn\s*time|เวลาทำรายการ)/]);
  const descCol = findCol([
    /(description|details|particulars|narrative|memo|remark|รายการ|รายละเอียด|customer\s*name|payer|buyer|merchant\s*reference)/,
  ]);
  const refCol = findCol([
    /(reference|ref\b|order\s*id|invoice|bill|purchase\s*id|charge\s*id|transaction\s*id|payment\s*id|เลขที่อ้างอิง|อ้างอิง)/,
  ]);
  const statusCol = findCol([/^(status|state|payment\s*status|transaction\s*status|สถานะ)/]);

  let creditCol = findCol(
    [
      /(credit|deposit|money\s*in|inflow|เงินเข้า|ฝาก|รับเงิน)/,
      /(net\s*settlement|net\s*amount|settlement\s*amount|payout\s*amount|payout)/,
      /(purchase\s*amount|charged\s*amount|charge\s*amount|transaction\s*amount|paid\s*amount|total\s*amount|amount)/,
      /(total|จำนวนเงิน|ยอดเงิน)/,
    ],
    /(debit|withdrawal|fee|mdr|vat|tax|refund|discount|เงินออก|ถอน|ค่าธรรมเนียม)/
  );
  const debitCol = findCol([/(debit|withdrawal|money\s*out|outflow|เงินออก|ถอน|จ่าย)/]);
  const feeCol = findCol([/(^fee$|mdr|gateway\s*fee|processing\s*fee|beam\s*fee|commission|ค่าธรรมเนียม)/]);
  const grossCol = findCol(
    [/(gross\s*amount|gross|original\s*amount|purchase\s*amount|charged\s*amount|ยอดก่อนหัก)/],
    /(fee|mdr|tax|vat)/
  );
  const balCol = findCol([/(balance|ยอดคงเหลือ|คงเหลือ)/]);
  const channelCol = findCol([/(payment\s*method|payment\s*channel|channel|method|source|ช่องทาง)/]);
  const customerCol = findCol([/(customer|payer|buyer|name|ชื่อ)/], /(merchant|shop|branch|bank)/);

  // Smart fallback: if header matching missed dateCol or creditCol, sniff first 10 data rows
  const sampleRows = matrix.slice(headerRowIdx + 1, headerRowIdx + 11);
  if (dateCol === -1 && sampleRows.length > 0) {
    const numCols = headers.length;
    for (let c = 0; c < numCols; c++) {
      const hits = sampleRows.filter((r) => normalizeStatementDate(String(r[c] || "")) !== null).length;
      if (hits >= Math.ceil(sampleRows.length * 0.5)) {
        dateCol = c;
        break;
      }
    }
  }
  if (creditCol === -1 && sampleRows.length > 0) {
    const numCols = headers.length;
    for (let c = 0; c < numCols; c++) {
      if (c === dateCol || c === debitCol || c === feeCol || c === balCol) continue;
      const hits = sampleRows.filter((r) => parseCurrencyNumber(r[c]) > 0).length;
      if (hits >= Math.ceil(sampleRows.length * 0.5)) {
        creditCol = c;
        break;
      }
    }
  }

  const results: RawStatementRow[] = [];

  for (let i = headerRowIdx + 1; i < matrix.length; i++) {
    const r = matrix[i];

    // Skip failed / expired / cancelled gateway transactions
    if (statusCol !== -1) {
      const st = String(r[statusCol] || "").trim().toLowerCase();
      if (st && /(fail|expire|cancel|void|reject|unpaid|pending|abandoned)/.test(st)) {
        continue;
      }
    }

    const rawDate = dateCol !== -1 ? String(r[dateCol] || "") : String(r[0] || "");
    const normDate = normalizeStatementDate(rawDate);
    if (!normDate) continue;

    const descParts: string[] = [];
    if (customerCol !== -1 && r[customerCol]) descParts.push(String(r[customerCol]).trim());
    if (descCol !== -1 && r[descCol] && descCol !== customerCol) {
      descParts.push(String(r[descCol]).trim());
    }
    if (channelCol !== -1 && r[channelCol] && channelCol !== descCol) {
      descParts.push(String(r[channelCol]).trim());
    }
    if (refCol !== -1 && r[refCol] && refCol !== descCol) {
      descParts.push(String(r[refCol]).trim());
    }
    const description =
      Array.from(new Set(descParts.filter(Boolean))).join(" · ") || "Bank / Gateway Entry";
    const reference = refCol !== -1 ? String(r[refCol] || "").trim() : undefined;

    let credit = creditCol !== -1 ? parseCurrencyNumber(r[creditCol]) : 0;
    let debit = debitCol !== -1 ? parseCurrencyNumber(r[debitCol]) : 0;
    const fee = feeCol !== -1 ? Math.abs(parseCurrencyNumber(r[feeCol])) : 0;
    const grossRaw = grossCol !== -1 ? parseCurrencyNumber(r[grossCol]) : 0;
    const balance = balCol !== -1 && r[balCol] !== "" ? parseCurrencyNumber(r[balCol]) : null;
    const channelHint = channelCol !== -1 ? String(r[channelCol] || "").trim() : undefined;

    if (debitCol === -1 && credit < 0) {
      debit = Math.abs(credit);
      credit = 0;
    }

    if (credit === 0 && debit === 0) continue;

    const grossAmount =
      grossRaw > 0
        ? grossRaw
        : fee > 0 && credit > 0
        ? Math.round((credit + fee) * 100) / 100
        : undefined;

    results.push({
      rowId: `${sourceType}-${i}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourceFile: fileName,
      sourceType,
      date: normDate.date,
      time: timeCol !== -1 && r[timeCol] ? String(r[timeCol]).trim() : normDate.time,
      description,
      reference,
      credit,
      debit,
      fee: fee > 0 ? fee : undefined,
      grossAmount,
      balance,
      channelHint,
    });
  }

  return results;
}

export function AdminReconciliation({ shops, onOpenJobById }: AdminReconciliationProps) {
  const [batches, setBatches] = useState<UploadedFileBatch[]>([]);
  const [dragTarget, setDragTarget] = useState<StatementSourceType | null>(null);
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState<string>("all");

  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [report, setReport] = useState<ReconciliationReportData | null>(null);
  const [activeFilter, setActiveFilter] = useState<
    "all" | "matched" | "needs_review" | "unlocated" | "missing_bank" | "outflows"
  >("all");
  const [search, setSearch] = useState("");
  const [notesByRowId, setNotesByRowId] = useState<Record<string, string>>({});
  const [reconcilingJobId, setReconcilingJobId] = useState<string | null>(null);
  const [reconciledJobIds, setReconciledJobIds] = useState<Record<string, boolean>>({});

  const [showHistory, setShowHistory] = useState(false);
  const [historyList, setHistoryList] = useState<ReconciliationReportData[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const bankInputRef = useRef<HTMLInputElement | null>(null);
  const gatewayInputRef = useRef<HTMLInputElement | null>(null);

  const loadHistory = async () => {
    setLoadingHistory(true);
    try {
      const res = await getSavedReconciliationReportsAction();
      if (res.success) setHistoryList(res.data);
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const applyDatePreset = (preset: "this_month" | "last_month" | "last_7d" | "last_30d") => {
    const now = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    if (preset === "this_month") {
      setDateFrom(fmt(new Date(now.getFullYear(), now.getMonth(), 1)));
      setDateTo(fmt(now));
    } else if (preset === "last_month") {
      setDateFrom(fmt(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
      setDateTo(fmt(new Date(now.getFullYear(), now.getMonth(), 0)));
    } else if (preset === "last_7d") {
      const s = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
      setDateFrom(fmt(s));
      setDateTo(fmt(now));
    } else {
      const s = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
      setDateFrom(fmt(s));
      setDateTo(fmt(now));
    }
  };

  const handleFilesSelected = async (
    files: FileList | File[] | null,
    sourceType: StatementSourceType
  ) => {
    if (!files || files.length === 0) return;

    const newBatches: UploadedFileBatch[] = [];
    for (const file of Array.from(files)) {
      const text = await file.text();
      const rows = parseUploadedStatementCsv(text, file.name, sourceType);
      if (rows.length === 0) {
        toast.error(
          `Could not detect valid transactions in "${file.name}". Please ensure it is a CSV with Date & Amount/Credit columns.`
        );
        continue;
      }
      newBatches.push({
        id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        fileName: file.name,
        sourceType,
        rows,
      });
    }

    if (newBatches.length > 0) {
      const combined = [...batches, ...newBatches];
      setBatches(combined);

      const allDates = combined
        .flatMap((b) => b.rows.map((r) => r.date))
        .filter(Boolean)
        .sort();
      if (allDates.length > 0) {
        setDateFrom(allDates[0]);
        setDateTo(allDates[allDates.length - 1]);
      }

      const addedCount = newBatches.reduce((s, b) => s + b.rows.length, 0);
      toast.success(
        `Loaded ${addedCount} transaction(s) from ${newBatches.length} ${
          sourceType === "bank_csv" ? "Bank" : "Gateway"
        } CSV file(s)`
      );
    }
  };

  const handleLoadSampleIntoQueue = () => {
    const sampleCsv = [
      "Date,Time,Description,Reference,Debit,Credit,Balance",
      `${dateTo},10:15,PromptPay Transfer from K.Rattanan,#2026008982,,403.00,52403.00`,
      `${dateTo},11:42,QR Payment 15 Sukhumvit,REF-99210,,390.00,52793.00`,
      `${dateTo},14:20,Unknown Mobile Banking Transfer,TR-UNKNOWN-881,,750.00,53543.00`,
      `${dateTo},16:05,Bank Fee / Transfer Out,FEE-001,15.00,,53528.00`,
    ].join("\n");
    const rows = parseUploadedStatementCsv(
      sampleCsv,
      "sample_bangkok_bank_statement.csv",
      "bank_csv"
    );
    setBatches((prev) => [
      ...prev.filter((b) => b.fileName !== "sample_bangkok_bank_statement.csv"),
      {
        id: `sample-${Date.now()}`,
        fileName: "sample_bangkok_bank_statement.csv",
        sourceType: "bank_csv",
        rows,
      },
    ]);
    toast.success("Loaded sample Bangkok Bank CSV — click 'Run Auto-Reconciliation' to test!");
  };

  const handleRunReconciliation = async () => {
    const allRows = batches.flatMap((b) => b.rows);
    if (allRows.length === 0) {
      toast.error("Please upload at least one Bank CSV or Payment Gateway CSV first.");
      return;
    }
    setRunning(true);
    try {
      const res = await runBankReconciliationAction({
        rows: allRows,
        sourceFiles: batches.map((b) => b.fileName),
        dateFrom,
        dateTo,
        branchId,
      });
      if (res.success && res.data) {
        setReport(res.data);
        setShowHistory(false);
        setActiveFilter(res.data.summary.unlocatedCount > 0 ? "unlocated" : "all");
        toast.success(
          `Reconciliation complete: ${res.data.summary.matchedCount}/${res.data.summary.inflowCount} inflows matched (${res.data.summary.matchRatePct}%)`
        );
      } else {
        toast.error(res.error || "Reconciliation failed");
      }
    } finally {
      setRunning(false);
    }
  };

  const handleSaveReport = async () => {
    if (!report) return;
    setSaving(true);
    try {
      const enriched: ReconciliationReportData = {
        ...report,
        rows: report.rows.map((r) => ({
          ...r,
          accountingNote: notesByRowId[r.rowId] || r.accountingNote,
        })),
      };
      const res = await saveReconciliationReportAction(enriched);
      if (res.success) {
        toast.success("Reconciliation report saved to Accounting History!");
        await loadHistory();
      } else {
        toast.error(res.error || "Failed to save report");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmCandidate = (rowId: string, candidateId: string) => {
    if (!report) return;
    setReport((prev) => {
      if (!prev) return prev;
      const nextRows = prev.rows.map((r) => {
        if (r.rowId !== rowId) return r;
        const pool = [
          ...(r.matchedCandidate ? [r.matchedCandidate] : []),
          ...(r.alternateCandidates || []),
        ];
        const chosen = pool.find((c) => c.id === candidateId) || r.matchedCandidate;
        return {
          ...r,
          matchStatus: "matched" as const,
          confidence: 100,
          matchReason: chosen
            ? `Confirmed by Accounting (${chosen.displayRef})`
            : r.matchReason,
          matchedCandidate: chosen,
        };
      });

      const inflows = nextRows.filter((r) => r.matchStatus !== "debit_outflow");
      const matched = inflows.filter((r) => r.matchStatus === "matched");
      const review = inflows.filter((r) => r.matchStatus === "needs_review");
      const unlocated = inflows.filter((r) => r.matchStatus === "unlocated");
      const sum = (arr: typeof nextRows) =>
        Math.round(arr.reduce((s, x) => s + x.credit, 0) * 100) / 100;

      return {
        ...prev,
        rows: nextRows,
        summary: {
          ...prev.summary,
          matchedCount: matched.length,
          matchedAmount: sum(matched),
          needsReviewCount: review.length,
          needsReviewAmount: sum(review),
          unlocatedCount: unlocated.length,
          unlocatedAmount: sum(unlocated),
          matchRatePct:
            inflows.length > 0 ? Math.round((matched.length / inflows.length) * 100) : 100,
        },
      };
    });
    toast.success("Confirmed match for bookkeeping report");
  };

  const handleMarkOrderPaid = async (row: ReconciliationReportData["rows"][number]) => {
    if (!row.matchedCandidate || row.matchedCandidate.kind !== "order") return;
    const jobId = row.matchedCandidate.id;
    setReconcilingJobId(jobId);
    try {
      const res = await markOrderReconciledAction({
        jobId,
        amount: row.credit,
        statementDate: row.date,
        statementRef: `${row.sourceFile}: ${row.description.slice(0, 80)}`,
        paymentChannel: row.sourceType === "gateway_csv" ? "Beam Checkout" : "PromptPay",
      });
      if (res.success) {
        setReconciledJobIds((prev) => ({ ...prev, [jobId]: true }));
        toast.success(`Order #${jobId} marked Paid & Reconciled!`);
      } else {
        toast.error(res.error || "Failed to update order");
      }
    } finally {
      setReconcilingJobId(null);
    }
  };

  const handleDownloadSampleCsv = () => {
    const sample = [
      "Date,Time,Description,Reference,Debit,Credit,Balance",
      `${dateTo},10:15,PromptPay Transfer from K.Rattanan,#2026008982,,403.00,52403.00`,
      `${dateTo},11:42,QR Payment 15 Sukhumvit,REF-99210,,390.00,52793.00`,
      `${dateTo},14:20,Unknown Mobile Banking Transfer,TR-UNKNOWN-881,,750.00,53543.00`,
      `${dateTo},16:05,Bank Fee / Transfer Out,FEE-001,15.00,,53528.00`,
    ].join("\n");
    const blob = new Blob(["\uFEFF" + sample], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sample_bangkok_bank_statement.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    if (!report) return;
    const headers = [
      "Status",
      "Source File",
      "Source Type",
      "Statement Date",
      "Time",
      "Bank Description",
      "Reference",
      "Credit (THB)",
      "Debit (THB)",
      "Gateway Fee (THB)",
      "Confidence %",
      "Matched TLS Order / Wallet",
      "Customer",
      "Branch",
      "TLS Amount (THB)",
      "Variance (THB)",
      "Match Reason",
      "Accounting Note",
    ];

    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [headers.map(esc).join(",")];

    for (const r of report.rows) {
      lines.push(
        [
          r.matchStatus.toUpperCase(),
          r.sourceFile,
          r.sourceType === "bank_csv" ? "Bank CSV" : "Gateway CSV",
          r.date,
          r.time || "",
          r.description,
          r.reference || "",
          r.credit.toFixed(2),
          r.debit.toFixed(2),
          (r.fee || 0).toFixed(2),
          r.confidence,
          r.matchedCandidate?.displayRef || "",
          r.matchedCandidate?.customerName || "",
          r.matchedCandidate?.branchName || "",
          r.matchedCandidate ? r.matchedCandidate.amount.toFixed(2) : "",
          r.amountDifference !== undefined ? r.amountDifference.toFixed(2) : "",
          r.matchReason,
          notesByRowId[r.rowId] || r.accountingNote || "",
        ]
          .map(esc)
          .join(",")
      );
    }

    if (report.unmatchedSystemPayments.length > 0) {
      lines.push("");
      lines.push(esc("=== SYSTEM SALES PAID ELECTRONICALLY BUT MISSING IN UPLOADED STATEMENT ==="));
      lines.push(
        ["Type", "Order / Ref", "Date", "Customer", "Branch", "Channel", "Amount (THB)", "Status"]
          .map(esc)
          .join(",")
      );
      for (const u of report.unmatchedSystemPayments) {
        lines.push(
          [
            u.kind,
            u.displayRef,
            u.date,
            u.customerName,
            u.branchName,
            u.paymentChannel,
            u.amount.toFixed(2),
            u.status,
          ]
            .map(esc)
            .join(",")
        );
      }
    }

    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `TLS_Bank_Reconciliation_${report.dateFrom}_to_${report.dateTo}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported Excel-ready Reconciliation CSV!");
  };

  const handlePrintPdf = () => {
    if (!report) return;
    const win = window.open("", "_blank", "width=1100,height=800");
    if (!win) {
      toast.error("Please allow pop-ups to print/save PDF report.");
      return;
    }
    const unlocatedRows = report.rows.filter((r) => r.matchStatus === "unlocated");
    const reviewRows = report.rows.filter((r) => r.matchStatus === "needs_review");
    const matchedRows = report.rows.filter((r) => r.matchStatus === "matched");

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>TLS Bank & Gateway Reconciliation (${report.dateFrom} to ${report.dateTo})</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; padding: 24px; font-size: 12px; }
    h1 { font-size: 20px; margin: 0 0 4px 0; }
    .meta { color: #475569; margin-bottom: 16px; }
    .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .card { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 12px; }
    .card .lbl { font-size: 10px; text-transform: uppercase; font-weight: 700; color: #64748b; }
    .card .val { font-size: 18px; font-weight: 800; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin: 10px 0 20px 0; font-size: 11px; }
    th, td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
    th { background: #f8fafc; font-weight: 700; }
    .rose { color: #be123c; } .emerald { color: #047857; } .amber { color: #b45309; }
    h2 { font-size: 14px; margin: 18px 0 6px 0; border-bottom: 2px solid #e2e8f0; padding-bottom: 4px; }
  </style>
</head>
<body>
  <h1>That Laundry Shop — Bank & Gateway Reconciliation Report</h1>
  <div class="meta">
    Period: <strong>${report.dateFrom}</strong> to <strong>${report.dateTo}</strong> |
    Branch: <strong>${report.branchFilter}</strong> |
    Files: ${report.sourceFiles.join(", ")} |
    Prepared by: ${report.createdByName || "Accounting"}
  </div>
  <div class="cards">
    <div class="card"><div class="lbl">Bank / Gateway Inflows</div><div class="val">฿${report.summary.inflowTotal.toLocaleString()}</div><div>${report.summary.inflowCount} deposits</div></div>
    <div class="card"><div class="lbl">Matched to Sales</div><div class="val emerald">฿${report.summary.matchedAmount.toLocaleString()}</div><div>${report.summary.matchedCount} matched (${report.summary.matchRatePct}%)</div></div>
    <div class="card"><div class="lbl">Unlocated Payments</div><div class="val rose">฿${report.summary.unlocatedAmount.toLocaleString()}</div><div>${report.summary.unlocatedCount} deposits not found</div></div>
    <div class="card"><div class="lbl">Missing in Bank</div><div class="val amber">฿${report.summary.unmatchedSystemAmount.toLocaleString()}</div><div>${report.summary.unmatchedSystemCount} system sales</div></div>
  </div>

  <h2 class="rose">1. Unlocated Bank / Gateway Payments (${unlocatedRows.length})</h2>
  ${
    unlocatedRows.length === 0
      ? "<p>None — all bank deposits were matched.</p>"
      : `<table><thead><tr><th>Date</th><th>Source</th><th>Description / Ref</th><th>Amount (฿)</th><th>Accounting Note</th></tr></thead><tbody>${unlocatedRows
          .map(
            (r) =>
              `<tr><td>${r.date}</td><td>${r.sourceFile}</td><td>${r.description}</td><td><strong>฿${r.credit.toLocaleString()}</strong></td><td>${
                notesByRowId[r.rowId] || r.accountingNote || ""
              }</td></tr>`
          )
          .join("")}</tbody></table>`
  }

  <h2 class="amber">2. Needs Review (${reviewRows.length}) & Missing in Bank (${report.unmatchedSystemPayments.length})</h2>
  ${
    report.unmatchedSystemPayments.length === 0
      ? "<p>No missing electronic system sales.</p>"
      : `<table><thead><tr><th>Date</th><th>Order / Ref</th><th>Customer</th><th>Branch</th><th>Channel</th><th>Amount (฿)</th></tr></thead><tbody>${report.unmatchedSystemPayments
          .map(
            (u) =>
              `<tr><td>${u.date}</td><td>${u.displayRef}</td><td>${u.customerName}</td><td>${u.branchName}</td><td>${u.paymentChannel}</td><td><strong>฿${u.amount.toLocaleString()}</strong></td></tr>`
          )
          .join("")}</tbody></table>`
  }

  <h2 class="emerald">3. Matched Payments (${matchedRows.length})</h2>
  <table><thead><tr><th>Date</th><th>Bank Description</th><th>Amount (฿)</th><th>Matched Order / Wallet</th><th>Customer</th><th>Reason</th></tr></thead><tbody>${matchedRows
    .map(
      (r) =>
        `<tr><td>${r.date}</td><td>${r.description}</td><td>฿${r.credit.toLocaleString()}</td><td>${
          r.matchedCandidate?.displayRef || ""
        }</td><td>${r.matchedCandidate?.customerName || ""}</td><td>${r.matchReason}</td></tr>`
    )
    .join("")}</tbody></table>
</body>
</html>`;
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
  };

  const filteredStatementRows = useMemo(() => {
    if (!report) return [];
    const q = search.trim().toLowerCase();
    return report.rows.filter((r) => {
      if (activeFilter === "all" && r.matchStatus === "debit_outflow") return false;
      if (activeFilter === "matched" && r.matchStatus !== "matched") return false;
      if (activeFilter === "needs_review" && r.matchStatus !== "needs_review") return false;
      if (activeFilter === "unlocated" && r.matchStatus !== "unlocated") return false;
      if (activeFilter === "outflows" && r.matchStatus !== "debit_outflow") return false;
      if (!q) return true;
      return (
        r.description.toLowerCase().includes(q) ||
        (r.reference || "").toLowerCase().includes(q) ||
        r.date.includes(q) ||
        String(r.credit).includes(q) ||
        (r.matchedCandidate?.displayRef || "").toLowerCase().includes(q) ||
        (r.matchedCandidate?.customerName || "").toLowerCase().includes(q)
      );
    });
  }, [report, activeFilter, search]);

  const filteredMissingSystem = useMemo(() => {
    if (!report) return [];
    const q = search.trim().toLowerCase();
    if (!q) return report.unmatchedSystemPayments;
    return report.unmatchedSystemPayments.filter(
      (u) =>
        u.displayRef.toLowerCase().includes(q) ||
        u.customerName.toLowerCase().includes(q) ||
        u.paymentChannel.toLowerCase().includes(q) ||
        String(u.amount).includes(q)
    );
  }, [report, search]);

  const totalUploadedRows = batches.reduce((s, b) => s + b.rows.length, 0);
  const currentStep = report ? 3 : totalUploadedRows > 0 ? 2 : 1;

  const matchedPctBar =
    report && report.summary.inflowCount > 0
      ? Math.round((report.summary.matchedCount / report.summary.inflowCount) * 100)
      : 0;
  const reviewPctBar =
    report && report.summary.inflowCount > 0
      ? Math.round((report.summary.needsReviewCount / report.summary.inflowCount) * 100)
      : 0;
  const unlocatedPctBar =
    report && report.summary.inflowCount > 0
      ? Math.max(0, 100 - matchedPctBar - reviewPctBar)
      : 0;

  return (
    <div className="space-y-5 pb-12 max-w-[1600px] mx-auto">
      {/* Executive Header with 3-Step Workflow Indicator */}
      <div className="relative overflow-hidden bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 text-white rounded-2xl p-5 sm:p-6 shadow-lg border border-indigo-500/20">
        <div className="pointer-events-none absolute -top-24 -right-20 w-80 h-80 rounded-full bg-indigo-500/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/4 w-72 h-72 rounded-full bg-emerald-500/10 blur-3xl" />

        <div className="relative flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500/30 to-indigo-500/30 border border-white/15 flex items-center justify-center shadow-inner shrink-0">
                <Scale className="w-5 h-5 text-emerald-300" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-black tracking-tight">
                    Bank &amp; Gateway Reconciliation
                  </h1>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[10px] font-bold">
                    กระทบยอดบัญชีและยอดขาย
                  </span>
                </div>
                <p className="text-xs text-slate-300/90 mt-0.5 max-w-2xl">
                  Automatically match Bangkok Bank, KBank, SCB &amp; Payment Gateway statements against TLS Sales Orders and Member Wallet Top-Ups — spot unlocated deposits in seconds.
                </p>
              </div>
            </div>

            {/* 3-Step Progress Pills */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
              {[
                { step: 1, label: "1. Upload Bank / Gateway CSV" },
                { step: 2, label: "2. Run 4-Pass Auto-Match" },
                { step: 3, label: "3. Review, Mark Paid & Export" },
              ].map((st, idx) => (
                <React.Fragment key={st.step}>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-bold border transition-all ${
                      currentStep === st.step
                        ? "bg-white text-slate-900 border-white shadow-xs"
                        : currentStep > st.step
                        ? "bg-emerald-500/20 text-emerald-200 border-emerald-400/30"
                        : "bg-white/5 text-slate-400 border-white/10"
                    }`}
                  >
                    {currentStep > st.step && <CheckCircle2 size={12} className="text-emerald-300" />}
                    {st.label}
                  </span>
                  {idx < 2 && <ArrowRight size={12} className="text-slate-500" />}
                </React.Fragment>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={handleLoadSampleIntoQueue}
              className="text-emerald-200 hover:text-white hover:bg-emerald-500/20 border border-emerald-400/30 rounded-xl h-9 px-3 text-xs font-bold gap-1.5 cursor-pointer"
            >
              <Sparkles size={13} />
              <span>Try Demo Statement</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={handleDownloadSampleCsv}
              className="text-slate-200 hover:text-white hover:bg-white/10 border border-white/15 rounded-xl h-9 px-3 text-xs font-bold gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet size={14} />
              <span>Sample CSV</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setShowHistory((v) => !v)}
              className={`rounded-xl h-9 px-3 text-xs font-bold gap-1.5 border cursor-pointer ${
                showHistory
                  ? "bg-white text-slate-900 border-white"
                  : "text-slate-100 hover:text-white hover:bg-white/10 border-white/15"
              }`}
            >
              <History size={14} />
              <span>Saved History ({historyList.length})</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Saved Reconciliation History Drawer */}
      {showHistory && (
        <div className="bg-white border border-indigo-200 rounded-2xl p-5 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <History size={16} className="text-indigo-600" />
              Saved Accounting Reconciliation Archive
            </h2>
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="text-xs font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              ✕ Close
            </button>
          </div>
          {loadingHistory ? (
            <div className="py-6 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 size={14} className="animate-spin" /> Loading archive...
            </div>
          ) : historyList.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No saved reconciliation reports yet. Run a reconciliation and click &ldquo;Save to History&rdquo;.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {historyList.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => {
                    setReport(h);
                    setShowHistory(false);
                    toast.success(`Loaded saved report (${h.dateFrom} to ${h.dateTo})`);
                  }}
                  className="text-left p-4 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 transition-all space-y-1.5 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900">
                      {h.dateFrom} → {h.dateTo}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800">
                      {h.summary.matchRatePct}% matched
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 font-semibold">
                    Inflows: ฿{h.summary.inflowTotal.toLocaleString()} · Unlocated:{" "}
                    <span
                      className={
                        h.summary.unlocatedCount > 0
                          ? "text-rose-600 font-black"
                          : "text-emerald-600"
                      }
                    >
                      {h.summary.unlocatedCount}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {h.sourceFiles.join(", ")} · By {h.createdByName || "Accounting"}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Upload Studio Card */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Bank Statement Dropzone */}
          <div
            onClick={() => bankInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragTarget("bank_csv");
            }}
            onDragLeave={() => setDragTarget(null)}
            onDrop={(e) => {
              e.preventDefault();
              setDragTarget(null);
              void handleFilesSelected(e.dataTransfer.files, "bank_csv");
            }}
            className={`group rounded-2xl border-2 border-dashed p-5 transition-all cursor-pointer flex flex-col justify-between gap-3 ${
              dragTarget === "bank_csv"
                ? "border-indigo-500 bg-indigo-50/90 scale-[1.01]"
                : "border-indigo-200/90 bg-gradient-to-br from-indigo-50/40 via-white to-slate-50/40 hover:border-indigo-400 hover:bg-indigo-50/50"
            }`}
          >
            <input
              ref={bankInputRef}
              type="file"
              accept=".csv,text/csv"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleFilesSelected(e.target.files, "bank_csv");
                e.target.value = "";
              }}
            />
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0 group-hover:scale-105 transition-transform">
                <Building2 size={22} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">
                    Upload Bank Statement CSV
                  </h3>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-700 text-[10.5px] font-bold">
                    <Upload size={11} /> Browse / Drop
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Drop one or more bank statement CSV exports — automatically skips header banners &amp; converts Buddhist Era dates (2569 → 2026).
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {["Bangkok Bank (BBL)", "KBank K-Biz", "SCB", "PromptPay QR"].map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded-md bg-white border border-indigo-200/70 text-[10px] font-bold text-indigo-700"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>

          {/* Payment Gateway Dropzone */}
          <div
            onClick={() => gatewayInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragTarget("gateway_csv");
            }}
            onDragLeave={() => setDragTarget(null)}
            onDrop={(e) => {
              e.preventDefault();
              setDragTarget(null);
              void handleFilesSelected(e.dataTransfer.files, "gateway_csv");
            }}
            className={`group rounded-2xl border-2 border-dashed p-5 transition-all cursor-pointer flex flex-col justify-between gap-3 ${
              dragTarget === "gateway_csv"
                ? "border-emerald-500 bg-emerald-50/90 scale-[1.01]"
                : "border-emerald-200/90 bg-gradient-to-br from-emerald-50/40 via-white to-slate-50/40 hover:border-emerald-400 hover:bg-emerald-50/50"
            }`}
          >
            <input
              ref={gatewayInputRef}
              type="file"
              accept=".csv,text/csv"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleFilesSelected(e.target.files, "gateway_csv");
                e.target.value = "";
              }}
            />
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-sm shrink-0 group-hover:scale-105 transition-transform">
                <CreditCard size={22} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">
                    Upload Payment Gateway CSV
                  </h3>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-700 text-[10.5px] font-bold">
                    <Upload size={11} /> Browse / Drop
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Drop gateway settlement reports — auto-detects gross vs. net payout amounts and flags MDR / card fee variances cleanly.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {["Beam Checkout", "KBank Gateway", "Wise", "Credit / Debit Cards"].map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded-md bg-white border border-emerald-200/70 text-[10px] font-bold text-emerald-700"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Uploaded Files Queue */}
        {batches.length > 0 && (
          <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 flex flex-wrap items-center gap-2">
            <span className="text-[10.5px] font-black uppercase text-slate-500 mr-1">
              Queued Files:
            </span>
            {batches.map((b) => (
              <div
                key={b.id}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold shadow-2xs ${
                  b.sourceType === "bank_csv"
                    ? "bg-white border-indigo-200 text-indigo-800"
                    : "bg-white border-emerald-200 text-emerald-800"
                }`}
              >
                <FileText size={13} />
                <span className="max-w-[240px] truncate">{b.fileName}</span>
                <span className="px-1.5 py-0.2 rounded-md bg-slate-100 text-slate-700 text-[10px] font-black">
                  {b.rows.length} rows
                </span>
                <button
                  type="button"
                  onClick={() => setBatches((prev) => prev.filter((x) => x.id !== b.id))}
                  className="text-slate-400 hover:text-rose-600 cursor-pointer"
                  title="Remove file"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Controls Bar with Quick Date Presets */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="text-[10px] font-black uppercase text-slate-500 block mb-1">
                From Date
              </label>
              <Input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="h-9 text-xs w-36 bg-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-black uppercase text-slate-500 block mb-1">
                To Date
              </label>
              <Input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="h-9 text-xs w-36 bg-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-black uppercase text-slate-500 block mb-1">
                Branch Scope
              </label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
              >
                <option value="all">All Branches</option>
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-1 pb-0.5">
              {(
                [
                  { id: "this_month", label: "This Month" },
                  { id: "last_month", label: "Last Month" },
                  { id: "last_7d", label: "7d" },
                  { id: "last_30d", label: "30d" },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyDatePreset(p.id)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 text-[11px] font-bold transition-colors cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <Button
            type="button"
            disabled={running || totalUploadedRows === 0}
            onClick={handleRunReconciliation}
            className="h-10 px-6 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl gap-2 shadow-sm cursor-pointer shrink-0"
          >
            {running ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
            <span>
              {running
                ? "Matching Statement Against Sales..."
                : `Run Auto-Reconciliation (${totalUploadedRows} rows)`}
            </span>
          </Button>
        </div>
      </div>

      {/* Empty State Workspace (fills screen cleanly before first report is run) */}
      {!report && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: 4-Pass Matching Engine Overview */}
          <div className="lg:col-span-7 bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <ShieldCheck size={16} className="text-indigo-600" />
                  How 4-Pass Automated Bookkeeping Works
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Every uploaded bank or gateway deposit is cross-checked against live TLS Sales Orders and Member Wallet Top-Ups (±3 day settlement window).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                {
                  badge: "Pass 1 · 100%",
                  tone: "border-emerald-200 bg-emerald-50/40 text-emerald-800",
                  title: "Exact Order # & Bill No. Match",
                  desc: "Instantly links deposits containing an Order ID (#2026...), Bill No., or Wallet reference.",
                },
                {
                  badge: "Pass 2 · 95%",
                  tone: "border-indigo-200 bg-indigo-50/40 text-indigo-800",
                  title: "Amount + Customer Name / Phone",
                  desc: "Matches exact THB deposits with customer names or phone digits from bank narratives.",
                },
                {
                  badge: "Pass 3 & 4 · Review",
                  tone: "border-amber-200 bg-amber-50/40 text-amber-800",
                  title: "Gateway MDR Fees & Duplicates",
                  desc: "Detects Beam/Card net-of-fee payouts (up to 4.5% MDR) and lets Accounting pick when multiple orders share the same amount.",
                },
                {
                  badge: "Exception Radar",
                  tone: "border-rose-200 bg-rose-50/40 text-rose-800",
                  title: "Unlocated Deposits & Missing Sales",
                  desc: "Highlights bank deposits that cannot be located in TLS AND electronic orders marked paid with no matching bank credit.",
                },
              ].map((card) => (
                <div
                  key={card.title}
                  className={`rounded-xl border p-3.5 space-y-1.5 ${card.tone}`}
                >
                  <span className="inline-block px-2 py-0.5 rounded-md bg-white/90 text-[10px] font-black uppercase tracking-wider">
                    {card.badge}
                  </span>
                  <div className="text-xs font-black text-slate-900">{card.title}</div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">{card.desc}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Right: Recent Archive + Quick Accounting Guide */}
          <div className="lg:col-span-5 bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <FileCheck2 size={16} className="text-emerald-600" />
                  Recent Saved Reconciliations
                </h2>
                <span className="text-[10.5px] font-bold text-slate-400">
                  {historyList.length} saved
                </span>
              </div>

              {historyList.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center space-y-2">
                  <Calendar size={22} className="mx-auto text-slate-300" />
                  <div className="text-xs font-bold text-slate-700">
                    No saved monthly reconciliations yet
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Upload your first Bank or Gateway CSV above — or click{" "}
                    <strong>&ldquo;Try Demo Statement&rdquo;</strong> to preview a full report right now.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {historyList.slice(0, 4).map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => {
                        setReport(h);
                        toast.success(`Loaded report (${h.dateFrom} to ${h.dateTo})`);
                      }}
                      className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 transition-all flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-black text-slate-900">
                          {h.dateFrom} → {h.dateTo}
                        </div>
                        <div className="text-[10.5px] text-slate-500 truncate">
                          ฿{h.summary.inflowTotal.toLocaleString()} · {h.sourceFiles.join(", ")}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 shrink-0">
                        {h.summary.matchRatePct}%
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-1.5">
              <div className="text-[11px] font-black text-slate-800 flex items-center gap-1.5">
                <HelpCircle size={13} className="text-indigo-600" />
                Bookkeeping Tip for Thai Banks
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Export your monthly statement as <strong>CSV</strong> from Bangkok Bank Bualuang iBanking / K-Biz / Beam Dashboard. You can upload both your <strong>Bank CSV</strong> and <strong>Gateway CSV</strong> together in one run, then export the finished Excel report with Thai UTF-8 support.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Active Reconciliation Results Dashboard */}
      {report && (
        <div className="space-y-4">
          {/* 4 Executive Summary Scorecards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-2xl border border-slate-200 border-t-4 border-t-indigo-500 p-4 shadow-2xs">
              <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                Bank &amp; Gateway Inflows
              </div>
              <div className="text-2xl font-black text-slate-900 mt-1.5">
                ฿{report.summary.inflowTotal.toLocaleString()}
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">
                {report.summary.inflowCount} deposits · {report.summary.outflowCount} outflows
                {report.summary.gatewayFeeTotal > 0
                  ? ` · ฿${report.summary.gatewayFeeTotal.toLocaleString()} fees`
                  : ""}
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-emerald-200 border-t-4 border-t-emerald-500 p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700">
                  Matched to Sales / Wallet
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800">
                  {report.summary.matchRatePct}%
                </span>
              </div>
              <div className="text-2xl font-black text-emerald-700 mt-1.5">
                ฿{report.summary.matchedAmount.toLocaleString()}
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">
                {report.summary.matchedCount} matched · {report.summary.needsReviewCount} to review
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-rose-200 border-t-4 border-t-rose-500 p-4 shadow-2xs">
              <div className="text-[10px] font-black uppercase tracking-wider text-rose-600">
                Unlocated Bank Deposits
              </div>
              <div className="text-2xl font-black text-rose-600 mt-1.5">
                ฿{report.summary.unlocatedAmount.toLocaleString()}
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">
                {report.summary.unlocatedCount} payment(s) could not be located in TLS
              </p>
            </div>

            <div className="bg-white rounded-2xl border border-amber-200 border-t-4 border-t-amber-500 p-4 shadow-2xs">
              <div className="text-[10px] font-black uppercase tracking-wider text-amber-700">
                Missing in Bank (System Sales)
              </div>
              <div className="text-2xl font-black text-amber-700 mt-1.5">
                ฿{report.summary.unmatchedSystemAmount.toLocaleString()}
              </div>
              <p className="text-[11px] text-slate-500 mt-1 font-medium">
                {report.summary.unmatchedSystemCount} electronic/transfer order(s) not in CSV
              </p>
            </div>
          </div>

          {/* Visual Reconciliation Health Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl px-5 py-3.5 shadow-2xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-black text-slate-800">
                Reconciliation Match Breakdown ({report.dateFrom} → {report.dateTo})
              </span>
              <div className="flex items-center gap-3 text-[11px] font-bold">
                <span className="flex items-center gap-1 text-emerald-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  Matched {matchedPctBar}%
                </span>
                <span className="flex items-center gap-1 text-amber-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                  Review {reviewPctBar}%
                </span>
                <span className="flex items-center gap-1 text-rose-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  Unlocated {unlocatedPctBar}%
                </span>
              </div>
            </div>
            <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden flex">
              {matchedPctBar > 0 && (
                <div className="bg-emerald-500 h-full transition-all" style={{ width: `${matchedPctBar}%` }} />
              )}
              {reviewPctBar > 0 && (
                <div className="bg-amber-400 h-full transition-all" style={{ width: `${reviewPctBar}%` }} />
              )}
              {unlocatedPctBar > 0 && (
                <div className="bg-rose-500 h-full transition-all" style={{ width: `${unlocatedPctBar}%` }} />
              )}
            </div>
          </div>

          {/* Filter Tabs + Export Actions + Data Table */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
            <div className="p-3.5 border-b border-slate-100 bg-slate-50/70 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: `All Inflows (${report.summary.inflowCount})` },
                    { id: "matched", label: `Matched (${report.summary.matchedCount})` },
                    { id: "needs_review", label: `Needs Review (${report.summary.needsReviewCount})` },
                    { id: "unlocated", label: `Unlocated (${report.summary.unlocatedCount})` },
                    {
                      id: "missing_bank",
                      label: `Missing in Bank (${report.summary.unmatchedSystemCount})`,
                    },
                    { id: "outflows", label: `Outflows (${report.summary.outflowCount})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveFilter(t.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      activeFilter === t.id
                        ? "bg-slate-900 text-white shadow-xs"
                        : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search amount, ref, order, customer..."
                    className="h-8 pl-8 text-xs w-56 bg-white"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleExportCsv}
                  className="h-8 px-3 rounded-xl text-xs font-bold gap-1.5 cursor-pointer"
                >
                  <Download size={13} />
                  <span>Export CSV</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handlePrintPdf}
                  className="h-8 px-3 rounded-xl text-xs font-bold gap-1.5 cursor-pointer"
                >
                  <Printer size={13} />
                  <span>Print / PDF</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={saving}
                  onClick={handleSaveReport}
                  className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold gap-1.5 cursor-pointer"
                >
                  {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                  <span>Save to History</span>
                </Button>
              </div>
            </div>

            {activeFilter === "missing_bank" ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-amber-50/70 border-b border-amber-200/70 text-[10.5px] font-black uppercase text-amber-900">
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Order / Wallet Ref</th>
                      <th className="px-4 py-2.5">Customer</th>
                      <th className="px-4 py-2.5">Branch</th>
                      <th className="px-4 py-2.5">Payment Channel</th>
                      <th className="px-4 py-2.5 text-right">Amount (฿)</th>
                      <th className="px-4 py-2.5">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredMissingSystem.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-emerald-700 font-bold">
                          ✓ All electronic/transfer system sales in this date range were accounted for!
                        </td>
                      </tr>
                    ) : (
                      filteredMissingSystem.map((u) => (
                        <tr key={`${u.kind}-${u.id}`} className="hover:bg-amber-50/30">
                          <td className="px-4 py-2.5 font-mono text-slate-600">{u.date}</td>
                          <td className="px-4 py-2.5 font-mono font-black text-slate-900">
                            {u.displayRef}
                          </td>
                          <td className="px-4 py-2.5 font-semibold text-slate-800">{u.customerName}</td>
                          <td className="px-4 py-2.5 text-slate-600">{u.branchName}</td>
                          <td className="px-4 py-2.5">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold text-[10.5px]">
                              {u.paymentChannel}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right font-black text-amber-800">
                            ฿{u.amount.toLocaleString()}
                          </td>
                          <td className="px-4 py-2.5">
                            {u.kind === "order" && onOpenJobById && (
                              <button
                                type="button"
                                onClick={() => onOpenJobById(u.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                              >
                                Inspect <ExternalLink size={11} />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-black uppercase text-slate-500">
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Date / Source</th>
                      <th className="px-4 py-2.5">Bank / Gateway Description</th>
                      <th className="px-4 py-2.5 text-right">Amount (฿)</th>
                      <th className="px-4 py-2.5">Matched Order / Wallet</th>
                      <th className="px-4 py-2.5">Bookkeeping Note / Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStatementRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                          No rows in this filter.
                        </td>
                      </tr>
                    ) : (
                      filteredStatementRows.map((r) => {
                        const jobId = r.matchedCandidate?.kind === "order" ? r.matchedCandidate.id : null;
                        const alreadyPaid =
                          (r.matchedCandidate?.isPaid && r.matchedCandidate?.isShopPaid) ||
                          (jobId ? reconciledJobIds[jobId] : false);

                        return (
                          <tr
                            key={r.rowId}
                            className={
                              r.matchStatus === "unlocated"
                                ? "bg-rose-50/30 hover:bg-rose-50/50"
                                : r.matchStatus === "needs_review"
                                ? "bg-amber-50/30 hover:bg-amber-50/50"
                                : "hover:bg-slate-50/70"
                            }
                          >
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              {r.matchStatus === "matched" && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                                  <CheckCircle2 size={11} /> Matched ({r.confidence}%)
                                </span>
                              )}
                              {r.matchStatus === "needs_review" && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black">
                                  <AlertTriangle size={11} /> Review ({r.confidence}%)
                                </span>
                              )}
                              {r.matchStatus === "unlocated" && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-black">
                                  <XCircle size={11} /> Unlocated
                                </span>
                              )}
                              {r.matchStatus === "debit_outflow" && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
                                  Outflow
                                </span>
                              )}
                            </td>

                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <div className="font-mono font-bold text-slate-800">{r.date}</div>
                              <div className="text-[10px] text-slate-400">
                                {r.time ? `${r.time} · ` : ""}
                                {r.sourceType === "bank_csv" ? "Bank" : "Gateway"}
                              </div>
                            </td>

                            <td className="px-4 py-2.5 max-w-[260px]">
                              <div className="font-semibold text-slate-800 truncate" title={r.description}>
                                {r.description}
                              </div>
                              <div className="text-[10.5px] text-slate-500 mt-0.5">{r.matchReason}</div>
                            </td>

                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              {r.credit > 0 ? (
                                <div className="font-black text-slate-900">
                                  +฿{r.credit.toLocaleString()}
                                </div>
                              ) : (
                                <div className="font-bold text-rose-600">
                                  -฿{r.debit.toLocaleString()}
                                </div>
                              )}
                              {r.fee && r.fee > 0 && (
                                <div className="text-[10px] text-slate-400">
                                  Fee ฿{r.fee.toFixed(2)}
                                </div>
                              )}
                            </td>

                            <td className="px-4 py-2.5 min-w-[200px]">
                              {r.matchedCandidate ? (
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1.5">
                                    {jobId && onOpenJobById ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenJobById(jobId)}
                                        className="font-mono font-black text-indigo-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        {r.matchedCandidate.displayRef}
                                        <ExternalLink size={10} />
                                      </button>
                                    ) : (
                                      <span className="font-mono font-black text-slate-900">
                                        {r.matchedCandidate.displayRef}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-600">
                                    {r.matchedCandidate.customerName} ·{" "}
                                    <span className="text-slate-500">{r.matchedCandidate.branchName}</span>
                                  </div>
                                  {r.matchStatus === "needs_review" && (
                                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleConfirmCandidate(r.rowId, r.matchedCandidate!.id)
                                        }
                                        className="px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <Check size={10} /> Confirm Match
                                      </button>
                                      {r.alternateCandidates?.slice(0, 2).map((alt) => (
                                        <button
                                          key={alt.id}
                                          type="button"
                                          onClick={() => handleConfirmCandidate(r.rowId, alt.id)}
                                          className="px-2 py-0.5 rounded-md bg-white border border-slate-300 hover:border-indigo-400 text-slate-700 text-[10px] font-bold cursor-pointer"
                                        >
                                          Pick {alt.displayRef}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[11px] text-rose-600 italic font-semibold">
                                  Cannot locate in TLS
                                </span>
                              )}
                            </td>

                            <td className="px-4 py-2.5 min-w-[200px]">
                              <div className="flex items-center gap-1.5">
                                <Input
                                  value={notesByRowId[r.rowId] ?? r.accountingNote ?? ""}
                                  onChange={(e) =>
                                    setNotesByRowId((prev) => ({
                                      ...prev,
                                      [r.rowId]: e.target.value,
                                    }))
                                  }
                                  placeholder="Add accounting note..."
                                  className="h-7 text-[11px] bg-white flex-1"
                                />
                                {jobId && r.matchStatus === "matched" && !alreadyPaid && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={reconcilingJobId === jobId}
                                    onClick={() => handleMarkOrderPaid(r)}
                                    className="h-7 px-2 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold rounded-lg shrink-0 cursor-pointer"
                                    title="Mark matched unpaid order as Paid & Reconciled"
                                  >
                                    {reconcilingJobId === jobId ? "..." : "Mark Paid"}
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
