"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Building2,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  FileSpreadsheet,
  BedDouble,
  Clock,
  CheckCircle2,
  Banknote,
  ShieldCheck,
  Loader2,
  ExternalLink,
  AlertCircle,
  Download,
  ChevronDown,
  ChevronUp,
  Camera,
  Image as ImageIcon,
  X,
  Plus,
  Minus,
} from "lucide-react";
import { escapeCsvCell } from "@/lib/hotel-utils";

const MIXED_SERVICE_ID = "Mixed Service";
const HOTEL_SERVICE_TYPES = [
  { id: "Wash/Fold (Weight)", label: "Wash/Fold" },
  { id: "Wash/Iron/Fold (Weight)", label: "Wash/Iron/Fold" },
  { id: "Wash/Iron/Hang (Weight)", label: "Wash/Iron/Hang" },
  { id: "Dry Cleaning", label: "Dry Cleaning" },
  { id: "Ironing Only", label: "Ironing Only" },
  { id: "Pieces", label: "Pieces" },
];

interface CatalogItem {
  id: string;
  name: string;
  nameEn: string;
  category: string;
  unit: string;
  price: number;
}

interface HotelUser {
  id: string;
  name: string;
  email: string;
  role: "front_desk" | "accounts";
  hotelId: string;
  hotelName: string;
  hotelSlug: string;
}

interface OrderStage {
  key: string;
  labelEn: string;
  labelTh: string;
  step: number;
  badgeClass: string;
}

interface BoardOrder {
  id: string;
  orderCode: string;
  billNo: string | null;
  roomNumber: string;
  guestName: string;
  guestPhone: string | null;
  guestNote: string | null;
  paymentPreference: string;
  expressOption: string | null;
  serviceSummary: string | null;
  items: Array<{ name: string; category?: string; qty: number; price: number; total: number; unit?: string }>;
  countedItems: {
    totalPieces: number;
    stage: string | null;
    lines: Array<{ label: string; labelTh?: string; count: number; serviceMode?: string }>;
  } | null;
  estimatedTotal: number;
  deliveryFee: number;
  discount: number;
  totalCharge: number;
  isPriceFinalized: boolean;
  isPaid: boolean;
  bagImageUrl: string | null;
  billImageUrl: string | null;
  proformaNumber: string | null;
  proformaRevision: number | null;
  deliveryScheduledAt: string | null;
  branchInfo: {
    name: string;
    address: string;
    phone: string;
    taxId: string;
  } | null;
  stage: OrderStage;
  createdAt: string;
  updatedAt: string;
}

interface BoardSummary {
  totalOrders: number;
  activeOrdersCount: number;
  readyOrDeliveringCount: number;
  deliveredCount: number;
  totalGuestCharges: number;
  chargeToRoomTotal: number;
}

interface CommissionRow {
  id: string;
  orderCode: string;
  billNo: string | null;
  roomNumber: string;
  guestName: string;
  paymentPreference: string;
  serviceSummary: string | null;
  fullPrice: number;
  isPriceFinalized: boolean;
  isPaid: boolean;
  bagImageUrl: string | null;
  stage: OrderStage;
  commissionType: string;
  commissionValue: number;
  commissionAmount: number;
  commissionStatus: string;
  commissionPaidAt: string | null;
  netToTls: number;
  createdAt: string;
}

interface CommissionSummary {
  orderCount: number;
  grossFullPrice: number;
  totalCommission: number;
  pendingCommission: number;
  approvedCommission: number;
  paidCommission: number;
  chargeToRoomGross: number;
  chargeToRoomNetPayableToTls: number;
  directPayGross: number;
  directPayCommissionReceivable: number;
}

