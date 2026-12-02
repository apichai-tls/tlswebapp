"use client";

import React, { useEffect, useState, useCallback, useRef } from "react";
import { useCustomerAuth } from "@/providers/customer-auth-provider";
import { toast } from "sonner";
import {
  Wallet,
  Ticket,
  ArrowUpRight,
  ArrowDownLeft,
  Crown,
  Copy,
  Check,
  MessageCircle,
  RefreshCw,
  Calendar,
  Sparkles,
  PlusCircle,
  QrCode,
  Upload,
  Loader2,
  X,
  CheckCircle2,
  Gift,
} from "lucide-react";

const FALLBACK_PACKAGES = [
  {
    id: "pkg-3000",
    name: "Member Starter Package ฿3,000",
    nameEn: "Member Starter Package ฿3,000",
    paidAmount: 3000,
    bonusAmount: 300,
    totalCredit: 3300,
  },
  {
    id: "pkg-5000",
    name: "Silver Member Package ฿5,000",
    nameEn: "Silver Member Package ฿5,000",
    paidAmount: 5000,
    bonusAmount: 750,
    totalCredit: 5750,
  },
  {
    id: "pkg-10000",
    name: "VIP Gold Package ฿10,000",
    nameEn: "VIP Gold Package ฿10,000",
    paidAmount: 10000,
    bonusAmount: 2000,
    totalCredit: 12000,
  },
];

