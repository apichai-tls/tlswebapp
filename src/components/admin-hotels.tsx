"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { toast } from "sonner";
import { useDebounce } from "use-debounce";
import { searchLocation, type SearchResult } from "@/lib/map-api";
import {
  generatePrintReadyLaundryCardDataUrl,
  generateRoomQrWithBadgeDataUrl,
} from "@/lib/hotel-qr-card";
import {
  Building2,
  Plus,
  QrCode,
  Users,
  Edit3,
  ExternalLink,
  Copy,
  Download,
  RefreshCw,
  CheckCircle2,
  ShieldCheck,
  Loader2,
  X,
  Banknote,
  ReceiptText,
  MapPin,
  Search,
  BedDouble,
  Trash2,
  Printer,
  FileSpreadsheet,
  Calendar,
  ChevronRight,
  ArrowLeft,
} from "lucide-react";
import { escapeCsvCell, formatCommissionLabel, slugifyHotelName } from "@/lib/hotel-utils";

interface HotelAccountRow {
  id: string;
  email: string;
  name: string;
  role: "front_desk" | "accounts";
  isActive: boolean;
  lastLoginAt: string | null;
}

interface HotelRoomRow {
  id: string;
  hotelId: string;
  roomNumber: string;
  floor: string | null;
  defaultAddress: string;
  isActive: boolean;
}

interface HotelPartnerRow {
  id: string;
  name: string;
  slug: string;
  code: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  branchId: string | null;
  branchName: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  totalRooms: number | null;
  taxId: string | null;
  billingCompanyName: string | null;
  contractStartDate: string | null;
  contractEndDate: string | null;
  internalNote: string | null;
  logoUrl: string | null;
  welcomeNote: string | null;
  commissionType: "percentage" | "fixed" | "price_diff";
  commissionValue: number;
  defaultDeliveryFee: number;
  paymentMode: "both" | "charge_to_room" | "guest_direct";
  priceListId: string | null;
  memberPriceListId: string | null;
  isActive: boolean;
  accounts: HotelAccountRow[];
  roomCount?: number;
  stats: {
    orderCount: number;
    totalRevenue: number;
    totalCommission: number;
    pendingCommission: number;
  };
}

interface AdminHotelOrderRow {
  id: string;
  orderCode: string;
  jobId: string;
  billNo: string | null;
  proformaNumber?: string | null;
  proformaRevision?: number | null;
  hotelId: string;
  hotelName: string;
  roomNumber: string;
  guestName: string;
  paymentPreference: string;
  serviceSummary: string | null;
  laundrySubtotal?: number;
  deliveryFee?: number;
  fullPrice: number;
  stage: { labelEn: string; badgeClass: string };
  commissionType: string;
  commissionValue: number;
  commissionAmount: number;
  nettTls?: number;
  commissionStatus: "PENDING" | "APPROVED" | "PAID";
  createdAt: string;
}

