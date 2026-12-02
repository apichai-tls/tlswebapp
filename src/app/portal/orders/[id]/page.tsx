"use client";

import React, { useEffect, useState, useCallback, use, useRef } from "react";
import Link from "next/link";
import { useCustomerAuth } from "@/providers/customer-auth-provider";
import { toast } from "sonner";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Truck,
  Sparkles,
  FileText,
  Printer,
  Camera,
  MapPin,
  MessageCircle,
  ExternalLink,
  X,
  Receipt,
  ShieldCheck,
  PackageCheck,
  Calendar,
  Ban,
  QrCode,
  Wallet,
  Upload,
  Loader2,
  Bell,
  PhoneCall,
  Navigation,
} from "lucide-react";

const TIME_SLOTS = [
  "09:00 - 12:00",
  "13:00 - 16:00",
  "16:00 - 19:00",
];

const TIMELINE_STEPS = [
  {
    step: 1,
    titleEn: "Pickup Scheduled",
    titleTh: "นัดหมายรับผ้าแล้ว",
    descEn: "Pickup request confirmed with our rider team",
    descTh: "ยืนยันเวลานัดรับผ้ากับทีมไรเดอร์แล้ว",
    icon: Clock,
  },
  {
    step: 2,
    titleEn: "Picked Up by Rider",
    titleTh: "ไรเดอร์รับผ้าแล้ว",
    descEn: "Laundry bag collected and in transit to hub",
    descTh: "รับถุงผ้าจากคอนโดของคุณและกำลังนำเข้าศูนย์ซักรีด",
    icon: Truck,
  },
  {
    step: 3,
    titleEn: "Cleaning & Care in Progress",
    titleTh: "กำลังซัก อบ รีด",
    descEn: "Garments sorted and professionally cleaned",
    descTh: "คัดแยกและทำความสะอาดตามมาตรฐานวิชาชีพ",
    icon: Sparkles,
  },
  {
    step: 4,
    titleEn: "Quality Checked & Billed",
    titleTh: "ตรวจเช็คคุณภาพ & สรุปบิล",
    descEn: "Inspection complete, itemized bill generated",
    descTh: "ตรวจสอบความเรียบร้อยและออกใบแจ้งหนี้แล้ว",
    icon: FileText,
  },
  {
    step: 5,
    titleEn: "Out for Delivery",
    titleTh: "กำลังนำส่งคืน",
    descEn: "Fresh laundry is on the way back to you",
    descTh: "ไรเดอร์กำลังนำผ้าสะอาดไปส่งคืนที่คอนโด",
    icon: Truck,
  },
  {
    step: 6,
    titleEn: "Delivered",
    titleTh: "จัดส่งสำเร็จ",
    descEn: "Handed over or left safely with juristic office",
    descTh: "ส่งมอบผ้าสะอาดหรือฝากไว้ที่นิติบุคคลเรียบร้อยแล้ว",
    icon: PackageCheck,
  },
];

