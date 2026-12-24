"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback, useSyncExternalStore } from "react";
import {
  Job,
  ShopLocation,
  jobStore,
  settingsStore,
} from "@/lib/store";
import { formatJobDisplayId } from "@/lib/utils";
import { ServiceItemVisual } from "@/components/service-item-visual";
import { useAuth } from "@/providers/auth-provider";
import { getUsers } from "@/actions/users";
import { getJobChecklistSettingAction } from "@/actions/db";
import {
  compressRiderImage,
  uploadRiderPhotoWithFallback,
} from "@/lib/rider-image-upload";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  ClipboardCheck,
  Droplets,
  Shirt,
  PackageCheck,
  AlertTriangle,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  RotateCcw,
  ArrowRight,
  Tag,
  Palette,
  Search,
  History,
  Sparkles,
  Copy,
  Check,
  ExternalLink,
  Layers,
  UserCheck,
  Play,
  Users,
  Camera,
  ImagePlus,
  X,
  Loader2,
  Printer,
} from "lucide-react";
import { toast } from "sonner";

export type ChecklistStage =
  | "checking"
  | "recheck_required"
  | "washing_verify"
  | "washing"
  | "ironing_verify"
  | "ironing"
  | "packing_verify"
  | "ready_for_delivery";

export type DepartmentStageKey = "checker" | "washing" | "ironing" | "delivery_prep";

export interface DepartmentAssignment {
  staffId?: string;
  staffName: string;
  staffEmail?: string;
  staffRole?: string;
  staffDepartment?: string;
  departmentStage: DepartmentStageKey;
  startedAt: string;
  completedAt?: string;
}

export interface StaffOperatorOption {
  id: string;
  name: string;
  email: string;
  role: string;
  department?: string | null;
}

export type GarmentTreatment = "wash_only" | "wash_iron" | "wash_iron_hang" | "iron_only" | "dry_clean";

export interface ChecklistPieceDetail {
  brand?: string;
  color?: string;
  note?: string;
  photos?: string[];
  washerChecked?: boolean;
  ironerChecked?: boolean;
  packerChecked?: boolean;
}

export interface ChecklistGarmentLine {
  id: string;
  garmentKey: string;
  name: string;
  nameTh: string;
  treatment?: GarmentTreatment;
  checkerQty: number;
  washerQty?: number | null;
  ironerQty?: number | null;
  packerQty?: number | null;
  washerChecked?: boolean;
  ironerChecked?: boolean;
  packerChecked?: boolean;
  brand?: string;
  color?: string;
  note?: string;
  photos?: string[];
  pieceDetails?: ChecklistPieceDetail[];
}

export interface ChecklistHistoryEntry {
  id: string;
  timestamp: string;
  actorName: string;
  actorRole?: string;
  department: string;
  action: string;
  totalPieces: number;
  note?: string;
}

export interface ChecklistDiscrepancyAlert {
  reportedBy: string;
  reportedAt: string;
  department: "washing" | "ironing" | "packing";
  reason: string;
  expectedTotal: number;
  countedTotal: number;
}

export interface JobLaundryChecklist {
  jobId: string;
  stage: ChecklistStage;
  requiresIroning: boolean;
  items: ChecklistGarmentLine[];
  discrepancyAlert?: ChecklistDiscrepancyAlert | null;
  activeAssignee?: DepartmentAssignment | null;
  departmentAssignees?: {
    checker?: DepartmentAssignment | null;
    washing?: DepartmentAssignment | null;
    ironing?: DepartmentAssignment | null;
    delivery_prep?: DepartmentAssignment | null;
  };
  history: ChecklistHistoryEntry[];
  updatedAt: string;
}

export function getStageDepartmentKey(stage: ChecklistStage): DepartmentStageKey {
  switch (stage) {
    case "checking":
    case "recheck_required":
      return "checker";
    case "washing_verify":
    case "washing":
      return "washing";
    case "ironing_verify":
    case "ironing":
      return "ironing";
    case "packing_verify":
    case "ready_for_delivery":
      return "delivery_prep";
  }
}

export function getDepartmentStageLabel(dept: DepartmentStageKey): {
  title: string;
  titleTh: string;
  route: string;
} {
  switch (dept) {
    case "checker":
      return {
        title: "1. Checker Dept",
        titleTh: "1. แผนกตรวจนับผ้า (Checker)",
        route: "/item-check/checker",
      };
    case "washing":
      return {
        title: "2. Washing Dept",
        titleTh: "2. แผนกซัก/อบ (Washing)",
        route: "/item-check/washing",
      };
    case "ironing":
      return {
        title: "3. Ironing Dept",
        titleTh: "3. แผนกรีดผ้า (Ironing)",
        route: "/item-check/ironing",
      };
    case "delivery_prep":
      return {
        title: "4. Checker Delivery Prep",
        titleTh: "4. Checker ตรวจนับเตรียมส่งไรเดอร์",
        route: "/item-check/delivery-prep",
      };
  }
}

/**
 * Shared hook to load active staff members and allow selecting/confirming
 * which employee is operating the current department station.
 */
export function useChecklistStaffDirectory(fallbackName?: string) {
  const { user } = useAuth();
  const [staffList, setStaffList] = useState<StaffOperatorOption[]>([]);
  const [selectedStaffId, setSelectedStaffId] = useState<string>("");

  useEffect(() => {
    let mounted = true;
    try {
      const saved = localStorage.getItem("tls_active_dept_operator_id");
      if (saved) setSelectedStaffId(saved);
    } catch {}

    getUsers()
      .then((res) => {
        if (!mounted || !res?.success || !Array.isArray(res.data)) return;
        const activeUsers: StaffOperatorOption[] = res.data
          .filter((u: any) => u.isActive !== false && u.role !== "rider")
          .map((u: any) => ({
            id: String(u.id),
            name: String(u.name || u.email?.split("@")[0] || "Staff"),
            email: String(u.email || ""),
            role: String(u.role || "staff"),
            department: u.department ? String(u.department) : null,
          }));
        setStaffList(activeUsers);
      })
      .catch(() => {});

    return () => {
      mounted = false;
    };
  }, []);

  const combinedOptions = useMemo(() => {
    const map = new Map<string, StaffOperatorOption>();
    if (user?.id) {
      map.set(String(user.id), {
        id: String(user.id),
        name: String(user.name || user.email?.split("@")[0] || fallbackName || "Staff"),
        email: String(user.email || ""),
        role: String(user.role || "staff"),
        department: user.department || null,
      });
    }
    for (const s of staffList) {
      if (!map.has(s.id)) map.set(s.id, s);
    }
    return Array.from(map.values());
  }, [user, staffList, fallbackName]);

  const activeOperator: StaffOperatorOption = useMemo(() => {
    if (selectedStaffId) {
      const found = combinedOptions.find((o) => o.id === selectedStaffId);
      if (found) return found;
    }
    if (user?.id) {
      return {
        id: String(user.id),
        name: String(user.name || user.email?.split("@")[0] || fallbackName || "Staff"),
        email: String(user.email || ""),
        role: String(user.role || "staff"),
        department: user.department || null,
      };
    }
    return (
      combinedOptions[0] || {
        id: "staff_default",
        name: fallbackName || "Staff",
        email: "",
        role: "staff",
        department: null,
      }
    );
  }, [selectedStaffId, combinedOptions, user, fallbackName]);

  const selectOperator = (staffId: string) => {
    setSelectedStaffId(staffId);
    try {
      localStorage.setItem("tls_active_dept_operator_id", staffId);
    } catch {}
  };

  return {
    staffOptions: combinedOptions,
    activeOperator,
    selectOperator,
  };
}

/**
 * Helper to claim/start an order in its current department with the employee's user details.
 */
export async function claimAndStartChecklistOrder(
  job: Job,
  settings: Record<string, string>,
  operator: StaffOperatorOption,
  forcedDeptKey?: DepartmentStageKey
): Promise<JobLaundryChecklist> {
  const key = getChecklistSettingKey(job.id);
  let effectiveSettings = settings;
  try {
    const remoteRaw = await getJobChecklistSettingAction(job.id);
    if (remoteRaw) {
      settingsStore.hydrateSettingLocal(key, remoteRaw);
      effectiveSettings = { ...settings, [key]: remoteRaw };
    }
  } catch {
    // Fall back to caller settings snapshot if network lookup fails
  }
  const existing = parseJobChecklist(job, effectiveSettings);
  const effectiveStage: ChecklistStage = resolveEffectiveChecklistStage(job, existing);
  const baseRaw = effectiveSettings[key];

  const deptKey = forcedDeptKey || getStageDepartmentKey(effectiveStage);
  const deptMeta = getDepartmentStageLabel(deptKey);
  const nowIso = new Date().toISOString();

  const assignment: DepartmentAssignment = {
    staffId: operator.id,
    staffName: operator.name,
    staffEmail: operator.email,
    staffRole: operator.role,
    staffDepartment: operator.department || deptMeta.title,
    departmentStage: deptKey,
    startedAt: nowIso,
  };

  const totalPcs = (existing?.items || []).reduce(
    (sum, it) => sum + (Number(it.checkerQty) || 0),
    0
  );

  const entry: ChecklistHistoryEntry = {
    id: `h_${Date.now()}`,
    timestamp: nowIso,
    actorName: operator.name,
    actorRole: operator.department || operator.role,
    department: deptMeta.title,
    action: `▶️ Started Process — Managed by ${operator.name}${operator.department ? ` (${operator.department})` : ` (${operator.role})`}`,
    totalPieces: totalPcs,
  };

  const payload: JobLaundryChecklist = {
    jobId: job.id,
    stage: effectiveStage,
    requiresIroning: existing ? existing.requiresIroning : detectJobRequiresIroning(job),
    items: existing?.items || [],
    discrepancyAlert: existing?.discrepancyAlert || null,
    activeAssignee: assignment,
    departmentAssignees: {
      ...(existing?.departmentAssignees || {}),
      [deptKey]: assignment,
    },
    history: [entry, ...(existing?.history || [])],
    updatedAt: nowIso,
  };

  await settingsStore.updateSetting(
    getChecklistSettingKey(job.id),
    JSON.stringify(payload),
    baseRaw !== undefined ? { baseValue: baseRaw } : undefined
  );

  return payload;
}

export interface PresetGarment {
  key: string;
  name: string;
  nameTh: string;
  visualHint: string;
  group: "tops" | "bottoms" | "innerwear" | "bedding" | "other";
}

export const PRESET_GARMENTS: PresetGarment[] = [
  { key: "polo", name: "Polo", nameTh: "เสื้อโปโล", visualHint: "POLO SHIRT", group: "tops" },
  { key: "tshirt", name: "T-Shirt", nameTh: "เสื้อยืด", visualHint: "T-SHIRT", group: "tops" },
  { key: "shirt", name: "Shirt", nameTh: "เสื้อเชิ้ต", visualHint: "SHIRT", group: "tops" },
  { key: "blouse", name: "Blouse", nameTh: "เสื้อแฟชั่นหญิง", visualHint: "BLOUSE", group: "tops" },
  { key: "jacket", name: "Jacket / Hoodie", nameTh: "เสื้อคลุม / ฮู้ด", visualHint: "JACKET", group: "tops" },
  { key: "sweater", name: "Sweater", nameTh: "เสื้อกันหนาว", visualHint: "SWEATER", group: "tops" },
  { key: "suit", name: "Suit / Blazer", nameTh: "สูท / เบลเซอร์", visualHint: "SUIT", group: "tops" },

  { key: "shorts", name: "Shorts", nameTh: "กางเกงขาสั้น", visualHint: "SHORTS", group: "bottoms" },
  { key: "trousers", name: "Trousers / Pants", nameTh: "กางเกงขายาว / สแล็ค", visualHint: "TROUSERS", group: "bottoms" },
  { key: "jeans", name: "Jeans", nameTh: "กางเกงยีนส์", visualHint: "JEANS", group: "bottoms" },
  { key: "skirt", name: "Skirt", nameTh: "กระโปรง", visualHint: "SKIRT", group: "bottoms" },
  { key: "dress", name: "Dress / Jumpsuit", nameTh: "ชุดเดรส / จั๊มสูท", visualHint: "DRESS", group: "bottoms" },

  { key: "underwear", name: "Underwear", nameTh: "กางเกงชั้นใน", visualHint: "SHORT", group: "innerwear" },
  { key: "bra", name: "Bra / Sports Bra", nameTh: "ชุดชั้นใน (บรา)", visualHint: "DRESS", group: "innerwear" },
  { key: "socks", name: "Socks", nameTh: "ถุงเท้า (คู่)", visualHint: "SOCKS", group: "innerwear" },
  { key: "socks_single", name: "1-Side Sock", nameTh: "ถุงเท้า (1 ข้าง)", visualHint: "1-SIDE SOCK", group: "innerwear" },
  { key: "pajamas", name: "Pajamas / Sleepwear", nameTh: "ชุดนอน", visualHint: "SHIRT", group: "innerwear" },
  { key: "singlet", name: "Singlet / Tank Top", nameTh: "เสื้อกล้าม / ซับใน", visualHint: "T-SHIRT", group: "innerwear" },

  { key: "towel", name: "Bath Towel", nameTh: "ผ้าเช็ดตัว", visualHint: "BATH TOWEL", group: "bedding" },
  { key: "hand_towel", name: "Hand / Face Towel", nameTh: "ผ้าเช็ดหน้า / ผม", visualHint: "TOWEL", group: "bedding" },
  { key: "bath_mat", name: "Bath Mat", nameTh: "ผ้าเช็ดเท้า", visualHint: "TOWEL", group: "bedding" },
  { key: "bedsheet", name: "Bed Sheet", nameTh: "ผ้าปูที่นอน", visualHint: "BED SHEET", group: "bedding" },
  { key: "duvet_cover", name: "Duvet Cover", nameTh: "ปลอกผ้านวม", visualHint: "BED SHEET", group: "bedding" },
  { key: "pillowcase", name: "Pillow Case", nameTh: "ปลอกหมอน", visualHint: "PILLOW", group: "bedding" },
  { key: "duvet", name: "Duvet / Blanket", nameTh: "ผ้านวม / ผ้าห่ม", visualHint: "DUVET", group: "bedding" },
  { key: "mattress_pad", name: "Mattress Topper", nameTh: "ผ้ารองที่นอน", visualHint: "BED SHEET", group: "bedding" },
  { key: "curtain", name: "Curtain / Tablecloth", nameTh: "ผ้าม่าน / ผ้าปูโต๊ะ", visualHint: "BED SHEET", group: "bedding" },

  { key: "scarf", name: "Scarf / Neck Tie", nameTh: "ผ้าพันคอ / เนคไท", visualHint: "NECK TIE", group: "other" },
  { key: "cap", name: "Cap / Hat / Bag", nameTh: "หมวก / กระเป๋าผ้า", visualHint: "BAG", group: "other" },
];

export const COLOR_SWATCHES: { label: string; labelTh: string; dotClass: string }[] = [
  { label: "White", labelTh: "ขาว", dotClass: "bg-white border border-slate-300" },
  { label: "Black", labelTh: "ดำ", dotClass: "bg-slate-900" },
  { label: "Grey", labelTh: "เทา", dotClass: "bg-slate-400" },
  { label: "Navy", labelTh: "กรมท่า", dotClass: "bg-indigo-950" },
  { label: "Blue", labelTh: "ฟ้า/น้ำเงิน", dotClass: "bg-blue-500" },
  { label: "Red", labelTh: "แดง", dotClass: "bg-rose-600" },
  { label: "Pink", labelTh: "ชมพู", dotClass: "bg-pink-400" },
  { label: "Green", labelTh: "เขียว", dotClass: "bg-emerald-500" },
  { label: "Yellow", labelTh: "เหลือง", dotClass: "bg-amber-400" },
  { label: "Beige/Brown", labelTh: "ครีม/น้ำตาล", dotClass: "bg-amber-700" },
  { label: "Purple", labelTh: "ม่วง", dotClass: "bg-purple-500" },
  { label: "Multi/Stripe", labelTh: "หลากสี/ลาย", dotClass: "bg-gradient-to-tr from-rose-500 via-amber-400 to-indigo-500" },
];

export const POPULAR_BRANDS: string[] = [
  "Uniqlo",
  "Zara",
  "H&M",
  "Nike",
  "Adidas",
  "Lacoste",
  "Polo Ralph Lauren",
  "Muji",
  "Wacoal",
  "Sabina",
  "Calvin Klein",
  "Levi's",
  "GQ",
  "Arrow",
  "CPS",
  "Jaspal",
  "Lululemon",
  "Under Armour",
];

export const TREATMENT_OPTIONS: {
  id: GarmentTreatment;
  icon: string;
  label: string;
  labelTh: string;
  badgeClass: string;
  activeBtnClass: string;
}[] = [
  {
    id: "wash_only",
    icon: "🧺",
    label: "Wash Only",
    labelTh: "ซักพับ (ไม่รีด)",
    badgeClass: "bg-sky-100 text-sky-900 border-sky-300",
    activeBtnClass: "bg-sky-600 text-white border-sky-600 shadow-xs",
  },
  {
    id: "wash_iron",
    icon: "👕",
    label: "Wash & Iron",
    labelTh: "ซักรีดพับ",
    badgeClass: "bg-indigo-100 text-indigo-900 border-indigo-300",
    activeBtnClass: "bg-indigo-600 text-white border-indigo-600 shadow-xs",
  },
  {
    id: "wash_iron_hang",
    icon: "🧥",
    label: "Wash/Iron/Hang",
    labelTh: "ซักรีดแขวน",
    badgeClass: "bg-teal-100 text-teal-900 border-teal-300",
    activeBtnClass: "bg-teal-600 text-white border-teal-600 shadow-xs",
  },
  {
    id: "iron_only",
    icon: "🔥",
    label: "Iron Only",
    labelTh: "รีดอย่างเดียว",
    badgeClass: "bg-amber-100 text-amber-900 border-amber-300",
    activeBtnClass: "bg-amber-600 text-white border-amber-600 shadow-xs",
  },
  {
    id: "dry_clean",
    icon: "✨",
    label: "Dry Clean",
    labelTh: "ซักแห้ง",
    badgeClass: "bg-purple-100 text-purple-900 border-purple-300",
    activeBtnClass: "bg-purple-600 text-white border-purple-600 shadow-xs",
  },
];

export function getTreatmentMeta(treatment?: GarmentTreatment) {
  return (
    TREATMENT_OPTIONS.find((t) => t.id === (treatment || "wash_only")) ||
    TREATMENT_OPTIONS[0]
  );
}

function classifyTextToTreatment(text: string): GarmentTreatment | null {
  const upper = text.toUpperCase();
  if (
    upper.includes("DRY CLEAN") ||
    upper.includes("DRY-CLEAN") ||
    upper.includes("DRYCLEAN") ||
    upper.includes("ซักแห้ง")
  ) {
    return "dry_clean";
  }
  if (
    upper.includes("HANGER") ||
    upper.includes("HANG") ||
    upper.includes("WASH/IRON/HANG") ||
    upper.includes("WASH_IRON_HANGER") ||
    upper.includes("แขวน")
  ) {
    return "wash_iron_hang";
  }
  if (
    upper.includes("WASH/IRON") ||
    upper.includes("WASH & IRON") ||
    upper.includes("WASH AND IRON") ||
    upper.includes("WASH_IRON") ||
    upper.includes("ซักรีด")
  ) {
    return "wash_iron";
  }
  if (
    upper.includes("IRON ONLY") ||
    upper.includes("IRON-ONLY") ||
    upper.includes("PRESS ONLY") ||
    upper.includes("รีดอย่างเดียว") ||
    ((upper.includes("IRON") || upper.includes("รีด")) &&
      !upper.includes("WASH") &&
      !upper.includes("ซัก"))
  ) {
    return "iron_only";
  }
  if (
    upper.includes("WASH/FOLD") ||
    upper.includes("WASH & FOLD") ||
    upper.includes("WASH ONLY") ||
    upper.includes("WASH_FOLD") ||
    upper.includes("ซักพับ") ||
    upper.includes("ซักอบ")
  ) {
    return "wash_only";
  }
  return null;
}

/**
 * Smartly identifies all service treatments keyed into the order
 * from job.items, job.itemsJson, job.laundryTypes, and job.serviceType.
 */
export function detectOrderTreatments(job?: Job | null): GarmentTreatment[] {
  if (!job) return [];
  const found: GarmentTreatment[] = [];
  const add = (t: GarmentTreatment | null) => {
    if (t && !found.includes(t)) found.push(t);
  };

  // 1. Check invoice / order items (including itemsJson fallback)
  let orderItems = Array.isArray(job.items) ? job.items : [];
  if (orderItems.length === 0 && job.itemsJson) {
    try {
      const parsed = JSON.parse(job.itemsJson);
      if (Array.isArray(parsed)) orderItems = parsed;
    } catch {}
  }
  for (const it of orderItems) {
    const label = `${it.name || ""} ${it.nameEn || ""}`.trim();
    if (!label || label.toUpperCase().includes("DELIVERY") || label.toUpperCase().includes("PICKUP")) {
      continue;
    }
    add(classifyTextToTreatment(label));
  }

  // 2. Check job.laundryTypes tags
  if (Array.isArray(job.laundryTypes)) {
    for (const lt of job.laundryTypes) {
      add(classifyTextToTreatment(String(lt || "")));
    }
  }

  // 3. Check job.serviceType
  if (job.serviceType === "wash_iron_hanger") {
    add("wash_iron_hang");
  } else if (job.serviceType === "wash_iron_fold") {
    add("wash_iron");
  } else if (job.serviceType === "wash_fold") {
    add("wash_only");
  }

  return found;
}

export function detectDefaultTreatment(job?: Job | null): GarmentTreatment {
  const detected = detectOrderTreatments(job);
  if (detected.length > 0) return detected[0];
  return "wash_only";
}

