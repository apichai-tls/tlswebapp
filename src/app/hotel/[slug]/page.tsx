"use client";

import React, { useState, useEffect, useMemo, use, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  Sparkles,
  CheckCircle2,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Clock,
  CreditCard,
  Building2,
  Loader2,
  RefreshCw,
  Globe,
  Shirt,
  AlertCircle,
  ChevronRight,
  BedDouble,
} from "lucide-react";

interface HotelInfo {
  name: string;
  slug: string;
  code: string | null;
  address: string | null;
  logoUrl: string | null;
  welcomeNote: string | null;
  paymentMode: "both" | "charge_to_room" | "guest_direct";
  defaultDeliveryFee: number;
}

interface CatalogItem {
  id: string;
  name: string;
  nameEn: string;
  category: string;
  unit: string;
  price: number;
}

interface ExpressOption {
  id: string;
  labelEn: string;
  labelTh: string;
  multiplier: number;
}

interface OrderStage {
  key: string;
  labelEn: string;
  labelTh: string;
  step: number;
  badgeClass: string;
}

interface TrackedOrder {
  orderCode: string;
  hotelName: string;
  roomNumber: string;
  guestName: string;
  paymentPreference: string;
  serviceSummary: string | null;
  totalCharge: number;
  isPriceFinalized?: boolean;
  isPaid?: boolean;
  stage: OrderStage;
  createdAt: string;
}

const MIXED_SERVICE_ID = "Mixed Service";

const SERVICE_TYPES = [
  { id: "Wash/Fold (Weight)", en: "Wash/Fold", th: "ซัก/อบ/พับ" },
  { id: "Wash/Iron/Fold (Weight)", en: "Wash/Iron/Fold", th: "ซัก/รีด/พับ" },
  { id: "Wash/Iron/Hang (Weight)", en: "Wash/Iron/Hang", th: "ซัก/รีด/แขวน" },
  { id: "Dry Cleaning", en: "Dry Cleaning", th: "ซักแห้ง" },
  { id: "Ironing Only", en: "Ironing Only", th: "รีดอย่างเดียว" },
  { id: "Pieces", en: "Pieces", th: "รายชิ้น" },
];

const STATUS_STEPS = [
  { step: 1, en: "Pending Pickup", th: "รอเข้ารับผ้า" },
  { step: 2, en: "Picked Up", th: "รับผ้าแล้ว" },
  { step: 3, en: "Washing / Care", th: "กำลังซักรีด" },
  { step: 4, en: "Ready", th: "พร้อมส่งคืน" },
  { step: 5, en: "On the Way", th: "กำลังจัดส่ง" },
  { step: 6, en: "Delivered", th: "ส่งคืนเรียบร้อย" },
];