export default function PortalWalletPage() {
  const { customer, lang, portalFetch } = useCustomerAuth();
  const [walletData, setWalletData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"history" | "vouchers">("history");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // In-App Top-Up Modal State
  const [showTopUpModal, setShowTopUpModal] = useState(false);
  const [selectedPkgId, setSelectedPkgId] = useState<string>("");
  const [customTopUpAmount, setCustomTopUpAmount] = useState<string>("");
  const [slipImageUrl, setSlipImageUrl] = useState<string>("");
  const [uploadingSlip, setUploadingSlip] = useState(false);
  const [topUpNote, setTopUpNote] = useState("");
  const [submittingTopUp, setSubmittingTopUp] = useState(false);
  const slipInputRef = useRef<HTMLInputElement | null>(null);

  const loadWallet = useCallback(async () => {
    setLoading(true);
    try {
      const res = await portalFetch("/api/portal/wallet", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setWalletData(data);
        const pkgs =
          data?.packages?.length > 0 ? data.packages : FALLBACK_PACKAGES;
        if (!selectedPkgId && pkgs.length > 0) {
          setSelectedPkgId(pkgs[0].id);
        }
      }
    } catch (err) {
      console.error("Wallet fetch error:", err);
    } finally {
      setLoading(false);
    }
  }, [portalFetch, selectedPkgId]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("tab") === "vouchers") {
        setActiveTab("vouchers");
      }
      if (params.get("topup") === "1") {
        setShowTopUpModal(true);
      }
    }
    if (customer) {
      loadWallet();
    }
  }, [customer, loadWallet]);

  const copyVoucherCode = (code: string) => {
    navigator.clipboard.writeText(code).catch(() => {});
    setCopiedCode(code);
    toast.success(
      lang === "en" ? `Copied code: ${code}` : `คัดลอกรหัสคูปอง ${code} แล้ว`
    );
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const packages: Array<{
    id: string;
    name: string;
    nameEn: string;
    paidAmount: number;
    bonusAmount: number;
    totalCredit: number;
  }> =
    walletData?.packages && walletData.packages.length > 0
      ? walletData.packages
      : FALLBACK_PACKAGES;

  const activePackage = packages.find((p) => p.id === selectedPkgId) || null;
  const effectivePaidAmount =
    selectedPkgId === "custom"
      ? Number(customTopUpAmount || 0)
      : activePackage?.paidAmount || 0;
  const effectiveBonusAmount =
    selectedPkgId === "custom" ? 0 : activePackage?.bonusAmount || 0;
  const effectiveTotalCredit = effectivePaidAmount + effectiveBonusAmount;

  const handleUploadSlip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingSlip(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("subType", "slips");

      const res = await portalFetch("/api/portal/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (res.ok && data.url) {
        setSlipImageUrl(data.url);
        toast.success(
          lang === "en"
            ? "Payment slip attached!"
            : "แนบสลิปโอนเงินเรียบร้อยแล้ว"
        );
      } else {
        toast.error(data.error || "Could not upload slip");
      }
    } catch {
      toast.error("Failed to upload slip");
    } finally {
      setUploadingSlip(false);
      if (slipInputRef.current) slipInputRef.current.value = "";
    }
  };

  const handleSubmitTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (effectivePaidAmount <= 0) {
      toast.error(
        lang === "en"
          ? "Please select a package or enter a top-up amount"
          : "กรุณาเลือกแพ็กเกจหรือระบุจำนวนเงินที่ต้องการเติม"
      );
      return;
    }
    if (!slipImageUrl) {
      toast.error(
        lang === "en"
          ? "Please upload your PromptPay / bank transfer slip"
          : "กรุณาแนบรูปสลิปการโอนเงินเพื่อยืนยัน"
      );
      return;
    }

    setSubmittingTopUp(true);
    try {
      const res = await portalFetch("/api/portal/wallet", {
        method: "POST",
        body: JSON.stringify({
          packageId: selectedPkgId,
          packageName:
            selectedPkgId === "custom"
              ? `Custom Top-Up ฿${effectivePaidAmount.toLocaleString()}`
              : activePackage?.nameEn || activePackage?.name,
          paidAmount: effectivePaidAmount,
          bonusAmount: effectiveBonusAmount,
          slipImageUrl,
          note: topUpNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not submit top-up request");
        return;
      }

      setShowTopUpModal(false);
      setSlipImageUrl("");
      setTopUpNote("");
      await loadWallet();
      toast.success(
        lang === "en"
          ? "Top-Up request submitted! Our accounting team will verify your slip and credit your wallet."
          : "ส่งคำขอเติมเงินสำเร็จ! ทีมงานจะตรวจสอบสลิปและอนุมัติยอดเงินเข้ากระเป๋าของคุณ"
      );
    } catch {
      toast.error("Failed to submit top-up request");
    } finally {
      setSubmittingTopUp(false);
    }
  };

  const balance = Number(
    walletData?.wallet?.creditBalance ?? customer?.creditBalance ?? 0
  );
  const transactions: any[] = walletData?.transactions || [];
  const vouchers: any[] = walletData?.vouchers || [];

  const promptPayQrSrc =
    walletData?.wallet?.proformaQrUrl ||
    `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=10&data=${encodeURIComponent(
      `PromptPay:0614122245|TopUp:${customer?.phone || ""}|Amount:${effectivePaidAmount}`
    )}`;

  return (
    <div className="space-y-6">
      {/* Digital Member & Wallet Card in Brand Navy #222945 */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#181d33] via-[#222945] to-[#2e385e] text-white p-6 sm:p-7 shadow-xl shadow-[#222945]/20 border border-white/10">
        <div className="absolute -right-10 -bottom-10 w-52 h-52 rounded-full bg-amber-400/15 blur-2xl pointer-events-none" />
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-5">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-amber-300 text-xs font-bold mb-3">
              <Crown className="w-3.5 h-3.5 text-amber-400" />
              <span>
                {walletData?.wallet?.isVIP
                  ? "VIP Prepaid Member"
                  : `${
                      walletData?.wallet?.tier || customer?.tier || "Regular"
                    } Member`}
              </span>
            </div>

            <div className="text-xs text-slate-300 uppercase font-semibold tracking-wider">
              {lang === "en"
                ? "Available Credit Balance"
                : "ยอดเงินคงเหลือในกระเป๋า"}
            </div>
            <div className="text-3xl sm:text-4xl font-extrabold tracking-tight mt-1 text-white">
              ฿{balance.toLocaleString("en-US", { minimumFractionDigits: 2 })}
            </div>

            {walletData?.wallet?.memberExpiryDate && (
              <div className="text-xs text-slate-300 mt-2 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-amber-300" />
                <span>
                  {lang === "en" ? "Valid until " : "วันหมดอายุสมาชิก "}
                  {new Date(
                    walletData.wallet.memberExpiryDate
                  ).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadWallet}
              className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white transition-colors"
              title="Refresh Balance"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={() => setShowTopUpModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#222945] font-extrabold text-xs sm:text-sm shadow-lg transition-all"
            >
              <PlusCircle className="w-4 h-4" />
              <span>
                {lang === "en"
                  ? "Top Up via QR PromptPay"
                  : "เติมแพ็กเกจด้วย QR PromptPay"}
              </span>
            </button>

            <a
              href={`https://wa.me/66614122245?text=${encodeURIComponent(
                `Hi That Laundry Shop, I would like to top up my laundry wallet (${
                  customer?.name || ""
                } - ${customer?.phone || ""})`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white font-bold text-xs transition-all"
              title="Top Up via WhatsApp Concierge"
            >
              <MessageCircle className="w-4 h-4 text-emerald-400" />
              <span className="hidden sm:inline">WhatsApp</span>
            </a>
          </div>
        </div>
      </div>

      {/* Tabs: Wallet Ledger vs Vouchers */}
      <div className="flex bg-slate-200/70 p-1 rounded-2xl max-w-md">
        <button
          type="button"
          onClick={() => setActiveTab("history")}
          className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all ${
            activeTab === "history"
              ? "bg-[#222945] text-white shadow-xs"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <Wallet className={`w-4 h-4 ${activeTab === "history" ? "text-amber-300" : "text-[#222945]"}`} />
          <span>
            {lang === "en" ? "Credit History" : "ประวัติการใช้เงิน"} (
            {transactions.length})
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("vouchers")}
          className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all ${
            activeTab === "vouchers"
              ? "bg-[#222945] text-white shadow-xs"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          <Ticket className={`w-4 h-4 ${activeTab === "vouchers" ? "text-amber-300" : "text-amber-600"}`} />
          <span>
            {lang === "en" ? "My Vouchers" : "คูปองส่วนลด"} ({vouchers.length})
          </span>
        </button>
      </div>

      {/* TAB 1: TRANSACTION LEDGER */}
      {activeTab === "history" ? (
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xs overflow-hidden">
          {loading ? (
            <div className="p-8 space-y-3 animate-pulse">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : transactions.length === 0 ? (
            <div className="p-10 text-center">
              <Wallet className="w-10 h-10 text-slate-300 mx-auto mb-2.5" />
              <div className="font-bold text-slate-800 text-sm">
                {lang === "en"
                  ? "No wallet transactions yet"
                  : "ยังไม่มีประวัติรายการกระเป๋าเงิน"}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                {lang === "en"
                  ? "Top-ups and laundry bill deductions will appear here."
                  : "เมื่อคุณเติมเงินหรือตัดยอดค่าซักผ้า ประวัติจะแสดงที่นี่"}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {transactions.map((tx) => {
                const isCredit = tx.direction === "CREDIT";
                return (
                  <div
                    key={tx.id}
                    className="p-4 sm:px-5 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                  >
                    <div className="flex items-start gap-3.5">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                          isCredit
                            ? "bg-emerald-50 text-emerald-600"
                            : "bg-sky-50 text-sky-600"
                        }`}
                      >
                        {isCredit ? (
                          <ArrowDownLeft className="w-5 h-5" />
                        ) : (
                          <ArrowUpRight className="w-5 h-5" />
                        )}
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 text-sm">
                            {tx.packageName ||
                              (tx.type === "TOPUP"
                                ? lang === "en"
                                  ? "Wallet Top-Up"
                                  : "เติมเงินเข้ากระเป๋า"
                                : tx.type === "DEDUCT"
                                ? lang === "en"
                                  ? "Laundry Bill Payment"
                                  : "ชำระค่าซักรีด"
                                : tx.type === "REFUND"
                                ? lang === "en"
                                  ? "Credit Refund"
                                  : "คืนเงินเข้ากระเป๋า"
                                : tx.type)}
                          </span>
                          {tx.approvalStatus === "PENDING" && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold">
                              {lang === "en"
                                ? "Pending Slip Verification"
                                : "รอตรวจสอบสลิป"}
                            </span>
                          )}
                        </div>
                        {tx.reason && (
                          <p className="text-xs text-slate-500 mt-0.5">
                            {tx.reason}
                          </p>
                        )}
                        <div className="text-[11px] text-slate-400 mt-1">
                          {new Date(tx.createdAt).toLocaleDateString("en-GB", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div
                        className={`font-extrabold text-sm sm:text-base ${
                          isCredit ? "text-emerald-600" : "text-slate-900"
                        }`}
                      >
                        {isCredit ? "+" : "-"}฿
                        {Number(tx.amount || 0).toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                        })}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {lang === "en" ? "Bal: " : "คงเหลือ "}฿
                        {Number(tx.balanceAfter || 0).toLocaleString()}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* TAB 2: VOUCHERS & COUPONS */
        <div className="space-y-3">
          {vouchers.length === 0 ? (
            <div className="bg-white rounded-3xl border border-slate-200/90 p-10 text-center">
              <Sparkles className="w-10 h-10 text-amber-400 mx-auto mb-2.5" />
              <div className="font-bold text-slate-800 text-sm">
                {lang === "en" ? "No vouchers yet" : "ยังไม่มีคูปองส่วนลด"}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                {lang === "en"
                  ? "Special seasonal promotions and member vouchers will appear here."
                  : "คูปองส่วนลดพิเศษสำหรับสมาชิกจะแสดงที่หน้านี้"}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {vouchers.map((v) => {
                const isActive = v.status === "ACTIVE";
                return (
                  <div
                    key={v.id}
                    className={`rounded-2xl border p-4 sm:p-5 bg-white flex flex-col justify-between gap-3 ${
                      isActive
                        ? "border-amber-200 shadow-xs"
                        : "border-slate-200 opacity-60"
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-amber-50 text-amber-700 border border-amber-200">
                          {v.discountType === "PERCENTAGE"
                            ? `${v.discountValue}% OFF`
                            : v.discountType === "FREE_DELIVERY"
                            ? "FREE DELIVERY"
                            : `฿${v.discountValue} OFF`}
                        </span>
                        <span
                          className={`text-[10px] font-bold uppercase ${
                            isActive ? "text-emerald-600" : "text-slate-400"
                          }`}
                        >
                          {v.status}
                        </span>
                      </div>

                      <h3 className="font-extrabold text-slate-900 text-sm mt-2">
                        {v.name}
                      </h3>
                      {v.description && (
                        <p className="text-xs text-slate-500 mt-0.5">
                          {v.description}
                        </p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-dashed border-slate-200 flex items-center justify-between">
                      <div className="text-[11px] text-slate-400">
                        {v.expiryDate
                          ? `${lang === "en" ? "Exp: " : "หมดอายุ "}${new Date(
                              v.expiryDate
                            ).toLocaleDateString("en-GB", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}`
                          : lang === "en"
                          ? "No Expiry"
                          : "ไม่มีวันหมดอายุ"}
                      </div>

                      <button
                        type="button"
                        onClick={() => copyVoucherCode(v.code)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-mono text-xs font-bold transition-colors"
                      >
                        <span>{v.code}</span>
                        {copiedCode === v.code ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-slate-500" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* IN-APP TOP-UP REQUEST MODAL WITH QR PROMPTPAY & SLIP UPLOAD */}
      {showTopUpModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowTopUpModal(false)}
        >
          <form
            onSubmit={handleSubmitTopUp}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-5 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <Wallet className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-extrabold text-slate-900 text-base">
                    {lang === "en"
                      ? "Top Up Laundry Wallet"
                      : "เติมแพ็กเกจกระเป๋าเงินสมาชิก"}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {lang === "en"
                      ? "Choose a bonus package, scan PromptPay QR & attach your slip"
                      : "เลือกแพ็กเกจรับโบนัสเพิ่ม สแกน QR และแนบสลิปโอนเงิน"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTopUpModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 1. Select Package */}
            <div className="space-y-2">
              <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500">
                1.{" "}
                {lang === "en"
                  ? "Select Member Package"
                  : "เลือกแพ็กเกจเติมเงิน"}
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {packages.map((pkg) => {
                  const selected = selectedPkgId === pkg.id;
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => setSelectedPkgId(pkg.id)}
                      className={`p-3.5 rounded-2xl border text-left transition-all flex flex-col justify-between ${
                        selected
                          ? "border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-500/20"
                          : "border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-700 truncate">
                          {lang === "en" ? pkg.nameEn || pkg.name : pkg.name}
                        </span>
                        {selected && (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        )}
                      </div>
                      <div className="mt-2 flex items-baseline justify-between">
                        <span className="text-base font-extrabold text-slate-900">
                          ฿{pkg.paidAmount.toLocaleString()}
                        </span>
                        {pkg.bonusAmount > 0 && (
                          <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black">
                            <Gift className="w-3 h-3" />
                            +฿{pkg.bonusAmount.toLocaleString()} FREE
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setSelectedPkgId("custom")}
                  className={`p-3.5 rounded-2xl border text-left transition-all flex flex-col justify-between ${
                    selectedPkgId === "custom"
                      ? "border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-500/20"
                      : "border-slate-200 hover:border-slate-300"
                  }`}
                >
                  <div className="text-xs font-bold text-slate-700">
                    {lang === "en" ? "Custom Top-Up Amount" : "ระบุจำนวนเงินเอง"}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {lang === "en" ? "Enter any amount" : "กำหนดยอดเติมเงินตามต้องการ"}
                  </div>
                </button>
              </div>

              {selectedPkgId === "custom" && (
                <div className="pt-2">
                  <input
                    type="number"
                    min={100}
                    step={100}
                    value={customTopUpAmount}
                    onChange={(e) => setCustomTopUpAmount(e.target.value)}
                    placeholder={
                      lang === "en"
                        ? "Enter top-up amount in THB (e.g. 2000)"
                        : "ระบุยอดเงินที่ต้องการเติม (บาท)"
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold"
                    required
                  />
                </div>
              )}
            </div>

            {/* 2. Scan Thai QR PromptPay */}
            {effectivePaidAmount > 0 && (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="space-y-1.5 text-center sm:text-left">
                  <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-indigo-700">
                    <QrCode className="w-4 h-4" />
                    <span>
                      {lang === "en"
                        ? "2. Scan Thai QR PromptPay"
                        : "2. สแกน QR PromptPay เพื่อโอนเงิน"}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600">
                    {lang === "en" ? "Amount to transfer: " : "ยอดโอนชำระ: "}
                    <strong className="text-slate-900 text-sm">
                      ฿{effectivePaidAmount.toLocaleString()}
                    </strong>
                  </div>
                  {effectiveBonusAmount > 0 && (
                    <div className="text-xs font-bold text-emerald-700">
                      {lang === "en"
                        ? `You receive: ฿${effectiveTotalCredit.toLocaleString()} total credit!`
                        : `ได้รับเครดิตรวม: ฿${effectiveTotalCredit.toLocaleString()} (โบนัส +฿${effectiveBonusAmount.toLocaleString()})`}
                    </div>
                  )}
                  <div className="text-[11px] text-slate-400">
                    That Laundry Shop Co., Ltd.
                  </div>
                </div>

                <div className="w-28 h-28 rounded-2xl bg-white border border-slate-200 p-2 shrink-0 shadow-2xs">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={promptPayQrSrc}
                    alt="PromptPay QR"
                    className="w-full h-full object-contain"
                  />
                </div>
              </div>
            )}

            {/* 3. Upload Payment Slip */}
            <div className="space-y-2">
              <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500">
                3.{" "}
                {lang === "en"
                  ? "Attach Payment Transfer Slip *"
                  : "แนบสลิปการโอนเงิน *"}
              </label>

              <input
                ref={slipInputRef}
                type="file"
                accept="image/*"
                onChange={handleUploadSlip}
                className="hidden"
              />

              {slipImageUrl ? (
                <div className="p-3 rounded-2xl border border-emerald-200 bg-emerald-50/50 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={slipImageUrl}
                      alt="Transfer Slip"
                      className="w-14 h-14 rounded-xl object-cover border border-emerald-200 bg-white"
                    />
                    <div>
                      <div className="text-xs font-bold text-emerald-900 flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <span>
                          {lang === "en"
                            ? "Transfer Slip Attached"
                            : "แนบสลิปโอนเงินแล้ว"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => slipInputRef.current?.click()}
                        className="text-[11px] font-bold text-sky-600 hover:underline mt-0.5"
                      >
                        {lang === "en" ? "Change Image" : "เปลี่ยนรูปสลิป"}
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSlipImageUrl("")}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={uploadingSlip}
                  onClick={() => slipInputRef.current?.click()}
                  className="w-full py-4 px-4 rounded-2xl border-2 border-dashed border-slate-300 hover:border-emerald-500 bg-slate-50/70 hover:bg-emerald-50/30 flex flex-col items-center justify-center gap-1.5 transition-all"
                >
                  {uploadingSlip ? (
                    <Loader2 className="w-6 h-6 text-emerald-600 animate-spin" />
                  ) : (
                    <Upload className="w-6 h-6 text-emerald-600" />
                  )}
                  <span className="text-xs font-bold text-slate-800">
                    {lang === "en"
                      ? "Tap to Upload Payment Slip Image"
                      : "แตะเพื่อเลือกรูปสลิปการโอนเงิน"}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {lang === "en"
                      ? "Supports JPG / PNG from your banking app"
                      : "รองรับรูปสลิปจากแอปธนาคารทุกธนาคาร"}
                  </span>
                </button>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowTopUpModal(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                {lang === "en" ? "Cancel" : "ยกเลิก"}
              </button>
              <button
                type="submit"
                disabled={submittingTopUp || uploadingSlip || !slipImageUrl}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-2 disabled:opacity-50 shadow-md"
              >
                {submittingTopUp && (
                  <Loader2 className="w-4 h-4 animate-spin" />
                )}
                <span>
                  {lang === "en"
                    ? `Submit Top-Up (฿${effectivePaidAmount.toLocaleString()})`
                    : `ยืนยันแจ้งเติมเงิน (฿${effectivePaidAmount.toLocaleString()})`}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