export function detectJobRequiresIroning(job?: Job | null): boolean {
  if (!job) return false;
  if (job.serviceType === "wash_iron_fold" || job.serviceType === "wash_iron_hanger") {
    return true;
  }
  if (Array.isArray(job.laundryTypes)) {
    const joined = job.laundryTypes.join(" ").toUpperCase();
    if (joined.includes("IRON") || joined.includes("HANGER") || joined.includes("DRY")) {
      return true;
    }
  }
  if (Array.isArray(job.items)) {
    for (const it of job.items) {
      const n = `${it.name || ""} ${it.nameEn || ""}`.toUpperCase();
      if (n.includes("IRON") || n.includes("HANGER") || n.includes("DRY CLEAN")) {
        return true;
      }
    }
  }
  return false;
}

export const CUSTOM_GARMENTS_SETTING_KEY = "checklist_custom_garments";
export const CUSTOM_BRANDS_SETTING_KEY = "checklist_custom_brands";

export function parseCustomGarments(
  settings: Record<string, string> | null | undefined
): PresetGarment[] {
  if (!settings) return [];
  const raw = settings[CUSTOM_GARMENTS_SETTING_KEY];
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (g: any) => g && typeof g.key === "string" && typeof g.name === "string"
    );
  } catch {
    return [];
  }
}

export function parseCustomBrands(
  settings: Record<string, string> | null | undefined
): string[] {
  if (!settings) return [];
  const raw = settings[CUSTOM_BRANDS_SETTING_KEY];
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((b: any) => String(b || "").trim())
      .filter((b: string) => b.length > 0);
  } catch {
    return [];
  }
}

export function getChecklistSettingKey(jobId: string): string {
  return `job_checklist:${jobId}`;
}

export function resolveEffectiveChecklistStage(
  job: Job | null | undefined,
  checklist: JobLaundryChecklist | null | undefined
): ChecklistStage {
  if (
    checklist &&
    ((Array.isArray(checklist.items) && checklist.items.length > 0) ||
      checklist.stage === "checking" ||
      checklist.stage === "recheck_required")
  ) {
    return checklist.stage;
  }
  return "checking";
}

export function stripBlobPhotosFromChecklist(
  payload: JobLaundryChecklist
): JobLaundryChecklist {
  return {
    ...payload,
    items: (payload.items || []).map((it) => ({
      ...it,
      ...(Array.isArray(it.photos)
        ? { photos: it.photos.filter((u) => typeof u === "string" && !u.startsWith("blob:")) }
        : {}),
      ...(Array.isArray(it.pieceDetails)
        ? {
            pieceDetails: it.pieceDetails.map((p) =>
              Array.isArray(p.photos)
                ? { ...p, photos: p.photos.filter((u) => typeof u === "string" && !u.startsWith("blob:")) }
                : p
            ),
          }
        : {}),
    })),
  };
}