function fmtMoney(n: number) {
  return `฿${(Number(n) || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function HotelPortalPage() {
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<HotelUser | null>(null);

  // Login form state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginSubmitting, setLoginSubmitting] = useState(false);

  // Active tab (exclusive commission report tab only for role === 'accounts')
  const [activeTab, setActiveTab] = useState<"board" | "commissions">("board");

  // Board state
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardOrders, setBoardOrders] = useState<BoardOrder[]>([]);
  const [boardSummary, setBoardSummary] = useState<BoardSummary | null>(null);
  const [roomSearch, setRoomSearch] = useState("");
  const [stageFilter, setStageFilter] = useState("all");
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [uploadingPhotoOrderId, setUploadingPhotoOrderId] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{ url: string; title: string } | null>(null);
  const [previewInvoiceOrder, setPreviewInvoiceOrder] = useState<BoardOrder | null>(null);
  const [photoFeedback, setPhotoFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Manual Order Creation modal (Reception only)
  const [showNewOrderModal, setShowNewOrderModal] = useState(false);
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [hotelPaymentMode, setHotelPaymentMode] = useState<"both" | "charge_to_room" | "guest_direct">("both");
  const [hotelDeliveryFee, setHotelDeliveryFee] = useState(0);
  const [newOrderRoom, setNewOrderRoom] = useState("");
  const [newOrderGuest, setNewOrderGuest] = useState("");
  const [newOrderPhone, setNewOrderPhone] = useState("");
  const [newOrderNote, setNewOrderNote] = useState("");
  const [newOrderServices, setNewOrderServices] = useState<string[]>(["Wash/Fold (Weight)"]);
  const [newOrderMixed, setNewOrderMixed] = useState(false);
  const [newOrderExpress, setNewOrderExpress] = useState("standard");
  const [newOrderPayment, setNewOrderPayment] = useState<"charge_to_room" | "guest_direct">("charge_to_room");
  const [newOrderQty, setNewOrderQty] = useState<Record<string, number>>({});
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [newOrderError, setNewOrderError] = useState<string | null>(null);

  // Commission Report state (exclusive to accounts)
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportRows, setReportRows] = useState<CommissionRow[]>([]);
  const [reportSummary, setReportSummary] = useState<CommissionSummary | null>(null);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [commStatusFilter, setCommStatusFilter] = useState("ALL");
  const [reportRoomSearch, setReportRoomSearch] = useState("");

  const checkSession = useCallback(async () => {
    setAuthLoading(true);
    try {
      const res = await fetch("/api/hotel-portal/auth/me", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        const nextUser: HotelUser | null = data.user || null;
        setUser(nextUser);
        if (nextUser) {
          setActiveTab(nextUser.role === "accounts" ? "commissions" : "board");
        }
      } else {
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  const loadBoardOrders = useCallback(async () => {
    if (!user || user.role !== "front_desk") return;
    setBoardLoading(true);
    try {
      const qs = new URLSearchParams();
      if (roomSearch.trim()) qs.set("room", roomSearch.trim());
      if (stageFilter !== "all") qs.set("stage", stageFilter);
      const res = await fetch(`/api/hotel-portal/orders?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      const data = await res.json();
      if (res.ok) {
        setBoardOrders(Array.isArray(data.orders) ? data.orders : []);
        setBoardSummary(data.summary || null);
      }
    } finally {
      setBoardLoading(false);
    }
  }, [user, roomSearch, stageFilter]);

  const loadCommissionReport = useCallback(async () => {
    if (!user || user.role !== "accounts") return;
    setReportLoading(true);
    setReportError(null);
    try {
      const qs = new URLSearchParams();
      if (fromDate) qs.set("from", fromDate);
      if (toDate) qs.set("to", toDate);
      if (commStatusFilter !== "ALL") qs.set("status", commStatusFilter);
      if (reportRoomSearch.trim()) qs.set("room", reportRoomSearch.trim());
      const res = await fetch(
        `/api/hotel-portal/reports/commissions?${qs.toString()}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Access denied");
      }
      setReportRows(Array.isArray(data.rows) ? data.rows : []);
      setReportSummary(data.summary || null);
    } catch (err: any) {
      setReportError(err.message || "Unable to load commission report.");
    } finally {
      setReportLoading(false);
    }
  }, [user, fromDate, toDate, commStatusFilter, reportRoomSearch]);

  useEffect(() => {
    if (!user) return;
    loadBoardOrders();
  }, [user, loadBoardOrders]);

  useEffect(() => {
    if (!user || user.role !== "accounts" || activeTab !== "commissions") return;
    loadCommissionReport();
  }, [user, activeTab, loadCommissionReport]);

  // Auto-refresh room laundry board every 30s
  useEffect(() => {
    if (!user || activeTab !== "board") return;
    const t = setInterval(() => {
      loadBoardOrders();
    }, 30000);
    return () => clearInterval(t);
  }, [user, activeTab, loadBoardOrders]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginSubmitting(true);
    try {
      const res = await fetch("/api/hotel-portal/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Invalid credentials");
      }
      setUser(data.user);
      setActiveTab(data.user?.role === "accounts" ? "commissions" : "board");
      setPassword("");
    } catch (err: any) {
      setLoginError(err.message || "Unable to sign in.");
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handlePrintOrderInvoice = (order: BoardOrder) => {
    const docTitle = order.proformaNumber
      ? `${order.proformaNumber}${order.proformaRevision ? `-rev${order.proformaRevision}` : ""}`
      : order.billNo || order.orderCode;
    const esc = (s: unknown) => String(s ?? "").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const fmtNum = (n: number) =>
      (Number(n) || 0).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

    // Group items by category (matching official TLS Proforma Invoice layout)
    const grouped = new Map<string, typeof order.items>();
    for (const it of order.items) {
      const cat = String(it.category || "LAUNDRY").toUpperCase();
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat)!.push(it);
    }

    let tableBodyHtml = "";
    if (grouped.size > 0) {
      for (const [cat, catItems] of grouped.entries()) {
        tableBodyHtml += `<tr class="cat-row"><td colspan="4">${esc(cat)}</td></tr>`;
        for (const it of catItems) {
          tableBodyHtml += `<tr>
            <td class="item-cell">${esc(it.name)}</td>
            <td class="num">${it.qty}</td>
            <td class="num">${fmtNum(it.price)}</td>
            <td class="num">${fmtNum(it.total)}</td>
          </tr>`;
        }
      }
    } else {
      tableBodyHtml = `<tr><td colspan="4" class="item-cell">${esc(order.serviceSummary || "Laundry service")}</td></tr>`;
    }

    const itemsSubtotal = order.items.reduce((s, i) => s + (Number(i.total) || 0), 0);
    const pickupLegFee = order.deliveryFee > 0 ? order.deliveryFee / 2 : 0;
    const deliveryLegFee = order.deliveryFee > 0 ? order.deliveryFee - pickupLegFee : 0;
    const vatIncluded = Math.round(((order.totalCharge * 7) / 107) * 100) / 100;
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const createdDate = new Date(order.createdAt);
    const formattedDate = `${String(createdDate.getDate()).padStart(2, "0")}/${String(
      createdDate.getMonth() + 1
    ).padStart(2, "0")}/${createdDate.getFullYear()} ${String(createdDate.getHours()).padStart(
      2,
      "0"
    )}:${String(createdDate.getMinutes()).padStart(2, "0")}`;
    const deliveryDateObj = order.deliveryScheduledAt
      ? new Date(order.deliveryScheduledAt)
      : new Date(createdDate.getTime() + 24 * 60 * 60 * 1000);
    const formattedDeliveryDate = `${String(deliveryDateObj.getDate()).padStart(
      2,
      "0"
    )}/${String(deliveryDateObj.getMonth() + 1).padStart(2, "0")}/${deliveryDateObj.getFullYear()}`;

    const branchName = order.branchInfo?.name
      ? `THAT LAUNDRY SHOP (${order.branchInfo.name.toUpperCase()})`
      : "THAT LAUNDRY SHOP";
    const branchAddress = order.branchInfo?.address || "Bangkok, Thailand";
    const branchPhone = order.branchInfo?.phone || "094-691-6668";
    const branchTaxId = order.branchInfo?.taxId || "0105561030824";

    const win = window.open("", "_blank", "width=820,height=1040");
    if (!win) return;
    win.document.write(`<!doctype html><html><head><title>Proforma Invoice ${esc(docTitle)}</title><style>
      *{box-sizing:border-box}
      body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;margin:0;padding:28px 32px;color:#0f172a;background:#fff;max-width:794px;margin:0 auto;min-height:100vh;display:flex;flex-direction:column}
      .header{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin-bottom:24px}
      .logo{height:38px;width:auto;object-fit:contain;margin-bottom:6px;display:block}
      .shop-name{font-size:15px;font-weight:900;letter-spacing:.01em;margin:0 0 4px}
      .shop-meta{font-size:12px;color:#475569;line-height:1.45}
      .doc-title{font-size:22px;font-weight:900;text-align:right;margin:0 0 8px;letter-spacing:.02em}
      .doc-meta{font-size:12px;text-align:right;color:#0f172a;line-height:1.6}
      .doc-meta span{color:#475569;font-weight:700;margin-right:4px}
      .bill-row{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin-bottom:18px}
      .label{font-size:11px;font-weight:800;color:#64748b;letter-spacing:.04em;text-transform:uppercase;margin-bottom:5px}
      .guest-name{font-size:15px;font-weight:900;text-transform:uppercase;display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}
      .badge{background:#e0e7ff;color:#3730a3;font-size:11px;font-weight:800;padding:2px 9px;border-radius:6px;text-transform:none}
      .guest-meta{font-size:12.5px;color:#475569;line-height:1.5;margin-top:4px}
      .del-date{font-size:15px;font-weight:900;text-align:right}
      table{width:100%;border-collapse:collapse;margin-top:6px;font-size:12.5px}
      thead tr{border-bottom:2px solid #0f172a}
      th{padding:8px 6px;font-size:11px;font-weight:800;text-transform:uppercase;color:#0f172a;text-align:left}
      th.num,td.num{text-align:right;font-variant-numeric:tabular-nums}
      tr.cat-row td{background:#f1f5f9;font-size:11px;font-weight:800;color:#334155;padding:6px 8px;text-transform:uppercase;letter-spacing:.03em;border-bottom:1px solid #e2e8f0}
      td{padding:8px 6px;border-bottom:1px solid #e2e8f0}
      td.item-cell{padding-left:18px;font-weight:500}
      .totals{margin-left:auto;width:360px;margin-top:8px;font-size:12.5px}
      .totals .row{display:flex;justify-content:space-between;padding:5px 6px;color:#334155}
      .totals .row.sub{border-bottom:1px solid #e2e8f0;padding-bottom:7px;margin-bottom:4px;font-weight:600;color:#0f172a}
      .totals .row.grand{border-top:2px solid #0f172a;margin-top:6px;padding-top:9px;font-size:16px;font-weight:900;color:#0f172a}
      .totals .row.vat{color:#64748b;font-size:12px}
      .footer{margin-top:auto;padding-top:28px;text-align:center}
      .notice-box{border:1px solid #fde68a;background:#fffbeb;border-radius:10px;padding:12px 16px;text-align:left;font-size:12px;color:#78350f;margin-bottom:14px}
      .disclaimer{font-size:12px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:12px}
      @media print{body{padding:14px 18px}}
    </style></head><body>
      <div class="header">
        <div>
          <img class="logo" src="${origin}/icon.png" alt="That Laundry Shop" onerror="this.style.display='none'" />
          <div class="shop-name">${esc(branchName)}</div>
          <div class="shop-meta">
            ${esc(branchAddress)}<br/>
            Tel: ${esc(branchPhone)} &nbsp;&nbsp; TAX ID: ${esc(branchTaxId)}
          </div>
        </div>
        <div>
          <div class="doc-title">${order.proformaNumber ? "PROFORMA INVOICE" : "LAUNDRY INVOICE"}</div>
          <div class="doc-meta">
            <div><span>${order.proformaNumber ? "PROFORMA NO:" : "ORDER REF:"}</span> ${esc(docTitle)}</div>
            <div><span>DATE:</span> ${formattedDate}</div>
          </div>
        </div>
      </div>

      <div class="bill-row">
        <div>
          <div class="label">BILLED TO</div>
          <div class="guest-name">
            ${esc(order.guestName)}
            <span class="badge">${order.paymentPreference === "charge_to_room" ? `Room ${esc(order.roomNumber)} — Charge to Room` : `Room ${esc(order.roomNumber)} — Direct Pay`}</span>
          </div>
          <div class="guest-meta">
            ${order.guestPhone ? `${esc(order.guestPhone)}<br/>` : ""}
            ${esc(user?.hotelName || "")} (Room ${esc(order.roomNumber)})
          </div>
        </div>
        <div>
          <div class="label" style="text-align:right">DELIVERY DATE</div>
          <div class="del-date">${formattedDeliveryDate}</div>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Description</th>
            <th class="num" style="width:90px">Qty</th>
            <th class="num" style="width:120px">Unit Price</th>
            <th class="num" style="width:120px">Total</th>
          </tr>
        </thead>
        <tbody>${tableBodyHtml}</tbody>
      </table>

      <div class="totals">
        <div class="row sub"><span>SUBTOTAL</span><span>฿${fmtNum(itemsSubtotal > 0 ? itemsSubtotal : Math.max(0, order.totalCharge - order.deliveryFee))}</span></div>
        ${
          order.deliveryFee > 0
            ? `<div class="row"><span>Pickup Fee</span><span>฿${fmtNum(pickupLegFee)}</span></div>
               <div class="row"><span>Delivery Fee</span><span>฿${fmtNum(deliveryLegFee)}</span></div>`
            : `<div class="row"><span>Pickup &amp; Delivery Fee</span><span>Free</span></div>`
        }
        ${order.discount > 0 ? `<div class="row" style="color:#047857"><span>Discount</span><span>-฿${fmtNum(order.discount)}</span></div>` : ""}
        <div class="row grand"><span>GRAND TOTAL</span><span>฿${fmtNum(order.totalCharge)}</span></div>
        <div class="row vat"><span>Includes VAT 7%</span><span>฿${fmtNum(vatIncluded)}</span></div>
      </div>

      <div class="footer">
        <div class="notice-box">
          <strong>Order Reference:</strong> ${esc(order.orderCode)} &nbsp;•&nbsp;
          <strong>Initial Estimate:</strong> ฿${fmtNum(order.estimatedTotal)} &nbsp;•&nbsp;
          <strong>Final Status:</strong> ${order.isPaid ? "PAID" : "UNPAID"}
        </div>
        <div class="disclaimer">
          This is a proforma invoice, not an official tax receipt.
        </div>
      </div>
      <script>window.onload=()=>window.print()</script>
    </body></html>`);
    win.document.close();
  };

  const handleLogout = async () => {
    await fetch("/api/hotel-portal/auth/logout", { method: "POST" });
    setUser(null);
    setBoardOrders([]);
    setReportRows([]);
    setActiveTab("board");
  };

  const handleUploadBagPhoto = async (order: BoardOrder, file: File | null) => {
    if (!file) return;
    setUploadingPhotoOrderId(order.id);
    setPhotoFeedback(null);
    try {
      const formData = new FormData();
      formData.append("photo", file);
      const res = await fetch(`/api/hotel-portal/orders/${order.id}/bag-photo`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      setBoardOrders((prev) =>
        prev.map((o) =>
          o.id === order.id ? { ...o, bagImageUrl: data.bagImageUrl } : o
        )
      );
      setPhotoFeedback({
        type: "ok",
        text: `Bag photo uploaded for Room ${order.roomNumber} (${order.orderCode}).`,
      });
    } catch (err: any) {
      setPhotoFeedback({
        type: "err",
        text: err.message || "Unable to upload photo. Please try again.",
      });
    } finally {
      setUploadingPhotoOrderId(null);
    }
  };

  const openNewOrderModal = async () => {
    if (!user || user.role !== "front_desk") return;
    setNewOrderRoom("");
    setNewOrderGuest("");
    setNewOrderPhone("");
    setNewOrderNote("");
    setNewOrderServices(["Wash/Fold (Weight)"]);
    setNewOrderMixed(false);
    setNewOrderExpress("standard");
    setNewOrderQty({});
    setNewOrderError(null);
    setShowNewOrderModal(true);
    try {
      const res = await fetch(`/api/hotels/public/${encodeURIComponent(user.hotelSlug)}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (res.ok) {
        setCatalogItems(Array.isArray(data.catalog) ? data.catalog : []);
        const mode = data.hotel?.paymentMode || "both";
        setHotelPaymentMode(mode);
        setHotelDeliveryFee(Math.max(0, Number(data.hotel?.defaultDeliveryFee) || 0));
        setNewOrderPayment(mode === "guest_direct" ? "guest_direct" : "charge_to_room");
      }
    } catch {}
  };

  const toggleNewOrderService = (id: string) => {
    if (newOrderMixed) {
      setNewOrderServices((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      );
    } else {
      setNewOrderServices([id]);
    }
  };

  const toggleNewOrderMixed = () => {
    setNewOrderMixed((prev) => {
      const next = !prev;
      if (!next) {
        setNewOrderServices((cur) => (cur.length > 0 ? [cur[0]] : ["Wash/Fold (Weight)"]));
      }
      return next;
    });
  };

  const isKilo = (item: CatalogItem) => (item.category || "").toUpperCase() === "KILO";

  const matchedModalCatalog = catalogItems.filter((item) => {
    if (item.price <= 0) return false;
    const cat = (item.category || "").toUpperCase();
    if (cat === "NONAME" || cat === "PACKAGE") return false;
    if (newOrderServices.length === 0) return true;
    const name = `${item.nameEn || ""} ${item.name || ""}`.toLowerCase();
    return newOrderServices.some((svc) => {
      if (svc === "Wash/Fold (Weight)") return cat === "KILO" && name.includes("fold");
      if (svc === "Wash/Iron/Fold (Weight)") return cat === "KILO" && name.includes("iron") && !name.includes("hang");
      if (svc === "Wash/Iron/Hang (Weight)") return cat === "KILO" && name.includes("hang");
      if (svc === "Dry Cleaning") return cat === "DRY CLEAN";
      if (svc === "Ironing Only") return cat === "IRON";
      if (svc === "Pieces") return cat === "PCS";
      return false;
    });
  });

  const modalSubtotal = catalogItems.reduce((sum, item) => {
    const qty = newOrderQty[item.id] || 0;
    if (qty <= 0) return sum;
    const billable = isKilo(item) ? Math.max(2, qty) : qty;
    return sum + billable * item.price;
  }, 0);
  const modalMult = newOrderExpress === "express_100" ? 2 : newOrderExpress === "express_50" ? 1.5 : 1;
  const modalSurcharge = modalMult > 1 ? Math.ceil(modalSubtotal * (modalMult - 1)) : 0;
  const modalEstTotal = modalSubtotal > 0 ? modalSubtotal + modalSurcharge + hotelDeliveryFee : hotelDeliveryFee;

  const handleCreateManualOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewOrderError(null);
    if (!newOrderRoom.trim() || !newOrderGuest.trim()) {
      setNewOrderError("Room number and guest name are required.");
      return;
    }
    const items = Object.entries(newOrderQty)
      .filter(([, q]) => q > 0)
      .map(([serviceItemId, quantity]) => ({ serviceItemId, quantity }));

    setCreatingOrder(true);
    try {
      const res = await fetch("/api/hotel-portal/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomNumber: newOrderRoom.trim(),
          guestName: newOrderGuest.trim(),
          guestPhone: newOrderPhone.trim() || null,
          guestNote: newOrderNote.trim() || null,
          expressOption: newOrderExpress,
          paymentPreference: newOrderPayment,
          serviceTypes: newOrderMixed ? [MIXED_SERVICE_ID, ...newOrderServices] : newOrderServices,
          items,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create order");
      setShowNewOrderModal(false);
      setPhotoFeedback({
        type: "ok",
        text: `Created order ${data.order.orderCode} for Room ${data.order.roomNumber}. You can now take a photo of the laundry bag.`,
      });
      await loadBoardOrders();
    } catch (err: any) {
      setNewOrderError(err.message || "Unable to create order.");
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleExportCsv = () => {
    if (!user || user.role !== "accounts" || reportRows.length === 0) return;
    const headers = [
      "Date",
      "Order Code",
      "Bill No",
      "Room No",
      "Guest Name",
      "Payment Mode",
      "Status",
      "Full Price (THB)",
      "Commission Rule",
      "Hotel Commission (THB)",
      "Net to TLS (THB)",
      "Commission Status",
    ];
    const lines = [headers.map(escapeCsvCell).join(",")];
    for (const r of reportRows) {
      const rule =
        r.commissionType === "price_diff"
          ? "Standard - Member Diff"
          : r.commissionType === "fixed"
          ? `Fixed ฿${r.commissionValue}/order`
          : `${r.commissionValue}%`;
      lines.push(
        [
          new Date(r.createdAt).toLocaleString("en-GB"),
          r.orderCode,
          r.billNo || "-",
          r.roomNumber,
          r.guestName,
          r.paymentPreference === "charge_to_room" ? "Charge to Room" : "Guest Direct",
          r.stage.labelEn,
          r.fullPrice.toFixed(2),
          rule,
          r.commissionAmount.toFixed(2),
          r.netToTls.toFixed(2),
          r.commissionStatus,
        ]
          .map(escapeCsvCell)
          .join(",")
      );
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `hotel-commission-report-${user.hotelSlug}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-emerald-700" />
      </div>
    );
  }

  // Exclusive Login View
  if (!user) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-900 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden border border-white/10">
          <div className="bg-emerald-900 px-7 py-6 text-white">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-white/10 flex items-center justify-center">
                <Building2 className="w-6 h-6 text-amber-200" />
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-amber-200">
                  Partner Portal
                </p>
                <h1 className="text-lg font-extrabold">Hotel Laundry Console</h1>
              </div>
            </div>
            <p className="text-xs text-emerald-100/80 mt-3 leading-relaxed">
              Exclusive sign-in for hotel front desk staff and hotel accounts to
              monitor room laundry status, guest charges, and referral commissions.
            </p>
          </div>

          <form onSubmit={handleLogin} className="p-7 space-y-4">
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">
                Hotel Account Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="frontdesk@hotel.com"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
              />
            </div>

            {loginError && (
              <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{loginError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loginSubmitting}
              className="w-full h-11 rounded-xl bg-emerald-900 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {loginSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <Lock className="w-4 h-4" />
                  Sign In to Hotel Portal
                </>
              )}
            </button>

            <p className="text-[11px] text-slate-400 text-center pt-1">
              Powered by That Laundry Shop • Need an account? Contact your account manager.
            </p>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-900 text-amber-100 flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                {user.hotelName}
              </h1>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 truncate">
                  {user.name} ({user.email})
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                    user.role === "accounts"
                      ? "bg-amber-100 text-amber-800"
                      : "bg-sky-100 text-sky-800"
                  }`}
                >
                  {user.role === "accounts" ? "Accountant" : "Reception"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={`/hotel/${user.hotelSlug}`}
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Guest QR Page
            </a>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        {/* Portal Tabs — strictly role-isolated */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex gap-1">
          {user.role === "front_desk" && (
            <button
              type="button"
              onClick={() => setActiveTab("board")}
              className="px-4 py-2.5 text-xs font-bold border-b-2 border-emerald-800 text-emerald-900 inline-flex items-center gap-2 cursor-pointer"
            >
              <BedDouble className="w-4 h-4" />
              Reception — Room Orders, Status &amp; Guest Charges
            </button>
          )}

          {user.role === "accounts" && (
            <button
              type="button"
              onClick={() => setActiveTab("commissions")}
              className="px-4 py-2.5 text-xs font-bold border-b-2 border-amber-600 text-amber-800 inline-flex items-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-amber-600" />
              Accountant — Commission &amp; Full Payment Report
            </button>
          )}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {user.role === "front_desk" && activeTab === "board" ? (
          <>
            {/* Front Desk KPI Row (NO commission figures shown) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-500" /> Active Rooms
                </p>
                <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                  {boardSummary?.activeOrdersCount ?? 0}
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" /> Ready / Delivering
                </p>
                <p className="text-2xl font-extrabold text-teal-700 mt-1 tabular-nums">
                  {boardSummary?.readyOrDeliveringCount ?? 0}
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1.5">
                  <Banknote className="w-3.5 h-3.5 text-emerald-600" /> Total Guest Charges
                </p>
                <p className="text-2xl font-extrabold text-emerald-800 mt-1 tabular-nums">
                  {fmtMoney(boardSummary?.totalGuestCharges ?? 0)}
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1.5">
                  <BedDouble className="w-3.5 h-3.5 text-indigo-600" /> Charge to Room
                </p>
                <p className="text-2xl font-extrabold text-indigo-800 mt-1 tabular-nums">
                  {fmtMoney(boardSummary?.chargeToRoomTotal ?? 0)}
                </p>
              </div>
            </div>

            {/* Filter Bar */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={roomSearch}
                  onChange={(e) => setRoomSearch(e.target.value)}
                  placeholder="Search room no., guest name, or order code..."
                  className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                />
              </div>

              <select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
              >
                <option value="all">All Statuses</option>
                <option value="pending_pickup">Pending Pickup</option>
                <option value="picked_up">Picked Up</option>
                <option value="washing">In Laundry Process</option>
                <option value="ready">Ready for Delivery</option>
                <option value="out_for_delivery">Out for Delivery</option>
                <option value="delivered">Delivered</option>
                <option value="cancelled">Cancelled</option>
              </select>

              <button
                type="button"
                onClick={loadBoardOrders}
                disabled={boardLoading}
                className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${boardLoading ? "animate-spin" : ""}`} />
                Refresh
              </button>

              <button
                type="button"
                onClick={openNewOrderModal}
                className="h-10 px-4 rounded-xl bg-emerald-900 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                New Order
              </button>
            </div>

            {/* Feedback Banner */}
            {photoFeedback && (
              <div
                className={`rounded-2xl px-4 py-3 text-xs font-bold flex items-center justify-between gap-3 border ${
                  photoFeedback.type === "ok"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                    : "bg-rose-50 border-rose-200 text-rose-700"
                }`}
              >
                <span>{photoFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setPhotoFeedback(null)}
                  className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Room Orders Table */}
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Room</th>
                      <th className="px-4 py-3">Guest / Order</th>
                      <th className="px-4 py-3">Items / Services</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Bag Photo</th>
                      <th className="px-4 py-3">Payment</th>
                      <th className="px-4 py-3 text-right">Total Charge</th>
                      <th className="px-4 py-3"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {boardOrders.map((order) => {
                      const expanded = expandedOrderId === order.id;
                      return (
                        <React.Fragment key={order.id}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="px-4 py-3.5">
                              <span className="inline-flex items-center justify-center min-w-[52px] px-2.5 py-1 rounded-lg bg-slate-900 text-white font-extrabold text-xs">
                                {order.roomNumber}
                              </span>
                            </td>
                            <td className="px-4 py-3.5">
                              <p className="font-bold text-slate-900">{order.guestName}</p>
                              <p className="text-[11px] font-mono text-slate-500">
                                {order.orderCode}
                                {order.billNo ? ` • ${order.billNo}` : ""}
                              </p>
                              <p className="text-[10px] text-slate-400">
                                {new Date(order.createdAt).toLocaleString("en-GB")}
                              </p>
                            </td>
                            <td className="px-4 py-3.5 max-w-[260px]">
                              <p className="text-slate-700 truncate">
                                {order.serviceSummary || "Laundry pickup"}
                              </p>
                            </td>
                            <td className="px-4 py-3.5">
                              <span
                                className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold border ${order.stage.badgeClass}`}
                              >
                                {order.stage.labelEn}
                              </span>
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="flex items-center gap-1.5">
                                {order.bagImageUrl && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewPhoto({
                                        url: order.bagImageUrl!,
                                        title: `Room ${order.roomNumber} — ${order.orderCode}`,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold hover:bg-emerald-100 cursor-pointer"
                                  >
                                    <ImageIcon className="w-3 h-3" />
                                    View
                                  </button>
                                )}
                                <label
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                                    order.bagImageUrl
                                      ? "border border-slate-200 text-slate-600 hover:bg-slate-100"
                                      : "bg-slate-900 text-white hover:bg-slate-800"
                                  }`}
                                >
                                  {uploadingPhotoOrderId === order.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Camera className="w-3 h-3" />
                                  )}
                                  {uploadingPhotoOrderId === order.id
                                    ? "Uploading..."
                                    : order.bagImageUrl
                                    ? "Retake"
                                    : "Take Photo"}
                                  <input
                                    type="file"
                                    accept="image/*"
                                    capture="environment"
                                    className="hidden"
                                    disabled={uploadingPhotoOrderId === order.id}
                                    onChange={(e) => {
                                      const f = e.target.files?.[0] || null;
                                      e.target.value = "";
                                      handleUploadBagPhoto(order, f);
                                    }}
                                  />
                                </label>
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                  order.paymentPreference === "charge_to_room"
                                    ? "bg-indigo-50 text-indigo-700"
                                    : "bg-slate-100 text-slate-700"
                                }`}
                              >
                                {order.paymentPreference === "charge_to_room"
                                  ? "Charge to Room"
                                  : "Guest Direct"}
                              </span>
                            </td>
                            <td className="px-4 py-3.5 text-right font-extrabold text-slate-900 tabular-nums">
                              {order.totalCharge > 0 ? fmtMoney(order.totalCharge) : "Pending"}
                              {!order.isPriceFinalized && order.totalCharge > 0 && (
                                <span className="block text-[10px] font-medium text-amber-600">
                                  Estimated
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedOrderId(expanded ? null : order.id)
                                }
                                className="p-1 rounded-lg hover:bg-slate-200 text-slate-500 cursor-pointer"
                              >
                                {expanded ? (
                                  <ChevronUp className="w-4 h-4" />
                                ) : (
                                  <ChevronDown className="w-4 h-4" />
                                )}
                              </button>
                            </td>
                          </tr>
                          {expanded && (
                            <tr className="bg-slate-50/80">
                              <td colSpan={8} className="px-6 py-4 space-y-3 text-xs">
                                <div className="flex flex-wrap gap-6">
                                  {order.guestPhone && (
                                    <div>
                                      <span className="text-slate-400 font-semibold">
                                        Phone:{" "}
                                      </span>
                                      <span className="font-bold text-slate-700">
                                        {order.guestPhone}
                                      </span>
                                    </div>
                                  )}
                                  {order.guestNote && (
                                    <div>
                                      <span className="text-slate-400 font-semibold">
                                        Note:{" "}
                                      </span>
                                      <span className="text-slate-700">{order.guestNote}</span>
                                    </div>
                                  )}
                                </div>
                                {order.bagImageUrl && (
                                  <div className="flex items-start gap-3">
                                    <img
                                      src={order.bagImageUrl}
                                      alt={`Laundry bag Room ${order.roomNumber}`}
                                      onClick={() =>
                                        setPreviewPhoto({
                                          url: order.bagImageUrl!,
                                          title: `Room ${order.roomNumber} — ${order.orderCode}`,
                                        })
                                      }
                                      className="w-24 h-24 object-cover rounded-xl border border-slate-200 cursor-pointer hover:opacity-90"
                                    />
                                    <div className="text-[11px] text-slate-500">
                                      <p className="font-bold text-slate-800">Uploaded Laundry Bag Photo</p>
                                      <p className="mt-0.5">Synced with That Laundry Shop system.</p>
                                    </div>
                                  </div>
                                )}

                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                  {/* Itemized Breakdown & Charges Summary */}
                                  <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                      Charge Breakdown (Initial Estimate vs. Final)
                                    </p>

                                    {order.items.length > 0 && (
                                      <div className="space-y-1.5 pb-2.5 border-b border-slate-100">
                                        {order.items.map((it, idx) => (
                                          <div
                                            key={idx}
                                            className="flex items-center justify-between gap-2 text-xs"
                                          >
                                            <span className="text-slate-700">
                                              {it.qty}
                                              {it.unit ? ` ${it.unit}` : "x"} {it.name}
                                              <span className="text-slate-400 ml-1 text-[10px]">
                                                (฿{Number(it.price || 0).toLocaleString("en-US")}/{it.unit || "u"})
                                              </span>
                                            </span>
                                            <span className="font-bold tabular-nums text-slate-900">
                                              {fmtMoney(it.total)}
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                    )}

                                    <div className="space-y-1.5 text-xs">
                                      <div className="flex justify-between text-slate-500">
                                        <span>Initial Estimated Charge</span>
                                        <span className="font-semibold tabular-nums">
                                          {fmtMoney(order.estimatedTotal)}
                                        </span>
                                      </div>
                                      <div className="flex justify-between text-slate-700">
                                        <span>Transport / Pickup &amp; Delivery Fee</span>
                                        <span className="font-bold tabular-nums">
                                          {order.deliveryFee > 0 ? fmtMoney(order.deliveryFee) : "Free"}
                                        </span>
                                      </div>
                                      {order.discount > 0 && (
                                        <div className="flex justify-between text-emerald-700">
                                          <span>Discount</span>
                                          <span className="font-bold tabular-nums">
                                            -{fmtMoney(order.discount)}
                                          </span>
                                        </div>
                                      )}
                                      <div className="flex justify-between pt-2 border-t border-slate-200 text-sm">
                                        <span className="font-extrabold text-slate-900">
                                          {order.isPriceFinalized ? "Final Charge" : "Current Estimate"}
                                        </span>
                                        <span className="font-extrabold text-emerald-800 tabular-nums">
                                          {fmtMoney(order.totalCharge)}
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  {/* Receipt / Proforma Invoice Card */}
                                  <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-3">
                                    <div className="space-y-2">
                                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                        Receipt / Proforma Invoice
                                      </p>
                                      <div className="flex flex-wrap items-center gap-2 text-xs">
                                        {order.proformaNumber && (
                                          <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono font-bold text-[11px]">
                                            {order.proformaNumber}
                                            {order.proformaRevision ? `-rev${order.proformaRevision}` : ""}
                                          </span>
                                        )}
                                        {order.billNo && (
                                          <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 border border-slate-200 font-mono font-bold text-[11px]">
                                            Bill: {order.billNo}
                                          </span>
                                        )}
                                        <span
                                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                            order.isPaid
                                              ? "bg-emerald-100 text-emerald-800"
                                              : "bg-amber-100 text-amber-800"
                                          }`}
                                        >
                                          {order.isPaid ? "PAID" : "UNPAID"}
                                        </span>
                                      </div>

                                      {order.billImageUrl ? (
                                        <div className="flex flex-wrap items-center gap-2 pt-1">
                                          <button
                                            type="button"
                                            onClick={() => setPreviewInvoiceOrder(order)}
                                            className="px-3 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-xs font-bold text-indigo-800 hover:bg-indigo-100 inline-flex items-center gap-1.5 cursor-pointer"
                                          >
                                            <ImageIcon className="w-3.5 h-3.5" />
                                            View Clean Invoice
                                          </button>
                                          <a
                                            href={order.billImageUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-500 hover:bg-slate-50 inline-flex items-center gap-1"
                                          >
                                            <ExternalLink className="w-3 h-3" />
                                            Original File
                                          </a>
                                        </div>
                                      ) : (
                                        <p className="text-[11px] text-slate-400">
                                          No uploaded receipt image yet — tap below to view or print the Proforma Invoice.
                                        </p>
                                      )}
                                    </div>

                                    <button
                                      type="button"
                                      onClick={() => handlePrintOrderInvoice(order)}
                                      className="w-full py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                      <FileSpreadsheet className="w-3.5 h-3.5" />
                                      View / Print Proforma Invoice
                                    </button>
                                  </div>
                                </div>

                                {/* Laundry Item Count (Synced live from Checker / QC) */}
                                <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                      Counted Laundry Items (Checker / QC)
                                    </p>
                                    <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-extrabold tabular-nums">
                                      Total Counted: {order.countedItems?.totalPieces ?? 0} pcs
                                    </span>
                                  </div>
                                  {order.countedItems && order.countedItems.lines.length > 0 ? (
                                    <div className="flex flex-wrap gap-2">
                                      {order.countedItems.lines.map((line, idx) => (
                                        <span
                                          key={idx}
                                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800"
                                        >
                                          <span className="font-extrabold text-indigo-700 tabular-nums">
                                            {line.count}×
                                          </span>
                                          <span>{line.label}</span>
                                          {line.serviceMode && (
                                            <span className="text-[10px] font-bold text-slate-400">
                                              ({line.serviceMode})
                                            </span>
                                          )}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-[11px] text-slate-400">
                                      Not counted yet — garments will appear here automatically once That Laundry Shop Checker counts the bag.
                                    </p>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                    {!boardLoading && boardOrders.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-12 text-center text-slate-400">
                          No room laundry orders found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : user.role === "accounts" ? (
          /* EXCLUSIVE HOTEL ACCOUNTS COMMISSION REPORT */
          <>
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <ShieldCheck className="w-6 h-6 text-amber-700 shrink-0" />
                <div>
                  <h2 className="text-sm font-extrabold text-amber-950">
                    Hotel Accounts Confidential Commission Ledger
                  </h2>
                  <p className="text-xs text-amber-800/90">
                    Exclusive view showing full guest order pricing, snapshotted referral
                    commission, and net settlement figures. Not visible to front desk staff.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={reportRows.length === 0}
                className="px-4 py-2 rounded-xl bg-amber-700 text-white text-xs font-bold hover:bg-amber-800 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>

            {/* Commission KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-bold uppercase text-slate-400">
                  Gross Full Pricing
                </p>
                <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                  {fmtMoney(reportSummary?.grossFullPrice ?? 0)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {reportSummary?.orderCount ?? 0} orders
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-amber-200 p-4">
                <p className="text-[11px] font-bold uppercase text-amber-700">
                  Total Commission Earned
                </p>
                <p className="text-2xl font-extrabold text-amber-800 mt-1 tabular-nums">
                  {fmtMoney(reportSummary?.totalCommission ?? 0)}
                </p>
                <p className="text-[11px] text-amber-700/80 mt-0.5">
                  Paid: {fmtMoney(reportSummary?.paidCommission ?? 0)}
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-bold uppercase text-slate-400">
                  Pending / Approved Comm.
                </p>
                <p className="text-2xl font-extrabold text-sky-800 mt-1 tabular-nums">
                  {fmtMoney(
                    (reportSummary?.pendingCommission ?? 0) +
                      (reportSummary?.approvedCommission ?? 0)
                  )}
                </p>
              </div>
              <div className="bg-white rounded-2xl border border-emerald-200 p-4">
                <p className="text-[11px] font-bold uppercase text-emerald-700">
                  Net Payable to TLS (Room Bill)
                </p>
                <p className="text-2xl font-extrabold text-emerald-800 mt-1 tabular-nums">
                  {fmtMoney(reportSummary?.chargeToRoomNetPayableToTls ?? 0)}
                </p>
              </div>
            </div>

            {/* Filters */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center gap-3">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 text-xs font-semibold"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 text-xs font-semibold"
              />
              <select
                value={commStatusFilter}
                onChange={(e) => setCommStatusFilter(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 text-xs font-semibold"
              >
                <option value="ALL">All Payout Status</option>
                <option value="PENDING">Pending</option>
                <option value="APPROVED">Approved</option>
                <option value="PAID">Paid</option>
              </select>
              <input
                type="text"
                value={reportRoomSearch}
                onChange={(e) => setReportRoomSearch(e.target.value)}
                placeholder="Filter room / guest / code..."
                className="flex-1 min-w-[180px] h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs"
              />
              <button
                type="button"
                onClick={loadCommissionReport}
                className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Apply
              </button>
            </div>

            {reportError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl p-4 text-xs font-bold">
                {reportError}
              </div>
            )}

            {/* Commission Table */}
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Date / Order</th>
                      <th className="px-4 py-3">Room / Guest</th>
                      <th className="px-4 py-3">Payment</th>
                      <th className="px-4 py-3">Laundry Status</th>
                      <th className="px-4 py-3 text-right">Full Price</th>
                      <th className="px-4 py-3 text-right">Rate</th>
                      <th className="px-4 py-3 text-right">Hotel Comm.</th>
                      <th className="px-4 py-3 text-right">Net to TLS</th>
                      <th className="px-4 py-3 text-center">Payout</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportRows.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <p className="font-mono font-bold text-slate-900">{r.orderCode}</p>
                          <p className="text-[10px] text-slate-400">
                            {new Date(r.createdAt).toLocaleDateString("en-GB")}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-bold text-slate-900 uppercase">RM {r.roomNumber}</span>
                          <span className="block text-[11px] text-slate-500">{r.guestName}</span>
                        </td>
                        <td className="px-4 py-3 text-[11px] font-semibold">
                          {r.paymentPreference === "charge_to_room"
                            ? "Charge to Room"
                            : "Guest Direct"}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${r.stage.badgeClass}`}
                          >
                            {r.stage.labelEn}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums">
                          {fmtMoney(r.fullPrice)}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-600 tabular-nums">
                          {r.commissionType === "price_diff"
                            ? "Std − Member"
                            : r.commissionType === "fixed"
                            ? `฿${r.commissionValue}/ord`
                            : `${r.commissionValue}%`}
                        </td>
                        <td className="px-4 py-3 text-right font-extrabold text-amber-800 tabular-nums">
                          {fmtMoney(r.commissionAmount)}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-emerald-800 tabular-nums">
                          {r.paymentPreference === "charge_to_room"
                            ? fmtMoney(r.netToTls)
                            : "-"}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              r.commissionStatus === "PAID"
                                ? "bg-emerald-100 text-emerald-800"
                                : r.commissionStatus === "APPROVED"
                                ? "bg-sky-100 text-sky-800"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {r.commissionStatus}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {!reportLoading && reportRows.length === 0 && (
                      <tr>
                        <td colSpan={9} className="px-4 py-12 text-center text-slate-400">
                          No orders match the selected filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : null}
      </main>

      {/* Manual Order Modal (Reception only) */}
      {showNewOrderModal && user.role === "front_desk" && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setShowNewOrderModal(false)}
        >
          <div
            className="bg-white rounded-3xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-white z-10 flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">
                  Create Guest Laundry Order
                </h2>
                <p className="text-[11px] text-slate-500">
                  Walk-in / concierge drop-off for {user.hotelName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewOrderModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateManualOrder} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Room No. *</label>
                  <input
                    type="text"
                    required
                    value={newOrderRoom}
                    onChange={(e) => setNewOrderRoom(e.target.value)}
                    placeholder="402"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 font-bold"
                  />
                </div>
                <div className="col-span-2">
                  <label className="font-bold text-slate-700 block mb-1">Guest Name *</label>
                  <input
                    type="text"
                    required
                    value={newOrderGuest}
                    onChange={(e) => setNewOrderGuest(e.target.value.toUpperCase())}
                    placeholder="GUEST FULL NAME"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 uppercase"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">
                    Phone / WhatsApp (Optional)
                  </label>
                  <input
                    type="tel"
                    value={newOrderPhone}
                    onChange={(e) => setNewOrderPhone(e.target.value)}
                    placeholder="+66 ..."
                    className="w-full h-10 px-3 rounded-xl border border-slate-200"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Turnaround Speed</label>
                  <select
                    value={newOrderExpress}
                    onChange={(e) => setNewOrderExpress(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white font-semibold"
                  >
                    <option value="standard">Standard (Next Day before 18:00)</option>
                    <option value="express_50">Express +50% (Same Day before 18:00)</option>
                    <option value="express_100">Super Express +100% (Same Day Priority)</option>
                  </select>
                </div>
              </div>

              {/* Service Type */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-700">Service Type</label>
                  {newOrderMixed && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                      Multi-select enabled
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {HOTEL_SERVICE_TYPES.map((st) => {
                    const active = newOrderServices.includes(st.id);
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => toggleNewOrderService(st.id)}
                        className={`px-3 py-1.5 rounded-full font-bold border cursor-pointer ${
                          active
                            ? "bg-emerald-900 text-white border-emerald-900"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:border-emerald-400"
                        }`}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={toggleNewOrderMixed}
                    className={`px-3 py-1.5 rounded-full font-bold border cursor-pointer ${
                      newOrderMixed
                        ? "bg-amber-600 text-white border-amber-600"
                        : "bg-amber-50 text-amber-900 border-amber-300"
                    }`}
                  >
                    Mixed Service
                  </button>
                </div>
              </div>

              {/* Auto-filtered Prices */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2">
                <p className="text-[11px] font-bold text-slate-700">
                  Items / Weight (Optional — leave blank for price on inspection)
                </p>
                <div className="divide-y divide-slate-200 max-h-52 overflow-y-auto pr-1">
                  {matchedModalCatalog.map((item) => {
                    const qty = newOrderQty[item.id] || 0;
                    const kilo = isKilo(item);
                    return (
                      <div key={item.id} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">
                            {item.nameEn || item.name}
                          </p>
                          <p className="text-[10px] text-slate-500">
                            ฿{item.price.toLocaleString()} / {kilo ? "kg • Min. 2 kg" : item.unit}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setNewOrderQty((prev) => {
                                const cur = prev[item.id] || 0;
                                const next = kilo
                                  ? cur <= 2 ? 0 : Math.round((cur - 0.5) * 10) / 10
                                  : Math.max(0, cur - 1);
                                if (next <= 0) {
                                  const copy = { ...prev };
                                  delete copy[item.id];
                                  return copy;
                                }
                                return { ...prev, [item.id]: next };
                              })
                            }
                            disabled={qty === 0}
                            className="w-6 h-6 rounded-full border border-slate-300 flex items-center justify-center disabled:opacity-30 cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          {kilo ? (
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.1"
                              min="0"
                              max="500"
                              value={qty === 0 ? "" : qty}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                setNewOrderQty((prev) => {
                                  if (!Number.isFinite(val) || val <= 0) {
                                    const copy = { ...prev };
                                    delete copy[item.id];
                                    return copy;
                                  }
                                  return { ...prev, [item.id]: Math.min(500, val) };
                                });
                              }}
                              placeholder="0.0"
                              className="w-14 h-7 px-1.5 rounded-lg border border-slate-300 bg-white text-center font-bold tabular-nums"
                            />
                          ) : (
                            <span className="w-6 text-center font-bold tabular-nums">{qty}</span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setNewOrderQty((prev) => {
                                const cur = prev[item.id] || 0;
                                const next = kilo
                                  ? cur === 0 ? 2 : Math.round((cur + 0.5) * 10) / 10
                                  : cur + 1;
                                return { ...prev, [item.id]: next };
                              })
                            }
                            className="w-6 h-6 rounded-full bg-emerald-900 text-white flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {hotelPaymentMode === "both" && (
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Payment Method</label>
                  <select
                    value={newOrderPayment}
                    onChange={(e) =>
                      setNewOrderPayment(e.target.value as "charge_to_room" | "guest_direct")
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white font-semibold"
                  >
                    <option value="charge_to_room">Charge to Hotel Room</option>
                    <option value="guest_direct">Guest Pays TLS Directly</option>
                  </select>
                </div>
              )}

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Special Instructions / Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={newOrderNote}
                  onChange={(e) => setNewOrderNote(e.target.value)}
                  placeholder="Guest requests, stains, delicate care..."
                  className="w-full p-2.5 rounded-xl border border-slate-200"
                />
              </div>

              {/* Estimation-Only Disclaimer */}
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start gap-2 text-amber-950">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <p className="text-[11px] leading-relaxed">
                  <strong>Estimated Pricing Only:</strong> All totals entered here are
                  estimates only. Actual charges will be finalized by{" "}
                  <strong>That Laundry Shop</strong> once the laundry arrives at our
                  premises for weighing and inspection.
                </p>
              </div>

              {newOrderError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl p-3 font-bold">
                  {newOrderError}
                </div>
              )}

              <div className="flex items-center justify-between pt-3 border-t border-slate-200">
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-400">
                    {modalSubtotal > 0 ? "Est. Guest Total" : "Pickup / Delivery Fee"}
                  </p>
                  <p className="text-base font-extrabold text-emerald-900 tabular-nums">
                    {modalSubtotal > 0
                      ? fmtMoney(modalEstTotal)
                      : hotelDeliveryFee > 0
                      ? `TBD + ${fmtMoney(hotelDeliveryFee)}`
                      : "TBD (Price on Inspection)"}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewOrderModal(false)}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingOrder}
                    className="px-5 py-2.5 rounded-xl bg-emerald-900 text-white font-bold hover:bg-emerald-800 disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {creatingOrder && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Create Order
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Simplified Proforma Invoice Modal (Clean layout with BIG Grand Total) */}
      {previewInvoiceOrder && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => setPreviewInvoiceOrder(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {previewInvoiceOrder.proformaNumber ? "Proforma Invoice" : "Laundry Summary"}
                </p>
                <p className="text-sm font-extrabold font-mono text-slate-900">
                  {previewInvoiceOrder.proformaNumber || previewInvoiceOrder.orderCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewInvoiceOrder(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* Guest & Room */}
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-extrabold text-slate-900">
                    {previewInvoiceOrder.guestName}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {user.hotelName}
                  </p>
                </div>
                <span className="px-3 py-1 rounded-xl bg-slate-900 text-white text-xs font-extrabold shrink-0">
                  Room {previewInvoiceOrder.roomNumber}
                </span>
              </div>

              {/* Simplified Line Items */}
              <div className="border-t border-b border-slate-100 py-3 space-y-2 text-xs">
                {previewInvoiceOrder.items.length > 0 ? (
                  previewInvoiceOrder.items.map((it, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-3">
                      <span className="text-slate-700 font-medium">
                        {it.name}{" "}
                        <span className="text-slate-400">
                          ({it.qty}
                          {it.unit ? ` ${it.unit}` : "x"} × ฿{Number(it.price || 0).toLocaleString("en-US")})
                        </span>
                      </span>
                      <span className="font-bold text-slate-900 tabular-nums shrink-0">
                        {fmtMoney(it.total)}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-slate-500">{previewInvoiceOrder.serviceSummary || "Laundry service"}</p>
                )}

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-dashed border-slate-200 text-slate-600">
                  <span>Pickup &amp; Delivery Fee</span>
                  <span className="font-semibold tabular-nums">
                    {previewInvoiceOrder.deliveryFee > 0
                      ? fmtMoney(previewInvoiceOrder.deliveryFee)
                      : "Free"}
                  </span>
                </div>

                {previewInvoiceOrder.discount > 0 && (
                  <div className="flex items-center justify-between gap-3 text-emerald-700">
                    <span>Discount</span>
                    <span className="font-bold tabular-nums">
                      -{fmtMoney(previewInvoiceOrder.discount)}
                    </span>
                  </div>
                )}
              </div>

              {/* BIG Grand Total */}
              <div className="bg-slate-900 text-white rounded-2xl p-5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    Grand Total
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Includes VAT 7% (฿
                    {((previewInvoiceOrder.totalCharge * 7) / 107).toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                    )
                  </p>
                </div>
                <p className="text-3xl font-black tracking-tight tabular-nums">
                  {fmtMoney(previewInvoiceOrder.totalCharge)}
                </p>
              </div>

              <p className="text-[11px] text-slate-400 text-center">
                This is a proforma invoice, not an official tax receipt.
              </p>

              <button
                type="button"
                onClick={() => handlePrintOrderInvoice(previewInvoiceOrder)}
                className="w-full py-3 rounded-xl bg-emerald-800 text-white text-xs font-bold hover:bg-emerald-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Print Full Proforma Invoice
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bag Photo Lightbox Preview */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <p className="text-xs font-extrabold text-slate-900">{previewPhoto.title}</p>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-50">
              <img
                src={previewPhoto.url}
                alt={previewPhoto.title}
                className="w-full max-h-[70vh] object-contain rounded-xl"
              />
            </div>
            <div className="px-4 py-2.5 flex justify-end border-t border-slate-200">
              <a
                href={previewPhoto.url}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-emerald-800 hover:underline inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Full Size
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
