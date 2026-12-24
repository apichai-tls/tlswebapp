/* eslint-disable */
"use client";


import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Search, 
  ShoppingCart, 
  User, 
  UserPlus,
  Plus, 
  Minus, 
  ArrowLeft,
  Trash2, 
  CreditCard, 
  Banknote, 
  Zap, 
  Shirt, 
  WashingMachine, 
  Layers, 
  PackageCheck,
  CheckCircle2,
  X,
  Eye,
  Bed,
  Sparkles,
  ShoppingBag,
  Footprints,
  Icon,
  FolderOpen,
  Wallet,
  Loader2,
  ShieldAlert,
  XCircle,
  Check,
  History,
  RefreshCw,
  Store,
  Clock,
  Truck,
  MapPin,
  Building,
  Receipt,
  Ticket,
  Lock,
  QrCode,
  Copy
} from "lucide-react";
import { OnlinePaymentDialog } from "@/components/online-payment-dialog";
import { WisePaymentDialog } from "@/components/wise-payment-dialog";
import { trousers, skirt, dress, socks } from "@lucide/lab";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogFooter 
} from "@/components/ui/dialog";
import { 
  customerStore,
  priceListStore,
  jobStore, 
  riderStore, 
  serviceStore,
  shopStore,
  settingsStore,
  shiftStore,
  walletApprovalStore,
  poiStore,
  getDirectDistance,
  type Customer, 
  type CustomerCoupon,
  type ServiceType,
  type ServiceItem,
  type Job,
  type CashierShift,
  type LatLng
} from "@/lib/store";
import { getCustomerCouponsAction, evaluateAndIssuePromotionCouponsAction, getPromotionCampaignsAction } from "@/actions/db";
import {
  type PromotionCampaign,
  type InstantRuleConfig,
  DEFAULT_PROMOTION_CAMPAIGNS,
  isItemMatchingCategory,
  calculateInstantCampaignDiscount,
  getCategoryLabel,
  getCategoryIcon,
  resolveEffectiveCategory,
  WINTER_BEDDING_PROMO_PRICE,
  WINTER_BEDDING_CAMPAIGN_ID,
  isWinterBeddingPromoItem,
  cartHasWinterBeddingPromo,
  hasCustomerUsedWinterBeddingPromo,
} from "@/lib/promotions";
import { getRoute } from "@/lib/map-api";
import { toast } from "sonner";
import { format } from "date-fns";
import { useSyncExternalStore } from "react";
import { useCustomers } from "@/lib/use-customers";
import { useAuth } from "@/providers/auth-provider";
import { getUserAssignedBranchIds } from "@/components/branch-filter-dropdown";
import { useJobs } from "@/lib/use-jobs";
import { AdminCustomerDialog } from "@/components/admin-customer-dialog";
import { generatePromptPayPayload } from "@/lib/promptpay";
import { A5ReceiptDialog } from "@/components/a5-receipt-dialog";
import { ThermalReceiptDialog, formatJobToReceiptData } from "@/components/thermal-receipt-dialog";
import { cleanProformaNumber, formatProformaNumber, generateProformaBaseNumber, generateReceiptNumber, isWalletExpired, calculateWalletExpiryDate, findMatchingCustomer, isValidPhoneNumber, safeCeil, roundGrandTotal, formatJobDisplayId, computeCartHash, matchCustomerSearch, formatBaht, formatCustomerFullAddress, isJobFullyPaid, getJobPaymentBreakdown, formatReceiptCustomerPhone, isExpressIncludedInItemPrice, computeExpressEligibleSubtotal } from "@/lib/utils";
import { getActivePaymentChannels, mapChannelNameToMethod } from "@/lib/payment-channels";



const cleanRemarkForDisplay = (rawRemark: string | null | undefined) => {
  if (!rawRemark) return "";
  return rawRemark
    .split(" | ")
    .filter(part => !part.startsWith("VAT:") && !part.startsWith("Express") && !part.startsWith("Promo:") && !part.startsWith("Proforma:"))
    .join(" | ")
    .trim();
};

const normalizeVatType = (type?: string | null): "none" | "inclusive" | "exclusive" => {
  return type === "inclusive" || type === "exclusive" ? type : "none";
};

const playAudioFeedback = (type: "click" | "success" | "delete") => {
  try {
    const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === "click") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(1200, ctx.currentTime);
      gain.gain.setValueAtTime(0.04, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.04);
      osc.start();
      osc.stop(ctx.currentTime + 0.04);
    } else if (type === "success") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(900, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);
      osc.start();
      osc.stop(ctx.currentTime + 0.06);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(1400, ctx.currentTime + 0.06);
      gain2.gain.setValueAtTime(0.06, ctx.currentTime + 0.06);
      gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
      osc2.start(ctx.currentTime + 0.06);
      osc2.stop(ctx.currentTime + 0.16);
    } else if (type === "delete") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(320, ctx.currentTime);
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);
      osc.start();
      osc.stop(ctx.currentTime + 0.1);
    }
  } catch (e) {
    // browser blocked audio
  }
};

const getTomorrowDateTimeString = (baseDate?: Date) => {
  const d = baseDate ? new Date(baseDate) : new Date(Date.now() + 86400000);
  d.setMinutes(0, 0, 0);
  
  const pad = (num: number) => String(num).padStart(2, '0');
  const year = d.getFullYear();
  const month = pad(d.getMonth() + 1);
  const date = pad(d.getDate());
  const hours = pad(d.getHours());
  const minutes = pad(d.getMinutes());
  
  return `${year}-${month}-${date}T${hours}:${minutes}`;
};

const formatDateTimeLocalString = (val: string) => {
  if (!val) return "-";
  const [datePart, timePart] = val.split('T');
  if (!datePart || !timePart) return val;
  const dateSplit = datePart.split('-');
  if (dateSplit.length !== 3) return val;
  const [year, month, day] = dateSplit;
  return `${day}/${month}/${year} ${timePart}`;
};

const CalendarIcon = ({ size = 10, className = "" }: { size?: number; className?: string }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M8 2v4" />
    <path d="M16 2v4" />
    <rect width="18" height="18" x="3" y="4" rx="2" />
    <path d="M3 10h18" />
  </svg>
);

const isCollectionDateEdited = (createdAt: Date | string, deliveryScheduledAt: Date | string | null | undefined) => {
  if (!deliveryScheduledAt) return false;
  const created = new Date(createdAt);
  const scheduled = new Date(deliveryScheduledAt);
  if (isNaN(created.getTime()) || isNaN(scheduled.getTime())) return false;

  const defaultUnrounded = new Date(created.getTime() + 86400000);
  const diffUnrounded = Math.abs(scheduled.getTime() - defaultUnrounded.getTime());
  if (diffUnrounded < 120000) return false;

  const defaultRounded = new Date(created.getTime() + 86400000);
  defaultRounded.setMinutes(0, 0, 0);
  const diffRounded = Math.abs(scheduled.getTime() - defaultRounded.getTime());
  if (diffRounded < 120000) return false;

  return true;
};

const getProductIcon = (iconName: string | null | undefined, name: string, nameEn?: string | null, category?: string) => {
  if (iconName === "washing_machine") return <WashingMachine className="text-sky-600" size={16} />;
  if (iconName === "shirt") return <Shirt className="text-amber-500" size={16} />;
  if (iconName === "bed") return <Bed className="text-emerald-600" size={16} />;
  if (iconName === "sparkles") return <Sparkles className="text-purple-600" size={16} />;
  if (iconName === "shopping_bag") return <ShoppingBag className="text-indigo-500" size={16} />;
  if (iconName === "footprints") return <Footprints className="text-amber-700" size={16} />;
  if (iconName === "zap") return <Zap className="text-purple-500" size={16} />;
  if (iconName === "trousers") return <Icon iconNode={trousers} size={16} className="text-amber-600" />;
  if (iconName === "skirt") return <Icon iconNode={skirt} size={16} className="text-pink-600" />;
  if (iconName === "dress") return <Icon iconNode={dress} size={16} className="text-indigo-600" />;
  if (iconName === "socks") return <Icon iconNode={socks} size={16} className="text-teal-600" />;

  if (iconName === "wallet") return <Wallet className="text-emerald-500" size={16} />;

  // Fallback to dynamic keyword matching if no custom icon selected
  const text = `${name} ${nameEn || ""} ${category || ""}`.toLowerCase();
  
  if (text.includes("topup") || text.includes("เติมเงิน")) {
    return <Wallet className="text-emerald-500" size={16} />;
  }
  if (text.includes("ซักแห้ง") || text.includes("dry clean") || text.includes("dry-clean")) {
    return <Sparkles className="text-purple-600" size={16} />;
  }
  if (text.includes("รองเท้า") || text.includes("shoe") || text.includes("sneaker")) {
    return <Footprints className="text-amber-700" size={16} />;
  }
  if (text.includes("กระเป๋า") || text.includes("bag") || text.includes("backpack")) {
    return <ShoppingBag className="text-indigo-500" size={16} />;
  }
  if (text.includes("ห่ม") || text.includes("นวม") || text.includes("เตียง") || text.includes("ปลอกหมอน") || text.includes("duvet") || text.includes("blanket") || text.includes("pillow") || text.includes("bed") || text.includes("sheet")) {
    return <Bed className="text-emerald-600" size={16} />;
  }
  if (text.includes("กางเกง") || text.includes("pants") || text.includes("trousers") || text.includes("jean") || text.includes("ยีนส์")) {
    return <Icon iconNode={trousers} size={16} className="text-amber-600" />;
  }
  if (text.includes("กระโปรง") || text.includes("skirt")) {
    return <Icon iconNode={skirt} size={16} className="text-pink-600" />;
  }
  if (text.includes("เดรส") || text.includes("ชุดแซก") || text.includes("dress") || text.includes("gown")) {
    return <Icon iconNode={dress} size={16} className="text-indigo-600" />;
  }
  if (text.includes("ถุงเท้า") || text.includes("sock") || text.includes("socks")) {
    return <Icon iconNode={socks} size={16} className="text-teal-600" />;
  }
  if (text.includes("เสื้อ") || text.includes("เชิ้ต") || text.includes("สูท") || text.includes("shirt") || text.includes("suit") || text.includes("coat")) {
    return <Shirt className="text-amber-500" size={16} />;
  }
  if (text.includes("ซัก") || text.includes("อบ") || text.includes("wash") || text.includes("dry") || text.includes("laundry")) {
    return <WashingMachine className="text-sky-600" size={16} />;
  }
  
  return <Zap className="text-purple-500" size={16} />;
};

interface CartItem {
  id: string;
  name: string;
  nameEn?: string | null;
  price: number;
  basePrice: number; // To track original rate vs override
  quantity: number;
  category?: string;
  unit?: string; // 'kg' for KILO items, 'pcs' for regular
}

interface AdminPOSProps {
  preselectedCustomer?: Customer | null;
  preselectedCategory?: string | null;
  onClearPreselected?: () => void;
}

interface ShiftHistoryDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  isLoading: boolean;
  shifts: CashierShift[];
  currentLanguage: "th" | "en";
}