export default function PortalOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { customer, lang, portalFetch, refreshCustomer } = useCustomerAuth();
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [showDigitalReceipt, setShowDigitalReceipt] = useState(false);

  // Reschedule & Cancel Modals
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [newDate, setNewDate] = useState("");
  const [newTimeSlot, setNewTimeSlot] = useState(TIME_SLOTS[0]);
  const [rescheduleNote, setRescheduleNote] = useState("");
  const [rescheduling, setRescheduling] = useState(false);

  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  // Payment & Slip Upload State
  const [payingWithWallet, setPayingWithWallet] = useState(false);
  const [uploadingSlip, setUploadingSlip] = useState(false);
  const slipFileInputRef = useRef<HTMLInputElement | null>(null);

  // Push Notification Toggle
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const prevStepRef = useRef<number | null>(null);

  const loadOrder = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await portalFetch(`/api/portal/orders/${id}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const data = await res.json();
          const nextOrder = data.order;
          setOrder(nextOrder);

          if (nextOrder?.scheduledAt && !newDate) {
            setNewDate(
              new Date(nextOrder.scheduledAt).toISOString().slice(0, 10)
            );
          }

          // Fire browser push notification if order step advanced while tracking live
          const nextStep = nextOrder?.tracking?.currentStep || 1;
          if (
            prevStepRef.current !== null &&
            nextStep !== prevStepRef.current
          ) {
            const label =
              lang === "en"
                ? nextOrder.tracking.stageLabelEn
                : nextOrder.tracking.stageLabelTh;
            toast.success(
              lang === "en"
                ? `Order ${nextOrder.billNo} updated: ${label}`
                : `อัปเดตสถานะบิล ${nextOrder.billNo}: ${label}`
            );
            if (
              typeof window !== "undefined" &&
              "Notification" in window &&
              Notification.permission === "granted"
            ) {
              try {
                new Notification(`That Laundry Shop • ${nextOrder.billNo}`, {
                  body: label,
                  icon: "/icon-192.png",
                });
              } catch {}
            }
          }
          prevStepRef.current = nextStep;
        }
      } catch (err) {
        console.error("Order detail fetch error:", err);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [id, portalFetch, lang, newDate]
  );

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  // Live poll every 15 seconds while order is active
  useEffect(() => {
    if (!order?.isActive) return;
    const timer = setInterval(() => {
      loadOrder(true);
    }, 15000);
    return () => clearInterval(timer);
  }, [order?.isActive, loadOrder]);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      setPushSubscribed(true);
    }
  }, []);

  const handleEnablePushNotifications = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      toast.info(
        lang === "en"
          ? "Live in-app status alerts are enabled!"
          : "เปิดการแจ้งเตือนสถานะเรียลไทม์ในแอปแล้ว!"
      );
      setPushSubscribed(true);
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm === "granted") {
        setPushSubscribed(true);
        toast.success(
          lang === "en"
            ? "Push notifications enabled for this order!"
            : "เปิดรับการแจ้งเตือนสถานะผ้าเรียบร้อยแล้ว!"
        );
        try {
          new Notification("That Laundry Shop", {
            body:
              lang === "en"
                ? `You'll be notified as order ${order?.billNo} progresses.`
                : `ระบบจะแจ้งเตือนคุณเมื่อสถานะบิล ${order?.billNo} เปลี่ยนแปลง`,
            icon: "/icon-192.png",
          });
        } catch {}
      } else {
        setPushSubscribed(true);
        toast.info(
          lang === "en"
            ? "In-app live status alerts enabled!"
            : "เปิดการแจ้งเตือนสถานะในหน้าจอแล้ว"
        );
      }
    } catch {
      setPushSubscribed(true);
    }
  };

  const handleRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDate) return;
    setRescheduling(true);
    try {
      const res = await portalFetch(`/api/portal/orders/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "reschedule",
          scheduledDate: newDate,
          timeSlot: newTimeSlot,
          note: rescheduleNote,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not reschedule pickup");
        return;
      }
      setOrder((prev: any) => ({ ...prev, ...data.order }));
      setShowRescheduleModal(false);
      toast.success(
        lang === "en"
          ? "Pickup rescheduled! Our rider team has been updated."
          : "เลื่อนเวลานัดรับผ้าเรียบร้อยแล้ว!"
      );
    } catch {
      toast.error("Failed to reschedule pickup");
    } finally {
      setRescheduling(false);
    }
  };

  const handleCancelOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setCancelling(true);
    try {
      const res = await portalFetch(`/api/portal/orders/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "cancel",
          reason: cancelReason || "Cancelled by customer",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not cancel order");
        return;
      }
      setOrder((prev: any) => ({ ...prev, ...data.order }));
      setShowCancelModal(false);
      toast.success(
        lang === "en"
          ? "Pickup order has been cancelled."
          : "ยกเลิกรายการนัดรับผ้าเรียบร้อยแล้ว"
      );
    } catch {
      toast.error("Failed to cancel order");
    } finally {
      setCancelling(false);
    }
  };

  const handlePayWithWallet = async () => {
    if (!order || order.isPaid) return;
    setPayingWithWallet(true);
    try {
      const res = await portalFetch(`/api/portal/orders/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "pay_with_wallet",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not pay with wallet");
        return;
      }
      setOrder((prev: any) => ({ ...prev, ...data.order }));
      await refreshCustomer();
      toast.success(
        lang === "en"
          ? "Order paid using your Wallet Credit!"
          : "ชำระค่าซักผ้าด้วยเงินในกระเป๋าสำเร็จแล้ว!"
      );
    } catch {
      toast.error("Wallet payment failed");
    } finally {
      setPayingWithWallet(false);
    }
  };

  const handleSlipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingSlip(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("subType", "slips");

      const uploadRes = await portalFetch("/api/portal/upload", {
        method: "POST",
        body: formData,
      });
      const uploadData = await uploadRes.json();
      if (!uploadRes.ok || !uploadData.url) {
        toast.error(uploadData.error || "Could not upload slip image");
        return;
      }

      const patchRes = await portalFetch(`/api/portal/orders/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "submit_payment_slip",
          slipImageUrl: uploadData.url,
        }),
      });
      const patchData = await patchRes.json();
      if (!patchRes.ok) {
        toast.error(patchData.error || "Could not attach payment slip");
        return;
      }

      setOrder((prev: any) => ({ ...prev, ...patchData.order }));
      toast.success(
        lang === "en"
          ? "Payment slip uploaded! Our cashier will verify it shortly."
          : "แนบสลิปโอนเงินเรียบร้อยแล้ว! พนักงานจะตรวจสอบและออกใบเสร็จให้ครับ"
      );
    } catch {
      toast.error("Failed to upload payment slip");
    } finally {
      setUploadingSlip(false);
      if (slipFileInputRef.current) slipFileInputRef.current.value = "";
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-10 w-36 rounded-xl bg-slate-200/70" />
        <div className="h-64 rounded-3xl bg-slate-200/70" />
        <div className="h-56 rounded-3xl bg-slate-200/70" />
      </div>
    );
  }

  if (!order) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center">
        <p className="font-bold text-slate-800">
          {lang === "en" ? "Order not found" : "ไม่พบข้อมูลรายการซักผ้า"}
        </p>
        <Link
          href="/portal/orders"
          className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-sky-600 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{lang === "en" ? "Back to Orders" : "กลับไปหน้ารายการซัก"}</span>
        </Link>
      </div>
    );
  }

  const currentStep = order.tracking?.currentStep || 1;
  const isCancelled = order.tracking?.stageKey === "cancelled";
  const canModifyPickup = currentStep === 1 && !isCancelled;
  const walletBalance = Number(customer?.creditBalance || 0);
  const canPayWithWallet =
    !order.isPaid && order.totalAmount > 0 && walletBalance >= order.totalAmount;

  const allPhotos: { label: string; url: string }[] = [
    ...(order.bagImageUrls || []).map((url: string, i: number) => ({
      label: lang === "en" ? `Laundry Bag #${i + 1}` : `ถุงผ้า #${i + 1}`,
      url,
    })),
    ...(order.pickupProofUrls || []).map((url: string, i: number) => ({
      label: lang === "en" ? `Pickup Proof #${i + 1}` : `หลักฐานรับผ้า #${i + 1}`,
      url,
    })),
    ...(order.deliveryProofUrls || []).map((url: string, i: number) => ({
      label:
        lang === "en" ? `Delivery Proof #${i + 1}` : `หลักฐานส่งคืน #${i + 1}`,
      url,
    })),
    ...(order.paymentSlipUrls || []).map((url: string, i: number) => ({
      label:
        lang === "en" ? `Payment Slip #${i + 1}` : `สลิปชำระเงิน #${i + 1}`,
      url,
    })),
  ];

  const billDocs: { type: "proforma" | "receipt"; label: string; url: string }[] = [
    ...(order.receiptUrls || []).map((url: string) => ({
      type: "receipt" as const,
      label: lang === "en" ? "Official Receipt" : "ใบเสร็จรับเงิน",
      url,
    })),
    ...(order.proformaUrls || []).map((url: string) => ({
      type: "proforma" as const,
      label: lang === "en" ? "Proforma Invoice" : "ใบแจ้งหนี้ (Proforma)",
      url,
    })),
  ];

  // Coordinates for Live Rider & Location Map
  const mapLat =
    order.assignedRider?.currentLat ||
    order.pickupLat ||
    order.branchLat ||
    13.736717;
  const mapLng =
    order.assignedRider?.currentLng ||
    order.pickupLng ||
    order.branchLng ||
    100.563186;

  // Dynamic PromptPay QR image (uses branch QR or generates a clean QR code for payment reference)
  const promptPayQrSrc =
    order.proformaQrUrl ||
    `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=10&data=${encodeURIComponent(
      `PromptPay:0614122245|Order:${order.billNo}|Amount:${order.totalAmount || 0}`
    )}`;

  return (
    <div className="space-y-6">
      {/* Top Back Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/portal/orders"
          className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 hover:text-slate-900 bg-white px-3.5 py-2 rounded-xl border border-slate-200 shadow-2xs"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{lang === "en" ? "Back to Orders" : "กลับหน้ารายการซัก"}</span>
        </Link>

        <div className="flex items-center gap-2">
          {order.isActive && (
            <button
              type="button"
              onClick={handleEnablePushNotifications}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${
                pushSubscribed
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              <span>
                {pushSubscribed
                  ? lang === "en"
                    ? "Alerts Active"
                    : "เปิดแจ้งเตือนแล้ว"
                  : lang === "en"
                  ? "Notify Me"
                  : "แจ้งเตือนสถานะ"}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowDigitalReceipt(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 text-xs font-bold transition-colors"
          >
            <Receipt className="w-4 h-4" />
            <span>
              {order.isPaid
                ? lang === "en"
                  ? "Digital Receipt"
                  : "ดูใบเสร็จดิจิทัล"
                : lang === "en"
                ? "Digital Bill Summary"
                : "ดูสรุปยอดบิล"}
            </span>
          </button>
        </div>
      </div>

      {/* Order Header Card */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
                {order.billNo}
              </h1>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold ${
                  isCancelled
                    ? "bg-rose-50 text-rose-700 border border-rose-200"
                    : order.isPaid
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "bg-amber-50 text-amber-700 border border-amber-200"
                }`}
              >
                {isCancelled
                  ? lang === "en"
                    ? "CANCELLED"
                    : "ยกเลิกแล้ว"
                  : order.isPaid
                  ? lang === "en"
                    ? "PAID"
                    : "ชำระเงินแล้ว"
                  : order.totalAmount > 0
                  ? lang === "en"
                    ? "AWAITING PAYMENT"
                    : "รอชำระเงิน"
                  : lang === "en"
                  ? "IN INSPECTION"
                  : "กำลังตรวจเช็ครายการ"}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {lang === "en" ? "Scheduled Pickup: " : "เวลานัดรับผ้า: "}
              <strong className="text-slate-700">
                {new Date(order.scheduledAt).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}
              </strong>
            </p>
          </div>

          <div className="text-left sm:text-right">
            <div className="text-xs font-semibold text-slate-400 uppercase">
              {lang === "en" ? "Total Amount" : "ยอดรวมสุทธิ"}
            </div>
            <div className="text-2xl font-extrabold text-slate-900">
              {order.totalAmount > 0
                ? `฿${order.totalAmount.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                  })}`
                : lang === "en"
                ? "Pending Inspection"
                : "รอสรุปยอด"}
            </div>
            {order.paymentChannel && (
              <div className="text-[11px] font-medium text-slate-500">
                {lang === "en" ? "Channel: " : "ช่องทาง: "}
                {order.paymentChannel}
              </div>
            )}
          </div>
        </div>

        {/* Reschedule / Cancel Action Bar (When Order is at Step 1: Scheduled) */}
        {canModifyPickup && (
          <div className="mt-4 p-3.5 rounded-2xl bg-sky-50/70 border border-sky-200/80 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-700">
              <span className="font-bold text-slate-900">
                {lang === "en"
                  ? "Need to change your pickup time?"
                  : "ต้องการเปลี่ยนวัน/เวลานัดรับผ้า หรือยกเลิกคิว?"}
              </span>{" "}
              <span className="text-slate-500">
                {lang === "en"
                  ? "You can reschedule or cancel free of charge before rider pickup."
                  : "สามารถเลื่อนเวลาหรือยกเลิกได้ฟรีก่อนที่ไรเดอร์จะเข้ารับผ้า"}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowRescheduleModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-sky-100 text-sky-700 border border-sky-200 text-xs font-bold shadow-2xs transition-colors"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>{lang === "en" ? "Reschedule" : "เลื่อนเวลานัด"}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowCancelModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 text-xs font-bold shadow-2xs transition-colors"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>{lang === "en" ? "Cancel Pickup" : "ยกเลิกนัดรับ"}</span>
              </button>
            </div>
          </div>
        )}

        {/* 6-Step Live Tracking Timeline */}
        <div className="pt-5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-4">
            {lang === "en"
              ? "Order Progress Timeline"
              : "สถานะการดำเนินงาน 6 ขั้นตอน"}
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {TIMELINE_STEPS.map((st) => {
              const Icon = st.icon;
              const isCompleted =
                !isCancelled && (currentStep > st.step || currentStep === 6);
              const isCurrent =
                !isCancelled && currentStep === st.step && currentStep !== 6;

              return (
                <div
                  key={st.step}
                  className={`flex items-start gap-3 p-3.5 rounded-2xl border transition-all ${
                    isCurrent
                      ? "bg-[#222945]/5 border-[#222945] ring-2 ring-[#222945]/10"
                      : isCompleted
                      ? "bg-emerald-50/30 border-emerald-200/70"
                      : "bg-slate-50/50 border-slate-100 opacity-60"
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      isCurrent
                        ? "bg-[#222945] text-amber-300 shadow-xs"
                        : isCompleted
                        ? "bg-emerald-500 text-white"
                        : "bg-slate-200 text-slate-500"
                    }`}
                  >
                    {isCompleted ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : (
                      <Icon className="w-4 h-4" />
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold text-slate-400">
                        STEP {st.step}
                      </span>
                      {isCurrent && (
                        <span className="px-1.5 py-0.2 rounded-full bg-[#222945] text-amber-300 text-[9px] font-bold">
                          {lang === "en" ? "CURRENT" : "ปัจจุบัน"}
                        </span>
                      )}
                    </div>
                    <div className="font-bold text-slate-900 text-xs mt-0.5">
                      {lang === "en" ? st.titleEn : st.titleTh}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                      {lang === "en" ? st.descEn : st.descTh}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* IN-APP PAYMENT SECTION (WHEN BILL IS READY & UNPAID) */}
      {!isCancelled && !order.isPaid && order.totalAmount > 0 && (
        <div className="bg-gradient-to-br from-[#181d33] via-[#222945] to-[#2d365c] text-white rounded-3xl p-5 sm:p-6 shadow-xl space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-4">
            <div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30 text-[11px] font-bold mb-2">
                <QrCode className="w-3.5 h-3.5" />
                {lang === "en" ? "Bill Ready for Payment" : "สรุปยอดบิลพร้อมชำระเงิน"}
              </span>
              <h2 className="text-lg sm:text-xl font-extrabold">
                {lang === "en"
                  ? `Pay ฿${order.totalAmount.toLocaleString()} In-App`
                  : `ชำระยอดค่าซักรีด ฿${order.totalAmount.toLocaleString()}`}
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                {lang === "en"
                  ? "Pay instantly with your Wallet Credit or scan Thai QR PromptPay and attach your transfer slip."
                  : "เลือกตัดเงินจากกระเป๋าเครดิตสมาชิกทันที หรือสแกน QR PromptPay แล้วแนบสลิปโอนเงิน"}
              </p>
            </div>

            {order.paymentSlipUrls?.length > 0 && (
              <span className="px-3 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-xs font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                {lang === "en"
                  ? "Transfer Slip Submitted (Verifying)"
                  : "ส่งสลิปแล้ว (รอพนักงานตรวจสอบ)"}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Option A: Pay with Wallet Credit */}
            <div className="rounded-2xl bg-white/10 border border-white/15 p-4 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                    <Wallet className="w-4 h-4" />
                    {lang === "en" ? "1. Pay with Wallet Credit" : "1. ตัดยอดจากกระเป๋าเงิน"}
                  </span>
                  <span className="text-xs font-bold text-white">
                    {lang === "en" ? "Bal: " : "คงเหลือ "}฿
                    {walletBalance.toLocaleString()}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-2">
                  {canPayWithWallet
                    ? lang === "en"
                      ? `Instant 1-tap payment. Your remaining balance will be ฿${(
                          walletBalance - order.totalAmount
                        ).toLocaleString()}.`
                      : `ชำระทันทีในคลิกเดียว ยอดคงเหลือหลังชำระ ฿${(
                          walletBalance - order.totalAmount
                        ).toLocaleString()}`
                    : lang === "en"
                    ? `Your wallet balance (฿${walletBalance.toLocaleString()}) is less than this bill (฿${order.totalAmount.toLocaleString()}). Top up to enjoy member bonuses!`
                    : `ยอดเงินในกระเป๋า (฿${walletBalance.toLocaleString()}) ไม่เพียงพอสำหรับบิลนี้ สามารถเติมแพ็กเกจเพื่อรับโบนัสเพิ่มได้`}
                </p>
              </div>

              {canPayWithWallet ? (
                <button
                  type="button"
                  disabled={payingWithWallet}
                  onClick={handlePayWithWallet}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 shadow-lg transition-all"
                >
                  {payingWithWallet ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    {lang === "en"
                      ? `Pay ฿${order.totalAmount.toLocaleString()} with Wallet Now`
                      : `ยืนยันตัดกระเป๋าเงิน ฿${order.totalAmount.toLocaleString()}`}
                  </span>
                </button>
              ) : (
                <Link
                  href="/portal/wallet"
                  className="w-full py-2.5 px-4 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs text-center transition-colors"
                >
                  {lang === "en"
                    ? "Top Up Wallet Package →"
                    : "ไปหน้าเติมเงินกระเป๋าสมาชิก →"}
                </Link>
              )}
            </div>

            {/* Option B: Thai QR PromptPay & Slip Upload */}
            <div className="rounded-2xl bg-white text-slate-900 p-4 flex items-center justify-between gap-4">
              <div className="space-y-2 flex-1">
                <div className="text-xs font-extrabold text-indigo-700 flex items-center gap-1.5">
                  <QrCode className="w-4 h-4" />
                  <span>
                    {lang === "en"
                      ? "2. Scan QR PromptPay / Transfer"
                      : "2. สแกน QR PromptPay & แนบสลิป"}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  {lang === "en"
                    ? "Scan with any Thai banking app and upload your payment slip."
                    : "สแกนจ่ายผ่านแอปธนาคาร แล้วกดแนบรูปสลิปโอนเงินด้านล่าง"}
                </p>

                <input
                  ref={slipFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleSlipUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingSlip}
                  onClick={() => slipFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition-colors"
                >
                  {uploadingSlip ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {order.paymentSlipUrls?.length > 0
                      ? lang === "en"
                        ? "Upload Another Slip"
                        : "แนบสลิปเพิ่มเติม"
                      : lang === "en"
                      ? "Upload Transfer Slip"
                      : "แนบสลิปโอนเงิน"}
                  </span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setPreviewImage(promptPayQrSrc)}
                className="w-24 h-24 rounded-xl border border-slate-200 p-1.5 bg-white shrink-0 hover:border-indigo-400 transition-colors"
                title="Tap to enlarge QR"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={promptPayQrSrc}
                  alt="PromptPay QR"
                  className="w-full h-full object-contain"
                />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LIVE RIDER & PICKUP/DELIVERY GPS MAP */}
      {!isCancelled && (
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xs p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center">
                <Navigation className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-extrabold text-slate-900 text-sm sm:text-base flex items-center gap-2">
                  <span>
                    {lang === "en"
                      ? "Live Rider & Condo Location Map"
                      : "แผนที่ติดตามไรเดอร์และจุดรับ-ส่งผ้า"}
                  </span>
                  {order.isActive && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                      LIVE
                    </span>
                  )}
                </h2>
                <p className="text-xs text-slate-500">
                  {order.pickupLocation}
                </p>
              </div>
            </div>

            {order.assignedRider ? (
              <div className="flex items-center gap-3 bg-slate-50 border border-slate-200/80 px-3.5 py-2 rounded-2xl">
                <div className="w-8 h-8 rounded-full bg-sky-600 text-white font-bold text-xs flex items-center justify-center">
                  🛵
                </div>
                <div>
                  <div className="text-xs font-extrabold text-slate-900">
                    {order.assignedRider.name}
                    {order.assignedRider.vehiclePlate
                      ? ` • ${order.assignedRider.vehiclePlate}`
                      : ""}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {lang === "en" ? "Assigned TLS Rider" : "ไรเดอร์ผู้ดูแลออเดอร์"}
                  </div>
                </div>
                {order.assignedRider.phone && (
                  <a
                    href={`tel:${order.assignedRider.phone}`}
                    className="p-2 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700"
                    title="Call Rider"
                  >
                    <PhoneCall className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            ) : (
              <span className="text-xs font-semibold text-slate-500 bg-slate-100 px-3 py-1.5 rounded-xl">
                {lang === "en"
                  ? `Hub: ${order.branchName || "Main Hub"}`
                  : `สาขาที่ดูแล: ${order.branchName || "ศูนย์หลัก"}`}
              </span>
            )}
          </div>

          <div className="w-full h-56 rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 relative">
            <iframe
              title="Order Tracking Map"
              width="100%"
              height="100%"
              loading="lazy"
              src={`https://maps.google.com/maps?q=${mapLat},${mapLng}&z=15&output=embed`}
              className="border-0 w-full h-full"
            />
          </div>
        </div>
      )}

      {/* OFFICIAL PROFORMA INVOICE / RECEIPT IMAGES FROM POS */}
      {billDocs.length > 0 && (
        <div className="bg-white rounded-3xl border border-indigo-200/80 shadow-xs p-5 sm:p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-extrabold text-slate-900 text-sm sm:text-base">
                  {lang === "en"
                    ? "Official Bill & Receipt Documents"
                    : "เอกสารใบแจ้งหนี้และใบเสร็จรับเงิน"}
                </h2>
                <p className="text-xs text-slate-500">
                  {lang === "en"
                    ? "Tap any document to view full size or save to your phone"
                    : "แตะที่รูปบิลเพื่อดูขนาดเต็มหรือบันทึกลงโทรศัพท์"}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {billDocs.map((doc, idx) => (
              <div
                key={idx}
                className="group relative rounded-2xl border border-slate-200 overflow-hidden bg-slate-50 hover:border-indigo-400 transition-all"
              >
                <div className="p-3 bg-white border-b border-slate-100 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-indigo-600" />
                    {doc.label}
                  </span>
                  <a
                    href={doc.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:underline"
                  >
                    <span>{lang === "en" ? "Open Full" : "เปิดดู"}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewImage(doc.url)}
                  className="block w-full max-h-80 overflow-hidden bg-slate-100"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={doc.url}
                    alt={doc.label}
                    className="w-full h-64 object-contain group-hover:scale-[1.02] transition-transform"
                  />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ITEMIZED BREAKDOWN */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xs p-5 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-extrabold text-slate-900 text-sm sm:text-base">
            {lang === "en" ? "Itemized Garment List" : "รายการผ้าและค่าบริการ"}
          </h2>
          <span className="text-xs font-semibold text-slate-500">
            {order.itemsCount || 0} {lang === "en" ? "items" : "ชิ้น"}
          </span>
        </div>

        {order.items && order.items.length > 0 ? (
          <div className="divide-y divide-slate-100">
            {order.items.map((item: any, idx: number) => (
              <div
                key={item.id || idx}
                className="py-3 flex items-center justify-between gap-4 text-sm"
              >
                <div>
                  <div className="font-bold text-slate-800">{item.name}</div>
                  <div className="text-xs text-slate-400">
                    ฿{Number(item.price || 0).toLocaleString()} × {item.quantity}
                    {item.note ? ` • ${item.note}` : ""}
                  </div>
                </div>
                <div className="font-bold text-slate-900">
                  ฿{Number(item.total || 0).toLocaleString()}
                </div>
              </div>
            ))}

            <div className="pt-4 space-y-2 text-xs sm:text-sm">
              <div className="flex justify-between text-slate-500">
                <span>{lang === "en" ? "Items Subtotal" : "รวมค่าซักรีด"}</span>
                <span>฿{Number(order.itemsSubtotal || 0).toLocaleString()}</span>
              </div>
              {order.deliveryFee > 0 && (
                <div className="flex justify-between text-slate-500">
                  <span>
                    {lang === "en" ? "Pickup & Delivery Fee" : "ค่ารับ-ส่งผ้า"}
                  </span>
                  <span>฿{Number(order.deliveryFee).toLocaleString()}</span>
                </div>
              )}
              {order.discount > 0 && (
                <div className="flex justify-between text-emerald-600 font-semibold">
                  <span>{lang === "en" ? "Discount" : "ส่วนลด"}</span>
                  <span>-฿{Number(order.discount).toLocaleString()}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-slate-200 text-base font-extrabold text-slate-900">
                <span>{lang === "en" ? "Net Total" : "ยอดรวมสุทธิ"}</span>
                <span>
                  ฿
                  {Number(order.totalAmount || 0).toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="py-8 text-center text-xs text-slate-400">
            {lang === "en"
              ? "Your laundry bag is being inspected and itemized at our hub. Itemized pricing will appear here shortly."
              : "ผ้าของคุณกำลังอยู่ระหว่างการคัดแยกและนับจำนวนที่ศูนย์ซักรีด รายการแต่ละชิ้นจะแสดงที่นี่เมื่อตรวจเช็คเสร็จสิ้น"}
          </div>
        )}
      </div>

      {/* PHOTO EVIDENCE GALLERY */}
      {allPhotos.length > 0 && (
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xs p-5 sm:p-6">
          <div className="flex items-center gap-2 mb-4">
            <Camera className="w-4 h-4 text-sky-600" />
            <h2 className="font-extrabold text-slate-900 text-sm sm:text-base">
              {lang === "en"
                ? "Pickup, Bag, Slip & Delivery Photos"
                : "รูปถ่ายถุงผ้า สลิป และหลักฐานการรับ-ส่ง"}
            </h2>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {allPhotos.map((p, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setPreviewImage(p.url)}
                className="group relative rounded-2xl overflow-hidden border border-slate-200 aspect-square bg-slate-100"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p.url}
                  alt={p.label}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/30 to-transparent p-2.5 text-left">
                  <span className="text-[11px] font-bold text-white">
                    {p.label}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ADDRESS & CONCIERGE HELP */}
      <div className="bg-white rounded-3xl border border-slate-200/90 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <MapPin className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
          <div>
            <div className="text-xs font-bold text-slate-400 uppercase">
              {lang === "en" ? "Pickup & Return Location" : "สถานที่รับ-ส่งผ้า"}
            </div>
            <div className="text-sm font-bold text-slate-900 mt-0.5">
              {order.pickupLocation}
            </div>
            {order.remark && (
              <div className="text-xs text-slate-500 mt-0.5">{order.remark}</div>
            )}
          </div>
        </div>

        <a
          href={`https://wa.me/66614122245?text=${encodeURIComponent(
            `Hi That Laundry Shop, I'm checking on my order ${order.billNo}`
          )}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shrink-0"
        >
          <MessageCircle className="w-4 h-4" />
          <span>
            {lang === "en"
              ? "Ask Concierge on WhatsApp"
              : "สอบถามผ่าน WhatsApp"}
          </span>
        </a>
      </div>

      {/* RESCHEDULE MODAL */}
      {showRescheduleModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowRescheduleModal(false)}
        >
          <form
            onSubmit={handleRescheduleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-extrabold text-slate-900 text-base flex items-center gap-2">
                <Calendar className="w-4 h-4 text-sky-600" />
                <span>
                  {lang === "en"
                    ? "Reschedule Pickup Time"
                    : "เลื่อนวันและเวลานัดรับผ้า"}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setShowRescheduleModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                {lang === "en" ? "New Pickup Date" : "วันที่นัดรับผ้าใหม่"}
              </label>
              <input
                type="date"
                value={newDate}
                min={new Date().toISOString().slice(0, 10)}
                onChange={(e) => setNewDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                {lang === "en" ? "New Time Window" : "ช่วงเวลานัดรับผ้า"}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {TIME_SLOTS.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setNewTimeSlot(slot)}
                    className={`p-2.5 rounded-xl border text-xs font-bold transition-all ${
                      newTimeSlot === slot
                        ? "border-sky-500 bg-sky-50 text-sky-800"
                        : "border-slate-200 text-slate-600"
                    }`}
                  >
                    {slot}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                {lang === "en" ? "Note for Rider (Optional)" : "หมายเหตุเพิ่มเติม"}
              </label>
              <input
                type="text"
                value={rescheduleNote}
                onChange={(e) => setRescheduleNote(e.target.value)}
                placeholder={
                  lang === "en"
                    ? "e.g. Leaving bag at juristic at 1pm"
                    : "เช่น จะนำผ้าลงไปฝากนิติตอนบ่ายโมง"
                }
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRescheduleModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                {lang === "en" ? "Close" : "ปิด"}
              </button>
              <button
                type="submit"
                disabled={rescheduling}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                {rescheduling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {lang === "en" ? "Save New Schedule" : "บันทึกเวลานัดใหม่"}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CANCEL ORDER MODAL */}
      {showCancelModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowCancelModal(false)}
        >
          <form
            onSubmit={handleCancelOrder}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-extrabold text-rose-600 text-base flex items-center gap-2">
                <Ban className="w-4 h-4" />
                <span>
                  {lang === "en"
                    ? "Cancel Pickup Booking?"
                    : "ยืนยันการยกเลิกคิวรับผ้า?"}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              {lang === "en"
                ? `Are you sure you want to cancel pickup order ${order.billNo}? You can always book a new pickup anytime.`
                : `ต้องการยกเลิกนัดรับผ้ารายการ ${order.billNo} ใช่หรือไม่? คุณสามารถกดจองคิวใหม่ได้ตลอดเวลา`}
            </p>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                {lang === "en"
                  ? "Reason for Cancellation (Optional)"
                  : "ระบุเหตุผลการยกเลิก (ถ้ามี)"}
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder={
                  lang === "en"
                    ? "e.g. Changed travel plans"
                    : "เช่น ติดธุระด่วน / เปลี่ยนวันเดินทาง"
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                {lang === "en" ? "Keep Booking" : "ไม่ยกเลิก"}
              </button>
              <button
                type="submit"
                disabled={cancelling}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                {cancelling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {lang === "en" ? "Confirm Cancel" : "ยืนยันยกเลิกคิว"}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* FULLSCREEN IMAGE LIGHTBOX MODAL */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="relative max-w-3xl w-full max-h-[90vh] flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-full flex justify-end gap-2 mb-2">
              <a
                href={previewImage}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{lang === "en" ? "Open Original" : "เปิดไฟล์ต้นฉบับ"}</span>
              </a>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewImage}
              alt="Preview"
              className="max-h-[82vh] w-auto object-contain rounded-2xl bg-white"
            />
          </div>
        </div>
      )}

      {/* DIGITAL PRINTABLE RECEIPT / PROFORMA MODAL */}
      {showDigitalReceipt && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowDigitalReceipt(false)}
        >
          <div
            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                {order.brand !== "noname_laundry" && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src="/logo.png"
                    alt="That Laundry Shop"
                    className="h-10 w-auto object-contain"
                  />
                )}
                <div>
                  <div className="font-extrabold text-slate-900 text-base">
                    {order.brand === "noname_laundry"
                      ? "NONAME LAUNDRY"
                      : "THAT LAUNDRY SHOP"}
                  </div>
                  <div className="text-xs text-slate-500">
                    {order.isPaid ? "OFFICIAL RECEIPT" : "PROFORMA INVOICE"}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700"
                  title="Print / Save PDF"
                >
                  <Printer className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowDigitalReceipt(false)}
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="text-xs space-y-1 text-slate-600 bg-slate-50 p-3.5 rounded-2xl">
              <div className="flex justify-between">
                <span className="text-slate-400">Document No:</span>
                <span className="font-bold text-slate-900">{order.billNo}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Customer:</span>
                <span className="font-bold text-slate-900">
                  {order.customerName}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Date:</span>
                <span>
                  {new Date(order.paidAt || order.createdAt).toLocaleDateString(
                    "en-GB",
                    {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    }
                  )}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Status:</span>
                <span
                  className={`font-bold ${
                    order.isPaid ? "text-emerald-600" : "text-amber-600"
                  }`}
                >
                  {order.isPaid ? "PAID" : "UNPAID"}
                </span>
              </div>
            </div>

            <div className="divide-y divide-slate-100 text-xs">
              {(order.items || []).map((it: any, idx: number) => (
                <div key={idx} className="py-2 flex justify-between">
                  <div>
                    <span className="font-semibold text-slate-800">
                      {it.name}
                    </span>{" "}
                    <span className="text-slate-400">×{it.quantity}</span>
                  </div>
                  <span className="font-bold text-slate-900">
                    ฿{Number(it.total || 0).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-1.5 text-xs">
              {order.deliveryFee > 0 && (
                <div className="flex justify-between text-slate-500">
                  <span>Delivery Fee</span>
                  <span>฿{Number(order.deliveryFee).toLocaleString()}</span>
                </div>
              )}
              {order.discount > 0 && (
                <div className="flex justify-between text-emerald-600">
                  <span>Discount</span>
                  <span>-฿{Number(order.discount).toLocaleString()}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-extrabold text-slate-900 pt-1">
                <span>Total</span>
                <span>
                  ฿
                  {Number(order.totalAmount || 0).toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                  })}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