function fmtMoney(n: number) {
  return `฿${(Number(n) || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AdminHotels() {
  const [subTab, setSubTab] = useState<"partners" | "orders">("partners");
  const [loading, setLoading] = useState(true);
  const [hotels, setHotels] = useState<HotelPartnerRow[]>([]);
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([]);
  const [priceLists, setPriceLists] = useState<Array<{ id: string; name: string }>>([]);

  // Hotel form modal
  const [showHotelModal, setShowHotelModal] = useState(false);
  const [editingHotel, setEditingHotel] = useState<HotelPartnerRow | null>(null);
  const [hotelForm, setHotelForm] = useState({
    name: "",
    slug: "",
    code: "",
    address: "",
    lat: null as number | null,
    lng: null as number | null,
    branchId: "",
    contactName: "",
    contactPhone: "",
    contactEmail: "",
    totalRooms: "",
    taxId: "",
    billingCompanyName: "",
    contractStartDate: "",
    contractEndDate: "",
    internalNote: "",
    logoUrl: "",
    welcomeNote:
      "Scan, place your laundry order in seconds, and track it directly to your room.",
    commissionType: "percentage" as "percentage" | "fixed" | "price_diff",
    commissionValue: "10",
    defaultDeliveryFee: "0",
    paymentMode: "both" as "both" | "charge_to_room" | "guest_direct",
    priceListId: "",
    memberPriceListId: "",
    isActive: true,
  });
  const [savingHotel, setSavingHotel] = useState(false);

  // Google Maps autocomplete state for Hotel Name
  const [mapQueryOpen, setMapQueryOpen] = useState(false);
  const [mapResults, setMapResults] = useState<SearchResult[]>([]);
  const [mapLoading, setMapLoading] = useState(false);
  const isHotelTypingRef = useRef(false);
  const hotelPickerRef = useRef<HTMLDivElement>(null);
  const [debouncedHotelName] = useDebounce(hotelForm.name, 400);

  useEffect(() => {
    if (!showHotelModal || !isHotelTypingRef.current) return;
    const q = debouncedHotelName.trim();
    if (q.length < 3) {
      setMapResults([]);
      setMapLoading(false);
      return;
    }
    let active = true;
    setMapLoading(true);
    searchLocation(q, true)
      .then((res) => {
        if (!active) return;
        setMapResults(Array.isArray(res) ? res : []);
        setMapQueryOpen(true);
      })
      .catch(() => {
        if (!active) return;
        setMapResults([]);
      })
      .finally(() => {
        if (active) setMapLoading(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedHotelName, showHotelModal]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (hotelPickerRef.current && !hotelPickerRef.current.contains(e.target as Node)) {
        setMapQueryOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const handleSelectGoogleHotel = (place: SearchResult) => {
    const cleanName = place.name.replace(/^⭐\s*/, "").trim();
    isHotelTypingRef.current = false;
    setMapQueryOpen(false);
    setMapResults([]);
    setHotelForm((prev) => {
      const nextSlug = prev.slug.trim() ? prev.slug : slugifyHotelName(cleanName);
      const nextCode = prev.code.trim()
        ? prev.code
        : cleanName
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 4)
            .map((w) => w[0])
            .join("")
            .toUpperCase();
      return {
        ...prev,
        name: cleanName,
        slug: nextSlug,
        code: nextCode,
        address: place.address || prev.address,
        lat: Number.isFinite(place.lat) ? place.lat : prev.lat,
        lng: Number.isFinite(place.lng) ? place.lng : prev.lng,
      };
    });
  };

  // QR modal
  const [qrHotel, setQrHotel] = useState<HotelPartnerRow | null>(null);
  const [qrRoomInput, setQrRoomInput] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");

  // Accounts modal
  const [acctHotel, setAcctHotel] = useState<HotelPartnerRow | null>(null);
  const [newAcct, setNewAcct] = useState({
    name: "",
    email: "",
    password: "",
    role: "front_desk" as "front_desk" | "accounts",
  });
  const [savingAcct, setSavingAcct] = useState(false);

  // Rooms & Per-Room QR modal
  const [roomsHotel, setRoomsHotel] = useState<HotelPartnerRow | null>(null);
  const [roomsList, setRoomsList] = useState<HotelRoomRow[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [roomsInput, setRoomsInput] = useState("");
  const [addingRooms, setAddingRooms] = useState(false);
  const [roomSearch, setRoomSearch] = useState("");
  const [roomQrMap, setRoomQrMap] = useState<Record<string, string>>({});
  const [printingQrs, setPrintingQrs] = useState(false);

  // Orders sub-tab
  const [orders, setOrders] = useState<AdminHotelOrderRow[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [orderHotelFilter, setOrderHotelFilter] = useState("ALL");
  const [orderStatusFilter, setOrderStatusFilter] = useState("ALL");

  // In-house Accountant Detailed Hotel Report Modal (Monthly Sales Monitoring)
  const [reportHotel, setReportHotel] = useState<HotelPartnerRow | null>(null);
  const [reportOrders, setReportOrders] = useState<AdminHotelOrderRow[]>([]);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportMonth, setReportMonth] = useState(""); // YYYY-MM or "" for All Months
  const [reportFrom, setReportFrom] = useState("");
  const [reportTo, setReportTo] = useState("");
  const [reportSearch, setReportSearch] = useState("");

  const loadHotels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/hotels", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load hotels");
      setHotels(data.hotels || []);
      setBranches(data.branches || []);
      setPriceLists(data.priceLists || []);
      if (acctHotel) {
        const refreshed = (data.hotels || []).find(
          (h: HotelPartnerRow) => h.id === acctHotel.id
        );
        if (refreshed) setAcctHotel(refreshed);
      }
    } catch (err: any) {
      toast.error(err.message || "Unable to load hotel partners");
    } finally {
      setLoading(false);
    }
  }, [acctHotel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadOrders = useCallback(async () => {
    setOrdersLoading(true);
    try {
      const qs = new URLSearchParams();
      if (orderHotelFilter !== "ALL") qs.set("hotelId", orderHotelFilter);
      if (orderStatusFilter !== "ALL") qs.set("commissionStatus", orderStatusFilter);
      const res = await fetch(`/api/admin/hotels/orders?${qs.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load hotel orders");
      setOrders(data.orders || []);
    } catch (err: any) {
      toast.error(err.message || "Unable to load hotel orders");
    } finally {
      setOrdersLoading(false);
    }
  }, [orderHotelFilter, orderStatusFilter]);

  useEffect(() => {
    loadHotels();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (subTab === "orders") loadOrders();
  }, [subTab, loadOrders]);

  // Build high-res QR with room number in the center whenever Quick QR modal changes
  const qrUrl = qrHotel
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/hotel/${qrHotel.slug}${qrRoomInput.trim() ? `?room=${encodeURIComponent(qrRoomInput.trim())}` : ""}`
    : "";

  useEffect(() => {
    if (!qrUrl) {
      setQrDataUrl("");
      return;
    }
    generateRoomQrWithBadgeDataUrl(qrUrl, qrRoomInput.trim() || null, 640)
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(""));
  }, [qrUrl, qrRoomInput]);

  const handleDownloadPrintCard = async (
    h: HotelPartnerRow,
    roomNo?: string | null
  ) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const url = `${origin}/hotel/${h.slug}${roomNo ? `?room=${encodeURIComponent(roomNo)}` : ""}`;
    try {
      toast.loading("Generating high-res print card...", { id: "qr-card-gen" });
      const cardDataUrl = await generatePrintReadyLaundryCardDataUrl({
        hotelName: h.name,
        hotelSlug: h.slug,
        logoUrl: h.logoUrl,
        roomNumber: roomNo,
        qrUrl: url,
      });
      const a = document.createElement("a");
      a.href = cardDataUrl;
      a.download = `laundry-card-${h.slug}${roomNo ? `-rm${roomNo}` : ""}.png`;
      a.click();
      toast.success("High-res print card downloaded (1200×1740px)", { id: "qr-card-gen" });
    } catch {
      toast.error("Failed to generate print card", { id: "qr-card-gen" });
    }
  };

  const openCreateHotel = () => {
    setEditingHotel(null);
    isHotelTypingRef.current = false;
    setMapQueryOpen(false);
    setMapResults([]);
    setHotelForm({
      name: "",
      slug: "",
      code: "",
      address: "",
      lat: null,
      lng: null,
      branchId: branches[0]?.id || "",
      contactName: "",
      contactPhone: "",
      contactEmail: "",
      totalRooms: "",
      taxId: "",
      billingCompanyName: "",
      contractStartDate: "",
      contractEndDate: "",
      internalNote: "",
      logoUrl: "",
      welcomeNote:
        "Scan, place your laundry order in seconds, and track it directly to your room.",
      commissionType: "percentage",
      commissionValue: "10",
      defaultDeliveryFee: "0",
      paymentMode: "both",
      priceListId: "",
      memberPriceListId: "",
      isActive: true,
    });
    setShowHotelModal(true);
  };

  const openEditHotel = (h: HotelPartnerRow) => {
    setEditingHotel(h);
    isHotelTypingRef.current = false;
    setMapQueryOpen(false);
    setMapResults([]);
    setHotelForm({
      name: h.name,
      slug: h.slug,
      code: h.code || "",
      address: h.address || "",
      lat: h.lat ?? null,
      lng: h.lng ?? null,
      branchId: h.branchId || "",
      contactName: h.contactName || "",
      contactPhone: h.contactPhone || "",
      contactEmail: h.contactEmail || "",
      totalRooms: h.totalRooms ? String(h.totalRooms) : "",
      taxId: h.taxId || "",
      billingCompanyName: h.billingCompanyName || "",
      contractStartDate: h.contractStartDate || "",
      contractEndDate: h.contractEndDate || "",
      internalNote: h.internalNote || "",
      logoUrl: h.logoUrl || "",
      welcomeNote: h.welcomeNote || "",
      commissionType: h.commissionType,
      commissionValue: String(h.commissionValue),
      defaultDeliveryFee: String(h.defaultDeliveryFee ?? 0),
      paymentMode: h.paymentMode,
      priceListId: h.priceListId || "",
      memberPriceListId: h.memberPriceListId || "",
      isActive: h.isActive,
    });
    setShowHotelModal(true);
  };

  const handleSaveHotel = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingHotel(true);
    try {
      const payload = {
        ...hotelForm,
        commissionValue: Math.max(0, parseFloat(hotelForm.commissionValue) || 0),
        defaultDeliveryFee: Math.max(0, parseFloat(hotelForm.defaultDeliveryFee) || 0),
        branchId: hotelForm.branchId || null,
        priceListId: hotelForm.priceListId || null,
        memberPriceListId: hotelForm.memberPriceListId || null,
      };
      const url = editingHotel
        ? `/api/admin/hotels/${editingHotel.id}`
        : "/api/admin/hotels";
      const method = editingHotel ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      toast.success(editingHotel ? "Hotel partner updated" : "Hotel partner created");
      setShowHotelModal(false);
      await loadHotels();
    } catch (err: any) {
      toast.error(err.message || "Unable to save hotel");
    } finally {
      setSavingHotel(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acctHotel) return;
    setSavingAcct(true);
    try {
      const res = await fetch(`/api/admin/hotels/${acctHotel.id}/accounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newAcct),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create account");
      toast.success(`Created ${newAcct.role} account for ${acctHotel.name}`);
      setNewAcct({ name: "", email: "", password: "", role: "front_desk" });
      await loadHotels();
    } catch (err: any) {
      toast.error(err.message || "Unable to create account");
    } finally {
      setSavingAcct(false);
    }
  };

  const handleToggleAccountActive = async (acct: HotelAccountRow) => {
    if (!acctHotel) return;
    const res = await fetch(`/api/admin/hotels/${acctHotel.id}/accounts`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: acct.id, isActive: !acct.isActive }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Failed to update account");
      return;
    }
    toast.success(`Account ${!acct.isActive ? "enabled" : "disabled"}`);
    await loadHotels();
  };

  const openRoomsModal = async (h: HotelPartnerRow) => {
    setRoomsHotel(h);
    setRoomsList([]);
    setRoomQrMap({});
    setRoomsInput("");
    setRoomSearch("");
    setRoomsLoading(true);
    try {
      const res = await fetch(`/api/admin/hotels/${h.id}/rooms`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load rooms");
      setRoomsList(Array.isArray(data.rooms) ? data.rooms : []);
    } catch (err: any) {
      toast.error(err.message || "Unable to load hotel rooms");
    } finally {
      setRoomsLoading(false);
    }
  };

  // Generate individual QR data URLs for visible rooms
  useEffect(() => {
    if (!roomsHotel || roomsList.length === 0) return;
    let cancelled = false;
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const filtered = roomSearch.trim()
      ? roomsList.filter((r) =>
          r.roomNumber.toLowerCase().includes(roomSearch.trim().toLowerCase())
        )
      : roomsList;
    const batch = filtered.slice(0, 60);
    (async () => {
      const next: Record<string, string> = {};
      for (const r of batch) {
        if (roomQrMap[r.id]) continue;
        const url = `${origin}/hotel/${roomsHotel.slug}?room=${encodeURIComponent(r.roomNumber)}`;
        try {
          next[r.id] = await generateRoomQrWithBadgeDataUrl(url, r.roomNumber, 360);
        } catch {}
      }
      if (!cancelled && Object.keys(next).length > 0) {
        setRoomQrMap((prev) => ({ ...prev, ...next }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [roomsHotel, roomsList, roomSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAddRooms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomsHotel || !roomsInput.trim()) return;
    setAddingRooms(true);
    try {
      const res = await fetch(`/api/admin/hotels/${roomsHotel.id}/rooms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomsInput }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add rooms");
      setRoomsList(Array.isArray(data.rooms) ? data.rooms : []);
      setRoomsInput("");
      toast.success(`Added ${data.addedCount ?? 0} new room(s)`);
      await loadHotels();
    } catch (err: any) {
      toast.error(err.message || "Unable to add rooms");
    } finally {
      setAddingRooms(false);
    }
  };

  const handleDeleteRoom = async (room: HotelRoomRow) => {
    if (!roomsHotel) return;
    const res = await fetch(
      `/api/admin/hotels/${roomsHotel.id}/rooms?roomId=${encodeURIComponent(room.id)}`,
      { method: "DELETE" }
    );
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Failed to remove room");
      return;
    }
    setRoomsList(Array.isArray(data.rooms) ? data.rooms : []);
    toast.success(`Removed Room ${room.roomNumber}`);
    await loadHotels();
  };

  const handlePrintAllRoomQrs = async () => {
    if (!roomsHotel || roomsList.length === 0) return;
    setPrintingQrs(true);
    try {
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const cards: string[] = [];
      for (const r of roomsList) {
        const url = `${origin}/hotel/${roomsHotel.slug}?room=${encodeURIComponent(r.roomNumber)}`;
        const cardImg = await generatePrintReadyLaundryCardDataUrl({
          hotelName: roomsHotel.name,
          hotelSlug: roomsHotel.slug,
          logoUrl: roomsHotel.logoUrl,
          roomNumber: r.roomNumber,
          qrUrl: url,
        });
        cards.push(
          `<div class="card"><img src="${cardImg}" alt="Laundry Service Room ${r.roomNumber}" /></div>`
        );
      }
      const win = window.open("", "_blank", "width=1024,height=768");
      if (!win) {
        toast.error("Please allow pop-ups to print QR cards");
        return;
      }
      win.document.write(
        `<!doctype html><html><head><title>Laundry Service QR Cards - ${roomsHotel.name}</title><style>
          body{font-family:system-ui,sans-serif;margin:0;padding:12px;background:#fff}
          .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}
          .card{page-break-inside:avoid;text-align:center}
          .card img{width:100%;height:auto;border-radius:10px;border:1px solid #e2e8f0}
          @media print{body{padding:0}.grid{gap:10px}}
        </style></head><body><div class="grid">${cards.join("")}</div><script>window.onload=()=>window.print()</script></body></html>`
      );
      win.document.close();
    } finally {
      setPrintingQrs(false);
    }
  };

  const loadHotelReport = useCallback(
    async (
      hotel: HotelPartnerRow,
      opts?: { month?: string; from?: string; to?: string }
    ) => {
      setReportLoading(true);
      try {
        const qs = new URLSearchParams({ hotelId: hotel.id });
        const f = opts?.from !== undefined ? opts.from : reportFrom;
        const t = opts?.to !== undefined ? opts.to : reportTo;
        const m = opts?.month !== undefined ? opts.month : reportMonth;
        if (f || t) {
          if (f) qs.set("from", f);
          if (t) qs.set("to", t);
        } else if (m && /^\d{4}-\d{2}$/.test(m)) {
          const [yr, mo] = m.split("-").map(Number);
          const lastDay = new Date(yr, mo, 0).getDate();
          qs.set("from", `${m}-01`);
          qs.set("to", `${m}-${String(lastDay).padStart(2, "0")}`);
        }
        const res = await fetch(`/api/admin/hotels/orders?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to load report");
        setReportOrders(Array.isArray(data.orders) ? data.orders : []);
      } catch (err: any) {
        toast.error(err.message || "Unable to load accounting report");
      } finally {
        setReportLoading(false);
      }
    },
    [reportMonth, reportFrom, reportTo]
  );

  const openHotelReport = (h: HotelPartnerRow) => {
    setReportHotel(h);
    setReportMonth("");
    setReportFrom("");
    setReportTo("");
    setReportSearch("");
    loadHotelReport(h, { month: "", from: "", to: "" });
  };

  const handleExportHotelReportCsv = () => {
    if (!reportHotel || reportOrders.length === 0) return;
    const headers = [
      "Month",
      "Date",
      "Order Code",
      "Proforma / Bill",
      "Room",
      "Guest",
      "Payment",
      "Status",
      "Laundry Subtotal (THB)",
      "Transport Fee 100% TLS (THB)",
      "Full Price (THB)",
      "Comm Rule",
      "Hotel Comm (THB)",
      "Nett TLS (THB)",
    ];
    const lines = [headers.map(escapeCsvCell).join(",")];
    for (const o of reportOrders) {
      const d = new Date(o.createdAt);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const fee = Number(o.deliveryFee) || 0;
      const laundry = o.laundrySubtotal ?? Math.max(0, o.fullPrice - fee);
      const nett = o.nettTls ?? Math.max(0, o.fullPrice - o.commissionAmount);
      lines.push(
        [
          ym,
          d.toLocaleString("en-GB"),
          o.orderCode,
          o.proformaNumber || o.billNo || "-",
          o.roomNumber,
          o.guestName,
          o.paymentPreference === "charge_to_room" ? "Charge to Room" : "Guest Direct",
          o.stage.labelEn,
          laundry.toFixed(2),
          fee.toFixed(2),
          o.fullPrice.toFixed(2),
          formatCommissionLabel(o.commissionType, o.commissionValue),
          o.commissionAmount.toFixed(2),
          nett.toFixed(2),
        ]
          .map(escapeCsvCell)
          .join(",")
      );
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tls-hotel-monthly-report-${reportHotel.slug}-${reportMonth || "all"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleUpdateCommissionStatus = async (
    orderId: string,
    nextStatus: "PENDING" | "APPROVED" | "PAID"
  ) => {
    const res = await fetch(`/api/admin/hotels/orders/${orderId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commissionStatus: nextStatus }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error || "Failed to update payout status");
      return;
    }
    toast.success(`Commission marked ${nextStatus}`);
    await loadOrders();
    await loadHotels();
    if (reportHotel) {
      await loadHotelReport(reportHotel);
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-emerald-700" />
            Hotel Partners &amp; QR Portal
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage hotel contracts, referral commission rates, room QR codes, and exclusive hotel portal accounts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/hotel-portal"
            target="_blank"
            rel="noreferrer"
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open Hotel Portal
          </a>
          <button
            type="button"
            onClick={openCreateHotel}
            className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Hotel Partner
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setSubTab("partners")}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
            subTab === "partners"
              ? "border-emerald-700 text-emerald-800"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          Hotel Partners ({hotels.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab("orders")}
          className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
            subTab === "orders"
              ? "border-emerald-700 text-emerald-800"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <ReceiptText className="w-3.5 h-3.5" />
          Hotel Orders &amp; Payouts
        </button>
      </div>

      {subTab === "partners" ? (
        loading ? (
          <div className="py-12 text-center">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-700 mx-auto" />
          </div>
        ) : hotels.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center space-y-3">
            <Building2 className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No hotel partners yet</p>
            <p className="text-xs text-slate-500">
              Add your first hotel contract to generate guest QR codes and front-desk / accounts portal logins.
            </p>
            <button
              type="button"
              onClick={openCreateHotel}
              className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
            >
              + Add First Hotel
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {hotels.map((h) => (
              <div
                key={h.id}
                className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    {h.logoUrl ? (
                      <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 flex items-center justify-center shrink-0 overflow-hidden p-1 shadow-2xs">
                        <img
                          src={h.logoUrl}
                          alt={h.name}
                          className="w-full h-full object-contain"
                        />
                      </div>
                    ) : (
                      <div className="w-14 h-14 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-400">
                        <Building2 className="w-6 h-6" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-extrabold text-slate-900">
                          {h.name}
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            h.isActive
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {h.isActive ? "Active" : "Paused"}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                        /hotel/{h.slug}
                        {h.code ? ` • Code: ${h.code}` : ""}
                        {h.totalRooms ? ` • ${h.totalRooms} rooms` : ""}
                        {h.branchName ? ` • ${h.branchName}` : ""}
                      </p>
                      {(h.contactName || h.contactPhone) && (
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Contact: {[h.contactName, h.contactPhone].filter(Boolean).join(" • ")}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openEditHotel(h)}
                    className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                    title="Edit Hotel"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                </div>

                {/* Stats Row */}
                <div className="grid grid-cols-3 gap-2 bg-slate-50 rounded-xl p-3 text-center">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">
                      Orders / Rev
                    </p>
                    <p className="text-xs font-extrabold text-slate-900 mt-0.5 tabular-nums">
                      {h.stats.orderCount} / {fmtMoney(h.stats.totalRevenue)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">
                      Hotel Comm.
                    </p>
                    <p className="text-xs font-extrabold text-amber-800 mt-0.5 tabular-nums">
                      {fmtMoney(h.stats.totalCommission)}
                    </p>
                    <p className="text-[9px] font-semibold text-slate-400">
                      {formatCommissionLabel(h.commissionType, h.commissionValue)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-400">
                      Nett TLS
                    </p>
                    <p className="text-xs font-extrabold text-emerald-800 mt-0.5 tabular-nums">
                      {fmtMoney(Math.max(0, h.stats.totalRevenue - h.stats.totalCommission))}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openRoomsModal(h)}
                      className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <BedDouble className="w-3.5 h-3.5" />
                      Rooms &amp; QR ({h.roomCount ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setQrHotel(h);
                        setQrRoomInput("");
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      Quick QR
                    </button>
                    <button
                      type="button"
                      onClick={() => setAcctHotel(h)}
                      className="px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-xs font-bold hover:bg-emerald-100 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5 text-emerald-700" />
                      Staff &amp; Access ({h.accounts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => openHotelReport(h)}
                      className="px-3 py-1.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs font-bold hover:bg-amber-100 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-amber-700" />
                      Accounting Report
                    </button>
                    <a
                      href={`/hotel/${h.slug}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Guest Page
                    </a>
                  </div>
                  <span className="text-[10px] font-bold uppercase text-slate-400">
                    Pickup/Del: {h.defaultDeliveryFee > 0 ? fmtMoney(h.defaultDeliveryFee) : "Free"} •{" "}
                    {h.paymentMode === "charge_to_room"
                      ? "Room Bill Only"
                      : h.paymentMode === "guest_direct"
                      ? "Direct Pay Only"
                      : "Room Bill / Direct"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        /* Orders & Commission Payouts Sub-tab */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 bg-white border border-slate-200 rounded-2xl p-3">
            <select
              value={orderHotelFilter}
              onChange={(e) => setOrderHotelFilter(e.target.value)}
              className="h-9 px-3 rounded-xl border border-slate-200 text-xs font-semibold"
            >
              <option value="ALL">All Hotels</option>
              {hotels.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
            <select
              value={orderStatusFilter}
              onChange={(e) => setOrderStatusFilter(e.target.value)}
              className="h-9 px-3 rounded-xl border border-slate-200 text-xs font-semibold"
            >
              <option value="ALL">All Commission Status</option>
              <option value="PENDING">Pending</option>
              <option value="APPROVED">Approved</option>
              <option value="PAID">Paid</option>
            </select>
            <button
              type="button"
              onClick={loadOrders}
              className="h-9 px-3 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${ordersLoading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Order / Hotel</th>
                    <th className="px-4 py-3">Room / Guest</th>
                    <th className="px-4 py-3">Laundry Status</th>
                    <th className="px-4 py-3 text-right">Full Price</th>
                    <th className="px-4 py-3 text-right">Hotel Comm.</th>
                    <th className="px-4 py-3 text-center">Payout Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orders.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-mono font-bold text-slate-900">{o.orderCode}</p>
                        <p className="text-[11px] text-slate-500">{o.hotelName}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-bold uppercase">RM {o.roomNumber}</p>
                        <p className="text-[11px] text-slate-500">{o.guestName}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${o.stage.badgeClass}`}
                        >
                          {o.stage.labelEn}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums">
                        {fmtMoney(o.fullPrice)}
                      </td>
                      <td className="px-4 py-3 text-right font-extrabold text-amber-800 tabular-nums">
                        {fmtMoney(o.commissionAmount)}
                        <span className="block text-[10px] font-normal text-slate-500">
                          {formatCommissionLabel(o.commissionType, o.commissionValue)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            o.commissionStatus === "PAID"
                              ? "bg-emerald-100 text-emerald-800"
                              : o.commissionStatus === "APPROVED"
                              ? "bg-sky-100 text-sky-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {o.commissionStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                        {o.commissionStatus === "PENDING" && (
                          <button
                            type="button"
                            onClick={() => handleUpdateCommissionStatus(o.id, "APPROVED")}
                            className="px-2.5 py-1 rounded-lg bg-sky-600 text-white text-[10px] font-bold hover:bg-sky-700 cursor-pointer"
                          >
                            Approve
                          </button>
                        )}
                        {o.commissionStatus !== "PAID" && (
                          <button
                            type="button"
                            onClick={() => handleUpdateCommissionStatus(o.id, "PAID")}
                            className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-[10px] font-bold hover:bg-emerald-800 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Banknote className="w-3 h-3" /> Mark Paid
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!ordersLoading && orders.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-12 text-center text-slate-400">
                        No hotel orders found yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* In-House Accountant Monthly Drill-Down Report Modal (Clean Card Overview -> Click Month to View Orders) */}
      {reportHotel && (() => {
        // Compute all-months summary cards from reportOrders
        const monthlyMap = new Map<
          string,
          { label: string; orders: number; laundry: number; fees: number; gross: number; comm: number; nett: number }
        >();
        const grandTotals = reportOrders.reduce(
          (acc, r) => {
            const fee = Number(r.deliveryFee) || 0;
            const laundry = r.laundrySubtotal ?? Math.max(0, r.fullPrice - fee);
            const nett = r.nettTls ?? Math.max(0, r.fullPrice - r.commissionAmount);
            acc.orders += 1;
            acc.gross += r.fullPrice;
            acc.laundry += laundry;
            acc.fees += fee;
            acc.comm += r.commissionAmount;
            acc.nett += nett;

            const d = new Date(r.createdAt);
            const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
            const label = d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
            const cur = monthlyMap.get(ym) || {
              label,
              orders: 0,
              laundry: 0,
              fees: 0,
              gross: 0,
              comm: 0,
              nett: 0,
            };
            cur.orders += 1;
            cur.laundry += laundry;
            cur.fees += fee;
            cur.gross += r.fullPrice;
            cur.comm += r.commissionAmount;
            cur.nett += nett;
            monthlyMap.set(ym, cur);
            return acc;
          },
          { orders: 0, gross: 0, laundry: 0, fees: 0, comm: 0, nett: 0 }
        );

        const monthlyCards = Array.from(monthlyMap.entries()).sort((a, b) =>
          b[0].localeCompare(a[0])
        );

        const isDrilldown = Boolean(reportMonth || reportFrom || reportTo || reportSearch.trim());

        // Super Search: every space-separated term matches across all transaction fields
        const filteredRows = reportOrders.filter((r) => {
          const raw = reportSearch.trim().toLowerCase();
          if (!raw) return true;
          const terms = raw.split(/\s+/).filter(Boolean);
          const d = new Date(r.createdAt);
          const fee = Number(r.deliveryFee) || 0;
          const laundry = r.laundrySubtotal ?? Math.max(0, r.fullPrice - fee);
          const nett = r.nettTls ?? Math.max(0, r.fullPrice - r.commissionAmount);
          const haystack = [
            r.orderCode,
            r.proformaNumber || "",
            r.billNo || "",
            r.roomNumber,
            `rm ${r.roomNumber}`,
            `room ${r.roomNumber}`,
            r.guestName,
            r.serviceSummary || "",
            r.stage.labelEn,
            r.paymentPreference === "charge_to_room" ? "charge to room" : "guest direct",
            d.toLocaleDateString("en-GB"),
            d.toISOString().slice(0, 10),
            d.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
            String(laundry),
            laundry.toFixed(2),
            String(fee),
            fee.toFixed(2),
            String(r.fullPrice),
            r.fullPrice.toFixed(2),
            r.fullPrice.toLocaleString("en-US"),
            String(r.commissionAmount),
            r.commissionAmount.toFixed(2),
            String(nett),
            nett.toFixed(2),
          ]
            .join(" ")
            .toLowerCase();
          return terms.every((t) => haystack.includes(t));
        });

        const viewTotals = filteredRows.reduce(
          (acc, r) => {
            const fee = Number(r.deliveryFee) || 0;
            const laundry = r.laundrySubtotal ?? Math.max(0, r.fullPrice - fee);
            const nett = r.nettTls ?? Math.max(0, r.fullPrice - r.commissionAmount);
            acc.gross += r.fullPrice;
            acc.laundry += laundry;
            acc.fees += fee;
            acc.comm += r.commissionAmount;
            acc.nett += nett;
            return acc;
          },
          { gross: 0, laundry: 0, fees: 0, comm: 0, nett: 0 }
        );

        const activeMonthLabel =
          reportMonth && /^\d{4}-\d{2}$/.test(reportMonth)
            ? new Date(`${reportMonth}-01T12:00:00`).toLocaleDateString("en-US", {
                month: "long",
                year: "numeric",
              })
            : null;

        const activeOrdersCount = isDrilldown ? filteredRows.length : grandTotals.orders;
        const activeGrossTotal = isDrilldown ? viewTotals.gross : grandTotals.gross;
        const activeCommTotal = isDrilldown ? viewTotals.comm : grandTotals.comm;
        const activeNettTotal = isDrilldown ? viewTotals.nett : grandTotals.nett;
        const activeMonthCount = isDrilldown
          ? new Set(
              filteredRows.map((r) => {
                const d = new Date(r.createdAt);
                return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
              })
            ).size
          : monthlyCards.length;
        const avgSalesPerMonth = activeMonthCount > 0 ? activeGrossTotal / activeMonthCount : 0;
        const avgOrdersPerMonth = activeMonthCount > 0 ? activeOrdersCount / activeMonthCount : 0;
        const avgOrdersFormatted = Number.isInteger(avgOrdersPerMonth)
          ? avgOrdersPerMonth.toLocaleString("en-US")
          : avgOrdersPerMonth.toLocaleString("en-US", {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            });

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
            <div className="bg-[#f8f9fc] rounded-3xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200">
              {/* Top Header */}
              <div className="bg-white px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {isDrilldown && (
                    <button
                      type="button"
                      onClick={() => {
                        setReportMonth("");
                        setReportFrom("");
                        setReportTo("");
                        setReportSearch("");
                        loadHotelReport(reportHotel, { month: "", from: "", to: "" });
                      }}
                      className="p-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                      title="Back to Monthly Overview"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                  )}
                  {reportHotel.logoUrl && (
                    <div className="w-10 h-10 rounded-xl border border-slate-200 p-1 bg-white flex items-center justify-center shrink-0">
                      <img
                        src={reportHotel.logoUrl}
                        alt={reportHotel.name}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  )}
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900">
                      {activeMonthLabel
                        ? `${activeMonthLabel} — ${reportHotel.name}`
                        : reportHotel.name}
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Monthly Sales &amp; Commission Report (Active from 1 Jan 2027) • Rule:{" "}
                      <strong>{formatCommissionLabel(reportHotel.commissionType, reportHotel.commissionValue)}</strong>
                      {" • "}Transport ({reportHotel.defaultDeliveryFee > 0 ? fmtMoney(reportHotel.defaultDeliveryFee) : "Free"}) 100% TLS
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportHotelReportCsv}
                    disabled={filteredRows.length === 0}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportHotel(null)}
                    className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto p-6 space-y-5">
                {/* Clean Top Summary Cards */}
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      Total Transactions
                    </p>
                    <p className="text-3xl font-black text-slate-900 mt-1.5 tabular-nums">
                      {activeOrdersCount.toLocaleString("en-US")}
                    </p>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      Gross Revenue
                    </p>
                    <p className="text-2xl sm:text-3xl font-black text-slate-900 mt-1.5 tabular-nums">
                      {fmtMoney(activeGrossTotal)}
                    </p>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      Hotel Commission
                    </p>
                    <p className="text-2xl sm:text-3xl font-black text-indigo-600 mt-1.5 tabular-nums">
                      {fmtMoney(activeCommTotal)}
                    </p>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      Nett TLS
                    </p>
                    <p className="text-2xl sm:text-3xl font-black text-emerald-700 mt-1.5 tabular-nums">
                      {fmtMoney(activeNettTotal)}
                    </p>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      Avg. Sales / Month
                    </p>
                    <p className="text-2xl sm:text-3xl font-black text-sky-700 mt-1.5 tabular-nums">
                      {fmtMoney(avgSalesPerMonth)}
                    </p>
                    <p className="text-[10px] text-slate-400 mt-1">
                      {activeMonthCount > 0
                        ? `Across ${activeMonthCount} active month${activeMonthCount === 1 ? "" : "s"}`
                        : "Active from Jan 2027"}
                    </p>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      Avg. Orders / Month
                    </p>
                    <p className="text-2xl sm:text-3xl font-black text-slate-900 mt-1.5 tabular-nums">
                      {avgOrdersFormatted}
                    </p>
                    <p className="text-[10px] text-slate-400 mt-1">
                      {activeMonthCount > 0
                        ? `Orders per active month`
                        : "Active from Jan 2027"}
                    </p>
                  </div>
                </div>

                {/* Date & Super Search Bar */}
                <div className="bg-white rounded-2xl border border-slate-200/90 p-3 flex flex-wrap items-center gap-2 text-xs shadow-2xs">
                  <div className="flex items-center gap-1.5">
                    <label className="font-bold text-slate-500">Date:</label>
                    <input
                      type="date"
                      value={reportFrom}
                      onChange={(e) => {
                        const nextFrom = e.target.value;
                        setReportFrom(nextFrom);
                        setReportMonth("");
                        loadHotelReport(reportHotel, { month: "", from: nextFrom, to: reportTo });
                      }}
                      className="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 font-semibold"
                    />
                    <span className="text-slate-400">to</span>
                    <input
                      type="date"
                      value={reportTo}
                      onChange={(e) => {
                        const nextTo = e.target.value;
                        setReportTo(nextTo);
                        setReportMonth("");
                        loadHotelReport(reportHotel, { month: "", from: reportFrom, to: nextTo });
                      }}
                      className="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 font-semibold"
                    />
                  </div>
                  <div className="relative flex-1 min-w-[220px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={reportSearch}
                      onChange={(e) => setReportSearch(e.target.value)}
                      placeholder="Super search: room, guest, order, proforma, date, amount..."
                      className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                    />
                  </div>
                  {isDrilldown && (
                    <button
                      type="button"
                      onClick={() => {
                        setReportMonth("");
                        setReportFrom("");
                        setReportTo("");
                        setReportSearch("");
                        loadHotelReport(reportHotel, { month: "", from: "", to: "" });
                      }}
                      className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-slate-600 font-bold hover:bg-slate-100 cursor-pointer"
                    >
                      All Months
                    </button>
                  )}
                </div>

                {reportLoading ? (
                  <div className="py-16 text-center">
                    <Loader2 className="w-7 h-7 animate-spin text-indigo-600 mx-auto" />
                  </div>
                ) : !isDrilldown ? (
                  /* CLEAN MONTHLY CARDS LIST (Click any month to drill into its transactions) */
                  <div className="space-y-3">
                    {monthlyCards.map(([ym, m]) => (
                      <button
                        key={ym}
                        type="button"
                        onClick={() => {
                          setReportMonth(ym);
                          setReportFrom("");
                          setReportTo("");
                          loadHotelReport(reportHotel, { month: ym, from: "", to: "" });
                        }}
                        className="w-full text-left bg-white hover:bg-indigo-50/30 border border-slate-200/90 hover:border-indigo-300 rounded-2xl px-5 py-4 shadow-2xs transition-all flex items-center justify-between gap-4 cursor-pointer group"
                      >
                        <div className="flex items-center gap-4 min-w-0">
                          <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 group-hover:bg-indigo-100 transition-colors">
                            <Calendar className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-base font-extrabold text-slate-900">
                              {m.label}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {m.orders.toLocaleString("en-US")} transaction{m.orders === 1 ? "" : "s"} • Gross {fmtMoney(m.gross)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-6 shrink-0">
                          <div className="hidden sm:block text-right">
                            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                              Nett TLS
                            </p>
                            <p className="text-base font-black text-emerald-700 tabular-nums">
                              {fmtMoney(m.nett)}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                              Hotel Comm.
                            </p>
                            <p className="text-lg font-black text-indigo-600 tabular-nums">
                              {fmtMoney(m.comm)}
                            </p>
                          </div>
                          <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-indigo-600 group-hover:translate-x-0.5 transition-all" />
                        </div>
                      </button>
                    ))}
                    {monthlyCards.length === 0 && (
                      <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-1.5">
                        <p className="text-sm font-bold text-slate-700">
                          No transactions recorded from 1 Jan 2027 onwards yet.
                        </p>
                        <p className="text-xs text-slate-400">
                          2026 orders are excluded. Starting 1 Jan 2027, all orders from {reportHotel.name} will be automatically captured here.
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  /* DRILL-DOWN TRANSACTION TABLE */
                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                          <tr>
                            <th className="px-4 py-3">Date / Order</th>
                            <th className="px-4 py-3">Room / Guest</th>
                            <th className="px-4 py-3">Status</th>
                            <th className="px-4 py-3 text-right">Laundry</th>
                            <th className="px-4 py-3 text-right">Transport (TLS)</th>
                            <th className="px-4 py-3 text-right">Full Price</th>
                            <th className="px-4 py-3 text-right">Hotel Comm.</th>
                            <th className="px-4 py-3 text-right">Nett TLS</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredRows.map((o) => {
                            const fee = Number(o.deliveryFee) || 0;
                            const laundry = o.laundrySubtotal ?? Math.max(0, o.fullPrice - fee);
                            const nett = o.nettTls ?? Math.max(0, o.fullPrice - o.commissionAmount);
                            return (
                              <tr key={o.id} className="hover:bg-slate-50/70">
                                <td className="px-4 py-3">
                                  <p className="font-mono font-bold text-slate-900">{o.orderCode}</p>
                                  <p className="text-[10px] text-slate-400">
                                    {new Date(o.createdAt).toLocaleDateString("en-GB")}
                                    {o.proformaNumber ? ` • ${o.proformaNumber}` : ""}
                                  </p>
                                </td>
                                <td className="px-4 py-3">
                                  <p className="font-bold text-slate-900 uppercase">RM {o.roomNumber}</p>
                                  <p className="text-[11px] text-slate-500">{o.guestName}</p>
                                </td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${o.stage.badgeClass}`}
                                  >
                                    {o.stage.labelEn}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums text-slate-700">
                                  {fmtMoney(laundry)}
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums text-indigo-700 font-semibold">
                                  {fmtMoney(fee)}
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums font-bold text-slate-900">
                                  {fmtMoney(o.fullPrice)}
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums font-extrabold text-indigo-600">
                                  {fmtMoney(o.commissionAmount)}
                                </td>
                                <td className="px-4 py-3 text-right tabular-nums font-extrabold text-emerald-700">
                                  {fmtMoney(nett)}
                                </td>
                              </tr>
                            );
                          })}
                          {filteredRows.length === 0 && (
                            <tr>
                              <td colSpan={8} className="px-4 py-12 text-center text-slate-400">
                                No transactions match your filter.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              {/* Clean Footer with Close Report button */}
              <div className="bg-white px-6 py-3.5 border-t border-slate-200 flex items-center justify-between">
                <p className="text-[11px] text-slate-400">
                  {isDrilldown
                    ? `Showing ${filteredRows.length.toLocaleString("en-US")} transaction(s)`
                    : `${monthlyCards.length} month(s) • Click any month to inspect transactions`}
                </p>
                <button
                  type="button"
                  onClick={() => setReportHotel(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Close Report
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Create / Edit Hotel Modal */}
      {showHotelModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-slate-900">
                {editingHotel ? "Edit Hotel Partner" : "Add Hotel Partner"}
              </h2>
              <button
                type="button"
                onClick={() => setShowHotelModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveHotel} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2 relative" ref={hotelPickerRef}>
                  <label className="font-bold text-slate-700 flex items-center justify-between mb-1">
                    <span>Hotel Name *</span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                      <MapPin className="w-3 h-3" /> Powered by Google Maps
                    </span>
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      required
                      autoComplete="off"
                      value={hotelForm.name}
                      onChange={(e) => {
                        isHotelTypingRef.current = true;
                        setHotelForm({ ...hotelForm, name: e.target.value });
                        if (e.target.value.trim().length >= 3) {
                          setMapQueryOpen(true);
                        } else {
                          setMapQueryOpen(false);
                          setMapResults([]);
                        }
                      }}
                      placeholder="Search hotel name on Google Maps (e.g. Grand Sukhumvit Hotel)"
                      className="w-full h-10 pl-3 pr-9 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                    />
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">
                      {mapLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                      ) : (
                        <Search className="w-4 h-4" />
                      )}
                    </div>
                  </div>

                  {mapQueryOpen && (mapLoading || mapResults.length > 0 || hotelForm.name.trim().length >= 3) && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-[100] bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-60 overflow-y-auto">
                      {mapLoading && (
                        <div className="px-3 py-3 text-[11px] text-slate-500 flex items-center gap-2">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                          Searching Google Maps...
                        </div>
                      )}
                      {!mapLoading && mapResults.length === 0 && (
                        <div className="px-3 py-3 text-[11px] text-slate-400">
                          No Google Maps results found. You can still type the hotel name manually.
                        </div>
                      )}
                      {!mapLoading &&
                        mapResults.map((place, idx) => (
                          <button
                            key={`${place.placeId || "gmap"}-${idx}`}
                            type="button"
                            onClick={() => handleSelectGoogleHotel(place)}
                            className="w-full text-left px-3 py-2.5 hover:bg-emerald-50/70 flex items-start gap-2.5 border-b border-slate-100 last:border-0 cursor-pointer"
                          >
                            <MapPin className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {place.name.replace(/^⭐\s*/, "")}
                              </p>
                              {place.address && (
                                <p className="text-[10px] text-slate-500 line-clamp-1 mt-0.5">
                                  {place.address}
                                </p>
                              )}
                            </div>
                          </button>
                        ))}
                    </div>
                  )}

                  {hotelForm.lat !== null && hotelForm.lng !== null && (
                    <p className="text-[10px] text-emerald-700 font-semibold mt-1 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" />
                      Google Maps pin attached ({hotelForm.lat.toFixed(5)}, {hotelForm.lng.toFixed(5)})
                    </p>
                  )}
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">QR URL Slug</label>
                  <input
                    type="text"
                    value={hotelForm.slug}
                    onChange={(e) => setHotelForm({ ...hotelForm, slug: e.target.value })}
                    placeholder="auto-generated"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Short Code</label>
                    <input
                      type="text"
                      value={hotelForm.code}
                      onChange={(e) => setHotelForm({ ...hotelForm, code: e.target.value })}
                      placeholder="NLBS"
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 uppercase"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Total Rooms</label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={hotelForm.totalRooms}
                      onChange={(e) =>
                        setHotelForm({ ...hotelForm, totalRooms: e.target.value })
                      }
                      placeholder="e.g. 180"
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 font-semibold"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 bg-amber-50 border border-amber-200 rounded-2xl p-3">
                <div>
                  <label className="font-bold text-amber-900 block mb-1">
                    Commission Type
                  </label>
                  <select
                    value={hotelForm.commissionType}
                    onChange={(e) =>
                      setHotelForm({
                        ...hotelForm,
                        commissionType: e.target.value as "percentage" | "fixed" | "price_diff",
                      })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white font-semibold"
                  >
                    <option value="price_diff">Standard − Member Price Diff</option>
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Fixed THB / order</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-amber-900 block mb-1">
                    {hotelForm.commissionType === "price_diff"
                      ? "Commission Formula"
                      : hotelForm.commissionType === "percentage"
                      ? "Commission (%)"
                      : "Fee per Order (฿)"}
                  </label>
                  {hotelForm.commissionType === "price_diff" ? (
                    <div className="h-9 px-2.5 rounded-lg border border-amber-300 bg-amber-100/70 flex items-center text-[11px] font-bold text-amber-950">
                      Guest Std − Hotel Mem
                    </div>
                  ) : (
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      max={hotelForm.commissionType === "percentage" ? "100" : undefined}
                      value={hotelForm.commissionValue}
                      onChange={(e) =>
                        setHotelForm({ ...hotelForm, commissionValue: e.target.value })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white font-bold"
                    />
                  )}
                </div>
                <div>
                  <label className="font-bold text-amber-900 block mb-1">
                    Pickup &amp; Delivery Fee (฿)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={hotelForm.defaultDeliveryFee}
                    onChange={(e) =>
                      setHotelForm({ ...hotelForm, defaultDeliveryFee: e.target.value })
                    }
                    placeholder="0 = Free"
                    className="w-full h-9 px-2.5 rounded-lg border border-amber-300 bg-white font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Guest Payment Mode</label>
                  <select
                    value={hotelForm.paymentMode}
                    onChange={(e) =>
                      setHotelForm({
                        ...hotelForm,
                        paymentMode: e.target.value as any,
                      })
                    }
                    className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-white font-semibold"
                  >
                    <option value="both">Both (Room Bill or Direct)</option>
                    <option value="charge_to_room">Charge to Room Only</option>
                    <option value="guest_direct">Guest Direct Only</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Assigned Branch</label>
                  <select
                    value={hotelForm.branchId}
                    onChange={(e) => setHotelForm({ ...hotelForm, branchId: e.target.value })}
                    className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-white"
                  >
                    <option value="">Unassigned</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Guest Full Price List (Standard)
                  </label>
                  <select
                    value={hotelForm.priceListId}
                    onChange={(e) => setHotelForm({ ...hotelForm, priceListId: e.target.value })}
                    className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-white"
                  >
                    <option value="">Use Default Full Retail Prices</option>
                    {priceLists.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Hotel Net Price List (Member)
                  </label>
                  <select
                    value={hotelForm.memberPriceListId}
                    onChange={(e) =>
                      setHotelForm({ ...hotelForm, memberPriceListId: e.target.value })
                    }
                    className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-white"
                  >
                    <option value="">None (only for Std − Member)</option>
                    {priceLists.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Address</label>
                <input
                  type="text"
                  value={hotelForm.address}
                  onChange={(e) => setHotelForm({ ...hotelForm, address: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200"
                />
              </div>

              {/* Hotel Contact Section */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Hotel Contact Person
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Contact Name</label>
                    <input
                      type="text"
                      value={hotelForm.contactName}
                      onChange={(e) =>
                        setHotelForm({ ...hotelForm, contactName: e.target.value })
                      }
                      placeholder="Front Desk Manager"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Contact Phone</label>
                    <input
                      type="tel"
                      value={hotelForm.contactPhone}
                      onChange={(e) =>
                        setHotelForm({ ...hotelForm, contactPhone: e.target.value })
                      }
                      placeholder="02-xxx-xxxx"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Contact Email</label>
                    <input
                      type="email"
                      value={hotelForm.contactEmail}
                      onChange={(e) =>
                        setHotelForm({ ...hotelForm, contactEmail: e.target.value })
                      }
                      placeholder="ops@hotel.com"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Contract & Billing Section */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Contract &amp; Billing Details
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      Billing Company Name
                    </label>
                    <input
                      type="text"
                      value={hotelForm.billingCompanyName}
                      onChange={(e) =>
                        setHotelForm({ ...hotelForm, billingCompanyName: e.target.value })
                      }
                      placeholder="Registered company name"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Tax ID</label>
                    <input
                      type="text"
                      value={hotelForm.taxId}
                      onChange={(e) => setHotelForm({ ...hotelForm, taxId: e.target.value })}
                      placeholder="0105xxxxxxxxx"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      Contract Start Date
                    </label>
                    <input
                      type="date"
                      value={hotelForm.contractStartDate}
                      onChange={(e) =>
                        setHotelForm({ ...hotelForm, contractStartDate: e.target.value })
                      }
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      Contract End Date
                    </label>
                    <input
                      type="date"
                      value={hotelForm.contractEndDate}
                      onChange={(e) =>
                        setHotelForm({ ...hotelForm, contractEndDate: e.target.value })
                      }
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Hotel Logo (Used on Print-Ready QR Cards)
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  {hotelForm.logoUrl && (
                    <img
                      src={hotelForm.logoUrl}
                      alt="Hotel logo preview"
                      className="h-12 max-w-[140px] object-contain bg-white border border-slate-200 rounded-lg p-1"
                    />
                  )}
                  <input
                    type="text"
                    value={hotelForm.logoUrl}
                    onChange={(e) => setHotelForm({ ...hotelForm, logoUrl: e.target.value })}
                    placeholder="/hotels/logo.png or https://..."
                    className="flex-1 min-w-[180px] h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs"
                  />
                  <label className="px-3 h-9 rounded-lg bg-slate-900 text-white text-[11px] font-bold inline-flex items-center cursor-pointer hover:bg-slate-800">
                    Upload Logo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          if (typeof reader.result === "string") {
                            setHotelForm((prev) => ({ ...prev, logoUrl: reader.result as string }));
                          }
                        };
                        reader.readAsDataURL(file);
                      }}
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Guest Welcome Message
                </label>
                <textarea
                  rows={2}
                  value={hotelForm.welcomeNote}
                  onChange={(e) =>
                    setHotelForm({ ...hotelForm, welcomeNote: e.target.value })
                  }
                  className="w-full p-2.5 rounded-xl border border-slate-200"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Internal Notes (Staff Only)
                </label>
                <textarea
                  rows={2}
                  value={hotelForm.internalNote}
                  onChange={(e) =>
                    setHotelForm({ ...hotelForm, internalNote: e.target.value })
                  }
                  placeholder="Billing cycle, pickup desk instructions, commission payout terms..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 bg-slate-50"
                />
              </div>

              <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hotelForm.isActive}
                  onChange={(e) => setHotelForm({ ...hotelForm, isActive: e.target.checked })}
                />
                Hotel QR Portal is Active
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowHotelModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingHotel}
                  className="px-5 py-2 rounded-xl bg-emerald-700 text-white font-bold hover:bg-emerald-800 disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {savingHotel && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingHotel ? "Save Changes" : "Create Hotel"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QR Code Generator Modal */}
      {qrHotel && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 space-y-4 shadow-2xl text-center">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-slate-900">
                Guest QR Code — {qrHotel.name}
              </h2>
              <button
                type="button"
                onClick={() => setQrHotel(null)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-left">
              <label className="text-[11px] font-bold text-slate-600 block mb-1">
                Pre-fill Room No. (Optional)
              </label>
              <input
                type="text"
                value={qrRoomInput}
                onChange={(e) => setQrRoomInput(e.target.value)}
                placeholder="e.g. 402 (leave blank for all rooms)"
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>

            {qrDataUrl && (
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 inline-block mx-auto">
                <img
                  src={qrDataUrl}
                  alt={`QR Code for ${qrHotel.name}`}
                  className="w-56 h-56 mx-auto rounded-lg"
                />
                {qrRoomInput.trim() && (
                  <p className="text-xs font-extrabold text-slate-900 mt-2">
                    Room {qrRoomInput.trim()}
                  </p>
                )}
              </div>
            )}

            <p className="text-[11px] font-mono text-slate-500 break-all bg-slate-50 p-2 rounded-lg">
              {qrUrl}
            </p>

            <div className="flex flex-col gap-2">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(qrUrl);
                    toast.success("Copied QR link");
                  }}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-slate-50 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy Link
                </button>
                {qrDataUrl && (
                  <a
                    href={qrDataUrl}
                    download={`qr-${qrHotel.slug}${qrRoomInput.trim() ? `-rm${qrRoomInput.trim()}` : ""}.png`}
                    className="flex-1 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    QR PNG
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  handleDownloadPrintCard(qrHotel, qrRoomInput.trim() || null)
                }
                className="w-full py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-emerald-800 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Download Print-Ready &quot;Laundry Service&quot; Card (300 DPI)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hotel Portal Accounts Modal */}
      {acctHotel && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">
                  Hotel Staff &amp; Portal Access — {acctHotel.name}
                </h2>
                <p className="text-[11px] text-slate-500">
                  Each role is strictly isolated: <strong>Accountant</strong> sees only commission &amp; payment reports; <strong>Reception</strong> sees only guest charges, status &amp; bag photos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAcctHotel(null)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Existing accounts */}
            <div className="space-y-2">
              {acctHotel.accounts.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-4 bg-slate-50 rounded-xl">
                  No portal accounts created yet.
                </p>
              ) : (
                acctHotel.accounts.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {a.name}
                        </p>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase inline-flex items-center gap-1 ${
                            a.role === "accounts"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-sky-100 text-sky-800"
                          }`}
                        >
                          {a.role === "accounts" && <ShieldCheck className="w-3 h-3" />}
                          {a.role === "accounts" ? "Accountant" : "Reception"}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">{a.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleAccountActive(a)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                        a.isActive
                          ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                          : "bg-rose-50 text-rose-700 hover:bg-rose-100"
                      }`}
                    >
                      {a.isActive ? "Active" : "Disabled"}
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Create account form */}
            <form
              onSubmit={handleCreateAccount}
              className="space-y-3 pt-4 border-t border-slate-200 text-xs"
            >
              <h3 className="font-bold text-slate-800">Add New Portal Login</h3>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder="Staff / Team Name"
                  value={newAcct.name}
                  onChange={(e) => setNewAcct({ ...newAcct, name: e.target.value })}
                  className="h-9 px-3 rounded-xl border border-slate-200"
                />
                <select
                  value={newAcct.role}
                  onChange={(e) =>
                    setNewAcct({
                      ...newAcct,
                      role: e.target.value as "front_desk" | "accounts",
                    })
                  }
                  className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white font-semibold"
                >
                  <option value="front_desk">Reception (Guest Charges, Status &amp; Bag Photo only)</option>
                  <option value="accounts">Accountant (Commission &amp; Payment Reports only)</option>
                </select>
                <input
                  type="email"
                  required
                  placeholder="email@hotel.com"
                  value={newAcct.email}
                  onChange={(e) => setNewAcct({ ...newAcct, email: e.target.value })}
                  className="h-9 px-3 rounded-xl border border-slate-200"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Password (min 6 chars)"
                  value={newAcct.password}
                  onChange={(e) => setNewAcct({ ...newAcct, password: e.target.value })}
                  className="h-9 px-3 rounded-xl border border-slate-200"
                />
              </div>
              <button
                type="submit"
                disabled={savingAcct}
                className="w-full h-9 rounded-xl bg-emerald-700 text-white font-bold hover:bg-emerald-800 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {savingAcct ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                Create Hotel Account
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Rooms & Per-Room QR Code Manager Modal */}
      {roomsHotel && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[90vh] flex flex-col p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <BedDouble className="w-5 h-5 text-emerald-700" />
                  Rooms &amp; Individual QR Codes — {roomsHotel.name}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Each room gets its own unique QR code. Default pickup address is automatically set to{" "}
                  <strong>{roomsHotel.name}, Room &lt;No.&gt;</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRoomsHotel(null)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Bulk Add Form */}
            <form
              onSubmit={handleAddRooms}
              className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-emerald-950">
                  Add Room Numbers (single, comma list, or range)
                </label>
                <span className="text-[10px] font-semibold text-emerald-800">
                  Saved: {roomsList.length}
                  {roomsHotel.totalRooms ? ` / ${roomsHotel.totalRooms} total rooms` : ""}
                </span>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  required
                  value={roomsInput}
                  onChange={(e) => setRoomsInput(e.target.value)}
                  placeholder="e.g. 101-120, 201-220, 305A, 401"
                  className="flex-1 h-10 px-3 rounded-xl border border-emerald-300 bg-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <button
                  type="submit"
                  disabled={addingRooms}
                  className="h-10 px-4 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                >
                  {addingRooms ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  Add Rooms
                </button>
              </div>
            </form>

            {/* Filter & Print All */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={roomSearch}
                  onChange={(e) => setRoomSearch(e.target.value)}
                  placeholder="Filter room number..."
                  className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={handlePrintAllRoomQrs}
                disabled={roomsList.length === 0 || printingQrs}
                className="h-9 px-3.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {printingQrs ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5" />
                )}
                Print All QR Cards ({roomsList.length})
              </button>
            </div>

            {/* Room QR Grid */}
            <div className="flex-1 overflow-y-auto pr-1">
              {roomsLoading ? (
                <div className="py-12 text-center">
                  <Loader2 className="w-6 h-6 animate-spin text-emerald-700 mx-auto" />
                </div>
              ) : roomsList.length === 0 ? (
                <div className="py-12 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-300">
                  <QrCode className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="text-xs font-bold text-slate-600">No rooms added yet</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Enter room ranges above like <code>101-110, 201-210</code> to generate QR codes instantly.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {roomsList
                    .filter((r) =>
                      roomSearch.trim()
                        ? r.roomNumber.toLowerCase().includes(roomSearch.trim().toLowerCase())
                        : true
                    )
                    .map((r) => {
                      const origin =
                        typeof window !== "undefined" ? window.location.origin : "";
                      const roomUrl = `${origin}/hotel/${roomsHotel.slug}?room=${encodeURIComponent(r.roomNumber)}`;
                      const qrSrc = roomQrMap[r.id];
                      return (
                        <div
                          key={r.id}
                          className="border border-slate-200 rounded-2xl p-3 bg-white flex items-center gap-3"
                        >
                          <div className="w-20 h-20 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0 overflow-hidden">
                            {qrSrc ? (
                              <img
                                src={qrSrc}
                                alt={`QR Room ${r.roomNumber}`}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-sm font-extrabold text-slate-900">
                                Room {r.roomNumber}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleDeleteRoom(r)}
                                className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                title="Remove room"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <p className="text-[10px] text-slate-500 line-clamp-2 leading-tight">
                              {r.defaultAddress}
                            </p>
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard.writeText(roomUrl);
                                  toast.success(`Copied Room ${r.roomNumber} link`);
                                }}
                                className="px-2 py-1 rounded-lg border border-slate-200 text-[10px] font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Copy className="w-2.5 h-2.5" /> Link
                              </button>
                              {qrSrc && (
                                <a
                                  href={qrSrc}
                                  download={`qr-${roomsHotel.slug}-rm${r.roomNumber}.png`}
                                  className="px-2 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-bold hover:bg-slate-800 inline-flex items-center gap-1"
                                >
                                  <Download className="w-2.5 h-2.5" /> QR
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handleDownloadPrintCard(roomsHotel, r.roomNumber)
                                }
                                className="px-2 py-1 rounded-lg bg-emerald-700 text-white text-[10px] font-bold hover:bg-emerald-800 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Printer className="w-2.5 h-2.5" /> Print Card
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
