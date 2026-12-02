"use client";

import React, { useEffect, useState, useRef, useCallback } from "react";
import { useParams, useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  CreditCard,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  AlertCircle,
  Download,
} from "lucide-react";

interface KBankCheckoutSession {
  success: boolean;
  isPaid: boolean;
  jobId: string;
  billNo: string;
  proformaNumber?: string | null;
  customerName: string;
  amount: number;
  qrCodeUrl?: string | null;
  orderId?: string | null;
  accountName?: string;
  publicKey?: string;
  uiScriptUrl?: string;
  cardMid?: string;
  thaiQrMid?: string;
  merchantName?: string;
  paymentChannel?: string;
  error?: string;
}

export default function KBankHostedCheckoutPage() {
  const params = useParams<{ jobId: string }>();
  const searchParams = useSearchParams();
  const jobId = decodeURIComponent(String(params?.jobId || ""));
  const urlError = searchParams?.get("error");
  const urlStatus = searchParams?.get("status");

  const [session, setSession] = useState<KBankCheckoutSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"qr" | "card">("qr");
  const [isChecking, setIsChecking] = useState(false);
  const cardFormContainerRef = useRef<HTMLFormElement | null>(null);

  const fetchSession = useCallback(
    async (refreshQr = false) => {
      if (!jobId) return;
      try {
        if (refreshQr) setIsChecking(true);
        const res = await fetch(
          `/api/pay/kbank/${encodeURIComponent(jobId)}${refreshQr ? "?refreshQr=1" : ""}`,
          { cache: "no-store" }
        );
        const data: KBankCheckoutSession = await res.json();
        setSession(data);
      } catch (err: any) {
        setSession({
          success: false,
          isPaid: false,
          jobId,
          billNo: jobId,
          customerName: "",
          amount: 0,
          error: err?.message || "Failed to load payment details",
        });
      } finally {
        setLoading(false);
        setIsChecking(false);
      }
    },
    [jobId]
  );

  useEffect(() => {
    fetchSession(false);
  }, [fetchSession]);

  // Poll every 3.5 seconds until paid
  useEffect(() => {
    if (!session || session.isPaid || !session.success) return;
    const timer = setInterval(() => {
      fetchSession(false);
    }, 3500);
    return () => clearInterval(timer);
  }, [session, fetchSession]);

  // Mount K-Payment Gateway official 3D Secure Card Script (`kpayment.min.js`) when on Card tab
  useEffect(() => {
    if (
      activeTab !== "card" ||
      !session ||
      session.isPaid ||
      !session.publicKey ||
      !session.amount ||
      !cardFormContainerRef.current
    ) {
      return;
    }

    const formEl = cardFormContainerRef.current;
    // Remove previous KPayment script/button instances before re-mounting
    const oldScripts = formEl.querySelectorAll("script, .pay-button");
    oldScripts.forEach((n) => n.remove());
    const oldContainers = document.querySelectorAll(".payment-container[_kpayment]");
    oldContainers.forEach((n) => n.remove());

    const script = document.createElement("script");
    script.type = "text/javascript";
    script.src =
      session.uiScriptUrl ||
      "https://kpaymentgateway.kasikornbank.com/ui/v2/kpayment.min.js";
    script.setAttribute("data-apikey", session.publicKey);
    script.setAttribute("data-amount", session.amount.toFixed(2));
    script.setAttribute("data-currency", "THB");
    script.setAttribute("data-payment-methods", "card");
    script.setAttribute("data-name", session.merchantName || "THAT LAUNDRY SHOP");
    if (session.cardMid) {
      script.setAttribute("data-mid", session.cardMid);
    }

    formEl.appendChild(script);
  }, [activeTab, session?.publicKey, session?.amount, session?.cardMid, session?.isPaid, session?.uiScriptUrl, session?.merchantName]);

  const handleDownloadQr = () => {
    if (!session?.qrCodeUrl) return;
    const a = document.createElement("a");
    a.href = session.qrCodeUrl;
    a.download = `KBank-ThaiQR-${session.billNo || session.jobId}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
        {/* Kasikorn Bank K-Payment Gateway Header */}
        <div className="bg-gradient-to-r from-[#00A950] via-[#009245] to-[#007A37] text-white px-6 py-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/15 backdrop-blur-md flex items-center justify-center font-black text-lg border border-white/25 shadow-sm">
                K+
              </div>
              <div>
                <h1 className="text-base font-black tracking-tight text-white">
                  K-Payment Gateway
                </h1>
                <p className="text-xs text-emerald-100 font-medium">
                  KASIKORNBANK • THAT LAUNDRY SHOP
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-white/15 border border-white/25 text-[10px] font-bold uppercase tracking-wider">
              3D Secure / Thai QR
            </span>
          </div>
        </div>

        <div className="p-6 space-y-5">
          {/* Order Summary */}
          <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/80 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Order Reference
              </div>
              <div className="text-sm font-black text-slate-900 mt-0.5">
                #{session?.billNo || jobId}
              </div>
              {session?.customerName && (
                <div className="text-xs font-medium text-slate-500 mt-0.5">
                  {session.customerName}
                </div>
              )}
            </div>
            <div className="text-right">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Total Amount
              </div>
              <div className="text-2xl font-black text-[#009245]">
                ฿
                {(session?.amount || 0).toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </div>
            </div>
          </div>

          {urlError && !session?.isPaid && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2.5 text-xs text-rose-700">
              <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
              <div>
                <div className="font-bold">Payment could not be completed</div>
                <div className="text-[11px] mt-0.5">{urlError}</div>
              </div>
            </div>
          )}

          {loading ? (
            <div className="py-14 flex flex-col items-center justify-center text-center space-y-3">
              <RefreshCw size={32} className="animate-spin text-[#00A950]" />
              <div className="text-xs font-bold text-slate-600">
                Connecting to Kasikorn Bank K-Payment Gateway...
              </div>
            </div>
          ) : session?.isPaid || urlStatus === "paid" ? (
            <div className="py-8 flex flex-col items-center justify-center text-center space-y-3">
              <div className="w-16 h-16 rounded-full bg-emerald-100 text-[#00A950] flex items-center justify-center border-2 border-[#00A950] shadow-lg">
                <CheckCircle2 size={36} />
              </div>
              <div>
                <h2 className="text-lg font-black text-slate-900">
                  Payment Successful!
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  ชำระเงินเรียบร้อยแล้ว ขอบคุณที่ใช้บริการ That Laundry Shop
                </p>
              </div>
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 text-xs font-semibold text-emerald-900">
                Amount Paid: <b>฿{(session?.amount || 0).toLocaleString()}</b> •{" "}
                <b>{session?.paymentChannel || "K-Payment Gateway"}</b>
              </div>
            </div>
          ) : !session?.success ? (
            <div className="py-8 flex flex-col items-center justify-center text-center space-y-3">
              <AlertCircle size={32} className="text-rose-500" />
              <div className="text-sm font-bold text-rose-600">
                {session?.error || "Unable to initialize KBank payment"}
              </div>
            </div>
          ) : (
            <>
              {/* Method Switcher: Thai QR PromptPay vs Credit/Debit Card */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setActiveTab("qr")}
                  className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    activeTab === "qr"
                      ? "bg-white text-[#008A40] shadow-sm border border-emerald-200"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <QrCode size={15} />
                  <span>Thai QR PromptPay</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("card")}
                  className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    activeTab === "card"
                      ? "bg-white text-[#008A40] shadow-sm border border-emerald-200"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <CreditCard size={15} />
                  <span>Credit / Debit Card</span>
                </button>
              </div>

              {activeTab === "qr" ? (
                <div className="space-y-4">
                  <div className="flex flex-col items-center justify-center p-5 bg-white border-2 border-emerald-100 rounded-2xl shadow-inner">
                    <div className="w-full bg-[#1A3C6E] text-white text-center py-1.5 rounded-t-xl text-[11px] font-extrabold tracking-wide uppercase">
                      THAI QR PAYMENT • PROMPTPAY
                    </div>
                    {session.qrCodeUrl ? (
                      <div className="p-3 bg-white border-x border-b border-slate-200 rounded-b-xl flex flex-col items-center">
                        <img
                          src={session.qrCodeUrl}
                          alt="KBank Thai QR PromptPay"
                          className="w-56 h-56 object-contain"
                        />
                        <div className="text-[11px] font-bold text-slate-700 mt-1">
                          {session.accountName || "บจก. แดท ลอนดรี้ ช็อป"}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          Biller ID / Merchant: {session.thaiQrMid || "KB000001778493"}
                        </div>
                      </div>
                    ) : (
                      <div className="w-56 h-56 flex items-center justify-center text-slate-400">
                        <QrCode size={48} />
                      </div>
                    )}

                    <div className="mt-3 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleDownloadQr}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                      >
                        <Download size={13} />
                        <span>Save QR Image</span>
                      </button>
                      <button
                        type="button"
                        disabled={isChecking}
                        onClick={() => fetchSession(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[#008A40] text-xs font-bold transition-colors cursor-pointer"
                      >
                        <RefreshCw size={13} className={isChecking ? "animate-spin" : ""} />
                        <span>Refresh QR</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between py-2 px-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200/80">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                      <RefreshCw size={13} className="animate-spin text-[#00A950]" />
                      <span>Waiting for payment (Auto-detecting)...</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => fetchSession(false)}
                      className="text-xs font-bold text-[#008A40] underline cursor-pointer"
                    >
                      Check Now
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-5 rounded-2xl border-2 border-emerald-100 bg-slate-50/60 flex flex-col items-center text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-[#008A40] flex items-center justify-center">
                      <CreditCard size={24} />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-slate-900">
                        Pay with Credit / Debit Card (3D Secure)
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">
                        Supports Visa, MasterCard, and JCB via Kasikorn Bank 3D Secure
                        (MID: {session.cardMid || "401012100955001"})
                      </p>
                    </div>

                    {/* Official K-Payment Gateway Embedded Form */}
                    <form
                      ref={cardFormContainerRef}
                      method="POST"
                      action={`/api/v1/external/payments/kbank-webhook?jobId=${encodeURIComponent(
                        session.jobId
                      )}`}
                      className="w-full flex flex-col items-center justify-center pt-2"
                    >
                      <input type="hidden" name="jobId" value={session.jobId} />
                    </form>

                    <button
                      type="button"
                      onClick={() => {
                        const w = window as any;
                        if (w.KPayment && typeof w.KPayment.show === "function") {
                          w.KPayment.show();
                        }
                      }}
                      className="w-full py-3 px-4 rounded-xl bg-[#00A950] hover:bg-[#008A40] text-white font-black text-sm shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <CreditCard size={16} />
                      <span>
                        Enter Card Details (฿
                        {session.amount.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                        })}
                        )
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          <div className="pt-2 border-t border-slate-100 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
            <ShieldCheck size={14} className="text-[#00A950]" />
            <span>Secured by KASIKORNBANK K-Payment Gateway</span>
          </div>
        </div>
      </div>
    </div>
  );
}
