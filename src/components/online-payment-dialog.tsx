"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  QrCode,
  Copy,
  ExternalLink,
  CheckCircle2,
  RefreshCw,
  CreditCard,
  Smartphone,
  ShieldCheck,
  AlertCircle,
  Check,
  Receipt,
  Building2,
} from "lucide-react";
import {
  createJobOnlinePaymentAction,
  createJobKBankPaymentAction,
  checkJobOnlinePaymentStatusAction,
  type CreateOnlinePaymentResult,
  type OnlinePaymentProvider,
} from "@/actions/online-payment";

interface OnlinePaymentDialogProps {
  isOpen: boolean;
  onClose: () => void;
  job: {
    id: string;
    billNo?: string | null;
    totalAmount?: number | null;
    customerName?: string | null;
    customerPhone?: string | null;
    isPaid?: boolean;
    paymentChannel?: string | null;
  } | null;
  customAmount?: number;
  defaultProvider?: OnlinePaymentProvider;
  onPaymentSuccess?: (paidInfo: {
    jobId: string;
    amount: number;
    channel: string;
  }) => void;
}

export function OnlinePaymentDialog({
  isOpen,
  onClose,
  job,
  customAmount,
  defaultProvider,
  onPaymentSuccess,
}: OnlinePaymentDialogProps) {
  const initialProvider: OnlinePaymentProvider =
    defaultProvider ||
    (job?.paymentChannel?.toLowerCase().includes("kbank") ? "kbank" : "beam");

  const [provider, setProvider] = useState<OnlinePaymentProvider>(initialProvider);
  const [loading, setLoading] = useState(false);
  const [paymentData, setPaymentData] = useState<CreateOnlinePaymentResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCopied, setIsCopied] = useState(false);
  const [isPaidSuccess, setIsPaidSuccess] = useState(false);
  const [paidDetails, setPaidDetails] = useState<{ amount: number; channel: string } | null>(null);
  const [isManualChecking, setIsManualChecking] = useState(false);

  const pollTimerRef = useRef<NodeJS.Timeout | null>(null);

  const amountToPay = customAmount !== undefined ? customAmount : (job?.totalAmount || 0);
  const isKBank = provider === "kbank";

  // Sync initial provider when job changes or dialog opens
  useEffect(() => {
    if (isOpen && job) {
      const nextProv: OnlinePaymentProvider =
        defaultProvider ||
        (job.paymentChannel?.toLowerCase().includes("kbank") ? "kbank" : "beam");
      setProvider(nextProv);
    }
  }, [isOpen, job?.id, job?.paymentChannel, defaultProvider]);

  const generateLinkForProvider = useCallback(
    async (targetProvider: OnlinePaymentProvider) => {
      if (!job) return;
      setLoading(true);
      setError(null);
      setPaymentData(null);

      try {
        const originUrl =
          typeof window !== "undefined" ? window.location.origin : undefined;
        const res =
          targetProvider === "kbank"
            ? await createJobKBankPaymentAction(job.id, amountToPay, originUrl)
            : await createJobOnlinePaymentAction(job.id, amountToPay);

        setLoading(false);
        if (res.isAlreadyPaid) {
          const chName =
            targetProvider === "kbank" ? "KBank Gateway" : "Beam Checkout";
          setIsPaidSuccess(true);
          setPaidDetails({
            amount: amountToPay,
            channel: chName,
          });
          if (onPaymentSuccess) {
            onPaymentSuccess({
              jobId: job.id,
              amount: amountToPay,
              channel: chName,
            });
          }
        } else if (res.success && (res.paymentUrl || res.qrCodeUrl)) {
          setPaymentData(res);
        } else {
          setError(
            res.error ||
              (targetProvider === "kbank"
                ? "ไม่สามารถสร้าง QR / ลิงก์ชำระเงินกับ Kasikorn Bank ได้"
                : "ไม่สามารถสร้างลิงก์ชำระเงินออนไลน์กับ Beam ได้")
          );
        }
      } catch (err: any) {
        setLoading(false);
        setError(
          err?.message ||
            (targetProvider === "kbank"
              ? "เกิดข้อผิดพลาดในการเชื่อมต่อระบบ K-Payment Gateway"
              : "เกิดข้อผิดพลาดในการเชื่อมต่อระบบ Beam API")
        );
      }
    },
    [job, amountToPay, onPaymentSuccess]
  );

  // Initialize payment link generation when dialog opens or provider tab switches
  useEffect(() => {
    if (!isOpen || !job) {
      setPaymentData(null);
      setError(null);
      setIsPaidSuccess(false);
      setPaidDetails(null);
      setIsManualChecking(false);
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      return;
    }

    if (job.isPaid) {
      setIsPaidSuccess(true);
      setPaidDetails({
        amount: amountToPay,
        channel:
          job.paymentChannel ||
          (provider === "kbank" ? "KBank Gateway" : "Beam Checkout"),
      });
      return;
    }

    generateLinkForProvider(provider);

    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [isOpen, job?.id, amountToPay, provider]);

  // Polling for payment status verification every 3 seconds (checks both Beam & KBank)
  useEffect(() => {
    if (!isOpen || !job || isPaidSuccess || (!paymentData?.paymentUrl && !paymentData?.qrCodeUrl)) {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      return;
    }

    const checkStatus = async () => {
      try {
        const res = await checkJobOnlinePaymentStatusAction(job.id);
        if (res.success && res.isPaid) {
          setIsPaidSuccess(true);
          const details = {
            amount: res.paidAmount || amountToPay,
            channel:
              res.paymentChannel ||
              (provider === "kbank" ? "KBank Gateway" : "Beam Checkout"),
          };
          setPaidDetails(details);
          toast.success("🎉 ได้รับยอดชำระเงินออนไลน์เรียบร้อยแล้ว!");
          if (onPaymentSuccess) {
            onPaymentSuccess({
              jobId: job.id,
              amount: details.amount,
              channel: details.channel,
            });
          }
          if (pollTimerRef.current) clearInterval(pollTimerRef.current);
        }
      } catch (e) {
        console.warn("[Online Payment Poller] Check status poll error:", e);
      }
    };

    pollTimerRef.current = setInterval(checkStatus, 3000);

    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [isOpen, job?.id, isPaidSuccess, paymentData, amountToPay, provider, onPaymentSuccess]);

  const handleManualCheck = async () => {
    if (!job || isPaidSuccess || isManualChecking) return;
    setIsManualChecking(true);
    try {
      const res = await checkJobOnlinePaymentStatusAction(job.id);
      if (res.success && res.isPaid) {
        setIsPaidSuccess(true);
        const details = {
          amount: res.paidAmount || amountToPay,
          channel:
            res.paymentChannel ||
            (provider === "kbank" ? "KBank Gateway" : "Beam Checkout"),
        };
        setPaidDetails(details);
        toast.success("🎉 ได้รับยอดชำระเงินออนไลน์เรียบร้อยแล้ว!");
        if (onPaymentSuccess) {
          onPaymentSuccess({
            jobId: job.id,
            amount: details.amount,
            channel: details.channel,
          });
        }
        if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      } else {
        toast.info(
          provider === "kbank"
            ? "ยังไม่พบยอดชำระเงินจาก K-Payment Gateway หรือลูกค้ากำลังดำเนินการ"
            : "ยังไม่พบยอดชำระเงินจาก Beam หรือลูกค้ากำลังดำเนินการ"
        );
      }
    } catch (e: any) {
      toast.error(e.message || "เกิดข้อผิดพลาดในการตรวจสอบสถานะ");
    } finally {
      setIsManualChecking(false);
    }
  };

  const handleCopyLink = () => {
    if (!paymentData?.paymentUrl) return;
    navigator.clipboard.writeText(paymentData.paymentUrl);
    setIsCopied(true);
    toast.success("คัดลอกลิงก์ชำระเงินเรียบร้อยแล้ว");
    setTimeout(() => setIsCopied(false), 2000);
  };

  const handleOpenLink = () => {
    if (paymentData?.paymentUrl) {
      window.open(paymentData.paymentUrl, "_blank");
    }
  };

  if (!isOpen || !job) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-[460px] p-0 overflow-hidden border border-slate-200 dark:border-slate-800 shadow-2xl rounded-2xl bg-white dark:bg-slate-900">
        
        {/* Header with Dynamic Beam / KBank Branding */}
        <div
          className={`text-white px-5 py-4 transition-colors ${
            isKBank
              ? "bg-gradient-to-r from-[#00A950] via-[#009245] to-[#007A37]"
              : "bg-gradient-to-r from-blue-700 via-indigo-700 to-indigo-800"
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-white/15 backdrop-blur-md flex items-center justify-center font-black text-sm tracking-wider text-white border border-white/25">
                {isKBank ? "K+" : "⚡"}
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-white flex items-center gap-1.5">
                  {isKBank ? "K-Payment Gateway (Kasikorn Bank)" : "Beam Online Checkout"}
                </DialogTitle>
                <DialogDescription className="text-xs text-white/85">
                  {isKBank
                    ? "KBank Thai QR PromptPay (KB000001778493) • 3D Secure Card"
                    : "รองรับ Thai QR PromptPay • Mobile Banking • บัตรเครดิต"}
                </DialogDescription>
              </div>
            </div>
            <Badge className="bg-white/20 text-white border border-white/30 text-[10px] font-bold px-2 py-0.5">
              {isKBank ? "KBank Spare" : "Primary"}
            </Badge>
          </div>

          {/* 1-Click Gateway Switcher Bar (Beam Primary <-> KBank Spare) */}
          {!isPaidSuccess && (
            <div className="mt-3.5 grid grid-cols-2 gap-1.5 bg-black/20 p-1 rounded-xl border border-white/15">
              <button
                type="button"
                onClick={() => setProvider("beam")}
                className={`py-1.5 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  !isKBank
                    ? "bg-white text-indigo-800 shadow-xs"
                    : "text-white/85 hover:text-white hover:bg-white/10"
                }`}
              >
                <span>⚡ Beam Checkout</span>
              </button>
              <button
                type="button"
                onClick={() => setProvider("kbank")}
                className={`py-1.5 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  isKBank
                    ? "bg-white text-[#008A40] shadow-xs"
                    : "text-white/85 hover:text-white hover:bg-white/10"
                }`}
              >
                <Building2 size={13} />
                <span>KBank (Spare)</span>
              </button>
            </div>
          )}
        </div>

        <div className="p-5 space-y-4">
          {/* Order Summary Info Card */}
          <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl p-3.5 border border-slate-100 dark:border-slate-700/60 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                ออเดอร์ #{job.billNo || job.id}
              </div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                {job.customerName || "ลูกค้าทั่วไป"}
                {job.customerPhone && (
                  <span className="text-slate-400 font-normal ml-1">({job.customerPhone})</span>
                )}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                ยอดที่ต้องชำระ
              </div>
              <div
                className={`text-xl font-black ${
                  isKBank
                    ? "text-[#009245] dark:text-emerald-400"
                    : "text-indigo-600 dark:text-indigo-400"
                }`}
              >
                ฿{amountToPay.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
            </div>
          </div>

          {/* SUCCESS STATE */}
          {isPaidSuccess ? (
            <div className="py-6 flex flex-col items-center justify-center text-center space-y-3 animate-in fade-in zoom-in-95 duration-200">
              <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950/50 text-emerald-600 flex items-center justify-center border-2 border-emerald-500 shadow-lg shadow-emerald-500/20">
                <CheckCircle2 size={36} className="animate-bounce" />
              </div>
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-slate-100">
                  ชำระเงินสำเร็จแล้ว!
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  ระบบได้บันทึกการชำระเงินและอัปเดตสถานะบิลเรียบร้อยแล้ว
                </p>
              </div>
              <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl px-4 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                ยอดชำระ: <b>฿{(paidDetails?.amount || amountToPay).toLocaleString()}</b> • ช่องทาง:{" "}
                <b>{paidDetails?.channel || (isKBank ? "KBank Gateway" : "Beam Checkout")}</b>
              </div>
              <div className="grid grid-cols-2 gap-2 w-full pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  className="w-full text-xs font-bold h-10 rounded-xl border-slate-300 hover:bg-slate-100"
                >
                  ปิดหน้าต่าง
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    if (onPaymentSuccess && job) {
                      onPaymentSuccess({
                        jobId: job.id,
                        amount: paidDetails?.amount || amountToPay,
                        channel:
                          paidDetails?.channel ||
                          (isKBank ? "KBank Gateway" : "Beam Checkout"),
                      });
                    }
                    onClose();
                  }}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold h-10 rounded-xl shadow-sm flex items-center justify-center gap-1.5 text-xs"
                >
                  <Receipt size={14} />
                  <span>ดู / พิมพ์ใบเสร็จ</span>
                </Button>
              </div>
            </div>
          ) : loading ? (
            /* LOADING STATE */
            <div className="py-12 flex flex-col items-center justify-center text-center space-y-3">
              <RefreshCw
                size={32}
                className={`animate-spin ${isKBank ? "text-[#00A950]" : "text-indigo-600"}`}
              />
              <div className="text-xs font-bold text-slate-600 dark:text-slate-300">
                {isKBank
                  ? "กำลังสร้าง Thai QR และลิงก์บัตรเครดิต 3DS กับ K-Payment Gateway..."
                  : "กำลังสร้างลิงก์ชำระเงินและ QR Code กับ Beam API..."}
              </div>
              <p className="text-[11px] text-slate-400">กรุณารอสักครู่</p>
            </div>
          ) : error ? (
            /* ERROR STATE (with 1-Click Failover button to the other gateway!) */
            <div className="py-6 flex flex-col items-center justify-center text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center">
                <AlertCircle size={28} />
              </div>
              <div className="text-sm font-bold text-rose-600">
                ไม่สามารถสร้างลิงก์ชำระเงินได้
              </div>
              <p className="text-xs text-slate-500 max-w-xs">{error}</p>
              <div className="flex items-center gap-2 pt-1">
                <Button
                  variant="outline"
                  onClick={() => generateLinkForProvider(provider)}
                  className="text-xs font-bold h-8"
                >
                  ลองใหม่อีกครั้ง
                </Button>
                {!isKBank && (
                  <Button
                    type="button"
                    onClick={() => setProvider("kbank")}
                    className="text-xs font-bold h-8 bg-[#00A950] hover:bg-[#008A40] text-white"
                  >
                    สลับไปใช้ KBank (Spare)
                  </Button>
                )}
              </div>
            </div>
          ) : (
            /* QR CODE DISPLAY STATE */
            <div className="space-y-4">
              {/* QR Code Container */}
              <div
                className={`flex flex-col items-center justify-center p-4 bg-white dark:bg-slate-950 border rounded-2xl shadow-inner relative group ${
                  isKBank
                    ? "border-emerald-200 dark:border-emerald-950"
                    : "border-indigo-100 dark:border-indigo-950"
                }`}
              >
                {isKBank && (
                  <div className="mb-2 px-3 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[#008A40] text-[10.5px] font-extrabold">
                    KBank Thai QR PromptPay • {paymentData?.accountName || "บจก. แดท ลอนดรี้ ช็อป"}
                  </div>
                )}

                {paymentData?.qrCodeUrl ? (
                  <div className="relative">
                    <img
                      src={paymentData.qrCodeUrl}
                      alt={isKBank ? "KBank Thai QR" : "Beam Payment QR"}
                      className="w-48 h-48 object-contain rounded-lg select-none"
                    />
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity bg-black/10 rounded-lg">
                      <span className="bg-slate-900/90 text-white text-[10px] font-bold px-2 py-1 rounded-md shadow">
                        {isKBank ? "สแกนจ่ายเข้า KBank ทันที" : "สแกนเพื่อจ่ายเงิน"}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="w-48 h-48 flex items-center justify-center text-slate-400">
                    <QrCode size={48} />
                  </div>
                )}

                <div className="text-center mt-2.5 space-y-1">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5">
                    <Smartphone
                      size={14}
                      className={isKBank ? "text-[#00A950]" : "text-indigo-600"}
                    />
                    {isKBank
                      ? "สแกน QR ด้วยแอปธนาคารใดก็ได้ (PromptPay เข้า KBank โดยตรง)"
                      : "สแกน QR ด้วยกล้องมือถือ หรือแอปธนาคาร"}
                  </div>
                  <div className="text-[10.5px] text-slate-500 flex items-center justify-center gap-1">
                    <CreditCard size={12} />
                    {isKBank
                      ? "หรือส่งลิงก์ด้านล่างให้ลูกค้าเลือกจ่ายผ่านบัตรเครดิต Visa/MasterCard (3D Secure)"
                      : "เลือกระบบ PromptPay, Mobile Banking หรือบัตรเครดิตได้ในหน้าชำระเงิน"}
                  </div>
                </div>
              </div>

              {/* Status Polling Live Indicator with Manual Check Button */}
              <div
                className={`flex items-center justify-between gap-2 py-1.5 px-3 rounded-lg border ${
                  isKBank
                    ? "bg-emerald-50/80 border-emerald-200"
                    : "bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-100 dark:border-indigo-900/50"
                }`}
              >
                <div
                  className={`flex items-center gap-2 text-[11px] font-semibold ${
                    isKBank ? "text-[#008A40]" : "text-indigo-700 dark:text-indigo-300"
                  }`}
                >
                  <RefreshCw
                    size={12}
                    className={`animate-spin ${isKBank ? "text-[#00A950]" : "text-indigo-600"}`}
                  />
                  <span>กำลังรอชำระเงิน (ตรวจจับอัตโนมัติ)</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isManualChecking}
                  onClick={handleManualCheck}
                  className={`h-6 text-[10.5px] px-2 font-bold rounded-md cursor-pointer ${
                    isKBank
                      ? "text-[#008A40] hover:text-emerald-950 hover:bg-emerald-100/70"
                      : "text-indigo-700 hover:text-indigo-900 hover:bg-indigo-100/60"
                  }`}
                >
                  {isManualChecking ? "กำลังตรวจสอบ..." : "ตรวจสอบทันที"}
                </Button>
              </div>

              {/* Visible Shareable Payment Link Box */}
              {paymentData?.paymentUrl && (
                <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">
                      {isKBank ? "ลิงก์หน้าชำระเงิน KBank (มือถือ / คอม)" : "ลิงก์ชำระเงิน Beam"}
                    </div>
                    <div className="text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 truncate">
                      {paymentData.paymentUrl}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="px-2 py-1 rounded-md bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-[10.5px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 shrink-0 cursor-pointer"
                  >
                    {isCopied ? "Copied ✓" : "Copy"}
                  </button>
                </div>
              )}

              {/* Action Buttons: Copy Link & Open in Browser */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCopyLink}
                  className="h-9 text-xs font-bold flex items-center justify-center gap-1.5 border-slate-300 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  {isCopied ? (
                    <>
                      <Check size={14} className="text-emerald-600" />
                      <span className="text-emerald-700">คัดลอกแล้ว</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} />
                      <span>คัดลอกลิงก์ (QR + บัตร)</span>
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  onClick={handleOpenLink}
                  className={`h-9 text-xs font-bold text-white flex items-center justify-center gap-1.5 rounded-xl shadow-sm cursor-pointer ${
                    isKBank
                      ? "bg-[#00A950] hover:bg-[#008A40]"
                      : "bg-indigo-600 hover:bg-indigo-700"
                  }`}
                >
                  <ExternalLink size={14} />
                  <span>{isKBank ? "เปิดหน้าจ่าย KBank" : "เปิดหน้าจ่ายเงิน"}</span>
                </Button>
              </div>
            </div>
          )}

          {/* Footer security note */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10px] text-slate-400">
            <span className="flex items-center gap-1">
              <ShieldCheck size={12} className="text-emerald-500" />
              {isKBank
                ? "Secured by KASIKORNBANK K-Payment Gateway"
                : "Secured by Beam Checkout Gateway"}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline font-medium cursor-pointer"
            >
              ปิด
            </button>
          </div>
        </div>

      </DialogContent>
    </Dialog>
  );
}