function HotelGuestOrderPageInner({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const searchParams = useSearchParams();
  const qrRoom = searchParams.get("room") || "";
  const qrOrder = searchParams.get("order") || "";

  const [lang, setLang] = useState<"en" | "th">("en");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hotel, setHotel] = useState<HotelInfo | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [expressOptions, setExpressOptions] = useState<ExpressOption[]>([]);

  const [viewMode, setViewMode] = useState<"order" | "track">(
    qrOrder ? "track" : "order"
  );

  // Form state
  const [roomNumber, setRoomNumber] = useState(qrRoom);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestNote, setGuestNote] = useState("");
  const [selectedServices, setSelectedServices] = useState<string[]>([
    "Wash/Fold (Weight)",
  ]);
  const [isMixedService, setIsMixedService] = useState(false);
  const [expressOption, setExpressOption] = useState("standard");
  const [paymentPreference, setPaymentPreference] = useState<
    "charge_to_room" | "guest_direct"
  >("charge_to_room");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [activeCategory, setActiveCategory] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Order tracking state
  const [trackCodeInput, setTrackCodeInput] = useState(qrOrder);
  const [trackedOrder, setTrackedOrder] = useState<TrackedOrder | null>(null);
  const [justPlacedOrder, setJustPlacedOrder] = useState(false);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingError, setTrackingError] = useState<string | null>(null);

  useEffect(() => {
    if (qrRoom) setRoomNumber(qrRoom);
  }, [qrRoom]);

  // Load hotel info and full-price service menu
  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/hotels/public/${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Hotel not found");
        return data;
      })
      .then((data) => {
        if (!active) return;
        setHotel(data.hotel);
        setCatalog(Array.isArray(data.catalog) ? data.catalog : []);
        setExpressOptions(
          Array.isArray(data.expressOptions) ? data.expressOptions : []
        );
        if (data.hotel?.paymentMode === "guest_direct") {
          setPaymentPreference("guest_direct");
        } else {
          setPaymentPreference("charge_to_room");
        }
        setError(null);
      })
      .catch((err: any) => {
        if (!active) return;
        setError(err.message || "Unable to load laundry service.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  // Load last order code from localStorage if guest returns
  useEffect(() => {
    const codeToCheck = qrOrder;
    if (codeToCheck) {
      fetchTrackedOrder(codeToCheck);
      return;
    }
    try {
      const saved = localStorage.getItem(`tls_hotel_last_order_${slug}`);
      if (saved) {
        setTrackCodeInput(saved);
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, qrOrder]);

  // Helper: map each Service Type button to its matching catalog items
  const matchesServiceType = (item: CatalogItem, serviceId: string): boolean => {
    const cat = (item.category || "").toUpperCase();
    const name = `${item.nameEn || ""} ${item.name || ""}`.toLowerCase();
    if (serviceId === "Wash/Fold (Weight)") {
      return cat === "KILO" && name.includes("fold");
    }
    if (serviceId === "Wash/Iron/Fold (Weight)") {
      return cat === "KILO" && name.includes("iron") && !name.includes("hang");
    }
    if (serviceId === "Wash/Iron/Hang (Weight)") {
      return cat === "KILO" && name.includes("hang");
    }
    if (serviceId === "Dry Cleaning") {
      return cat === "DRY CLEAN";
    }
    if (serviceId === "Ironing Only") {
      return cat === "IRON";
    }
    if (serviceId === "Pieces") {
      return cat === "PCS";
    }
    return false;
  };

  // Catalog automatically filtered by the guest's selected Service Type(s)
  const serviceMatchedCatalog = useMemo(() => {
    const active = selectedServices;
    const valid = catalog.filter(
      (item) =>
        item.price > 0 &&
        (item.category || "").toUpperCase() !== "NONAME" &&
        (item.category || "").toUpperCase() !== "PACKAGE"
    );
    if (active.length === 0) return valid;
    const matched = valid.filter((item) =>
      active.some((svcId) => matchesServiceType(item, svcId))
    );
    return matched.length > 0 ? matched : valid;
  }, [catalog, selectedServices]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of serviceMatchedCatalog) {
      if (item.category) set.add(item.category);
    }
    return ["ALL", ...Array.from(set)];
  }, [serviceMatchedCatalog]);

  // Reset sub-category tab whenever service type selection changes
  useEffect(() => {
    setActiveCategory("ALL");
  }, [selectedServices, isMixedService]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return serviceMatchedCatalog.filter((item) => {
      if (activeCategory !== "ALL" && item.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.nameEn.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [serviceMatchedCatalog, activeCategory, searchQuery]);

  const isKiloItem = (item: CatalogItem) =>
    (item.category || "").toUpperCase() === "KILO";

  const deliveryFee = Math.max(0, Number(hotel?.defaultDeliveryFee) || 0);

  const { itemCount, subtotal, expressSurcharge, estimatedTotal } = useMemo(() => {
    let count = 0;
    let sub = 0;
    for (const item of catalog) {
      const qty = quantities[item.id] || 0;
      if (qty > 0) {
        const billable = isKiloItem(item) ? Math.max(2, qty) : qty;
        count += isKiloItem(item) ? 1 : qty;
        sub += billable * item.price;
      }
    }
    const mult =
      expressOption === "express_100"
        ? 2
        : expressOption === "express_50"
        ? 1.5
        : 1;
    const surcharge = mult > 1 ? Math.ceil(sub * (mult - 1)) : 0;
    const total = sub > 0 ? sub + surcharge + deliveryFee : deliveryFee;
    return {
      itemCount: count,
      subtotal: Math.round(sub * 100) / 100,
      expressSurcharge: surcharge,
      estimatedTotal: Math.round(total * 100) / 100,
    };
  }, [catalog, quantities, expressOption, deliveryFee]);

  const toggleService = (id: string) => {
    if (isMixedService) {
      // Multi-select allowed ONLY when Mixed Service is active
      setSelectedServices((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      );
    } else {
      // Single-select mode
      setSelectedServices([id]);
    }
  };

  const toggleMixedService = () => {
    setIsMixedService((prev) => {
      const next = !prev;
      if (!next) {
        // Returning to single-select: keep first selected service (or default)
        setSelectedServices((cur) =>
          cur.length > 0 ? [cur[0]] : ["Wash/Fold (Weight)"]
        );
      }
      return next;
    });
  };

  const adjustQty = (item: CatalogItem, delta: number) => {
    const kilo = isKiloItem(item);
    setQuantities((prev) => {
      const cur = prev[item.id] || 0;
      let next = 0;
      if (kilo) {
        if (cur === 0 && delta > 0) next = 2; // Jump straight to 2 kg minimum
        else if (cur <= 2 && delta < 0) next = 0;
        else next = Math.max(0, Math.round((cur + delta * 0.5) * 10) / 10);
      } else {
        next = Math.max(0, cur + delta);
      }
      if (next <= 0) {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      }
      return { ...prev, [item.id]: next };
    });
  };

  const setExactWeight = (itemId: string, raw: string) => {
    const cleaned = raw.replace(/[^0-9.]/g, "");
    if (!cleaned) {
      setQuantities((prev) => {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      });
      return;
    }
    const parsed = parseFloat(cleaned);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    const capped = Math.min(500, Math.round(parsed * 100) / 100);
    setQuantities((prev) => ({ ...prev, [itemId]: capped }));
  };

  const fetchTrackedOrder = async (code: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    setTrackingLoading(true);
    setTrackingError(null);
    try {
      const res = await fetch(
        `/api/hotels/public/${encodeURIComponent(slug)}/orders/${encodeURIComponent(clean)}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Order not found");
      setTrackedOrder(data.order);
      setTrackCodeInput(clean);
    } catch (err: any) {
      setTrackedOrder(null);
      setTrackingError(err.message || "Could not find that order code.");
    } finally {
      setTrackingLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!roomNumber.trim()) {
      setSubmitError(
        lang === "th" ? "กรุณาระบุหมายเลขห้อง" : "Please enter your room number."
      );
      return;
    }
    if (!guestName.trim()) {
      setSubmitError(
        lang === "th" ? "กรุณาระบุชื่อผู้เข้าพัก" : "Please enter your name."
      );
      return;
    }
    const items = Object.entries(quantities)
      .filter(([, q]) => q > 0)
      .map(([serviceItemId, quantity]) => ({ serviceItemId, quantity }));

    if (items.length === 0 && selectedServices.length === 0) {
      setSubmitError(
        lang === "th"
          ? "กรุณาเลือกบริการหรือรายการเสื้อผ้าอย่างน้อย 1 รายการ"
          : "Please select at least one service or laundry item."
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/hotels/public/${encodeURIComponent(slug)}/orders`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roomNumber: roomNumber.trim(),
            guestName: guestName.trim(),
            guestPhone: guestPhone.trim() || null,
            guestNote: guestNote.trim() || null,
            expressOption,
            paymentPreference,
            serviceTypes: isMixedService
              ? [MIXED_SERVICE_ID, ...selectedServices]
              : selectedServices,
            items,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to place order");

      try {
        localStorage.setItem(
          `tls_hotel_last_order_${slug}`,
          data.order.orderCode
        );
      } catch {}

      setTrackedOrder({
        orderCode: data.order.orderCode,
        hotelName: data.order.hotelName,
        roomNumber: data.order.roomNumber,
        guestName: data.order.guestName,
        paymentPreference: data.order.paymentPreference,
        serviceSummary: data.order.serviceSummary,
        totalCharge: data.order.estimatedTotal,
        isPriceFinalized: false,
        stage: data.order.stage,
        createdAt: data.order.createdAt,
      });
      setJustPlacedOrder(true);
      setTrackCodeInput(data.order.orderCode);
      setQuantities({});
      setGuestNote("");
      setViewMode("track");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err: any) {
      setSubmitError(err.message || "Unable to submit order.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f5f7fc] flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <Loader2 className="w-8 h-8 animate-spin text-[#1d3c96] mx-auto" />
          <p className="text-sm font-medium text-slate-600">
            Loading in-room laundry menu...
          </p>
        </div>
      </div>
    );
  }

  if (error || !hotel) {
    return (
      <div className="min-h-screen bg-[#f5f7fc] flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-[#dbe3f5] rounded-3xl p-8 text-center shadow-sm">
          <AlertCircle className="w-10 h-10 text-rose-500 mx-auto mb-3" />
          <h1 className="text-lg font-bold text-[#142a6e]">
            Laundry Portal Unavailable
          </h1>
          <p className="text-sm text-slate-500 mt-2">
            {error || "This hotel QR code is not active."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f5f7fc] text-slate-900 pb-28">
      {/* Sticky Hotel-Branded Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#dbe3f5]">
        <div className="max-w-xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {hotel.logoUrl ? (
              <div className="h-11 px-2 rounded-xl bg-white border border-[#e3e9f6] flex items-center justify-center shrink-0">
                <img
                  src={hotel.logoUrl}
                  alt={hotel.name}
                  className="h-9 max-w-[130px] object-contain"
                />
              </div>
            ) : (
              <div className="w-10 h-10 rounded-2xl bg-[#1d3c96] text-white flex items-center justify-center shrink-0 shadow-xs">
                <Building2 className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#1d3c96]">
                {lang === "th" ? "บริการซักรีดสำหรับแขก" : "Guest Laundry Service"}
              </p>
              <h1 className="text-xs sm:text-sm font-bold text-[#142a6e] truncate">
                {hotel.name}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setLang(lang === "en" ? "th" : "en")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#f5f7fc] border border-[#c7d5f2] text-xs font-bold text-[#1d3c96] hover:bg-[#e8eefb] shrink-0 cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5 text-[#1d3c96]" />
            {lang === "en" ? "TH" : "EN"}
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="max-w-xl mx-auto px-4 pb-3">
          <div className="grid grid-cols-2 p-1 rounded-2xl bg-[#eef2fa]">
            <button
              type="button"
              onClick={() => setViewMode("order")}
              className={`py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                viewMode === "order"
                  ? "bg-white text-[#1d3c96] shadow-xs"
                  : "text-slate-600 hover:text-[#142a6e]"
              }`}
            >
              {lang === "th" ? "สั่งซักรีด" : "Place Order"}
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode("track");
                if (!trackedOrder && trackCodeInput) {
                  fetchTrackedOrder(trackCodeInput);
                }
              }}
              className={`py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                viewMode === "track"
                  ? "bg-white text-[#1d3c96] shadow-xs"
                  : "text-slate-600 hover:text-[#142a6e]"
              }`}
            >
              {lang === "th" ? "ติดตามสถานะผ้า" : "Track My Order"}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-xl mx-auto px-4 pt-5 space-y-5">
        {viewMode === "track" ? (
          <div className="space-y-4">
            {/* Thank You & Concierge Drop-Off Banner (shown right after placing an order) */}
            {justPlacedOrder && trackedOrder && (
              <div className="bg-gradient-to-br from-[#1d3c96] to-[#142a6e] text-white rounded-3xl p-6 shadow-md space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-6 h-6 text-emerald-300" />
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-blue-200">
                      {lang === "th" ? "ยืนยันคำสั่งซื้อเรียบร้อย" : "Order Confirmed"}
                    </p>
                    <h2 className="text-lg font-extrabold leading-tight">
                      {lang === "th"
                        ? "ขอบคุณสำหรับการใช้บริการ!"
                        : "Thank you for your order!"}
                    </h2>
                  </div>
                </div>

                <div className="bg-white/10 border border-white/20 rounded-2xl p-4 space-y-1">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-amber-200">
                    {lang === "th" ? "ขั้นตอนถัดไป" : "Next Step"}
                  </p>
                  <p className="text-sm font-semibold leading-relaxed text-white">
                    {lang === "th"
                      ? "กรุณานำถุงผ้าของคุณลงไปฝากไว้ที่เคาน์เตอร์คอนเซียร์จ หรือแผนกต้อนรับ (Reception) ของโรงแรม"
                      : "Please bring your laundry bag down to the Concierge or Reception desk."}
                  </p>
                  <p className="text-xs text-blue-100/90 pt-1">
                    {lang === "th" ? "แจ้งรหัสคำสั่งซื้อ: " : "Reference Code: "}
                    <span className="font-mono font-bold text-white">
                      {trackedOrder.orderCode}
                    </span>
                    {" • "}
                    {lang === "th" ? `ห้อง ${trackedOrder.roomNumber}` : `Room ${trackedOrder.roomNumber}`}
                  </p>
                </div>
              </div>
            )}

            {/* Search by Order Code */}
            <div className="bg-white rounded-3xl border border-[#dbe3f5] p-5 shadow-xs space-y-3">
              <h2 className="text-sm font-bold text-[#142a6e]">
                {lang === "th" ? "ติดตามสถานะรายการซักรีด" : "Track Laundry Status"}
              </h2>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={trackCodeInput}
                  onChange={(e) => setTrackCodeInput(e.target.value.toUpperCase())}
                  placeholder="HTL-20261225-XXXX"
                  className="flex-1 h-11 px-3.5 rounded-xl border border-[#dbe3f5] text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#1d3c96]/20 focus:border-[#1d3c96]"
                />
                <button
                  type="button"
                  disabled={trackingLoading || !trackCodeInput.trim()}
                  onClick={() => fetchTrackedOrder(trackCodeInput)}
                  className="px-4 h-11 rounded-xl bg-[#1d3c96] text-white text-xs font-bold hover:bg-[#162e75] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {trackingLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <RefreshCw className="w-4 h-4" />
                  )}
                  {lang === "th" ? "เช็คสถานะ" : "Check"}
                </button>
              </div>
              {trackingError && (
                <p className="text-xs text-rose-600 font-medium">{trackingError}</p>
              )}
            </div>

            {trackedOrder && (
              <div className="bg-white rounded-3xl border border-[#c7d5f2] p-5 shadow-sm space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-[#1d3c96] text-xs font-bold mb-1">
                      <CheckCircle2 className="w-4 h-4" />
                      {lang === "th" ? "ข้อมูลรายการซักรีด" : "Order Reference"}
                    </div>
                    <p className="text-lg font-extrabold font-mono text-[#142a6e]">
                      {trackedOrder.orderCode}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {lang === "th" ? "ห้อง" : "Room"}{" "}
                      <span className="font-bold text-slate-800">
                        {trackedOrder.roomNumber}
                      </span>{" "}
                      • {trackedOrder.guestName}
                    </p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-[11px] font-bold border shrink-0 ${trackedOrder.stage.badgeClass}`}
                  >
                    {lang === "th"
                      ? trackedOrder.stage.labelTh
                      : trackedOrder.stage.labelEn}
                  </span>
                </div>

                {/* Progress Timeline */}
                {trackedOrder.stage.step > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-[#e8eef9]">
                    {STATUS_STEPS.map((s) => {
                      const done = trackedOrder.stage.step >= s.step;
                      const current = trackedOrder.stage.step === s.step;
                      return (
                        <div key={s.step} className="flex items-center gap-3">
                          <div
                            className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold border ${
                              current
                                ? "bg-[#1d3c96] text-white border-[#1d3c96] ring-4 ring-[#dbe5fa]"
                                : done
                                ? "bg-[#2e55c4] text-white border-[#2e55c4]"
                                : "bg-[#f5f7fc] text-slate-400 border-[#dbe3f5]"
                            }`}
                          >
                            {done ? "✓" : s.step}
                          </div>
                          <span
                            className={`text-xs font-semibold ${
                              current
                                ? "text-[#1d3c96]"
                                : done
                                ? "text-slate-800"
                                : "text-slate-400"
                            }`}
                          >
                            {lang === "th" ? s.th : s.en}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="bg-[#f5f7fc] rounded-2xl p-4 space-y-2 text-xs">
                  {trackedOrder.serviceSummary && (
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-500">
                        {lang === "th" ? "รายการ" : "Services"}
                      </span>
                      <span className="font-semibold text-slate-800 text-right">
                        {trackedOrder.serviceSummary}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">
                      {lang === "th" ? "วิธีชำระเงิน" : "Payment"}
                    </span>
                    <span className="font-semibold text-slate-800">
                      {trackedOrder.paymentPreference === "charge_to_room"
                        ? lang === "th"
                          ? "รวมในบิลห้องพัก"
                          : "Charge to Room"
                        : lang === "th"
                        ? "ชำระตรงกับร้านซักรีด"
                        : "Pay Laundry Directly"}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3 pt-2 border-t border-[#dbe3f5]">
                    <span className="font-bold text-slate-700">
                      {trackedOrder.isPriceFinalized
                        ? lang === "th"
                          ? "ยอดสุทธิ"
                          : "Total Charge"
                        : lang === "th"
                        ? "ยอดประมาณการ"
                        : "Estimated Charge"}
                    </span>
                    <span className="text-sm font-extrabold text-[#1d3c96]">
                      ฿{trackedOrder.totalCharge.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setViewMode("order")}
                  className="w-full py-3 rounded-2xl border border-[#dbe3f5] text-xs font-bold text-slate-700 hover:bg-[#f5f7fc] cursor-pointer"
                >
                  {lang === "th" ? "+ สั่งซักรีดเพิ่มเติม" : "+ Place Another Order"}
                </button>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Welcome Card */}
              {hotel.welcomeNote && (
              <div className="bg-gradient-to-r from-[#1d3c96] to-[#142a6e] text-white rounded-3xl p-5 shadow-sm">
                <div className="flex items-center gap-2 text-blue-200 text-xs font-bold mb-1">
                  <Sparkles className="w-4 h-4" />
                  {lang === "th" ? "ยินดีต้อนรับ" : "Express Valet Laundry"}
                </div>
                <p className="text-xs leading-relaxed text-blue-50/95">
                  {hotel.welcomeNote}
                </p>
              </div>
            )}

            {/* Room & Guest Details */}
            <section className="bg-white rounded-3xl border border-[#dbe3f5] p-5 shadow-xs space-y-4">
              <div className="flex items-center gap-2">
                <BedDouble className="w-4 h-4 text-[#1d3c96]" />
                <h2 className="text-sm font-bold text-[#142a6e]">
                  {lang === "th" ? "ข้อมูลห้องพักและผู้เข้าพัก" : "Room & Guest Details"}
                </h2>
              </div>

              {qrRoom ? (
                <>
                  <div className="rounded-2xl bg-[#eef2fa] border border-[#c7d5f2] px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#1d3c96]">
                        {lang === "th"
                          ? "ที่อยู่รับ-ส่งผ้า (ล็อกตาม QR ห้องพัก)"
                          : "Default Pickup & Delivery Address"}
                      </p>
                      <p className="text-xs font-bold text-[#142a6e] mt-0.5 truncate">
                        {hotel.name}, Room {roomNumber.trim()}
                      </p>
                    </div>
                    <span className="px-3 py-1 rounded-xl bg-[#1d3c96] text-white text-xs font-extrabold shrink-0">
                      {lang === "th" ? `ห้อง ${roomNumber.trim()}` : `Room ${roomNumber.trim()}`}
                    </span>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">
                      {lang === "th" ? "ชื่อผู้เข้าพัก *" : "Guest Name *"}
                    </label>
                    <input
                      type="text"
                      required
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value.toUpperCase())}
                      placeholder={lang === "th" ? "ชื่อ - นามสกุล" : "YOUR FULL NAME"}
                      className="w-full h-11 px-3.5 rounded-xl border border-[#dbe3f5] bg-[#f8fafe] text-sm uppercase text-[#142a6e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1d3c96]/20 focus:border-[#1d3c96]"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="col-span-1">
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">
                        {lang === "th" ? "เลขห้อง *" : "Room No. *"}
                      </label>
                      <input
                        type="text"
                        required
                        value={roomNumber}
                        onChange={(e) => setRoomNumber(e.target.value)}
                        placeholder="402"
                        className="w-full h-11 px-3 rounded-xl border border-[#dbe3f5] bg-[#f8fafe] text-sm font-bold text-[#142a6e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1d3c96]/20 focus:border-[#1d3c96]"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">
                        {lang === "th" ? "ชื่อผู้เข้าพัก *" : "Guest Name *"}
                      </label>
                      <input
                        type="text"
                        required
                        value={guestName}
                        onChange={(e) => setGuestName(e.target.value.toUpperCase())}
                        placeholder={lang === "th" ? "ชื่อ - นามสกุล" : "YOUR FULL NAME"}
                        className="w-full h-11 px-3.5 rounded-xl border border-[#dbe3f5] bg-[#f8fafe] text-sm uppercase text-[#142a6e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1d3c96]/20 focus:border-[#1d3c96]"
                      />
                    </div>
                  </div>

                  {roomNumber.trim() && (
                    <div className="rounded-2xl bg-[#eef2fa] border border-[#c7d5f2] px-3.5 py-2.5 text-xs">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#1d3c96]">
                        {lang === "th" ? "ที่อยู่รับ-ส่งผ้า (อัตโนมัติ)" : "Default Pickup & Delivery Address"}
                      </p>
                      <p className="font-bold text-[#142a6e] mt-0.5">
                        {hotel.name}, Room {roomNumber.trim()}
                      </p>
                    </div>
                  )}
                </>
              )}

              <div>
                <label className="text-[11px] font-bold text-slate-600 block mb-1">
                  {lang === "th"
                    ? "เบอร์โทร / WhatsApp (ไม่บังคับ)"
                    : "Phone / WhatsApp (Optional)"}
                </label>
                <input
                  type="tel"
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value)}
                  placeholder="+66 ..."
                  className="w-full h-11 px-3.5 rounded-xl border border-[#dbe3f5] bg-[#f8fafe] text-sm text-[#142a6e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1d3c96]/20 focus:border-[#1d3c96]"
                />
              </div>
            </section>

            {/* Quick Service Types */}
            <section className="bg-white rounded-3xl border border-[#dbe3f5] p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shirt className="w-4 h-4 text-[#1d3c96]" />
                  <h2 className="text-sm font-bold text-[#142a6e]">
                    {lang === "th" ? "ประเภทบริการซักรีด" : "Service Type"}
                  </h2>
                </div>
                {isMixedService && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                    {lang === "th" ? "เลือกได้หลายบริการ" : "Multi-select enabled"}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {SERVICE_TYPES.map((st) => {
                  const active = selectedServices.includes(st.id);
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => toggleService(st.id)}
                      className={`px-3.5 py-2 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                        active
                          ? "bg-[#1d3c96] text-white border-[#1d3c96] shadow-xs"
                          : "bg-[#f5f7fc] text-slate-700 border-[#dbe3f5] hover:border-[#6c8ce0]"
                      }`}
                    >
                      {lang === "th" ? st.th : st.en}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={toggleMixedService}
                  className={`px-3.5 py-2 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                    isMixedService
                      ? "bg-amber-600 text-white border-amber-600 shadow-xs"
                      : "bg-amber-50/70 text-amber-900 border-amber-300 hover:border-amber-500"
                  }`}
                >
                  {lang === "th" ? "บริการแบบผสม (Mixed)" : "Mixed Service"}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                {isMixedService
                  ? lang === "th"
                    ? "โหมดบริการแบบผสม: สามารถกดเลือกบริการได้มากกว่า 1 รายการ"
                    : "Mixed Service mode: select all services you need for this order."
                  : lang === "th"
                  ? "เลือกได้ 1 บริการ หากต้องการหลายบริการกรุณากด \"บริการแบบผสม\""
                  : "Select 1 service, or choose \"Mixed Service\" to combine multiple services."}
              </p>
            </section>

            {/* Express Speed */}
            <section className="bg-white rounded-3xl border border-[#dbe3f5] p-5 shadow-xs space-y-3">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#1d3c96]" />
                <h2 className="text-sm font-bold text-[#142a6e]">
                  {lang === "th" ? "ระยะเวลาจัดส่งคืน" : "Turnaround Speed"}
                </h2>
              </div>
              <div className="space-y-2">
                {expressOptions.map((opt) => {
                  const active = expressOption === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setExpressOption(opt.id)}
                      className={`w-full text-left px-4 py-3 rounded-2xl border text-xs font-semibold flex items-center justify-between transition-all cursor-pointer ${
                        active
                          ? "bg-[#eef2fa] border-[#1d3c96] text-[#142a6e]"
                          : "bg-white border-[#dbe3f5] text-slate-700 hover:bg-[#f5f7fc]"
                      }`}
                    >
                      <span>{lang === "th" ? opt.labelTh : opt.labelEn}</span>
                      <span
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          active ? "border-[#1d3c96]" : "border-[#b9c7e6]"
                        }`}
                      >
                        {active && (
                          <span className="w-2 h-2 rounded-full bg-[#1d3c96]" />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Full-Price Item Menu */}
            <section className="bg-white rounded-3xl border border-[#dbe3f5] p-5 shadow-xs space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-[#1d3c96]" />
                  <h2 className="text-sm font-bold text-[#142a6e]">
                    {lang === "th"
                      ? "รายการและราคาตามบริการที่เลือก"
                      : "Prices for Selected Service"}
                  </h2>
                </div>
                {itemCount > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#e3eaf9] text-[#1d3c96] text-[11px] font-bold">
                    {itemCount} {lang === "th" ? "ชิ้น" : "items"}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                {lang === "th"
                  ? "แสดงราคาอัตโนมัติตามประเภทบริการที่เลือก หากไม่แน่ใจจำนวนสามารถส่งถุงผ้าได้เลย"
                  : "Prices update automatically based on your selected service type. Leave unselected if you prefer price on inspection."}
              </p>

              {serviceMatchedCatalog.length > 6 && (
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={lang === "th" ? "ค้นหารายการ..." : "Search shirt, dress, suit..."}
                    className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#dbe3f5] bg-[#f5f7fc] text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1d3c96]/20"
                  />
                </div>
              )}

              {categories.length > 2 && (
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setActiveCategory(cat)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                        activeCategory === cat
                          ? "bg-[#142a6e] text-white"
                          : "bg-[#eef2fa] text-slate-600 hover:bg-[#e6ecf8]"
                      }`}
                    >
                      {cat === "ALL" ? (lang === "th" ? "ทั้งหมด" : "All") : cat}
                    </button>
                  ))}
                </div>
              )}

              <div className="divide-y divide-[#e8eef9] max-h-80 overflow-y-auto pr-1">
                {filteredCatalog.slice(0, 60).map((item) => {
                  const qty = quantities[item.id] || 0;
                  const kilo = isKiloItem(item);
                  const belowMin = kilo && qty > 0 && qty < 2;
                  return (
                    <div
                      key={item.id}
                      className="py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#142a6e] truncate">
                          {lang === "th" ? item.name : item.nameEn}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          ฿{item.price.toLocaleString("en-US")} / {kilo ? "kg" : item.unit}
                          {kilo && (
                            <span className="ml-1.5 text-[10px] font-bold text-[#1d3c96]">
                              • {lang === "th" ? "ขั้นต่ำ 2 กก." : "Min. 2 kg"}
                            </span>
                          )}
                        </p>
                        {belowMin && (
                          <p className="text-[10px] font-semibold text-amber-700 mt-0.5">
                            {lang === "th"
                              ? "คิดขั้นต่ำ 2 กก. (฿" + (item.price * 2).toLocaleString("en-US") + ")"
                              : "Min. 2 kg charge applies (฿" + (item.price * 2).toLocaleString("en-US") + ")"}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => adjustQty(item, -1)}
                          disabled={qty === 0}
                          className="w-7 h-7 rounded-full border border-[#dbe3f5] flex items-center justify-center text-slate-600 disabled:opacity-30 hover:bg-[#eef2fa] cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        {kilo ? (
                          <div className="relative flex items-center">
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.1"
                              min="0"
                              max="500"
                              value={qty === 0 ? "" : qty}
                              onChange={(e) => setExactWeight(item.id, e.target.value)}
                              placeholder="0.0"
                              className="w-16 h-8 pl-2 pr-6 rounded-lg border border-[#c7d5f2] bg-[#f8fafe] text-center text-xs font-bold text-[#142a6e] tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1d3c96]/20"
                            />
                            <span className="absolute right-1.5 text-[10px] font-bold text-slate-400 pointer-events-none">
                              kg
                            </span>
                          </div>
                        ) : (
                          <span className="w-6 text-center text-xs font-bold tabular-nums">
                            {qty}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => adjustQty(item, 1)}
                          className="w-7 h-7 rounded-full bg-[#1d3c96] text-white flex items-center justify-center hover:bg-[#162e75] cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
                {filteredCatalog.length === 0 && (
                  <p className="text-xs text-slate-400 text-center py-6">
                    {lang === "th" ? "ไม่พบรายการ" : "No items match your search."}
                  </p>
                )}
              </div>
            </section>

            {/* Pickup & Delivery Fee Notice */}
            <section className="bg-white rounded-3xl border border-[#dbe3f5] p-4 shadow-xs flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#142a6e]">
                  {lang === "th" ? "ค่ารับ-ส่งผ้า (ไป-กลับ)" : "Pickup & Delivery Fee"}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {deliveryFee > 0
                    ? lang === "th"
                      ? "รวมค่าบริการรับผ้าจากโรงแรมและจัดส่งคืน"
                      : "Applied once per order (pickup from hotel & return delivery)"
                    : lang === "th"
                    ? "ฟรีค่ารับ-ส่งสำหรับแขกของโรงแรมนี้"
                    : "Complimentary pickup & delivery for hotel guests"}
                </p>
              </div>
              <span
                className={`px-3 py-1 rounded-full text-xs font-extrabold shrink-0 ${
                  deliveryFee > 0
                    ? "bg-[#eef2fa] text-[#1d3c96] border border-[#c7d5f2]"
                    : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                }`}
              >
                {deliveryFee > 0 ? `฿${deliveryFee.toLocaleString("en-US")}` : lang === "th" ? "ฟรี" : "Free"}
              </span>
            </section>

            {/* Payment Preference */}
            <section className="bg-white rounded-3xl border border-[#dbe3f5] p-5 shadow-xs space-y-3">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#1d3c96]" />
                <h2 className="text-sm font-bold text-[#142a6e]">
                  {lang === "th" ? "วิธีชำระค่าบริการ" : "Payment Method"}
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(hotel.paymentMode === "both" ||
                  hotel.paymentMode === "charge_to_room") && (
                  <button
                    type="button"
                    onClick={() => setPaymentPreference("charge_to_room")}
                    className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                      paymentPreference === "charge_to_room"
                        ? "bg-[#eef2fa] border-[#1d3c96] text-[#142a6e]"
                        : "bg-white border-[#dbe3f5] text-slate-700"
                    }`}
                  >
                    <p className="text-xs font-bold">
                      {lang === "th" ? "รวมในบิลห้องพัก" : "Charge to Hotel Room"}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {lang === "th"
                        ? "ชำระพร้อมค่าห้องตอนเช็คเอาท์"
                        : "Settle at front desk during check-out"}
                    </p>
                  </button>
                )}
                {(hotel.paymentMode === "both" ||
                  hotel.paymentMode === "guest_direct") && (
                  <button
                    type="button"
                    onClick={() => setPaymentPreference("guest_direct")}
                    className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                      paymentPreference === "guest_direct"
                        ? "bg-[#eef2fa] border-[#1d3c96] text-[#142a6e]"
                        : "bg-white border-[#dbe3f5] text-slate-700"
                    }`}
                  >
                    <p className="text-xs font-bold">
                      {lang === "th"
                        ? "ชำระตรงกับร้านซักรีด"
                        : "Pay Laundry Directly"}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {lang === "th"
                        ? "PromptPay / เงินสด เมื่อรับ-ส่งผ้า"
                        : "PromptPay QR or Cash on pickup/delivery"}
                    </p>
                  </button>
                )}
              </div>
            </section>

            {/* Special Note */}
            <section className="bg-white rounded-3xl border border-[#dbe3f5] p-5 shadow-xs space-y-2">
              <label className="text-xs font-bold text-[#142a6e] block">
                {lang === "th"
                  ? "หมายเหตุเพิ่มเติม (เช่น ผ้าแพ้, น้ำยาซัก)"
                  : "Special Care Instructions (Optional)"}
              </label>
              <textarea
                rows={2}
                value={guestNote}
                onChange={(e) => setGuestNote(e.target.value)}
                placeholder={
                  lang === "th"
                    ? "เช่น แยกผ้าขาว, รีดเบา, วางไว้หน้าประตู..."
                    : "e.g. Delicate fabric, cold wash only, stain on collar..."
                }
                className="w-full p-3 rounded-xl border border-[#dbe3f5] bg-[#f8fafe] text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1d3c96]/20"
              />
            </section>

            {/* Estimation-Only Disclaimer (Before Placing Order) */}
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-2.5 text-xs text-amber-950">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5 leading-relaxed">
                <p className="font-bold">
                  {lang === "th" ? "หมายเหตุเรื่องราคา (ราคาประมาณการ)" : "Estimated Pricing Notice"}
                </p>
                <p className="text-[11px] text-amber-900/90">
                  {lang === "th"
                    ? "ราคาที่แสดงทั้งหมดเป็นราคาประมาณการเท่านั้น ยอดค่าบริการจริงจะถูกกำหนดและยืนยันโดย That Laundry Shop เมื่อถุงผ้ามาถึงร้านเพื่อชั่งน้ำหนักและตรวจนับเรียบร้อยแล้ว"
                    : "All prices shown are estimates only. Actual charges will be finalized by That Laundry Shop once the laundry arrives at our premises for weighing and inspection."}
                </p>
              </div>
            </div>

            {submitError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl p-3 text-xs font-semibold">
                {submitError}
              </div>
            )}

            {/* Sticky Submit Bar */}
            <div className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-[#dbe3f5] p-4">
              <div className="max-w-xl mx-auto flex items-center justify-between gap-4">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {subtotal > 0
                      ? lang === "th"
                        ? "ยอดประมาณการ"
                        : "Est. Total"
                      : lang === "th"
                      ? "รอชั่งน้ำหนัก"
                      : "Price on Inspection"}
                  </p>
                  <p className="text-lg font-extrabold text-[#142a6e] tabular-nums">
                    {subtotal > 0
                      ? `฿${estimatedTotal.toLocaleString("en-US")}`
                      : deliveryFee > 0
                      ? `TBD + ฿${deliveryFee.toLocaleString("en-US")}`
                      : lang === "th"
                      ? "แจ้งหลังตรวจผ้า"
                      : "TBD"}
                  </p>
                  {(expressSurcharge > 0 || deliveryFee > 0) && (
                    <p className="text-[10px] text-[#1d3c96] font-semibold">
                      {[
                        deliveryFee > 0
                          ? `Incl. ฿${deliveryFee.toLocaleString()} pickup/del.`
                          : null,
                        expressSurcharge > 0
                          ? `+฿${expressSurcharge.toLocaleString()} express`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" • ")}
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="px-6 py-3.5 rounded-2xl bg-[#1d3c96] text-white text-sm font-bold shadow-md hover:bg-[#162e75] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <span>
                        {lang === "th" ? "ยืนยันสั่งซักรีด" : "Place Order"}
                      </span>
                      <ChevronRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}

export default function HotelGuestOrderPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#f5f7fc] flex items-center justify-center p-6">
          <Loader2 className="w-8 h-8 animate-spin text-[#1d3c96]" />
        </div>
      }
    >
      <HotelGuestOrderPageInner params={params} />
    </Suspense>
  );
}