function ShiftHistoryDialog({
  isOpen,
  onOpenChange,
  isLoading,
  shifts,
  currentLanguage
}: ShiftHistoryDialogProps) {
  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl p-5 max-h-[85vh] overflow-y-auto bg-card border border-border shadow-2xl rounded-2xl">
        <DialogHeader className="shrink-0 mb-3 border-b border-border pb-3">
          <DialogTitle className="text-base font-black text-foreground flex items-center gap-2">
            <History className="text-blue-500" size={18} />
            <span>
              {currentLanguage === "en" ? "Cashier Shift History" : "ประวัติกะและลิ้นชักเก็บเงิน"}
            </span>
          </DialogTitle>
        </DialogHeader>

        {isLoading ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2">
            <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
            <p className="text-xs text-muted-foreground font-semibold">
              {currentLanguage === "en" ? "Loading shift history..." : "กำลังโหลดประวัติกะ..."}
            </p>
          </div>
        ) : shifts.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted-foreground/60 border border-dashed border-border rounded-xl">
            {currentLanguage === "en" ? "No closed shifts found." : "ไม่พบประวัติการปิดกะในระบบ"}
          </div>
        ) : (
          <div className="space-y-4">
            {shifts.map((shift) => {
              const openDateStr = shift.openedAt ? format(new Date(shift.openedAt), "dd/MM/yyyy HH:mm") : "-";
              const closeDateStr = shift.closedAt ? format(new Date(shift.closedAt), "dd/MM/yyyy HH:mm") : "-";
              const discrepancy = shift.shortageOverage || 0;
              
              return (
                <div key={shift.id} className="p-4 bg-muted/20 border border-border/80 rounded-xl space-y-3 shadow-sm hover:border-blue-500/25 transition-all text-left">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-black text-foreground">
                          Shift #{shift.id.split('-')[0].toUpperCase()}
                        </span>
                        <Badge variant="outline" className="text-[8.5px] font-bold py-0.5 px-1.5 bg-blue-500/10 text-blue-600 dark:text-blue-400 border-none shadow-none uppercase">
                          {shift.userName}
                        </Badge>
                      </div>
                      <div className="text-[10px] text-muted-foreground font-medium">
                        {currentLanguage === "en" ? "Opened:" : "เปิดกะ:"} {openDateStr} | {currentLanguage === "en" ? "Closed:" : "ปิดกะ:"} {closeDateStr}
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-[10px] text-muted-foreground font-semibold">
                        {currentLanguage === "en" ? "Drawer Discrepancy" : "ยอดต่างลิ้นชัก"}
                      </div>
                      {discrepancy === 0 ? (
                        <Badge variant="outline" className="text-[9px] font-bold py-0.5 px-2 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-none shadow-none">
                          {currentLanguage === "en" ? "Balanced" : "ยอดตรงพอดี"}
                        </Badge>
                      ) : discrepancy < 0 ? (
                        <Badge variant="outline" className="text-[9px] font-bold py-0.5 px-2 bg-red-500/10 text-red-600 dark:text-red-400 border-none shadow-none">
                          {currentLanguage === "en" ? `Shortage: -฿${Math.abs(discrepancy).toLocaleString()}` : `เงินขาด: -฿${Math.abs(discrepancy).toLocaleString()}`}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[9px] font-bold py-0.5 px-2 bg-amber-500/10 text-amber-600 dark:text-amber-400 border-none shadow-none">
                          {currentLanguage === "en" ? `Overage: +฿${discrepancy.toLocaleString()}` : `เงินเกิน: +฿${discrepancy.toLocaleString()}`}
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                    <div>
                      <span className="text-muted-foreground block text-[10px] font-bold uppercase tracking-wider">
                        {currentLanguage === "en" ? "Starting float" : "เงินตั้งต้นกะ"}
                      </span>
                      <span className="font-mono font-black text-foreground">
                        ฿{(shift.startingCash || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px] font-bold uppercase tracking-wider">
                        {currentLanguage === "en" ? "Expected Cash" : "เงินสดสุทธิในกะ"}
                      </span>
                      <span className="font-mono font-black text-foreground">
                        ฿{(shift.expectedCash || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px] font-bold uppercase tracking-wider">
                        {currentLanguage === "en" ? "Actual Counted" : "เงินสดนับจริง"}
                      </span>
                      <span className="font-mono font-black text-foreground text-emerald-600 dark:text-emerald-400">
                        ฿{(shift.actualCash || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[10px] font-bold uppercase tracking-wider">
                        {currentLanguage === "en" ? "Total sales" : "ยอดขายรวมทุกช่องทาง"}
                      </span>
                      <span className="font-mono font-black text-foreground text-blue-600 dark:text-blue-400">
                        ฿{((shift.cashSales || 0) + (shift.transferSales || 0) + (shift.cardSales || 0) + (shift.creditSales || 0)).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>

                  {/* Sales Breakdown */}
                  <div className="bg-muted/30 p-2.5 rounded-lg border border-border/40 text-[10.5px] space-y-1">
                    <span className="font-bold text-foreground block">
                      {currentLanguage === "en" ? "Sales Breakdown by Payment Method:" : "ยอดขายจำแนกตามช่องทางชำระเงิน:"}
                    </span>
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-muted-foreground font-mono">
                      <div className="flex justify-between">
                        <span>- Cash (เงินสด):</span>
                        <span className="font-bold text-foreground">฿{(shift.cashSales || 0).toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>- Bank Transfer (เงินโอน):</span>
                        <span className="font-bold text-foreground">฿{(shift.transferSales || 0).toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>- Credit Card (บัตร):</span>
                        <span className="font-bold text-foreground">฿{(shift.cardSales || 0).toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>- Wallet Deduct (กระเป๋าสมาชิก):</span>
                        <span className="font-bold text-foreground">฿{(shift.creditSales || 0).toLocaleString()}</span>
                      </div>
                    </div>
                  </div>

                  {/* Shift Notes */}
                  {shift.notes !== undefined && shift.notes !== null && (
                    <div className="text-[10px] text-muted-foreground bg-muted/40 p-2 rounded-lg leading-relaxed border border-dashed border-border/50">
                      <span className="font-bold text-foreground block mb-0.5">
                        {currentLanguage === "en" ? "Closing Cashier Notes:" : "บันทึกสรุปยอดปิดกะ:"}
                      </span>
                      {shift.notes || (currentLanguage === "en" ? "No notes entered." : "ไม่มีการระบุบันทึกข้อความ")}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <DialogFooter className="pt-3 border-t border-border mt-2">
          <Button
            type="button"
            onClick={() => onOpenChange(false)}
            className="h-9 font-bold text-xs bg-neutral-800 hover:bg-neutral-700 text-white rounded-xl cursor-pointer"
          >
            {currentLanguage === "en" ? "Close" : "ปิดหน้าต่าง"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ActiveShiftDetailsDialogProps {
  shift: CashierShift | null;
  shopName: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSwitchBranch?: () => void;
  currentLanguage: string;
  isUserAdmin: boolean;
  currentUserId?: string;
  stats?: {
    cashSales: number;
    transferSales: number;
    cardSales: number;
    creditSales: number;
    expectedCash: number;
    totalOrders: number;
  };
}

function ActiveShiftDetailsDialog({
  shift,
  shopName,
  isOpen,
  onOpenChange,
  onSwitchBranch,
  currentLanguage,
  isUserAdmin,
  currentUserId,
  stats
}: ActiveShiftDetailsDialogProps) {
  if (!shift) return null;

  const isOwnShift = shift.userId === currentUserId;
  const openTime = shift.openedAt ? format(new Date(shift.openedAt), "dd/MM/yyyy HH:mm น.") : "-";
  const totalShiftRevenue = (stats?.cashSales || 0) + (stats?.transferSales || 0) + (stats?.cardSales || 0) + (stats?.creditSales || 0);

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-5 bg-card border border-border shadow-2xl rounded-2xl">
        <DialogHeader className="shrink-0 mb-2 border-b border-border pb-3">
          <DialogTitle className="text-base font-black text-foreground flex items-center gap-2">
            <Store className="text-primary" size={18} />
            {currentLanguage === "en" ? `Active Shift Details - ${shopName}` : `รายละเอียดกะที่เปิดอยู่ - ${shopName}`}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 my-2">
          {!isOwnShift && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/40 rounded-xl text-rose-800 dark:text-rose-200 text-xs font-medium leading-relaxed flex items-start gap-2">
              <ShieldAlert className="text-rose-500 shrink-0 mt-0.5" size={16} />
              <div>
                <span className="font-bold">
                  {currentLanguage === "en" ? "Active Cashier Session Detected" : "พบค้างกะโดยพนักงานท่านอื่น"}
                </span>
                <p className="text-[11px] opacity-90 mt-0.5">
                  {currentLanguage === "en" 
                    ? `A cashier shift is currently active by ${shift.userName}. You cannot perform transactions or open a new shift until this shift is closed.`
                    : `มีรอบกะกำลังเปิดใช้งานทิ้งไว้อยู่โดยพนักงาน "${shift.userName}" คุณไม่สามารถทำรายการหรือเปิดกะใหม่ได้จนกว่าจะปิดกะนี้`}
                </p>
              </div>
            </div>
          )}

          <div className="bg-muted/40 p-3.5 rounded-xl border border-border/60 space-y-2.5 text-xs font-semibold">
            <div className="flex justify-between items-center pb-2 border-b border-border/40">
              <span className="text-muted-foreground">{currentLanguage === "en" ? "Cashier Staff:" : "พนักงานที่เปิดกะ:"}</span>
              <span className="font-bold text-foreground text-sm flex items-center gap-1.5">
                <User size={14} className="text-primary" />
                {shift.userName}
              </span>
            </div>

            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">{currentLanguage === "en" ? "Opened Time:" : "เวลาที่เปิดกะ:"}</span>
              <span className="font-bold text-foreground flex items-center gap-1">
                <Clock size={13} className="text-muted-foreground" />
                {openTime}
              </span>
            </div>

            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">{currentLanguage === "en" ? "Starting Float Cash:" : "เงินทอนเริ่มต้น:"}</span>
              <span className="font-bold text-foreground">
                ฿{(shift.startingCash || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </span>
            </div>

            {/* Cash in Drawer Box */}
            <div className="bg-emerald-50 dark:bg-emerald-950/40 p-3 rounded-xl border border-emerald-250 dark:border-emerald-900/60 flex justify-between items-center my-2 shadow-sm">
              <div className="flex items-center gap-2">
                <Banknote size={20} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div className="flex flex-col">
                  <span className="text-emerald-950 dark:text-emerald-200 font-extrabold text-xs">
                    {currentLanguage === "en" ? "Cash in Drawer:" : "เงินสดในลิ้นชักปัจจุบัน:"}
                  </span>
                  <span className="text-[9.5px] text-emerald-700/80 dark:text-emerald-400/80 font-medium">
                    (เงินทอนเริ่มต้น + ยอดขายเงินสด)
                  </span>
                </div>
              </div>
              <span className="font-black text-emerald-600 dark:text-emerald-400 text-base">
                ฿{(stats?.expectedCash || shift.startingCash || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </span>
            </div>

            {/* Payment channel breakdown */}
            {stats && (
              <div className="pt-2 border-t border-border/40 space-y-2">
                <div className="flex justify-between items-center text-[10.5px] font-bold text-muted-foreground uppercase tracking-wider mb-1">
                  <span>{currentLanguage === "en" ? "Sales Breakdown by Channel" : "ยอดขายแยกตามช่องทาง"}</span>
                  <span className="text-primary text-[10px]">({stats.totalOrders} {currentLanguage === "en" ? "orders" : "ออเดอร์"})</span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-background/80 p-2 rounded-lg border border-border/50 flex justify-between items-center">
                    <span className="text-muted-foreground flex items-center gap-1 font-medium text-[11px]">💵 เงินสด</span>
                    <span className="font-bold text-foreground">฿{stats.cashSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                  <div className="bg-background/80 p-2 rounded-lg border border-border/50 flex justify-between items-center">
                    <span className="text-muted-foreground flex items-center gap-1 font-medium text-[11px]">📱 เงินโอน</span>
                    <span className="font-bold text-foreground">฿{stats.transferSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                  <div className="bg-background/80 p-2 rounded-lg border border-border/50 flex justify-between items-center">
                    <span className="text-muted-foreground flex items-center gap-1 font-medium text-[11px]">💳 บัตรเครดิต</span>
                    <span className="font-bold text-foreground">฿{stats.cardSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                  <div className="bg-background/80 p-2 rounded-lg border border-border/50 flex justify-between items-center">
                    <span className="text-muted-foreground flex items-center gap-1 font-medium text-[11px]">👤 หักสมาชิก</span>
                    <span className="font-bold text-foreground">฿{stats.creditSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>
                </div>

                <div className="flex justify-between items-center pt-2 border-t border-border/40 text-xs font-black">
                  <span className="text-foreground">{currentLanguage === "en" ? "Total Shift Revenue:" : "รวมยอดขายกะนี้:"}</span>
                  <span className="text-primary text-sm font-black">
                    ฿{totalShiftRevenue.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            )}

            {shift.notes && (
              <div className="flex justify-between items-start pt-2 border-t border-border/40">
                <span className="text-muted-foreground shrink-0">{currentLanguage === "en" ? "Shift Notes:" : "หมายเหตุการเปิดกะ:"}</span>
                <span className="font-normal text-muted-foreground text-right italic max-w-[200px] truncate">
                  {shift.notes}
                </span>
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="pt-2 border-t border-border gap-2">
          {onSwitchBranch && (
            <Button
              variant="outline"
              onClick={() => {
                onOpenChange(false);
                onSwitchBranch();
              }}
              className="border-border text-foreground font-bold text-xs h-9 rounded-xl flex-1 cursor-pointer"
            >
              {currentLanguage === "en" ? "Switch Branch" : "สลับไปสาขาอื่น"}
            </Button>
          )}

          <Button
            variant="secondary"
            onClick={() => onOpenChange(false)}
            className="font-bold text-xs h-9 rounded-xl flex-1 cursor-pointer"
          >
            {currentLanguage === "en" ? "Close" : "ปิด"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface CloseShiftDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  activeShift: CashierShift | null;
  activeShiftStats: {
    cashSales: number;
    transferSales: number;
    cardSales: number;
    creditSales: number;
    expectedCash: number;
    totalOrders: number;
    cashOrders: number;
    transferOrders: number;
    cardOrders: number;
    creditOrders: number;
  };
  currentLanguage: string;
}

function CloseShiftDialog({
  isOpen,
  onOpenChange,
  activeShift,
  activeShiftStats,
  currentLanguage
}: CloseShiftDialogProps) {
  const [actualCash, setActualCash] = useState("");
  const [closeShiftNotes, setCloseShiftNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!activeShift) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cashVal = parseFloat(actualCash);
    if (isNaN(cashVal) || cashVal < 0) {
      toast.error(
        currentLanguage === "en"
          ? "Please enter a valid actual cash amount (must be at least 0)"
          : "กรุณาระบุเงินสดนับจริงให้ถูกต้อง (ต้องไม่น้อยกว่า 0)"
      );
      return;
    }
    setIsSubmitting(true);
    try {
      await shiftStore.closeShift(activeShift.id, cashVal, closeShiftNotes);
      toast.success(
        currentLanguage === "en"
          ? "Cashier shift closed successfully. POS system locked."
          : "ปิดรอบลิ้นชักเงินสดสำเร็จแล้ว ระบบถูกล็อก"
      );
      onOpenChange(false);
      setActualCash("");
      setCloseShiftNotes("");
    } catch (err) {
      toast.error(
        currentLanguage === "en"
          ? "Failed to close cashier shift"
          : "ไม่สามารถปิดรอบลิ้นชักเงินสดได้"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-5 bg-card border border-border shadow-2xl rounded-2xl">
        <DialogHeader className="shrink-0 mb-3">
          <DialogTitle className="text-base font-black text-foreground flex items-center gap-2">
            <Banknote className="text-red-500" size={18} />
            {currentLanguage === "en" ? "Close Cashier Shift & Drawer Report" : "รายงานปิดกะพนักงานและลิ้นชักเงินสด"}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-2.5 text-xs text-foreground font-semibold leading-relaxed">
            <div className="flex justify-between items-center text-[10px] text-muted-foreground font-bold border-b border-border pb-1.5 mb-1">
              <span>{currentLanguage === "en" ? "Staff" : "พนักงาน"}: {activeShift.userName}</span>
              <span>
                {currentLanguage === "en" ? "Opened At" : "เปิดกะเมื่อ"}: {format(new Date(activeShift.openedAt), "dd/MM/yyyy HH:mm")}
              </span>
            </div>

            <div className="flex justify-between">
              <span className="text-muted-foreground">
                {currentLanguage === "en" ? "1. Starting Float:" : "1. เงินทอนเริ่มต้น (Starting Float):"}
              </span>
              <span>฿{activeShift.startingCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
            </div>

            <div className="flex justify-between">
              <span className="text-muted-foreground">
                {currentLanguage === "en" ? "2. Cash Sales:" : "2. ยอดขายเงินสด (Cash Sales):"}
              </span>
              <span className="text-emerald-600 dark:text-emerald-400">
                +฿{activeShiftStats.cashSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </span>
            </div>

            <div className="flex justify-between font-black border-t border-dashed border-border pt-2 text-sm">
              <span>
                {currentLanguage === "en" ? "Expected Cash in Drawer:" : "ยอดเงินสดที่ควรมี (Expected Cash):"}
              </span>
              <span>฿{activeShiftStats.expectedCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
            </div>

            <div className="border-t border-border pt-2.5 mt-1 space-y-1 text-[11px]">
              <p className="text-muted-foreground font-bold mb-1">
                {currentLanguage === "en" ? "Non-cash Sales:" : "ยอดขายช่องทางอื่น ๆ (Non-cash Sales):"}
              </p>
              <div className="flex justify-between text-muted-foreground">
                <span>
                  {currentLanguage === "en" ? "- Bank Transfer:" : "- โอนเงิน (Bank Transfer):"}
                </span>
                <span>฿{activeShiftStats.transferSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>
                  {currentLanguage === "en" ? "- Card:" : "- บัตรเครดิต (Card):"}
                </span>
                <span>฿{activeShiftStats.cardSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
              </div>
              <div className="flex justify-between text-muted-foreground">
                <span>
                  {currentLanguage === "en" ? "- Member Wallet:" : "- หักบัญชีสมาชิก (Member Wallet):"}
                </span>
                <span>฿{activeShiftStats.creditSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
              </div>
            </div>

            <div className="border-t border-border pt-2 mt-1 space-y-1 text-[11px]">
              <div className="flex justify-between text-foreground font-bold mb-1">
                <span>
                  {currentLanguage === "en" ? "Total Orders:" : "จำนวนออเดอร์ทั้งหมด:"}
                </span>
                <span>
                  {activeShiftStats.totalOrders} {currentLanguage === "en" ? "orders" : "ออเดอร์"}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground pl-2">
                <span>
                  {currentLanguage === "en" ? "• Cash:" : "• เงินสด:"}
                </span>
                <span>
                  {activeShiftStats.cashOrders} {currentLanguage === "en" ? "orders" : "ออเดอร์"}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground pl-2">
                <span>
                  {currentLanguage === "en" ? "• Bank Transfer:" : "• โอนเงิน:"}
                </span>
                <span>
                  {activeShiftStats.transferOrders} {currentLanguage === "en" ? "orders" : "ออเดอร์"}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground pl-2">
                <span>
                  {currentLanguage === "en" ? "• Card:" : "• บัตร:"}
                </span>
                <span>
                  {activeShiftStats.cardOrders} {currentLanguage === "en" ? "orders" : "ออเดอร์"}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground pl-2">
                <span>
                  {currentLanguage === "en" ? "• Member Wallet:" : "• กระเป๋าสมาชิก:"}
                </span>
                <span>
                  {activeShiftStats.creditOrders} {currentLanguage === "en" ? "orders" : "ออเดอร์"}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-1.5 text-left">
            <Label htmlFor="closeShift_actualCash" className="text-xs font-bold text-foreground">
              {currentLanguage === "en" ? "Actual Cash in Drawer (฿) *" : "เงินสดนับจริงในลิ้นชัก (฿) *"}
            </Label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-muted-foreground">฿</span>
              <Input
                id="closeShift_actualCash"
                type="number"
                step="any"
                required
                placeholder="0.00"
                className="pl-7 bg-muted/50 border-border text-foreground font-black focus-visible:ring-emerald-500"
                value={actualCash}
                onChange={(e) => setActualCash(e.target.value)}
              />
            </div>
          </div>

          {actualCash && !isNaN(parseFloat(actualCash)) && (() => {
            const diff = parseFloat(actualCash) - activeShiftStats.expectedCash;
            return (
              <div className="flex justify-between items-center text-xs font-bold rounded-lg p-2.5 border bg-muted/40">
                <span className="text-muted-foreground">
                  {currentLanguage === "en" ? "Difference (Shortage/Overage):" : "ส่วนต่าง (Shortage/Overage):"}
                </span>
                {diff > 0 ? (
                  <span className="text-emerald-600 dark:text-emerald-400">
                    +฿{diff.toLocaleString(undefined, { minimumFractionDigits: 2 })} {currentLanguage === "en" ? "(Overage)" : "(เงินเกิน)"}
                  </span>
                ) : diff < 0 ? (
                  <span className="text-red-600 dark:text-red-400 font-black">
                    ฿{diff.toLocaleString(undefined, { minimumFractionDigits: 2 })} {currentLanguage === "en" ? "(Shortage)" : "(เงินขาด)"}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    ฿0.00 {currentLanguage === "en" ? "(Balanced)" : "(ยอดตรง)"}
                  </span>
                )}
              </div>
            );
          })()}

          <div className="space-y-1.5 text-left">
            <Label htmlFor="closeShift_notes" className="text-xs font-bold text-foreground">
              {currentLanguage === "en" ? "Additional Notes" : "บันทึกเพิ่มเติมการปิดกะ"}
            </Label>
            <Input
              id="closeShift_notes"
              type="text"
              placeholder={
                currentLanguage === "en"
                  ? "e.g., drawer balanced, excess coins..."
                  : "เช่น ส่งยอดบัญชีเรียบร้อย, มีเงินเหรียญเยอะ..."
              }
              className="bg-muted/50 border-border text-xs focus-visible:ring-emerald-500"
              value={closeShiftNotes}
              onChange={(e) => setCloseShiftNotes(e.target.value)}
            />
          </div>

          <DialogFooter className="pt-2 border-t border-border gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="h-9 font-bold text-xs rounded-xl cursor-pointer"
            >
              {currentLanguage === "en" ? "Cancel" : "ยกเลิก"}
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting}
              className="h-9 bg-red-600 hover:bg-red-500 dark:bg-red-600 dark:hover:bg-red-500 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-lg shadow-red-600/10"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {currentLanguage === "en" ? "Submitting..." : "กำลังส่งรายงาน..."}
                </>
              ) : (
                <>
                  <CheckCircle2 size={16} />
                  {currentLanguage === "en" ? "Submit & Close Shift" : "ยืนยันปิดรอบลิ้นชักเงินสด"}
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const getCategoryStyles = (category: string) => {
  const cat = category.toUpperCase();
  if (cat.includes("WASH") || cat.includes("FOLD") || cat.includes("KILO")) {
    return {
      bg: "bg-blue-500/10 text-blue-500 border-blue-200/50 dark:border-blue-900/30",
      hover: "hover:border-blue-400 hover:shadow-blue-500/5",
      icon: <WashingMachine size={24} />
    };
  }
  if (cat.includes("DRY") || cat.includes("CLEAN")) {
    return {
      bg: "bg-purple-500/10 text-purple-500 border-purple-200/50 dark:border-purple-900/30",
      hover: "hover:border-purple-400 hover:shadow-purple-500/5",
      icon: <Sparkles size={24} />
    };
  }
  if (cat.includes("IRON") || cat.includes("PRESS")) {
    return {
      bg: "bg-orange-500/10 text-orange-500 border-orange-200/50 dark:border-orange-900/30",
      hover: "hover:border-orange-400 hover:shadow-orange-500/5",
      icon: <Zap size={24} />
    };
  }
  if (cat.includes("LINEN") || cat.includes("BED")) {
    return {
      bg: "bg-teal-500/10 text-teal-500 border-teal-200/50 dark:border-teal-900/30",
      hover: "hover:border-teal-400 hover:shadow-teal-500/5",
      icon: <Bed size={24} />
    };
  }
  if (cat.includes("SHOE") || cat.includes("LEATHER")) {
    return {
      bg: "bg-amber-500/10 text-amber-500 border-amber-200/50 dark:border-amber-900/30",
      hover: "hover:border-amber-400 hover:shadow-amber-500/5",
      icon: <Footprints size={24} />
    };
  }
  if (cat.includes("PACKAGE")) {
    return {
      bg: "bg-emerald-500/10 text-emerald-500 border-emerald-200/50 dark:border-emerald-900/30",
      hover: "hover:border-emerald-400 hover:shadow-emerald-500/5",
      icon: <Layers size={24} />
    };
  }
  if (cat.includes("CORP") || cat.includes("B2B") || cat.includes("CONTRACT")) {
    return {
      bg: "bg-indigo-500/10 text-indigo-500 border-indigo-200/50 dark:border-indigo-900/30",
      hover: "hover:border-indigo-400 hover:shadow-indigo-500/5",
      icon: <Building size={24} />
    };
  }
  // Default fallback
  return {
    bg: "bg-slate-500/10 text-slate-500 border-slate-200/50 dark:border-slate-800/30",
    hover: "hover:border-slate-400 hover:shadow-slate-500/5",
    icon: <Shirt size={24} />
  };
};

function CartItemQuantityInput({
  item,
  disabled,
  isKilo,
  onUpdate,
}: {
  item: CartItem;
  disabled?: boolean;
  isKilo?: boolean;
  onUpdate: (qty: number) => void;
}) {
  const [val, setVal] = useState<string>(String(item.quantity ?? ""));

  useEffect(() => {
    setVal(String(item.quantity ?? ""));
  }, [item.quantity]);

  return (
    <input
      type="text"
      inputMode="decimal"
      disabled={disabled}
      className="h-7.5 border-none bg-transparent text-center text-[11px] font-extrabold outline-none px-0.5 text-foreground disabled:opacity-50 disabled:cursor-not-allowed w-11"
      value={val}
      placeholder="0"
      onChange={(e) => {
        const text = e.target.value;
        if (text === "" || /^\d*(\.\d{0,2})?$/.test(text)) {
          setVal(text);
          const parsed = parseFloat(text);
          if (!isNaN(parsed) && parsed > 0) {
            onUpdate(parsed);
          }
        }
      }}
      onBlur={() => {
        const parsed = parseFloat(val);
        if (isNaN(parsed) || parsed <= 0) {
          const fallback = isKilo ? 0.5 : 1;
          setVal(String(fallback));
          onUpdate(fallback);
        } else {
          const rounded = Math.round(parsed * 100) / 100;
          setVal(String(rounded));
          onUpdate(rounded);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

function CartItemPriceInput({
  item,
  onUpdate,
  onClose,
}: {
  item: CartItem;
  onUpdate: (price: number) => void;
  onClose: () => void;
}) {
  const [val, setVal] = useState<string>(String(item.price ?? ""));

  return (
    <div className="relative w-16">
      <span className="absolute left-1 top-1/2 -translate-y-1/2 text-[9px] text-muted-foreground font-bold">฿</span>
      <input
        type="text"
        inputMode="decimal"
        className="h-7 w-full text-[11.5px] font-bold bg-card pl-3.5 pr-1 border border-primary rounded-lg outline-none text-right focus:ring-1 focus:ring-primary text-foreground"
        value={val}
        placeholder="0"
        onChange={(e) => {
          const text = e.target.value;
          if (text === "" || /^\d*(\.\d{0,2})?$/.test(text)) {
            setVal(text);
            const parsed = parseFloat(text);
            if (!isNaN(parsed) && parsed >= 0) {
              onUpdate(parsed);
            }
          }
        }}
        onBlur={() => {
          const parsed = parseFloat(val);
          if (isNaN(parsed) || parsed < 0) {
            onUpdate(item.basePrice || item.price || 0);
          } else {
            const rounded = Math.round(parsed * 100) / 100;
            onUpdate(rounded);
          }
          onClose();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") {
            (e.target as HTMLInputElement).blur();
          }
        }}
        autoFocus
      />
    </div>
  );
}

export function AdminPOS({ preselectedCustomer, preselectedCategory, onClearPreselected }: AdminPOSProps = {}) {
  const { user, workingBranchId } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin' || Boolean(user?.permissions?.includes('admin'));
  const isBranchManager = user?.role === 'manager' || Boolean(user?.permissions?.includes('manager') || user?.permissions?.includes('branch_manager'));
  const canProcessShopPay = isAdmin || isBranchManager;
  const canRefund = Boolean(user?.role === 'admin' || user?.permissions?.includes('refund-job'));
  const services = useSyncExternalStore(serviceStore.subscribe, serviceStore.getSnapshot, serviceStore.getSnapshot);
  const allShops = useSyncExternalStore(shopStore.subscribe, shopStore.getSnapshot, shopStore.getSnapshot);
  const allPois = useSyncExternalStore(poiStore.subscribe, poiStore.getSnapshot, poiStore.getSnapshot);
  
  const shops = useMemo(() => {
    if (!user) return [];
    if ((!user.area || user.area === 'ALL') && (!user.branchId || user.branchId === 'all' || user.branchId === 'ALL')) return allShops;
    if (user.role === 'admin') return allShops;
    const allowedIds = new Set(getUserAssignedBranchIds(user, allShops));
    return allShops.filter(shop => allowedIds.has(shop.id));
    // returned above
  }, [allShops, user]);

  const [activeBranchId, setActiveBranchId] = useState<string>("");
  const lastSyncedWorkingBranchRef = useRef<string | null>(null);
  
  const activeShop = useMemo(() => {
    return shops.find(s => s.id === activeBranchId) || shops[0];
  }, [shops, activeBranchId]);

  // Dynamically enable cashier shift system based on branch setting (isPosEnabled)
  const CASHIER_SHIFT_ENABLED = Boolean(activeShop?.isPosEnabled);



  const isStandardPlan = false;
  const settings = useSyncExternalStore(settingsStore.subscribe, settingsStore.getSnapshot, settingsStore.getSnapshot);
  const priceLists = useSyncExternalStore(priceListStore.subscribe, priceListStore.getSnapshot, priceListStore.getSnapshot);
  const pendingWalletMap = useSyncExternalStore(walletApprovalStore.subscribe, walletApprovalStore.getSnapshot, walletApprovalStore.getSnapshot);
  
  const currentLanguage = settings?.language || "th";

  const expressRate1 = settings?.expressRate1 !== undefined ? settings.expressRate1 : "50";
  const expressRate2 = settings?.expressRate2 !== undefined ? settings.expressRate2 : "100";
  const expressRate3 = settings?.expressRate3 !== undefined ? settings.expressRate3 : "";

  const rate1Num = useMemo(() => {
    if (!expressRate1 || expressRate1.trim() === "") return null;
    const parsed = parseInt(expressRate1, 10);
    return isNaN(parsed) ? null : parsed;
  }, [expressRate1]);

  const rate2Num = useMemo(() => {
    if (!expressRate2 || expressRate2.trim() === "") return null;
    const parsed = parseInt(expressRate2, 10);
    return isNaN(parsed) ? null : parsed;
  }, [expressRate2]);

  const rate3Num = useMemo(() => {
    if (!expressRate3 || expressRate3.trim() === "") return null;
    const parsed = parseInt(expressRate3, 10);
    return isNaN(parsed) ? null : parsed;
  }, [expressRate3]);
  
  const customers = useCustomers();
  const jobs = useJobs();
  const [loadedJobId, setLoadedJobId] = useState<string | null>(null);
  const [isRecallOpen, setIsRecallOpen] = useState(false);
  const [recallTab, setRecallTab] = useState<"unpaid" | "ready">("unpaid");
  const [recallSearch, setRecallSearch] = useState("");
  const [posCancellingJob, setPosCancellingJob] = useState<Job | null>(null);
  const [posCancelReason, setPosCancelReason] = useState("");
  const [refundMethod, setRefundMethod] = useState<string>("cash");
  const [confirmReturnJob, setConfirmReturnJob] = useState<Job | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [showAllStoreServices, setShowAllStoreServices] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [isMemberRate, setIsMemberRate] = useState(false);
  const [availableCoupons, setAvailableCoupons] = useState<CustomerCoupon[]>([]);
  const [loadingCoupons, setLoadingCoupons] = useState(false);

  // Fetch active customer coupons when selectedCustomer changes
  useEffect(() => {
    if (!selectedCustomer?.id) {
      setAvailableCoupons([]);
      return;
    }
    let active = true;
    setLoadingCoupons(true);
    getCustomerCouponsAction({ customerId: selectedCustomer.id, status: "ACTIVE" })
      .then((res) => {
        if (active && res.success && res.coupons) {
          setAvailableCoupons(res.coupons as unknown as CustomerCoupon[]);
        }
      })
      .catch((err) => {
        console.error("[POS] Failed to fetch customer coupons:", err);
        if (active) setAvailableCoupons([]);
      })
      .finally(() => {
        if (active) setLoadingCoupons(false);
      });
    return () => {
      active = false;
    };
  }, [selectedCustomer?.id]);

  useEffect(() => {
    walletApprovalStore.refreshPendingMap().catch(() => {});
  }, []);

  // Promotion Campaigns (Dynamic start/end date and rules)
  const [promotionCampaigns, setPromotionCampaigns] = useState<PromotionCampaign[]>(DEFAULT_PROMOTION_CAMPAIGNS);
  useEffect(() => {
    getPromotionCampaignsAction().then((res) => {
      if (res.success && res.campaigns && res.campaigns.length > 0) {
        setPromotionCampaigns(res.campaigns);
      }
    }).catch(() => {});
  }, []);

  // Active promotion campaigns currently in date window and enabled
  const activePromoCampaigns = useMemo(() => {
    const nowBkkStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    return promotionCampaigns.filter(c => {
      if (c.enabled === false) return false;
      const startStr = (c.startDate || "").slice(0, 10);
      const endStr = (c.endDate || "").slice(0, 10);
      if (!startStr || !endStr) return false;
      return nowBkkStr >= startStr && nowBkkStr <= endStr;
    });
  }, [promotionCampaigns]);

  // Auto-sync selectedCustomer with latest customerStore state when credit balance or member status changes
  useEffect(() => {
    if (selectedCustomer && customers.length > 0) {
      const fresh = customers.find(c => {
        if (selectedCustomer.id) return c.id === selectedCustomer.id;
        if (isValidPhoneNumber(selectedCustomer.phone)) return c.phone === selectedCustomer.phone;
        return false;
      });
      if (fresh) {
        if (
          fresh.creditBalance !== selectedCustomer.creditBalance ||
          fresh.isMember !== selectedCustomer.isMember ||
          fresh.isVIP !== selectedCustomer.isVIP ||
          fresh.name !== selectedCustomer.name ||
          fresh.memberId !== selectedCustomer.memberId
        ) {
          setSelectedCustomer(fresh);
        }
      }
    }
  }, [customers, selectedCustomer]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [manualAdjustment, setManualAdjustment] = useState(0);
  const [serviceSpeed, setServiceSpeed] = useState<string>("standard");
  const [proformaReceiptNumber, setProformaReceiptNumber] = useState<string>("");
  const [proformaRevision, setProformaRevision] = useState<number | null>(null);
  const [lastProformaCartHash, setLastProformaCartHash] = useState<string>("");
  const [posProformaConfirmModal, setPosProformaConfirmModal] = useState<{
    open: boolean;
    isNewRevision: boolean;
    proformaNumber: string;
    targetRevision: number;
    totalAmount: number;
    itemCount: number;
  } | null>(null);
  const capturedReceiptUrlsRef = useRef<string[]>([]);
  const [sessionCapturedReceiptUrls, setSessionCapturedReceiptUrls] = useState<string[]>([]);
  const [deliveryScheduledTime, setDeliveryScheduledTime] = useState<string>(() => getTomorrowDateTimeString());

  const isPaidJob = useMemo(() => {
    if (!loadedJobId) return false;
    const j = jobs.find(job => job.id === loadedJobId);
    if (!j) return false;
    if (j.isShopPaid || (j.source === 'pos' && j.isPaid)) return true;
    if (!j) return false;
    if (j.adminNotesJson && j.adminNotesJson.includes('"payments"')) {
      try {
        const parsed = JSON.parse(j.adminNotesJson);
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.payments) && parsed.payments.length > 0) {
          const totalPaid = parsed.payments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
          if (totalPaid >= (j.totalAmount || 0)) {
            return true;
          }
        }
      } catch (e) {}
    }
    return false;
  }, [loadedJobId, jobs]);

  // Calculate valid shop hours and minutes based on settings
  const { validHours, validMinutes } = useMemo(() => {
    const posHourPart = deliveryScheduledTime && deliveryScheduledTime.includes('T') ? deliveryScheduledTime.split('T')[1].split(':')[0] : "00";
    const posMinutePart = deliveryScheduledTime && deliveryScheduledTime.includes('T') ? deliveryScheduledTime.split('T')[1].split(':')[1] : "00";

    const openHour = settings?.shopOpenTime ? parseInt(settings.shopOpenTime.split(":")[0], 10) : 9;
    const closeHour = settings?.shopCloseTime ? parseInt(settings.shopCloseTime.split(":")[0], 10) : 19;
    const startHour = isNaN(openHour) ? 9 : openHour;
    const endHour = isNaN(closeHour) ? 19 : closeHour;

    const hoursSet = new Set<string>();
    for (let i = startHour; i <= endHour; i++) {
      hoursSet.add(String(i).padStart(2, "0"));
    }
    if (posHourPart) {
      hoursSet.add(posHourPart);
    }
    const sortedHours = Array.from(hoursSet).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

    const minutesSet = new Set<string>(["00", "30"]);
    if (posMinutePart) {
      minutesSet.add(posMinutePart);
    }
    const sortedMinutes = Array.from(minutesSet).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

    return { validHours: sortedHours, validMinutes: sortedMinutes };
  }, [deliveryScheduledTime, settings?.shopOpenTime, settings?.shopCloseTime]);

  const [receivedCash, setReceivedCash] = useState("");
  const [localDeliveryPrice, setLocalDeliveryPrice] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");

  const isDeliveryEnabled = true;
  const { deliveryItem, deliveryServiceType } = useMemo(() => {
    const item = cart.find(i => i.id === "delivery-pickup-service-item" || i.id === "delivery-only-service-item");
    const type = item 
      ? (item.id === "delivery-pickup-service-item" ? "both" : "delivery_only")
      : null;
    return { deliveryItem: item, deliveryServiceType: type };
  }, [cart]);

  const calculateAutoDeliveryFee = async (
    type: "both" | "delivery_only" | string,
    customer: Customer | null = selectedCustomer,
    addressStr: string = deliveryAddress
  ): Promise<number | null> => {
    if (type !== "both" && type !== "delivery_only") return null;
    if (customer && (customer.isCorporate || customer.tier === "corporate")) {
      if (customer.isFreeDelivery) return 0;
      if (
        customer.corporateDeliveryFee != null &&
        !Number.isNaN(Number(customer.corporateDeliveryFee)) &&
        Number(customer.corporateDeliveryFee) >= 0
      ) {
        return Number(customer.corporateDeliveryFee);
      }
    }
    const shopCoords = activeShop?.coords || ((activeShop as any)?.lat ? { lat: (activeShop as any).lat, lng: (activeShop as any).lng } : { lat: 13.7417, lng: 100.5526 });
    
    // 1. Resolve Target Coordinates & Distance
    let targetCoords: LatLng | null = null;
    let dist: number | null = null;

    // A. Check customer coords
    const cLat = customer?.defaultCoords?.lat ?? (customer as any)?.defaultLat;
    const cLng = customer?.defaultCoords?.lng ?? (customer as any)?.defaultLng;
    if (cLat && cLng && cLat > 0 && cLng > 0) {
      targetCoords = { lat: cLat, lng: cLng };
    }

    // B. Check POI matching
    const searchTarget = (addressStr || customer?.defaultAddress || customer?.name || "").toLowerCase().trim();
    if (searchTarget && allPois.length > 0) {
      const matchedPoi = allPois.find(p => {
        const pName = p.name.toLowerCase().trim();
        const pAddr = p.address.toLowerCase().trim();
        return searchTarget.includes(pName) || pName.includes(searchTarget) || (pAddr && (searchTarget.includes(pAddr) || pAddr.includes(searchTarget)));
      });
      if (matchedPoi) {
        if (!targetCoords && matchedPoi.coords) {
          targetCoords = matchedPoi.coords;
        }
        if (matchedPoi.distanceKm && matchedPoi.distanceKm > 0 && (!matchedPoi.closestShopId || matchedPoi.closestShopId === activeShop?.id)) {
          dist = matchedPoi.distanceKm;
        }
      }
    }

    // C. Route or direct distance calculation
    if (dist === null && targetCoords && shopCoords) {
      try {
        const route = await getRoute(shopCoords, targetCoords);
        if (route && route.distanceKm > 0) {
          dist = route.distanceKm;
        }
      } catch (e) {
        console.warn("Failed to get route distance:", e);
      }
      if (dist === null) {
        dist = Math.round(getDirectDistance(shopCoords, targetCoords) * 10) / 10;
      }
    }

    if (dist === null || dist <= 0) {
      return null;
    }

    // 2. Compute fee using tuned formula
    const roundHalfUp = (val: number) => Math.ceil(val * 2) / 2;
    const isVip = Boolean(customer?.isVIP);
    const ratePerKm = isVip ? 4 : 10;
    
    let computed = 0;
    if (type === "both") {
      computed = roundHalfUp(dist * 2) * ratePerKm + roundHalfUp(dist) * ratePerKm;
    } else {
      computed = roundHalfUp(dist) * ratePerKm;
    }
    
    return Math.max(30, computed);
  };

  const applyDeliveryFee = async (
    type: "both" | "delivery_only" | string,
    customer: Customer | null = selectedCustomer,
    addressStr: string = deliveryAddress
  ) => {
    if (isPaidJob) return 0;
    if (type !== "both" && type !== "delivery_only") return 0;
    const fee = await calculateAutoDeliveryFee(type, customer, addressStr);
    const resolvedPrice = fee !== null ? fee : (parseFloat(localDeliveryPrice) || 0);
    if (fee !== null && fee >= 0) {
      setLocalDeliveryPrice(String(fee));
    }
    setCart(prev => {
      const filtered = prev.filter(item => item.id !== "delivery-only-service-item" && item.id !== "delivery-pickup-service-item");
      const itemId = type === "both" ? "delivery-pickup-service-item" : "delivery-only-service-item";
      const name = type === "both" ? "บริการรับ-ส่ง" : "บริการส่ง";
      const nameEn = type === "both" ? "Pickup & Delivery Service" : "Delivery Service";
      return [...filtered, {
        id: itemId,
        name,
        nameEn,
        price: resolvedPrice,
        basePrice: resolvedPrice,
        quantity: 1
      }];
    });
    return resolvedPrice;
  };

  const resetCartForm = () => {
    setCart([]);
    setSelectedCustomer(null);
    setRemark("");
    setPaymentMethod("cash");
    setIsPaid(false);
    setPosPaymentChannel("");
    setEditingPriceItemId(null);
    setServiceSpeed("standard");
    setLoadedJobId(null);
    setManualAdjustment(0);
    setDiscountPercent(0);
    setShowDiscount(false);
    setPromoCodeInput("");
    setAppliedPromo(null);
    setPromoError(null);
    setUserDismissedPromo(false);
    setDeliveryScheduledTime(getTomorrowDateTimeString());
    setReceivedCash("");
    setLocalDeliveryPrice("");
    setDeliveryAddress("");
    setProformaReceiptNumber("");
    setProformaRevision(null);
    setLastProformaCartHash("");
    capturedReceiptUrlsRef.current = [];
    setSessionCapturedReceiptUrls([]);
    // Reset VAT to current system settings defaults
    setVatType(normalizeVatType(settings?.vatType));
    setVatRate(parseFloat(settings?.vatRate || "7") || 7);
    // L2 Fix: Reset category back to "All" so POS doesn't stay stuck on previous category
    setSelectedCategory("All");
  };

  const [customerSearch, setCustomerSearch] = useState("");
  const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);
  const [isAddCustomerOpen, setIsAddCustomerOpen] = useState(false);

  const [remark, setRemark] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "transfer" | "card" | "credit">("cash");
  const [posPaymentChannel, setPosPaymentChannel] = useState<string>("");
  const [isPaid, setIsPaid] = useState(false);
  const [onlinePaymentJob, setOnlinePaymentJob] = useState<any | null>(null);
  const [wisePaymentJob, setWisePaymentJob] = useState<any | null>(null);

  useEffect(() => {
    setReceivedCash("");
  }, [paymentMethod, isPaid]);

  const getCashSuggestions = (totalVal: number) => {
    const suggestions = new Set<number>();
    
    const standardBills = [100, 500, 1000];
    standardBills.forEach(bill => {
      if (bill > totalVal) {
        suggestions.add(bill);
      }
    });

    if (totalVal > 0) {
      const next100 = Math.ceil(totalVal / 100) * 100;
      const next500 = Math.ceil(totalVal / 500) * 500;
      const next1000 = Math.ceil(totalVal / 1000) * 1000;
      
      if (next100 > totalVal) suggestions.add(next100);
      if (next500 > totalVal) suggestions.add(next500);
      if (next1000 > totalVal) suggestions.add(next1000);
    }

    // Sort bills and take top suggestions
    const sortedBills = Array.from(suggestions).sort((a, b) => a - b).slice(0, 4);
    
    // Put totalVal (Exact) at the end of suggestions
    return [...sortedBills, totalVal];
  };
  const [showReceipt, setShowReceipt] = useState(false);
  const [latestJob, setLatestJob] = useState<any>(null);
  const [isDraftPreview, setIsDraftPreview] = useState(false);
  const [proformaCreatedAt, setProformaCreatedAt] = useState<Date | null>(null);
  const [editingPriceItemId, setEditingPriceItemId] = useState<string | null>(null);
  const [topUpInputVal, setTopUpInputVal] = useState("");
  const [vatRate, setVatRate] = useState<number>(7);
  const [vatType, setVatType] = useState<"none" | "inclusive" | "exclusive">("none");
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [showDiscount, setShowDiscount] = useState<boolean>(false);
  const [promoCodeInput, setPromoCodeInput] = useState<string>("");
  const [appliedPromo, setAppliedPromo] = useState<{
    code: string;
    discountType: "PERCENTAGE" | "FIXED_AMOUNT" | "FIXED";
    discountTarget: "ALL" | "DELIVERY" | string;
    applicableCategory?: string | null;
    discountValue: number;
    discountAmount: number;
    netPayable: number;
    maxDiscount?: number | null;
    description?: string;
    isInstantCampaign?: boolean;
    disallowMemberWallet?: boolean;
    instantRule?: InstantRuleConfig | null;
  } | null>(null);
  const [promoLoading, setPromoLoading] = useState<boolean>(false);
  const [promoError, setPromoError] = useState<string | null>(null);

  // Auto-apply best eligible voucher (controlled strictly via Admin Settings)
  const autoApplyVoucher = settings?.posAutoApplyVoucher === "true";
  const [userDismissedPromo, setUserDismissedPromo] = useState<boolean>(false);

  const isPosAutoPromoDismissed = useMemo(() => {
    if (userDismissedPromo) return true;
    if (!loadedJobId) return false;
    const loadedJob = jobs.find(j => j.id === loadedJobId);
    if (!loadedJob?.adminNotesJson) return false;
    try {
      const parsed = JSON.parse(loadedJob.adminNotesJson);
      return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.dismissedAutoPromo);
    } catch {
      return false;
    }
  }, [userDismissedPromo, loadedJobId, jobs]);

  // Reset user dismissed state when customer changes on a new (unloaded) cart
  useEffect(() => {
    if (!loadedJobId) {
      setUserDismissedPromo(false);
    }
  }, [selectedCustomer?.id, loadedJobId]);

  // Cashier Shift States (Branch-scoped: all staff in the same branch share the branch's active shift)
  const { activeShift: rawUserShift, branchActiveShift, allOpenShifts: storeOpenShifts, hasLoaded: hasLoadedShift } = useSyncExternalStore(
    shiftStore.subscribe,
    shiftStore.getSnapshot,
    shiftStore.getSnapshot
  );

  const activeShift = useMemo(() => {
    const targetBranchId = activeShop?.id || activeBranchId;
    if (targetBranchId) {
      if (branchActiveShift && branchActiveShift.branchId === targetBranchId && branchActiveShift.status === "open") return branchActiveShift;
      if (rawUserShift && rawUserShift.branchId === targetBranchId && rawUserShift.status === "open") return rawUserShift;
      const fromAll = storeOpenShifts.find(s => s.branchId === targetBranchId && s.status === "open");
      if (fromAll) return fromAll;
      return null;
    }
    return branchActiveShift || rawUserShift || null;
  }, [activeShop?.id, activeBranchId, branchActiveShift, rawUserShift, storeOpenShifts]);

  useEffect(() => {
    if (shops.length === 1) {
      setActiveBranchId(shops[0].id);
      return;
    }
    if (shops.length > 1 && workingBranchId && shops.some((s) => s.id === workingBranchId)) {
      if (lastSyncedWorkingBranchRef.current !== workingBranchId) {
        lastSyncedWorkingBranchRef.current = workingBranchId;
        setActiveBranchId(workingBranchId);
        try {
          localStorage.setItem("pos_active_branch_id", workingBranchId);
        } catch {}
        return;
      }
    }
    if (shops.length > 1 && !activeBranchId && hasLoadedShift && activeShift) {
      const saved = localStorage.getItem("pos_active_branch_id");
      if (saved && shops.some(s => s.id === saved)) {
        setActiveBranchId(saved);
      }
    }
  }, [shops, activeBranchId, hasLoadedShift, activeShift, workingBranchId]);

  // Spectator Mode is disabled
  const isSpectatorMode = false;

  const [allOpenShifts, setAllOpenShifts] = useState<CashierShift[]>([]);

  // Fetch all open shifts when activeBranchId is empty (on branch portal view)
  useEffect(() => {
    if (!activeBranchId) {
      shiftStore.getOpenShifts().then(res => {
        setAllOpenShifts(res || []);
      }).catch(e => {
        console.error("Failed to fetch open shifts for branch select portal:", e);
      });
    }
  }, [activeBranchId]);

  const [isCloseShiftOpen, setIsCloseShiftOpen] = useState(false);
  const [viewingShiftDetails, setViewingShiftDetails] = useState<{
    shift: CashierShift;
    shopName: string;
  } | null>(null);

  const viewingShiftStats = useMemo(() => {
    const shift = viewingShiftDetails?.shift;
    if (!shift) return undefined;

    let cashSales = 0;
    let transferSales = 0;
    let cardSales = 0;
    let creditSales = 0;
    let totalOrders = 0;

    const shiftOpenTime = new Date(shift.openedAt).getTime();

    for (const job of jobs) {
      if (job.branchId !== shift.branchId) continue;
      if (!(job.isShopPaid || (job.source === 'pos' && job.isPaid))) continue;
      let hasPaymentLog = false;
      let usedCash = false;
      let usedTransfer = false;
      let usedCard = false;
      let usedCredit = false;

      if (job.adminNotesJson && job.adminNotesJson.includes('"payments"')) {
        try {
          const parsed = JSON.parse(job.adminNotesJson);
          if (parsed && Array.isArray(parsed.payments)) {
            hasPaymentLog = true;
            for (const pay of parsed.payments) {
              const payTime = new Date(pay.timestamp).getTime();
              if (payTime >= shiftOpenTime) {
                const method = pay.method?.toLowerCase();
                const amount = pay.amount || 0;
                if (method === 'cash') { cashSales += amount; usedCash = true; }
                else if (method === 'transfer') { transferSales += amount; usedTransfer = true; }
                else if (method === 'card') { cardSales += amount; usedCard = true; }
                else if (method === 'credit') { creditSales += amount; usedCredit = true; }
              }
            }
          }
        } catch (e) {}
      }

      if (!hasPaymentLog) {
        if (!job.createdAt) continue;
        const jobTime = new Date(job.createdAt).getTime();
        const isShiftOwner = job.shiftId === shift.id ||
          Boolean(job.createdBy && (job.createdBy === shift.userName || job.createdBy === shift.userId));
        if (jobTime >= shiftOpenTime && isShiftOwner && (job.isShopPaid || (job.source === 'pos' && job.isPaid))) {
          const method = job.paymentMethod?.toLowerCase();
          const amount = job.totalAmount || 0;
          if (method === 'cash') { cashSales += amount; usedCash = true; }
          else if (method === 'transfer') { transferSales += amount; usedTransfer = true; }
          else if (method === 'card') { cardSales += amount; usedCard = true; }
          else if (method === 'credit') { creditSales += amount; usedCredit = true; }
        }
      }

      if (usedCash || usedTransfer || usedCard || usedCredit) {
        totalOrders += 1;
      }
    }

    const expectedCash = (shift.startingCash || 0) + cashSales;
    return { cashSales, transferSales, cardSales, creditSales, expectedCash, totalOrders };
  }, [viewingShiftDetails, jobs]);

  const renderActiveShiftDetailsDialog = () => (
    <ActiveShiftDetailsDialog
      shift={viewingShiftDetails?.shift || null}
      shopName={viewingShiftDetails?.shopName || ""}
      isOpen={!!viewingShiftDetails}
      onOpenChange={(open) => {
        if (!open) setViewingShiftDetails(null);
      }}
      onSwitchBranch={() => {
        setActiveBranchId("");
        localStorage.removeItem("pos_active_branch_id");
      }}
      currentLanguage={currentLanguage}
      isUserAdmin={user?.role === 'admin'}
      currentUserId={user?.id}
      stats={viewingShiftStats}
    />
  );
  const [startingCash, setStartingCash] = useState<string>("");
  const [openShiftNotes, setOpenShiftNotes] = useState<string>("");
  const [actualCash, setActualCash] = useState<string>("");
  const [closeShiftNotes, setCloseShiftNotes] = useState<string>("");
  const [isShiftSubmitting, setIsShiftSubmitting] = useState(false);

  // Cashier Shift History States
  const [isShiftHistoryOpen, setIsShiftHistoryOpen] = useState(false);
  const [closedShifts, setClosedShifts] = useState<(CashierShift & {
    totalOrders?: number;
    cashOrders?: number;
    transferOrders?: number;
    cardOrders?: number;
    creditOrders?: number;
  })[]>([]);
  const [isLoadingClosedShifts, setIsLoadingClosedShifts] = useState(false);



  const fetchClosedShifts = async () => {
    setIsLoadingClosedShifts(true);
    try {
      const targetBranchId = activeShop?.id || activeBranchId;
      const shifts = await shiftStore.getClosedShifts(targetBranchId);
      const twoDaysAgo = new Date();
      twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);
      twoDaysAgo.setHours(0, 0, 0, 0);
      
      const filtered = shifts.filter(shift => {
        if (!shift.closedAt) return false;
        return new Date(shift.closedAt).getTime() >= twoDaysAgo.getTime();
      });
      setClosedShifts(filtered);
    } catch (e) {
      toast.error(currentLanguage === "en" ? "Failed to load shift history" : "ไม่สามารถโหลดประวัติรอบกะได้");
    } finally {
      setIsLoadingClosedShifts(false);
    }
  };

  // Fetch active shift on mount / user change / branch change
  useEffect(() => {
    if (user?.id) {
      shiftStore.fetchActiveShift(user.id, activeBranchId);
    }
  }, [user?.id, activeBranchId]);

  // Compute live cashier shift statistics
  // Compute live cashier shift statistics
  const activeShiftStats = useMemo(() => {
    if (!activeShift) return { 
      cashSales: 0, 
      transferSales: 0, 
      cardSales: 0, 
      creditSales: 0, 
      expectedCash: 0,
      totalOrders: 0,
      cashOrders: 0,
      transferOrders: 0,
      cardOrders: 0,
      creditOrders: 0
    };
    
    let cashSales = 0;
    let transferSales = 0;
    let cardSales = 0;
    let creditSales = 0;
    
    let totalOrders = 0;
    let cashOrders = 0;
    let transferOrders = 0;
    let cardOrders = 0;
    let creditOrders = 0;
    
    const shiftOpenTime = new Date(activeShift.openedAt).getTime();
    const shiftCloseTime = activeShift.closedAt ? new Date(activeShift.closedAt).getTime() : Infinity;
    
    for (const job of jobs) {
      // Only count jobs belonging to this shift's branch
      if (job.branchId !== activeShift.branchId) continue;
      // Skip cancelled jobs in sales calculation
      if (job.status === 'cancel') continue;
      if (!(job.isShopPaid || (job.source === 'pos' && job.isPaid))) continue;
      
      let hasPaymentLog = false;
      let usedCash = false;
      let usedTransfer = false;
      let usedCard = false;
      let usedCredit = false;
      
      // Parse structured payment records from adminNotesJson
      if (job.adminNotesJson) {
        try {
          const parsed = JSON.parse(job.adminNotesJson);
          if (parsed && Array.isArray(parsed.payments)) {
            hasPaymentLog = true;
            for (const pay of parsed.payments) {
              const payTime = new Date(pay.timestamp).getTime();
              // Check if payment belongs to this shift (shiftId match takes precedence, otherwise fallback to timestamp)
              const belongsToShift = (pay.shiftId && pay.shiftId === activeShift.id) ||
                (!pay.shiftId && payTime >= shiftOpenTime && payTime <= shiftCloseTime);
              if (belongsToShift) {
                const method = pay.method?.toLowerCase();
                const amount = pay.amount || 0;
                if (method === 'cash') {
                  cashSales += amount;
                  usedCash = true;
                } else if (method === 'transfer') {
                  transferSales += amount;
                  usedTransfer = true;
                } else if (method === 'card') {
                  cardSales += amount;
                  usedCard = true;
                } else if (method === 'credit') {
                  creditSales += amount;
                  usedCredit = true;
                }
              }
            }
          }
        } catch (e) {
          // Ignore JSON parse error, fall back to legacy check
        }
      }

      // Legacy fallback
      if (!hasPaymentLog) {
        if (!job.createdAt) continue;
        const jobTime = new Date(job.createdAt).getTime();
        if (jobTime >= shiftOpenTime && jobTime <= shiftCloseTime && job.createdBy === activeShift.userName && (job.isShopPaid || (job.source === 'pos' && job.isPaid))) {
          const method = job.paymentMethod?.toLowerCase();
          const amount = job.totalAmount || 0;
          if (method === 'cash') {
            cashSales += amount;
            usedCash = true;
          } else if (method === 'transfer') {
            transferSales += amount;
            usedTransfer = true;
          } else if (method === 'card') {
            cardSales += amount;
            usedCard = true;
          } else if (method === 'credit') {
            creditSales += amount;
            usedCredit = true;
          }
        }
      }

      if (usedCash || usedTransfer || usedCard || usedCredit) {
        totalOrders += 1;
        if (usedCash) cashOrders += 1;
        if (usedTransfer) transferOrders += 1;
        if (usedCard) cardOrders += 1;
        if (usedCredit) creditOrders += 1;
      }
    }
    
    const expectedCash = activeShift.startingCash + cashSales;
    
    return {
      cashSales,
      transferSales,
      cardSales,
      creditSales,
      expectedCash,
      totalOrders,
      cashOrders,
      transferOrders,
      cardOrders,
      creditOrders
    };
  }, [activeShift, jobs]);

  const getMinutesFromTimeStr = (str: string) => {
    const [h, m] = str.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };

  const isShiftFromPreviousDay = useMemo(() => {
    if (!activeShift?.openedAt) return false;
    const openedAt = new Date(activeShift.openedAt);
    const now = new Date();

    // Business day boundary = 6:00 AM
    // A shift opened yesterday before 6 AM cutoff today is considered "previous day"
    // But a night shift (opened 23:00, now 01:00 same night) is NOT previous day
    const getBusinessDay = (d: Date) => {
      const adjusted = new Date(d);
      if (adjusted.getHours() < 6) {
        adjusted.setDate(adjusted.getDate() - 1);
      }
      return `${adjusted.getFullYear()}-${adjusted.getMonth()}-${adjusted.getDate()}`;
    };

    return getBusinessDay(openedAt) !== getBusinessDay(now);
  }, [activeShift]);

  // Check if selectedCustomer has a Corporate Catalog PriceList with customItems
  const activeCorpPriceList = useMemo(() => {
    if (!selectedCustomer?.priceListId) return null;
    const pl = priceLists.find(p => p.id === selectedCustomer.priceListId);
    if (pl && (pl.isCorporate || (pl.customItems && pl.customItems.length > 0)) && pl.customItems && pl.customItems.length > 0) {
      return pl;
    }
    return null;
  }, [selectedCustomer?.priceListId, priceLists]);

  // Convert customItems to ServiceItem structure when using corporate catalog
  const corporateServices = useMemo<ServiceItem[]>(() => {
    if (!activeCorpPriceList?.customItems) return [];
    return activeCorpPriceList.customItems.map(item => ({
      id: item.id,
      name: item.name,
      nameEn: item.nameEn || item.name,
      price: item.price,
      memberPrice: item.price,
      category: item.category || "CORPORATE",
      unit: item.unit || "ชิ้น",
      isActive: true,
    }));
  }, [activeCorpPriceList]);

  // Auto-reset contract view and category when customer switches
  useEffect(() => {
    setShowAllStoreServices(false);
    setSelectedCategory("All");
  }, [selectedCustomer?.id, selectedCustomer?.priceListId]);

  const getProductPrice = useCallback((product: ServiceItem) => {
    if (isWinterBeddingPromoItem(product)) {
      return WINTER_BEDDING_PROMO_PRICE;
    }
    if (selectedCustomer?.priceListId && selectedCustomer.priceListId !== "regular") {
      const pl = priceLists.find(p => p.id === selectedCustomer.priceListId);
      if (pl && (pl.isCorporate || (pl.customItems && pl.customItems.length > 0)) && pl.customItems) {
        const found = pl.customItems.find(it => it.id === product.id || it.serviceId === product.id);
        if (found) return found.price;
      }
      if (pl && pl.servicePrices && pl.servicePrices[product.id] !== undefined) {
        return pl.servicePrices[product.id];
      }
    }
    if (isMemberRate) {
      const memberPl = priceLists.find(p => p.id === "PL-MP56NWKW" || p.name.toLowerCase().includes("member"));
      if (memberPl?.servicePrices && memberPl.servicePrices[product.id] !== undefined) {
        return memberPl.servicePrices[product.id];
      }
    }
    return product.price;
  }, [selectedCustomer, priceLists, isMemberRate]);

  // Recalculate cart prices if customer or member rate toggled
  useEffect(() => {
    setCart(prev => {
      if (prev.length === 0) return prev;
      return prev.map(item => {
        if (item.category === "PACKAGE" || item.name === "PACKAGE" || item.id === "topup-member-item") return item;
        const service = services.find(s => s.id === item.id) || corporateServices.find(s => s.id === item.id);
        if (!service) return item;
        const newPrice = getProductPrice(service);
        return {
          ...item,
          price: newPrice,
          basePrice: newPrice
        };
      });
    });
  }, [selectedCustomer, isMemberRate, services, priceLists, getProductPrice, corporateServices]);

  const isNearClosing = useMemo(() => {
    if (!activeShift) return false;
    const closeTimeStr = settings?.shopCloseTime || "19:00";
    const closeMinutes = getMinutesFromTimeStr(closeTimeStr);
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    return nowMinutes >= (closeMinutes - 60);
  }, [activeShift, settings?.shopCloseTime]);


  // Handle preselected customer and category redirected from CRM
  useEffect(() => {
    if (preselectedCustomer) {
      setSelectedCustomer(preselectedCustomer);
      const fullAddr = formatCustomerFullAddress(preselectedCustomer);
      if (fullAddr) {
        setDeliveryAddress(prev => prev || fullAddr);
      }
    }
    if (preselectedCategory) {
      if ((preselectedCategory === "Topup Member" || preselectedCategory === "PACKAGE") && isStandardPlan) {
        setSelectedCategory("All");
      } else {
        setSelectedCategory(preselectedCategory === "Topup Member" ? "PACKAGE" : preselectedCategory);
        if (preselectedCategory === "Topup Member" || preselectedCategory === "PACKAGE") {
          setIsMemberRate(true);
        }
      }
    }
    if (preselectedCustomer || preselectedCategory) {
      onClearPreselected?.();
    }
  }, [preselectedCustomer, preselectedCategory, onClearPreselected, isStandardPlan]);

  // Initialize VAT settings from global settings
  useEffect(() => {
    setVatType(normalizeVatType(settings?.vatType));
    setVatRate(parseFloat(settings?.vatRate || "7") || 7);
  }, [settings?.vatType, settings?.vatRate]);

  // Initialize refund method when an order is chosen for cancellation/refund
  useEffect(() => {
    if (posCancellingJob) {
      setRefundMethod(posCancellingJob.paymentMethod || "cash");
    }
  }, [posCancellingJob]);

  // Filter customers based on search input
  const filteredCustomers = useMemo(() => {
    if (!customerSearch.trim()) return customers;
    return customers.filter(c => matchCustomerSearch(c, customerSearch));
  }, [customerSearch, customers]);

  const serviceItemImages = useMemo<Record<string, string>>(() => {
    try {
      const raw = settings?.service_item_images;
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }, [settings?.service_item_images]);

  // Dynamically compute unique categories from active services (excluding PACKAGE)
  const categories = useMemo(() => {
    const sourceServices = (activeCorpPriceList && !showAllStoreServices) ? corporateServices : services;
    const activeServices = sourceServices.filter(s => s.isActive !== false && s.category !== "PACKAGE");
    const uniqueCats = Array.from(new Set(activeServices.map(s => s.category).filter(Boolean))).sort((a, b) =>
      String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true })
    );
    return ["All", ...uniqueCats];
  }, [services, corporateServices, activeCorpPriceList, showAllStoreServices]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    const sourceServices = (activeCorpPriceList && !showAllStoreServices) ? corporateServices : services;
    for (const s of sourceServices) {
      if (s.isActive !== false && s.category && s.category !== "PACKAGE") {
        counts[s.category] = (counts[s.category] || 0) + 1;
      }
    }
    return counts;
  }, [services, corporateServices, activeCorpPriceList, showAllStoreServices]);


  // Auto-apply member rate and auto-select Member payment method if customer has wallet balance
  useEffect(() => {
    if (selectedCustomer?.isMember) {
      setIsMemberRate(true);
      toast.info("Member rates auto-applied for this customer");
      if (!isStandardPlan && (selectedCustomer.creditBalance || 0) > 0) {
        setPaymentMethod("credit");
      }
    } else {
      setIsMemberRate(false);
    }
  }, [selectedCustomer, isStandardPlan]);

  // Auto-apply customer-specific VAT treatment (e.g. Corporate B2B contract VAT)
  useEffect(() => {
    if (selectedCustomer?.vatType && selectedCustomer.vatType !== "default") {
      setVatType(selectedCustomer.vatType as any);
      if (selectedCustomer.vatType === "exclusive") {
        toast.info(currentLanguage === "en" ? "Exclusive VAT (+7%) auto-applied for this customer" : "ใช้การคำนวณแยก VAT 7% ตามสัญญาของลูกค้ารายนี้");
      } else if (selectedCustomer.vatType === "inclusive") {
        toast.info(currentLanguage === "en" ? "Inclusive VAT (7%) auto-applied for this customer" : "ใช้การคำนวณรวม VAT 7% ตามสัญญาของลูกค้ารายนี้");
      } else if (selectedCustomer.vatType === "none") {
        toast.info(currentLanguage === "en" ? "No VAT auto-applied for this customer" : "ลูกค้ารายนี้ได้รับการยกเว้นภาษี (No VAT)");
      }
    } else {
      setVatType(normalizeVatType(settings?.vatType));
    }
  }, [selectedCustomer?.id, selectedCustomer?.vatType, settings?.vatType, currentLanguage]);

  // Force isPaid to true and reset paymentMethod if credit conditions change
  // Merged into one effect to avoid circular isPaid <-> paymentMethod loop
  useEffect(() => {
    if (paymentMethod === "credit") {
      setIsPaid(true);
    }
    if (paymentMethod === "credit" && (!isPaid || !selectedCustomer)) {
      setPaymentMethod("cash");
    }
  }, [paymentMethod, isPaid, selectedCustomer]);

  // SelectedCategory standard plan reset checks

  // Filter products based on category and search (matching both Thai and English names, excluding PACKAGE)
  const filteredProducts = useMemo(() => {
    const sourceServices = (activeCorpPriceList && !showAllStoreServices) ? corporateServices : services;
    const activeServices = sourceServices.filter(p => p.isActive !== false && p.category !== "PACKAGE");
    return activeServices
      .filter(p => {
        const matchesCategory = selectedCategory === "All" || p.category === selectedCategory;
        const nameMatch = p.name.toLowerCase().includes(searchQuery.toLowerCase());
        const nameEnMatch = p.nameEn ? p.nameEn.toLowerCase().includes(searchQuery.toLowerCase()) : false;
        const matchesSearch = nameMatch || nameEnMatch;
        return matchesCategory && matchesSearch;
      })
      .sort((a, b) => {
        const aName = ((currentLanguage === "en" && a.nameEn) ? a.nameEn : a.name) || "";
        const bName = ((currentLanguage === "en" && b.nameEn) ? b.nameEn : b.name) || "";
        return aName.trim().localeCompare(bName.trim(), undefined, { sensitivity: "base", numeric: true });
      });
  }, [selectedCategory, searchQuery, services, corporateServices, activeCorpPriceList, showAllStoreServices, currentLanguage]);

  // Cart logic
  const addToCart = (product: ServiceItem, customPrice?: number) => {
    if (isSpectatorMode) {
      toast.error(currentLanguage === "en" ? "Spectator Mode - Actions are disabled" : "โหมดผู้เฝ้าดู - ไม่สามารถทำรายการได้");
      return;
    }
    const isPackage = product.category === "PACKAGE" || product.name === "PACKAGE";
    const hasPackage = cart.some(item => item.category === "PACKAGE" || item.name === "PACKAGE" || item.id === "topup-member-item");
    if (hasPackage && !isPackage) {
      toast.error(currentLanguage === "en" ? "Cannot add other services when Package is in the cart" : "ไม่สามารถเพิ่มรายการอื่นได้เมื่อมีแพ็กเกจอยู่ในตะกร้า");
      return;
    }

    const hasRegularItems = cart.some(item => item.category !== "PACKAGE" && item.name !== "PACKAGE" && item.id !== "topup-member-item");
    if (hasRegularItems && isPackage) {
      toast.error(currentLanguage === "en" ? "Cannot add Package when other services are in the cart" : "ไม่สามารถเพิ่มแพ็กเกจได้เมื่อมีรายการบริการอื่นอยู่ในตะกร้า");
      return;
    }

    if (isWinterBeddingPromoItem(product)) {
      const winterCamp = promotionCampaigns.find((c) => c.id === WINTER_BEDDING_CAMPAIGN_ID);
      if (winterCamp && winterCamp.enabled === false) {
        toast.error("แคมเปญ Winter Bedding Set ฿899 ถูกปิดใช้งานอยู่");
        return;
      }
      const nowBkkStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
      const endStr = (winterCamp?.endDate || "2026-11-30").slice(0, 10);
      if (nowBkkStr > endStr) {
        toast.error(`โปรโมชั่น Winter Bedding Set ฿899 หมดเขตแล้ว (สิ้นสุด ${endStr})`);
        return;
      }
      const usage = hasCustomerUsedWinterBeddingPromo(jobs, selectedCustomer, loadedJobId);
      if (usage.used) {
        toast.error(`ลูกค้าท่านนี้ใช้สิทธิ์ Winter Bedding Set ฿899 ครบ 1 ครั้งแล้ว (ออเดอร์ #${usage.existingJobId})`);
        return;
      }
      if (cart.some(isWinterBeddingPromoItem)) {
        toast.error("โปรโมชั่น Winter Bedding Set ฿899 จำกัด 1 สิทธิ์ / 1 ลูกค้า / 1 ครั้ง ตลอดรายการ");
        return;
      }
      setServiceSpeed("standard");
      setShowDiscount(false);
      setDiscountPercent(0);
      setAppliedPromo(null);
      setPromoCodeInput("");
    }

    playAudioFeedback("click");
    const price = customPrice !== undefined ? customPrice : getProductPrice(product);
    // Detect KILO: check unit field (primary), category name, or product name as fallback
    const isKilo = product.unit === 'kg' || product.category?.toUpperCase().includes('KILO') || product.name?.toUpperCase().includes('KILO');
    const defaultQty = isKilo ? 2 : 1;
    setCart(prev => {
      const existing = prev.find(item => item.id === product.id);
      if (existing) {
        if (customPrice !== undefined) {
          return prev.map(item => item.id === product.id ? { ...item, price, basePrice: price, quantity: defaultQty } : item);
        }
        // For KILO items, increment by 0.5; for others by 1
        const step = isKilo ? 0.5 : 1;
        return prev.map(item => item.id === product.id ? { ...item, quantity: Math.round((item.quantity + step) * 100) / 100 } : item);
      }
      return [...prev, { id: product.id, name: product.name, nameEn: product.nameEn, price: price, basePrice: price, quantity: defaultQty, category: product.category, unit: product.unit }];
    });
  };

  const updateCartItem = (id: string, updates: Partial<CartItem>) => {
    if (isSpectatorMode) return;
    setCart(prev => prev.map(item => item.id === id ? { ...item, ...updates } : item));
  };

  const updateQuantity = (id: string, delta: number) => {
    if (isSpectatorMode) return;
    if (delta > 0) {
      const target = cart.find(item => item.id === id);
      if (target && isWinterBeddingPromoItem(target) && Number(target.quantity) >= 1) {
        toast.error("โปรโมชั่น Winter Bedding Set ฿899 จำกัด 1 สิทธิ์ / 1 ลูกค้า ตลอดรายการ");
        return;
      }
    }
    playAudioFeedback("click");
    setCart(prev => prev.map(item => {
      if (item.id === id) {
        const isKilo = item.unit === 'kg' || item.category?.toUpperCase().includes('KILO') || item.name?.toUpperCase().includes('KILO');
        const step = isKilo ? 0.5 : 1;
        const minQty = isKilo ? 0 : 0; // allow 0 to trigger removal
        const newQty = Math.round(Math.max(minQty, item.quantity + (delta > 0 ? step : -step)) * 100) / 100;
        return { ...item, quantity: newQty };
      }
      return item;
    }).filter(item => item.quantity > 0));
  };

  const removeFromCart = (id: string) => {
    if (isSpectatorMode) return;
    playAudioFeedback("delete");
    setCart(prev => prev.filter(item => item.id !== id));
  };

  const selectedExpressPercent = useMemo(() => {
    if (serviceSpeed === "express_rate1" && rate1Num !== null) return rate1Num;
    if (serviceSpeed === "express_rate2" && rate2Num !== null) return rate2Num;
    if (serviceSpeed === "express_rate3" && rate3Num !== null) return rate3Num;
    if (serviceSpeed === "express_50") return 50;
    if (serviceSpeed === "express_100") return 100;
    return 0;
  }, [serviceSpeed, rate1Num, rate2Num, rate3Num]);

  const hasPosPackage = useMemo(() => {
    return cart.some(item => item.category === "PACKAGE");
  }, [cart]);

  const hasPosActualItems = useMemo(() => {
    return cart.some(item =>
      item.category !== "PACKAGE" &&
      item.name !== "PACKAGE" &&
      item.id !== "topup-member-item" &&
      item.id !== "delivery-pickup-service-item" &&
      item.id !== "delivery-only-service-item"
    );
  }, [cart]);

  const subtotal = useMemo(() => {
    return cart.reduce((sum, item) => {
      if (hasPosPackage && (item.id === "delivery-pickup-service-item" || item.id === "delivery-only-service-item")) {
        return sum;
      }
      return sum + safeCeil((item.price || 0) * (item.quantity || 0));
    }, 0);
  }, [cart, hasPosPackage]);

  const discountBase = useMemo(() => {
    return cart.reduce((sum, item) => {
      if (item.id === "delivery-pickup-service-item" || item.id === "delivery-only-service-item") {
        return sum;
      }
      return sum + safeCeil((item.price || 0) * (item.quantity || 0));
    }, 0);
  }, [cart]);

  const laundrySubtotal = useMemo(() => {
    return cart.reduce((sum, item) => {
      const sid = (item.id || "").toLowerCase();
      const cat = (item.category || "").toUpperCase();
      if (sid.includes("delivery") || cat === "DELIVERY" || cat === "PACKAGE") {
        return sum;
      }
      return sum + safeCeil((item.price || 0) * (item.quantity || 0));
    }, 0);
  }, [cart]);

  const expressSurcharge = useMemo(() => {
    if (
      isExpressIncludedInItemPrice({
        brand: (selectedCustomer as any)?.brand || (latestJob as any)?.brand,
        items: cart,
        adminNotesJson: (latestJob as any)?.adminNotesJson,
      })
    ) {
      return 0;
    }
    if (selectedExpressPercent > 0) {
      return safeCeil(computeExpressEligibleSubtotal(cart) * (selectedExpressPercent / 100));
    }
    return 0;
  }, [selectedExpressPercent, selectedCustomer, latestJob, cart]);

  // Campaigns that the current customer and cart qualify for (Spend & Get Voucher)
  const qualifiedPromoCampaigns = useMemo(() => {
    if (!selectedCustomer) return [];
    const isCorp = Boolean(
      selectedCustomer.isCorporate || 
      (selectedCustomer as any).customerType === "corporate" || 
      (selectedCustomer as any).priceType === "corporate" ||
      (selectedCustomer as any).tier === "corporate"
    );
    const isVIP = Boolean(selectedCustomer.isVIP || (selectedCustomer as any).tier === "vip");
    const isMember = Boolean(selectedCustomer.isMember || selectedCustomer.memberId || (selectedCustomer as any).tier === "member");
    const isGeneral = !isCorp && !isVIP && !isMember;

    return activePromoCampaigns.filter(c => {
      if (c.campaignMode === "INSTANT_DISCOUNT" || c.instantRule) return false;
      const allowCorp = c.conditions.allowCorporate ?? !c.conditions.excludeCorporate;
      if (isCorp && !allowCorp) return false;

      const allowVIP = c.conditions.allowVIP ?? !c.conditions.excludeVIP;
      if (isVIP && !allowVIP) return false;

      const allowMember = c.conditions.allowMember ?? !c.conditions.excludeMember;
      if (isMember && !isVIP && !allowMember) return false;

      const allowGeneral = c.conditions.allowGeneral ?? true;
      if (isGeneral && !allowGeneral) return false;

      if (c.conditions.eligibleBrands?.length && selectedCustomer.brand) {
        if (!c.conditions.eligibleBrands.includes(selectedCustomer.brand)) return false;
      }
      const qualifyingSpend = c.conditions.excludeDeliveryFee !== false ? laundrySubtotal : (subtotal + expressSurcharge);
      return qualifyingSpend >= c.conditions.minOrderSubtotal;
    });
  }, [activePromoCampaigns, selectedCustomer, laundrySubtotal, subtotal, expressSurcharge]);

  const discountAmount = useMemo(() => {
    // Discount applies to (subtotal + express surcharge), not bare subtotal
    return (subtotal + expressSurcharge) * (discountPercent / 100);
  }, [subtotal, expressSurcharge, discountPercent]);

  const promoDiscountAmount = useMemo(() => {
    if (!appliedPromo) return 0;

    // Instant Service Campaign dynamic calculation (e.g., WIF120 -> 120 THB/Kg for WASH/IRON >= 4 Kg)
    const matchedInstantRule = appliedPromo.instantRule || promotionCampaigns.find(
      (c) => (c.campaignMode === "INSTANT_DISCOUNT" || c.instantRule) &&
        (c.instantRule?.promoCode || "").toUpperCase() === appliedPromo.code.toUpperCase()
    )?.instantRule;

    if (matchedInstantRule && cart.length > 0 && !isPaidJob) {
      const calc = calculateInstantCampaignDiscount(cart, {
        instantRule: matchedInstantRule,
      } as any);
      return calc.meetsMinQuantity ? calc.discountAmount : 0;
    }

    if (appliedPromo.discountTarget === "DELIVERY") {
      const fee = Number(localDeliveryPrice) || 0;
      if (appliedPromo.discountType === "PERCENTAGE") {
        let val = (fee * appliedPromo.discountValue) / 100;
        if (appliedPromo.maxDiscount) val = Math.min(val, appliedPromo.maxDiscount);
        return Math.max(0, Math.min(val, fee));
      } else {
        return Math.max(0, Math.min(appliedPromo.discountValue, fee));
      }
    }
    // Category-specific promo discounts (e.g. SHOES, DRY CLEAN, LINENS, etc.)
    if (appliedPromo.applicableCategory && appliedPromo.applicableCategory !== "ALL") {
      const catSubtotal = cart
        .filter(it => isItemMatchingCategory(it, appliedPromo.applicableCategory))
        .reduce((sum, it) => sum + (it.price * it.quantity), 0);

      if (catSubtotal <= 0) return 0;

      if (appliedPromo.discountType === "PERCENTAGE") {
        let val = (catSubtotal * appliedPromo.discountValue) / 100;
        if (appliedPromo.maxDiscount) val = Math.min(val, appliedPromo.maxDiscount);
        return Math.max(0, Math.min(val, catSubtotal));
      } else {
        return Math.max(0, Math.min(appliedPromo.discountValue, catSubtotal));
      }
    }
    const base = subtotal + expressSurcharge;
    if (appliedPromo.discountType === "PERCENTAGE") {
      let val = (base * appliedPromo.discountValue) / 100;
      if (appliedPromo.maxDiscount) val = Math.min(val, appliedPromo.maxDiscount);
      return Math.max(0, Math.min(val, base));
    } else {
      return Math.max(0, Math.min(appliedPromo.discountValue, base));
    }
  }, [appliedPromo, subtotal, expressSurcharge, localDeliveryPrice, cart, promotionCampaigns, isPaidJob]);

  const effectivePromoDiscount = appliedPromo ? promoDiscountAmount : 0;
  const totalDiscount = discountAmount + effectivePromoDiscount;

  const vatAmount = useMemo(() => {
    if (vatType === "none" || vatRate <= 0) return 0;
    // M2 Fix: VAT base = (subtotal + surcharge) - totalDiscount - manualAdjustment
    // manualAdjustment is unaccounted discount from recalled job
    const baseForVat = subtotal + expressSurcharge - totalDiscount - manualAdjustment;
    if (vatType === "inclusive") {
      return Math.max(0, baseForVat) * (vatRate / (100 + vatRate));
    } else {
      return Math.max(0, baseForVat) * (vatRate / 100);
    }
  }, [vatType, vatRate, subtotal, expressSurcharge, totalDiscount, manualAdjustment]);

  const total = useMemo(() => {
    // Formula: (subtotal + surcharge) - totalDiscount + VAT
    const baseTotal = subtotal + expressSurcharge - totalDiscount - manualAdjustment;
    const vat = vatType === "exclusive" ? (Math.max(0, baseTotal) * (vatRate / 100)) : 0;
    const rawTotal = baseTotal + vat;
    return roundGrandTotal(Math.max(0, rawTotal), vatType);
  }, [subtotal, expressSurcharge, totalDiscount, vatType, vatRate, manualAdjustment]);

  const handleApplyPromo = async (codeOverride?: unknown) => {
    if (isPaidJob) return;
    if (cartHasWinterBeddingPromo(cart)) {
      toast.error("โปรโมชั่น Winter Bedding Set ฿899 ไม่สามารถใช้ร่วมกับคูปองหรือส่วนลดอื่นได้");
      return;
    }
    const targetCode = typeof codeOverride === "string" ? codeOverride : promoCodeInput;
    const code = targetCode.trim().toUpperCase();
    if (!code) return;

    const custId = selectedCustomer?.id;
    const custPhone = selectedCustomer?.phone?.trim();
    const custName = selectedCustomer?.name?.trim();

    if (!custId && !custPhone && !custName) {
      setPromoError(currentLanguage === "en" ? "Please select a customer before using promo code" : "กรุณาเลือกลูกค้าหรือระบุข้อมูลลูกค้าก่อนใช้โค้ดส่วนลด");
      toast.error(currentLanguage === "en" ? "Please select a customer before using promo code" : "กรุณาเลือกลูกค้าหรือระบุข้อมูลลูกค้าก่อนใช้โค้ดส่วนลด");
      return;
    }

    if (typeof codeOverride === "string") {
      setPromoCodeInput(codeOverride);
      setShowDiscount(true);
    }

    setPromoLoading(true);
    setPromoError(null);
    setAppliedPromo(null);
    try {
      const orderTotal = Math.max(0, subtotal + expressSurcharge - discountAmount);
      const deliveryFee = Number(localDeliveryPrice) || 0;
      const grandTotalBeforePromo = Math.max(0, subtotal + expressSurcharge + deliveryFee - discountAmount);

      const res = await fetch(`/api/pos/promo/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          orderTotal,
          deliveryFee,
          customerId: custId,
          customerPhone: custPhone,
          customerName: custName,
          currentJobId: loadedJobId || undefined,
          items: cart.map(item => ({
            id: item.id,
            serviceId: item.id,
            name: item.name,
            nameEn: item.nameEn,
            price: item.price,
            quantity: item.quantity,
            category: item.category,
          })),
        }),
      });
      const data = await res.json();
      if (res.ok && data.valid) {
        const isDeliveryOnly = data.discountTarget === "DELIVERY" || data.discountType === "FREE_DELIVERY";
        const isCategorySpecific = Boolean(data.applicableCategory && data.applicableCategory !== "ALL");
        let calcDiscount = data.discountAmount;

        if (isCategorySpecific && data.applicableCategory) {
          const catLabel = getCategoryLabel(data.applicableCategory, currentLanguage);
          toast.success(
            currentLanguage === "en"
              ? `✅ Code ${data.code} applied — ${catLabel} discount ฿${calcDiscount.toFixed(2)}`
              : `✅ โค้ด ${data.code} — ส่วนลดหมวด ${catLabel} ฿${calcDiscount.toFixed(2)}`
          );
        } else if (isDeliveryOnly) {
          if (data.discountType === "PERCENTAGE") {
            calcDiscount = (deliveryFee * data.discountValue) / 100;
          } else {
            calcDiscount = data.discountValue > 0 ? Math.min(data.discountValue, deliveryFee) : deliveryFee;
          }
          if (data.maxDiscount != null && data.maxDiscount > 0) {
            calcDiscount = Math.min(calcDiscount, data.maxDiscount);
          }
          calcDiscount = Math.max(0, Math.min(calcDiscount, deliveryFee));

          if (deliveryFee <= 0) {
            toast.warning(currentLanguage === "en" ? `Code ${data.code} is for delivery discount (Delivery fee is ฿0)` : `โค้ด ${data.code} เป็นส่วนลดค่าจัดส่ง (ออเดอร์นี้ไม่มีค่าจัดส่ง ฿0)`);
          } else {
            toast.success(currentLanguage === "en" ? `Code ${data.code} applied — Delivery discount ฿${calcDiscount.toFixed(2)}` : `✅ โค้ด ${data.code} — ส่วนลดค่าจัดส่ง ฿${calcDiscount.toFixed(2)}`);
          }
        } else {
          toast.success(currentLanguage === "en" ? `Code ${data.code} applied — Discount ฿${calcDiscount.toFixed(2)}` : `✅ โค้ด ${data.code} — ลด ฿${calcDiscount.toFixed(2)}`);
        }

        setAppliedPromo({
          code: data.code,
          discountType: data.discountType,
          discountTarget: isDeliveryOnly ? "DELIVERY" : (data.applicableCategory || "ALL"),
          applicableCategory: data.applicableCategory ?? null,
          discountValue: data.discountValue,
          discountAmount: calcDiscount,
          netPayable: Math.max(0, grandTotalBeforePromo - calcDiscount),
          maxDiscount: data.maxDiscount ?? null,
          description: data.description,
          isInstantCampaign: Boolean(data.isInstantCampaign),
          disallowMemberWallet: Boolean(data.disallowMemberWallet),
          instantRule: data.instantRule || null,
        });
      } else {
        setPromoError(data.error || (currentLanguage === "en" ? "Invalid promo code" : "โค้ดไม่ถูกต้อง"));
        toast.error(data.error || (currentLanguage === "en" ? "Invalid promo code" : "โค้ดส่วนลดไม่ถูกต้อง"));
      }
    } catch {
      setPromoError(currentLanguage === "en" ? "Failed to connect to server" : "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้");
      toast.error(currentLanguage === "en" ? "Failed to verify promo code, please try again" : "ไม่สามารถตรวจสอบโค้ดได้ กรุณาลองใหม่");
    } finally {
      setPromoLoading(false);
    }
  };

  const handleRedeemPromo = async (code: string, receiptNo: string, orderTotal: number, discountAmt: number) => {
    try {
      await fetch(`/api/pos/promo/redeem`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, receiptNo, orderTotal, discountAmount: discountAmt }),
      });
      setAvailableCoupons(prev => prev.filter(c => c.code.toUpperCase() !== code.toUpperCase()));
    } catch (e) {
      console.warn("[PromoCode] Redeem failed (non-blocking):", e);
    }
  };

  // Auto-clear Instant Service Campaign promo in POS if cart quantity drops below minQuantity
  useEffect(() => {
    if (isPaidJob || !appliedPromo) return;
    const rule = appliedPromo.instantRule || promotionCampaigns.find(
      (c) => (c.campaignMode === "INSTANT_DISCOUNT" || c.instantRule) &&
        (c.instantRule?.promoCode || "").toUpperCase() === appliedPromo.code.toUpperCase()
    )?.instantRule;
    if (!rule) return;
    const calc = calculateInstantCampaignDiscount(cart, { instantRule: rule } as any);
    if (!calc.meetsMinQuantity) {
      setAppliedPromo(null);
      setPromoCodeInput("");
    }
  }, [isPaidJob, appliedPromo, cart, promotionCampaigns]);

  // Auto-apply Instant Service Promo Campaign in POS (e.g., 11.11 WIF120 when WASH/IRON >= 4 Kg)
  useEffect(() => {
    if (isPaidJob || appliedPromo || promoLoading || isPosAutoPromoDismissed) return;
    if (!selectedCustomer || cart.length === 0) return;

    for (const c of activePromoCampaigns) {
      if (c.campaignMode !== "INSTANT_DISCOUNT" && !c.instantRule) continue;
      const rule = c.instantRule;
      if (!rule || !rule.autoApply || !rule.promoCode) continue;

      const isCorp = Boolean(selectedCustomer.isCorporate || activeCorpPriceList || (selectedCustomer as any).customerType === "corporate" || (selectedCustomer as any).priceType === "corporate" || (selectedCustomer as any).tier === "corporate");
      const isVIP = Boolean(selectedCustomer.isVIP);
      const isMember = Boolean(selectedCustomer.isMember);
      if (isCorp && c.conditions?.excludeCorporate && !c.conditions?.allowCorporate) continue;
      if (isVIP && (c.conditions?.excludeVIP || c.conditions?.allowVIP === false)) continue;
      if (isMember && !isVIP && (c.conditions?.excludeMember || c.conditions?.allowMember === false)) continue;
      if (!isCorp && !isVIP && !isMember && c.conditions?.allowGeneral === false) continue;

      const disallowWallet = Boolean(c.conditions?.disallowMemberWallet || rule.disallowMemberWallet);
      if (isMember && disallowWallet) {
        const isUsingMemberWallet =
          !posPaymentChannel ||
          posPaymentChannel === "Deduct Member" ||
          paymentMethod === "credit";
        if (isUsingMemberWallet) continue;
      }

      const calc = calculateInstantCampaignDiscount(cart, c);
      if (!calc.meetsMinQuantity || calc.discountAmount <= 0) continue;

      const codeUpper = rule.promoCode.trim().toUpperCase();
      const alreadyUsedInLocalJobs = jobs.some((pj: any) => {
        if (!pj || pj.status === "cancel" || pj.status === "cancelled") return false;
        if (loadedJobId && pj.id === loadedJobId) return false;
        const matchCust =
          (selectedCustomer.id && pj.customerId === selectedCustomer.id) ||
          (selectedCustomer.phone && pj.customerPhone === selectedCustomer.phone);
        if (!matchCust) return false;
        const rem = String(pj.remark || "").toUpperCase();
        return rem.includes(`PROMO: ${codeUpper}`);
      });
      if (alreadyUsedInLocalJobs && (c.conditions?.limitPerCustomer ?? 1) > 0) continue;

      handleApplyPromo(codeUpper);
      break;
    }
  }, [
    isPaidJob,
    appliedPromo,
    promoLoading,
    userDismissedPromo,
    isPosAutoPromoDismissed,
    selectedCustomer,
    cart,
    activePromoCampaigns,
    posPaymentChannel,
    paymentMethod,
    activeCorpPriceList,
    jobs,
    loadedJobId,
  ]);

  // Auto-apply best eligible voucher when enabled
  useEffect(() => {
    if (!autoApplyVoucher || isPaidJob) return;
    if (appliedPromo || promoLoading || isPosAutoPromoDismissed) return;
    if (!selectedCustomer?.id || availableCoupons.length === 0 || cart.length === 0) return;

    const deliveryFee = Number(localDeliveryPrice) || 0;
    const orderSubtotal = Math.max(0, subtotal + expressSurcharge - discountAmount);

    let bestCoupon: CustomerCoupon | null = null;
    let highestDiscount = 0;

    for (const coupon of availableCoupons) {
      if (loadedJobId && coupon.sourceJobId && coupon.sourceJobId === loadedJobId) {
        continue;
      }
      // 1. Check brand match
      if (coupon.brand && selectedCustomer?.brand && coupon.brand !== selectedCustomer.brand) {
        continue;
      }

      const targetCategory = resolveEffectiveCategory(coupon);
      let applicableSubtotal = orderSubtotal;

      if (targetCategory) {
        const matchingItems = cart.filter(it => isItemMatchingCategory(it, targetCategory));
        if (matchingItems.length === 0) continue;
        applicableSubtotal = matchingItems.reduce((sum, it) => sum + (it.price * it.quantity), 0);
      }

      // 3. Check minimum spend
      if (coupon.minOrderAmount && applicableSubtotal < coupon.minOrderAmount) {
        continue;
      }

      // 4. Calculate discount amount
      let disc = 0;
      if (coupon.discountType === "PERCENTAGE") {
        disc = applicableSubtotal * (coupon.discountValue / 100);
        if (coupon.maxDiscount && coupon.maxDiscount > 0) {
          disc = Math.min(disc, coupon.maxDiscount);
        }
      } else if (coupon.discountType === "FREE_DELIVERY") {
        if (deliveryFee <= 0) continue;
        disc = coupon.maxDiscount && coupon.maxDiscount > 0 ? Math.min(deliveryFee, coupon.maxDiscount) : deliveryFee;
      } else {
        // FIXED
        disc = Math.min(coupon.discountValue, applicableSubtotal);
      }

      if (disc > highestDiscount) {
        highestDiscount = disc;
        bestCoupon = coupon;
      }
    }

    if (bestCoupon && highestDiscount > 0) {
      handleApplyPromo(bestCoupon.code);
    }
  }, [
    autoApplyVoucher,
    isPaidJob,
    loadedJobId,
    appliedPromo,
    promoLoading,
    userDismissedPromo,
    isPosAutoPromoDismissed,
    selectedCustomer?.id,
    availableCoupons,
    cart,
    subtotal,
    expressSurcharge,
    discountAmount,
    localDeliveryPrice,
    selectedCustomer?.brand,
  ]);

  const hasWinterBeddingPromoInCart = useMemo(() => cartHasWinterBeddingPromo(cart), [cart]);

  const isMemberWalletDisallowedByPromo = useMemo(() => {
    if (hasWinterBeddingPromoInCart) return true;
    if (!appliedPromo) return false;
    if (appliedPromo.disallowMemberWallet) return true;
    const matched = promotionCampaigns.find(
      (c) => (c.instantRule?.promoCode || c.reward?.codePrefix || "").toUpperCase() === appliedPromo.code.toUpperCase()
    );
    return Boolean(matched?.conditions?.disallowMemberWallet || matched?.instantRule?.disallowMemberWallet);
  }, [hasWinterBeddingPromoInCart, appliedPromo, promotionCampaigns]);

  useEffect(() => {
    if (hasWinterBeddingPromoInCart && !isPaidJob) {
      if (serviceSpeed !== "standard") {
        setServiceSpeed("standard");
      }
      if (showDiscount || discountPercent > 0) {
        setShowDiscount(false);
        setDiscountPercent(0);
      }
      if (appliedPromo || promoCodeInput) {
        setAppliedPromo(null);
        setPromoCodeInput("");
        setPromoError(null);
      }
    }
  }, [hasWinterBeddingPromoInCart, isPaidJob, serviceSpeed, showDiscount, discountPercent, appliedPromo, promoCodeInput]);

  const activePaymentChannels = useMemo(() => {
    const ch = getActivePaymentChannels(settings, Boolean(selectedCustomer?.isMember));
    if (isMemberWalletDisallowedByPromo) {
      return ch;
    }
    return ch;
  }, [settings, selectedCustomer?.isMember, isMemberWalletDisallowedByPromo]);

  const memberWalletChannelName = useMemo(() => {
    const walletCh = activePaymentChannels.find(c => c.type === "wallet" || c.requiresMember);
    return walletCh?.name || "Deduct Member";
  }, [activePaymentChannels]);

  const hasPosNonPackageItems = useMemo(() => {
    if (!selectedCustomer?.isMember) return false;
    return cart.some(item =>
      item.category !== "PACKAGE" &&
      item.id !== "topup-member-item" &&
      item.id !== "delivery-pickup-service-item" &&
      item.id !== "delivery-only-service-item"
    );
  }, [selectedCustomer, cart]);

  const hasEligibleMemberInstantPromo = useMemo(() => {
    if (isPaidJob || isPosAutoPromoDismissed) return false;
    if (!selectedCustomer?.isMember) return false;
    if (cart.length === 0) return false;
    for (const c of activePromoCampaigns) {
      if (c.campaignMode !== "INSTANT_DISCOUNT" && !c.instantRule) continue;
      const rule = c.instantRule;
      if (!rule || !rule.promoCode) continue;
      if (c.conditions?.excludeMember || c.conditions?.allowMember === false) continue;
      const calc = calculateInstantCampaignDiscount(cart, c);
      if (calc.meetsMinQuantity && calc.discountAmount > 0) return true;
    }
    return false;
  }, [isPaidJob, isPosAutoPromoDismissed, selectedCustomer?.isMember, cart, activePromoCampaigns]);

  const forceMemberPayment = useMemo(() => {
    if (hasEligibleMemberInstantPromo) return false;
    if (isMemberWalletDisallowedByPromo) return false;
    if (!selectedCustomer?.isMember) return false;
    return cart.some(item => 
      item.category !== "PACKAGE" && 
      item.id !== "topup-member-item" && 
      item.id !== "delivery-pickup-service-item" && 
      item.id !== "delivery-only-service-item"
    );
  }, [selectedCustomer, cart, isMemberWalletDisallowedByPromo, hasEligibleMemberInstantPromo]);

  useEffect(() => {
    if (isMemberWalletDisallowedByPromo && !isPaidJob) {
      if (paymentMethod === "credit" || posPaymentChannel === "Deduct Member") {
        setPaymentMethod("cash");
        setPosPaymentChannel("Cash / COD");
      }
    }
  }, [isMemberWalletDisallowedByPromo, isPaidJob, paymentMethod, posPaymentChannel]);

  const effectivePaymentChannel = forceMemberPayment ? memberWalletChannelName : posPaymentChannel;

  // Force member payment method (credit) for member customers adding non-package items
  useEffect(() => {
    if (forceMemberPayment || (hasPosNonPackageItems && !appliedPromo && !isMemberWalletDisallowedByPromo && !posPaymentChannel)) {
      const isExpired = isWalletExpired(selectedCustomer);
      const hasSufficient = !isExpired && (selectedCustomer?.creditBalance || 0) >= total;
      if (hasSufficient) {
        setIsPaid(true);
        setPaymentMethod("credit");
        setPosPaymentChannel(memberWalletChannelName);
      } else {
        setIsPaid(false);
        setPosPaymentChannel("");
      }
    }
  }, [forceMemberPayment, hasPosNonPackageItems, appliedPromo, isMemberWalletDisallowedByPromo, posPaymentChannel, total, selectedCustomer?.creditBalance, selectedCustomer?.memberExpiryDate, memberWalletChannelName]);



  const promptpayConfig = useMemo(() => {
    if (!settings) return null;
    if (settings.enablePromptPay !== "true") return null;
    const branchId = activeBranchId;
    const ppId = settings[`promptpayId_${branchId}`]?.trim() || settings[`promptpayId_global`]?.trim() || "";
    const ppName = settings[`promptpayName_${branchId}`]?.trim() || settings[`promptpayName_global`]?.trim() || "";
    return ppId ? { id: ppId, name: ppName } : null;
  }, [settings, activeBranchId]);

  const promptpayPayload = useMemo(() => {
    if (!promptpayConfig || !promptpayConfig.id || total <= 0) return "";
    try {
      return generatePromptPayPayload(promptpayConfig.id, total);
    } catch (e) {
      console.warn("Failed to generate PromptPay payload:", e);
      return "";
    }
  }, [promptpayConfig, total]);

  const receiptData = useMemo(() => {
    if (!isDraftPreview && latestJob) {
      const expressMatch = latestJob.remark?.match(/Express\s*(\d+)%/i);
      const expressPercent = expressMatch ? parseInt(expressMatch[1], 10) : 0;
      const jobSpeed = expressPercent > 0 ? `express_${expressPercent}` : "standard";
      const jobItems = Array.isArray(latestJob.items) 
        ? latestJob.items 
        : (latestJob.itemsJson ? JSON.parse(latestJob.itemsJson) : []);
      const jobSubtotal = jobItems.reduce((sum: number, item: any) => sum + safeCeil((item.price || 0) * (item.quantity || 0)), 0);
      const jobExpressIncluded = isExpressIncludedInItemPrice({
        brand: (latestJob as any).brand,
        items: jobItems,
        adminNotesJson: (latestJob as any).adminNotesJson,
      });
      const jobSurcharge = !jobExpressIncluded && expressPercent > 0 ? safeCeil(computeExpressEligibleSubtotal(jobItems) * (expressPercent / 100)) : 0;

      const vatMatch = latestJob.remark?.match(/VAT:\s*(\w+)\s*\((\d+(?:\.\d+)?)\%\)/i);
      const jobVatType = vatMatch ? vatMatch[1].toLowerCase() : "none";
      const jobVatRate = vatMatch ? parseFloat(vatMatch[2]) : 0;
      
      const promoMatch = latestJob.remark?.match(/Promo:\s*([^\s(]+)(?:\s*\((ALL|DELIVERY|[A-Z_ ]+):([\d.]+)\)|\s*\(-\u0E3F?([\d.]+)\))?/i);
      const parsedPromoDiscount = promoMatch ? parseFloat(promoMatch[3] || promoMatch[4] || "0") : 0;
      const parsedPromoCode = promoMatch && parsedPromoDiscount > 0 ? promoMatch[1] : null;
      const parsedPromoTarget = promoMatch && parsedPromoDiscount > 0 ? (promoMatch[2] || "ALL") : null;
      const isFreeDelivery = /Free\s*Delivery/i.test(latestJob.remark || "");
      const effectiveFee = isFreeDelivery ? 0 : (latestJob.fee || 0);
      const nonPromoDiscount = Math.max(0, (latestJob.discount || 0) - parsedPromoDiscount);
      const baseTotal = Math.max(0, jobSubtotal + jobSurcharge + effectiveFee - nonPromoDiscount - parsedPromoDiscount);
      let jobVatAmount = 0;
      if (jobVatType === "inclusive") {
        jobVatAmount = baseTotal * (jobVatRate / (100 + jobVatRate));
      } else if (jobVatType === "exclusive") {
        jobVatAmount = baseTotal * (jobVatRate / 100);
      }

      // Check for last payment timestamp in adminNotesJson
      let paymentTime: Date | null = null;
      try {
        if (latestJob.adminNotesJson) {
          const parsed = JSON.parse(latestJob.adminNotesJson);
          if (parsed && Array.isArray(parsed.payments) && parsed.payments.length > 0) {
            const lastPay = parsed.payments[parsed.payments.length - 1];
            if (lastPay && lastPay.timestamp) {
              paymentTime = new Date(lastPay.timestamp);
            }
          }
        }
      } catch {}

      const receiptDate = (latestJob.isPaid && paymentTime && !isNaN(paymentTime.getTime()))
        ? paymentTime
        : (latestJob.createdAt ? new Date(latestJob.createdAt) : new Date());

      const isRfJob = Boolean(latestJob.id && String(latestJob.id).toUpperCase().startsWith("RF-"));
      const cleanOriginalId = latestJob.id ? formatJobDisplayId(latestJob.id).replace(/^RF-/i, "") : "";
      const proformaMatch = latestJob.remark?.match(/Proforma:\s*(PR-[^\s|]+)/i);
      let rawProformaId = latestJob.proformaReceiptNumber || (latestJob as any).proformaNumber;
      if (!rawProformaId && !isRfJob && proformaMatch) {
        rawProformaId = proformaMatch[1];
      }
      if (isRfJob) {
        rawProformaId = cleanProformaNumber(rawProformaId) || (cleanOriginalId ? `PR-${cleanOriginalId}` : undefined);
      } else if (!rawProformaId) {
        rawProformaId = (latestJob.id ? generateProformaBaseNumber(latestJob.id) : undefined);
      }
      const cleanBaseProforma = cleanProformaNumber(rawProformaId) || (latestJob.id ? generateProformaBaseNumber(latestJob.id) : "");
      const revisionMatch = latestJob.remark?.match(/(?:Revision:\s*|Proforma:\s*PR-[^\s|]+-R)(\d+)/i);
      const parsedRev = latestJob.proformaRevision !== undefined ? Number(latestJob.proformaRevision) : (revisionMatch ? parseInt(revisionMatch[1], 10) : 0);
      const jobProformaRevision = isRfJob ? Math.max(1, parsedRev || 1) : parsedRev;

      const displayId = latestJob.id ? formatJobDisplayId(latestJob.id) : "";

      const isJobPaid = Boolean(latestJob.isShopPaid || (latestJob.source === "pos" && latestJob.isPaid));
      const isDraftDoc = !isJobPaid;

      const rawJobTotal = latestJob.totalAmount || 0;
      const exactExclusiveTotal = Math.round((baseTotal + jobVatAmount) * 100) / 100;
      const effectiveJobTotal = jobVatType === "exclusive"
        ? (jobItems.length > 0 && Math.abs(rawJobTotal - Math.ceil(exactExclusiveTotal)) <= 1
            ? exactExclusiveTotal
            : roundGrandTotal(rawJobTotal, jobVatType))
        : safeCeil(rawJobTotal);

      let jobWalletPaid = 0;
      try {
        if (latestJob.adminNotesJson) {
          const parsed = JSON.parse(latestJob.adminNotesJson);
          if (parsed && Array.isArray(parsed.payments)) {
            jobWalletPaid = parsed.payments
              .filter((p: any) => {
                const m = (p.method || "").toLowerCase();
                const c = (p.channel || "").toLowerCase();
                return m.includes("wallet") || m.includes("credit") || m === "member_wallet" || c.includes("wallet") || c.includes("member") || c.includes("deduct");
              })
              .reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0);
          }
        }
      } catch {}
      if (
        jobWalletPaid === 0 &&
        isJobPaid &&
        (((latestJob.paymentChannel || "").toLowerCase().includes("wallet")) ||
          ((latestJob.paymentChannel || "").toLowerCase().includes("member")) ||
          ((latestJob.paymentChannel || "").toLowerCase().includes("deduct")) ||
          latestJob.paymentMethod === "credit")
      ) {
        jobWalletPaid = effectiveJobTotal || 0;
      }

      return {
        id: displayId,
        receiptNumber: isJobPaid ? ((latestJob as any).receiptNumber || (displayId ? generateReceiptNumber(displayId) : undefined)) : undefined,
        jobId: latestJob.id,
        proformaId: cleanBaseProforma,
        proformaRevision: jobProformaRevision,
        createdAt: receiptDate,
        customerId: latestJob.customerId || selectedCustomer?.id,
        customerName: latestJob.customerName || "Walk-In",
        customerPhone: formatReceiptCustomerPhone({ jobPhone: latestJob.customerPhone, customer: selectedCustomer }),
        deliveryAddress: (latestJob as any).deliveryAddress || (latestJob.dropoffLocation && latestJob.dropoffLocation !== activeShop?.name ? latestJob.dropoffLocation : undefined) || selectedCustomer?.defaultAddress || undefined,
        items: jobItems,
        subtotal: jobSubtotal,
        expressSurcharge: jobSurcharge,
        serviceSpeed: jobSpeed,
        discount: nonPromoDiscount,
        discountPercent: latestJob.discountPercent || discountPercent || 0,
        promoCode: (latestJob as any).promoCode || parsedPromoCode || null,
        promoDiscount: (latestJob as any).promoDiscount !== undefined ? (latestJob as any).promoDiscount : (parsedPromoDiscount > 0 ? parsedPromoDiscount : null),
        promoTarget: (latestJob as any).promoTarget || parsedPromoTarget || null,
        total: effectiveJobTotal,
        isPaid: isJobPaid,
        paymentChannel: latestJob.paymentChannel,
        remark: latestJob.remark,
        isDraft: isDraftDoc,
        vatType: jobVatType,
        vatRate: jobVatRate,
        vatAmount: jobVatAmount,
        deliveryScheduledAt: latestJob.deliveryScheduledAt,
        status: latestJob.status,
        adminNotesJson: latestJob.adminNotesJson,
        deliveryFee: /Free\s*Delivery/i.test(latestJob.remark || "") ? 0 : (latestJob.fee || 0),
        walletBalance: latestJob.walletBalanceAfter != null
          ? (isDraftDoc ? (Number(latestJob.walletBalanceAfter) + jobWalletPaid) : Number(latestJob.walletBalanceAfter))
          : (latestJob.walletBalance != null
            ? latestJob.walletBalance
            : (selectedCustomer?.creditBalance || 0)),
        walletBalanceAfter: latestJob.walletBalanceAfter != null
          ? Number(latestJob.walletBalanceAfter)
          : undefined,
        isMember: latestJob.isMember !== undefined
          ? Boolean(latestJob.isMember)
          : Boolean(selectedCustomer?.isMember || selectedCustomer?.memberId),
        memberId: (latestJob as any).memberId || (latestJob as any).customerMemberId || selectedCustomer?.memberId || null,
        autoCapture: true
      };
    }

    // For Draft Preview, only include real existing payments if this is a recalled job that has them in DB
    const draftDate = proformaCreatedAt || new Date();
    let draftPayments: any[] = [];
    if (loadedJobId) {
      const loadedJob = jobs.find(j => j.id === loadedJobId);
      if (loadedJob?.adminNotesJson) {
        try {
          const parsed = JSON.parse(loadedJob.adminNotesJson);
          if (parsed && Array.isArray(parsed.payments)) {
            draftPayments = parsed.payments;
          }
        } catch {}
      }
    }

    const expressText = selectedExpressPercent > 0 ? `Express ${selectedExpressPercent}%` : "";

    const cleanBaseProforma = cleanProformaNumber(proformaReceiptNumber);
    const displayProforma = formatProformaNumber(cleanBaseProforma, proformaRevision ?? undefined);
    const isDelivery = Boolean(deliveryServiceType);
    const resolvedDraftAddress = isDelivery 
      ? (deliveryAddress.trim() || selectedCustomer?.defaultAddress || undefined)
      : undefined;
    const resolvedDraftDeliveryFee = isDelivery ? (parseFloat(localDeliveryPrice) || 0) : 0;

    return {
      id: displayProforma,
      proformaId: displayProforma,
      createdAt: draftDate,
      customerName: selectedCustomer ? selectedCustomer.name : "Walk-In",
      customerId: selectedCustomer?.id,
      customerPhone: formatReceiptCustomerPhone({ customer: selectedCustomer }),
      deliveryAddress: resolvedDraftAddress,
      isMember: Boolean(selectedCustomer?.isMember || selectedCustomer?.memberId),
      memberId: selectedCustomer?.memberId || null,
      walletBalance: selectedCustomer?.creditBalance,
      items: cart.map(item => ({ name: item.name, nameEn: item.nameEn, quantity: item.quantity, price: item.price, category: item.category, unit: item.unit })),
      subtotal: subtotal,
      expressSurcharge: expressSurcharge,
      serviceSpeed: serviceSpeed,
      discount: manualAdjustment + discountAmount,
      discountPercent: discountPercent,
      promoCode: appliedPromo?.code,
      promoDiscount: effectivePromoDiscount,
      promoTarget: appliedPromo?.applicableCategory && appliedPromo.applicableCategory !== "ALL" ? appliedPromo.applicableCategory : appliedPromo?.discountTarget,
      total: total,
      isPaid: loadedJobId ? isPaidJob : false,
      paymentChannel: (loadedJobId && isPaidJob) ? (effectivePaymentChannel || (paymentMethod === "cash" ? "Cash" : paymentMethod === "transfer" ? "Transfer" : paymentMethod === "card" ? "Card" : (selectedCustomer?.isMember ? memberWalletChannelName : "Credit Wallet"))) : undefined,
      remark: [remark, expressText, vatType !== "none" ? `VAT: ${vatType} (${vatRate}%)` : ""].filter(Boolean).join(" | ") || undefined,
      isDraft: true,
      vatType: vatType,
      vatRate: vatRate,
      vatAmount: vatAmount,
      deliveryScheduledAt: new Date(deliveryScheduledTime),
      status: undefined,
      adminNotesJson: draftPayments.length > 0 ? JSON.stringify({ payments: draftPayments }) : undefined,
      deliveryFee: resolvedDraftDeliveryFee
    };
  }, [isDraftPreview, latestJob, proformaCreatedAt, selectedCustomer, cart, subtotal, expressSurcharge, serviceSpeed, manualAdjustment, discountPercent, discountAmount, totalDiscount, effectivePromoDiscount, appliedPromo, total, isPaid, paymentMethod, remark, vatType, vatRate, vatAmount, deliveryScheduledTime, selectedExpressPercent, proformaReceiptNumber, proformaRevision, deliveryAddress, localDeliveryPrice, deliveryServiceType]);

  const handleStartWisePayment = async () => {
    if (isSpectatorMode) {
      toast.error(currentLanguage === "en" ? "Spectator Mode - Actions are disabled" : "โหมดผู้เฝ้าดู - ไม่สามารถทำรายการได้");
      return;
    }
    if (cart.length === 0) {
      toast.error(currentLanguage === "en" ? "Cart is empty" : "ตะกร้าว่างเปล่า กรุณาเลือกสินค้าก่อน");
      return;
    }

    if (loadedJobId) {
      const targetJob = jobs.find(j => j.id === loadedJobId) || latestJob;
      if (targetJob?.status === "cancel" || (targetJob?.status as string) === "cancelled") {
        toast.error(currentLanguage === "en" ? "Cannot process payment for a cancelled order." : "งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้");
        return;
      }
      setWisePaymentJob({
        id: loadedJobId,
        billNo: targetJob?.billNo,
        totalAmount: total,
        customerName: selectedCustomer?.name || targetJob?.customerName,
        customerPhone: selectedCustomer?.phone || targetJob?.customerPhone,
      });
      return;
    }

    // Save order first as unpaid with Wise channel, then open WisePaymentDialog
    setIsPaid(false);
    setPosPaymentChannel("Wise");
    await handleCheckout({ forceUnpaid: true, channelOverride: "Wise" });
  };

  const handleStartBeamPayment = async () => {
    if (isSpectatorMode) {
      toast.error(currentLanguage === "en" ? "Spectator Mode - Actions are disabled" : "โหมดผู้เฝ้าดู - ไม่สามารถทำรายการได้");
      return;
    }
    if (cart.length === 0) {
      toast.error(currentLanguage === "en" ? "Cart is empty" : "ตะกร้าว่างเปล่า กรุณาเลือกสินค้าก่อน");
      return;
    }

    if (loadedJobId) {
      const targetJob = jobs.find(j => j.id === loadedJobId) || latestJob;
      if (targetJob?.status === "cancel" || (targetJob?.status as string) === "cancelled") {
        toast.error(currentLanguage === "en" ? "Cannot process payment for a cancelled order." : "งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้");
        return;
      }
      const itemsPayload = cart.map(item => ({
        name: item.name,
        nameEn: item.nameEn || item.name,
        quantity: item.quantity,
        price: item.price,
        basePrice: item.basePrice,
        serviceId: item.id,
        category: item.category,
        unit: item.unit || 'pcs'
      }));
      await jobStore.updateJobDetails(loadedJobId, {
        items: itemsPayload as any,
        totalAmount: total,
        paymentChannel: "Gateway",
      });
      setOnlinePaymentJob({
        id: loadedJobId,
        billNo: targetJob?.billNo,
        totalAmount: total,
        customerName: selectedCustomer?.name || targetJob?.customerName,
        customerPhone: selectedCustomer?.phone || targetJob?.customerPhone,
      });
      return;
    }

    // Save order first as billing order with Gateway channel, then open OnlinePaymentDialog
    setIsPaid(false);
    setPosPaymentChannel("Gateway");
    await handleCheckout({ forceUnpaid: true, channelOverride: "Gateway" });
  };

  const handleCheckout = async (checkoutOptions?: { forceUnpaid?: boolean; channelOverride?: string } | unknown) => {
    const opts = (checkoutOptions && typeof checkoutOptions === "object" && ("forceUnpaid" in checkoutOptions || "channelOverride" in checkoutOptions))
      ? (checkoutOptions as { forceUnpaid?: boolean; channelOverride?: string })
      : undefined;
    if (isSpectatorMode) {
      toast.error(currentLanguage === "en" ? "Spectator Mode - Actions are disabled" : "โหมดผู้เฝ้าดู - ไม่สามารถทำรายการได้");
      return;
    }
    if (cart.length === 0) {
      toast.error("Cart is empty");
      return;
    }

    const loadedJobForPay = loadedJobId ? jobs.find(j => j.id === loadedJobId) : null;
    if (loadedJobForPay && (loadedJobForPay.status === "cancel" || (loadedJobForPay.status as string) === "cancelled")) {
      toast.error(currentLanguage === "en" ? "Cannot process payment for a cancelled order." : "งานที่อยู่ในสถานะ Cancel ไม่สามารถรับชำระเงินได้");
      return;
    }
    const wasAlreadyShopPaid = Boolean(loadedJobForPay?.isShopPaid || (loadedJobForPay?.source === "pos" && loadedJobForPay?.isPaid));
    let existingPaymentsPre: any[] = [];
    if (loadedJobForPay?.adminNotesJson) {
      try {
        const parsed = JSON.parse(loadedJobForPay.adminNotesJson);
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.payments)) {
          existingPaymentsPre = parsed.payments;
        }
      } catch {}
    }
    const alreadyPaidPre = existingPaymentsPre.reduce((s, p) => s + (Number(p.amount) || 0), 0);
    const remainingToPayPre = loadedJobForPay ? Math.max(0, total - alreadyPaidPre) : total;

    const effectiveChannelPre = opts?.channelOverride || effectivePaymentChannel;
    const isBeamOnlinePre = Boolean(
      opts?.forceUnpaid ||
      effectiveChannelPre?.toLowerCase().includes("beam") ||
      effectiveChannelPre?.toLowerCase().includes("gateway") ||
      posPaymentChannel?.toLowerCase().includes("beam") ||
      posPaymentChannel?.toLowerCase().includes("gateway")
    );
    const willBeShopPaid = !isBeamOnlinePre && Boolean(isPaid);

    if (willBeShopPaid && !canProcessShopPay) {
      toast.error(
        currentLanguage === "en"
          ? "Only Admin or Branch Managers are allowed to press Pay."
          : "เฉพาะผู้จัดการหน้าร้าน (Branch Manager) หรือ Admin เท่านั้นที่สามารถกด Pay รับชำระเงินได้"
      );
      return;
    }

    // Cash Validation Check
    if (willBeShopPaid && paymentMethod === "cash" && remainingToPayPre > 0) {
      const received = parseFloat(receivedCash);
      if (isNaN(received) || received < remainingToPayPre) {
        toast.error(
          currentLanguage === "en"
            ? "Invalid or insufficient cash amount"
            : "จำนวนเงินสดที่รับมาไม่ถูกต้องหรือไม่เพียงพอ"
        );
        return;
      }
    }

    // Wallet Balance Check — STRICT RULE: Only deduct wallet when Shop Paid = true (willBeShopPaid) and for remaining unpaid amount
    const finalCreditAlloc = (willBeShopPaid && paymentMethod === "credit" && (!wasAlreadyShopPaid || remainingToPayPre > 0))
      ? remainingToPayPre
      : 0;

    if (finalCreditAlloc > 0) {
      if (!selectedCustomer) {
        toast.error("Please select a customer for Member wallet payment");
        return;
      }
      if (isWalletExpired(selectedCustomer)) {
        toast.error("Wallet ของลูกค้าหมดอายุการใช้งานแล้ว ไม่สามารถตัดเงินได้ กรุณาให้ลูกค้า Top Up เพื่อต่ออายุ");
        return;
      }
      const balance = selectedCustomer.creditBalance || 0;
      if (balance < finalCreditAlloc) {
        toast.error(`Insufficient Member balance. Available: ฿${balance.toLocaleString()}. Required: ฿${finalCreditAlloc.toLocaleString()}`);
        return;
      }
    }


    let topUpTotal = 0;
    cart.forEach(item => {
      if (item.category === "PACKAGE" || item.name === "PACKAGE" || item.id === "topup-member-item") {
        topUpTotal += safeCeil((item.price || 0) * (item.quantity || 0));
      }
    });

    if (topUpTotal > 0) {
      if (!selectedCustomer) {
        toast.error("Please select a customer for Member Top-up");
        return;
      }
      if ((willBeShopPaid && paymentMethod === "credit") || finalCreditAlloc > 0) {
        toast.error("Cannot pay for Top-up using Member wallet");
        return;
      }
    }

    setIsProcessing(true);

    try {
      const isDeliveryCheck = Boolean(deliveryServiceType);
      const currentCartHash = computeCartHash({
        items: cart.map(it => ({ id: it.id, name: it.name, quantity: it.quantity, price: it.price })),
        serviceSpeed,
        fee: isDeliveryCheck ? (parseFloat(localDeliveryPrice) || 0) : 0,
        discountPercent,
        promoCode: appliedPromo?.code || promoCodeInput.trim() || null,
        promoDiscount: appliedPromo ? effectivePromoDiscount : 0,
        vatType,
        vatRate,
      });
      const cartChangedAfterProforma = Boolean(proformaReceiptNumber && lastProformaCartHash && (currentCartHash !== lastProformaCartHash));

      let targetProformaNum = proformaReceiptNumber;
      let effectiveRevision = proformaRevision;

      if (!targetProformaNum && loadedJobId && !isBeamOnlinePre && willBeShopPaid && cart.length > 0) {
        // Existing job being paid — generate proforma from job ID
        targetProformaNum = generateProformaBaseNumber(loadedJobId);
        effectiveRevision = 0;
        setProformaReceiptNumber(targetProformaNum);
        setProformaRevision(0);
        setLastProformaCartHash(currentCartHash);
      } else if (!targetProformaNum) {
        // New job — proforma will be generated after addJob() using finalJob.id (see below)
      } else if (cartChangedAfterProforma && willBeShopPaid) {
        effectiveRevision = (proformaRevision !== null ? proformaRevision : 0) + 1;
        setProformaRevision(effectiveRevision);
        setLastProformaCartHash(currentCartHash);
      }


      const expressText = selectedExpressPercent > 0 ? `Express ${selectedExpressPercent}%` : "";
      const vatText = vatType !== "none" ? `VAT: ${vatType} (${vatRate}%)` : "";
      const cleanBaseProforma = cleanProformaNumber(targetProformaNum);
      const proformaStr = cleanBaseProforma ? `Proforma: ${cleanBaseProforma}${effectiveRevision !== null && effectiveRevision > 0 ? `-R${effectiveRevision}` : ""}` : "";
      const resolvedPromoTarget = appliedPromo?.applicableCategory && appliedPromo.applicableCategory !== "ALL" ? appliedPromo.applicableCategory : (appliedPromo?.discountTarget || "ALL");
      const promoStr = (showDiscount || appliedPromo || promoCodeInput.trim()) ? (
        appliedPromo
          ? `Promo: ${appliedPromo.code} (${resolvedPromoTarget}:${effectivePromoDiscount})`
          : (promoCodeInput.trim() ? `Promo: ${promoCodeInput.trim().toUpperCase()}` : "")
      ) : "";
      const finalRemark = [
        proformaStr,
        promoStr,
        remark,
        expressText,
        vatText
      ].filter(Boolean).join(" | ") || undefined;

      // Fetch loaded job existing notes/logs if editing a saved order or creating a new order
      const loadedJob = jobs.find(j => j.id === loadedJobId);
      let existingPayments: any[] = [];
      let existingNotes: any[] = [];
      let existingNotesObj: Record<string, any> = {};
      if (loadedJob && loadedJob.adminNotesJson) {
        try {
          const parsed = JSON.parse(loadedJob.adminNotesJson);
          if (Array.isArray(parsed)) {
            existingNotes = parsed;
          } else if (parsed && typeof parsed === "object") {
            existingNotesObj = parsed;
            if (Array.isArray(parsed.payments)) existingPayments = parsed.payments;
            if (Array.isArray(parsed.notes)) existingNotes = parsed.notes;
          }
        } catch (e) {}
      }

      // Construct new payments list for this transaction
      const newPayments: any[] = [];
      const timestamp = new Date().toISOString();
      const shiftId = CASHIER_SHIFT_ENABLED ? activeShift?.id : undefined;

      const isBeamOnlineChannel = isBeamOnlinePre;

      const payAmt = loadedJob ? Math.max(0, total - existingPayments.reduce((s, p) => s + p.amount, 0)) : total;
      if (willBeShopPaid && payAmt > 0) {
        const paymentRecord: any = { 
          amount: payAmt, 
          method: paymentMethod, 
          channel: effectiveChannelPre || undefined,
          timestamp, 
          shiftId,
          paidBy: user?.name || user?.email || "POS Counter"
        };
        if (paymentMethod === "cash") {
          const receivedVal = parseFloat(receivedCash);
          if (!isNaN(receivedVal) && receivedVal >= payAmt) {
            paymentRecord.received = receivedVal;
            paymentRecord.change = receivedVal - payAmt;
          }
        }
        newPayments.push(paymentRecord);
      }

      const finalPayments = [...existingPayments, ...newPayments];
      const totalPaid = finalPayments.reduce((s, p) => s + p.amount, 0);
      const isPaidFlag = isBeamOnlineChannel ? false : (willBeShopPaid || (total > 0 && totalPaid >= total));

      // Determine backward-compatible payment method & channel
      let finalMethod: any = paymentMethod;
      let finalChannel = undefined;

      const getStandardChannelName = (m: string) => {
        if (m === "cash") return "Cash / COD";
        if (m === "transfer") return "Transfer";
        if (m === "card") return "Credit Card";
        if (m === "credit") return selectedCustomer?.isMember ? memberWalletChannelName : "HQ/Credit";
        return m ? m.toUpperCase() : undefined;
      };

      if (effectiveChannelPre) {
        finalChannel = effectiveChannelPre;
        finalMethod = paymentMethod;
      } else if (newPayments.length > 0) {
        const lastPay = newPayments[newPayments.length - 1];
        finalMethod = lastPay.method;
        finalChannel = lastPay.channel || getStandardChannelName(lastPay.method);
      } else if (finalPayments.length > 0) {
        const lastPay = finalPayments[finalPayments.length - 1];
        finalMethod = lastPay.method;
        finalChannel = lastPay.channel || getStandardChannelName(lastPay.method);
      } else {
        finalChannel = effectiveChannelPre || getStandardChannelName(paymentMethod);
      }


      const isDismissedAutoPromoToSave = Boolean(
        !appliedPromo && !promoCodeInput.trim() && (userDismissedPromo || existingNotesObj?.dismissedAutoPromo)
      );
      const paymentsJsonStr = JSON.stringify({
        ...existingNotesObj,
        payments: finalPayments,
        ...(existingNotes.length > 0 ? { notes: existingNotes } : {}),
        dismissedAutoPromo: isDismissedAutoPromoToSave,
      });

      const isDelivery = Boolean(deliveryServiceType);
      const isPickupAndDelivery = deliveryServiceType === "both";
      const isDeliveryOnly = deliveryServiceType === "delivery_only";
      const resolvedDropoff = isDelivery
        ? (deliveryAddress.trim() || selectedCustomer?.defaultAddress || activeShop?.address || "Customer Address")
        : (activeShop?.name || "That Laundry Shop (Branch 1)");
      let resolvedDropoffCoords = activeShop?.coords || { lat: 13.7417, lng: 100.5526 };
      if (isDelivery) {
        if (selectedCustomer?.defaultCoords?.lat) {
          resolvedDropoffCoords = selectedCustomer.defaultCoords;
        } else {
          const addrToMatch = (deliveryAddress.trim() || selectedCustomer?.defaultAddress || "").toLowerCase();
          const matchedPoi = addrToMatch ? allPois.find(p => p.name && (addrToMatch.includes(p.name.toLowerCase()) || p.name.toLowerCase().includes(addrToMatch))) : null;
          if (matchedPoi && matchedPoi.coords && matchedPoi.coords.lat && matchedPoi.coords.lng) {
            resolvedDropoffCoords = matchedPoi.coords;
          }
        }
      }
      const resolvedDeliveryFee = isDelivery ? (parseFloat(localDeliveryPrice) || 0) : 0;

      // Calculate initial member wallet balance after this transaction (ONLY when Shop Paid = true)
      let initialWalletBalanceAfter: number | null = loadedJob?.walletBalanceAfter ?? null;
      if (selectedCustomer && isPaidFlag) {
        if (finalCreditAlloc > 0) {
          initialWalletBalanceAfter = Math.round(((selectedCustomer.creditBalance || 0) - finalCreditAlloc) * 100) / 100;
        } else if (topUpTotal > 0 && !wasAlreadyShopPaid) {
          initialWalletBalanceAfter = Math.round(((selectedCustomer.creditBalance || 0) + topUpTotal) * 100) / 100;
        } else if (!wasAlreadyShopPaid || initialWalletBalanceAfter === null) {
          initialWalletBalanceAfter = selectedCustomer.isMember ? (selectedCustomer.creditBalance ?? null) : null;
        }
      }

      let finalJob = null;
      const isPosBillUrlBelongingToJob = (u: string, jobId: string | null) => {
        if (typeof u !== "string" || u.includes("proforma-DRAFT") || u.includes("/DRAFT/")) return false;
        if (!jobId) {
          return !u.includes("proforma-") && !u.includes("receipt-");
        }
        const cleanId = jobId.replace(/^RF-/i, "");
        if (u.includes("proforma-") && !u.includes(jobId) && !u.includes(cleanId)) return false;
        if (u.includes("receipt-") && !u.includes(jobId) && !u.includes(cleanId)) return false;
        return true;
      };
      if (loadedJobId) {
        const loadedJob = jobs.find(j => j.id === loadedJobId);
        let existingBills: string[] = [];
        try {
          if (loadedJob && loadedJob.billImageUrl) {
            const parsed = JSON.parse(loadedJob.billImageUrl);
            if (Array.isArray(parsed)) existingBills = parsed;
            else if (typeof parsed === 'string') existingBills = [parsed];
          }
        } catch {}
        const allSessionUrls = Array.from(new Set([...capturedReceiptUrlsRef.current, ...sessionCapturedReceiptUrls]))
          .filter(u => isPosBillUrlBelongingToJob(u, loadedJobId));
        const cleanExistingBills = existingBills.filter(u => isPosBillUrlBelongingToJob(u, loadedJobId));
        const mergedBills = Array.from(new Set([...cleanExistingBills, ...allSessionUrls])).filter(u => !isPaidFlag || (!u.includes(`receipt-${loadedJobId}`) && !u.includes("/receipt-")));

        const updateType = isPickupAndDelivery ? "full_service" : (isDelivery ? "delivery" : "in_store");
        const updateStatus = hasPosPackage 
          ? "topup" 
          : (isPickupAndDelivery ? "pending" : (loadedJob?.status || "billing"));
        const updatePickupLoc = isPickupAndDelivery 
          ? (deliveryAddress.trim() || selectedCustomer?.defaultAddress || "Customer Address")
          : (loadedJob?.pickupLocation || "POS Counter (Walk-in)");
        const updatePickupCoords = isPickupAndDelivery 
          ? resolvedDropoffCoords 
          : (loadedJob?.pickupCoords || activeShop?.coords || { lat: 13.7417, lng: 100.5526 });

        await jobStore.updateJobDetails(loadedJobId, {
          type: updateType,
          dropoffLocation: resolvedDropoff,
          dropoffCoords: resolvedDropoffCoords,
          deliveryAddress: isDelivery ? (deliveryAddress.trim() || selectedCustomer?.defaultAddress || undefined) : undefined,
          pickupLocation: updatePickupLoc,
          pickupCoords: updatePickupCoords,
          fee: resolvedDeliveryFee,
          totalAmount: total,
          discount: manualAdjustment + totalDiscount,
          discountPercent: discountPercent,
          items: cart.map(item => ({ name: item.name, nameEn: item.nameEn, quantity: item.quantity, price: item.price, category: item.category, unit: item.unit, serviceId: item.id })),
          isPaid: isPaidFlag,
          isShopPaid: isPaidFlag, // POS payment always marks shop as paid
          paymentMethod: isPaidFlag ? finalMethod : undefined,
          paymentChannel: isPaidFlag ? finalChannel : (finalChannel || undefined),
          remark: finalRemark,
          adminNotesJson: paymentsJsonStr,
          status: updateStatus,
          completedAt: !isDelivery && isPaidFlag && isStandardPlan ? new Date() : undefined,
          pickupScheduledAt: isPickupAndDelivery ? new Date() : undefined,
          deliveryScheduledAt: new Date(deliveryScheduledTime),
          shiftId: CASHIER_SHIFT_ENABLED ? (activeShift?.id || loadedJob?.shiftId || undefined) : undefined,
          billImageUrl: mergedBills.length > 0 ? JSON.stringify(mergedBills) : undefined,
          proformaReceiptNumber: targetProformaNum || undefined,
          proformaNumber: targetProformaNum || undefined,
          proformaRevision: targetProformaNum ? (effectiveRevision ?? undefined) : undefined,
          proformaCartHash: targetProformaNum ? (currentCartHash || undefined) : undefined,
          walletBalanceAfter: initialWalletBalanceAfter,
        } as any);

        const allJobs = jobStore.getSnapshot();
        finalJob = allJobs.find(j => j.id === loadedJobId);
      } else {
        const allSessionUrls = Array.from(new Set([...capturedReceiptUrlsRef.current, ...sessionCapturedReceiptUrls]))
          .filter(u => isPosBillUrlBelongingToJob(u, null));
        const targetType = isPickupAndDelivery ? "full_service" : (isDelivery ? "delivery" : "in_store");
        const targetStatus = hasPosPackage ? "topup" : (isPickupAndDelivery ? "pending" : "billing");
        const targetPickupLoc = isPickupAndDelivery 
          ? (deliveryAddress.trim() || selectedCustomer?.defaultAddress || "Customer Address")
          : "POS Counter (Walk-in)";
        const targetPickupCoords = isPickupAndDelivery 
          ? resolvedDropoffCoords 
          : (activeShop?.coords || { lat: 13.7417, lng: 100.5526 });

        finalJob = await jobStore.addJob({
          source: "pos",
          type: targetType,
          customerId: selectedCustomer?.id,
          customerName: selectedCustomer ? selectedCustomer.name : "Walk-In",
          customerPhone: formatReceiptCustomerPhone({ customer: selectedCustomer }),
          pickupLocation: targetPickupLoc,
          dropoffLocation: resolvedDropoff,
          deliveryAddress: isDelivery ? (deliveryAddress.trim() || selectedCustomer?.defaultAddress || undefined) : undefined,
          pickupCoords: targetPickupCoords,
          dropoffCoords: resolvedDropoffCoords,
          totalAmount: total,
          discount: manualAdjustment + totalDiscount,
          discountPercent: discountPercent,
          items: cart.map(item => ({ name: item.name, nameEn: item.nameEn, quantity: item.quantity, price: item.price, category: item.category, unit: item.unit, serviceId: item.id })),
          serviceType: (cart[0]?.id as ServiceType) || "wash_fold",
          status: targetStatus,
          completedAt: !isDelivery && isStandardPlan && isPaidFlag ? new Date() : undefined,
          fee: resolvedDeliveryFee, 
          branchId: activeShop?.id || activeBranchId,
          shiftId: CASHIER_SHIFT_ENABLED ? (activeShift?.id || undefined) : undefined,
          isPaid: isPaidFlag,
          isShopPaid: isPaidFlag, // POS payment always marks shop as paid
          paymentMethod: isPaidFlag ? finalMethod : undefined,
          paymentChannel: isPaidFlag ? finalChannel : (finalChannel || undefined),
          remark: finalRemark,
          walletBalanceAfter: initialWalletBalanceAfter,
          adminNotesJson: paymentsJsonStr,
          createdBy: user?.name || user?.email || "POS Counter",
          pickupScheduledAt: isPickupAndDelivery ? new Date() : undefined,
          deliveryScheduledAt: new Date(deliveryScheduledTime),
          billImageUrl: allSessionUrls.length > 0 ? JSON.stringify(allSessionUrls) : undefined,
          proformaReceiptNumber: targetProformaNum || undefined,
          proformaNumber: targetProformaNum || undefined,
          proformaRevision: targetProformaNum ? (effectiveRevision ?? undefined) : undefined,
          proformaCartHash: targetProformaNum ? (currentCartHash || undefined) : undefined,
        });

        // For new POS jobs: generate proforma from real job ID only if paid (or explicitly generated) with actual items!
        if (finalJob && !targetProformaNum && isPaidFlag && cart.length > 0) {
          targetProformaNum = (finalJob as any).proformaNumber || generateProformaBaseNumber(finalJob.id);
          effectiveRevision = 0;
          setProformaReceiptNumber(targetProformaNum);
          setProformaRevision(0);
          setLastProformaCartHash(currentCartHash);
          if ((finalJob as any).proformaNumber !== targetProformaNum) {
            await jobStore.updateJobDetails(finalJob.id, {
              proformaNumber: targetProformaNum,
              proformaRevision: 0,
              proformaCartHash: currentCartHash,
            } as any);
          }
          finalJob = {
            ...finalJob,
            proformaNumber: targetProformaNum,
            proformaRevision: 0,
            proformaCartHash: currentCartHash,
          };
        }
      }

      // Member balance adjustment — STRICT RULE: ONLY when Shop Paid = true (isPaidFlag)
      let balanceAdjustment = 0;
      if (selectedCustomer && isPaidFlag) {
        if (finalCreditAlloc > 0) {
          balanceAdjustment = -finalCreditAlloc;
        } else if (topUpTotal > 0 && !wasAlreadyShopPaid) {
          balanceAdjustment = topUpTotal;
        }
      }

      if (balanceAdjustment !== 0 && selectedCustomer && isPaidFlag) {
        const isDeduct = balanceAdjustment < 0;
        const updates: Partial<Customer> & Record<string, any> = { 
          creditBalanceDelta: balanceAdjustment,
          walletTxType: isDeduct ? 'DEDUCT' : 'ADJUST_ADD',
          walletRefId: finalJob?.id || null,
          walletRefType: 'job',
          actorId: user?.id || null,
          actorName: user?.name || user?.email || 'POS Staff',
          branchId: activeBranchId || activeShop?.id || null,
        };
        
        if (balanceAdjustment > 0) {
          updates.isMember = true;
          updates.memberExpiryDate = calculateWalletExpiryDate(new Date());
          updates.memberStartDate = selectedCustomer.memberStartDate || new Date();
          const priceLists = priceListStore.getSnapshot();
          const memberList = priceLists.find(p => p.name.toLowerCase().includes("member"));
          if (memberList) {
            updates.priceListId = memberList.id;
          }
        }

        const updatedCust = await customerStore.updateCustomer(selectedCustomer.id, updates);
        const confirmedBalance = updatedCust?.creditBalance ?? ((selectedCustomer.creditBalance || 0) + balanceAdjustment);
        
        // Update local state copy to immediately reflect in current view
        setSelectedCustomer(prev => prev ? { 
          ...prev, 
          creditBalance: confirmedBalance,
          isMember: updates.isMember !== undefined ? updates.isMember : prev.isMember,
          memberExpiryDate: updates.memberExpiryDate !== undefined ? updates.memberExpiryDate : prev.memberExpiryDate,
          priceListId: updates.priceListId !== undefined ? updates.priceListId : prev.priceListId
        } : null);

        if (finalJob) {
          const prevSavedWalletBal = finalJob.walletBalanceAfter;
          const prevSavedCustomerId = finalJob.customerId;
          finalJob = {
            ...finalJob,
            walletBalanceAfter: confirmedBalance,
            customerId: selectedCustomer.id,
            isMember: updates.isMember !== undefined ? updates.isMember : (selectedCustomer.isMember || balanceAdjustment > 0),
          };
          if (
            prevSavedWalletBal === null ||
            prevSavedWalletBal === undefined ||
            Math.abs(Number(prevSavedWalletBal) - confirmedBalance) > 0.001 ||
            prevSavedCustomerId !== selectedCustomer.id
          ) {
            await jobStore.updateJobDetails(finalJob.id, {
              walletBalanceAfter: confirmedBalance,
              customerId: selectedCustomer.id,
            } as any);
          }
        }
      } else if (finalJob && selectedCustomer) {
        finalJob = {
          ...finalJob,
          walletBalanceAfter: isPaidFlag ? (selectedCustomer.creditBalance ?? null) : (loadedJob?.walletBalanceAfter ?? null),
          customerId: selectedCustomer.id,
          isMember: selectedCustomer.isMember ?? false,
        };
      }

      if (isPaidFlag && selectedCustomer?.isNew && selectedCustomer?.id) {
        await customerStore.updateCustomer(selectedCustomer.id, { 
          isNew: false,
          actorId: user?.id || null,
          actorName: user?.name || user?.email || 'POS Staff',
        });
        setSelectedCustomer(prev => prev ? { ...prev, isNew: false } : null);
      }

      setLatestJob(finalJob);

      // [AUTO-PROFORMA for POS] Only auto-capture when Pay (willBeShopPaid) is triggered; unpaid edits require explicit Proforma button confirmation
      if (finalJob && targetProformaNum && willBeShopPaid) {
        const cleanBaseProforma = cleanProformaNumber(targetProformaNum);
        const effectiveRev = effectiveRevision || 0;
        const proformaFilename = `proforma-${cleanBaseProforma}-rev${effectiveRev}.png`;

        const existingBillUrls: string[] = (() => {
          try {
            if (finalJob.billImageUrl) {
              const parsed = JSON.parse(finalJob.billImageUrl);
              return Array.isArray(parsed) ? parsed : [parsed];
            }
          } catch {}
          return [];
        })();

        const alreadyCaptured = 
          capturedReceiptUrlsRef.current.some(url => url.includes(proformaFilename)) ||
          sessionCapturedReceiptUrls.some(url => url.includes(proformaFilename)) ||
          existingBillUrls.some(url => url.includes(proformaFilename));

        if (!alreadyCaptured) {
          const targetJobId = finalJob.id;
          const paperSize = settings?.receiptPaperSize;
          const isA5 = paperSize === "A5";

          const resolvedItems = (finalJob.items && Array.isArray(finalJob.items) && finalJob.items.length > 0)
            ? finalJob.items
            : (finalJob.itemsJson ? JSON.parse(finalJob.itemsJson) : cart.map(item => ({ name: item.name, nameEn: item.nameEn, quantity: item.quantity, price: item.price, category: item.category, unit: item.unit, serviceId: item.id })));

          // Calculate pre-deduction wallet balance for proforma invoice
          const preDeductBalance = (finalJob.walletBalanceAfter != null
            ? Number(finalJob.walletBalanceAfter)
            : (selectedCustomer?.creditBalance || 0)) + (finalCreditAlloc > 0 ? finalCreditAlloc : 0);

          const posProformaAdminNotes = (() => {
            try {
              if (!finalJob.adminNotesJson) return undefined;
              const parsed = JSON.parse(finalJob.adminNotesJson);
              delete parsed.payments;
              return JSON.stringify(parsed);
            } catch {
              return undefined;
            }
          })();

          const proformaCapData: any = {
            ...formatJobToReceiptData({
              ...finalJob,
              items: resolvedItems,
              proformaNumber: targetProformaNum,
              proformaRevision: effectiveRev,
              isShopPaid: false,
              isPaid: false,
              adminNotesJson: posProformaAdminNotes,
              walletBalance: preDeductBalance,
              walletBalanceAfter: undefined,
              isDraft: true,
            } as any),
            items: resolvedItems,
            isDraft: true,
            isPaid: false,
            isShopPaid: false,
            adminNotesJson: posProformaAdminNotes,
            proformaRevision: effectiveRev,
            proformaId: cleanBaseProforma,
            jobId: targetJobId,
            autoCapture: false,
            walletBalance: preDeductBalance,
            walletBalanceAfter: undefined,
          };

          const { enqueueBackgroundCapture } = await import("@/lib/background-capture-queue");
          enqueueBackgroundCapture(async () => {
            try {
              const blob = isA5
                ? await (await import("@/lib/a5-canvas-generator")).generateA5ReceiptImage(proformaCapData, activeShop)
                : await (await import("@/lib/thermal-canvas-generator")).generateThermalReceiptImage(proformaCapData, activeShop);

              if (blob) {
                const { uploadReceiptImage } = await import("@/lib/thermal-canvas-generator");
                const proformaUrl = await uploadReceiptImage(blob, targetJobId, proformaFilename);
                if (proformaUrl) {
                  if (!capturedReceiptUrlsRef.current.includes(proformaUrl)) {
                    capturedReceiptUrlsRef.current.push(proformaUrl);
                  }
                  setSessionCapturedReceiptUrls(prev => prev.includes(proformaUrl) ? prev : [...prev, proformaUrl]);

                  const latestDbJobs = jobStore.getSnapshot();
                  const targetDbJob = latestDbJobs.find(j => j.id === targetJobId);
                  let currentBills: string[] = [];
                  try {
                    if (targetDbJob?.billImageUrl) {
                      const parsed = JSON.parse(targetDbJob.billImageUrl);
                      currentBills = Array.isArray(parsed) ? parsed : [parsed];
                    }
                  } catch {}

                  if (!currentBills.includes(proformaUrl)) {
                    const merged = [proformaUrl, ...currentBills];
                    await jobStore.updateJobDetails(targetJobId, {
                      billImageUrl: JSON.stringify(merged),
                      __silentBackground: true,
                    } as any);
                  }
                }
              }
            } catch (err) {
              console.warn("[AutoProforma POS] Background proforma capture failed:", err);
            }
          });
        }
      }

      // [AUTO-RECEIPT for POS] Guarantee REC image is generated in background when paid with laundry items,
      // even if the cashier closes the Receipt Dialog immediately.
      if (finalJob && isPaidFlag && hasPosActualItems) {
        const targetJobId = finalJob.id;
        const receiptFilename = `receipt-${targetJobId}.png`;
        const isA5 = settings?.receiptPaperSize === "A5";
        const capturedFinalJob = finalJob;

        const { enqueueBackgroundCapture } = await import("@/lib/background-capture-queue");
        enqueueBackgroundCapture(async () => {
          try {
            const { generateA5ReceiptImage, markReceiptCaptureStarted, clearReceiptCaptureLock } = await import("@/lib/a5-canvas-generator");
            const { generateThermalReceiptImage, uploadReceiptImage } = await import("@/lib/thermal-canvas-generator");
            clearReceiptCaptureLock(receiptFilename);
            if (!markReceiptCaptureStarted(receiptFilename)) return;

            const currentDbJob = { ...(jobStore.getSnapshot().find(j => j.id === targetJobId) || {}), ...capturedFinalJob };
            const recData = formatJobToReceiptData({
              ...currentDbJob,
              isPaid: true,
              isShopPaid: true,
            } as any);
            recData.isDraft = false;
            recData.isPaid = true;
            recData.autoCapture = true;
            if (appliedPromo) {
              recData.promoCode = appliedPromo.code;
              recData.promoDiscount = effectivePromoDiscount;
              recData.promoTarget = appliedPromo.discountTarget;
            }

            const blob = isA5
              ? await generateA5ReceiptImage(recData, activeShop)
              : await generateThermalReceiptImage(recData, activeShop);
            if (!blob) {
              clearReceiptCaptureLock(receiptFilename);
              return;
            }
            const receiptUrl = await uploadReceiptImage(blob, targetJobId, receiptFilename);
            if (!receiptUrl) {
              clearReceiptCaptureLock(receiptFilename);
              return;
            }
            if (!capturedReceiptUrlsRef.current.includes(receiptUrl)) {
              capturedReceiptUrlsRef.current.push(receiptUrl);
            }
            setSessionCapturedReceiptUrls(prev => prev.includes(receiptUrl) ? prev : [...prev, receiptUrl]);

            const latestDbJobs = jobStore.getSnapshot();
            const targetDbJob = latestDbJobs.find(j => j.id === targetJobId);
            let currentBills: string[] = [];
            try {
              if (targetDbJob?.billImageUrl) {
                const parsed = JSON.parse(targetDbJob.billImageUrl);
                currentBills = Array.isArray(parsed) ? parsed : [parsed];
              }
            } catch {}
            const filtered = currentBills.filter(u => !u.includes(receiptFilename) && !u.includes("/receipt-"));
            const merged = [receiptUrl, ...filtered];
            await jobStore.updateJobDetails(targetJobId, {
              billImageUrl: JSON.stringify(merged),
              __silentBackground: true,
            } as any);
          } catch (err) {
            console.warn("[AutoReceipt POS] Background receipt capture failed:", err);
          }
        });
      }

      if (appliedPromo && effectivePromoDiscount > 0 && finalJob?.id) {
        handleRedeemPromo(
          appliedPromo.code,
          finalJob.id,
          total + effectivePromoDiscount,
          effectivePromoDiscount
        );
      }

      // Handle promotion coupons earned by this order (ซักครบ 1,000 บ. ได้วอยเชอร์ซักรองเท้า 100.-)
      const directIssuedCoupons = (finalJob as any)?.issuedCoupons;
      if (Array.isArray(directIssuedCoupons) && directIssuedCoupons.length > 0) {
        const issuedCodes = directIssuedCoupons.map((c: any) => c.code).join(", ");
        toast.success(
          currentLanguage === "en"
            ? `🎉 Order earned Voucher reward! Code: ${issuedCodes}`
            : `🎉 ออเดอร์นี้ได้รับวอยเชอร์ส่วนลดซักรองเท้า 100 บาท! รหัส: ${issuedCodes}`,
          { duration: 8000 }
        );
        if (selectedCustomer?.id) {
          getCustomerCouponsAction({ customerId: selectedCustomer.id, status: "ACTIVE" })
            .then(cRes => {
              if (cRes.success && cRes.coupons) {
                setAvailableCoupons(cRes.coupons as unknown as CustomerCoupon[]);
              }
            }).catch(() => {});
        }
      } else if (finalJob?.id && selectedCustomer?.id && directIssuedCoupons === undefined && finalJob.isShopPaid) {
        evaluateAndIssuePromotionCouponsAction({
          jobId: finalJob.id,
          customerId: selectedCustomer.id,
          actor: { id: user?.id, name: user?.name || user?.email || "POS Cashier" },
        }).then((res) => {
          if (res.success && res.qualified && res.couponsIssued && res.couponsIssued.length > 0) {
            const issuedCodes = res.couponsIssued.map((c: any) => c.code).join(", ");
            toast.success(
              currentLanguage === "en"
                ? `🎉 Order earned Voucher reward! Code: ${issuedCodes}`
                : `🎉 ออเดอร์นี้ได้รับวอยเชอร์ส่วนลดซักรองเท้า 100 บาท! รหัส: ${issuedCodes}`,
              { duration: 8000 }
            );
            if (selectedCustomer?.id) {
              getCustomerCouponsAction({ customerId: selectedCustomer.id, status: "ACTIVE" })
                .then(cRes => {
                  if (cRes.success && cRes.coupons) {
                    setAvailableCoupons(cRes.coupons as unknown as CustomerCoupon[]);
                  }
                }).catch(() => {});
            }
          }
        }).catch((err) => {
          console.warn("[Promotion POS] Evaluation failed (non-blocking):", err);
        });
      }

      const isBeamOnline = (finalChannel?.toLowerCase().includes("beam") || finalChannel?.toLowerCase().includes("gateway") || isBeamOnlineChannel) && !isPaidFlag;
      const isWiseChannel = finalChannel?.toLowerCase().includes("wise") && !isPaidFlag;
      if (isBeamOnline && finalJob) {
        setOnlinePaymentJob({
          id: finalJob.id,
          billNo: finalJob.billNo,
          totalAmount: finalJob.totalAmount || total,
          customerName: finalJob.customerName,
          customerPhone: finalJob.customerPhone,
        });
      } else if (isWiseChannel && finalJob) {
        setWisePaymentJob({
          id: finalJob.id,
          billNo: finalJob.billNo,
          totalAmount: finalJob.totalAmount || total,
          customerName: finalJob.customerName,
          customerPhone: finalJob.customerPhone,
        });
      } else {
        setShowReceipt(true);
        playAudioFeedback("success");
        if (isPaidFlag) {
          import("@/lib/cash-drawer").then(({ triggerCashDrawerIfEnabled }) => {
            triggerCashDrawerIfEnabled("pay", finalChannel || paymentMethod, newPayments, settings);
          }).catch(() => {});
        }
      }

      let descriptionMsg = `Order for ${selectedCustomer ? selectedCustomer.name : "Walk-In"} has been recorded.`;
      if (isPaidFlag) {
        if (paymentMethod === "cash" && receivedCash) {
          const receivedVal = parseFloat(receivedCash);
          if (!isNaN(receivedVal) && receivedVal > total) {
            const changeVal = receivedVal - total;
            descriptionMsg = currentLanguage === "en"
              ? `Order recorded. Change to return: ฿${changeVal.toFixed(2)}`
              : `บันทึกรายการสำเร็จ เงินทอนที่ต้องคืน: ฿${changeVal.toFixed(2)}`;
          } else if (!isNaN(receivedVal) && receivedVal === total) {
            descriptionMsg = currentLanguage === "en"
              ? `Order recorded. Exact amount received: ฿${total.toFixed(2)}`
              : `บันทึกรายการสำเร็จ รับเงินพอดี: ฿${total.toFixed(2)}`;
          }
        } else if (selectedCustomer) {
          if (finalCreditAlloc > 0) {
            const newBalance = (selectedCustomer.creditBalance || 0) - finalCreditAlloc;
            descriptionMsg = `Order recorded. ฿${finalCreditAlloc.toFixed(2)} deducted from Member wallet. New balance: ฿${newBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}.`;
          } else if (topUpTotal > 0) {
            const newBalance = (selectedCustomer.creditBalance || 0) + topUpTotal;
            const upgradedText = !selectedCustomer.isMember ? " (Upgraded to MEMBER automatically)" : "";
            descriptionMsg = `Order recorded. ฿${topUpTotal.toFixed(2)} added to Member wallet. New balance: ฿${newBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}${upgradedText}.`;
          }
        }
      }

      toast.success(loadedJobId ? "Order Updated Successfully" : "Order Synced Successfully", {
        description: descriptionMsg
      });
      resetCartForm();
    } catch (err) {
      toast.error(loadedJobId ? "Failed to update order" : "Failed to sync order");
    } finally {
      setIsProcessing(false);
    }
  };

  if (CASHIER_SHIFT_ENABLED && !hasLoadedShift) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-4rem)] w-full bg-background font-sans gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="text-sm font-medium text-muted-foreground">
          {currentLanguage === "en" ? "Checking shift status..." : "กำลังตรวจสอบสถานะกะพนักงาน..."}
        </p>
      </div>
    );
  }

  if (CASHIER_SHIFT_ENABLED && hasLoadedShift && activeShift && isShiftFromPreviousDay) {
    return (
      <>
        <div className="flex items-center justify-center h-[calc(100vh-4rem)] w-full bg-background/95 backdrop-blur-sm font-sans p-4">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md bg-card border border-border shadow-2xl rounded-2xl p-6 relative overflow-hidden"
          >
            {/* Top aesthetic accent line */}
            <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-rose-500 to-amber-500" />
            
            <div className="flex flex-col items-center text-center mb-6">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-500/10 text-rose-500 mb-3">
                <ShieldAlert size={28} />
              </div>
              <h2 className="text-xl font-black text-foreground tracking-tight text-center w-full flex justify-center">
                {currentLanguage === "en" ? "Pending Shift Detected" : "ตรวจพบกะค้าง"}
              </h2>
              <p className="text-xs text-muted-foreground mt-1 font-medium leading-relaxed text-center">
                {currentLanguage === "en"
                  ? `You have an unclosed cashier shift from ${format(new Date(activeShift.openedAt), "dd/MM/yyyy")}. Please count the remaining cash and close the shift before proceeding.`
                  : `คุณมีกะค้างของวันที่ ${format(new Date(activeShift.openedAt), "dd/MM/yyyy")} ยังไม่ได้ปิด กรุณาตรวจนับยอดเงินและปิดกะก่อนเริ่มการขายใหม่`}
              </p>
            </div>

            <div className="space-y-4">
              <Button
                type="button"
                onClick={() => {
                  setActualCash("");
                  setCloseShiftNotes("");
                  setIsCloseShiftOpen(true);
                }}
                className="w-full bg-rose-600 hover:bg-rose-500 dark:bg-rose-600 dark:hover:bg-rose-500 text-white font-bold h-10 rounded-xl flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-rose-600/15"
              >
                <Banknote size={16} />
                {currentLanguage === "en" ? "Close Shift & Count Cash" : "ปิดกะและตรวจนับเงิน (Close Shift)"}
              </Button>
            </div>

            <div className="mt-5 pt-4 border-t border-border flex items-center justify-between text-[11px] text-muted-foreground font-semibold">
              <span>{currentLanguage === "en" ? "Pending Shift Staff:" : "พนักงานกะค้าง:"} {activeShift.userName}</span>
              <span>
                {currentLanguage === "en"
                  ? `Opened at: ${format(new Date(activeShift.openedAt), "HH:mm")}`
                  : `เปิดเมื่อ: ${format(new Date(activeShift.openedAt), "HH:mm น.")}`}
              </span>
            </div>
          </motion.div>
        </div>

        <CloseShiftDialog
          isOpen={isCloseShiftOpen}
          onOpenChange={setIsCloseShiftOpen}
          activeShift={activeShift}
          activeShiftStats={activeShiftStats}
          currentLanguage={currentLanguage}
        />
        {renderActiveShiftDetailsDialog()}
      </>
    );
  }


  // Branch Selection Portal (shown to any user who has multiple branches and has not selected one yet)
  if (shops.length > 1 && !activeBranchId) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-background font-sans p-6 relative overflow-hidden">
        <div className="absolute inset-0 bg-grid-pattern opacity-10" />
        
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-3xl bg-card border border-border shadow-2xl rounded-2xl p-8 relative overflow-hidden z-10"
        >
          <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-primary to-indigo-500" />
          
          <div className="text-center mb-8">
            <div className="flex justify-center mb-3">
              <div className="h-12 w-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                <Store size={24} />
              </div>
            </div>
            <h1 className="text-xl font-black text-foreground tracking-tight">
              {currentLanguage === "en" ? "Select Branch to Operate" : "เลือกสาขาเพื่อเริ่มงาน"}
            </h1>
            <p className="text-[10px] text-muted-foreground mt-1 font-semibold">
              {currentLanguage === "en" 
                ? "Select any branch below to start using the POS system."
                : "กรุณาเลือกสาขาที่ต้องการเริ่มต้นระบบ POS"}
            </p>
          </div>
          
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {shops.map(shop => {
              const activeShopShift = shop.isPosEnabled ? allOpenShifts.find(s => s.branchId === shop.id) : null;
              return (
                <motion.button
                  key={shop.id}
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => {
                    setActiveBranchId(shop.id);
                    localStorage.setItem("pos_active_branch_id", shop.id);
    playAudioFeedback("click");
                  }}
                  className="flex flex-col items-start text-left p-4.5 bg-muted/20 hover:bg-muted/40 border border-border hover:border-primary/40 rounded-xl cursor-pointer transition-all shadow-sm w-full relative overflow-hidden"
                >
                  <div className="flex items-center justify-between w-full mb-2">
                    <Store size={16} className="text-primary" />
                    {activeShopShift ? (
                      <div className="flex items-center gap-1 bg-emerald-500/10 dark:bg-emerald-500/15 px-2 py-0.5 rounded-full border border-emerald-500/25">
                        <span className="flex h-1.5 w-1.5 relative">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span>
                        </span>
                        <span className="text-[8px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
                          {currentLanguage === "en" ? "Active" : "เปิดกะอยู่"}
                        </span>
                      </div>
                    ) : (
                      <div className="bg-muted px-2 py-0.5 rounded-full border border-border/40">
                        <span className="text-[8px] font-bold text-muted-foreground uppercase tracking-wider">
                          {currentLanguage === "en" ? "No Shift" : "ยังไม่เปิดกะ"}
                        </span>
                      </div>
                    )}
                  </div>
                  <span className="text-xs font-black text-foreground">{shop.name}</span>
                  <span className="text-[9px] text-muted-foreground font-semibold mt-1 line-clamp-2 leading-relaxed">{shop.address}</span>
                  
                  <div className="mt-3.5 pt-2 border-t border-border/40 w-full flex items-center justify-between text-[8.5px] font-bold">
                    <span className="text-muted-foreground/80">
                      {currentLanguage === "en" ? "Cashier Session:" : "สถานะรอบกะ:"}
                    </span>
                    {activeShopShift ? (
                      <span className="text-emerald-600 dark:text-emerald-400 font-extrabold truncate max-w-[130px]">
                        {activeShopShift.userName}
                      </span>
                    ) : (
                      <span className="text-muted-foreground/60">
                        {currentLanguage === "en" ? "No active session" : "ยังไม่มีการเปิดกะ"}
                      </span>
                    )}
                  </div>
                </motion.button>
              );
            })}
          </div>
        </motion.div>
        {renderActiveShiftDetailsDialog()}
      </div>
    );
  }

  if (CASHIER_SHIFT_ENABLED && hasLoadedShift && activeShift && activeShift.branchId !== activeBranchId && !isSpectatorMode) {
    const shiftBranchName = shops.find(s => s.id === activeShift.branchId)?.name || "สาขาอื่น";
    return (
      <div className="flex items-center justify-center h-[calc(100vh-4rem)] w-full bg-background/95 backdrop-blur-sm font-sans p-4">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="w-full max-w-md bg-card border border-border shadow-2xl rounded-2xl p-6 relative overflow-hidden text-center"
        >
          <div className="absolute top-0 left-0 right-0 h-1.5 bg-rose-500" />
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-500/10 text-rose-500 mx-auto mb-4">
            <ShieldAlert size={28} />
          </div>
          <h2 className="text-lg font-black text-foreground tracking-tight">
            {currentLanguage === "en" ? "Active Shift at Another Branch" : "พบรอบกะเปิดอยู่ที่สาขาอื่น"}
          </h2>
          <p className="text-xs text-muted-foreground mt-2 font-medium leading-relaxed">
            {currentLanguage === "en"
              ? `You currently have an active cashier shift open at branch "${shiftBranchName}". Please switch back to "${shiftBranchName}" to close it before operating at this branch.`
              : `คุณมีรอบกะที่ยังเปิดค้างอยู่ที่สาขา "${shiftBranchName}" กรุณาสลับกลับไปที่สาขา "${shiftBranchName}" เพื่อทำการปิดกะก่อนเริ่มขายที่สาขานี้`}
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <Button
              onClick={() => {
                setActiveBranchId(activeShift.branchId);
                localStorage.setItem("pos_active_branch_id", activeShift.branchId);
    playAudioFeedback("click");
              }}
              className="w-full bg-primary hover:bg-primary/95 text-white font-bold h-10 rounded-xl cursor-pointer"
            >
              {currentLanguage === "en" ? `Switch Back to ${shiftBranchName}` : `สลับกลับไปที่ ${shiftBranchName}`}
            </Button>
            {shops.length > 1 && (
              <Button
                variant="outline"
                onClick={() => {
                  setActiveBranchId("");
                  localStorage.removeItem("pos_active_branch_id");
                  playAudioFeedback("delete");
                }}
                className="w-full border-border text-foreground font-bold h-10 rounded-xl cursor-pointer"
              >
                {currentLanguage === "en" ? "Change Selected Branch" : "เปลี่ยนสาขาอื่น"}
              </Button>
            )}
          </div>
        </motion.div>
      </div>
    );
  }

  if (CASHIER_SHIFT_ENABLED && hasLoadedShift && !activeShift && !isSpectatorMode) {
    const handleOpenShift = async (e: React.FormEvent) => {
      e.preventDefault();
      const cashVal = parseFloat(startingCash);
      if (isNaN(cashVal) || cashVal < 0) {
        toast.error(
          currentLanguage === "en"
            ? "Please enter a valid starting float (must be at least 0)"
            : "กรุณาระบุเงินทอนเริ่มต้นให้ถูกต้อง (ต้องไม่น้อยกว่า 0)"
        );
        return;
      }
      if (!user?.id || !activeShop?.id) return;
      setIsShiftSubmitting(true);
      try {
        await shiftStore.openShift(user.id, user.name || user.email, activeShop.id, cashVal, openShiftNotes);
        toast.success(
          currentLanguage === "en"
            ? "Cashier shift opened successfully. POS ready."
            : "เปิดรอบลิ้นชักเงินสดสำเร็จแล้ว เริ่มต้นการขายได้"
        );
        setStartingCash("");
        setOpenShiftNotes("");
      } catch (err) {
        toast.error(
          currentLanguage === "en"
            ? "Failed to open cashier shift"
            : "ไม่สามารถเปิดรอบลิ้นชักเงินสดได้"
        );
      } finally {
        setIsShiftSubmitting(false);
      }
    };

    return (
      <>
        <div className="flex items-center justify-center h-[calc(100vh-4rem)] w-full bg-background/95 backdrop-blur-sm font-sans p-4">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md bg-card border border-border shadow-2xl rounded-2xl p-6 relative overflow-hidden"
          >
            {/* Top aesthetic accent line */}
            <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-emerald-500 to-teal-500" />
            
            <div className="flex flex-col items-center text-center mb-6">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-500 mb-3">
                <Banknote size={28} />
              </div>
              <h2 className="text-xl font-black text-foreground tracking-tight">
                {currentLanguage === "en" ? "Open Cashier Shift" : "ระบบเปิดรอบลิ้นชักเงินสด"}
              </h2>
              <p className="text-xs text-muted-foreground mt-1 font-medium">
                {currentLanguage === "en"
                  ? "Please specify starting float to begin using POS."
                  : "กรุณาระบุเงินทอนเริ่มต้นเพื่อเริ่มต้นใช้งานระบบ POS"}
              </p>
            </div>

            {branchActiveShift ? (
              <div className="space-y-4 text-center mt-4">
                <div className="p-4 bg-rose-50 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-900/30 rounded-xl text-rose-800 dark:text-rose-200 text-xs font-semibold leading-relaxed shadow-sm">
                  {currentLanguage === "en" ? (
                    <>
                      A cashier shift is currently active by staff: <span className="font-bold underline">{branchActiveShift.userName}</span>.
                      <br />
                      You cannot open a new shift or perform transactions until they close their shift.
                    </>
                  ) : (
                    <>
                      มีรอบกะกำลังเปิดใช้งานอยู่โดยพนักงาน: <span className="font-bold underline">{branchActiveShift.userName}</span>
                      <br />
                      คุณไม่สามารถเปิดกะใหม่หรือทำรายการขายได้ จนกว่าพนักงานท่านดังกล่าวจะทำการปิดกะ
                    </>
                  )}
                </div>
                
                <div className="flex flex-col gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full bg-background border-border hover:bg-muted text-foreground font-bold h-10 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm"
                    onClick={() => {
                      setViewingShiftDetails({ shift: branchActiveShift, shopName: activeShop?.name || "สาขา" });
                    }}
                  >
                    <Eye className="h-4 w-4 text-primary" />
                    {currentLanguage === "en" ? "View Active Shift Details" : "ดูรายละเอียดกะที่เปิดอยู่"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full bg-background border-border hover:bg-muted text-foreground font-bold h-10 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm"
                    onClick={async () => {
                      setIsShiftSubmitting(true);
                      try {
                        if (user?.id) {
                          await shiftStore.fetchActiveShift(user.id, activeShop?.id || activeBranchId, true);
                          toast.success(
                            currentLanguage === "en"
                              ? "Status refreshed successfully."
                              : "รีเฟรชสถานะสำเร็จแล้ว"
                          );
                        }
                      } catch (e) {
                        toast.error(
                          currentLanguage === "en"
                            ? "Failed to refresh status"
                            : "ไม่สามารถรีเฟรชสถานะได้"
                        );
                      } finally {
                        setIsShiftSubmitting(false);
                      }
                    }}
                    disabled={isShiftSubmitting}
                  >
                    {isShiftSubmitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {currentLanguage === "en" ? "Refreshing..." : "กำลังรีเฟรช..."}
                      </>
                    ) : (
                      <>
                        <RefreshCw className="h-4 w-4" />
                        {currentLanguage === "en" ? "Refresh Status" : "รีเฟรชสถานะ"}
                      </>
                    )}
                  </Button>
                  {shops.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setActiveBranchId("");
                        localStorage.removeItem("pos_active_branch_id");
                      }}
                      className="w-full text-muted-foreground font-bold h-9 rounded-xl text-xs cursor-pointer"
                    >
                      {currentLanguage === "en" ? "Switch Branch" : "สลับไปสาขาอื่น"}
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={handleOpenShift} className="space-y-4">
                <div className="space-y-1.5 text-left">
                  <Label htmlFor="startingCash" className="text-xs font-bold text-foreground">
                    {currentLanguage === "en" ? "Starting Float (฿) *" : "เงินทอนเริ่มต้น (฿) *"}
                  </Label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-muted-foreground">฿</span>
                    <Input
                      id="startingCash"
                      type="number"
                      step="any"
                      required
                      placeholder="0.00"
                      className="pl-7 bg-muted/50 border-border text-foreground font-black focus-visible:ring-emerald-500"
                      value={startingCash}
                      onChange={(e) => setStartingCash(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5 text-left">
                  <Label htmlFor="openShiftNotes" className="text-xs font-bold text-foreground">
                    {currentLanguage === "en" ? "Additional Notes (Optional)" : "บันทึกเพิ่มเติม (ถ้ามี)"}
                  </Label>
                  <Input
                    id="openShiftNotes"
                    type="text"
                    placeholder={
                      currentLanguage === "en"
                        ? "e.g., morning shift, extra float..."
                        : "เช่น กะเช้า, เงินทอนสำรองเพิ่มเติม..."
                    }
                    className="bg-muted/50 border-border text-xs focus-visible:ring-emerald-500"
                    value={openShiftNotes}
                    onChange={(e) => setOpenShiftNotes(e.target.value)}
                  />
                </div>

                <div className="pt-3 space-y-2">
                  <Button
                    type="submit"
                    disabled={isShiftSubmitting}
                    className="w-full bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white font-bold h-10 rounded-xl flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-emerald-600/15"
                  >
                    {isShiftSubmitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {currentLanguage === "en" ? "Opening Shift..." : "กำลังเปิดกะพนักงาน..."}
                      </>
                    ) : (
                      <>
                        {currentLanguage === "en" ? "Open Shift & Start Sales" : "เปิดกะและเริ่มต้นขาย (Open Shift)"}
                      </>
                    )}
                  </Button>
                  {shops.length > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setActiveBranchId("");
                        localStorage.removeItem("pos_active_branch_id");
                        playAudioFeedback("delete");
                      }}
                      className="w-full border-border text-foreground font-bold h-10 rounded-xl cursor-pointer"
                    >
                      {currentLanguage === "en" ? "Change Selected Branch" : "เปลี่ยนสาขาอื่น / ย้อนกลับ"}
                    </Button>
                  )}
                </div>
              </form>
            )}
            
            <div className="pt-2.5 text-center">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  fetchClosedShifts();
                  setIsShiftHistoryOpen(true);
                }}
                className="text-[10.5px] text-muted-foreground hover:text-foreground cursor-pointer font-bold flex items-center gap-1.5 mx-auto hover:bg-transparent"
              >
                <History size={12} />
                {currentLanguage === "en" ? "View Shift History" : "ดูประวัติกะย้อนหลัง"}
              </Button>
            </div>

            <div className="mt-5 pt-4 border-t border-border flex items-center justify-between text-[11px] text-muted-foreground font-semibold">
              <span>{currentLanguage === "en" ? "Staff:" : "พนักงาน:"} {user?.name || user?.email || "Unknown"}</span>
              <span>
                {currentLanguage === "en"
                  ? `Server Time: ${format(new Date(), "HH:mm")}`
                  : `เวลาเซิร์ฟเวอร์: ${format(new Date(), "HH:mm น.")}`}
              </span>
            </div>
          </motion.div>
        </div>
        <ShiftHistoryDialog
          isOpen={isShiftHistoryOpen}
          onOpenChange={setIsShiftHistoryOpen}
          isLoading={isLoadingClosedShifts}
          shifts={closedShifts}
          currentLanguage={currentLanguage === "en" ? "en" : "th"}
        />
        {renderActiveShiftDetailsDialog()}
      </>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-background overflow-hidden font-sans relative">
      {isSpectatorMode && (
        <div className="bg-amber-500 text-white text-[11px] font-black py-2 px-6 flex items-center justify-between shadow-sm shrink-0 z-50">
          <div className="flex items-center gap-2">
            <ShieldAlert size={14} className="animate-pulse" />
            <span>
              {currentLanguage === "en"
                ? `SPECTATOR MODE - Monitoring ${activeShop?.name || "Branch"} (Active Cashier: ${branchActiveShift?.userName})`
                : `โหมดผู้เฝ้าดู - กำลังตรวจสอบสาขา ${activeShop?.name || "สาขา"} (แคชเชียร์ปัจจุบัน: ${branchActiveShift?.userName})`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                if (branchActiveShift) {
                  setViewingShiftDetails({ shift: branchActiveShift, shopName: activeShop?.name || "สาขา" });
                }
              }}
              className="bg-white/20 hover:bg-white/30 text-white font-bold px-2.5 py-1 rounded-lg text-[9px] uppercase transition-all shrink-0 cursor-pointer"
            >
              {currentLanguage === "en" ? "View Shift Details" : "ดูรายละเอียดกะ"}
            </button>
            <button
              onClick={() => {
                setActiveBranchId("");
                localStorage.removeItem("pos_active_branch_id");
                playAudioFeedback("delete");
              }}
              className="bg-white/20 hover:bg-white/30 text-white font-bold px-2.5 py-1 rounded-lg text-[9px] uppercase transition-all shrink-0 cursor-pointer"
            >
              {currentLanguage === "en" ? "Change Branch" : "เปลี่ยนสาขา"}
            </button>
          </div>
        </div>
      )}

      {/* Integrated POS Header Bar */}
      <header className="flex h-16 items-center justify-between px-6 shrink-0 bg-card border-b border-border shadow-sm">
        <div className="flex items-center gap-6 min-w-0 flex-1">
          <div>
            <h1 className="text-sm sm:text-base lg:text-lg font-black text-foreground tracking-tight whitespace-nowrap">Point of Sale</h1>
            <p className="hidden md:block text-[10px] text-muted-foreground font-semibold mt-0.5">Create and process over-the-counter orders</p>
          </div>

          {shops.length > 1 && (
            <div className="flex items-center gap-1.5 border border-border bg-muted/30 hover:bg-muted/50 transition-colors rounded-xl px-2.5 py-1 shadow-sm shrink-0">
              <Store size={12} className="text-muted-foreground" />
              <select
                value={activeBranchId}
                onChange={(e) => {
                  setActiveBranchId(e.target.value);
    playAudioFeedback("click");
                }}
                className="bg-transparent text-[11px] font-black text-foreground outline-none cursor-pointer border-none p-0 pr-5 appearance-none select-none focus:ring-0 focus:outline-none"
                style={{
                  backgroundImage: `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'></polyline></svg>")`,
                  backgroundRepeat: "no-repeat",
                  backgroundPosition: "right center",
                  backgroundSize: "10px"
                }}
              >
                {shops.map(s => (
                  <option key={s.id} value={s.id} className="bg-card text-foreground font-semibold text-xs">
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Product Search - Now right next to the POS title */}
          <div className="relative w-44 sm:w-52 lg:w-60 shrink-0">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" size={13} />
            <Input 
              placeholder="Search services..." 
              className="pl-8 sm:pl-9 pr-8 w-full bg-muted/40 border-border h-8 sm:h-9 text-[10px] sm:text-xs rounded-xl text-foreground focus-visible:ring-primary shadow-sm"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  playAudioFeedback("delete");
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5 rounded-full hover:bg-muted transition-colors cursor-pointer"
              >
                <X size={10} />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-4 shrink-0 min-w-0">
          {/* Active Shift Header Badge & Close Shift button */}
          {CASHIER_SHIFT_ENABLED && activeShift && (
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-xl bg-muted border border-border shadow-sm shrink-0">
              <div className="flex h-6.5 w-6.5 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500 shrink-0">
                <Banknote size={14} />
              </div>
              <div className="text-left leading-none">
                <p className="text-[9px] text-muted-foreground font-bold">
                  {currentLanguage === "en" ? "Expected Cash" : "เงินในลิ้นชัก"}
                </p>
                <p className="text-[11px] font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
                  ฿{activeShiftStats.expectedCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </p>
              </div>
              {!isSpectatorMode && (
                <Button 
                  variant="ghost" 
                  size="sm" 
                  type="button"
                  className="h-6.5 px-2.5 text-[10px] font-black text-red-650 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 hover:border-red-500/30 rounded-lg ml-1.5 cursor-pointer transition-all shadow-sm flex items-center"
                  onClick={() => {
                    setActualCash("");
                    setCloseShiftNotes("");
                    setIsCloseShiftOpen(true);
                  }}
                >
                  {currentLanguage === "en" ? "Close Shift" : "ปิดกะ"}
                </Button>
              )}
              <Button 
                variant="ghost" 
                size="sm" 
                type="button"
                className="h-6.5 px-2.5 text-[10px] font-black text-blue-650 dark:text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/20 hover:border-blue-500/30 rounded-lg ml-1 cursor-pointer transition-all shadow-sm flex items-center gap-1"
                onClick={() => {
                  fetchClosedShifts();
                  setIsShiftHistoryOpen(true);
                }}
              >
                <History size={10} />
                {currentLanguage === "en" ? "History" : "ประวัติกะ"}
              </Button>
            </div>
          )}

          {/* Manual Cash Drawer Kick Button */}
          {settings?.cashDrawerShowManualButton !== "false" && !isSpectatorMode && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              className="h-8 px-2.5 text-[11px] font-black text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 border-amber-200 dark:border-amber-800 rounded-xl cursor-pointer transition-all shadow-xs flex items-center gap-1.5"
              onClick={async () => {
                const { kickCashDrawer } = await import("@/lib/cash-drawer");
                const res = await kickCashDrawer();
                if (res.success) {
                  toast.success(currentLanguage === "en" ? "Cash drawer opened" : "เปิดลิ้นชักเรียบร้อยแล้ว");
                } else {
                  toast.error(res.error || (currentLanguage === "en" ? "Failed to open drawer" : "ไม่สามารถเปิดลิ้นชักได้ กรุณาตรวจสอบการจับคู่อุปกรณ์"));
                }
              }}
              title={currentLanguage === "en" ? "Open Cash Drawer" : "เปิดลิ้นชักเก็บเงิน"}
            >
              <Banknote size={14} />
              <span className="hidden sm:inline">{currentLanguage === "en" ? "Open Drawer" : "เปิดลิ้นชัก"}</span>
            </Button>
          )}

          {/* Desktop User profile badge at the top-right corner */}
          {user && (
            <div className="hidden lg:flex items-center gap-2.5 px-3 py-1.5 rounded-xl border border-border bg-muted shrink-0 shadow-sm">
              <div
                className="w-6 h-6 rounded-lg flex items-center justify-center text-[10px] font-black"
                style={{ background: "var(--brand)", color: "var(--brand-fg)" }}
              >
                {(user.name || user.email || "A")[0].toUpperCase()}
              </div>
              <div className="text-left leading-none">
                <p className="text-xs font-semibold text-foreground">{user.name || user.email}</p>
                <p className="text-[10px] text-muted-foreground capitalize mt-0.5">{user.role}</p>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Main Body Layout */}
      <div className="flex-1 flex gap-5 p-5 overflow-hidden min-h-0">
        {/* Product Catalog Area (Left) */}
        <div className="w-[calc(66%-10px)] shrink-0 flex flex-col min-w-0 h-full overflow-hidden">
          {isNearClosing && (
            <div className="mb-4 p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 text-xs font-bold flex items-center gap-2 shrink-0 animate-pulse">
              <ShieldAlert size={14} className="shrink-0" />
              <span>
                {currentLanguage === "en"
                  ? `Shop is closing soon (Closing: ${settings?.shopCloseTime || "19:00"}). Please count cash and close cashier shift at the end of operations.`
                  : `ใกล้ถึงเวลาปิดร้านแล้ว (เวลาปิด: ${settings?.shopCloseTime || "19:00"} น.) กรุณาตรวจนับเงินสดและปิดกะให้เรียบร้อยเมื่อสิ้นสุดรอบการขาย`}
              </span>
            </div>
          )}

          {/* Corporate B2B Contract Indicator Banner */}
          {activeCorpPriceList && (
            <div className="mb-3.5 p-3 rounded-2xl bg-indigo-50/90 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 flex items-center justify-between gap-3 shrink-0 shadow-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Building size={16} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-black text-indigo-950 dark:text-indigo-200 truncate">
                      {activeCorpPriceList.name}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300">
                      {showAllStoreServices 
                        ? (currentLanguage === "en" ? "Viewing Store Catalog" : "กำลังดูสินค้าทั้งหมดของร้าน")
                        : (currentLanguage === "en" ? `Contract Catalog (${corporateServices.length} items)` : `แคตตาล็อกตามสัญญา (${corporateServices.length} รายการ)`)}
                    </span>
                    {vatType !== "none" && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300">
                        {vatType === "exclusive" 
                          ? (currentLanguage === "en" ? `Exclude VAT (+${vatRate}%)` : `แยก VAT (+${vatRate}%)`)
                          : (currentLanguage === "en" ? `Include VAT (${vatRate}%)` : `รวม VAT (${vatRate}%)`)}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-indigo-700/80 dark:text-indigo-400 font-medium truncate">
                    {showAllStoreServices 
                      ? (currentLanguage === "en" ? "Contract prices will be applied automatically when adding to cart." : "ราคาสัญญาจะถูกนำมาคำนวณอัตโนมัติเมื่อเลือกสินค้า")
                      : (currentLanguage === "en" ? "Showing company-specific contract catalog and special rates." : "แสดงเฉพาะรายการสินค้าและราคาตามสัญญาขององค์กรนี้")}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setShowAllStoreServices(!showAllStoreServices);
                  setSelectedCategory("All");
    playAudioFeedback("click");
                }}
                className="shrink-0 h-8 text-xs font-bold rounded-xl border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 cursor-pointer"
              >
                {showAllStoreServices
                  ? (currentLanguage === "en" ? "Show Contract Only" : "ดูเฉพาะสินค้าสัญญา")
                  : (currentLanguage === "en" ? "Show Store Catalog" : "ดูสินค้าทั้งหมดของร้าน")}
              </Button>
            </div>
          )}

        {/* Categories Header / Back Navigation */}
        <div className="flex items-center gap-3 pb-3.5 shrink-0 select-none">
          {selectedCategory !== "All" || searchQuery ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setSelectedCategory("All");
                setSearchQuery("");
    playAudioFeedback("click");
              }}
              className="border-border text-foreground font-bold h-8.5 rounded-xl cursor-pointer text-xs flex items-center gap-1.5 hover:bg-muted"
            >
              <ArrowLeft size={13} />
              {currentLanguage === "en" ? "Back to Categories" : "ย้อนกลับไปหน้าหมวดหมู่"}
            </Button>
          ) : null}
          
          <h2 className="text-xs font-black text-foreground uppercase tracking-wider">
            {selectedCategory === "All" 
              ? (searchQuery 
                  ? `Search Results: "${searchQuery}"` 
                  : (activeCorpPriceList && !showAllStoreServices ? (currentLanguage === "en" ? "Contract Items" : "รายการสินค้าตามสัญญา") : (currentLanguage === "en" ? "Service Categories" : "หมวดหมู่บริการ"))) 
              : selectedCategory}
          </h2>
        </div>

        {/* Dynamic Category Portal vs Product Grid View */}
        {selectedCategory === "All" && !searchQuery && (!activeCorpPriceList || showAllStoreServices || categories.filter(cat => cat !== "All").length > 1) ? (
          <div className="flex-1 overflow-y-auto pr-1 min-h-0 select-none">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 pb-4">
              {categories.filter(cat => cat !== "All").map(cat => {
                const style = getCategoryStyles(cat);
                const count = categoryCounts[cat] || 0;
                return (
                  <motion.div
                    whileHover={{ y: -3, scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    key={cat}
                    onClick={() => {
                      setSelectedCategory(cat);
    playAudioFeedback("click");
                    }}
                    className={`bg-card border border-border ${style.hover} p-6 rounded-2xl shadow-sm cursor-pointer transition-all flex flex-col items-center justify-center text-center h-44 relative group overflow-hidden`}
                  >
                    <div className="absolute inset-0 bg-gradient-to-br from-primary/5 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
                    <div className={`w-14 h-14 rounded-2xl ${style.bg} flex items-center justify-center mb-4 shadow-sm group-hover:scale-110 transition-transform`}>
                      {style.icon}
                    </div>
                    <h3 className="font-black text-foreground text-sm uppercase tracking-wide group-hover:text-primary transition-colors">
                      {cat}
                    </h3>
                    <span className="text-[10px] text-muted-foreground font-semibold mt-1.5 bg-muted px-2 py-0.5 rounded-full">
                      {count} {count === 1 ? "Item" : "Items"}
                    </span>
                  </motion.div>
                );
              })}
            </div>
          </div>
        ) : (
          /* Product Cards Grid (Scrollable Container) */
          <div className="flex-1 overflow-y-auto pr-1 min-h-0">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5 pb-4">
              <AnimatePresence mode="popLayout">
                {filteredProducts.length > 0 ? (
                  filteredProducts.map(product => {
                    const displayName = (currentLanguage === "en" && product.nameEn) ? product.nameEn : product.name;
                    const isDisabled = (
                      isPaidJob ||
                      (cart.some(item => item.category === "PACKAGE" || item.name === "PACKAGE") && product.category !== "PACKAGE" && product.name !== "PACKAGE") ||
                      (cart.some(item => item.category !== "PACKAGE" && item.name !== "PACKAGE") && (product.category === "PACKAGE" || product.name === "PACKAGE"))
                    );
                    const isPkgProduct = product.category === "PACKAGE" || product.name === "PACKAGE";
                    const pkgPrice = getProductPrice(product);
                    const isCustomPricePackage = isPkgProduct && (!pkgPrice || pkgPrice <= 0 || product.id === "topup-member-item");
                    return (
                      <motion.div
                        layout
                        key={product.id}
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        whileHover={isDisabled || isSpectatorMode || isCustomPricePackage ? {} : { y: -2 }}
                        whileTap={isDisabled || isSpectatorMode || isCustomPricePackage ? {} : { scale: 0.96 }}
                        onClick={isDisabled || isSpectatorMode || isCustomPricePackage ? undefined : () => addToCart(product)}
                        className={`bg-card p-3 rounded-xl border border-border shadow-sm transition-all group flex flex-col justify-between ${
                          (isDisabled || isSpectatorMode) ? "opacity-40 pointer-events-none select-none" : ""
                        } ${
                          (isCustomPricePackage || isSpectatorMode) ? "" : "cursor-pointer hover:shadow-md hover:border-primary/25"
                        }`}
                      >
                        <div className="flex items-start gap-2 mb-2">
                          {(() => {
                            const customImg =
                              serviceItemImages[product.id] ||
                              serviceItemImages[(product.name || "").trim().toUpperCase()];
                            return customImg ? (
                              <div className="w-9 h-9 rounded-lg bg-muted overflow-hidden border border-border/60 shrink-0">
                                <img
                                  src={customImg}
                                  alt={displayName}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                            ) : (
                              <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center group-hover:bg-primary/10 transition-colors shrink-0">
                                {getProductIcon(product.icon, product.name, product.nameEn, product.category)}
                              </div>
                            );
                          })()}
                          <div className="flex-1 min-w-0">
                            <h3 className="font-bold text-foreground text-[12.5px] whitespace-normal break-normal leading-tight" title={displayName}>
                              {(displayName || "").replace(/\s*\/\s*/g, "/\u200B")}
                            </h3>
                          </div>
                        </div>
                        
                        {isCustomPricePackage ? (
                          <div className="space-y-2 mt-1 pt-1 border-t border-border/50" onClick={(e) => e.stopPropagation()}>
                            <div className="relative">
                              <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground font-bold">฿</span>
                              <input
                                type="number"
                                disabled={isSpectatorMode}
                                placeholder={currentLanguage === "en" ? "Amount" : "จำนวนเงิน"}
                                className="h-7 pl-5 pr-1 text-[11px] font-bold bg-muted border border-border w-full text-foreground rounded-lg focus:ring-1 focus:ring-primary outline-none"
                                value={topUpInputVal}
                                onChange={(e) => setTopUpInputVal(e.target.value)}
                              />
                            </div>
                            <Button
                              type="button"
                              disabled={isSpectatorMode || isPaidJob}
                              onClick={() => {
                                const amt = parseFloat(topUpInputVal);
                                if (isNaN(amt) || amt <= 0) {
                                  toast.error("Please enter a valid amount");
                                  return;
                                }
                                addToCart(product, amt);
                                setTopUpInputVal("");
                              }}
                              className={`w-full h-7 text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg border-none cursor-pointer ${isSpectatorMode || isPaidJob ? "opacity-50 pointer-events-none" : ""}`}
                            >
                              {currentLanguage === "en" ? "Buy Package" : "ซื้อแพ็กเกจ"}
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between mt-1 pt-1 border-t border-border/50">
                            <div className="flex items-center gap-1">
                              <span className="text-[13px] font-black text-foreground">฿{getProductPrice(product)}</span>
                              {getProductPrice(product) !== product.price && (
                                <span className="text-[9px] line-through text-muted-foreground/60 font-semibold">฿{product.price}</span>
                              )}
                            </div>
                            <Badge variant="secondary" className="text-[8px] font-bold uppercase py-0 px-1 h-3.5 bg-muted text-muted-foreground scale-90 origin-right">
                              {product.category}
                            </Badge>
                          </div>
                        )}
                      </motion.div>
                    );
                  })
                ) : (
                  <div className="col-span-full py-12 flex flex-col items-center justify-center text-center bg-card rounded-2xl border border-border shadow-sm p-6 max-w-sm mx-auto mt-6">
                    <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-3">
                      <Search className="text-muted-foreground" size={20} />
                    </div>
                    <h3 className="text-xs font-bold text-foreground">No services found</h3>
                    <p className="text-[10px] text-muted-foreground font-medium max-w-[200px] mt-1 mb-4">
                      We couldn&apos;t find any services matching &quot;{searchQuery}&quot;
                    </p>
                    <Button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        playAudioFeedback("delete");
                      }}
                      className="h-8 px-4 bg-accent hover:bg-primary/10 text-primary font-bold text-xs rounded-xl border-none cursor-pointer"
                    >
                      Clear Search
                    </Button>
                  </div>
                )}
              </AnimatePresence>
            </div>
          </div>
        )}
      </div>
 
      {/* Cart & Checkout Panel (Right) */}
      <aside className="w-[calc(34%-10px)] min-w-[340px] shrink-0 h-full flex flex-col gap-4 overflow-hidden">
 
        {/* Current Order Cart (Self-contained scrollable container) */}
        <div className="flex-1 bg-card rounded-2xl flex flex-col border border-border shadow-sm overflow-hidden min-h-0">
          {/* Cart Header - Single Row */}
          <div className="p-3 border-b border-border flex items-center gap-2 shrink-0">
            {/* Customer Search / Select */}
            <div className="flex-1 min-w-0">
              {selectedCustomer ? (
                <motion.div 
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="h-9 px-3 rounded-xl bg-accent border border-primary/20 flex items-center gap-2 w-full"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-bold text-accent-foreground truncate">{selectedCustomer.name}</p>
                    <p className="text-[9px] text-primary font-semibold truncate flex items-center flex-wrap gap-1">
                      <span>
                        {selectedCustomer.phone && selectedCustomer.phone !== "-"
                          ? selectedCustomer.phone
                          : selectedCustomer.secondaryPhone || (selectedCustomer.whatsappId ? `WA: ${selectedCustomer.whatsappId}` : "-")}
                      </span>
                      {selectedCustomer.whatsappId && selectedCustomer.phone && selectedCustomer.phone !== "-" && (
                        <span className="text-[8px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0 rounded border border-emerald-200">
                          WA: {selectedCustomer.whatsappId}
                        </span>
                      )}
                      <span className={`font-bold ${(selectedCustomer.creditBalance || 0) < 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                        ({formatBaht(selectedCustomer.creditBalance || 0)})
                      </span>
                      {pendingWalletMap.byCustomer[selectedCustomer.id] > 0 && (
                        <span className="inline-flex items-center px-1 py-0 rounded text-[8px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300 animate-pulse">
                          Pending Approval ({pendingWalletMap.byCustomer[selectedCustomer.id]})
                        </span>
                      )}
                    </p>
                  </div>
                  {selectedCustomer.isMember && (
                    <Badge variant="secondary" className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-200 text-[8px] py-0 px-1 font-bold shrink-0 scale-90">
                      M
                    </Badge>
                  )}
                  <motion.button 
                    whileTap={{ scale: 0.9 }}
                    type="button"
                    onClick={() => setSelectedCustomer(null)} 
                    className="p-1 hover:bg-primary/10 rounded text-primary/70 shrink-0 cursor-pointer"
                    title="Remove customer"
                  >
                    <X size={12} />
                  </motion.button>
                </motion.div>
              ) : (
                <div className="relative w-full">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={14} />
                  <input 
                    type="text"
                    placeholder={currentLanguage === "en" ? "Search name, phone, WA ID, member ID..." : "ค้นหาชื่อ, เบอร์โทร, WA ID, เลขสมาชิก..."}
                    className="w-full pl-9 pr-4 h-9 rounded-xl border border-border bg-card text-foreground text-xs font-semibold focus:ring-2 focus:ring-primary outline-none transition-all placeholder:text-muted-foreground"
                    value={customerSearch}
                    onChange={(e) => {
                      setCustomerSearch(e.target.value);
                      setIsCustomerDropdownOpen(true);
                    }}
                    onFocus={() => setIsCustomerDropdownOpen(true)}
                  />
                  
                  {isCustomerDropdownOpen && (
                    <>
                      <div 
                        className="fixed inset-0 z-10" 
                        onClick={() => setIsCustomerDropdownOpen(false)}
                      />
                      <div className="absolute left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-card border border-border rounded-xl shadow-lg z-25 divide-y divide-border scrollbar-thin">
                        {filteredCustomers.length > 0 ? (
                          filteredCustomers.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              className="w-full text-left px-4 py-2 hover:bg-muted text-xs font-semibold text-foreground flex items-center justify-between transition-colors cursor-pointer"
                              onClick={async () => {
                                setSelectedCustomer(c);
                                const targetAddr = formatCustomerFullAddress(c) || deliveryAddress || "";
                                if (!deliveryAddress && targetAddr) {
                                  setDeliveryAddress(targetAddr);
                                }
                                if (deliveryServiceType) {
                                  await applyDeliveryFee(deliveryServiceType, c, targetAddr);
                                }
                                setCustomerSearch("");
                                setIsCustomerDropdownOpen(false);
                                playAudioFeedback("success");
                              }}
                            >
                              <div className="min-w-0 flex-1">
                                <p className="font-bold text-foreground truncate">{c.name}</p>
                                <p className="text-[10px] text-muted-foreground font-medium flex items-center flex-wrap gap-1">
                                  <span>
                                    {c.phone && c.phone !== "-" ? c.phone : (c.secondaryPhone || (c.whatsappId ? `WA: ${c.whatsappId}` : "-"))}
                                  </span>
                                  {c.secondaryPhone && c.phone && c.phone !== "-" && c.secondaryPhone !== c.phone && (
                                    <span className="text-[9px] text-sky-600 font-sans">({c.secondaryPhone})</span>
                                  )}
                                  {c.whatsappId && c.phone && c.phone !== "-" && (
                                    <span className="text-[9px] font-bold text-emerald-700 bg-emerald-50 px-1 py-0 rounded border border-emerald-200 font-sans">
                                      WA: {c.whatsappId}
                                    </span>
                                  )}
                                  <span className={`font-bold ml-1 ${(c.creditBalance || 0) < 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                                    ({formatBaht(c.creditBalance || 0)})
                                  </span>
                                </p>
                              </div>
                              {(c.isMember || c.memberId) && (
                                <Badge variant="secondary" className="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-100 text-[8px] py-0 px-1 font-bold shrink-0">
                                  {c.memberId ? `#${c.memberId}` : "MEMBER"}
                                </Badge>
                              )}
                            </button>
                          ))
                        ) : (
                          <div className="px-4 py-3 text-xs text-muted-foreground text-center font-medium">
                            {currentLanguage === "en" ? "No customers found" : "ไม่พบข้อมูลลูกค้า"}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Add Customer Icon Button */}
            <Button
              variant="outline"
              size="icon"
              type="button"
              className="h-9 w-9 rounded-xl border bg-card hover:bg-muted text-foreground flex items-center justify-center cursor-pointer shrink-0"
              onClick={() => {
    playAudioFeedback("click");
                setIsAddCustomerOpen(true);
              }}
              title={currentLanguage === "en" ? "Add Customer" : "เพิ่มลูกค้า"}
            >
              <UserPlus size={15} />
            </Button>

            {/* Cart Items Badge */}
            <div className="relative mx-1.5 shrink-0 flex items-center justify-center h-9 w-6" title={currentLanguage === "en" ? "Cart Items" : "รายการสั่งซื้อ"}>
              <ShoppingCart size={15} className="text-muted-foreground" />
              {cart.length > 0 && (
                <span className="absolute -top-0.5 -right-2 bg-primary text-primary-foreground text-[8px] font-black h-4 w-4 rounded-full flex items-center justify-center border border-card scale-90">
                  {cart.length}
                </span>
              )}
            </div>

            {/* Recall Button */}
            <Button
              variant="outline"
              size="sm"
              type="button"
              className="h-9 text-[10px] font-bold px-2.5 flex items-center gap-1 border-dashed hover:border-primary hover:text-primary transition-all cursor-pointer bg-muted/40 rounded-xl shrink-0"
              onClick={() => {
    playAudioFeedback("click");
                setIsRecallOpen(true);
              }}
            >
              <FolderOpen size={11} />
              {currentLanguage === "en" ? "Recall" : "เรียกคืนบิล"}
            </Button>

            {/* Clear Cart Button */}
            <Button 
              variant="ghost" 
              size="icon" 
              type="button"
              className="h-9 w-9 text-muted-foreground hover:text-red-500 hover:bg-red-55 dark:hover:bg-red-950/20 cursor-pointer rounded-xl shrink-0 border border-transparent hover:border-red-200"
              onClick={() => {
                setCart([]);
                setLoadedJobId(null);
                capturedReceiptUrlsRef.current = [];
                setSessionCapturedReceiptUrls([]);
                playAudioFeedback("delete");
                setEditingPriceItemId(null);
                setDeliveryScheduledTime(getTomorrowDateTimeString());
                setProformaReceiptNumber("");
              }}
              title={currentLanguage === "en" ? "Clear Cart" : "ล้างตะกร้า"}
            >
              <Trash2 size={13} />
            </Button>
          </div>

          {loadedJobId && (
            <div className="bg-amber-50 dark:bg-amber-950/20 border-b border-amber-200 dark:border-amber-900/30 px-4 py-2 flex items-center justify-between shrink-0 text-amber-800 dark:text-amber-300 text-[11px] font-semibold">
              <span className="flex items-center gap-1.5 flex-wrap">
                <FolderOpen size={12} className="text-amber-500 shrink-0" />
                <span>{currentLanguage === "en" ? "Editing Saved Order" : "กำลังแก้ไขบิล"} #{formatJobDisplayId(loadedJobId)}</span>
                {(() => {
                  const job = jobs.find(j => j.id === loadedJobId);
                  if (job && job.adminNotesJson) {
                    try {
                      const parsed = JSON.parse(job.adminNotesJson);
                      if (parsed && Array.isArray(parsed.payments)) {
                        const totalPaid = parsed.payments.reduce((s: number, p: any) => s + p.amount, 0);
                        if (totalPaid > 0) {
                          const due = (job.totalAmount || 0) - totalPaid;
                          return (
                            <span className="text-[10px] text-amber-600 dark:text-amber-400 font-bold ml-1.5 bg-amber-500/10 px-1.5 py-0.5 rounded">
                              {currentLanguage === "en" ? `Paid: ฿${totalPaid.toFixed(2)} | Due: ฿${due.toFixed(2)}` : `มัดจำแล้ว: ฿${totalPaid.toFixed(2)} | ค้างจ่าย: ฿${due.toFixed(2)}`}
                            </span>
                          );
                        }
                      }
                    } catch (e) {}
                  }
                  return null;
                })()}
              </span>
              <div className="flex items-center gap-2">
                {(() => {
                  const job = jobs.find(j => j.id === loadedJobId);
                  if (job?.isPaid) return null;
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (job) {
                            setPosCancellingJob(job);
                            setPosCancelReason("");
                          }
                        }}
                        className="text-red-500 hover:text-red-700 font-bold hover:underline cursor-pointer text-[10px]"
                      >
                        {currentLanguage === "en" ? "Cancel Order" : "ยกเลิกบิล"}
                      </button>
                      <span className="text-muted-foreground/30">|</span>
                    </>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => {
                    resetCartForm();
                    playAudioFeedback("delete");
                    toast.info(currentLanguage === "en" ? "Edit mode cancelled" : "ยกเลิกโหมดแก้ไขแล้ว");
                  }}
                  className="text-amber-600 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-200 hover:underline cursor-pointer text-[10px]"
                >
                  {currentLanguage === "en" ? "Exit" : "ออก"}
                </button>
              </div>
            </div>
          )}
 
          {/* Cart items list (Scrollable) */}
          <div className="flex-1 overflow-y-auto p-3 space-y-1.5 min-h-0">
            <AnimatePresence mode="popLayout">
              {cart.map(item => {
                const displayItemName = (currentLanguage === "en" && item.nameEn) ? item.nameEn : item.name;
                const isKiloItem = item.unit === 'kg' || item.category?.toUpperCase().includes('KILO') || item.name?.toUpperCase().includes('KILO');
                return (
                  <motion.div 
                    layout
                    key={item.id} 
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    className="bg-muted/40 dark:bg-muted/10 py-1 px-3 rounded-xl border border-border flex items-center justify-between gap-2.5 min-h-[38px] hover:border-primary/25 transition-all shadow-sm"
                  >
                    {/* Left: Name and base rate */}
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] font-extrabold text-foreground whitespace-normal break-words leading-snug" title={displayItemName}>
                        {displayItemName}
                      </p>
                      {item.price !== item.basePrice && (
                        <p className="text-[9px] font-bold text-primary">
                          (Custom)
                        </p>
                      )}
                    </div>
 
                    {/* Middle: Compact Qty Controls */}
                    <div className="flex items-center gap-1 shrink-0">
                      {isKiloItem && (
                        <span className="text-[9px] font-bold text-blue-500 bg-blue-500/10 border border-blue-300/40 px-1 py-0.5 rounded-md">kg</span>
                      )}
                      <div className={`flex items-center bg-card border border-border rounded-lg overflow-hidden h-7.5 shadow-sm ${isKiloItem ? 'w-24' : 'w-20'}`}>
                        <motion.button 
                          whileTap={isPaidJob ? {} : { scale: 0.85 }}
                          whileHover={isPaidJob ? {} : { backgroundColor: "var(--muted)" }}
                          type="button"
                          disabled={isPaidJob}
                          onClick={() => updateQuantity(item.id, -1)}
                          className={`w-6.5 h-7.5 text-muted-foreground border-r border-border transition-colors flex items-center justify-center ${isPaidJob ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer active:scale-95'}`}
                        >
                          <Minus size={10} />
                        </motion.button>
                        <CartItemQuantityInput
                          item={item}
                          disabled={isPaidJob}
                          isKilo={isKiloItem}
                          onUpdate={(newQty) => updateCartItem(item.id, { quantity: newQty })}
                        />
                        <motion.button 
                          whileTap={isPaidJob ? {} : { scale: 0.85 }}
                          whileHover={isPaidJob ? {} : { backgroundColor: "var(--muted)" }}
                          type="button"
                          disabled={isPaidJob}
                          onClick={() => updateQuantity(item.id, 1)}
                          className={`w-6.5 h-7.5 text-muted-foreground border-l border-border transition-colors flex items-center justify-center ${isPaidJob ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer active:scale-95'}`}
                        >
                          <Plus size={10} />
                        </motion.button>
                      </div>
                    </div>
 
                    {/* Right: Interactive Price & Delete */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      {editingPriceItemId === item.id && !isPaidJob ? (
                        <CartItemPriceInput
                          item={item}
                          onUpdate={(newPrice) => updateCartItem(item.id, { price: newPrice })}
                          onClose={() => setEditingPriceItemId(null)}
                        />
                      ) : (
                        <button
                          type="button"
                          disabled={isPaidJob}
                          onClick={() => !isPaidJob && setEditingPriceItemId(item.id)}
                          className={`text-right px-1.5 py-0.5 rounded transition-colors shrink-0 ${isPaidJob ? 'cursor-default' : 'hover:bg-muted cursor-pointer'}`}
                          title={isPaidJob ? undefined : "Click to edit unit price"}
                        >
                          <p className="text-[13px] font-extrabold text-foreground">฿{safeCeil((item.price || 0) * (item.quantity || 0)).toLocaleString()}</p>
                          {item.price !== item.basePrice && (
                            <p className="text-[8px] font-semibold text-amber-600 line-through">฿{safeCeil((item.basePrice || 0) * (item.quantity || 0)).toLocaleString()}</p>
                          )}
                        </button>
                      )}
                      {!isPaidJob && (
                        <motion.button 
                          whileTap={{ scale: 0.9 }}
                          onClick={() => removeFromCart(item.id)}
                          className="text-muted-foreground/60 hover:text-red-500 transition-colors p-1 shrink-0 cursor-pointer"
                          title="Remove item"
                        >
                          <Trash2 size={12} />
                        </motion.button>
                      )}
                    </div>
                  </motion.div>
                );
              })}
              {cart.length === 0 && (
                <div className="h-full flex flex-col items-center justify-center text-center py-8 opacity-40">
                  <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-3">
                    <ShoppingCart size={24} className="text-muted-foreground" />
                  </div>
                  <p className="text-xs font-bold text-foreground">Cart is empty</p>
                  <p className="text-[10px] font-medium text-muted-foreground max-w-[160px] mt-1">Select products from the catalog to build an order.</p>
                </div>
              )}
            </AnimatePresence>
          </div>
 
          {/* Surcharge / Rate Settings Block */}
          {!cart.some(item => item.category === "PACKAGE" || item.name === "PACKAGE" || item.id === "topup-member-item") && (
            <div className="px-4 py-3 bg-muted/30 border-t border-border space-y-2.5 shrink-0">
              {isMemberRate && (
                <motion.div 
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-100 dark:bg-emerald-950/20 dark:border-emerald-800 text-[10px] text-emerald-700 dark:text-emerald-300 font-bold tracking-tight"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                  Member Rate Active (Discounted prices applied)
                </motion.div>
              )}
   
              {!isStandardPlan && (
                <div className="flex items-center justify-between">
                  <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">Rate Mode</Label>
                  <div className="flex bg-muted rounded-xl p-0.5 border border-border">
                    <button
                      type="button"
                      onClick={() => setIsMemberRate(false)}
                      className={`px-2.5 py-0.5 text-[9px] font-bold rounded-lg transition-all cursor-pointer ${!isMemberRate ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      Standard
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsMemberRate(true)}
                      className={`px-2.5 py-0.5 text-[9px] font-bold rounded-lg transition-all cursor-pointer ${isMemberRate ? "bg-emerald-600 text-white shadow-sm" : "text-emerald-500 hover:text-emerald-605"}`}
                    >
                      Member
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between">
                <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest flex items-center gap-1">
                  <Zap size={10} className="text-purple-500" /> Express
                </Label>
                <div className="flex bg-muted rounded-xl p-0.5 border border-border">
                  <button
                    type="button"
                    onClick={() => setServiceSpeed("standard")}
                    className={`px-2.5 py-0.5 text-[9px] font-bold rounded-lg transition-all cursor-pointer ${serviceSpeed === "standard" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    Std
                  </button>
                  {rate1Num !== null && rate1Num > 0 && (
                    <button
                      type="button"
                      disabled={hasWinterBeddingPromoInCart}
                      title={hasWinterBeddingPromoInCart ? "โปรโมชั่น Winter Bedding Set ฿899 ใช้ได้เฉพาะ Standard Wash & Dry เท่านั้น" : undefined}
                      onClick={() => setServiceSpeed("express_rate1")}
                      className={`px-2.5 py-0.5 text-[9px] font-bold rounded-lg transition-all ${hasWinterBeddingPromoInCart ? "opacity-40 cursor-not-allowed" : "cursor-pointer"} ${serviceSpeed === "express_rate1" || (serviceSpeed === "express_50" && rate1Num === 50) || (serviceSpeed === "express_100" && rate1Num === 100) ? "bg-purple-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      Exp {rate1Num}%
                    </button>
                  )}
                  {rate2Num !== null && rate2Num > 0 && (
                    <button
                      type="button"
                      disabled={hasWinterBeddingPromoInCart}
                      title={hasWinterBeddingPromoInCart ? "โปรโมชั่น Winter Bedding Set ฿899 ใช้ได้เฉพาะ Standard Wash & Dry เท่านั้น" : undefined}
                      onClick={() => setServiceSpeed("express_rate2")}
                      className={`px-2.5 py-0.5 text-[9px] font-bold rounded-lg transition-all ${hasWinterBeddingPromoInCart ? "opacity-40 cursor-not-allowed" : "cursor-pointer"} ${serviceSpeed === "express_rate2" || (serviceSpeed === "express_50" && rate2Num === 50) || (serviceSpeed === "express_100" && rate2Num === 100) ? "bg-purple-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      Exp {rate2Num}%
                    </button>
                  )}
                  {rate3Num !== null && rate3Num > 0 && (
                    <button
                      type="button"
                      disabled={hasWinterBeddingPromoInCart}
                      title={hasWinterBeddingPromoInCart ? "โปรโมชั่น Winter Bedding Set ฿899 ใช้ได้เฉพาะ Standard Wash & Dry เท่านั้น" : undefined}
                      onClick={() => setServiceSpeed("express_rate3")}
                      className={`px-2.5 py-0.5 text-[9px] font-bold rounded-lg transition-all ${hasWinterBeddingPromoInCart ? "opacity-40 cursor-not-allowed" : "cursor-pointer"} ${serviceSpeed === "express_rate3" || (serviceSpeed === "express_50" && rate3Num === 50) || (serviceSpeed === "express_100" && rate3Num === 100) ? "bg-purple-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      Exp {rate3Num}%
                    </button>
                  )}
                  {/* Fallback rendering for legacy rates if they don't match configured rates but are selected */}
                  {serviceSpeed === "express_50" && rate1Num !== 50 && rate2Num !== 50 && rate3Num !== 50 && (
                    <button
                      type="button"
                      className="px-2.5 py-0.5 text-[9px] font-bold rounded-lg transition-all bg-purple-600 text-white shadow-sm"
                    >
                      Exp 50%
                    </button>
                  )}
                  {serviceSpeed === "express_100" && rate1Num !== 100 && rate2Num !== 100 && rate3Num !== 100 && (
                    <button
                      type="button"
                      className="px-2.5 py-0.5 text-[9px] font-bold rounded-lg transition-all bg-purple-600 text-white shadow-sm"
                    >
                      Exp 100%
                    </button>
                  )}
                </div>
              </div>

              {/* วันที่นัดรับผ้า */}
              <div className="flex items-center justify-between">
                <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest flex items-center gap-1">
                  <CalendarIcon size={10} className="text-blue-500" /> {currentLanguage === "en" ? "Delivery Date" : "วันที่นัดรับผ้า"}
                </Label>
                <div className="flex items-center gap-1 mt-0.5 max-w-[210px] w-full">
                  {/* Date Selector */}
                  <div className="relative flex-1 group">
                    <input
                      type="date"
                      value={deliveryScheduledTime ? deliveryScheduledTime.split('T')[0] : ""}
                      onChange={(e) => {
                        const newDateVal = e.target.value;
                        if (newDateVal) {
                          const timePart = deliveryScheduledTime ? deliveryScheduledTime.split('T')[1] : "00:00";
                          const [hour, minute] = (timePart || "00:00").split(":");
                          setDeliveryScheduledTime(`${newDateVal}T${hour || "00"}:${minute || "00"}`);
                        }
                      }}
                      onClick={(e) => {
                        try {
                          (e.currentTarget as any).showPicker();
                        } catch (err) {}
                      }}
                      className="absolute inset-0 opacity-0 w-full h-full cursor-pointer z-10"
                    />
                    <div className="px-2 py-0.5 text-[10px] font-bold rounded-lg border border-border bg-card text-foreground flex justify-between items-center w-full group-hover:border-primary/50 transition-colors h-7">
                      <span>{formatDateTimeLocalString(deliveryScheduledTime).split(" ")[0]}</span>
                      <CalendarIcon size={10} className="text-muted-foreground ml-1 shrink-0" />
                    </div>
                  </div>

                  {/* Hour Selector */}
                  <select
                    value={deliveryScheduledTime && deliveryScheduledTime.includes('T') ? deliveryScheduledTime.split('T')[1].split(':')[0] : "00"}
                    onChange={(e) => {
                      const newHour = e.target.value;
                      const datePart = deliveryScheduledTime ? deliveryScheduledTime.split('T')[0] : "";
                      const timePart = deliveryScheduledTime ? deliveryScheduledTime.split('T')[1] : "00:00";
                      const minute = timePart ? timePart.split(':')[1] : "00";
                      setDeliveryScheduledTime(`${datePart}T${newHour}:${minute}`);
                    }}
                    className="h-7 text-[10px] font-bold rounded-lg border border-border bg-card text-foreground px-1 focus:ring-1 focus:ring-primary outline-none shrink-0 w-[42px] cursor-pointer hover:border-primary/50 transition-colors"
                  >
                    {validHours.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>

                  <span className="text-muted-foreground font-bold text-[10px] shrink-0">:</span>

                  {/* Minute Selector */}
                  <select
                    value={deliveryScheduledTime && deliveryScheduledTime.includes('T') ? deliveryScheduledTime.split('T')[1].split(':')[1] : "00"}
                    onChange={(e) => {
                      const newMinute = e.target.value;
                      const datePart = deliveryScheduledTime ? deliveryScheduledTime.split('T')[0] : "";
                      const timePart = deliveryScheduledTime ? deliveryScheduledTime.split('T')[1] : "00:00";
                      const hour = timePart ? timePart.split(':')[0] : "00";
                      setDeliveryScheduledTime(`${datePart}T${hour}:${newMinute}`);
                    }}
                    className="h-7 text-[10px] font-bold rounded-lg border border-border bg-card text-foreground px-1 focus:ring-1 focus:ring-primary outline-none shrink-0 w-[42px] cursor-pointer hover:border-primary/50 transition-colors"
                  >
                    {validMinutes.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}
 
          {/* Delivery & Pickup Service Option */}
          {!cart.some(item => item.category === "PACKAGE" || item.name === "PACKAGE" || item.id === "topup-member-item") && (
            <div className="px-4 py-2.5 bg-muted/30 border-t border-border space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2 flex-wrap sm:flex-nowrap">
                <div className="flex items-center gap-3 flex-wrap">
                  {/* Option 1: Delivery Only */}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      id="delivery-only"
                      checked={deliveryServiceType === "delivery_only"}
                      disabled={isPaidJob}
                      onChange={async (e) => {
                        if (isPaidJob) return;
                        if (e.target.checked) {
                          const targetAddr = deliveryAddress || formatCustomerFullAddress(selectedCustomer) || "";
                          if (!deliveryAddress && targetAddr) {
                            setDeliveryAddress(targetAddr);
                          }
                          await applyDeliveryFee("delivery_only", selectedCustomer, targetAddr);
                        } else {
                          setLocalDeliveryPrice("");
                          setCart(prev => prev.filter(item => item.id !== "delivery-only-service-item"));
                        }
                      }}
                      className="h-3.5 w-3.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                    />
                    <label 
                      htmlFor="delivery-only" 
                      className={`text-[11px] font-bold text-foreground whitespace-nowrap flex items-center gap-1 ${isPaidJob ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                      title={isPaidJob ? (currentLanguage === "en" ? "Job is paid. Unlock Paid to change delivery options." : "งานนี้ชำระเงินแล้ว ไม่สามารถเปลี่ยนบริการจัดส่งได้") : undefined}
                    >
                      <Truck size={12} className="text-blue-500" />
                      {currentLanguage === "en" ? "Delivery" : "บริการส่ง (Delivery)"}
                    </label>
                  </div>

                  {/* Option 2: Pickup & Delivery */}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      id="delivery-both"
                      checked={deliveryServiceType === "both"}
                      disabled={isPaidJob}
                      onChange={async (e) => {
                        if (isPaidJob) return;
                        if (e.target.checked) {
                          const targetAddr = deliveryAddress || formatCustomerFullAddress(selectedCustomer) || "";
                          if (!deliveryAddress && targetAddr) {
                            setDeliveryAddress(targetAddr);
                          }
                          await applyDeliveryFee("both", selectedCustomer, targetAddr);
                        } else {
                          setLocalDeliveryPrice("");
                          setCart(prev => prev.filter(item => item.id !== "delivery-pickup-service-item"));
                        }
                      }}
                      className="h-3.5 w-3.5 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                    />
                    <label 
                      htmlFor="delivery-both" 
                      className={`text-[11px] font-bold text-muted-foreground hover:text-foreground whitespace-nowrap ${isPaidJob ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                      title={isPaidJob ? (currentLanguage === "en" ? "Job is paid. Unlock Paid to change delivery options." : "งานนี้ชำระเงินแล้ว ไม่สามารถเปลี่ยนบริการจัดส่งได้") : undefined}
                    >
                      {currentLanguage === "en" ? "Pickup & Delivery" : "บริการรับ-ส่ง"}
                    </label>
                  </div>

                  {isPaidJob && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded shadow-xs" title="งานนี้ชำระเงินแล้ว">
                      <Lock size={10} className="text-amber-600" />
                      <span>Locked</span>
                    </span>
                  )}
                </div>

                {/* Price Input (Visible when any delivery type is selected) */}
                {deliveryServiceType && (
                  <div className="flex items-center gap-1 shrink-0 ml-auto">
                    <span className="text-[10px] font-bold text-muted-foreground">{currentLanguage === "en" ? "Fee:" : "ค่าส่ง:"}</span>
                    <div className="relative max-w-[80px] w-full shrink-0">
                      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-muted-foreground">฿</span>
                      <input
                        type="number"
                        min="0"
                        placeholder="0.00"
                        disabled={isPaidJob}
                        value={localDeliveryPrice}
                        onChange={(e) => {
                          if (isPaidJob) return;
                          const val = e.target.value;
                          setLocalDeliveryPrice(val);
                          const price = parseFloat(val) || 0;
                          setCart(prev => prev.map(item => {
                            if (item.id === "delivery-pickup-service-item" || item.id === "delivery-only-service-item") {
                              return { ...item, price, basePrice: price };
                            }
                            return item;
                          }));
                        }}
                        className="w-full h-7 pl-5 pr-1.5 text-[11px] bg-card border border-border rounded-lg outline-none focus:border-primary font-bold text-foreground text-right disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Delivery Address Input (Visible when any delivery type is selected) */}
              {deliveryServiceType && (
                <div className="space-y-1 pt-1 border-t border-border/40">
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground font-semibold">
                    <span className="flex items-center gap-1">
                      <MapPin size={10} className="text-rose-500" />
                      {currentLanguage === "en" ? "Delivery Address / Room" : "ที่อยู่จัดส่ง / คอนโด / เลขห้อง"}
                    </span>
                    {selectedCustomer?.defaultAddress && deliveryAddress !== selectedCustomer.defaultAddress && (
                      <button
                        type="button"
                        onClick={async () => {
                          const addr = selectedCustomer.defaultAddress || "";
                          setDeliveryAddress(addr);
                          if (deliveryServiceType) {
                            await applyDeliveryFee(deliveryServiceType, selectedCustomer, addr);
                          }
                        }}
                        className="text-[9px] text-blue-600 dark:text-blue-400 hover:underline font-normal cursor-pointer"
                      >
                        {currentLanguage === "en" ? "Use customer address" : "ใช้ที่อยู่ลูกค้า"}
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    onBlur={async () => {
                      if (deliveryServiceType && deliveryAddress.trim()) {
                        await applyDeliveryFee(deliveryServiceType, selectedCustomer, deliveryAddress.trim());
                      }
                    }}
                    placeholder={currentLanguage === "en" ? "Enter delivery address / room..." : "กรอกที่อยู่จัดส่ง, คอนโด/หมู่บ้าน, เลขห้อง..."}
                    className="w-full h-7 px-2 text-[11px] bg-card border border-border rounded-lg outline-none focus:border-primary text-foreground placeholder:text-muted-foreground/60"
                  />
                </div>
              )}
            </div>
          )}

          {/* Special Remarks Block */}
          <div className="px-4 py-2 bg-muted/30 border-t border-border space-y-1.5 shrink-0">
            <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest block">Special Remarks</Label>
            <input
              type="text"
              placeholder="e.g. Stain on sleeve, express delivery..."
              className="w-full h-8 text-[11px] px-3 bg-card border border-border rounded-lg outline-none focus:border-primary placeholder:text-muted-foreground font-semibold text-foreground"
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
            />
          </div>
 
          {/* Payment Settings Block */}
          <div className="px-4 py-3 bg-muted/30 border-t border-border shrink-0">
            <div className="grid grid-cols-2 gap-4">
              {/* Column 1 */}
              <div className="space-y-3">
                {/* Payment Channel Dropdown */}

                <div className="flex items-center justify-between gap-2">
                  <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest shrink-0">
                    {currentLanguage === "en" ? "Payment Channel" : "ช่องทางการชำระ"}
                  </Label>
                  <select
                    disabled={forceMemberPayment}
                    className="h-7 text-[10px] font-bold bg-card text-foreground border border-border rounded-lg px-2 outline-none focus:border-primary cursor-pointer w-36 text-right disabled:opacity-50 disabled:cursor-not-allowed"
                    value={effectivePaymentChannel}

                    onChange={(e) => {
                      const ch = e.target.value;
      if ((ch === "Deduct Member" || ch === memberWalletChannelName) && isMemberWalletDisallowedByPromo) {
        setAppliedPromo(null);
        setPromoCodeInput("");
        setPromoError(null);
      }
                      setPosPaymentChannel(ch);
                      if (!ch) {
                        setIsPaid(false);
                      } else {
                        const isOnlineGateway = ch.toLowerCase().includes("gateway") || ch.toLowerCase().includes("beam");
                        setIsPaid(!isOnlineGateway);
                        const method = mapChannelNameToMethod(ch, activePaymentChannels);
                        setPaymentMethod(method);
                      }
                    }}
                  >
                    <option value="">Select Channel</option>
                    {effectivePaymentChannel && !activePaymentChannels.some(c => c.name === effectivePaymentChannel) && (
                      <option value={effectivePaymentChannel}>{effectivePaymentChannel}</option>
                    )}
                    {activePaymentChannels.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>


              </div>

              {/* Column 2 */}
              <div className="h-full flex flex-col justify-start">
                <AnimatePresence mode="wait">
                  {isPaid && paymentMethod === "cash" && (
                    <motion.div
                      key="cash-panel"
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      className="space-y-2 text-xs w-full"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Label className="text-[10px] font-black text-muted-foreground uppercase tracking-widest">
                          {currentLanguage === "en" ? "Received Cash" : "รับเงินมา"}
                        </Label>
                        <div className="relative w-32 shrink-0">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-muted-foreground">฿</span>
                          <input
                            type="number"
                            inputMode="decimal"
                            placeholder="0.00"
                            className="h-8 text-[11px] font-bold bg-card pl-6 pr-2 border border-border rounded-lg outline-none focus:border-primary text-right w-full text-foreground"
                            value={receivedCash}
                            onChange={(e) => setReceivedCash(e.target.value)}
                          />
                        </div>
                      </div>

                      {/* Suggestions Shortcuts */}
                      <div className="flex flex-wrap gap-1 justify-end w-full mt-2">
                        {getCashSuggestions(total).map((sug) => (
                          <button
                            key={sug}
                            type="button"
                            onClick={() => setReceivedCash(sug.toString())}
                            className={`px-2 py-1 text-[10px] font-bold rounded-lg border transition-all cursor-pointer whitespace-nowrap shadow-sm ${
                              parseFloat(receivedCash) === sug
                                ? "bg-primary text-white border-primary shadow-sm shadow-primary/20 scale-95"
                                : "bg-card text-foreground hover:bg-muted border-border hover:border-slate-300 dark:hover:border-slate-700"
                            }`}
                          >
                            {sug === total ? (currentLanguage === "en" ? "Exact" : "พอดี") : `฿${sug}`}
                          </button>
                        ))}
                      </div>

                      {/* Calculation Output / Warnings */}
                      {receivedCash && !isNaN(parseFloat(receivedCash)) && (
                        <div className="pt-2 border-t border-dashed border-border flex items-center justify-between">
                          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                            {parseFloat(receivedCash) >= total 
                              ? (currentLanguage === "en" ? "Change" : "เงินทอน") 
                              : (currentLanguage === "en" ? "Warning" : "คำเตือน")}
                          </span>
                          {parseFloat(receivedCash) >= total ? (
                            <span className="text-sm font-black text-emerald-600 dark:text-emerald-400 animate-fade-in">
                              ฿{(parseFloat(receivedCash) - total).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          ) : (
                            <span className="text-sm font-black text-rose-500 dark:text-rose-400 animate-pulse text-right">
                              {currentLanguage === "en" 
                                ? `Short by ฿${(total - parseFloat(receivedCash)).toLocaleString(undefined, { minimumFractionDigits: 2 })}` 
                                : `ขาดอีก ฿${(total - parseFloat(receivedCash)).toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                            </span>
                          )}
                        </div>
                      )}
                    </motion.div>
                  )}

                  {isPaid && paymentMethod === "credit" && selectedCustomer && (
                    <motion.div
                      key="credit-panel"
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      className={`text-[10px] p-2.5 rounded-xl border font-bold ${
                        isWalletExpired(selectedCustomer)
                          ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30"
                          : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span>{currentLanguage === "en" ? "Current Balance" : "ยอดเงินปัจจุบัน"}: <strong className={`font-mono ${(selectedCustomer.creditBalance || 0) < 0 ? "text-rose-600 dark:text-rose-400 font-extrabold" : ""}`}>{formatBaht(selectedCustomer.creditBalance || 0)}</strong></span>
                        {pendingWalletMap.byCustomer[selectedCustomer.id] > 0 && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300">
                            Pending Approval ({pendingWalletMap.byCustomer[selectedCustomer.id]})
                          </span>
                        )}
                      </div>
                      {isWalletExpired(selectedCustomer) ? (
                        <span className="text-rose-500 dark:text-rose-400 font-extrabold flex items-center gap-1 mt-0.5">
                          ⚠️ {currentLanguage === "en" ? "Wallet Expired (Top Up to re-activate)" : "Wallet หมดอายุแล้ว (กรุณา Top Up เพื่อต่ออายุ)"}
                        </span>
                      ) : (selectedCustomer.creditBalance || 0) >= total ? (
                        <span>
                          {currentLanguage === "en" ? "Remaining Balance" : "ยอดคงเหลือหลังชำระ"}: {formatBaht((selectedCustomer.creditBalance || 0) - total)}
                        </span>
                      ) : (
                        <span className="text-rose-500 dark:text-rose-400 font-extrabold">
                          {currentLanguage === "en"
                            ? `Insufficient Balance (Short by ฿${(total - (selectedCustomer.creditBalance || 0)).toLocaleString(undefined, { minimumFractionDigits: 2 })})`
                            : `ยอดเงินไม่เพียงพอ (ขาดอีก ฿${(total - (selectedCustomer.creditBalance || 0)).toLocaleString(undefined, { minimumFractionDigits: 2 })})`}
                        </span>
                      )}
                    </motion.div>
                  )}

                  {(effectivePaymentChannel.toLowerCase().includes("beam") || effectivePaymentChannel.toLowerCase().includes("gateway")) && (
                    <motion.div
                      key="beam-panel"
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      className="w-full flex flex-col items-center bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 rounded-xl p-3 space-y-2 text-left"
                    >
                      <div className="w-full flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span className="w-5 h-5 rounded-md bg-indigo-600 text-white flex items-center justify-center text-xs font-black">⚡</span>
                          <span className="text-xs font-extrabold text-indigo-950 dark:text-indigo-200">Beam Checkout</span>
                        </div>
                        <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[8.5px] font-bold">QR / App / Card</Badge>
                      </div>

                      <p className="text-[10px] text-slate-600 dark:text-slate-300 text-center leading-tight">
                        เปิด QR Code ให้ลูกค้าสแกนจ่าย หรือส่งลิงก์ชำระเงิน (ระบบตรวจจับยอดเงินอัตโนมัติ)
                      </p>

                      <Button
                        type="button"
                        onClick={handleStartBeamPayment}
                        className="w-full h-8 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <QrCode size={13} />
                        <span>เปิด QR Code ชำระเงิน Beam</span>
                      </Button>
                    </motion.div>
                  )}

                  {effectivePaymentChannel.toLowerCase().includes("wise") && (
                    <motion.div
                      key="wise-panel"
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      className="w-full flex flex-col bg-[#9FE870]/10 border border-[#9FE870]/40 rounded-xl p-3 space-y-2 text-left"
                    >
                      <div className="w-full flex items-center justify-between pb-1.5 border-b border-[#9FE870]/30">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-[#163300] text-[#9FE870] text-[10px] font-black tracking-wide">
                            WISE
                          </span>
                          <span className="text-xs font-black text-slate-900 dark:text-white">Wise Transfer</span>
                        </div>
                        <Badge className="bg-[#9FE870]/20 text-[#163300] dark:text-[#9FE870] border-none text-[8.5px] font-bold">
                          International
                        </Badge>
                      </div>

                      <div className="flex items-center justify-between text-xs bg-card/80 p-2 rounded-lg border border-border">
                        <span className="text-[10px] font-bold text-muted-foreground uppercase">ยอดที่ต้องโอน (THB):</span>
                        <span className="font-black text-foreground font-mono text-sm">฿{total.toFixed(2)}</span>
                      </div>

                      <div className="space-y-1.5 text-[10px]">
                        {settings?.wiseTag && (
                          <div className="flex items-center justify-between p-1.5 rounded-md bg-card border border-border">
                            <div>
                              <span className="text-muted-foreground text-[9px] block">Wise Tag:</span>
                              <span className="font-bold font-mono text-foreground">{settings.wiseTag}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(settings.wiseTag || "");
                                toast.success("Copied Wise Tag: " + settings.wiseTag);
                              }}
                              className="px-2 py-0.5 text-[9px] font-bold rounded bg-muted hover:bg-slate-200 dark:hover:bg-slate-700 text-foreground flex items-center gap-1 cursor-pointer"
                            >
                              <Copy size={10} />
                              <span>Copy</span>
                            </button>
                          </div>
                        )}
                        {settings?.wiseEmail && (
                          <div className="flex items-center justify-between p-1.5 rounded-md bg-card border border-border">
                            <div className="min-w-0 pr-1">
                              <span className="text-muted-foreground text-[9px] block">Wise Email:</span>
                              <span className="font-bold text-foreground truncate block">{settings.wiseEmail}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(settings.wiseEmail || "");
                                toast.success("Copied Wise Email: " + settings.wiseEmail);
                              }}
                              className="px-2 py-0.5 text-[9px] font-bold rounded bg-muted hover:bg-slate-200 dark:hover:bg-slate-700 text-foreground flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <Copy size={10} />
                              <span>Copy</span>
                            </button>
                          </div>
                        )}
                        {settings?.wiseAccountName && (
                          <div className="flex items-center justify-between p-1.5 rounded-md bg-card border border-border">
                            <div className="min-w-0 pr-1">
                              <span className="text-muted-foreground text-[9px] block">Account Name:</span>
                              <span className="font-bold text-foreground truncate block">{settings.wiseAccountName}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(settings.wiseAccountName || "");
                                toast.success("Copied Account Name: " + settings.wiseAccountName);
                              }}
                              className="px-2 py-0.5 text-[9px] font-bold rounded bg-muted hover:bg-slate-200 dark:hover:bg-slate-700 text-foreground flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <Copy size={10} />
                              <span>Copy</span>
                            </button>
                          </div>
                        )}
                        {settings?.wiseBankDetails && (
                          <div className="p-1.5 rounded-md bg-card border border-border space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground text-[9px]">Bank Details:</span>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard.writeText(settings.wiseBankDetails || "");
                                  toast.success("Copied Bank Details");
                                }}
                                className="px-1.5 py-0.5 text-[8.5px] font-bold rounded bg-muted text-foreground flex items-center gap-0.5 cursor-pointer"
                              >
                                <Copy size={9} />
                                <span>Copy</span>
                              </button>
                            </div>
                            <pre className="text-[9px] text-foreground font-mono whitespace-pre-wrap leading-tight">
                              {settings.wiseBankDetails}
                            </pre>
                          </div>
                        )}
                      </div>

                      {settings?.wiseQrUrl && (
                        <div className="flex flex-col items-center bg-card p-2 rounded-lg border border-border mt-1">
                          <img
                            src={settings.wiseQrUrl}
                            alt="Wise QR Code"
                            className="w-32 h-32 object-contain rounded-md"
                          />
                          <span className="text-[9px] text-muted-foreground mt-1">Scan to pay with Wise</span>
                        </div>
                      )}

                      <Button
                        type="button"
                        onClick={handleStartWisePayment}
                        className="w-full h-8 bg-[#163300] hover:bg-[#204a00] text-[#9FE870] text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <QrCode size={13} />
                        <span>เปิด QR Code &amp; ตรวจสอบยอด Wise</span>
                      </Button>

                      <p className="text-[9.5px] text-muted-foreground text-center leading-tight pt-1">
                        {settings?.wiseInstructions || "ตรวจสอบสลิปการโอนจากแอป Wise ของลูกค้า แล้วกดยืนยันชำระเงิน"}
                      </p>
                    </motion.div>
                  )}


                  {isPaid && paymentMethod === "transfer" && false && (
                    <motion.div
                      key="transfer-panel"
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      className="w-full flex flex-col items-center bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/50 rounded-2xl p-4 space-y-4 text-left"
                    >
                      {promptpayConfig ? (
                        <>
                          {/* PromptPay Branding Header */}
                          <div className="w-full flex items-center justify-between bg-[#193F72] text-white px-4 py-2 rounded-xl select-none">
                            <span className="text-[12px] font-extrabold tracking-wider">Prompt Pay</span>
                            <span className="text-[9px] font-semibold opacity-80">THAI QR PAYMENT</span>
                          </div>

                          {/* QR Code display */}
                          {promptpayPayload ? (
                            <div className="bg-white p-3 rounded-xl border border-indigo-100 shadow-md flex flex-col items-center select-none">
                              <img 
                                src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(promptpayPayload)}`} 
                                alt="PromptPay QR Code"
                                className="w-40 h-40 object-contain select-none"
                              />
                            </div>
                          ) : (
                            <div className="text-[10px] text-rose-500 font-bold py-4">
                              {currentLanguage === "en" ? "Invalid PromptPay ID format" : "รูปแบบหมายเลข PromptPay ไม่ถูกต้อง"}
                            </div>
                          )}

                          {/* Amount and Account Details */}
                          <div className="w-full text-center space-y-1.5 pt-1">
                            <div className="text-[10px] text-muted-foreground uppercase font-bold tracking-widest select-none">
                              {currentLanguage === "en" ? "Transfer Amount" : "ยอดเงินโอน"}
                            </div>
                            <div className="text-xl font-black text-slate-800 dark:text-slate-100 tracking-tight">
                              ฿{total.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </div>
                            
                            <div className="flex flex-col gap-0.5 mt-2 bg-card rounded-lg p-2 border border-border text-left">
                              <div className="flex justify-between items-center text-[10px]">
                                <span className="text-muted-foreground">ID:</span>
                                <span className="font-bold text-foreground font-mono">{promptpayConfig?.id}</span>
                              </div>
                              {promptpayConfig?.name && (
                                <div className="flex justify-between items-center text-[10px]">
                                  <span className="text-muted-foreground">{currentLanguage === "en" ? "Account:" : "ชื่อบัญชี:"}</span>
                                  <span className="font-bold text-foreground truncate max-w-[120px]" title={promptpayConfig?.name || ""}>
                                    {promptpayConfig?.name}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="w-full flex flex-col items-center justify-center p-6 text-center space-y-2">
                          <ShieldAlert size={28} className="text-amber-500 shrink-0" />
                          <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                            {currentLanguage === "en" ? "PromptPay Not Configured" : "ยังไม่ได้ตั้งค่า PromptPay"}
                          </div>
                          <p className="text-[9px] text-muted-foreground max-w-[180px]">
                            {currentLanguage === "en" 
                              ? "Configure PromptPay details in the Settings tab to display dynamic payment QR codes here." 
                              : "กรุณาตั้งค่าหมายเลข PromptPay ในแถบ Settings เพื่อแสดง QR Code จ่ายเงินอัตโนมัติ"}
                          </p>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>

            {/* Checkout Totals Summary Block */}
            <div className="p-4 bg-card border-t border-border space-y-2 shrink-0">
              {serviceSpeed !== "standard" && (
                <div className="flex justify-between text-xs font-semibold text-muted-foreground">
                  <span>Subtotal</span>
                  <span className="font-bold text-foreground">฿{subtotal.toLocaleString()}</span>
                </div>
              )}

              {expressSurcharge > 0 && (
                <div className="flex justify-between text-xs font-semibold text-purple-600 dark:text-purple-400 items-center">
                  <span className="flex items-center gap-1">
                    <Zap size={11} className="fill-purple-600 text-purple-650 shrink-0 animate-pulse" />
                    Express Surcharge ({selectedExpressPercent}%)
                  </span>
                  <span className="font-bold">+฿{expressSurcharge.toLocaleString()}</span>
                </div>
              )}

              {vatType === "exclusive" && vatRate > 0 && (
                <div className="flex justify-between text-xs font-semibold text-muted-foreground">
                  <span>VAT ({vatRate}%)</span>
                  <span className="font-bold text-foreground">+฿{vatAmount.toFixed(2)}</span>
                </div>
              )}

              {vatType === "inclusive" && vatRate > 0 && (
                <div className="flex justify-between text-xs font-bold text-emerald-600 dark:text-emerald-400">
                  <span>
                    {currentLanguage === "en" ? `Incl. VAT ${vatRate}%` : `รวม VAT ${vatRate}%`}
                  </span>
                  <span>฿{vatAmount.toFixed(2)}</span>
                </div>
              )}


              {/* Promotion Qualification Banners (Multi-campaigns) */}
              {qualifiedPromoCampaigns.length > 0 && (
                <div className="space-y-1.5 my-1">
                  {qualifiedPromoCampaigns.map(camp => (
                    <div 
                      key={camp.id}
                      className="py-2 px-2.5 rounded-xl bg-gradient-to-r from-emerald-500/15 via-teal-500/15 to-indigo-500/15 border border-emerald-500/40 text-foreground space-y-1"
                    >
                      <div className="flex items-center gap-1.5 text-[11px] font-black text-emerald-700 dark:text-emerald-400">
                        <Sparkles size={13} className="text-emerald-500 shrink-0" />
                        <span>
                          {currentLanguage === "en" 
                            ? `🎉 Qualified for Promo! Earn ${camp.reward.couponName}` 
                            : `🎉 ยอดซักถึง ฿${camp.conditions.minOrderSubtotal.toLocaleString()} รับ "${camp.reward.couponName}"`}
                        </span>
                      </div>
                      <p className="text-[10px] text-muted-foreground leading-tight">
                        {currentLanguage === "en"
                          ? `Order subtotal is ฿${camp.conditions.minOrderSubtotal.toLocaleString()}+ (${camp.conditions.excludeDeliveryFee !== false ? "excl. delivery" : "incl. delivery"}). Customer will receive voucher on checkout.`
                          : `ยอดซักครบ ฿${camp.conditions.minOrderSubtotal.toLocaleString()} ${camp.conditions.excludeDeliveryFee !== false ? "(ไม่รวมค่าส่ง)" : ""} เมื่อคิดเงินเสร็จสิ้น ลูกค้าจะได้รับวอยเชอร์ ${camp.reward.discountType === "PERCENTAGE" ? `ลด ${camp.reward.discountValue}%` : camp.reward.discountType === "FREE_DELIVERY" ? "ส่งฟรี" : `ลด ฿${camp.reward.discountValue}`} อัตโนมัติ (ใช้ได้ถึง ${camp.rewardCouponExpiryDate ? format(new Date(camp.rewardCouponExpiryDate), "d MMM yyyy") : "-"})`}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {/* Customer Available Coupons Banner */}
              {availableCoupons.length > 0 && (
                <div className="py-2 px-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-foreground space-y-1.5 my-1">
                  <div className="flex items-center justify-between text-[11px] font-bold text-amber-700 dark:text-amber-400">
                    <span className="flex items-center gap-1.5">
                      <Sparkles size={13} className="text-amber-500 shrink-0" />
                      {currentLanguage === "en" ? `Available Vouchers (${availableCoupons.length})` : `ลูกค้ามีวอยเชอร์ (${availableCoupons.length} ใบ)`}
                    </span>
                    {appliedPromo && (
                      <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                        <Check size={11} /> {appliedPromo.code}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                    {availableCoupons.map((coupon) => {
                      const isApplied = appliedPromo?.code?.toUpperCase() === coupon.code.toUpperCase();
                      const discountLabel = coupon.discountType === "PERCENTAGE" 
                        ? `ลด ${coupon.discountValue}%` 
                        : coupon.discountType === "FREE_DELIVERY"
                        ? (currentLanguage === "en" ? "Free Delivery" : "ฟรีค่าจัดส่ง")
                        : `ลด ฿${coupon.discountValue}`;
                      const minOrderLabel = coupon.minOrderAmount ? ` • ขั้นต่ำ ฿${coupon.minOrderAmount.toLocaleString()}` : "";
                      
                      const effectiveCategory = resolveEffectiveCategory(coupon);
                      const hasCategoryRequirement = Boolean(effectiveCategory);
                      const hasMatchingCategoryInCart = !hasCategoryRequirement || cart.some(it => isItemMatchingCategory(it, effectiveCategory));
                      const catLabel = getCategoryLabel(effectiveCategory, currentLanguage);
                      const catIcon = getCategoryIcon(effectiveCategory);

                      return (
                        <div 
                          key={coupon.id} 
                          className={`flex items-center justify-between gap-1.5 p-1.5 rounded-lg border text-[10px] transition-all ${
                            isApplied 
                              ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-800 dark:text-emerald-200 font-bold" 
                              : "bg-background/90 border-border/80 hover:border-amber-500/60"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="font-mono font-black tracking-wide text-foreground">{coupon.code}</span>
                              <span className="text-[9px] px-1 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 font-bold">
                                {discountLabel}
                              </span>
                              {hasCategoryRequirement && (
                                <span className="text-[9px] px-1 py-0.5 rounded bg-blue-500/20 text-blue-700 dark:text-blue-300 font-bold">
                                  {catIcon} {catLabel}
                                </span>
                              )}
                            </div>
                            <p className="text-[9px] text-muted-foreground truncate">
                              {coupon.name}{minOrderLabel}
                            </p>
                            {hasCategoryRequirement && !hasMatchingCategoryInCart && (
                              <p className="text-[9px] text-rose-500 font-semibold flex items-center gap-0.5 mt-0.5">
                                ⚠️ {currentLanguage === "en" ? `No ${catLabel} in cart` : `ในบิลยังไม่มีบริการหมวด ${catLabel}`}
                              </p>
                            )}
                          </div>
                          {isApplied ? (
                            <button
                              type="button"
                              onClick={() => {
                                setAppliedPromo(null);
                                setPromoCodeInput("");
                                setPromoError(null);
                                setUserDismissedPromo(true);
                              }}
                              className="px-2 py-0.5 rounded text-[9px] font-bold text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                            >
                              {currentLanguage === "en" ? "Remove" : "ยกเลิก"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                if (hasCategoryRequirement && !hasMatchingCategoryInCart) {
                                  toast.warning(currentLanguage === "en" ? `This voucher is only valid for "${catLabel}". Please add items from this category.` : `วอยเชอร์นี้ใช้ได้เฉพาะบริการหมวด "${catLabel}" เท่านั้น กรุณาเพิ่มรายการในหมวดนี้ในบิลก่อน`);
                                  return;
                                }
                                handleApplyPromo(coupon.code);
                              }}
                              disabled={promoLoading}
                              className="px-2 py-1 rounded bg-amber-500 hover:bg-amber-400 text-black font-extrabold text-[9px] cursor-pointer shadow-2xs disabled:opacity-50 transition-colors whitespace-nowrap"
                            >
                              {promoLoading ? "..." : (currentLanguage === "en" ? "Apply" : "ใช้วอยเชอร์")}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Discount & Promo Section */}
              {showDiscount && (
                <div className="space-y-1.5 py-1.5 border-t border-border/60">
                  {/* Discount (%) Row */}
                  <div className="flex justify-between items-center text-xs font-semibold text-muted-foreground">
                    <span>{currentLanguage === "en" ? "Discount (%)" : "ส่วนลด (%)"}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="any"
                        placeholder="0"
                        className="h-6 w-14 text-[10px] font-bold bg-background border border-input rounded-md outline-none focus:border-primary text-center text-foreground"
                        value={discountPercent || ""}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value);
                          if (isNaN(val)) {
                            setDiscountPercent(0);
                          } else {
                            setDiscountPercent(Math.max(0, Math.min(100, val)));
                          }
                        }}
                      />
                      {discountAmount > 0 && (
                        <span className="font-bold text-rose-500">
                          -฿{discountAmount.toFixed(2)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Promo Code Row */}
                  <div className="border-t border-border/40 pt-1.5 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wide whitespace-nowrap">Promo</span>
                      <input
                        type="text"
                        placeholder={currentLanguage === "en" ? "Enter promo code" : "กรอกโค้ดส่วนลด"}
                        value={promoCodeInput}
                        onChange={(e) => {
                          setPromoCodeInput(e.target.value.toUpperCase());
                          if (appliedPromo) { setAppliedPromo(null); setPromoError(null); }
                        }}
                        onKeyDown={(e) => { if (e.key === "Enter") handleApplyPromo(); }}
                        className="flex-1 h-6 text-[10px] font-bold bg-background border border-input rounded-md outline-none focus:border-primary text-center text-foreground placeholder:text-muted-foreground uppercase"
                      />
                      <button
                        type="button"
                        onClick={handleApplyPromo}
                        disabled={promoLoading || !promoCodeInput.trim()}
                        className="h-6 px-2 text-[9px] font-black rounded-md bg-amber-500 hover:bg-amber-400 text-black disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {promoLoading ? "..." : "Apply"}
                      </button>
                      {(appliedPromo || !!promoCodeInput.trim()) && (
                        <button
                          type="button"
                          onClick={() => { 
                            setAppliedPromo(null); 
                            setPromoCodeInput(""); 
                            setPromoError(null); 
                            setUserDismissedPromo(true); 
                          }}
                          className="h-6 w-6 flex items-center justify-center rounded-md bg-muted hover:bg-rose-500/20 text-muted-foreground hover:text-rose-500 transition-colors text-xs font-black cursor-pointer shrink-0"
                          title={currentLanguage === "en" ? "Clear code" : "ลบโค้ด"}
                        >✕</button>
                      )}
                    </div>
                    {/* Applied badge */}
                    {appliedPromo && (
                      <div className="flex justify-between items-center pt-0.5">
                        <span className="text-[9px] text-amber-500 dark:text-amber-400 font-bold">
                          🎟 {appliedPromo.code} {appliedPromo.discountTarget === "DELIVERY" ? (currentLanguage === "en" ? "(Delivery)" : "(ค่าส่ง)") : ""} {appliedPromo.discountType === "PERCENTAGE" ? `(${appliedPromo.discountValue}%${appliedPromo.maxDiscount ? ` max ฿${appliedPromo.maxDiscount}` : ""})` : ""}
                        </span>
                        <span className="text-[10px] font-black text-rose-500">-฿{effectivePromoDiscount.toFixed(2)}</span>
                      </div>
                    )}
                    {/* Error */}
                    {promoError && !appliedPromo && (
                      <p className="text-[9px] text-rose-500 font-bold">{promoError}</p>
                    )}
                  </div>
                </div>
              )}

              {/* Total Row */}
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
                <div className="flex items-center gap-2 select-none">
                  <span className="text-xs font-black text-foreground uppercase tracking-wider">Total</span>
                  <label className="flex items-center gap-1 cursor-pointer text-[10px] text-muted-foreground hover:text-foreground font-bold transition-colors">
                    <input
                      type="checkbox"
                      className="rounded border-input bg-background text-primary focus:ring-primary h-3 w-3 cursor-pointer"
                      checked={showDiscount}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setShowDiscount(checked);
                        if (!checked) {
                          if (appliedPromo || promoCodeInput.trim()) {
                            setUserDismissedPromo(true);
                          }
                          setDiscountPercent(0);
                          setManualAdjustment(0);
                          setAppliedPromo(null);
                          setPromoCodeInput("");
                          setPromoError(null);
                        }
                      }}
                    />
                    <span>{currentLanguage === "en" ? "Discount" : "ส่วนลด"}</span>
                  </label>
                </div>
                <div className="text-right">
                  <span className="text-xl font-black text-foreground tracking-tight">฿{total.toFixed(2)}</span>
                </div>
              </div>
 
            <div className="flex gap-2 mt-2">
              <Button 
                variant="outline"
                disabled={cart.length === 0 || isProcessing}
                onClick={() => {
                  playAudioFeedback("click");

                  const isDeliveryCheck = Boolean(deliveryServiceType);
                  const cartHash = computeCartHash({
                    items: cart.map(it => ({ id: it.id, name: it.name, quantity: it.quantity, price: it.price })),
                    serviceSpeed,
                    fee: isDeliveryCheck ? (parseFloat(localDeliveryPrice) || 0) : 0,
                    discountPercent,
                    promoCode: appliedPromo?.code || promoCodeInput.trim() || null,
                    promoDiscount: appliedPromo ? effectivePromoDiscount : 0,
                    vatType,
                    vatRate,
                  });

                  const targetProformaNum = proformaReceiptNumber;
                  const targetRevision = proformaRevision;
                  const loadedJob = loadedJobId ? jobs.find(j => j.id === loadedJobId) : null;
                  const isFirstProforma = !targetProformaNum || targetProformaNum === "DRAFT" || targetRevision === null;

                  if (isFirstProforma) {
                    const previewProformaNum = loadedJobId ? generateProformaBaseNumber(loadedJobId) : "DRAFT";
                    setPosProformaConfirmModal({
                      open: true,
                      isNewRevision: false,
                      proformaNumber: previewProformaNum,
                      targetRevision: 0,
                      totalAmount: total,
                      itemCount: cart.length,
                    });
                    return;
                  }

                  const baseHash = (loadedJob as any)?.proformaCartHash || lastProformaCartHash;
                  const isCartChanged = Boolean(
                    !loadedJob?.isShopPaid &&
                    loadedJob?.status !== "cancel" &&
                    (baseHash ? (cartHash !== baseHash) : false)
                  );

                  if (isCartChanged) {
                    const nextRev = (proformaRevision !== null ? proformaRevision : 0) + 1;
                    setPosProformaConfirmModal({
                      open: true,
                      isNewRevision: true,
                      proformaNumber: targetProformaNum,
                      targetRevision: nextRev,
                      totalAmount: total,
                      itemCount: cart.length,
                    });
                    return;
                  }

                  // Already has a Proforma INV and cart has NOT changed -> open directly without asking!
                  const clickTime = new Date();
                  setProformaCreatedAt(clickTime);
                  setIsDraftPreview(true);
                  setShowReceipt(true);
                }}
                className="flex-1 h-11 rounded-xl text-xs font-bold transition-all border border-border bg-card hover:bg-muted text-foreground flex items-center justify-center gap-1.5 cursor-pointer"
                title={currentLanguage === "en" ? "Preview Proforma Receipt before recording sale" : "ดูตัวอย่างใบรับเงินชั่วคราวก่อนบันทึกการขาย"}
              >
                <Eye size={14} />
                {currentLanguage === "en" ? "Proforma Receipt" : "ใบรับเงินชั่วคราว"}
              </Button>
 
              <Button 
                disabled={
                  isProcessing || 
                  Boolean(isPaid && !canProcessShopPay) ||
                  Boolean(loadedJobId && (() => { const lj = jobs.find(j => j.id === loadedJobId) || latestJob; return lj?.status === "cancel" || (lj?.status as string) === "cancelled"; })()) ||
                  !!(isPaid && (!effectivePaymentChannel || effectivePaymentChannel === "")) ||
                  !!(isPaid && paymentMethod === "credit" && selectedCustomer && (((selectedCustomer.creditBalance || 0) < total) || isWalletExpired(selectedCustomer))) ||
                  !!(isPaid && paymentMethod === "cash" && (!receivedCash || isNaN(parseFloat(receivedCash)) || parseFloat(receivedCash) < total))
                }



                onClick={effectivePaymentChannel.toLowerCase().includes("wise") ? handleStartWisePayment : handleCheckout}
                className={`flex-[2] h-11 rounded-xl text-xs font-bold transition-all shadow-md flex items-center justify-center gap-2 border-none text-white cursor-pointer ${
                  effectivePaymentChannel.toLowerCase().includes("wise")
                    ? "bg-[#163300] hover:bg-[#204a00] text-[#9FE870] shadow-emerald-950/20"
                    : (effectivePaymentChannel.toLowerCase().includes("beam") || effectivePaymentChannel.toLowerCase().includes("gateway"))
                    ? "bg-indigo-600 hover:bg-indigo-700 shadow-indigo-950/20"
                    : isPaid 
                      ? "bg-emerald-600 hover:bg-emerald-700 shadow-emerald-950/20" 
                      : "bg-primary hover:bg-primary/90 shadow-brand/20"
                }`}
              >
                {isProcessing ? (
                  <motion.div 
                    animate={{ rotate: 360 }} 
                    transition={{ repeat: Infinity, duration: 1, ease: "linear" }}
                    className="w-4 h-4 border-2 border-muted border-t-white rounded-full"
                  />
                ) : (
                  <>
                    {effectivePaymentChannel.toLowerCase().includes("wise") ? (
                      <>
                        <span className="px-1.5 py-0.5 rounded bg-[#9FE870] text-[#163300] font-black text-[9px]">WISE</span>
                        <span>Wise Pay ฿{total.toFixed(2)}</span>
                      </>
                    ) : (effectivePaymentChannel.toLowerCase().includes("beam") || effectivePaymentChannel.toLowerCase().includes("gateway")) ? (
                      <>
                        <Zap size={14} className="fill-indigo-200 text-indigo-200" />
                        <span>Beam QR Pay ฿{total.toFixed(2)}</span>
                      </>
                    ) : isPaid ? (
                      <>
                        <Banknote size={14} />
                        <span>Pay ฿{total.toFixed(2)}</span>
                      </>
                    ) : (
                      <>
                        <CreditCard size={14} />
                        <span>Record Unpaid Order</span>
                      </>
                    )}
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      </aside>
      </div> {/* Closing Main Body Layout */}

      {/* Receipt Preview Dialog (A5 vs Thermal 80mm/58mm) */}
      {settings?.receiptPaperSize === "A5" ? (
        <A5ReceiptDialog
          open={showReceipt}
          onOpenChange={setShowReceipt}
          receiptData={receiptData}
          activeShop={activeShop}
          currentLanguage={currentLanguage}
          onCloseComplete={() => {
            setIsDraftPreview(false);
            setLatestJob(null);
            capturedReceiptUrlsRef.current = [];
            setSessionCapturedReceiptUrls([]);
          }}
          onBillImageUploaded={(newUrl) => {
            if (!capturedReceiptUrlsRef.current.includes(newUrl)) {
              capturedReceiptUrlsRef.current.push(newUrl);
            }
            setSessionCapturedReceiptUrls(prev => prev.includes(newUrl) ? prev : [...prev, newUrl]);
          }}
        />
      ) : (
        <ThermalReceiptDialog
          open={showReceipt}
          onOpenChange={setShowReceipt}
          receiptData={receiptData}
          activeShop={activeShop}
          receiptPaperSize={settings?.receiptPaperSize}
          currentLanguage={currentLanguage}
          onCloseComplete={() => {
            setIsDraftPreview(false);
            setLatestJob(null);
            capturedReceiptUrlsRef.current = [];
            setSessionCapturedReceiptUrls([]);
          }}
          onBillImageUploaded={(newUrl) => {
            if (!capturedReceiptUrlsRef.current.includes(newUrl)) {
              capturedReceiptUrlsRef.current.push(newUrl);
            }
            setSessionCapturedReceiptUrls(prev => prev.includes(newUrl) ? prev : [...prev, newUrl]);
          }}
        />
      )}      {/* Close Cashier Shift Report Dialog */}
      <CloseShiftDialog
        isOpen={isCloseShiftOpen}
        onOpenChange={setIsCloseShiftOpen}
        activeShift={activeShift}
        activeShiftStats={activeShiftStats}
        currentLanguage={currentLanguage}
      />

      <ShiftHistoryDialog
        isOpen={isShiftHistoryOpen}
        onOpenChange={setIsShiftHistoryOpen}
        isLoading={isLoadingClosedShifts}
        shifts={closedShifts}
        currentLanguage={currentLanguage === "en" ? "en" : "th"}
      />

      {/* Recall Saved Bills / Unpaid Orders Dialog */}
      <Dialog open={isRecallOpen} onOpenChange={(open) => {
        setIsRecallOpen(open);
        if (!open) {
          setRecallSearch("");
        }
      }}>
        <DialogContent className="max-w-lg p-5 max-h-[80vh] overflow-hidden flex flex-col bg-card border border-border shadow-2xl rounded-2xl">
          <DialogHeader className="shrink-0 mb-2">
            <DialogTitle className="text-base font-black text-foreground flex items-center gap-2">
              <FolderOpen className="text-primary" size={18} />
              <span>
                {currentLanguage === "en" ? "Recall / Return Clothes" : "เรียกคืนบิล / คืนผ้า"}
              </span>
            </DialogTitle>
            <p className="text-xs text-muted-foreground font-medium">
              {currentLanguage === "en"
                ? "Manage active orders, collect unpaid payments, or perform clothes collection returns."
                : "จัดการใบสั่งซื้อค้างจ่าย, รับเงินค่าบริการ, หรือทำรายการคืนผ้าให้กับลูกค้า"}
            </p>
          </DialogHeader>

          {/* Tab Selector */}
          <div className="flex bg-muted rounded-xl p-0.5 border border-border mb-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                setRecallTab("unpaid");
                setRecallSearch("");
              }}
              className={`flex-1 py-1.5 text-xs font-black rounded-lg transition-all cursor-pointer text-center ${recallTab === "unpaid" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {currentLanguage === "en" ? "Saved / Unpaid" : "ค้างชำระ / บันทึกไว้"}
            </button>
            <button
              type="button"
              onClick={() => {
                setRecallTab("ready");
                setRecallSearch("");
              }}
              className={`flex-1 py-1.5 text-xs font-black rounded-lg transition-all cursor-pointer text-center ${recallTab === "ready" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {currentLanguage === "en" ? "Paid / Pickup" : "ชำระแล้ว / ส่งมอบผ้า"}
            </button>
          </div>

          {/* Search Input */}
          <div className="relative mb-3.5 shrink-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={14} />
            <Input
              type="text"
              placeholder={currentLanguage === "en" ? "Search Order No, Customer, Phone..." : "ค้นหาเลขบิล, ชื่อลูกค้า, เบอร์โทร..."}
              className="pl-9 pr-8 text-[11px] h-8 bg-card border-border rounded-lg focus-visible:ring-1 focus-visible:ring-primary w-full text-foreground font-medium"
              value={recallSearch}
              onChange={(e) => setRecallSearch(e.target.value)}
            />
            {recallSearch && (
              <button
                type="button"
                onClick={() => setRecallSearch("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer flex items-center justify-center p-0.5 rounded-full hover:bg-muted"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* List of jobs */}
          <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 py-1">
            {(() => {
              const filteredList = jobs.filter(j => {
                if (j.branchId !== activeShop?.id) return false;
                let matchTab = false;
                if (recallTab === "unpaid") {
                  matchTab = !(j.isShopPaid || (j.source === 'pos' && j.isPaid)) && j.status !== 'cancel' && j.status !== 'completed';
                } else {
                  matchTab = Boolean(j.isShopPaid || (j.source === 'pos' && j.isPaid)) && j.status !== 'cancel' && j.status !== 'completed';
                }

                if (!matchTab) return false;

                if (recallSearch.trim()) {
                  const query = recallSearch.toLowerCase().trim();
                  const orderNoMatch = j.id && j.id.toLowerCase().includes(query);
                  const customerNameMatch = j.customerName && j.customerName.toLowerCase().includes(query);
                  const phoneMatch = j.customerPhone && j.customerPhone.toLowerCase().includes(query);
                  return !!(orderNoMatch || customerNameMatch || phoneMatch);
                }

                return true;
              });

              if (filteredList.length === 0) {
                return (
                  <div className="py-12 text-center text-xs text-muted-foreground/60 border border-dashed border-border rounded-xl">
                    {currentLanguage === "en" 
                      ? "No orders found in this section." 
                      : "ไม่พบรายการสั่งซื้อในหมวดหมู่นี้"}
                  </div>
                );
              }

              return filteredList.map(job => {
                const jobDateStr = format(new Date(job.createdAt), "dd/MM/yyyy HH:mm");
                const itemsCount = job.items ? job.items.reduce((sum: number, it: any) => sum + (it.quantity || 0), 0) : 0;
                
                return (
                  <div 
                    key={job.id} 
                    className="flex items-center justify-between p-3.5 bg-muted/20 hover:bg-muted/40 border border-border/80 hover:border-primary/30 rounded-xl transition-all shadow-sm"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-black text-foreground">
                          #{formatJobDisplayId(job.id)}
                        </span>
                        <Badge variant="outline" className={`text-[8.5px] uppercase font-bold py-0.5 px-1.5 border-none shadow-none ${
                          job.subStatus === 'ready' 
                            ? "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
                            : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        }`}>
                          {job.subStatus === 'ready' 
                            ? (currentLanguage === "en" ? "Ready" : "พร้อมรับ") 
                            : job.type}
                        </Badge>
                        <Badge variant="outline" className={`text-[8.5px] uppercase font-bold py-0.5 px-1.5 border-none shadow-none ${
                          (job.isShopPaid || (job.source === 'pos' && job.isPaid)) 
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" 
                            : "bg-red-500/10 text-red-600 dark:text-red-400"
                        }`}>
                          {(job.isShopPaid || (job.source === 'pos' && job.isPaid)) 
                            ? (currentLanguage === "en" ? "Paid" : "จ่ายแล้ว") 
                            : (currentLanguage === "en" ? "Unpaid" : "ค้างจ่าย")}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-foreground font-semibold flex items-center gap-1.5">
                        <span className="text-muted-foreground">{currentLanguage === "en" ? "Customer:" : "ลูกค้า:"}</span>
                        <span>{job.customerName || "Walk-In"}</span>
                        {job.customerPhone && job.customerPhone !== "-" && (
                          <span className="text-muted-foreground text-[10px] font-medium">({job.customerPhone})</span>
                        )}
                      </div>
                      <div className="text-[10px] text-muted-foreground font-medium flex items-center gap-2">
                        <span>{jobDateStr}</span>
                        <span>•</span>
                        <span>{itemsCount} {currentLanguage === "en" ? "items" : "รายการ"}</span>
                      </div>

                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="text-xs text-muted-foreground font-semibold">{currentLanguage === "en" ? "Total Amount" : "ยอดรวม"}</div>
                        <div className="text-sm font-black text-foreground">฿{(job.totalAmount || 0).toLocaleString()}</div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {recallTab === "unpaid" ? (
                          <Button
                            size="sm"
                            type="button"
                            onClick={() => {
                              const rawItems = Array.isArray(job.items) 
                                ? job.items 
                                : (job.itemsJson 
                                    ? (() => { try { return JSON.parse(job.itemsJson); } catch { return []; } })() 
                                    : (typeof (job as any).items === "string" 
                                        ? (() => { try { return JSON.parse((job as any).items); } catch { return []; } })() 
                                        : []));
                              const cartItems = rawItems.map((it: any, idx: number) => {
                                if (it.name === "บริการรับ-ส่ง" || it.nameEn === "Pickup & Delivery Service") {
                                  return {
                                    id: "delivery-pickup-service-item",
                                    name: "บริการรับ-ส่ง",
                                    nameEn: "Pickup & Delivery Service",
                                    price: it.price,
                                    basePrice: it.price,
                                    quantity: it.quantity
                                  };
                                }
                                if (it.name === "บริการส่ง" || it.nameEn === "Delivery Service") {
                                  return {
                                    id: "delivery-only-service-item",
                                    name: "บริการส่ง",
                                    nameEn: "Delivery Service",
                                    price: it.price,
                                    basePrice: it.price,
                                    quantity: it.quantity
                                  };
                                }
                                const match = services.find(s => (s.id && it.serviceId && s.id === it.serviceId) || s.name === it.name || s.nameEn === it.nameEn);
                                return {
                                  id: match ? match.id : (it.serviceId || `RECALLED-${idx}-${Date.now()}`),
                                  name: it.name,
                                  nameEn: it.nameEn,
                                  price: it.price,
                                  basePrice: it.basePrice ?? it.price,
                                  quantity: it.quantity,
                                  category: it.category || match?.category || "",
                                  unit: it.unit || match?.unit || "piece"
                                };
                              });

                              const deliveryCartItem = cartItems.find((it: any) => it.id === "delivery-pickup-service-item" || it.id === "delivery-only-service-item");
                              if (deliveryCartItem) {
                                setLocalDeliveryPrice(String(deliveryCartItem.price));
                              } else {
                                setLocalDeliveryPrice("");
                              }

                              setCart(cartItems);

                              const customer = findMatchingCustomer(customers, {
                                customerId: job.customerId,
                                customerName: job.customerName,
                                customerPhone: job.customerPhone,
                              });
                              setSelectedCustomer(customer || null);

                              const isJobDelivery = job.type === "delivery" || Boolean(deliveryCartItem) || ((job.fee || 0) > 0);
                              if (isJobDelivery) {
                                const addr = (job as any).deliveryAddress || (job.dropoffLocation && job.dropoffLocation !== activeShop?.name ? job.dropoffLocation : "") || customer?.defaultAddress || "";
                                setDeliveryAddress(addr);
                              } else {
                                setDeliveryAddress("");
                              }

                              if (job.paymentChannel) {
                                setPosPaymentChannel(job.paymentChannel);
                              } else {
                                setPosPaymentChannel("");
                              }


                              setDiscountPercent(job.discountPercent || 0);

                              const promoMatch = job.remark?.match(/Promo:\s*([^\s(]+)(?:\s*\((ALL|DELIVERY|[A-Z_ ]+):([\d.]+)\)|\s*\(-\u0E3F?([\d.]+)\))?/i);
                              const pAmount = promoMatch ? parseFloat(promoMatch[3] || promoMatch[4] || "0") : 0;
                              const hasValidPromo = Boolean(promoMatch && pAmount > 0);
                              const hasRawPromo = Boolean(promoMatch && promoMatch[1]);
                              setShowDiscount(Boolean((job.discountPercent && job.discountPercent > 0) || hasValidPromo || hasRawPromo));

                              if (promoMatch && promoMatch[1]) {
                                const pCode = promoMatch[1].trim().toUpperCase();
                                setPromoCodeInput(pCode);
                                if (hasValidPromo) {
                                  const pTarget = (promoMatch[2] || "ALL").trim().toUpperCase();
                                  const isCatSpecific = pTarget !== "ALL" && pTarget !== "DELIVERY";
                                  setAppliedPromo({
                                    code: pCode,
                                    discountType: "FIXED_AMOUNT",
                                    discountTarget: pTarget,
                                    applicableCategory: isCatSpecific ? pTarget : null,
                                    discountValue: pAmount,
                                    discountAmount: pAmount,
                                    netPayable: Math.max(0, (job.totalAmount || 0)),
                                    maxDiscount: null,
                                  });
                                } else {
                                  setAppliedPromo(null);
                                }
                                setPromoError(null);
                              } else {
                                setPromoCodeInput("");
                                setAppliedPromo(null);
                                setPromoError(null);
                              }

                              let recalledDismissedPromo = false;
                              if (job.adminNotesJson) {
                                try {
                                  const parsedNotes = JSON.parse(job.adminNotesJson);
                                  if (parsedNotes && typeof parsedNotes === "object" && !Array.isArray(parsedNotes)) {
                                    recalledDismissedPromo = Boolean(parsedNotes.dismissedAutoPromo);
                                  }
                                } catch {}
                              }
                              setUserDismissedPromo(recalledDismissedPromo);

                              const promoAmt = hasValidPromo ? pAmount : 0;
                              const baseTotalForDiscount = cartItems.reduce((sum: number, item: any) => {
                                if (item.id === "delivery-pickup-service-item" || item.id === "delivery-only-service-item") return sum;
                                return sum + safeCeil((item.price || 0) * (item.quantity || 0));
                              }, 0);
                              const pctDiscountEstimated = (job.discountPercent && job.discountPercent > 0)
                                ? Math.round(baseTotalForDiscount * (job.discountPercent / 100))
                                : 0;
                              const unaccountedDiscount = Math.max(0, (job.discount || 0) - pctDiscountEstimated - promoAmt);
                              setManualAdjustment(unaccountedDiscount);

                              if (job.remark) {
                                const expressMatch = job.remark.match(/Express\s*(\d+)%/i);
                                if (expressMatch) {
                                  const pct = parseInt(expressMatch[1], 10);
                                  if (pct === rate1Num) {
                                    setServiceSpeed("express_rate1");
                                  } else if (pct === rate2Num) {
                                    setServiceSpeed("express_rate2");
                                  } else if (pct === rate3Num) {
                                    setServiceSpeed("express_rate3");
                                  } else if (pct === 50) {
                                    setServiceSpeed("express_50");
                                  } else if (pct === 100) {
                                    setServiceSpeed("express_100");
                                  } else {
                                    setServiceSpeed("standard");
                                  }
                                } else {
                                  setServiceSpeed("standard");
                                }

                                // VAT settings are loaded globally from system settings, not overridden

                                const parts = job.remark.split(" | ").map(p => p.trim());
                                const userParts = parts.filter(p => 
                                  !p.startsWith("Proforma:") && 
                                  !p.startsWith("Promo:") && 
                                  !p.startsWith("Express") && 
                                  !p.startsWith("VAT:")
                                );
                                setRemark(userParts.join(" | "));
                              } else {
                                setRemark("");
                                setServiceSpeed("standard");
                                setVatType("none");
                              }

                              if (job.deliveryScheduledAt) {
                                setDeliveryScheduledTime(getTomorrowDateTimeString(new Date(job.deliveryScheduledAt)));
                              } else {
                                setDeliveryScheduledTime(getTomorrowDateTimeString());
                              }

                              capturedReceiptUrlsRef.current = [];
                              setSessionCapturedReceiptUrls([]);
                              setLoadedJobId(job.id);
                              setIsRecallOpen(false);
                              playAudioFeedback("success");
                              toast.success(currentLanguage === "en" ? `Loaded order #${formatJobDisplayId(job.id)} into cart` : `โหลดรายการ #${formatJobDisplayId(job.id)} เข้าตะกร้าเรียบร้อย`);
                            }}
                            disabled={isSpectatorMode}
                            className={`h-8 font-bold text-xs bg-primary hover:bg-primary/95 text-white rounded-lg px-3 cursor-pointer shrink-0 ${isSpectatorMode ? "opacity-50 pointer-events-none" : ""}`}
                          >
                            {currentLanguage === "en" ? "Select" : "เลือก"}
                          </Button>
                        ) : (
                          <>
                            {((job.type as string) === 'in_store' || (job.source === 'pos' && (job.type as string) !== 'delivery' && (job.type as string) !== 'full_service')) && (job.status === "delivery" || job.subStatus === "ready") && job.status !== "completed" && job.status !== "cancel" && !isSpectatorMode && (() => {
                              const isPaid = isJobFullyPaid(job);
                              return (
                                <Button
                                  size="sm"
                                  type="button"
                                  onClick={() => {
                                    if (!isPaid) {
                                      const breakdown = getJobPaymentBreakdown(job);
                                      const remainingStr = breakdown.isPartial ? ` (คงเหลือ ฿${breakdown.remaining.toLocaleString()})` : '';
                                      toast.error(
                                        currentLanguage === "en"
                                          ? `Cannot complete: Order #${formatJobDisplayId(job.id)} is unpaid${remainingStr}. Please collect payment first.`
                                          : `ไม่สามารถปิดงานได้: Order #${formatJobDisplayId(job.id)} ยังไม่ได้ชำระเงิน${remainingStr} กรุณาชำระเงินก่อน`
                                      );
                                      return;
                                    }
                                    setConfirmReturnJob(job);
                                  }}
                                  className={`h-8 font-bold text-xs rounded-lg px-3 cursor-pointer shrink-0 flex items-center gap-1 shadow-sm transition-all ${
                                    isPaid
                                      ? "bg-indigo-650 hover:bg-indigo-700 text-white"
                                      : "bg-slate-200 hover:bg-slate-300 text-slate-700 border border-slate-300"
                                  }`}
                                  title={isPaid ? "Customer Picked Up (ลูกค้ารับผ้าแล้ว)" : "ยังไม่ได้ชำระเงิน - กรุณาชำระเงินก่อนส่งมอบผ้า"}
                                >
                                  <Check size={12} className={isPaid ? "text-white" : "text-slate-500"} />
                                  <span>Customer Picked Up</span>
                                  {!isPaid && <span className="text-[10px] font-extrabold text-rose-600 ml-0.5">{currentLanguage === "en" ? "(Unpaid)" : "(ยังไม่ชำระ)"}</span>}
                                </Button>
                              );
                            })()}
                          </>
                        )}

                        {!(job.isShopPaid || (job.source === 'pos' && job.isPaid)) && job.status !== "completed" && job.status !== "cancel" && !isSpectatorMode && (
                          <Button
                            variant="ghost"
                            size="icon"
                            type="button"
                            onClick={() => {
                              setPosCancellingJob(job);
                              setPosCancelReason("");
                            }}
                            className="h-8 w-8 rounded-lg shrink-0 text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/20 cursor-pointer"
                            title={currentLanguage === "en" ? "Cancel Order" : "ยกเลิกบิล"}
                          >
                            <XCircle size={15} />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              });
            })()}
          </div>
          <DialogFooter className="shrink-0 border-t border-border pt-3 mt-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsRecallOpen(false)}
              className="h-9 font-bold text-xs rounded-xl"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AdminCustomerDialog 
        open={isAddCustomerOpen}
        onOpenChange={setIsAddCustomerOpen}
        customer={null}
        onSaved={(newCustomer) => {
          setSelectedCustomer(newCustomer);
          if (!deliveryAddress) {
            const fullAddr = formatCustomerFullAddress(newCustomer);
            if (fullAddr) setDeliveryAddress(fullAddr);
          }
          setIsAddCustomerOpen(false);
          toast.success(
            currentLanguage === "en"
              ? `Customer ${newCustomer.name} added and selected in cart.`
              : `เพิ่มลูกค้า ${newCustomer.name} สำเร็จและเลือกเข้าตะกร้าเรียบร้อย`
          );
        }}
      />

      {/* Cancellation Confirmation Dialog */}
      <Dialog open={!!posCancellingJob} onOpenChange={(open) => !open && setPosCancellingJob(null)}>
        <DialogContent className="max-w-md p-5 bg-card border border-border shadow-2xl rounded-2xl">
          <DialogHeader className="shrink-0 mb-3">
            <DialogTitle className="text-base font-black text-foreground flex items-center gap-2">
              <XCircle className="text-rose-500" size={18} />
              <span>
                {posCancellingJob?.isPaid
                  ? (currentLanguage === "en" ? "Cancel & Refund Paid Order" : "คืนผ้า & คืนเงิน (ยกเลิกบิลที่จ่ายแล้ว)")
                  : (currentLanguage === "en" ? "Cancel Unpaid Order" : "ยกเลิกใบสั่งซื้อค้างชำระ")}
                {" "}#{formatJobDisplayId(posCancellingJob?.id)}
              </span>
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            {posCancellingJob?.isPaid && (
              <div className="space-y-4">
                <div className="space-y-1.5 text-left">
                  <Label htmlFor="posRefundMethod" className="text-xs font-bold text-foreground">
                    {currentLanguage === "en" ? "Refund Method *" : "วิธีการคืนเงิน *"}
                  </Label>
                  <select
                    id="posRefundMethod"
                    value={refundMethod}
                    onChange={(e) => setRefundMethod(e.target.value)}
                    className="w-full h-10 px-3 py-2 bg-background border border-border focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10 transition-all rounded-xl text-xs font-semibold text-foreground focus:outline-none"
                  >
                    <option value="cash">{currentLanguage === "en" ? "Cash (Deduct from Drawer)" : "เงินสด (หักจากลิ้นชัก)"}</option>
                    <option value="transfer">{currentLanguage === "en" ? "Bank Transfer (Do not deduct cash)" : "เงินโอน (ไม่หักเงินสด)"}</option>
                    <option value="card">{currentLanguage === "en" ? "Credit Card (Do not deduct cash)" : "บัตรเครดิต (ไม่หักเงินสด)"}</option>
                    {posCancellingJob.customerId && (
                      <option value="credit">{currentLanguage === "en" ? "Member Wallet Credit (System auto-refund)" : "บัญชีสมาชิก / เครดิต (ระบบคืนเงินเข้ากระเป๋าอัตโนมัติ)"}</option>
                    )}
                  </select>
                </div>

                <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-600 dark:text-rose-400 text-xs font-semibold leading-relaxed space-y-1.5 text-left">
                  <p className="font-bold">
                    {currentLanguage === "en" ? "Refund Information:" : "ข้อมูลการคืนเงิน:"}
                  </p>
                  {refundMethod === "credit" ? (
                    <p>
                      {currentLanguage === "en"
                        ? `The system will automatically refund ฿${(posCancellingJob.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} back to the customer's wallet balance.`
                        : `ระบบจะคืนเงินเครดิตจำนวน ฿${(posCancellingJob.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} เข้าบัญชีสมาชิกของลูกค้าโดยอัตโนมัติ`}
                    </p>
                  ) : refundMethod === "cash" ? (
                    <p>
                      {currentLanguage === "en"
                        ? `Please refund ฿${(posCancellingJob.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} in CASH to the customer. This shift's expected cash stats will be reduced accordingly.`
                        : `กรุณาคืนเงินสดจำนวน ฿${(posCancellingJob.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} คืนลูกค้า ยอดเงินสดคาดการณ์ในลิ้นชักรอบกะนี้จะปรับลดลง`}
                    </p>
                  ) : (
                    <p>
                      {currentLanguage === "en"
                        ? `Please refund ฿${(posCancellingJob.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} via ${refundMethod === 'transfer' ? 'BANK TRANSFER' : 'CREDIT CARD'} to the customer. This will not affect the cash drawer's expected cash stats.`
                        : `กรุณาคืนเงินจำนวน ฿${(posCancellingJob.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })} โดยวิธี${refundMethod === 'transfer' ? 'โอนเงินบัญชีธนาคาร' : 'ยกเลิกยอดบัตรเครดิต'}คืนลูกค้า (รายการนี้จะไม่มีผลต่อยอดเงินสดในลิ้นชัก)`}
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1.5 text-left">
              <Label htmlFor="posCancelReason" className="text-xs font-bold text-foreground">
                {currentLanguage === "en" ? "Reason for Cancellation *" : "เหตุผลในการยกเลิก *"}
              </Label>
              <Input
                id="posCancelReason"
                type="text"
                required
                placeholder={currentLanguage === "en" ? "e.g., customer request, wrong items..." : "เช่น ลูกค้าขอยกเลิก, เลือกสินค้าผิด..."}
                className="bg-muted/50 border-border text-xs focus-visible:ring-rose-500"
                value={posCancelReason}
                onChange={(e) => setPosCancelReason(e.target.value)}
                autoFocus
              />
            </div>

            <DialogFooter className="pt-2 border-t border-border gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPosCancellingJob(null)}
                className="h-9 font-bold text-xs rounded-xl cursor-pointer"
              >
                {currentLanguage === "en" ? "Keep Order" : "เก็บใบสั่งซื้อไว้"}
              </Button>
              <Button
                type="button"
                disabled={!posCancelReason.trim()}
                onClick={async () => {
                  if (!posCancellingJob) return;
                  if (posCancellingJob.isPaid && !canRefund) {
                    toast.error(currentLanguage === "en" ? "You do not have permission to refund paid orders" : "คุณไม่มีสิทธิ์ในการ Refund บิลที่ชำระเงินแล้ว");
                    return;
                  }
                  try {
                    const isPaidOrder = posCancellingJob.isPaid;
                    const isWalletRefund = refundMethod === "credit" && posCancellingJob.customerId;
                    
                    let refundSuccessMsg = "";
                    let updatedNotesJson = posCancellingJob.adminNotesJson;
                    
                    if (isPaidOrder) {
                      if (isWalletRefund) {
                        const customer = customers.find(c => c.id === posCancellingJob.customerId);
                        if (customer) {
                          const refundAmount = posCancellingJob.totalAmount || 0;
                          const newBalance = (customer.creditBalance || 0) + refundAmount;
                          await customerStore.updateCustomer(customer.id, { 
                            creditBalance: newBalance,
                            creditBalanceDelta: refundAmount,
                            walletTxType: 'REFUND',
                            walletRefId: posCancellingJob.id,
                            walletRefType: 'job',
                            actorId: user?.id || null,
                            actorName: user?.name || user?.email || 'POS Staff',
                            branchId: activeBranchId || activeShop?.id || null,
                            reason: `Refund Order #${formatJobDisplayId(posCancellingJob.id)}: ${posCancelReason.trim()}`,
                          } as any);
                          refundSuccessMsg = ` และคืนเงิน ฿${refundAmount.toFixed(2)} เข้ากระเป๋าสมาชิกสำเร็จ`;
                        }
                      }

                      // Append negative payment to reflect the refund in shift expected cash
                      if (posCancellingJob.adminNotesJson) {
                        try {
                          const parsed = JSON.parse(posCancellingJob.adminNotesJson);
                          if (parsed && Array.isArray(parsed.payments)) {
                            parsed.payments.push({
                              method: refundMethod,
                              amount: -(posCancellingJob.totalAmount || 0),
                              timestamp: new Date().toISOString(),
                              shiftId: CASHIER_SHIFT_ENABLED ? activeShift?.id : undefined
                            });
                            updatedNotesJson = JSON.stringify(parsed);
                          }
                        } catch (e) {
                          // Ignore
                        }
                      }
                    }

                    const existingRemark = posCancellingJob.remark ? ` | ${posCancellingJob.remark}` : '';
                    const updatedRemark = `[Cancelled & Refunded: ${posCancelReason}]${existingRemark}`;
                    
                    const updatedFields = {
                      status: "cancel" as const,
                      isPaid: false,
                      remark: updatedRemark,
                      adminNotesJson: updatedNotesJson
                    };

                    await jobStore.updateJobDetails(posCancellingJob.id, updatedFields);
                    
                    if (loadedJobId === posCancellingJob.id) {
                      resetCartForm();
                    }

                    toast.success(
                      currentLanguage === "en"
                        ? `Order #${formatJobDisplayId(posCancellingJob.id)} cancelled and refunded successfully.`
                        : `คืนผ้าและยกเลิกบิล #${formatJobDisplayId(posCancellingJob.id)} เรียบร้อยแล้ว${refundSuccessMsg}`
                    );

                    // Create the full updated job object to display in the receipt
                    const cancelledJobObj = {
                      ...posCancellingJob,
                      ...updatedFields
                    };
                    setLatestJob(cancelledJobObj);
                    setIsDraftPreview(false);
                    setShowReceipt(true);

                    setPosCancellingJob(null);
                    setPosCancelReason("");
                  } catch (e) {
                    toast.error(currentLanguage === "en" ? "Failed to cancel order" : "ไม่สามารถยกเลิกใบสั่งซื้อได้");
                  }
                }}
                className="h-9 bg-red-600 hover:bg-red-500 dark:bg-red-650 dark:hover:bg-red-550 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-lg shadow-red-600/10 border-none"
              >
                {currentLanguage === "en" ? "Confirm Cancellation" : "ยืนยันการยกเลิก"}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Return Clothes Confirmation Dialog */}
      <Dialog open={!!confirmReturnJob} onOpenChange={(open) => !open && setConfirmReturnJob(null)}>
        <DialogContent className="max-w-md p-5 bg-card border border-border shadow-2xl rounded-2xl">
          <DialogHeader className="shrink-0 mb-3">
            <DialogTitle className="text-base font-black text-foreground flex items-center gap-2">
              <CheckCircle2 className="text-indigo-500" size={18} />
              <span>{currentLanguage === "en" ? "Confirm Customer Picked Up" : "ยืนยันลูกค้ารับผ้าแล้ว (Customer Picked Up)"}</span>
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <p className="text-xs text-muted-foreground font-semibold leading-relaxed">
              {currentLanguage === "en"
                ? `Are you sure you want to mark Order #${formatJobDisplayId(confirmReturnJob?.id)} as picked up by customer? This will set its status to Completed.`
                : `ยืนยันว่าลูกค้ารับผ้าแล้วสำหรับ Order #${formatJobDisplayId(confirmReturnJob?.id)}? การดำเนินการนี้จะเปลี่ยนสถานะเป็น 'เสร็จสิ้น' (Completed)`}
            </p>

            <DialogFooter className="pt-2 border-t border-border gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setConfirmReturnJob(null)}
                className="h-9 font-bold text-xs rounded-xl cursor-pointer"
              >
                {currentLanguage === "en" ? "Cancel" : "ยกเลิก"}
              </Button>
              <Button
                type="button"
                onClick={async () => {
                  if (!confirmReturnJob) return;
                  if (!isJobFullyPaid(confirmReturnJob)) {
                    const breakdown = getJobPaymentBreakdown(confirmReturnJob);
                    const remainingStr = breakdown.isPartial ? ` (คงเหลือ ฿${breakdown.remaining.toLocaleString()})` : '';
                    toast.error(
                      currentLanguage === "en"
                        ? `Cannot complete: Order #${formatJobDisplayId(confirmReturnJob.id)} is unpaid${remainingStr}. Please collect payment first.`
                        : `ไม่สามารถปิดงานได้: Order #${formatJobDisplayId(confirmReturnJob.id)} ยังไม่ได้ชำระเงิน${remainingStr} กรุณาชำระเงินก่อน`
                    );
                    setConfirmReturnJob(null);
                    return;
                  }
                  try {
                    const actorDetails = user ? { actorId: user.id, actorName: user.name || user.email, actorRole: user.role } : undefined;
                    await jobStore.completeJob(confirmReturnJob.id, undefined, 'delivery', actorDetails);
                    toast.success(
                      currentLanguage === "en"
                        ? `Order #${formatJobDisplayId(confirmReturnJob.id)} marked as completed (Customer Picked Up).`
                        : `บันทึกรายการ Order #${formatJobDisplayId(confirmReturnJob.id)}: Customer Picked Up เรียบร้อย`
                    );
                    setConfirmReturnJob(null);
                  } catch (e: any) {
                    toast.error(e?.message || (currentLanguage === "en" ? "Failed to complete return" : "ไม่สามารถบันทึกรายการคืนผ้าได้"));
                  }
                }}
                className="h-9 bg-indigo-650 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer shadow-lg shadow-indigo-650/15 border-none"
              >
                <span>Customer Picked Up</span>
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Wise International Payment Dialog */}
      <WisePaymentDialog
        isOpen={!!wisePaymentJob}
        onClose={() => setWisePaymentJob(null)}
        job={wisePaymentJob}
        customAmount={wisePaymentJob?.totalAmount ?? undefined}
        onPaymentSuccess={async (paidInfo) => {
          if (wisePaymentJob) {
            const { api } = await import("@/lib/api");
            if (paidInfo.job) {
              api.applyServerJob(paidInfo.job);
            } else {
              await api.fetchAndApplyJob(wisePaymentJob.id);
            }
            jobStore.notify();
            const all = jobStore.getSnapshot();
            const updated = all.find((j) => j.id === wisePaymentJob.id);
            if (updated) {
              setLatestJob(updated);
            }
            setIsDraftPreview(false);
            setShowReceipt(true);
            playAudioFeedback("success");
          }
          setWisePaymentJob(null);
        }}
      />

      {/* Beam Online Payment Dialog */}
      <OnlinePaymentDialog
        isOpen={!!onlinePaymentJob}
        onClose={() => setOnlinePaymentJob(null)}
        job={onlinePaymentJob}
        customAmount={onlinePaymentJob?.totalAmount ?? undefined}
        onPaymentSuccess={async (paidInfo) => {
          if (onlinePaymentJob) {
            const { api } = await import("@/lib/api");
            const fetched = await api.fetchAndApplyJob(onlinePaymentJob.id).catch(() => null);
            const baseJob = fetched || jobStore.getSnapshot().find(j => j.id === onlinePaymentJob.id) || onlinePaymentJob;
            api.applyServerJob(
              { ...baseJob, isPaid: true, isShopPaid: true, paymentChannel: paidInfo.channel },
              undefined,
              { clearSaveState: true }
            );
            jobStore.notify();
            const all = jobStore.getSnapshot();
            const updated = all.find(j => j.id === onlinePaymentJob.id);
            if (updated) {
              setLatestJob(updated);
            }
            setIsDraftPreview(false);
            setShowReceipt(true);
            playAudioFeedback("success");
          }
          setOnlinePaymentJob(null);
        }}
      />

      {/* POS Proforma INV Confirmation Modal */}
      <Dialog
        open={Boolean(posProformaConfirmModal?.open)}
        onOpenChange={(open) => {
          if (!open) setPosProformaConfirmModal(null);
        }}
      >
        <DialogContent className="sm:max-w-[440px] bg-white border-slate-200 text-slate-900 rounded-2xl p-6 shadow-2xl">
          <DialogHeader className="space-y-2">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-sky-50 text-sky-600 border border-sky-200">
                <Eye size={20} />
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-slate-900">
                  {posProformaConfirmModal?.isNewRevision
                    ? (currentLanguage === "en" ? "Confirm New Proforma INV Version?" : "ยืนยันการออกใบ Proforma INV เวอร์ชันใหม่?")
                    : (currentLanguage === "en" ? "Ready to Issue Proforma INV?" : "พร้อมสำหรับการออกใบ Proforma INV แล้วใช่ไหม?")}
                </DialogTitle>
                <p className="text-xs text-slate-500 mt-0.5">
                  {posProformaConfirmModal?.isNewRevision
                    ? (currentLanguage === "en"
                        ? "Items or pricing have changed since the last Proforma INV. This will generate a new revision."
                        : "มีการเปลี่ยนแปลงรายการสินค้าหรือยอดเงิน ระบบจะออกใบ Proforma INV เวอร์ชันใหม่")
                    : (currentLanguage === "en"
                        ? "Please verify all items and amounts before generating the Proforma INV."
                        : "กรุณาตรวจสอบรายการสินค้าและยอดเงินให้ครบถ้วนก่อนกดยืนยันออกใบรับเงินชั่วคราว (Proforma INV)")}
                </p>
              </div>
            </div>
          </DialogHeader>

          {posProformaConfirmModal && (
            <div className="my-3 rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">{currentLanguage === "en" ? "Proforma No." : "เลขที่ใบ Proforma INV"}</span>
                <span className="font-mono font-bold text-sky-600">
                  {posProformaConfirmModal.proformaNumber}
                  {posProformaConfirmModal.targetRevision > 0 ? `-R${posProformaConfirmModal.targetRevision}` : ""}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">{currentLanguage === "en" ? "Laundry Items" : "จำนวนรายการสินค้า"}</span>
                <span className="font-semibold text-slate-800">
                  {posProformaConfirmModal.itemCount} {currentLanguage === "en" ? "items" : "รายการ"}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1.5 border-t border-slate-200">
                <span className="text-slate-700 font-semibold">{currentLanguage === "en" ? "Total Amount" : "ยอดรวมสุทธิ"}</span>
                <span className="text-sm font-black text-emerald-600">
                  ฿{posProformaConfirmModal.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          )}

          <DialogFooter className="bg-transparent border-t-0 p-0 m-0 flex gap-2 sm:justify-end pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPosProformaConfirmModal(null)}
              className="flex-1 sm:flex-none rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold h-9 cursor-pointer"
            >
              {currentLanguage === "en" ? "Cancel / Review Again" : "ยกเลิก / กลับไปตรวจสอบ"}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setPosProformaConfirmModal(null);

                const isDeliveryCheck = Boolean(deliveryServiceType);
                const cartHash = computeCartHash({
                  items: cart.map(it => ({ id: it.id, name: it.name, quantity: it.quantity, price: it.price })),
                  serviceSpeed,
                  fee: isDeliveryCheck ? (parseFloat(localDeliveryPrice) || 0) : 0,
                  discountPercent,
                  promoCode: appliedPromo?.code || promoCodeInput.trim() || null,
                  promoDiscount: appliedPromo ? effectivePromoDiscount : 0,
                  vatType,
                  vatRate,
                });

                let targetProformaNum = proformaReceiptNumber;
                let targetRevision = proformaRevision;
                const loadedJob = loadedJobId ? jobs.find(j => j.id === loadedJobId) : null;
                let shouldPersistPosProforma = false;

                if (!targetProformaNum || targetProformaNum === "DRAFT" || targetRevision === null) {
                  if (loadedJobId) {
                    targetProformaNum = generateProformaBaseNumber(loadedJobId);
                    targetRevision = 0;
                    setProformaReceiptNumber(targetProformaNum);
                    setProformaRevision(0);
                    setLastProformaCartHash(cartHash);
                    shouldPersistPosProforma = true;
                  } else {
                    targetProformaNum = "DRAFT";
                    targetRevision = 0;
                    setProformaReceiptNumber("DRAFT");
                    setProformaRevision(0);
                    setLastProformaCartHash(cartHash);
                  }
                } else {
                  const baseHash = (loadedJob as any)?.proformaCartHash || lastProformaCartHash;
                  const isCartChanged = Boolean(baseHash ? (cartHash !== baseHash) : false);
                  if (isCartChanged) {
                    targetRevision = (proformaRevision !== null ? proformaRevision : 0) + 1;
                    setProformaRevision(targetRevision);
                    setLastProformaCartHash(cartHash);
                    shouldPersistPosProforma = true;
                  } else if (
                    loadedJobId &&
                    !loadedJob?.isShopPaid &&
                    loadedJob?.status !== "cancel" &&
                    cart.length > 0 &&
                    (!loadedJob?.items || loadedJob.items.length === 0)
                  ) {
                    shouldPersistPosProforma = true;
                  }
                }

                if (loadedJobId && shouldPersistPosProforma && loadedJob?.status !== "cancel") {
                  const posProformaPayload: Record<string, any> = {
                    proformaNumber: targetProformaNum,
                    proformaRevision: targetRevision ?? 0,
                    proformaCartHash: cartHash,
                  };
                  if (!loadedJob?.isShopPaid && cart.length > 0) {
                    posProformaPayload.items = cart.map(item => ({
                      name: item.name,
                      nameEn: item.nameEn || item.name,
                      quantity: item.quantity,
                      price: item.price,
                      category: item.category,
                      unit: item.unit || "pcs",
                      serviceId: item.id,
                    }));
                    posProformaPayload.totalAmount = total;
                    posProformaPayload.fee = isDeliveryCheck ? (parseFloat(localDeliveryPrice) || 0) : 0;
                    posProformaPayload.discount = manualAdjustment + totalDiscount;
                    posProformaPayload.discountPercent = discountPercent;
                  }
                  jobStore.updateJobDetails(loadedJobId, posProformaPayload as any).catch(() => {});
                }

                const clickTime = new Date();
                setProformaCreatedAt(clickTime);
                setIsDraftPreview(true);
                setShowReceipt(true);
              }}
              className="flex-1 sm:flex-none rounded-xl text-xs font-bold h-9 cursor-pointer bg-sky-600 hover:bg-sky-700 text-white shadow-sm"
            >
              {currentLanguage === "en" ? "Confirm Issue Proforma INV" : "ยืนยันออกใบ Proforma INV"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {renderActiveShiftDetailsDialog()}
    </div>
  );
}