export function parseJobChecklist(
  job: Job | null | undefined,
  settings: Record<string, string> | null | undefined
): JobLaundryChecklist | null {
  if (!job?.id || !settings) return null;
  const raw = settings[getChecklistSettingKey(job.id)];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      jobId: job.id,
      stage: parsed.stage || "checking",
      requiresIroning:
        typeof parsed.requiresIroning === "boolean"
          ? parsed.requiresIroning
          : detectJobRequiresIroning(job),
      items: Array.isArray(parsed.items) ? parsed.items : [],
      discrepancyAlert: parsed.discrepancyAlert || null,
      activeAssignee: parsed.activeAssignee || null,
      departmentAssignees: parsed.departmentAssignees || undefined,
      history: Array.isArray(parsed.history) ? parsed.history : [],
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function mergeRemoteChecklistIntoDraft(
  localDraft: JobLaundryChecklist,
  remoteChecklist: JobLaundryChecklist,
  deletedItemIds: Set<string>
): { merged: JobLaundryChecklist; changed: boolean } {
  const localIds = new Set(localDraft.items.map((it) => it.id));
  const missingRemoteItems = (remoteChecklist.items || []).filter(
    (it) => it?.id && !localIds.has(it.id) && !deletedItemIds.has(it.id)
  );

  const localHistory = Array.isArray(localDraft.history) ? localDraft.history : [];
  const remoteHistory = Array.isArray(remoteChecklist.history) ? remoteChecklist.history : [];
  const histMap = new Map<string, ChecklistHistoryEntry>();
  for (const h of [...localHistory, ...remoteHistory]) {
    if (h && h.id && !histMap.has(String(h.id))) {
      histMap.set(String(h.id), h);
    }
  }
  const mergedHistory = Array.from(histMap.values()).sort((a, b) =>
    String(b?.timestamp || "").localeCompare(String(a?.timestamp || ""))
  );

  const localAssignees = localDraft.departmentAssignees || {};
  const remoteAssignees = remoteChecklist.departmentAssignees || {};
  const gainedAssigneeKey = Object.keys(remoteAssignees).some(
    (k) => !Object.prototype.hasOwnProperty.call(localAssignees, k) && Boolean((remoteAssignees as any)[k])
  );
  const mergedAssignees =
    Object.keys(remoteAssignees).length > 0 || Object.keys(localAssignees).length > 0
      ? { ...remoteAssignees, ...localAssignees }
      : undefined;

  const mergedActiveAssignee = localDraft.activeAssignee || remoteChecklist.activeAssignee || null;
  const gainedActiveAssignee = !localDraft.activeAssignee && Boolean(remoteChecklist.activeAssignee);

  if (
    missingRemoteItems.length === 0 &&
    mergedHistory.length === localHistory.length &&
    !gainedAssigneeKey &&
    !gainedActiveAssignee
  ) {
    return { merged: localDraft, changed: false };
  }

  return {
    merged: {
      ...localDraft,
      items:
        missingRemoteItems.length > 0
          ? [...localDraft.items, ...missingRemoteItems]
          : localDraft.items,
      requiresIroning:
        localDraft.requiresIroning ||
        missingRemoteItems.some(
          (it) =>
            it.treatment === "wash_iron" ||
            it.treatment === "wash_iron_hang" ||
            it.treatment === "iron_only" ||
            it.treatment === "dry_clean"
        ),
      history: mergedHistory,
      departmentAssignees: mergedAssignees,
      activeAssignee: mergedActiveAssignee,
    },
    changed: true,
  };
}

export function getStageMeta(stage: ChecklistStage): {
  label: string;
  labelTh: string;
  badgeClass: string;
  stepIndex: number;
} {
  switch (stage) {
    case "recheck_required":
      return {
        label: "Recheck Required!",
        labelTh: "ส่งกลับให้นับใหม่!",
        badgeClass: "bg-rose-600 text-white border-rose-700 animate-pulse",
        stepIndex: 0,
      };
    case "checking":
      return {
        label: "1. Checker Counting",
        labelTh: "1. จุดตรวจนับผ้า (Checker)",
        badgeClass: "bg-amber-100 text-amber-900 border-amber-300",
        stepIndex: 0,
      };
    case "washing_verify":
      return {
        label: "2. Washing Counter-Check",
        labelTh: "2. แผนกซักตรวจนับซ้ำ",
        badgeClass: "bg-sky-100 text-sky-900 border-sky-300",
        stepIndex: 1,
      };
    case "washing":
      return {
        label: "2. Washing in Progress",
        labelTh: "2. กำลังซัก/อบ",
        badgeClass: "bg-blue-600 text-white border-blue-700",
        stepIndex: 1,
      };
    case "ironing_verify":
      return {
        label: "3. Ironing Counter-Check",
        labelTh: "3. แผนกรีดตรวจนับซ้ำ",
        badgeClass: "bg-violet-100 text-violet-900 border-violet-300",
        stepIndex: 2,
      };
    case "ironing":
      return {
        label: "3. Ironing in Progress",
        labelTh: "3. กำลังรีดผ้า",
        badgeClass: "bg-indigo-600 text-white border-indigo-700",
        stepIndex: 2,
      };
    case "packing_verify":
      return {
        label: "4. Back to Checker (Delivery Prep)",
        labelTh: "4. ส่งกลับ Checker (ตรวจนับเตรียมส่ง)",
        badgeClass: "bg-teal-100 text-teal-900 border-teal-300",
        stepIndex: 3,
      };
    case "ready_for_delivery":
      return {
        label: "Ready for Delivery Rider",
        labelTh: "Checker เตรียมพร้อมส่งไรเดอร์",
        badgeClass: "bg-emerald-600 text-white border-emerald-700",
        stepIndex: 4,
      };
  }
}

export interface LaundryChecklistWorkspaceProps {
  job: Job | null;
  actorName?: string;
  onSubStatusChange?: (newSubStatus: "billing" | "wash" | "dry" | "iron" | "ready") => void;
  isStandalonePage?: boolean;
  onBackToQueue?: () => void;
  flushRef?: React.MutableRefObject<(() => Promise<void>) | null>;
}

export function LaundryChecklistWorkspace({
  job,
  actorName = "Staff",
  onSubStatusChange,
  isStandalonePage = false,
  onBackToQueue,
  flushRef,
}: LaundryChecklistWorkspaceProps) {
  const settings = useSyncExternalStore(
    settingsStore.subscribe,
    settingsStore.getSnapshot,
    settingsStore.getSnapshot
  );

  const { staffOptions, activeOperator, selectOperator } = useChecklistStaffDirectory(actorName);
  const currentActorName = activeOperator.name || actorName;
  const currentActorRole = activeOperator.department || activeOperator.role || "Staff";

  const checklistSettingKey = job?.id ? getChecklistSettingKey(job.id) : "";
  const rawSavedChecklistStr = checklistSettingKey
    ? (settings[checklistSettingKey] ?? null)
    : null;

  const savedChecklist = useMemo(
    () =>
      job && rawSavedChecklistStr
        ? parseJobChecklist(job, { [checklistSettingKey]: rawSavedChecklistStr })
        : null,
    [job?.id, checklistSettingKey, rawSavedChecklistStr]
  );

  const customGarments = useMemo(() => parseCustomGarments(settings), [settings]);
  const allPresetGarments = useMemo(() => {
    const seen = new Set(PRESET_GARMENTS.map((g) => g.name.toLowerCase()));
    const extras = customGarments.filter((g) => !seen.has(g.name.toLowerCase()));
    return [...PRESET_GARMENTS, ...extras];
  }, [customGarments]);

  const customBrands = useMemo(() => parseCustomBrands(settings), [settings]);
  const allBrands = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of POPULAR_BRANDS) map.set(b.toLowerCase(), b);
    for (const b of customBrands) {
      if (!map.has(b.toLowerCase())) map.set(b.toLowerCase(), b);
    }
    return Array.from(map.values());
  }, [customBrands]);

  const [draftChecklist, setDraftChecklist] = useState<JobLaundryChecklist | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const draftRef = useRef<JobLaundryChecklist | null>(null);
  draftRef.current = draftChecklist;
  const onSubStatusChangeRef = useRef(onSubStatusChange);
  onSubStatusChangeRef.current = onSubStatusChange;
  const saveStatusRef = useRef(saveStatus);
  saveStatusRef.current = saveStatus;
  const ensureBrandsSavedInDbRef = useRef<
    ((rawBrands: (string | undefined)[], showToast?: boolean) => Promise<void>) | null
  >(null);
  const deletedItemIdsRef = useRef<Set<string>>(new Set());
  const isDirtyRef = useRef(false);
  const localEditSeqRef = useRef(0);
  const lastSyncedRawRef = useRef<string | null>(null);
  const loadedJobIdRef = useRef<string | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);

  const [activeTreatment, setActiveTreatment] = useState<GarmentTreatment>(() =>
    detectDefaultTreatment(job)
  );
  const [selectedGroup, setSelectedGroup] = useState<"all" | "tops" | "bottoms" | "innerwear" | "bedding" | "other">("all");
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [activePieceIndex, setActivePieceIndex] = useState<number>(0);
  const [customItemName, setCustomItemName] = useState("");
  const [discrepancyReason, setDiscrepancyReason] = useState("");
  const [showDiscrepancyBox, setShowDiscrepancyBox] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [onlyUnchecked, setOnlyUnchecked] = useState(false);
  const [uploadingPhotoKey, setUploadingPhotoKey] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    title: string;
    note?: string;
  } | null>(null);

  // Intercept Escape key in capture phase so ESC closes only the photo lightbox, not the whole dialog
  useEffect(() => {
    if (!previewPhoto) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setPreviewPhoto(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [previewPhoto]);

  const runSaveChecklist = useCallback(
    (
      targetJobId: string,
      candidate: JobLaundryChecklist,
      options?: {
        syncJobSubStatus?: "billing" | "wash" | "dry" | "iron" | "ready";
        toastMsg?: string;
        explicitBaseRaw?: string | null;
        isBackground?: boolean;
      }
    ): Promise<boolean> => {
      const seqAtSave = localEditSeqRef.current;
      const key = getChecklistSettingKey(targetJobId);

      const executeWrite = async (): Promise<boolean> => {
        const baseRaw =
          options?.explicitBaseRaw !== undefined
            ? options.explicitBaseRaw
            : loadedJobIdRef.current === targetJobId
            ? lastSyncedRawRef.current
            : undefined;

        // Build payload inside the queued write so save #2 always sees server-merged items from save #1
        let effectiveCandidate =
          options?.isBackground && loadedJobIdRef.current === targetJobId && draftRef.current
            ? draftRef.current
            : candidate;

        if (loadedJobIdRef.current === targetJobId && baseRaw) {
          const baseParsed = parseJobChecklist(
            { id: targetJobId } as Job,
            { [key]: baseRaw }
          );
          if (baseParsed) {
            if (baseParsed.stage === effectiveCandidate.stage) {
              const { merged, changed } = mergeRemoteChecklistIntoDraft(
                effectiveCandidate,
                baseParsed,
                deletedItemIdsRef.current
              );
              if (changed) {
                effectiveCandidate = merged;
                draftRef.current = merged;
                setDraftChecklist(merged);
              }
            } else if (
              (baseParsed.stage === "checking" || baseParsed.stage === "recheck_required") &&
              (effectiveCandidate.stage === "washing_verify" ||
                effectiveCandidate.stage === "ironing_verify")
            ) {
              const localIds = new Set(effectiveCandidate.items.map((it) => it.id));
              const extraBaseItems = (baseParsed.items || [])
                .filter(
                  (it) =>
                    it?.id &&
                    !localIds.has(it.id) &&
                    !deletedItemIdsRef.current.has(it.id)
                )
                .map((it) => ({
                  ...it,
                  washerQty: it.washerQty ?? it.checkerQty,
                  ...(effectiveCandidate.stage === "ironing_verify"
                    ? { ironerQty: it.ironerQty ?? it.checkerQty }
                    : {}),
                }));
              if (extraBaseItems.length > 0) {
                effectiveCandidate = {
                  ...effectiveCandidate,
                  items: [...effectiveCandidate.items, ...extraBaseItems],
                };
                draftRef.current = effectiveCandidate;
                setDraftChecklist(effectiveCandidate);
              }
            }
          }
        }

        const clean = stripBlobPhotosFromChecklist(effectiveCandidate);
        const payload: JobLaundryChecklist = {
          ...clean,
          updatedAt: new Date().toISOString(),
        };
        const serialized = JSON.stringify(payload);
        const seqUsedForSave =
          options?.isBackground && loadedJobIdRef.current === targetJobId
            ? localEditSeqRef.current
            : seqAtSave;

        if (loadedJobIdRef.current === targetJobId) {
          setSaveStatus("saving");
          if (!options?.isBackground) setIsSaving(true);
        }
        try {
          await settingsStore.updateSetting(
            key,
            serialized,
            baseRaw !== null && baseRaw !== undefined ? { baseValue: baseRaw } : undefined
          );
          const latestStoreRaw = settingsStore.getSnapshot()[key] ?? serialized;
          const mergedParsed = parseJobChecklist(
            { id: targetJobId } as Job,
            { [key]: latestStoreRaw }
          );
          if (loadedJobIdRef.current === targetJobId) {
            lastSyncedRawRef.current = latestStoreRaw;
            if (mergedParsed) {
              const serverIds = new Set(mergedParsed.items.map((it) => it.id));
              for (const deletedId of Array.from(deletedItemIdsRef.current)) {
                if (!serverIds.has(deletedId)) {
                  deletedItemIdsRef.current.delete(deletedId);
                }
              }
            }
            if (localEditSeqRef.current === seqUsedForSave) {
              isDirtyRef.current = false;
              setSaveStatus("saved");
              if (latestStoreRaw !== serialized && mergedParsed) {
                draftRef.current = mergedParsed;
                setDraftChecklist(mergedParsed);
              }
            } else if (mergedParsed && draftRef.current) {
              const { merged, changed } = mergeRemoteChecklistIntoDraft(
                draftRef.current,
                mergedParsed,
                deletedItemIdsRef.current
              );
              if (changed) {
                draftRef.current = merged;
                setDraftChecklist(merged);
              }
            }
          }
          // Only persist custom brands on explicit save/handoff actions (not mid-typing background auto-saves)
          if (!options?.isBackground) {
            const allEnteredBrands: (string | undefined)[] = [];
            for (const it of payload.items) {
              allEnteredBrands.push(it.brand);
              if (Array.isArray(it.pieceDetails)) {
                for (const p of it.pieceDetails) allEnteredBrands.push(p?.brand);
              }
            }
            if (allEnteredBrands.some((b) => b && b.trim())) {
              await ensureBrandsSavedInDbRef.current?.(allEnteredBrands, false);
            }
          }
          if (options?.syncJobSubStatus) {
            onSubStatusChangeRef.current?.(options.syncJobSubStatus);
            try {
              await jobStore.updateJob(targetJobId, { subStatus: options.syncJobSubStatus });
            } catch (subErr: any) {
              toast.warning(
                subErr?.message ||
                  "Checklist saved, but updating order status failed — please update status manually."
              );
            }
          }
          if (options?.toastMsg) toast.success(options.toastMsg);
          return true;
        } catch (err: any) {
          if (loadedJobIdRef.current === targetJobId) {
            setSaveStatus("error");
          }
          const msg = err?.message || "Failed to save checklist";
          toast.error(msg.startsWith("CONFLICT:") ? msg.replace(/^CONFLICT:\s*/, "") : msg);
          if (msg.startsWith("CONFLICT:")) {
            void getJobChecklistSettingAction(targetJobId)
              .then((remoteVal) => {
                if (!remoteVal) return;
                settingsStore.hydrateSettingLocal(key, remoteVal);
                if (
                  loadedJobIdRef.current === targetJobId &&
                  localEditSeqRef.current === seqUsedForSave
                ) {
                  const parsedRemote = parseJobChecklist(
                    { id: targetJobId } as Job,
                    { [key]: remoteVal }
                  );
                  if (parsedRemote) {
                    lastSyncedRawRef.current = remoteVal;
                    isDirtyRef.current = false;
                    draftRef.current = parsedRemote;
                    setDraftChecklist(parsedRemote);
                    setSaveStatus("saved");
                  }
                }
              })
              .catch(() => {});
          }
          return false;
        } finally {
          if (loadedJobIdRef.current === targetJobId && !options?.isBackground) {
            setIsSaving(false);
          }
        }
      };

      const prev = inFlightSaveRef.current || Promise.resolve(true);
      const nextPromise = prev.catch(() => true).then(() => executeWrite());
      inFlightSaveRef.current = nextPromise;
      return nextPromise;
    },
    []
  );

  const flushAutoSaveNow = useCallback(async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const targetJobId = loadedJobIdRef.current;
    const currentDraft = draftRef.current;
    if (
      targetJobId &&
      isDirtyRef.current &&
      currentDraft &&
      (currentDraft.items.length > 0 || lastSyncedRawRef.current !== null)
    ) {
      await runSaveChecklist(targetJobId, currentDraft, { isBackground: true });
    }
  }, [runSaveChecklist]);

  useEffect(() => {
    if (flushRef) {
      flushRef.current = flushAutoSaveNow;
    }
    return () => {
      if (flushRef) {
        flushRef.current = null;
      }
    };
  }, [flushRef, flushAutoSaveNow]);

  // Flush unsaved changes on unmount so closing the view never drops edits
  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      const targetJobId = loadedJobIdRef.current;
      const currentDraft = draftRef.current;
      if (
        targetJobId &&
        isDirtyRef.current &&
        currentDraft &&
        (currentDraft.items.length > 0 || lastSyncedRawRef.current !== null)
      ) {
        void runSaveChecklist(targetJobId, currentDraft, {
          explicitBaseRaw: lastSyncedRawRef.current,
          isBackground: true,
        });
      }
    };
  }, [runSaveChecklist]);

  // Warn before reloading/closing the tab when checklist edits are unsaved, saving, or failed
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (
        isDirtyRef.current ||
        saveStatusRef.current === "saving" ||
        saveStatusRef.current === "error"
      ) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  // Sync draft state when opening, switching jobs, or receiving external real-time updates (never overwrite unsaved local edits!)
  React.useEffect(() => {
    if (!job) {
      if (loadedJobIdRef.current && isDirtyRef.current && draftRef.current) {
        const prevId = loadedJobIdRef.current;
        const prevDraft = draftRef.current;
        const prevBase = lastSyncedRawRef.current;
        if (prevDraft.items.length > 0 || prevBase !== null) {
          void runSaveChecklist(prevId, prevDraft, {
            explicitBaseRaw: prevBase,
            isBackground: true,
          });
        }
      }
      loadedJobIdRef.current = null;
      isDirtyRef.current = false;
      deletedItemIdsRef.current.clear();
      lastSyncedRawRef.current = null;
      setDraftChecklist(null);
      setSaveStatus("idle");
      return;
    }

    const isSwitchingJob = loadedJobIdRef.current !== job.id;
    if (isSwitchingJob) {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (loadedJobIdRef.current && isDirtyRef.current && draftRef.current) {
        const prevId = loadedJobIdRef.current;
        const prevDraft = draftRef.current;
        const prevBase = lastSyncedRawRef.current;
        if (prevDraft.items.length > 0 || prevBase !== null) {
          void runSaveChecklist(prevId, prevDraft, {
            explicitBaseRaw: prevBase,
            isBackground: true,
          });
        }
      }

      loadedJobIdRef.current = job.id;
      isDirtyRef.current = false;
      deletedItemIdsRef.current.clear();
      localEditSeqRef.current = 0;
      lastSyncedRawRef.current = rawSavedChecklistStr;
      setSaveStatus(rawSavedChecklistStr ? "saved" : "idle");
      setActiveTreatment(detectDefaultTreatment(job));
      setDraftChecklist(
        savedChecklist || {
          jobId: job.id,
          stage: "checking",
          requiresIroning: detectJobRequiresIroning(job),
          items: [],
          discrepancyAlert: null,
          history: [],
          updatedAt: new Date().toISOString(),
        }
      );
      setShowDiscrepancyBox(false);
      setDiscrepancyReason("");
      setOnlyUnchecked(false);

      // Always fetch the latest authoritative checklist from DB when opening/switching orders
      const fetchingForJobId = job.id;
      const fetchingKey = getChecklistSettingKey(fetchingForJobId);
      void getJobChecklistSettingAction(fetchingForJobId)
        .then((remoteVal) => {
          if (!remoteVal || loadedJobIdRef.current !== fetchingForJobId) return;
          const currentLocal = settingsStore.getSnapshot()[fetchingKey];
          if (remoteVal === currentLocal) return;
          let remoteMs = 0;
          let localMs = 0;
          try {
            const rp = JSON.parse(remoteVal);
            const rt = rp?.updatedAt ? Date.parse(rp.updatedAt) : 0;
            remoteMs = isNaN(rt) ? 0 : rt;
          } catch {}
          if (currentLocal) {
            try {
              const lp = JSON.parse(currentLocal);
              const lt = lp?.updatedAt ? Date.parse(lp.updatedAt) : 0;
              localMs = isNaN(lt) ? 0 : lt;
            } catch {}
          }
          if (!currentLocal || remoteMs >= localMs) {
            settingsStore.hydrateSettingLocal(fetchingKey, remoteVal);
          }
        })
        .catch(() => {});
      return;
    }

    // Same job: check if DB snapshot changed externally via real-time sync
    if (rawSavedChecklistStr !== lastSyncedRawRef.current) {
      if (!isDirtyRef.current) {
        lastSyncedRawRef.current = rawSavedChecklistStr;
        if (savedChecklist) {
          setDraftChecklist(savedChecklist);
          setSaveStatus("saved");
        }
      } else if (savedChecklist && draftRef.current) {
        if (savedChecklist.stage !== draftRef.current.stage) {
          const remoteActor = savedChecklist.history?.[0]?.actorName || "Another staff member";
          toast.info(
            `${remoteActor} updated checklist stage to "${getStageMeta(savedChecklist.stage).labelTh}" while you have unsaved edits.`
          );
        } else {
          const { merged, changed } = mergeRemoteChecklistIntoDraft(
            draftRef.current,
            savedChecklist,
            deletedItemIdsRef.current
          );
          if (changed) {
            draftRef.current = merged;
            setDraftChecklist(merged);
          }
        }
      }
    }
  }, [job?.id, rawSavedChecklistStr, savedChecklist, runSaveChecklist]);

  if (!job || !draftChecklist) return null;

  const orderedTreatments = detectOrderTreatments(job);
  const defaultJobTreatment = orderedTreatments[0] || "wash_only";

  const totalCheckerPieces = draftChecklist.items.reduce(
    (sum, it) => sum + (Number(it.checkerQty) || 0),
    0
  );

  const treatmentSummary = draftChecklist.items.reduce(
    (acc, it) => {
      const t: GarmentTreatment = it.treatment || defaultJobTreatment;
      const qty = Number(it.checkerQty) || 0;
      acc[t] = (acc[t] || 0) + qty;
      return acc;
    },
    { wash_only: 0, wash_iron: 0, wash_iron_hang: 0, iron_only: 0, dry_clean: 0 } as Record<
      GarmentTreatment,
      number
    >
  );

  const ironOrDryCleanPieces =
    treatmentSummary.wash_iron +
    treatmentSummary.wash_iron_hang +
    treatmentSummary.iron_only +
    treatmentSummary.dry_clean;
  const anyNeedsIroning = ironOrDryCleanPieces > 0 || draftChecklist.requiresIroning;
  const allAreIronOnly =
    totalCheckerPieces > 0 && treatmentSummary.iron_only === totalCheckerPieces;

  const isCheckerEditable =
    draftChecklist.stage === "checking" ||
    draftChecklist.stage === "recheck_required" ||
    draftChecklist.items.length === 0;

  const activeVerifyRole: "washer" | "ironer" | "packer" | null =
    draftChecklist.stage === "washing_verify"
      ? "washer"
      : draftChecklist.stage === "ironing_verify"
      ? "ironer"
      : draftChecklist.stage === "packing_verify"
      ? "packer"
      : null;

  const activeCheckDept: "washer" | "ironer" | "packer" | null =
    draftChecklist.stage === "washing_verify" || draftChecklist.stage === "washing"
      ? "washer"
      : draftChecklist.stage === "ironing_verify" || draftChecklist.stage === "ironing"
      ? "ironer"
      : draftChecklist.stage === "packing_verify"
      ? "packer"
      : null;

  const getPieceDetailsForRow = (row: ChecklistGarmentLine): ChecklistPieceDetail[] => {
    const qty = Math.max(1, Number(row.checkerQty) || 1);
    const base = Array.isArray(row.pieceDetails) ? row.pieceDetails : [];
    return Array.from({ length: qty }, (_, idx) => {
      const existing = base[idx];
      if (existing) return existing;
      if (idx === 0 && (row.brand || row.color || row.note || (row.photos && row.photos.length > 0))) {
        return { brand: row.brand, color: row.color, note: row.note, photos: row.photos };
      }
      return {};
    });
  };

  const isPieceCheckedForDept = (
    piece: ChecklistPieceDetail,
    row: ChecklistGarmentLine,
    dept: "washer" | "ironer" | "packer" | null
  ): boolean => {
    if (dept === "washer") {
      return typeof piece.washerChecked === "boolean"
        ? piece.washerChecked
        : Boolean(row.washerChecked);
    }
    if (dept === "ironer") {
      return typeof piece.ironerChecked === "boolean"
        ? piece.ironerChecked
        : Boolean(row.ironerChecked);
    }
    if (dept === "packer") {
      return typeof piece.packerChecked === "boolean"
        ? piece.packerChecked
        : Boolean(row.packerChecked);
    }
    return false;
  };

  const isRowCheckedForDept = (
    row: ChecklistGarmentLine,
    dept: "washer" | "ironer" | "packer" | null
  ): boolean => {
    if (!dept) return false;
    const pieces = getPieceDetailsForRow(row);
    return pieces.length > 0 && pieces.every((p) => isPieceCheckedForDept(p, row, dept));
  };

  const checkedPiecesCount = activeCheckDept
    ? draftChecklist.items.reduce((sum, it) => {
        const pieces = getPieceDetailsForRow(it);
        return sum + pieces.filter((p) => isPieceCheckedForDept(p, it, activeCheckDept)).length;
      }, 0)
    : 0;
  const allPiecesChecked =
    activeCheckDept !== null &&
    totalCheckerPieces > 0 &&
    checkedPiecesCount === totalCheckerPieces;

  const totalVerifiedPieces = draftChecklist.items.reduce((sum, it) => {
    if (activeVerifyRole === "washer") return sum + (Number(it.washerQty ?? it.checkerQty) || 0);
    if (activeVerifyRole === "ironer") return sum + (Number(it.ironerQty ?? it.checkerQty) || 0);
    if (activeVerifyRole === "packer") return sum + (Number(it.packerQty ?? it.checkerQty) || 0);
    return sum + (Number(it.checkerQty) || 0);
  }, 0);

  const hasCountMismatch =
    activeVerifyRole !== null &&
    draftChecklist.items.some((it) => {
      const target =
        activeVerifyRole === "washer"
          ? it.washerQty ?? it.checkerQty
          : activeVerifyRole === "ironer"
          ? it.ironerQty ?? it.checkerQty
          : it.packerQty ?? it.checkerQty;
      return target !== it.checkerQty;
    });

  /**
   * Check whether any brand(s) exist in POPULAR_BRANDS or DB customBrands;
   * if missing, persist them into settingsStore (DB) automatically.
   */
  const ensureBrandsSavedInDb = async (rawBrands: (string | undefined)[], showToast = true) => {
    const latestCustomBrands = parseCustomBrands(settingsStore.getSnapshot());
    const existingLower = new Set(
      [...POPULAR_BRANDS, ...latestCustomBrands].map((b) => b.toLowerCase())
    );
    const toAdd: string[] = [];
    for (const raw of rawBrands) {
      const cleaned = String(raw || "").trim();
      if (cleaned.length < 2) continue;
      const lower = cleaned.toLowerCase();
      if (!existingLower.has(lower)) {
        existingLower.add(lower);
        toAdd.push(cleaned);
      }
    }
    if (toAdd.length === 0) return;
    const nextCustomBrands = [...latestCustomBrands, ...toAdd];
    try {
      await settingsStore.updateSetting(
        CUSTOM_BRANDS_SETTING_KEY,
        JSON.stringify(nextCustomBrands)
      );
      if (showToast) {
        toast.success(
          toAdd.length === 1
            ? `New brand "${toAdd[0]}" saved to database`
            : `Saved ${toAdd.length} new brands to database`
        );
      }
    } catch {
      // Non-blocking
    }
  };
  ensureBrandsSavedInDbRef.current = ensureBrandsSavedInDb;

  const scheduleAutoSave = (nextPayload: JobLaundryChecklist) => {
    if (!job?.id) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    const targetId = job.id;
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      const latest = draftRef.current || nextPayload;
      if (loadedJobIdRef.current === targetId && isDirtyRef.current) {
        void runSaveChecklist(targetId, latest, { isBackground: true });
      }
    }, 700);
  };

  const mutateDraft = (
    updater: (prev: JobLaundryChecklist) => JobLaundryChecklist,
    saveMode: "debounced" | "immediate" | "none" = "debounced"
  ) => {
    const prev = draftRef.current;
    if (!prev || !job?.id) return;
    const next = updater(prev);
    if (next === prev) return;
    draftRef.current = next;
    isDirtyRef.current = true;
    localEditSeqRef.current += 1;
    setDraftChecklist(next);
    if (saveMode === "immediate") {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      void runSaveChecklist(job.id, next, { isBackground: true });
    } else if (saveMode === "debounced") {
      scheduleAutoSave(next);
    }
  };

  const persistChecklist = async (
    next: JobLaundryChecklist,
    syncJobSubStatus?: "billing" | "wash" | "dry" | "iron" | "ready",
    toastMsg?: string
  ) => {
    if (!job?.id) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const clean = stripBlobPhotosFromChecklist(next);
    draftRef.current = clean;
    isDirtyRef.current = true;
    localEditSeqRef.current += 1;
    setDraftChecklist(clean);
    await runSaveChecklist(job.id, clean, {
      syncJobSubStatus,
      toastMsg,
      isBackground: false,
    });
  };

  const handleTogglePieceChecked = (rowId: string, pieceIdx: number) => {
    if (!activeCheckDept) return;
    mutateDraft((prev) => {
      const nextItems = prev.items.map((it) => {
        if (it.id !== rowId) return it;
        const pieces = getPieceDetailsForRow(it).map((p, idx) => {
          const current = isPieceCheckedForDept(p, it, activeCheckDept);
          const nextVal = idx === pieceIdx ? !current : current;
          if (activeCheckDept === "washer") return { ...p, washerChecked: nextVal };
          if (activeCheckDept === "ironer") return { ...p, ironerChecked: nextVal };
          return { ...p, packerChecked: nextVal };
        });
        const allChecked = pieces.every((p) =>
          activeCheckDept === "washer"
            ? Boolean(p.washerChecked)
            : activeCheckDept === "ironer"
            ? Boolean(p.ironerChecked)
            : Boolean(p.packerChecked)
        );
        return {
          ...it,
          pieceDetails: pieces,
          ...(activeCheckDept === "washer"
            ? { washerChecked: allChecked }
            : activeCheckDept === "ironer"
            ? { ironerChecked: allChecked }
            : { packerChecked: allChecked }),
        };
      });
      return {
        ...prev,
        items: nextItems,
        updatedAt: new Date().toISOString(),
      };
    }, "debounced");
  };

  const handleToggleRowChecked = (rowId: string) => {
    if (!activeCheckDept) return;
    mutateDraft((prev) => {
      const nextItems = prev.items.map((it) => {
        if (it.id !== rowId) return it;
        const targetVal = !isRowCheckedForDept(it, activeCheckDept);
        const pieces = getPieceDetailsForRow(it).map((p) =>
          activeCheckDept === "washer"
            ? { ...p, washerChecked: targetVal }
            : activeCheckDept === "ironer"
            ? { ...p, ironerChecked: targetVal }
            : { ...p, packerChecked: targetVal }
        );
        return {
          ...it,
          pieceDetails: pieces,
          ...(activeCheckDept === "washer"
            ? { washerChecked: targetVal }
            : activeCheckDept === "ironer"
            ? { ironerChecked: targetVal }
            : { packerChecked: targetVal }),
        };
      });
      return {
        ...prev,
        items: nextItems,
        updatedAt: new Date().toISOString(),
      };
    }, "debounced");
  };

  const handleToggleAllChecked = () => {
    if (!activeCheckDept) return;
    const targetVal = !allPiecesChecked;
    mutateDraft((prev) => {
      const nextItems = prev.items.map((it) => {
        const pieces = getPieceDetailsForRow(it).map((p) =>
          activeCheckDept === "washer"
            ? { ...p, washerChecked: targetVal }
            : activeCheckDept === "ironer"
            ? { ...p, ironerChecked: targetVal }
            : { ...p, packerChecked: targetVal }
        );
        return {
          ...it,
          pieceDetails: pieces,
          ...(activeCheckDept === "washer"
            ? { washerChecked: targetVal }
            : activeCheckDept === "ironer"
            ? { ironerChecked: targetVal }
            : { packerChecked: targetVal }),
        };
      });
      return {
        ...prev,
        items: nextItems,
        updatedAt: new Date().toISOString(),
      };
    }, "debounced");
  };

  const updateRowPieceDetail = (
    rowId: string,
    pieceIdx: number,
    patch: Partial<ChecklistPieceDetail>
  ) => {
    mutateDraft((prev) => {
      const nextItems = prev.items.map((it) => {
        if (it.id !== rowId) return it;
        const details = getPieceDetailsForRow(it).map((p, idx) =>
          idx === pieceIdx ? { ...p, ...patch } : p
        );
        if (it.checkerQty <= 1) {
          return {
            ...it,
            brand: details[0]?.brand || "",
            color: details[0]?.color || "",
            note: details[0]?.note || "",
            photos: details[0]?.photos || [],
            pieceDetails: details,
          };
        }
        return {
          ...it,
          brand: "",
          color: "",
          note: "",
          photos: [],
          pieceDetails: details,
        };
      });
      return {
        ...prev,
        requiresIroning: computeRequiresIroningFromItems(nextItems),
        items: nextItems,
      };
    }, "debounced");
  };

  const handleUploadDefectPhotos = async (
    rowId: string,
    pieceIdx: number,
    files: FileList | null
  ) => {
    if (!files || files.length === 0 || !job) return;
    const key = `${rowId}:${pieceIdx}`;
    setUploadingPhotoKey(key);
    try {
      // Compress all selected photos in parallel to fast digital size (~40-70 KB, 900px max)
      const compressedList = await Promise.all(
        Array.from(files).map((rawFile, idx) =>
          compressRiderImage(rawFile, {
            maxDimension: 900,
            quality: 0.65,
            fileName: `defect-${job.id}-${pieceIdx + 1}-${Date.now()}-${idx}`,
          })
        )
      );

      // Show instant optimistic thumbnails immediately (do not persist blob: URLs)
      const tempUrls = compressedList.map((c) => c.previewUrl);
      mutateDraft((prev) => {
        const nextItems = prev.items.map((it) => {
          if (it.id !== rowId) return it;
          const details = getPieceDetailsForRow(it).map((p, idx) =>
            idx === pieceIdx
              ? { ...p, photos: [...(p.photos || []), ...tempUrls] }
              : p
          );
          return {
            ...it,
            ...(it.checkerQty <= 1 ? { photos: details[0]?.photos || [] } : {}),
            pieceDetails: details,
          };
        });
        return { ...prev, items: nextItems };
      }, "none");

      // Upload all compressed photos in parallel and swap temp blob URLs with final URLs
      const results = await Promise.all(
        compressedList.map(async (c) => {
          try {
            const { url } = await uploadRiderPhotoWithFallback({
              file: c.file,
              jobId: job.id,
              subType: "attachments_defect",
            });
            return { tempUrl: c.previewUrl, finalUrl: url || null };
          } catch {
            return { tempUrl: c.previewUrl, finalUrl: null };
          }
        })
      );

      const urlMap = new Map<string, string | null>();
      let successCount = 0;
      for (const r of results) {
        urlMap.set(r.tempUrl, r.finalUrl);
        if (r.finalUrl) successCount++;
      }

      mutateDraft((prev) => {
        const nextItems = prev.items.map((it) => {
          if (it.id !== rowId) return it;
          const details = getPieceDetailsForRow(it).map((p, idx) => {
            if (idx !== pieceIdx) return p;
            const replaced = (p.photos || [])
              .map((u) => (urlMap.has(u) ? urlMap.get(u) : u))
              .filter((u): u is string => Boolean(u));
            return { ...p, photos: replaced };
          });
          return {
            ...it,
            ...(it.checkerQty <= 1 ? { photos: details[0]?.photos || [] } : {}),
            pieceDetails: details,
          };
        });
        return { ...prev, items: nextItems };
      }, successCount > 0 ? "immediate" : "none");

      // Release temporary blob URLs
      for (const tempUrl of tempUrls) {
        if (tempUrl.startsWith("blob:")) {
          try {
            URL.revokeObjectURL(tempUrl);
          } catch {}
        }
      }

      if (successCount > 0) {
        toast.success(
          successCount === 1
            ? "Defect photo attached & saved!"
            : `${successCount} defect photos attached & saved!`
        );
      } else {
        toast.error("Failed to upload defect photo");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to upload defect photo");
    } finally {
      setUploadingPhotoKey(null);
    }
  };

  const handleRemoveDefectPhoto = (
    rowId: string,
    pieceIdx: number,
    photoUrl: string
  ) => {
    mutateDraft((prev) => {
      const nextItems = prev.items.map((it) => {
        if (it.id !== rowId) return it;
        const details = getPieceDetailsForRow(it).map((p, idx) =>
          idx === pieceIdx
            ? { ...p, photos: (p.photos || []).filter((u) => u !== photoUrl) }
            : p
        );
        return {
          ...it,
          ...(it.checkerQty <= 1 ? { photos: details[0]?.photos || [] } : {}),
          pieceDetails: details,
        };
      });
      return { ...prev, items: nextItems };
    }, "debounced");
  };

  const applyPieceDetailToAll = (rowId: string, source: ChecklistPieceDetail) => {
    mutateDraft((prev) => {
      const nextItems = prev.items.map((it) => {
        if (it.id !== rowId) return it;
        const qty = Math.max(1, Number(it.checkerQty) || 1);
        const details = Array.from({ length: qty }, () => ({
          brand: source.brand || "",
          color: source.color || "",
          note: source.note || "",
        }));
        return {
          ...it,
          brand: qty === 1 ? source.brand || "" : "",
          color: qty === 1 ? source.color || "" : "",
          note: qty === 1 ? source.note || "" : "",
          pieceDetails: details,
        };
      });
      return {
        ...prev,
        items: nextItems,
      };
    }, "debounced");
    if (source.brand?.trim()) ensureBrandsSavedInDb([source.brand]);
    toast.success("Applied brand/colour to all pieces in this line");
  };

  const computeRequiresIroningFromItems = (items: ChecklistGarmentLine[]) =>
    items.some((it) => {
      const t = it.treatment || defaultJobTreatment;
      return t === "wash_iron" || t === "wash_iron_hang" || t === "iron_only" || t === "dry_clean";
    });

  const handleTapPresetGarment = (preset: PresetGarment) => {
    mutateDraft((prev) => {
      // Find existing generic line for this garment AND activeTreatment (without custom brand/color)
      const existingIdx = prev.items.findIndex(
        (it) =>
          it.garmentKey === preset.key &&
          (it.treatment || defaultJobTreatment) === activeTreatment &&
          !it.brand &&
          !it.color
      );
      const nextItems = [...prev.items];
      if (existingIdx >= 0) {
        const target = nextItems[existingIdx];
        nextItems[existingIdx] = {
          ...target,
          treatment: activeTreatment,
          checkerQty: (target.checkerQty || 0) + 1,
        };
      } else {
        nextItems.push({
          id: `${preset.key}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          garmentKey: preset.key,
          name: preset.name,
          nameTh: preset.nameTh,
          treatment: activeTreatment,
          checkerQty: 1,
        });
      }
      return {
        ...prev,
        requiresIroning: computeRequiresIroningFromItems(nextItems),
        items: nextItems,
      };
    }, "debounced");
  };

  const handleAddCustomGarment = async () => {
    const trimmed = customItemName.trim();
    if (!trimmed) return;

    const existingPreset = allPresetGarments.find(
      (g) =>
        g.name.toLowerCase() === trimmed.toLowerCase() ||
        g.nameTh.toLowerCase() === trimmed.toLowerCase()
    );
    const garmentKey =
      existingPreset?.key ||
      `custom_${trimmed.toLowerCase().replace(/[^a-z0-9ก-๙]+/g, "_").replace(/^_|_$/g, "") || Date.now()}`;

    if (existingPreset) {
      handleTapPresetGarment(existingPreset);
    } else {
      const newPreset: PresetGarment = {
        key: garmentKey,
        name: trimmed,
        nameTh: trimmed,
        visualHint: trimmed.toUpperCase(),
        group: "other",
      };
      handleTapPresetGarment(newPreset);
      // Auto-save custom garment to system database so it appears as a reusable preset
      const nextCustomGarments = [...customGarments, newPreset];
      try {
        await settingsStore.updateSetting(
          CUSTOM_GARMENTS_SETTING_KEY,
          JSON.stringify(nextCustomGarments)
        );
        toast.success(`Saved "${trimmed}" to system garment list!`);
      } catch {
        // Non-blocking; still added to current order
      }
    }
    setCustomItemName("");
  };

  const handleDeleteCustomGarment = async (e: React.MouseEvent, presetKey: string) => {
    e.stopPropagation();
    const nextCustomGarments = customGarments.filter((g) => g.key !== presetKey);
    try {
      await settingsStore.updateSetting(
        CUSTOM_GARMENTS_SETTING_KEY,
        JSON.stringify(nextCustomGarments)
      );
      toast.success("Removed custom garment from system presets");
    } catch {
      toast.error("Failed to remove custom garment");
    }
  };

  const handleImportInvoiceItems = () => {
    if (!Array.isArray(job.items) || job.items.length === 0) {
      toast.info("No invoice items found on this order yet.");
      return;
    }
    const pieceItems = job.items.filter(
      (it) =>
        it.unit !== "kg" &&
        !String(it.name || "").toUpperCase().includes("DELIVERY") &&
        !String(it.name || "").toUpperCase().includes("WASH/FOLD") &&
        !String(it.name || "").toUpperCase().includes("WASH/IRON")
    );
    if (pieceItems.length === 0) {
      toast.info("Invoice only contains KILO / Delivery items — tap garment icons below to count individual pieces.");
      return;
    }
    mutateDraft((prev) => {
      const nextItems = [...prev.items];
      for (const inv of pieceItems) {
        const inferredTreatment: GarmentTreatment =
          classifyTextToTreatment(`${inv.name || ""} ${inv.nameEn || ""}`) || activeTreatment;

        const existingIdx = nextItems.findIndex(
          (x) =>
            x.name.toUpperCase() === String(inv.name).toUpperCase() &&
            (x.treatment || defaultJobTreatment) === inferredTreatment &&
            !x.brand &&
            !x.color
        );
        if (existingIdx >= 0) {
          nextItems[existingIdx] = {
            ...nextItems[existingIdx],
            treatment: inferredTreatment,
            checkerQty: Math.max(nextItems[existingIdx].checkerQty, Number(inv.quantity) || 1),
          };
        } else {
          nextItems.push({
            id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            garmentKey: inv.name.toLowerCase(),
            name: inv.name,
            nameTh: inv.nameEn || inv.name,
            treatment: inferredTreatment,
            checkerQty: Number(inv.quantity) || 1,
          });
        }
      }
      return {
        ...prev,
        requiresIroning: computeRequiresIroningFromItems(nextItems),
        items: nextItems,
      };
    }, "debounced");
    toast.success(`Imported ${pieceItems.length} garment lines from invoice`);
  };

  const handleDuplicateVariantRow = (row: ChecklistGarmentLine) => {
    const newId = `${row.garmentKey}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    mutateDraft((prev) => {
      const idx = prev.items.findIndex((x) => x.id === row.id);
      const nextItems = [...prev.items];
      const copyRow: ChecklistGarmentLine = {
        ...row,
        id: newId,
        treatment: row.treatment || activeTreatment,
        checkerQty: 1,
        brand: "",
        color: "",
        note: "",
      };
      nextItems.splice(idx + 1, 0, copyRow);
      return {
        ...prev,
        requiresIroning: computeRequiresIroningFromItems(nextItems),
        items: nextItems,
      };
    }, "debounced");
    setExpandedRowId(newId);
  };

  const updateRowField = (rowId: string, patch: Partial<ChecklistGarmentLine>) => {
    if (patch.checkerQty !== undefined && patch.checkerQty <= 0) {
      deletedItemIdsRef.current.add(rowId);
    }
    mutateDraft((prev) => {
      const nextItems = prev.items
        .map((it) => (it.id === rowId ? { ...it, ...patch } : it))
        .filter((it) => it.checkerQty > 0);
      return {
        ...prev,
        requiresIroning: computeRequiresIroningFromItems(nextItems),
        items: nextItems,
      };
    }, "debounced");
  };

  const removeRow = (rowId: string) => {
    deletedItemIdsRef.current.add(rowId);
    mutateDraft((prev) => {
      const nextItems = prev.items.filter((it) => it.id !== rowId);
      return {
        ...prev,
        requiresIroning: computeRequiresIroningFromItems(nextItems),
        items: nextItems,
      };
    }, "debounced");
  };

  // Stage transition & Employee Ownership actions
  const currentDeptKey = getStageDepartmentKey(draftChecklist.stage);
  const currentDeptMeta = getDepartmentStageLabel(currentDeptKey);
  const currentDeptAssignee = draftChecklist.departmentAssignees?.[currentDeptKey] || null;
  const isCurrentDeptStartedBySomeone = Boolean(
    draftChecklist.activeAssignee &&
      draftChecklist.activeAssignee.departmentStage === currentDeptKey
  );

  const buildCurrentAssignee = (completed = false): DepartmentAssignment => {
    const existingStart =
      currentDeptAssignee?.startedAt ||
      (draftChecklist.activeAssignee?.departmentStage === currentDeptKey
        ? draftChecklist.activeAssignee.startedAt
        : new Date().toISOString());
    return {
      staffId: activeOperator.id,
      staffName: currentActorName,
      staffEmail: activeOperator.email,
      staffRole: activeOperator.role,
      staffDepartment: activeOperator.department || currentDeptMeta.title,
      departmentStage: currentDeptKey,
      startedAt: existingStart,
      ...(completed ? { completedAt: new Date().toISOString() } : {}),
    };
  };

  const handleStartManagingOrderInDept = async () => {
    const assignment = buildCurrentAssignee(false);
    const entry: ChecklistHistoryEntry = {
      id: `h_${Date.now()}`,
      timestamp: new Date().toISOString(),
      actorName: currentActorName,
      actorRole: currentActorRole,
      department: currentDeptMeta.title,
      action: `▶️ Started Process — Managed by ${currentActorName} (${currentActorRole})`,
      totalPieces: totalCheckerPieces,
    };
    await persistChecklist(
      {
        ...draftChecklist,
        activeAssignee: assignment,
        departmentAssignees: {
          ...(draftChecklist.departmentAssignees || {}),
          [currentDeptKey]: assignment,
        },
        history: [entry, ...draftChecklist.history],
      },
      undefined,
      `${currentActorName} is now managing this order in ${currentDeptMeta.title}!`
    );
  };

  const handlePassToWashing = async () => {
    if (draftChecklist.items.length === 0 || totalCheckerPieces <= 0) {
      toast.error("Please count at least 1 laundry item before passing onwards.");
      return;
    }
    const routeDirectToIroning = allAreIronOnly;
    const nextStage: ChecklistStage = routeDirectToIroning ? "ironing_verify" : "washing_verify";
    const initializedItems = draftChecklist.items.map((it) => ({
      ...it,
      treatment: it.treatment || defaultJobTreatment,
      washerQty: it.checkerQty,
      washerChecked: false,
      ...(routeDirectToIroning ? { ironerQty: it.checkerQty, ironerChecked: false } : {}),
      ...(Array.isArray(it.pieceDetails)
        ? {
            pieceDetails: it.pieceDetails.map((p) => ({
              ...p,
              washerChecked: false,
              ...(routeDirectToIroning ? { ironerChecked: false } : {}),
            })),
          }
        : {}),
    }));
    const completedCheckerAssignee: DepartmentAssignment = {
      ...buildCurrentAssignee(true),
      departmentStage: "checker",
    };
    const entry: ChecklistHistoryEntry = {
      id: `h_${Date.now()}`,
      timestamp: new Date().toISOString(),
      actorName: currentActorName,
      actorRole: currentActorRole,
      department: "Checker",
      action: routeDirectToIroning
        ? "Counted Iron-Only Items → Auto-Routed Directly to Ironing Dept"
        : draftChecklist.stage === "recheck_required"
        ? "Recounted & Sent Back to Washing Dept"
        : "Counted Items & Passed to Washing Dept",
      totalPieces: totalCheckerPieces,
    };
    setExpandedRowId(null);
    await persistChecklist(
      {
        ...draftChecklist,
        requiresIroning: anyNeedsIroning,
        stage: nextStage,
        items: initializedItems,
        discrepancyAlert: null,
        activeAssignee: null,
        departmentAssignees: {
          ...(draftChecklist.departmentAssignees || {}),
          checker: completedCheckerAssignee,
        },
        history: [entry, ...draftChecklist.history],
      },
      routeDirectToIroning ? "iron" : undefined,
      routeDirectToIroning
        ? `All ${totalCheckerPieces} pcs are Iron Only — sent directly to Ironing Department!`
        : `Checklist (${totalCheckerPieces} pcs) passed to Washing Department!`
    );
  };

  const handleVerifyAndStartWashing = async () => {
    const verifiedItems = draftChecklist.items.map((it) => ({
      ...it,
      washerQty: it.checkerQty,
    }));
    const washerAssignee: DepartmentAssignment = {
      ...buildCurrentAssignee(false),
      departmentStage: "washing",
    };
    const entry: ChecklistHistoryEntry = {
      id: `h_${Date.now()}`,
      timestamp: new Date().toISOString(),
      actorName: currentActorName,
      actorRole: currentActorRole,
      department: "Washing Dept",
      action: `Verified Count Matches Checker — Washing Started by ${currentActorName}`,
      totalPieces: totalCheckerPieces,
    };
    await persistChecklist(
      {
        ...draftChecklist,
        stage: "washing",
        items: verifiedItems,
        discrepancyAlert: null,
        activeAssignee: washerAssignee,
        departmentAssignees: {
          ...(draftChecklist.departmentAssignees || {}),
          washing: washerAssignee,
        },
        history: [entry, ...draftChecklist.history],
      },
      "wash",
      `Washing started by ${currentActorName} (${totalCheckerPieces} pcs verified)!`
    );
  };

  const handleReturnToCheckerForRecheck = async (dept: "washing" | "ironing" | "packing") => {
    const mismatchedLines = draftChecklist.items
      .filter((it) => {
        const actual =
          dept === "washing"
            ? it.washerQty ?? it.checkerQty
            : dept === "ironing"
            ? it.ironerQty ?? it.checkerQty
            : it.packerQty ?? it.checkerQty;
        return actual !== it.checkerQty;
      })
      .map((it) => {
        const actual =
          dept === "washing"
            ? it.washerQty ?? it.checkerQty
            : dept === "ironing"
            ? it.ironerQty ?? it.checkerQty
            : it.packerQty ?? it.checkerQty;
        return `${it.name}: Checker=${it.checkerQty}, Counted=${actual}`;
      });

    const reasonText =
      discrepancyReason.trim() ||
      (mismatchedLines.length > 0
        ? `Count mismatch (${mismatchedLines.join("; ")})`
        : "Item count discrepancy — returned basket & checklist to Checker for recount");

    const deptLabel =
      dept === "washing" ? "Washing Dept" : dept === "ironing" ? "Ironing Dept" : "Checker (Final Delivery Prep)";

    const entry: ChecklistHistoryEntry = {
      id: `h_${Date.now()}`,
      timestamp: new Date().toISOString(),
      actorName: currentActorName,
      actorRole: currentActorRole,
      department: deptLabel,
      action: "⚠️ Returned Checklist & Laundry to Checker for Recheck",
      totalPieces: totalVerifiedPieces,
      note: reasonText,
    };

    await persistChecklist(
      {
        ...draftChecklist,
        stage: "recheck_required",
        activeAssignee: null,
        discrepancyAlert: {
          reportedBy: currentActorName,
          reportedAt: new Date().toISOString(),
          department: dept,
          reason: reasonText,
          expectedTotal: totalCheckerPieces,
          countedTotal: totalVerifiedPieces,
        },
        history: [entry, ...draftChecklist.history],
      },
      "billing",
      "Returned checklist & laundry load to Checker for recheck!"
    );
    setShowDiscrepancyBox(false);
    setDiscrepancyReason("");
  };

  const handleFinishWashingPassNext = async (sendToIroning: boolean) => {
    const nextStage: ChecklistStage = sendToIroning ? "ironing_verify" : "packing_verify";
    const nextItems = draftChecklist.items.map((it) =>
      sendToIroning
        ? {
            ...it,
            ironerQty: it.checkerQty,
            ironerChecked: false,
            ...(Array.isArray(it.pieceDetails)
              ? { pieceDetails: it.pieceDetails.map((p) => ({ ...p, ironerChecked: false })) }
              : {}),
          }
        : {
            ...it,
            packerQty: it.checkerQty,
            packerChecked: false,
            ...(Array.isArray(it.pieceDetails)
              ? { pieceDetails: it.pieceDetails.map((p) => ({ ...p, packerChecked: false })) }
              : {}),
          }
    );
    const completedWasherAssignee: DepartmentAssignment = {
      ...buildCurrentAssignee(true),
      departmentStage: "washing",
    };
    const entry: ChecklistHistoryEntry = {
      id: `h_${Date.now()}`,
      timestamp: new Date().toISOString(),
      actorName: currentActorName,
      actorRole: currentActorRole,
      department: "Washing Dept",
      action: sendToIroning
        ? "Washing Completed → Passed to Ironing Dept"
        : "Washing Completed (No Ironing) → Returned All Items to Checker to Prepare for Delivery",
      totalPieces: totalCheckerPieces,
    };
    await persistChecklist(
      {
        ...draftChecklist,
        requiresIroning: sendToIroning,
        stage: nextStage,
        items: nextItems,
        activeAssignee: null,
        departmentAssignees: {
          ...(draftChecklist.departmentAssignees || {}),
          washing: completedWasherAssignee,
        },
        history: [entry, ...draftChecklist.history],
      },
      sendToIroning ? "iron" : "dry",
      sendToIroning
        ? "Sent to Ironing Department!"
        : "All items returned to Checker to prepare for delivery!"
    );
  };

  const handleVerifyAndStartIroning = async () => {
    const verifiedItems = draftChecklist.items.map((it) => ({
      ...it,
      ironerQty: it.checkerQty,
    }));
    const ironerAssignee: DepartmentAssignment = {
      ...buildCurrentAssignee(false),
      departmentStage: "ironing",
    };
    const entry: ChecklistHistoryEntry = {
      id: `h_${Date.now()}`,
      timestamp: new Date().toISOString(),
      actorName: currentActorName,
      actorRole: currentActorRole,
      department: "Ironing Dept",
      action: `Verified Count — Ironing Started by ${currentActorName}`,
      totalPieces: totalCheckerPieces,
    };
    await persistChecklist(
      {
        ...draftChecklist,
        stage: "ironing",
        items: verifiedItems,
        activeAssignee: ironerAssignee,
        departmentAssignees: {
          ...(draftChecklist.departmentAssignees || {}),
          ironing: ironerAssignee,
        },
        history: [entry, ...draftChecklist.history],
      },
      "iron",
      `Ironing count verified & started by ${currentActorName}!`
    );
  };

  const handleFinishIroningPassToPacking = async () => {
    const nextItems = draftChecklist.items.map((it) => ({
      ...it,
      packerQty: it.checkerQty,
      packerChecked: false,
      ...(Array.isArray(it.pieceDetails)
        ? { pieceDetails: it.pieceDetails.map((p) => ({ ...p, packerChecked: false })) }
        : {}),
    }));
    const completedIronerAssignee: DepartmentAssignment = {
      ...buildCurrentAssignee(true),
      departmentStage: "ironing",
    };
    const entry: ChecklistHistoryEntry = {
      id: `h_${Date.now()}`,
      timestamp: new Date().toISOString(),
      actorName: currentActorName,
      actorRole: currentActorRole,
      department: "Ironing Dept",
      action: "All Departments Finished → Returned All Items to Checker to Prepare for Delivery",
      totalPieces: totalCheckerPieces,
    };
    await persistChecklist(
      {
        ...draftChecklist,
        stage: "packing_verify",
        items: nextItems,
        activeAssignee: null,
        departmentAssignees: {
          ...(draftChecklist.departmentAssignees || {}),
          ironing: completedIronerAssignee,
        },
        history: [entry, ...draftChecklist.history],
      },
      undefined,
      "All items returned to Checker to prepare for delivery!"
    );
  };

  const handleConfirmFinalPackingReady = async () => {
    const verifiedItems = draftChecklist.items.map((it) => ({
      ...it,
      packerQty: it.checkerQty,
    }));
    const completedPrepAssignee: DepartmentAssignment = {
      ...buildCurrentAssignee(true),
      departmentStage: "delivery_prep",
    };
    const entry: ChecklistHistoryEntry = {
      id: `h_${Date.now()}`,
      timestamp: new Date().toISOString(),
      actorName: currentActorName,
      actorRole: currentActorRole,
      department: "Checker (Delivery Prep)",
      action: `✅ Checker Final Count Verified by ${currentActorName} — Prepared & Ready for Delivery Rider`,
      totalPieces: totalCheckerPieces,
    };
    await persistChecklist(
      {
        ...draftChecklist,
        stage: "ready_for_delivery",
        items: verifiedItems,
        discrepancyAlert: null,
        activeAssignee: completedPrepAssignee,
        departmentAssignees: {
          ...(draftChecklist.departmentAssignees || {}),
          delivery_prep: completedPrepAssignee,
        },
        history: [entry, ...draftChecklist.history],
      },
      "ready",
      `Checker (${currentActorName}) verified all ${totalCheckerPieces} pcs — Order prepared & Ready for Delivery Riders!`
    );
  };

  const stageMeta = getStageMeta(draftChecklist.stage);
  const customGarmentKeys = new Set(customGarments.map((g) => g.key));
  const filteredPresets = allPresetGarments.filter(
    (g) => selectedGroup === "all" || g.group === selectedGroup
  );
  const visibleChecklistItems =
    activeCheckDept && onlyUnchecked
      ? draftChecklist.items.filter((it) => !isRowCheckedForDept(it, activeCheckDept))
      : draftChecklist.items;

  const handlePrintChecklistPdf = () => {
    if (!job || !draftChecklist) return;
    const esc = (s: unknown) =>
      String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

    const billDisplay = job.billNo || formatJobDisplayId(job.id);
    const printedAt = new Date().toLocaleString("en-GB", {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });

    const routeText = allAreIronOnly
      ? "Direct to Ironing Dept → Back to Checker"
      : anyNeedsIroning
      ? `Washing → Ironing (${ironOrDryCleanPieces} pcs) → Back to Checker`
      : "Wash Only → Back to Checker for Delivery Prep";

    const deptBoxes = [
      { title: "1. Checker Dept", a: draftChecklist.departmentAssignees?.checker },
      { title: "2. Washing Dept", a: draftChecklist.departmentAssignees?.washing },
      {
        title: "3. Ironing Dept",
        a: draftChecklist.departmentAssignees?.ironing,
        skipped: !anyNeedsIroning,
      },
      { title: "4. Back to Checker", a: draftChecklist.departmentAssignees?.delivery_prep },
    ]
      .map((d) => {
        const timeStr = d.a?.startedAt
          ? new Date(d.a.startedAt).toLocaleTimeString("en-GB", {
              hour: "2-digit",
              minute: "2-digit",
            })
          : "";
        return `
          <div class="dept-box ${d.skipped ? "skipped" : ""}">
            <div class="dept-title">${esc(d.title)}</div>
            <div class="dept-staff">${
              d.skipped
                ? "Skipped (No Iron)"
                : d.a?.staffName
                ? `${esc(d.a.staffName)}${timeStr ? ` • ${esc(timeStr)}` : ""}`
                : "Sign: ________________"
            }</div>
          </div>
        `;
      })
      .join("");

    const treatmentPills = TREATMENT_OPTIONS.map((opt) => {
      const cnt = treatmentSummary[opt.id] || 0;
      if (cnt <= 0) return "";
      return `<span class="pill">${esc(opt.icon)} ${esc(opt.label)} (${esc(opt.labelTh)}): <strong>${cnt} pcs</strong></span>`;
    }).join("");

    const itemRowsHtml =
      draftChecklist.items.length === 0
        ? `<div class="empty">No laundry items recorded yet.</div>`
        : draftChecklist.items
            .map((row, rIdx) => {
              const tMeta = getTreatmentMeta(row.treatment || defaultJobTreatment);
              const pieces = getPieceDetailsForRow(row);
              const pieceHtml = pieces
                .map((p, pIdx) => {
                  const wChk = isPieceCheckedForDept(p, row, "washer");
                  const iChk = isPieceCheckedForDept(p, row, "ironer");
                  const pChk = isPieceCheckedForDept(p, row, "packer");
                  const detailParts = [
                    p.brand ? `<strong>Brand:</strong> ${esc(p.brand)}` : "",
                    p.color ? `<strong>Colour:</strong> ${esc(p.color)}` : "",
                  ]
                    .filter(Boolean)
                    .join(" &nbsp;|&nbsp; ");
                  const photosHtml =
                    p.photos && p.photos.length > 0
                      ? `<div class="photo-row">${p.photos
                          .map(
                            (url, i) =>
                              `<img src="${esc(url)}" alt="Defect ${i + 1}" class="defect-thumb" />`
                          )
                          .join("")}</div>`
                      : "";
                  return `
                    <tr class="piece-row">
                      <td class="piece-num">#${pIdx + 1}</td>
                      <td class="piece-info">
                        <div>${detailParts || '<span class="muted">Standard piece (no brand/colour tagged)</span>'}</div>
                        ${photosHtml}
                      </td>
                      <td class="chk-cell">${wChk ? "☑" : "☐"}</td>
                      <td class="chk-cell">${anyNeedsIroning ? (iChk ? "☑" : "☐") : "—"}</td>
                      <td class="chk-cell">${pChk ? "☑" : "☐"}</td>
                    </tr>
                  `;
                })
                .join("");

              return `
                <div class="item-card">
                  <div class="item-header">
                    <div class="item-title">
                      <span class="item-index">${rIdx + 1}.</span>
                      <strong>${esc(row.name)}</strong>
                      ${row.nameTh && row.nameTh !== row.name ? `<span class="th">(${esc(row.nameTh)})</span>` : ""}
                      <span class="mode-badge">${esc(tMeta.icon)} ${esc(tMeta.label)} (${esc(tMeta.labelTh)})</span>
                    </div>
                    <div class="item-qty">Qty: <strong>${row.checkerQty} pcs</strong></div>
                  </div>
                  <table class="piece-table">
                    <thead>
                      <tr>
                        <th style="width:44px;">Pc</th>
                        <th>Brand / Colour / Defect Photos</th>
                        <th style="width:52px;text-align:center;">Wash</th>
                        <th style="width:52px;text-align:center;">Iron</th>
                        <th style="width:52px;text-align:center;">Final</th>
                      </tr>
                    </thead>
                    <tbody>${pieceHtml}</tbody>
                  </table>
                </div>
              `;
            })
            .join("");

    const historyHtml =
      draftChecklist.history.length > 0
        ? `
          <div class="section-title">Handoff & Verification Log</div>
          <table class="log-table">
            <thead>
              <tr><th>Time</th><th>Department</th><th>Action</th><th>Staff</th><th>Pcs</th></tr>
            </thead>
            <tbody>
              ${draftChecklist.history
                .slice(0, 12)
                .map(
                  (h) => `
                  <tr>
                    <td>${esc(new Date(h.timestamp).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }))}</td>
                    <td><strong>${esc(h.department)}</strong></td>
                    <td>${esc(h.action)}${h.note ? `<div class="log-note">${esc(h.note)}</div>` : ""}</td>
                    <td>${esc(h.actorName)}</td>
                    <td style="text-align:right;">${h.totalPieces}</td>
                  </tr>
                `
                )
                .join("")}
            </tbody>
          </table>
        `
        : "";

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Item Count Sheet — ${esc(billDisplay)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Thai", sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      font-size: 12px;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .no-print {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      padding: 10px 16px;
      background: #f1f5f9;
      border-bottom: 1px solid #cbd5e1;
      position: sticky;
      top: 0;
      z-index: 10;
    }
    .btn {
      padding: 8px 16px;
      border-radius: 8px;
      border: 1px solid #cbd5e1;
      background: #fff;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
    }
    .btn-primary {
      background: #4f46e5;
      color: #fff;
      border-color: #4f46e5;
    }
    .sheet { padding: 16px; max-width: 820px; margin: 0 auto; }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
      gap: 12px;
    }
    .brand { font-size: 18px; font-weight: 900; letter-spacing: -0.02em; }
    .sub { font-size: 11.5px; color: #475569; margin-top: 2px; }
    .bill-box { text-align: right; }
    .bill-no {
      display: inline-block;
      font-size: 15px;
      font-weight: 900;
      background: #eef2ff;
      color: #3730a3;
      border: 1px solid #c7d2fe;
      padding: 3px 10px;
      border-radius: 6px;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 8px 10px;
      margin-bottom: 10px;
    }
    .meta-label { font-size: 10px; text-transform: uppercase; font-weight: 800; color: #64748b; }
    .meta-val { font-size: 12.5px; font-weight: 800; color: #0f172a; }
    .dept-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 6px;
      margin-bottom: 10px;
    }
    .dept-box {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 6px 8px;
      background: #fff;
    }
    .dept-box.skipped { background: #f1f5f9; opacity: 0.65; }
    .dept-title { font-size: 10.5px; font-weight: 900; color: #334155; }
    .dept-staff { font-size: 11px; color: #0f172a; margin-top: 3px; font-weight: 600; }
    .summary-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
      margin-bottom: 12px;
    }
    .pill {
      display: inline-block;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
    }
    .route-pill {
      margin-left: auto;
      font-weight: 700;
      background: #eef2ff;
      color: #3730a3;
      border-color: #c7d2fe;
    }
    .item-card {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      margin-bottom: 10px;
      overflow: hidden;
      break-inside: avoid;
    }
    .item-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 7px 10px;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
      gap: 8px;
    }
    .item-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13px; }
    .item-index { color: #4f46e5; font-weight: 900; }
    .th { color: #64748b; font-size: 11.5px; }
    .mode-badge {
      font-size: 10.5px;
      font-weight: 800;
      padding: 2px 8px;
      border-radius: 999px;
      background: #e0e7ff;
      color: #3730a3;
    }
    .item-qty { font-size: 12.5px; white-space: nowrap; }
    .piece-table, .log-table { width: 100%; border-collapse: collapse; }
    .piece-table th, .log-table th {
      text-align: left;
      font-size: 10px;
      text-transform: uppercase;
      color: #64748b;
      background: #fff;
      padding: 4px 8px;
      border-bottom: 1px solid #e2e8f0;
    }
    .piece-table td, .log-table td {
      padding: 5px 8px;
      border-bottom: 1px solid #f1f5f9;
      vertical-align: top;
      font-size: 11.5px;
    }
    .piece-num { font-weight: 900; color: #4f46e5; }
    .chk-cell { text-align: center; font-size: 15px; line-height: 1; }
    .muted { color: #94a3b8; font-style: italic; }
    .photo-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 5px; }
    .defect-thumb {
      width: 68px;
      height: 68px;
      object-fit: cover;
      border-radius: 6px;
      border: 1px solid #cbd5e1;
    }
    .section-title {
      font-size: 11.5px;
      font-weight: 900;
      text-transform: uppercase;
      color: #334155;
      margin: 14px 0 6px;
    }
    .log-note { font-size: 10.5px; color: #b91c1c; }
    .sig-row {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 24px;
      margin-top: 22px;
      padding-top: 12px;
      border-top: 1px dashed #cbd5e1;
      break-inside: avoid;
    }
    .sig-line { margin-top: 26px; border-top: 1px solid #475569; padding-top: 4px; font-size: 11px; color: #475569; }
    .empty { text-align: center; padding: 24px; color: #94a3b8; }
    @media print {
      .no-print { display: none !important; }
      .sheet { padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <button class="btn" onclick="window.close()">Close</button>
    <button class="btn btn-primary" onclick="window.print()">🖨️ Print / Save as PDF</button>
  </div>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="brand">That Laundry Shop — Item Count &amp; Department Handoff</div>
        <div class="sub">ใบตรวจนับผ้าและส่งต่อแผนก • Printed: ${esc(printedAt)}</div>
      </div>
      <div class="bill-box">
        <div class="bill-no">${esc(billDisplay)}</div>
        <div class="sub">${esc(stageMeta.labelTh)}</div>
      </div>
    </div>

    <div class="meta-grid">
      <div>
        <div class="meta-label">Customer</div>
        <div class="meta-val">${esc(job.customerName || "Walk-in")}</div>
      </div>
      <div>
        <div class="meta-label">Phone</div>
        <div class="meta-val">${esc(job.customerPhone || "—")}</div>
      </div>
      <div>
        <div class="meta-label">Weight</div>
        <div class="meta-val">${job.weight ? `${esc(job.weight)} kg` : "—"}</div>
      </div>
      <div>
        <div class="meta-label">Total Counted</div>
        <div class="meta-val">${draftChecklist.items.length} lines • ${totalCheckerPieces} pcs</div>
      </div>
    </div>

    <div class="dept-grid">${deptBoxes}</div>

    <div class="summary-bar">
      ${treatmentPills}
      <span class="pill route-pill">${esc(routeText)}</span>
    </div>

    ${itemRowsHtml}
    ${historyHtml}

    <div class="sig-row">
      <div>
        <div class="meta-label">Checker Verification (ผู้ตรวจนับ)</div>
        <div class="sig-line">Signature / Date</div>
      </div>
      <div>
        <div class="meta-label">Final QC &amp; Delivery Prep (ตรวจนับก่อนส่ง)</div>
        <div class="sig-line">Signature / Date</div>
      </div>
    </div>
  </div>
</body>
</html>`;

    const printWin = window.open("", "_blank", "width=960,height=900");
    if (!printWin) {
      toast.error("Please allow pop-ups to open the Print / PDF view.");
      return;
    }
    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      try {
        printWin.print();
      } catch {}
    }, 450);
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 lg:h-full overflow-y-auto lg:overflow-hidden bg-slate-50">
      {/* Header */}
      <div className="px-3 sm:px-5 py-2.5 sm:py-3 bg-white border-b border-slate-200 shrink-0">
        <div className={`flex flex-wrap items-center justify-between gap-2 sm:gap-3 ${!isStandalonePage ? "pr-6" : ""}`}>
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            {isStandalonePage && onBackToQueue && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={async () => {
                  await flushAutoSaveNow();
                  onBackToQueue();
                }}
                className="h-8 px-2.5 sm:h-9 sm:px-3 text-[11px] sm:text-xs font-bold gap-1 border-slate-300 shrink-0"
              >
                ← Queue
              </Button>
            )}
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <ClipboardCheck size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-slate-900 flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="hidden sm:inline">Laundry Item Count &amp; Department Handoff</span>
                <span className="text-xs sm:text-sm font-extrabold px-2 sm:px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                  {job.billNo || formatJobDisplayId(job.id)}
                </span>
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 font-medium truncate">
                Customer: <strong className="text-slate-800">{job.customerName || "Walk-in"}</strong>
                {job.weight ? ` • Weight: ${job.weight} kg` : ""}
                {" • "}Total Counted:{" "}
                <strong className="text-indigo-600 font-black">{totalCheckerPieces} pcs</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span className={`text-[11px] sm:text-xs font-bold px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full border ${stageMeta.badgeClass}`}>
              {stageMeta.labelTh}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handlePrintChecklistPdf}
              className="h-8 px-2.5 sm:h-9 text-[11px] sm:text-xs font-bold gap-1.5 border-slate-300 bg-white hover:bg-slate-100 cursor-pointer"
              title="Open Print / Save as PDF layout with full item & photo details"
            >
              <Printer size={14} />
              <span>Print / PDF</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowHistory((v) => !v)}
              className="h-8 px-2.5 sm:h-9 text-[11px] sm:text-xs font-bold gap-1.5"
            >
              <History size={14} />
              <span>Log ({draftChecklist.history.length})</span>
            </Button>
            {!isStandalonePage && (
              <a
                href={`/item-check?jobId=${encodeURIComponent(job.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[11px] sm:text-xs font-bold transition-colors"
                title="Open Standalone APK Page (/item-check)"
              >
                <ExternalLink size={14} />
                <span className="hidden sm:inline">APK Page</span>
              </a>
            )}
          </div>
        </div>

        {/* Active Employee & Department Ownership Bar */}
        <div className="mt-2.5 p-2 sm:p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            {isCurrentDeptStartedBySomeone && draftChecklist.activeAssignee ? (
              <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-[11.5px] sm:text-xs font-bold shadow-2xs max-w-full min-w-0">
                <UserCheck size={14} className="shrink-0" />
                <span className="break-words min-w-0">
                  Managed by: <strong>{draftChecklist.activeAssignee.staffName}</strong>
                  {draftChecklist.activeAssignee.staffDepartment
                    ? ` (${draftChecklist.activeAssignee.staffDepartment})`
                    : draftChecklist.activeAssignee.staffRole
                    ? ` (${draftChecklist.activeAssignee.staffRole})`
                    : ""}
                </span>
                <span className="text-[10.5px] text-indigo-200 font-medium shrink-0">
                  • Started{" "}
                  {new Date(draftChecklist.activeAssignee.startedAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            ) : (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 text-[11.5px] sm:text-xs font-bold max-w-full">
                <Play size={13} className="text-amber-700 shrink-0" />
                <span>
                  Waiting for <strong>{currentDeptMeta.title}</strong> staff to click &amp; start managing this order
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
            <div className="flex items-center gap-1.5 text-xs w-full sm:w-auto min-w-0">
              <span className="text-[11px] font-bold text-slate-500 shrink-0">Staff:</span>
              <select
                value={activeOperator.id}
                onChange={(e) => selectOperator(e.target.value)}
                className="h-8 flex-1 min-w-0 w-full sm:w-auto sm:max-w-[240px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-800 outline-none truncate"
                title="Select employee operating this station"
              >
                {staffOptions.map((op) => (
                  <option key={op.id} value={op.id}>
                    👤 {op.name} ({op.department || op.role})
                  </option>
                ))}
              </select>
            </div>

            {draftChecklist.stage !== "ready_for_delivery" && (
              <Button
                type="button"
                size="sm"
                disabled={isSaving}
                onClick={handleStartManagingOrderInDept}
                className={`h-8 text-xs font-black gap-1.5 cursor-pointer w-full sm:w-auto max-w-full justify-center ${
                  isCurrentDeptStartedBySomeone &&
                  draftChecklist.activeAssignee?.staffName === currentActorName
                    ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                    : "bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs"
                }`}
              >
                <Play size={13} />
                <span>
                  {isCurrentDeptStartedBySomeone
                    ? draftChecklist.activeAssignee?.staffName === currentActorName
                      ? `Active: ${currentActorName}`
                      : `Take Over as ${currentActorName}`
                    : `Start Process as ${currentActorName} (เริ่มรับงาน)`}
                </span>
              </Button>
            )}
          </div>
        </div>

        {/* 4-Step Pipeline Progress Bar with Employee Ownership */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-2.5">
            {[
              {
                idx: 0,
                title: "1. Checker",
                sub: "Pour & Count Items",
                targetStage: "checking" as ChecklistStage,
                assignee: draftChecklist.departmentAssignees?.checker,
              },
              {
                idx: 1,
                title: "2. Washing Dept",
                sub: "Verify Count & Wash",
                targetStage: "washing_verify" as ChecklistStage,
                assignee: draftChecklist.departmentAssignees?.washing,
              },
              {
                idx: 2,
                title: "3. Ironing Dept",
                sub: draftChecklist.requiresIroning ? "Verify & Iron" : "Skipped (No Iron)",
                targetStage: "ironing_verify" as ChecklistStage,
                assignee: draftChecklist.departmentAssignees?.ironing,
              },
              {
                idx: 3,
                title: "4. Back to Checker",
                sub: "Final Check & Prep for Delivery",
                targetStage: "packing_verify" as ChecklistStage,
                assignee: draftChecklist.departmentAssignees?.delivery_prep,
              },
            ].map((step) => {
              const isCurrent = stageMeta.stepIndex === step.idx;
              const isDone = stageMeta.stepIndex > step.idx;
              const isSkipped = step.idx === 2 && !draftChecklist.requiresIroning;
              return (
                <div
                  key={step.idx}
                  className={`flex flex-col items-start px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl border text-left transition-all select-none ${
                    isCurrent
                      ? "bg-indigo-50 border-indigo-400 ring-2 ring-indigo-500/20"
                      : isDone
                      ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                      : isSkipped
                      ? "bg-slate-100/60 border-slate-200 opacity-60"
                      : "bg-slate-50 border-slate-200 text-slate-500"
                  }`}
                >
                  <div className="flex items-center justify-between w-full gap-1">
                    <span className="text-[11px] font-black text-slate-800 truncate">{step.title}</span>
                    {isDone && <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />}
                  </div>
                  <span className="text-[10px] font-medium text-slate-500 truncate w-full">{step.sub}</span>
                  {step.assignee?.staffName ? (
                    <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-extrabold text-indigo-700 bg-white/90 px-1.5 py-0.5 rounded border border-indigo-200 truncate max-w-full">
                      <span>👤 {step.assignee.staffName}</span>
                    </span>
                  ) : isCurrent ? (
                    <span className="mt-1 text-[9.5px] font-bold text-amber-700 truncate">
                      ⏳ Click Start above
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* Main Workspace Body — Split-Pane on Desktop for Checker, Full Spacious List for Departments */}
        <div className="lg:flex-1 lg:min-h-0 flex flex-col lg:overflow-hidden p-3 sm:p-3.5 gap-3">
          {/* Top Alert / History / Stage 4 Banners (non-shrinking) */}
          {(draftChecklist.discrepancyAlert || showHistory || draftChecklist.stage === "packing_verify") && (
            <div className="shrink-0 space-y-2.5">
              {/* Discrepancy Alert Banner if Returned to Checker */}
              {draftChecklist.discrepancyAlert && (
                <div className="p-3 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-950 flex items-start justify-between gap-3 shadow-xs">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="text-rose-600 shrink-0 mt-0.5" size={18} />
                    <div>
                      <p className="text-xs font-black uppercase tracking-wide text-rose-700">
                        ⚠️ Returned to Checker for Recount ({draftChecklist.discrepancyAlert.department.toUpperCase()} DEPT)
                      </p>
                      <p className="text-xs font-bold mt-0.5">{draftChecklist.discrepancyAlert.reason}</p>
                      <p className="text-[11px] text-rose-700 mt-0.5">
                        Expected: <strong>{draftChecklist.discrepancyAlert.expectedTotal} pcs</strong> • Counted by{" "}
                        {draftChecklist.discrepancyAlert.reportedBy}:{" "}
                        <strong>{draftChecklist.discrepancyAlert.countedTotal} pcs</strong>
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* History Log Drawer (Collapsible) */}
              {showHistory && (
                <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                  <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <History size={14} className="text-indigo-600" />
                    <span>Department Handoff & Verification Log</span>
                  </p>
                  {draftChecklist.history.length === 0 ? (
                    <p className="text-xs text-slate-400 italic">No handoff events recorded yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {draftChecklist.history.map((h) => (
                        <div
                          key={h.id}
                          className="text-xs flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-100"
                        >
                          <div>
                            <span className="font-bold text-indigo-700">[{h.department}]</span>{" "}
                            <span className="font-semibold text-slate-800">{h.action}</span>
                            {h.note && <p className="text-[11px] text-rose-600 font-medium">Note: {h.note}</p>}
                          </div>
                          <div className="text-[11px] text-slate-500 font-medium">
                            {h.totalPieces} pcs • by {h.actorName} •{" "}
                            {new Date(h.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Stage 4 Banner: Returned to Checker for Final Consolidation & Delivery Prep */}
              {draftChecklist.stage === "packing_verify" && (
                <div className="p-3 rounded-xl bg-teal-50 border-2 border-teal-300 text-teal-950 flex items-start justify-between gap-3 shadow-xs">
                  <div className="flex items-start gap-2.5">
                    <PackageCheck className="text-teal-700 shrink-0 mt-0.5" size={18} />
                    <div>
                      <p className="text-xs font-black uppercase tracking-wide text-teal-800">
                        🔄 Step 4: Returned to Checker — Prepare Order for Delivery (ผ้าทุกแผนกเสร็จแล้ว • ส่งกลับ Checker เตรียมส่งไรเดอร์)
                      </p>
                      <p className="text-xs font-semibold text-teal-900 mt-0.5">
                        Tick off each garment below as you verify the final count, pack the order, and mark it ready for the Delivery Rider.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Split-Pane Grid (Checker) or Full-Height Container (Departments) */}
          <div
            className={
              isCheckerEditable
                ? "lg:flex-1 lg:min-h-0 flex flex-col lg:grid lg:grid-cols-12 gap-3.5 lg:overflow-hidden"
                : "lg:flex-1 lg:min-h-0 flex flex-col lg:overflow-hidden"
            }
          >
            {/* LEFT PANE: Quick-Tap Garment Buttons (Shown during Checker stage) */}
            {isCheckerEditable && (
              <div className="lg:col-span-7 flex flex-col min-h-0 bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
                {/* Pinned Picker Header & Mode Selector */}
                <div className="p-3 border-b border-slate-100 space-y-2.5 shrink-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">
                        Step 1: Select Service Mode & Tap Garments (เลือกประเภทบริการแล้วกดนับ)
                      </h4>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleImportInvoiceItems}
                      className="h-7 text-[11px] font-bold gap-1 border-indigo-200 text-indigo-700 bg-indigo-50/60 hover:bg-indigo-100"
                    >
                      <Sparkles size={12} />
                      <span>Import Piece Items from Invoice</span>
                    </Button>
                  </div>

                  {/* Smart Order Service Detection Banner */}
                  {orderedTreatments.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-50/70 border border-indigo-200/80 text-[11px]">
                      <span className="font-extrabold text-indigo-800">Order Services Detected:</span>
                      {orderedTreatments.map((tId) => {
                        const meta = getTreatmentMeta(tId);
                        const isSelected = activeTreatment === tId;
                        return (
                          <button
                            key={tId}
                            type="button"
                            onClick={() => setActiveTreatment(tId)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-black border transition-all cursor-pointer ${
                              isSelected
                                ? meta.activeBtnClass
                                : `${meta.badgeClass} hover:opacity-85`
                            }`}
                          >
                            <span>{meta.icon}</span>
                            <span>{meta.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Active Service Treatment Mode Selector — Flexible wrap so no label is ever cut off */}
                  <div className="flex flex-wrap gap-2">
                    {TREATMENT_OPTIONS.map((opt) => {
                      const isActive = activeTreatment === opt.id;
                      const isInOrder = orderedTreatments.includes(opt.id);
                      const countInMode = treatmentSummary[opt.id] || 0;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setActiveTreatment(opt.id)}
                          className={`relative flex-1 min-w-[140px] sm:min-w-[155px] flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                            isActive
                              ? opt.activeBtnClass
                              : isInOrder
                              ? "bg-indigo-50/50 text-slate-800 border-indigo-300 ring-1 ring-indigo-400/30 hover:bg-indigo-50"
                              : "bg-slate-50/80 text-slate-700 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          {isInOrder && (
                            <span
                              className={`absolute -top-2 right-2 px-1.5 py-0 rounded-full text-[9.5px] font-black uppercase tracking-tight border ${
                                isActive
                                  ? "bg-white text-indigo-700 border-indigo-200 shadow-2xs"
                                  : "bg-indigo-600 text-white border-indigo-600"
                              }`}
                            >
                              In Order
                            </span>
                          )}
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-base leading-none shrink-0">{opt.icon}</span>
                            <div className="min-w-0">
                              <p className="text-xs sm:text-[13px] font-black leading-tight whitespace-nowrap">
                                {opt.label}
                              </p>
                              <p
                                className={`text-[11px] font-semibold whitespace-nowrap ${
                                  isActive ? "text-white/90" : "text-slate-500"
                                }`}
                              >
                                {opt.labelTh}
                              </p>
                            </div>
                          </div>
                          {countInMode > 0 && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-black shrink-0 ${
                                isActive ? "bg-white/25 text-white" : "bg-slate-200 text-slate-700"
                              }`}
                            >
                              {countInMode}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Category Filter Pills */}
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { id: "all", label: "All Items (ทั้งหมด)" },
                      { id: "tops", label: "Tops / Shirts" },
                      { id: "bottoms", label: "Bottoms / Pants" },
                      { id: "innerwear", label: "Innerwear / Socks" },
                      { id: "bedding", label: "Linens & Bedding" },
                      { id: "other", label: `Accessories & Custom (${customGarments.length + 2})` },
                    ].map((grp) => (
                      <button
                        key={grp.id}
                        type="button"
                        onClick={() => setSelectedGroup(grp.id as any)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          selectedGroup === grp.id
                            ? "bg-indigo-600 text-white shadow-2xs"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {grp.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Independently Scrollable Garment Grid (Full Height on Desktop, Readable & Unclipped!) */}
                <div className="flex-1 min-h-0 overflow-y-auto p-3 max-h-[340px] lg:max-h-none">
                  <div className="grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-4 gap-2.5">
                    {filteredPresets.map((preset) => {
                      const totalForPreset = draftChecklist.items
                        .filter((it) => it.garmentKey === preset.key)
                        .reduce((s, it) => s + (it.checkerQty || 0), 0);
                      const isCustomSaved = customGarmentKeys.has(preset.key);
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          onClick={() => handleTapPresetGarment(preset)}
                          className={`group relative flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                            totalForPreset > 0
                              ? "bg-indigo-50/90 border-indigo-400 ring-1 ring-indigo-500/20"
                              : "bg-white border-slate-200 hover:border-indigo-300 hover:bg-slate-50"
                          }`}
                        >
                          <ServiceItemVisual
                            name={preset.visualHint}
                            sizeClass="w-9 h-9"
                            selected={totalForPreset > 0}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-[13px] sm:text-sm font-extrabold text-slate-900 leading-snug">
                              {preset.name}
                            </p>
                            <p className="text-[11.5px] font-semibold text-slate-500 leading-snug">
                              {isCustomSaved ? "Saved Custom" : preset.nameTh}
                            </p>
                          </div>
                          {totalForPreset > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-xs font-black bg-indigo-600 text-white shrink-0">
                              ×{totalForPreset}
                            </span>
                          )}
                          {isCustomSaved && (
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={(e) => handleDeleteCustomGarment(e, preset.key)}
                              title="Remove saved custom preset"
                              className="opacity-0 group-hover:opacity-100 absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center shadow-xs hover:bg-rose-600 transition-opacity"
                            >
                              ×
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Pinned Custom Garment Input (Auto-Saves to System DB) */}
                <div className="p-2.5 border-t border-slate-100 bg-slate-50/90 shrink-0">
                  <div className="flex items-center gap-2">
                    <Input
                      value={customItemName}
                      onChange={(e) => setCustomItemName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddCustomGarment();
                        }
                      }}
                      placeholder="Add custom garment (e.g., Curtain, Baby Romper) — auto-saves to system..."
                      className="h-8 text-xs bg-white"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleAddCustomGarment}
                      className="h-8 text-xs font-bold gap-1 shrink-0 bg-white border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                    >
                      <Plus size={14} />
                      <span>Add & Save</span>
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* RIGHT PANE (Checker) / FULL CANVAS (Departments): Recorded Laundry Items */}
            <div
              className={`${
                isCheckerEditable ? "lg:col-span-5" : "lg:flex-1"
              } flex flex-col lg:min-h-0 bg-white rounded-xl border border-slate-200 shadow-2xs lg:overflow-hidden`}
            >
              {/* Sticky List Header + Department Checkbox Progress Bar */}
              <div className="p-3 border-b border-slate-100 space-y-2 shrink-0 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h4 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-800">
                      Recorded Items ({draftChecklist.items.length} lines • {totalCheckerPieces} pcs)
                    </h4>
                    {/* Treatment Breakdown Summary Pills */}
                    {TREATMENT_OPTIONS.map((opt) => {
                      const cnt = treatmentSummary[opt.id] || 0;
                      if (cnt <= 0) return null;
                      return (
                        <span
                          key={opt.id}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${opt.badgeClass}`}
                        >
                          <span>{opt.icon}</span>
                          <span>{cnt}</span>
                        </span>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5 text-[10.5px] font-bold px-2 py-1 rounded-lg bg-slate-100 text-slate-700">
                    <Shirt size={12} className={anyNeedsIroning ? "text-indigo-600" : "text-slate-400"} />
                    <span>
                      {allAreIronOnly
                        ? "Route: Ironing → Checker"
                        : anyNeedsIroning
                        ? `Route: Wash → Iron (${ironOrDryCleanPieces}) → Checker`
                        : "Route: Wash Only → Checker"}
                    </span>
                  </div>
                </div>

                {/* Department Check-Off Progress & Filter Bar */}
                {activeCheckDept && draftChecklist.items.length > 0 && (
                  <div className="p-2 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-black border ${
                            allPiecesChecked
                              ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                              : "bg-amber-100 text-amber-900 border-amber-300"
                          }`}
                        >
                          <CheckCircle2 size={13} />
                          <span>
                            Checked: {checkedPiecesCount} / {totalCheckerPieces} pcs
                          </span>
                        </span>
                        <span className="text-[11px] text-slate-500 font-semibold hidden sm:inline">
                          Tick each piece checkbox below as you check/handle the garment
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setOnlyUnchecked(false)}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                            !onlyUnchecked
                              ? "bg-slate-800 text-white"
                              : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                          }`}
                        >
                          All ({totalCheckerPieces})
                        </button>
                        <button
                          type="button"
                          onClick={() => setOnlyUnchecked(true)}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                            onlyUnchecked
                              ? "bg-amber-600 text-white"
                              : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                          }`}
                        >
                          Remaining ({Math.max(0, totalCheckerPieces - checkedPiecesCount)})
                        </button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleToggleAllChecked}
                          className="h-6 px-2 text-[11px] font-bold bg-white border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                        >
                          {allPiecesChecked ? "Uncheck All" : "✓ Check All"}
                        </Button>
                      </div>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-300"
                        style={{
                          width: `${Math.round(
                            (checkedPiecesCount / Math.max(1, totalCheckerPieces)) * 100
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Independently Scrollable Items List */}
              <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto p-3 space-y-2">
                {draftChecklist.items.length === 0 ? (
                  <div className="py-10 text-center text-slate-400 text-xs font-medium">
                    No items counted yet. Tap the garment buttons on the left as you pour out the laundry bag.
                  </div>
                ) : visibleChecklistItems.length === 0 ? (
                  <div className="py-10 text-center space-y-2">
                    <p className="text-emerald-700 text-sm font-black flex items-center justify-center gap-1.5">
                      <CheckCircle2 size={18} />
                      <span>All {draftChecklist.items.length} items checked!</span>
                    </p>
                    <button
                      type="button"
                      onClick={() => setOnlyUnchecked(false)}
                      className="text-xs font-bold text-indigo-600 hover:underline cursor-pointer"
                    >
                      Show all checked items
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {visibleChecklistItems.map((row) => {
                      const isExpanded = expandedRowId === row.id;
                      const rowTreatment: GarmentTreatment = row.treatment || defaultJobTreatment;
                      const tMeta = getTreatmentMeta(rowTreatment);
                      const verifyQty =
                        activeVerifyRole === "washer"
                          ? row.washerQty ?? row.checkerQty
                          : activeVerifyRole === "ironer"
                          ? row.ironerQty ?? row.checkerQty
                          : activeVerifyRole === "packer"
                          ? row.packerQty ?? row.checkerQty
                          : row.checkerQty;
                      const rowMismatch = activeVerifyRole !== null && verifyQty !== row.checkerQty;
                      const rowChecked = isRowCheckedForDept(row, activeCheckDept);

                      const isWashingStage =
                        draftChecklist.stage === "washing_verify" || draftChecklist.stage === "washing";
                      const isIroningStage =
                        draftChecklist.stage === "ironing_verify" || draftChecklist.stage === "ironing";
                      const pieceDetails = getPieceDetailsForRow(row);
                      const hasMultiplePieces = pieceDetails.length > 1;
                      const safeActivePieceIdx = isExpanded
                        ? Math.min(activePieceIndex, pieceDetails.length - 1)
                        : 0;
                      const activePiece = pieceDetails[safeActivePieceIdx] || {};
                      const taggedPiecesCount = pieceDetails.filter(
                        (p) => p.brand || p.color || p.note || (p.photos && p.photos.length > 0)
                      ).length;
                      const isNewBrandNotInDb =
                        Boolean(activePiece.brand?.trim()) &&
                        activePiece.brand!.trim().length >= 2 &&
                        !allBrands.some(
                          (b) => b.toLowerCase() === activePiece.brand!.trim().toLowerCase()
                        );

                      return (
                        <div
                          key={row.id}
                          className={`rounded-xl border transition-all ${
                            rowMismatch
                              ? "border-rose-400 bg-rose-50/60"
                              : activeCheckDept && rowChecked
                              ? "border-emerald-300 bg-emerald-50/60"
                              : isIroningStage && rowTreatment === "wash_only"
                              ? "border-slate-200 bg-slate-100/50 opacity-75"
                              : "border-slate-200 bg-slate-50/60 hover:border-slate-300"
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2 p-2.5">
                            {/* Left: Department Checkbox + Icon + Name + Treatment + Brand/Colour badges */}
                            <div className="flex items-start gap-2.5 min-w-[200px] flex-1">
                              {activeCheckDept && (
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={rowChecked}
                                  onClick={() => handleToggleRowChecked(row.id)}
                                  title={rowChecked ? "Mark as unchecked" : "Check off this item"}
                                  className={`w-7 h-7 rounded-lg border-2 flex items-center justify-center shrink-0 transition-all cursor-pointer ${
                                    rowChecked
                                      ? "bg-emerald-600 border-emerald-600 text-white shadow-xs"
                                      : "bg-white border-slate-300 hover:border-indigo-500 text-transparent"
                                  }`}
                                >
                                  <Check size={16} strokeWidth={3} />
                                </button>
                              )}
                              {draftChecklist.stage === "ready_for_delivery" && (
                                <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
                              )}

                              <ServiceItemVisual name={row.name} sizeClass="w-8 h-8" />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`text-sm sm:text-[15px] font-black ${
                                      activeCheckDept && rowChecked
                                        ? "text-emerald-900 line-through decoration-emerald-500/60"
                                        : "text-slate-900"
                                    }`}
                                  >
                                    {row.name}
                                  </span>
                                  {row.nameTh && row.nameTh !== row.name && (
                                    <span className="text-xs sm:text-[13px] font-semibold text-slate-500">
                                      ({row.nameTh})
                                    </span>
                                  )}

                                  {activeCheckDept && rowChecked && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-black px-1.5 py-0.5 rounded-full bg-emerald-600 text-white">
                                      ✓ Checked
                                    </span>
                                  )}

                                  {/* Treatment Badge / Selector */}
                                  {isCheckerEditable ? (
                                    <select
                                      value={rowTreatment}
                                      onChange={(e) =>
                                        updateRowField(row.id, {
                                          treatment: e.target.value as GarmentTreatment,
                                        })
                                      }
                                      className={`max-w-full text-[10.5px] font-extrabold px-2 py-0.5 rounded-full border cursor-pointer outline-none ${tMeta.badgeClass}`}
                                      title="Change service treatment for this item"
                                    >
                                      {TREATMENT_OPTIONS.map((opt) => (
                                        <option key={opt.id} value={opt.id}>
                                          {opt.icon} {opt.label} ({opt.labelTh})
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span
                                      className={`inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full border ${tMeta.badgeClass}`}
                                    >
                                      <span>{tMeta.icon}</span>
                                      <span>
                                        {tMeta.label} ({tMeta.labelTh})
                                      </span>
                                    </span>
                                  )}

                                  {/* Department-Specific Safety Warnings */}
                                  {isWashingStage && rowTreatment === "dry_clean" && (
                                    <span className="text-[10.5px] font-black px-2 py-0.5 rounded-md bg-purple-600 text-white">
                                      ⚠️ DRY CLEAN — ห้ามซักน้ำปกติ!
                                    </span>
                                  )}
                                  {isWashingStage && rowTreatment === "iron_only" && (
                                    <span className="text-[10.5px] font-black px-2 py-0.5 rounded-md bg-amber-500 text-white">
                                      🔥 IRON ONLY — ข้ามขั้นตอนซัก
                                    </span>
                                  )}
                                  {isIroningStage && rowTreatment === "wash_iron_hang" && (
                                    <span className="text-[10.5px] font-black px-2 py-0.5 rounded-md bg-teal-600 text-white">
                                      🧥 HANGER — รีดใส่ไม้แขวน
                                    </span>
                                  )}
                                  {isIroningStage && rowTreatment === "wash_only" && (
                                    <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-slate-200 text-slate-700">
                                      🧺 Wash Only — ไม่ต้องรีด
                                    </span>
                                  )}

                                  {!hasMultiplePieces && activePiece.brand && (
                                    <Badge variant="secondary" className="text-[10.5px] font-bold bg-indigo-100 text-indigo-800 border-indigo-200">
                                      🏷️ {activePiece.brand}
                                    </Badge>
                                  )}
                                  {!hasMultiplePieces && activePiece.color && (
                                    <Badge variant="secondary" className="text-[10.5px] font-bold bg-white text-slate-800 border border-slate-300">
                                      🎨 {activePiece.color}
                                    </Badge>
                                  )}
                                  {!hasMultiplePieces && activePiece.note && (
                                    <Badge variant="outline" className="text-[10.5px] font-semibold text-amber-800 bg-amber-50 border-amber-200">
                                      📝 {activePiece.note}
                                    </Badge>
                                  )}
                                  {!hasMultiplePieces && activePiece.photos && activePiece.photos.length > 0 && (
                                    <div className="inline-flex items-center gap-1">
                                      {activePiece.photos.map((url, photoIdx) => (
                                        <button
                                          key={url + photoIdx}
                                          type="button"
                                          onClick={() =>
                                            setPreviewPhoto({
                                              url,
                                              title: `${row.name} — Defect/Stain Photo`,
                                              note: activePiece.note,
                                            })
                                          }
                                          className="relative w-6 h-6 rounded-md overflow-hidden border border-amber-300 shadow-2xs hover:ring-2 hover:ring-indigo-400 cursor-pointer shrink-0"
                                          title="View defect / stain / damage photo"
                                        >
                                          <img
                                            src={url}
                                            alt="Defect"
                                            className="w-full h-full object-cover"
                                          />
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                  {isCheckerEditable && hasMultiplePieces && taggedPiecesCount > 0 && (
                                    <div className="w-full flex flex-wrap gap-1 pt-0.5">
                                      {pieceDetails.map((p, pIdx) => {
                                        const photoCount = p.photos?.length || 0;
                                        if (!p.brand && !p.color && !p.note && photoCount === 0) return null;
                                        const swatch = COLOR_SWATCHES.find((sw) => sw.label === p.color);
                                        return (
                                          <button
                                            key={pIdx}
                                            type="button"
                                            onClick={() => {
                                              if (isCheckerEditable) {
                                                setExpandedRowId(row.id);
                                                setActivePieceIndex(pIdx);
                                              } else if (p.photos && p.photos.length > 0) {
                                                setPreviewPhoto({
                                                  url: p.photos[0],
                                                  title: `${row.name} #${pIdx + 1} — Defect/Stain Photo`,
                                                  note: p.note,
                                                });
                                              }
                                            }}
                                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold border bg-white border-slate-200 text-slate-700 ${
                                              isCheckerEditable || photoCount > 0
                                                ? "hover:border-indigo-300 cursor-pointer"
                                                : "cursor-default"
                                            }`}
                                          >
                                            <span className="text-indigo-700 font-black">#{pIdx + 1}</span>
                                            {swatch && (
                                              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${swatch.dotClass}`} />
                                            )}
                                            {p.brand && <span>{p.brand}</span>}
                                            {p.color && <span className="text-slate-500">({p.color})</span>}
                                            {p.note && <span className="text-amber-700">📝 {p.note}</span>}
                                            {photoCount > 0 && (
                                              <span className="inline-flex items-center gap-0.5 text-rose-600 font-black">
                                                📷{photoCount}
                                              </span>
                                            )}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Right: Quantity Controls + Brand/Colour Toggle */}
                            <div className="flex items-center gap-1.5">
                              {/* Checker Qty Control */}
                              {isCheckerEditable ? (
                                <div className="flex items-center gap-1 bg-white px-1 py-0.5 rounded-lg border border-slate-200">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateRowField(row.id, { checkerQty: Math.max(0, row.checkerQty - 1) })
                                    }
                                    className="w-6 h-6 rounded-md bg-slate-100 hover:bg-slate-200 flex items-center justify-center font-black text-slate-700 cursor-pointer"
                                  >
                                    <Minus size={12} />
                                  </button>
                                  <input
                                    type="number"
                                    min={1}
                                    value={row.checkerQty}
                                    onChange={(e) =>
                                      updateRowField(row.id, {
                                        checkerQty: Math.max(1, parseInt(e.target.value, 10) || 1),
                                      })
                                    }
                                    className="w-10 text-center font-black text-sm text-indigo-700 bg-transparent focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => updateRowField(row.id, { checkerQty: row.checkerQty + 1 })}
                                    className="w-6 h-6 rounded-md bg-indigo-50 hover:bg-indigo-100 flex items-center justify-center font-black text-indigo-700 cursor-pointer"
                                  >
                                    <Plus size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => updateRowField(row.id, { checkerQty: row.checkerQty + 5 })}
                                    className="px-1.5 h-6 rounded-md bg-indigo-100/80 hover:bg-indigo-200 text-[10px] font-black text-indigo-800 cursor-pointer"
                                    title="Add +5"
                                  >
                                    +5
                                  </button>
                                </div>
                              ) : (
                                <div className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-700">
                                  Checker: <strong className="text-indigo-700 text-sm">×{row.checkerQty}</strong>
                                </div>
                              )}

                              {/* Department Counter-Check Control (Washer / Ironer / Packer) */}
                              {activeVerifyRole && (
                                <div
                                  className={`flex items-center gap-1 px-2 py-1 rounded-lg border ${
                                    rowMismatch
                                      ? "bg-rose-100 border-rose-400 text-rose-900"
                                      : "bg-emerald-50 border-emerald-300 text-emerald-900"
                                  }`}
                                >
                                  <span className="text-[10px] font-bold uppercase mr-1">
                                    {activeVerifyRole === "washer"
                                      ? "Wash:"
                                      : activeVerifyRole === "ironer"
                                      ? "Iron:"
                                      : "Final:"}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextVal = Math.max(0, verifyQty - 1);
                                      if (activeVerifyRole === "washer") updateRowField(row.id, { washerQty: nextVal });
                                      if (activeVerifyRole === "ironer") updateRowField(row.id, { ironerQty: nextVal });
                                      if (activeVerifyRole === "packer") updateRowField(row.id, { packerQty: nextVal });
                                    }}
                                    className="w-6 h-6 rounded bg-white hover:bg-slate-100 flex items-center justify-center font-bold cursor-pointer"
                                  >
                                    <Minus size={12} />
                                  </button>
                                  <span className="w-7 text-center font-black text-sm">{verifyQty}</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextVal = verifyQty + 1;
                                      if (activeVerifyRole === "washer") updateRowField(row.id, { washerQty: nextVal });
                                      if (activeVerifyRole === "ironer") updateRowField(row.id, { ironerQty: nextVal });
                                      if (activeVerifyRole === "packer") updateRowField(row.id, { packerQty: nextVal });
                                    }}
                                    className="w-6 h-6 rounded bg-white hover:bg-slate-100 flex items-center justify-center font-bold cursor-pointer"
                                  >
                                    <Plus size={12} />
                                  </button>
                                </div>
                              )}

                              {isCheckerEditable && (
                                <>
                                  {/* Brand & Colour Button (Checker Only) */}
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      if (isExpanded) {
                                        setExpandedRowId(null);
                                      } else {
                                        setExpandedRowId(row.id);
                                        setActivePieceIndex(0);
                                      }
                                    }}
                                    className={`h-7 px-2 text-[11px] font-bold gap-1 ${
                                      taggedPiecesCount > 0
                                        ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                                        : "text-slate-600"
                                    }`}
                                    title="Brand, Colour & Defect Note"
                                  >
                                    <Palette size={12} />
                                    <span className="hidden xl:inline">Brand / Colour</span>
                                    {hasMultiplePieces && (
                                      <span className="px-1 py-0 rounded bg-indigo-100 text-indigo-700 text-[10px] font-black">
                                        {taggedPiecesCount}/{pieceDetails.length}
                                      </span>
                                    )}
                                  </Button>

                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleDuplicateVariantRow(row)}
                                    className="h-7 px-1.5 text-xs text-indigo-600 hover:bg-indigo-50"
                                    title="Split / Add another Brand or Colour of this item"
                                  >
                                    <Copy size={12} />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => removeRow(row.id)}
                                    className="h-7 px-1.5 text-xs text-rose-500 hover:bg-rose-50"
                                    title="Remove line"
                                  >
                                    <Trash2 size={12} />
                                  </Button>
                                </>
                              )}
                            </div>
                          </div>

                          {/* Department Per-Piece Breakdown & Individual Checkboxes when Qty > 1 */}
                          {!isCheckerEditable && hasMultiplePieces && (
                            <div className="px-3 pb-3 pt-2 border-t border-slate-200/80 bg-white/90 rounded-b-xl">
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                {pieceDetails.map((p, pIdx) => {
                                  const pieceChecked = isPieceCheckedForDept(p, row, activeCheckDept);
                                  if (activeCheckDept && onlyUnchecked && pieceChecked) return null;
                                  const swatch = COLOR_SWATCHES.find((sw) => sw.label === p.color);
                                  const photos = p.photos || [];
                                  return (
                                    <div
                                      key={pIdx}
                                      onClick={() => {
                                        if (activeCheckDept) handleTogglePieceChecked(row.id, pIdx);
                                      }}
                                      className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border transition-all ${
                                        activeCheckDept ? "cursor-pointer" : ""
                                      } ${
                                        activeCheckDept && pieceChecked
                                          ? "bg-emerald-50/90 border-emerald-300"
                                          : "bg-slate-50/80 border-slate-200 hover:border-indigo-300 hover:bg-white"
                                      }`}
                                    >
                                      <div className="flex items-center gap-2 min-w-0 flex-1">
                                        {activeCheckDept && (
                                          <button
                                            type="button"
                                            role="checkbox"
                                            aria-checked={pieceChecked}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleTogglePieceChecked(row.id, pIdx);
                                            }}
                                            className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-all cursor-pointer ${
                                              pieceChecked
                                                ? "bg-emerald-600 border-emerald-600 text-white shadow-2xs"
                                                : "bg-white border-slate-300 hover:border-indigo-500 text-transparent"
                                            }`}
                                          >
                                            <Check size={14} strokeWidth={3} />
                                          </button>
                                        )}
                                        {draftChecklist.stage === "ready_for_delivery" && (
                                          <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                                        )}
                                        <div className="min-w-0 flex-1">
                                          <div className="flex flex-wrap items-center gap-1">
                                            <span
                                              className={`text-xs font-black ${
                                                activeCheckDept && pieceChecked
                                                  ? "text-emerald-900 line-through decoration-emerald-500/60"
                                                  : "text-slate-900"
                                              }`}
                                            >
                                              #{pIdx + 1} {row.name}
                                            </span>
                                            {p.brand && (
                                              <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                                                🏷️ {p.brand}
                                              </span>
                                            )}
                                            {p.color && (
                                              <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-white border border-slate-200 text-slate-700 text-[10px] font-bold">
                                                {swatch && (
                                                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${swatch.dotClass}`} />
                                                )}
                                                <span>{p.color}</span>
                                              </span>
                                            )}
                                            {!p.brand && !p.color && (
                                              <span className="text-[10px] text-slate-400 font-medium">
                                                No brand/colour
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      </div>

                                      {/* Clickable Defect / Stain Photo Thumbnails */}
                                      {photos.length > 0 && (
                                        <div
                                          className="flex items-center gap-1 shrink-0"
                                          onClick={(e) => e.stopPropagation()}
                                        >
                                          {photos.map((photoUrl, pPhotoIdx) => (
                                            <button
                                              key={photoUrl + pPhotoIdx}
                                              type="button"
                                              onClick={() =>
                                                setPreviewPhoto({
                                                  url: photoUrl,
                                                  title: `${row.name} #${pIdx + 1} — Defect / Stain Photo`,
                                                  note: [p.brand, p.color].filter(Boolean).join(" • ") || undefined,
                                                })
                                              }
                                              className="w-8 h-8 rounded-md overflow-hidden border border-amber-300 shadow-2xs hover:ring-2 hover:ring-indigo-400 cursor-pointer shrink-0"
                                              title="Click to inspect defect/stain photo"
                                            >
                                              <img
                                                src={photoUrl}
                                                alt={`Defect #${pIdx + 1}`}
                                                className="w-full h-full object-cover"
                                              />
                                            </button>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* Expandable Brand, Colour & Condition Drawer (Checker Only) */}
                          {isCheckerEditable && isExpanded && (
                            <div className="px-3 pb-3 pt-2.5 border-t border-slate-200/80 bg-white rounded-b-xl space-y-2.5">
                              {/* Auto-Generated Per-Piece Selector when Qty > 1 */}
                              {hasMultiplePieces && (
                                <div className="p-2 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[10.5px] font-black uppercase tracking-wide text-slate-600">
                                      Select Piece to Tag ({taggedPiecesCount}/{pieceDetails.length} tagged):
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      {(activePiece.brand || activePiece.color || activePiece.note) && (
                                        <button
                                          type="button"
                                          onClick={() => applyPieceDetailToAll(row.id, activePiece)}
                                          className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 cursor-pointer"
                                          title="Copy current piece's Brand/Colour/Note to all pieces"
                                        >
                                          Apply #{safeActivePieceIdx + 1} to All {pieceDetails.length}
                                        </button>
                                      )}
                                      {safeActivePieceIdx < pieceDetails.length - 1 && (
                                        <button
                                          type="button"
                                          onClick={() => setActivePieceIndex(safeActivePieceIdx + 1)}
                                          className="px-2 py-0.5 rounded-md text-[10px] font-black bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
                                        >
                                          Next #{safeActivePieceIdx + 2} →
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                                    {pieceDetails.map((p, idx) => {
                                      const isPieceActive = idx === safeActivePieceIdx;
                                      const photoCount = p.photos?.length || 0;
                                      const hasTag = Boolean(p.brand || p.color || p.note || photoCount > 0);
                                      const swatch = COLOR_SWATCHES.find((sw) => sw.label === p.color);
                                      return (
                                        <button
                                          key={idx}
                                          type="button"
                                          onClick={() => setActivePieceIndex(idx)}
                                          className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-left transition-all cursor-pointer ${
                                            isPieceActive
                                              ? "bg-indigo-600 text-white border-indigo-600 shadow-xs ring-2 ring-indigo-500/20"
                                              : hasTag
                                              ? "bg-emerald-50/80 text-emerald-950 border-emerald-300 hover:bg-emerald-100/70"
                                              : "bg-white text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-slate-50"
                                          }`}
                                        >
                                          <div className="flex items-center gap-1.5 min-w-0">
                                            <span
                                              className={`text-[11px] font-black shrink-0 ${
                                                isPieceActive ? "text-indigo-100" : "text-indigo-700"
                                              }`}
                                            >
                                              #{idx + 1}
                                            </span>
                                            {swatch && (
                                              <span
                                                className={`w-2.5 h-2.5 rounded-full shrink-0 ${swatch.dotClass}`}
                                              />
                                            )}
                                            <span className="text-[11px] font-bold truncate">
                                              {hasTag
                                                ? [p.brand, p.color].filter(Boolean).join(" • ") ||
                                                  p.note ||
                                                  (photoCount > 0 ? `${photoCount} photo(s)` : "")
                                                : `${row.name} #${idx + 1}`}
                                            </span>
                                          </div>
                                          <div className="flex items-center gap-1 shrink-0">
                                            {photoCount > 0 && (
                                              <span
                                                className={`text-[10px] font-black ${
                                                  isPieceActive ? "text-amber-200" : "text-rose-600"
                                                }`}
                                              >
                                                📷{photoCount}
                                              </span>
                                            )}
                                            {hasTag && (
                                              <Check
                                                size={12}
                                                strokeWidth={3}
                                                className={
                                                  isPieceActive
                                                    ? "text-white shrink-0"
                                                    : "text-emerald-600 shrink-0"
                                                }
                                              />
                                            )}
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}

                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                                <div className="flex flex-col justify-end">
                                  <div className="flex items-center justify-between gap-1">
                                    <label className="text-[10.5px] font-bold text-slate-500 uppercase truncate">
                                      {hasMultiplePieces
                                        ? `#${safeActivePieceIdx + 1} Brand (ยี่ห้อ)`
                                        : "Brand (ยี่ห้อ)"}
                                    </label>
                                    {isNewBrandNotInDb && (
                                      <span className="text-[9.5px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded shrink-0">
                                        + Auto-saves
                                      </span>
                                    )}
                                  </div>
                                  <Input
                                    value={activePiece.brand || ""}
                                    onChange={(e) =>
                                      updateRowPieceDetail(row.id, safeActivePieceIdx, {
                                        brand: e.target.value,
                                      })
                                    }
                                    onBlur={() => {
                                      if (activePiece.brand?.trim()) {
                                        ensureBrandsSavedInDb([activePiece.brand]);
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" && activePiece.brand?.trim()) {
                                        e.preventDefault();
                                        ensureBrandsSavedInDb([activePiece.brand]);
                                      }
                                    }}
                                    placeholder="e.g. Uniqlo, Nike, Zara..."
                                    className="h-8 text-xs mt-0.5"
                                  />
                                </div>
                                <div className="flex flex-col justify-end">
                                  <label className="text-[10.5px] font-bold text-slate-500 uppercase truncate">
                                    {hasMultiplePieces
                                      ? `#${safeActivePieceIdx + 1} Colour (สีผ้า)`
                                      : "Colour (สีผ้า)"}
                                  </label>
                                  <Input
                                    value={activePiece.color || ""}
                                    onChange={(e) =>
                                      updateRowPieceDetail(row.id, safeActivePieceIdx, {
                                        color: e.target.value,
                                      })
                                    }
                                    placeholder="e.g. White, Black, Navy..."
                                    className="h-8 text-xs mt-0.5"
                                  />
                                </div>
                                <div className="flex flex-col justify-end">
                                  <label className="text-[10.5px] font-bold text-slate-500 uppercase truncate">
                                    {hasMultiplePieces
                                      ? `#${safeActivePieceIdx + 1} Defect / Stain Photo`
                                      : "Defect / Stain Photo (รูปตำหนิ)"}
                                  </label>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    {/* Camera Capture Button (opens rear camera on mobile/tablet) */}
                                    <label
                                      className={`flex-1 inline-flex items-center justify-center gap-1 h-8 px-2.5 rounded-lg text-[11px] font-black border transition-colors ${
                                        uploadingPhotoKey === `${row.id}:${safeActivePieceIdx}`
                                          ? "bg-slate-100 text-slate-400 border-slate-200 cursor-wait"
                                          : "bg-amber-600 hover:bg-amber-700 text-white border-amber-700 cursor-pointer shadow-2xs"
                                      }`}
                                      title="Take photo of stain, defect, or damage"
                                    >
                                      {uploadingPhotoKey === `${row.id}:${safeActivePieceIdx}` ? (
                                        <Loader2 size={13} className="animate-spin" />
                                      ) : (
                                        <Camera size={13} />
                                      )}
                                      <span className="truncate">Take Photo</span>
                                      <input
                                        type="file"
                                        accept="image/*"
                                        capture="environment"
                                        disabled={uploadingPhotoKey === `${row.id}:${safeActivePieceIdx}`}
                                        onChange={(e) => {
                                          handleUploadDefectPhotos(
                                            row.id,
                                            safeActivePieceIdx,
                                            e.target.files
                                          );
                                          e.target.value = "";
                                        }}
                                        className="hidden"
                                      />
                                    </label>

                                    {/* Gallery / File Picker Button */}
                                    <label
                                      className={`inline-flex items-center justify-center gap-1 h-8 px-2 rounded-lg text-[11px] font-bold border transition-colors shrink-0 ${
                                        uploadingPhotoKey === `${row.id}:${safeActivePieceIdx}`
                                          ? "bg-slate-100 text-slate-400 border-slate-200 cursor-wait"
                                          : "bg-white hover:bg-amber-50 text-amber-900 border-amber-300 cursor-pointer"
                                      }`}
                                      title="Upload photo from gallery/files"
                                    >
                                      <ImagePlus size={13} />
                                      <input
                                        type="file"
                                        accept="image/*"
                                        multiple
                                        disabled={uploadingPhotoKey === `${row.id}:${safeActivePieceIdx}`}
                                        onChange={(e) => {
                                          handleUploadDefectPhotos(
                                            row.id,
                                            safeActivePieceIdx,
                                            e.target.files
                                          );
                                          e.target.value = "";
                                        }}
                                        className="hidden"
                                      />
                                    </label>
                                  </div>
                                </div>
                              </div>

                              {/* Attached Defect / Stain / Damage Photo Thumbnails */}
                              {activePiece.photos && activePiece.photos.length > 0 && (
                                <div className="flex flex-wrap gap-2 p-2 rounded-xl bg-amber-50/60 border border-amber-200/80">
                                  {activePiece.photos.map((photoUrl, pPhotoIdx) => (
                                    <div
                                      key={photoUrl + pPhotoIdx}
                                      className="group relative w-16 h-16 rounded-lg overflow-hidden border border-amber-300 bg-white shadow-2xs"
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPreviewPhoto({
                                            url: photoUrl,
                                            title: hasMultiplePieces
                                              ? `${row.name} #${safeActivePieceIdx + 1} — Defect Photo`
                                              : `${row.name} — Defect Photo`,
                                          })
                                        }
                                        className="w-full h-full block cursor-pointer"
                                        title="Click to zoom"
                                      >
                                        <img
                                          src={photoUrl}
                                          alt={`Defect ${pPhotoIdx + 1}`}
                                          className="w-full h-full object-cover"
                                        />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleRemoveDefectPhoto(
                                            row.id,
                                            safeActivePieceIdx,
                                            photoUrl
                                          )
                                        }
                                        title="Remove photo"
                                        className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-rose-600/90 hover:bg-rose-700 text-white flex items-center justify-center shadow-xs cursor-pointer"
                                      >
                                        <X size={11} strokeWidth={3} />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Quick Colour Swatches */}
                              <div className="space-y-1">
                                <span className="text-[10px] font-bold text-slate-400 uppercase">
                                  Quick Colour Tap{hasMultiplePieces ? ` (for #${safeActivePieceIdx + 1})` : ""}:
                                </span>
                                <div className="flex flex-wrap gap-1.5">
                                  {COLOR_SWATCHES.map((sw) => {
                                    const active = activePiece.color === sw.label;
                                    return (
                                      <button
                                        key={sw.label}
                                        type="button"
                                        onClick={() =>
                                          updateRowPieceDetail(row.id, safeActivePieceIdx, {
                                            color: active ? "" : sw.label,
                                          })
                                        }
                                        className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-bold border transition-all cursor-pointer ${
                                          active
                                            ? "bg-indigo-600 text-white border-indigo-600"
                                            : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                                        }`}
                                      >
                                        <span className={`w-3 h-3 rounded-full shrink-0 ${sw.dotClass}`} />
                                        <span>{sw.label} ({sw.labelTh})</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Quick Brand Chips (Presets + DB-Saved Brands) */}
                              <div className="space-y-1">
                                <span className="text-[10px] font-bold text-slate-400 uppercase">
                                  Quick Brand Tap{hasMultiplePieces ? ` (for #${safeActivePieceIdx + 1})` : ""} ({allBrands.length} in database):
                                </span>
                                <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pr-1">
                                  {allBrands.map((b) => {
                                    const active = activePiece.brand?.toLowerCase() === b.toLowerCase();
                                    return (
                                      <button
                                        key={b}
                                        type="button"
                                        onClick={() =>
                                          updateRowPieceDetail(row.id, safeActivePieceIdx, {
                                            brand: active ? "" : b,
                                          })
                                        }
                                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold border transition-all cursor-pointer ${
                                          active
                                            ? "bg-indigo-600 text-white border-indigo-600"
                                            : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                                        }`}
                                      >
                                        {b}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Discrepancy Return Reason Box */}
          {showDiscrepancyBox && activeVerifyRole && (
            <div className="shrink-0 p-3.5 rounded-xl bg-rose-50 border border-rose-300 space-y-2.5">
              <p className="text-xs font-black text-rose-800 flex items-center gap-1.5">
                <AlertTriangle size={15} />
                <span>Return Laundry Basket & Checklist to Checker for Recheck</span>
              </p>
              <Input
                value={discrepancyReason}
                onChange={(e) => setDiscrepancyReason(e.target.value)}
                placeholder="Specify what was mismatched (e.g. Found 9 Polos instead of 10, 1 White Shirt extra)..."
                className="bg-white text-xs h-9 border-rose-200"
              />
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowDiscrepancyBox(false)}
                  className="text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isSaving}
                  onClick={() =>
                    handleReturnToCheckerForRecheck(
                      activeVerifyRole === "washer"
                        ? "washing"
                        : activeVerifyRole === "ironer"
                        ? "ironing"
                        : "packing"
                    )
                  }
                  className="bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold gap-1.5"
                >
                  <RotateCcw size={14} />
                  <span>Confirm Return to Checker (ส่งกลับให้จุดตรวจนับใหม่)</span>
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Footer Department Action Bar */}
        <div className="px-3.5 sm:px-5 py-3 bg-white border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSaving}
              onClick={() => persistChecklist(draftChecklist, undefined, "Checklist progress saved")}
              className="h-9 text-xs sm:text-[13px] font-bold"
            >
              Save Draft
            </Button>
            {saveStatus === "saving" && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600">
                <Loader2 size={12} className="animate-spin" />
                Saving...
              </span>
            )}
            {saveStatus === "saved" && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600">
                <CheckCircle2 size={12} />
                Auto-saved
              </span>
            )}
            {saveStatus === "error" && (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => persistChecklist(draftChecklist, undefined, "Checklist saved!")}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:text-rose-700 hover:underline disabled:opacity-50 cursor-pointer"
                title="Click to retry saving checklist"
              >
                <AlertTriangle size={12} />
                Save failed — Retry
              </button>
            )}
            <span className="text-xs sm:text-sm text-slate-600 font-semibold">
              Total:{" "}
              <strong className="text-slate-900 font-black">{totalCheckerPieces} items</strong>
              {activeCheckDept && totalCheckerPieces > 0 && (
                <>
                  {" "}
                  • Checked:{" "}
                  <strong
                    className={
                      allPiecesChecked ? "text-emerald-600 font-black" : "text-amber-600 font-black"
                    }
                  >
                    {checkedPiecesCount}/{totalCheckerPieces} pcs
                  </strong>
                </>
              )}
              {activeVerifyRole && (
                <>
                  {" "}
                  • Verified:{" "}
                  <strong
                    className={
                      hasCountMismatch ? "text-rose-600 font-black" : "text-emerald-600 font-black"
                    }
                  >
                    {totalVerifiedPieces} items
                  </strong>
                </>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {/* STAGE 1: CHECKER ACTIONS */}
            {isCheckerEditable && (
              <Button
                type="button"
                disabled={isSaving || totalCheckerPieces === 0}
                onClick={handlePassToWashing}
                className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black gap-1.5 px-4 h-auto min-h-9 py-2 whitespace-normal text-center leading-snug w-full sm:w-auto"
              >
                <span>
                  {allAreIronOnly
                    ? "Pass Iron-Only Order Directly to Ironing Dept (ส่งแผนกรีดทันที)"
                    : "Pass to Washing Dept (ส่งแผนกซักตรวจนับ)"}
                </span>
                <ArrowRight size={15} className="shrink-0" />
              </Button>
            )}

            {/* STAGE 2A: WASHING COUNTER-CHECK */}
            {draftChecklist.stage === "washing_verify" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSaving}
                  onClick={() => setShowDiscrepancyBox(true)}
                  className="border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-bold gap-1.5 h-auto min-h-9 py-2 whitespace-normal text-center leading-snug w-full sm:w-auto"
                >
                  <RotateCcw size={14} className="shrink-0" />
                  <span>Mismatch → Return to Checker (ส่งกลับจุดตรวจนับ)</span>
                </Button>
                <Button
                  type="button"
                  disabled={isSaving}
                  onClick={handleVerifyAndStartWashing}
                  className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-black gap-1.5 px-4 h-auto min-h-9 py-2 whitespace-normal text-center leading-snug w-full sm:w-auto"
                >
                  <CheckCircle2 size={15} className="shrink-0" />
                  <span>Verify All Match & Start Washing (ครบถูกต้อง • เริ่มซัก)</span>
                </Button>
              </>
            )}

            {/* STAGE 2B: WASHING IN PROGRESS -> AUTO-ROUTE BASED ON RECORDED TREATMENTS */}
            {draftChecklist.stage === "washing" && (
              <Button
                type="button"
                disabled={isSaving}
                onClick={() => handleFinishWashingPassNext(anyNeedsIroning)}
                className={`${
                  anyNeedsIroning
                    ? "bg-indigo-600 hover:bg-indigo-700"
                    : "bg-teal-600 hover:bg-teal-700"
                } text-white text-xs font-black gap-1.5 px-4 h-auto min-h-9 py-2 whitespace-normal text-center leading-snug w-full sm:w-auto`}
              >
                {anyNeedsIroning ? <Shirt size={15} className="shrink-0" /> : <PackageCheck size={15} className="shrink-0" />}
                <span>
                  {anyNeedsIroning
                    ? `Washing Done → Send to Ironing Dept (${ironOrDryCleanPieces} pcs need Iron/Press)`
                    : "Washing Done (Wash Only) → Return All Items to Checker for Delivery Prep (ส่งกลับ Checker เตรียมส่ง)"}
                </span>
                <ArrowRight size={15} className="shrink-0" />
              </Button>
            )}

            {/* STAGE 3A: IRONING COUNTER-CHECK */}
            {draftChecklist.stage === "ironing_verify" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSaving}
                  onClick={() => setShowDiscrepancyBox(true)}
                  className="border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-bold gap-1.5 h-auto min-h-9 py-2 whitespace-normal text-center leading-snug w-full sm:w-auto"
                >
                  <RotateCcw size={14} className="shrink-0" />
                  <span>Mismatch → Return to Checker</span>
                </Button>
                <Button
                  type="button"
                  disabled={isSaving}
                  onClick={handleVerifyAndStartIroning}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black gap-1.5 px-4 h-auto min-h-9 py-2 whitespace-normal text-center leading-snug w-full sm:w-auto"
                >
                  <CheckCircle2 size={15} className="shrink-0" />
                  <span>Verify Count & Start Ironing (เริ่มรีด)</span>
                </Button>
              </>
            )}

            {/* STAGE 3B: IRONING IN PROGRESS -> RETURN ALL ITEMS TO CHECKER FOR DELIVERY PREP */}
            {draftChecklist.stage === "ironing" && (
              <Button
                type="button"
                disabled={isSaving}
                onClick={handleFinishIroningPassToPacking}
                className="bg-teal-600 hover:bg-teal-700 text-white text-xs font-black gap-1.5 px-4 h-auto min-h-9 py-2 whitespace-normal text-center leading-snug w-full sm:w-auto"
              >
                <PackageCheck size={15} className="shrink-0" />
                <span>All Departments Done → Return to Checker for Delivery Prep (ส่งกลับ Checker เตรียมส่งไรเดอร์)</span>
              </Button>
            )}

            {/* STAGE 4: BACK TO CHECKER — FINAL COUNT & PREPARE FOR DELIVERY */}
            {draftChecklist.stage === "packing_verify" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSaving}
                  onClick={() => setShowDiscrepancyBox(true)}
                  className="border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-bold gap-1.5 h-auto min-h-9 py-2 whitespace-normal text-center leading-snug w-full sm:w-auto"
                >
                  <RotateCcw size={14} className="shrink-0" />
                  <span>Missing Item → Flag for Recheck (ของไม่ครบ)</span>
                </Button>
                <Button
                  type="button"
                  disabled={isSaving}
                  onClick={handleConfirmFinalPackingReady}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black gap-1.5 px-4 h-auto min-h-9 py-2 whitespace-normal text-center leading-snug w-full sm:w-auto"
                >
                  <CheckCircle2 size={15} className="shrink-0" />
                  <span>Checker Final Count Verified → Ready for Delivery Rider (Checker ตรวจนับครบ • พร้อมส่งไรเดอร์)</span>
                </Button>
              </>
            )}

            {/* STAGE 5: READY FOR DELIVERY */}
            {draftChecklist.stage === "ready_for_delivery" && (
              <div className="flex items-center gap-2">
                <span className="text-xs font-black text-emerald-700 flex items-center gap-1 bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-200">
                  <CheckCircle2 size={14} />
                  All {totalCheckerPieces} pcs Packed & Verified Ready for Delivery
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setDraftChecklist((prev) =>
                      prev ? { ...prev, stage: "checking" } : prev
                    )
                  }
                  className="text-xs"
                >
                  Re-open Count
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* Full-Screen Defect / Stain / Damage Photo Lightbox */}
        {previewPhoto && (
          <div
            className="fixed inset-0 z-[100] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setPreviewPhoto(null)}
          >
            <div
              className="relative max-w-3xl w-full bg-slate-900 rounded-2xl overflow-hidden border border-slate-700 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 px-4 py-3 bg-slate-900/95 border-b border-slate-800">
                <div className="min-w-0">
                  <p className="text-sm font-black text-white truncate">{previewPhoto.title}</p>
                  {previewPhoto.note && (
                    <p className="text-xs font-semibold text-amber-300 truncate">
                      📝 {previewPhoto.note}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewPhoto(null)}
                  className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center cursor-pointer shrink-0"
                  title="Close preview"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="bg-black flex items-center justify-center max-h-[78vh] overflow-auto">
                <img
                  src={previewPhoto.url}
                  alt={previewPhoto.title}
                  className="max-w-full max-h-[78vh] object-contain"
                />
              </div>
            </div>
          </div>
        )}
      </div>
  );
}

interface LaundryChecklistDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  job: Job | null;
  actorName?: string;
  onSubStatusChange?: (newSubStatus: "billing" | "wash" | "dry" | "iron" | "ready") => void;
}

export function LaundryChecklistDialog({
  open,
  onOpenChange,
  job,
  actorName = "Staff",
  onSubStatusChange,
}: LaundryChecklistDialogProps) {
  const flushRef = useRef<(() => Promise<void>) | null>(null);
  if (!job) return null;
  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      void flushRef.current?.();
    }
    onOpenChange(nextOpen);
  };
  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent className="w-[100vw] max-w-[100vw] h-[100dvh] max-h-[100dvh] rounded-none sm:w-[98vw] sm:max-w-[98vw] 2xl:max-w-[1600px] sm:h-[95vh] sm:max-h-[95vh] sm:rounded-2xl flex flex-col p-0 overflow-hidden bg-slate-50 border-slate-200">
        <DialogHeader className="sr-only">
          <DialogTitle>Laundry Item Count & Department Handoff</DialogTitle>
        </DialogHeader>
        <LaundryChecklistWorkspace
          job={job}
          actorName={actorName}
          onSubStatusChange={onSubStatusChange}
          isStandalonePage={false}
          flushRef={flushRef}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * Full-page Floor Operations Board for Checker, Washing, Ironing, and Packing staff
 */
interface AdminLaundryChecklistBoardProps {
  jobs: Job[];
  shops: ShopLocation[];
  actorName?: string;
  defaultBranchId?: string | null;
  onOpenOrderDialog?: (job: Job) => void;
}

export function AdminLaundryChecklistBoard({
  jobs,
  shops,
  actorName = "Staff",
  defaultBranchId,
  onOpenOrderDialog,
}: AdminLaundryChecklistBoardProps) {
  const settings = useSyncExternalStore(
    settingsStore.subscribe,
    settingsStore.getSnapshot,
    settingsStore.getSnapshot
  );

  const { staffOptions, activeOperator, selectOperator } = useChecklistStaffDirectory(actorName);

  const [selectedStageTab, setSelectedStageTab] = useState<
    "all" | "recheck" | "checker" | "washing" | "ironing" | "packing" | "ready"
  >("all");
  const [branchFilter, setBranchFilter] = useState<string>(() =>
    defaultBranchId && defaultBranchId !== "all" ? defaultBranchId : "all"
  );
  const hasManualBranchRef = useRef(false);
  useEffect(() => {
    if (
      !hasManualBranchRef.current &&
      defaultBranchId &&
      defaultBranchId !== "all" &&
      shops.some((s) => s.id === defaultBranchId)
    ) {
      setBranchFilter(defaultBranchId);
    }
  }, [defaultBranchId, shops]);

  const [searchQuery, setSearchQuery] = useState("");
  const [activeChecklistJobId, setActiveChecklistJobId] = useState<string | null>(null);
  const [claimingJobId, setClaimingJobId] = useState<string | null>(null);

  const activeChecklistJob = useMemo(
    () => (activeChecklistJobId ? jobs.find((j) => j.id === activeChecklistJobId) || null : null),
    [jobs, activeChecklistJobId]
  );

  const handleStartOrderCard = async (job: Job) => {
    setClaimingJobId(job.id);
    try {
      await claimAndStartChecklistOrder(job, settings, activeOperator);
      toast.success(`${activeOperator.name} started managing order ${job.billNo || formatJobDisplayId(job.id)}!`);
      setActiveChecklistJobId(job.id);
    } catch (err: any) {
      toast.error(err?.message || "Failed to start order");
    } finally {
      setClaimingJobId(null);
    }
  };

  const activeLaundryJobs = useMemo(() => {
    return jobs
      .filter((j) => {
        if (j.status === "cancel" || j.status === "return" || j.status === "topup") return false;
        // Include active orders in billing, pickup (inbound), delivery, or recently created
        return j.status === "billing" || j.status === "delivery" || j.status === "pickup";
      })
      .map((job) => {
        const checklist = parseJobChecklist(job, settings);
        const effectiveStage = resolveEffectiveChecklistStage(job, checklist);
        return { job, checklist, effectiveStage };
      });
  }, [jobs, settings]);

  const counts = useMemo(() => {
    const c = { all: 0, recheck: 0, checker: 0, washing: 0, ironing: 0, packing: 0, ready: 0 };
    for (const row of activeLaundryJobs) {
      if (branchFilter !== "all" && row.job.branchId !== branchFilter) continue;
      c.all++;
      if (row.effectiveStage === "recheck_required") c.recheck++;
      else if (row.effectiveStage === "checking") c.checker++;
      else if (row.effectiveStage === "washing_verify" || row.effectiveStage === "washing") c.washing++;
      else if (row.effectiveStage === "ironing_verify" || row.effectiveStage === "ironing") c.ironing++;
      else if (row.effectiveStage === "packing_verify") c.packing++;
      else if (row.effectiveStage === "ready_for_delivery") c.ready++;
    }
    return c;
  }, [activeLaundryJobs, branchFilter]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeLaundryJobs.filter(({ job, checklist, effectiveStage }) => {
      if (branchFilter !== "all" && job.branchId !== branchFilter) return false;
      if (selectedStageTab === "recheck" && effectiveStage !== "recheck_required") return false;
      if (selectedStageTab === "checker" && effectiveStage !== "checking" && effectiveStage !== "recheck_required")
        return false;
      if (selectedStageTab === "washing" && effectiveStage !== "washing_verify" && effectiveStage !== "washing")
        return false;
      if (selectedStageTab === "ironing" && effectiveStage !== "ironing_verify" && effectiveStage !== "ironing")
        return false;
      if (selectedStageTab === "packing" && effectiveStage !== "packing_verify") return false;
      if (selectedStageTab === "ready" && effectiveStage !== "ready_for_delivery") return false;

      if (!q) return true;
      const billMatch = (job.billNo || formatJobDisplayId(job.id)).toLowerCase().includes(q);
      const custMatch = (job.customerName || "").toLowerCase().includes(q) || (job.customerPhone || "").includes(q);
      const itemMatch = (checklist?.items || []).some(
        (it) =>
          it.name.toLowerCase().includes(q) ||
          (it.brand || "").toLowerCase().includes(q) ||
          (it.color || "").toLowerCase().includes(q)
      );
      return billMatch || custMatch || itemMatch;
    });
  }, [activeLaundryJobs, branchFilter, selectedStageTab, searchQuery]);

  return (
    <div className="p-4 sm:p-6 space-y-5">
      {/* Top Department Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
              <ClipboardCheck className="text-indigo-600" size={22} />
              <span>Laundry Item Count & Department QC Board (ระบบตรวจนับผ้าแยกแผนก)</span>
            </h2>
            <p className="text-xs text-slate-500 font-medium">
              1. Checker pours & counts items (Treatment/Brand/Colour) → 2. Washing Dept → 3. Ironing Dept (if needed) → 4. All items return to Checker to prepare for Delivery Rider
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Active Employee Selector for Clicking to Start Orders */}
            <div className="flex items-center gap-1.5 bg-indigo-50 border border-indigo-200 rounded-xl px-2.5 py-1">
              <UserCheck size={14} className="text-indigo-600 shrink-0" />
              <span className="text-[11px] font-bold text-indigo-900">Employee:</span>
              <select
                value={activeOperator.id}
                onChange={(e) => selectOperator(e.target.value)}
                className="h-7 rounded-lg bg-white border border-indigo-200 px-2 text-xs font-extrabold text-slate-800 outline-none"
              >
                {staffOptions.map((op) => (
                  <option key={op.id} value={op.id}>
                    {op.name} ({op.department || op.role})
                  </option>
                ))}
              </select>
            </div>

            <div className="relative w-56">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search bill, customer, staff..."
                className="pl-8 h-9 text-xs"
              />
            </div>
            <select
              value={branchFilter}
              onChange={(e) => {
                hasManualBranchRef.current = true;
                setBranchFilter(e.target.value);
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700"
            >
              <option value="all">All Branches</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Dedicated Department Pages Quick Launch Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
            <Users size={14} className="text-indigo-600" />
            <span>Open Dedicated Standalone Department Page (หน้าจอแยกตามแผนก):</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { label: "1. Checker Page", href: "/item-check/checker", color: "bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200" },
              { label: "2. Washing Dept Page", href: "/item-check/washing", color: "bg-blue-100 text-blue-900 border-blue-300 hover:bg-blue-200" },
              { label: "3. Ironing Dept Page", href: "/item-check/ironing", color: "bg-violet-100 text-violet-900 border-violet-300 hover:bg-violet-200" },
              { label: "4. Checker Delivery Prep Page", href: "/item-check/delivery-prep", color: "bg-teal-100 text-teal-900 border-teal-300 hover:bg-teal-200" },
            ].map((d) => (
              <a
                key={d.href}
                href={d.href}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-extrabold transition-colors ${d.color}`}
              >
                <span>{d.label}</span>
                <ExternalLink size={11} />
              </a>
            ))}
          </div>
        </div>

        {/* Stage Tabs */}
        <div className="flex flex-wrap gap-2">
          {[
            { id: "all", label: `All Active (${counts.all})`, badge: "" },
            ...(counts.recheck > 0
              ? [{ id: "recheck", label: `⚠️ Returned for Recheck (${counts.recheck})`, badge: "bg-rose-600 text-white" }]
              : []),
            { id: "checker", label: `1. Checker Initial Count (${counts.checker + counts.recheck})`, badge: "" },
            { id: "washing", label: `2. Washing Dept (${counts.washing})`, badge: "" },
            { id: "ironing", label: `3. Ironing Dept (${counts.ironing})`, badge: "" },
            { id: "packing", label: `4. Back to Checker — Delivery Prep (${counts.packing})`, badge: "" },
            { id: "ready", label: `5. Ready for Riders (${counts.ready})`, badge: "" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSelectedStageTab(tab.id as any)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                selectedStageTab === tab.id
                  ? "bg-indigo-600 text-white shadow-xs"
                  : tab.id === "recheck"
                  ? "bg-rose-100 text-rose-800 border border-rose-300 animate-pulse"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Cards Grid */}
      {filteredRows.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
          <ClipboardCheck size={36} className="mx-auto text-slate-300" />
          <p className="text-sm font-bold text-slate-700">No laundry loads in this stage</p>
          <p className="text-xs text-slate-400">Select another department tab above or clear your search filter.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredRows.map(({ job, checklist, effectiveStage }) => {
            const meta = getStageMeta(effectiveStage);
            const totalPieces = (checklist?.items || []).reduce(
              (sum, it) => sum + (Number(it.checkerQty) || 0),
              0
            );
            const requiresIron = checklist
              ? checklist.requiresIroning
              : detectJobRequiresIroning(job);

            return (
              <div
                key={job.id}
                className={`bg-white rounded-2xl border p-4 flex flex-col justify-between gap-3 shadow-2xs transition-all hover:shadow-md ${
                  effectiveStage === "recheck_required"
                    ? "border-rose-400 ring-2 ring-rose-500/20"
                    : "border-slate-200"
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-black text-indigo-700">
                          {job.billNo || formatJobDisplayId(job.id)}
                        </span>
                        <span className={`text-[10.5px] font-bold px-2.5 py-0.5 rounded-full border ${meta.badgeClass}`}>
                          {meta.labelTh}
                        </span>
                      </div>
                      <p className="text-sm font-extrabold text-slate-900 mt-1">
                        {job.customerName || "Walk-in Customer"}
                      </p>
                      <p className="text-xs text-slate-500 font-medium">
                        {job.customerPhone || "No phone"}
                        {job.weight ? ` • ${job.weight} kg` : ""}
                        {requiresIron ? " • 👔 Needs Ironing" : " • 📦 Wash & Fold"}
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="px-2.5 py-1 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800">
                        <p className="text-[10px] font-bold uppercase leading-none">Pieces</p>
                        <p className="text-base font-black leading-tight">{totalPieces}</p>
                      </div>
                    </div>
                  </div>

                  {/* Employee Ownership & Department Staff Status Box */}
                  {(() => {
                    const deptKey = getStageDepartmentKey(effectiveStage);
                    const deptMeta = getDepartmentStageLabel(deptKey);
                    const activeAssignee =
                      checklist?.activeAssignee && checklist.activeAssignee.departmentStage === deptKey
                        ? checklist.activeAssignee
                        : checklist?.departmentAssignees?.[deptKey] || null;
                    const assignees = checklist?.departmentAssignees || {};

                    return (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-1.5">
                        {activeAssignee ? (
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-black text-indigo-800">
                              <UserCheck size={14} className="text-indigo-600 shrink-0" />
                              <span>
                                Managed by: <strong className="text-indigo-950">{activeAssignee.staffName}</strong>
                                {activeAssignee.staffDepartment
                                  ? ` (${activeAssignee.staffDepartment})`
                                  : activeAssignee.staffRole
                                  ? ` (${activeAssignee.staffRole})`
                                  : ""}
                              </span>
                            </span>
                            <span className="text-[10.5px] font-bold text-slate-500">
                              {new Date(activeAssignee.startedAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2 text-xs font-bold text-amber-800">
                            <span>⏳ Waiting for {deptMeta.title} employee to click &amp; start</span>
                          </div>
                        )}

                        {(assignees.checker || assignees.washing || assignees.ironing || assignees.delivery_prep) && (
                          <div className="flex flex-wrap gap-1 pt-1 border-t border-slate-200/70 text-[10px] font-bold text-slate-600">
                            {assignees.checker && (
                              <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200">
                                1. Checker: <strong>{assignees.checker.staffName}</strong>
                              </span>
                            )}
                            {assignees.washing && (
                              <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200">
                                2. Wash: <strong>{assignees.washing.staffName}</strong>
                              </span>
                            )}
                            {assignees.ironing && (
                              <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200">
                                3. Iron: <strong>{assignees.ironing.staffName}</strong>
                              </span>
                            )}
                            {assignees.delivery_prep && (
                              <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200">
                                4. Prep: <strong>{assignees.delivery_prep.staffName}</strong>
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Discrepancy Banner if any */}
                  {checklist?.discrepancyAlert && (
                    <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-800 font-semibold">
                      ⚠️ <strong>Returned by {checklist.discrepancyAlert.reportedBy}:</strong>{" "}
                      {checklist.discrepancyAlert.reason}
                    </div>
                  )}

                  {/* Garment Count Pills Preview */}
                  {checklist && checklist.items.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {checklist.items.slice(0, 8).map((it) => (
                        <span
                          key={it.id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-800"
                        >
                          <span>{it.name}</span>
                          {it.brand && <span className="text-indigo-600">({it.brand})</span>}
                          {it.color && <span className="text-slate-500">[{it.color}]</span>}
                          <strong className="text-indigo-700">×{it.checkerQty}</strong>
                        </span>
                      ))}
                      {checklist.items.length > 8 && (
                        <span className="text-[11px] font-bold text-slate-400 px-1">
                          +{checklist.items.length - 8} more
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs text-amber-900 font-semibold">
                      Waiting for Checker to pour out laundry bag & count items.
                    </div>
                  )}
                </div>

                {/* Action Buttons */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  {(() => {
                    const deptKey = getStageDepartmentKey(effectiveStage);
                    const isAlreadyClaimedInDept = Boolean(
                      checklist?.activeAssignee && checklist.activeAssignee.departmentStage === deptKey
                    );
                    if (!isAlreadyClaimedInDept && effectiveStage !== "ready_for_delivery") {
                      return (
                        <Button
                          type="button"
                          disabled={claimingJobId === job.id}
                          onClick={() => handleStartOrderCard(job)}
                          className="flex-1 h-9 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black gap-1.5 cursor-pointer"
                        >
                          <Play size={14} />
                          <span>
                            Start Process as {activeOperator.name} (เริ่มรับงาน)
                          </span>
                        </Button>
                      );
                    }
                    return (
                      <Button
                        type="button"
                        onClick={() => setActiveChecklistJobId(job.id)}
                        className="flex-1 h-9 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black gap-1.5 cursor-pointer"
                      >
                        <ClipboardCheck size={14} />
                        <span>
                          {totalPieces === 0
                            ? "Continue Item Count (นับชิ้นผ้าต่อ)"
                            : effectiveStage === "washing_verify"
                            ? "Washer Counter-Check (ตรวจนับซ้ำ)"
                            : effectiveStage === "ironing_verify"
                            ? "Ironer Counter-Check (ตรวจนับรีด)"
                            : effectiveStage === "packing_verify"
                            ? "Checker Delivery Prep & Final Count"
                            : "Open Item Checklist (เปิดใบตรวจนับ)"}
                        </span>
                      </Button>
                    );
                  })()}
                  {onOpenOrderDialog && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onOpenOrderDialog(job)}
                      className="h-9 px-2.5 text-xs font-bold"
                      title="Open Invoice / Order Details"
                    >
                      <ExternalLink size={14} />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Checklist Modal */}
      <LaundryChecklistDialog
        open={Boolean(activeChecklistJob)}
        onOpenChange={(v) => {
          if (!v) setActiveChecklistJobId(null);
        }}
        job={activeChecklistJob}
        actorName={actorName}
      />
    </div>
  );
}
