"use client";

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { format } from "date-fns";
import {
  Bot,
  CalendarDays,
  CheckCircle2,
  Clock,
  Cloud,
  Download,
  ExternalLink,
  MapPin,
  Printer,
  SlidersHorizontal,
  X,
  Zap,
} from "lucide-react";
import { useAuth } from "@/providers/auth-provider";
import { Job, jobStore, LatLng, Rider, riderStore, settingsStore, ShopLocation } from "@/lib/store";
import { calculateRiderCommission } from "@/lib/utils";
import { useCustomers } from "@/lib/use-customers";
import {
  BkkRiderZone,
  buildHistoricalDispatchAffinityProfile,
  calculateEstimatedDistanceKm,
  classifyBkkTaskZone,
  extractTaskHandoverMode,
  extractTaskJobProcessingBranchId,
  isDedicatedCorporateManTask,
  isSameBuildingTask,
  optimizeSmartRiderRoute,
  suggestBestRiderForTask,
  CandidateRiderForAutoAssign,
  RiderAutoAssignSuggestion,
} from "@/lib/route-optimizer";
import {
  getDispatchAutoSimStateAction,
  getJobRealAssignmentMetaAction,
  type JobRealAssignmentMeta,
  saveDispatchAutoSimStateAction,
  triggerAutoAssignLiveNowAction,
} from "@/actions/db";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export interface SimTaskItem {
  taskId: string;
  job: Job;
  legType: "pickup" | "delivery";
  handoverMode: "lobby" | "meetup";
  laundryBranchId: string;
  laundryBranchLabel: string;
  scheduledAt: Date;
  targetLocation: string;
  targetCoords: LatLng;
  expressInfo: { isExpress: boolean; label: string; is100: boolean } | null;
  isReady: boolean;
  isCsoPaid: boolean;
  isCompleted: boolean;
  commissionBaht: number;
}

interface SerializedSimTask {
  taskId: string;
  jobId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  branchId: string;
  laundryBranchId?: string;
  legType: "pickup" | "delivery";
  handoverMode?: "lobby" | "meetup";
  isReady?: boolean;
  isCsoPaid?: boolean;
  scheduledAtIso: string;
  targetLocation: string;
  targetCoords: LatLng;
  serviceSpeed: "standard" | "express_50" | "express_100";
  commissionBaht?: number;
}

export interface SimAssignmentRecord {
  taskId: string;
  jobId: string;
  legType: "pickup" | "delivery";
  simRiderId: string;
  assignedAt: string;
  reason: string;
  detourKm: number;
  distFromRiderKm: number;
  distToNearestStopKm: number;
  score: number;
  insertedStopNumber?: number;
  syncedToRealJob?: boolean;
  isPreStaged?: boolean;
}

function isCashCodJob(
  job?: { paymentChannel?: string | null; paymentMethod?: string | null } | null
): boolean {
  if (!job) return false;
  const ch = (job.paymentChannel || "").trim().toLowerCase();
  const pm = (job.paymentMethod || "").trim().toLowerCase();
  return ch === "cash / cod" || ch.includes("cod") || pm === "cash";
}

interface SimSettings {
  maxRadiusKm: number;
  maxActiveStops: number;
  maxDailyJobs: number;
  shiftEndHour: number | null;
  respectStrictTimeWindows: boolean;
  ignoreNonMeetupTimeWindows?: boolean;
  disableWorkloadBalance?: boolean;
  balanceCommission?: boolean;
  ignoreBranchRouting?: boolean;
  useHistoricalPatterns?: boolean;
}

interface RiderLastLocationRecord {
  coords: LatLng;
  locationName: string;
  jobId: string;
  atTimeStr: string;
  atHour: number;
}

interface PersistedSimState {
  dateKey: string;
  simTasks: SerializedSimTask[];
  assignments: Record<string, SimAssignmentRecord>;
  riderOnlineOverrides?: Record<string, boolean>;
  riderBranchOverrides?: Record<string, string>;
  riderZoneOverrides?: Record<string, BkkRiderZone>;
  simClockHour?: number;
  completedTaskTimes?: Record<string, string>;
  riderLastLocations?: Record<string, RiderLastLocationRecord>;
  rejectedRiderIdsByTask?: Record<string, string[]>;
  manualUnassignedTaskIds?: Record<string, boolean>;
  nextSeq: number;
  settings: SimSettings;
  updatedAt?: string;
}

const DEFAULT_SETTINGS: SimSettings = {
  maxRadiusKm: 6,
  maxActiveStops: 10,
  maxDailyJobs: 60,
  shiftEndHour: null,
  respectStrictTimeWindows: true,
  ignoreNonMeetupTimeWindows: false,
  disableWorkloadBalance: true,
  balanceCommission: false,
  ignoreBranchRouting: false,
  useHistoricalPatterns: true,
};

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

function getBangkokDateKey(d: Date = new Date()): string {
  const bkk = new Date(d.getTime() + BANGKOK_OFFSET_MS);
  const y = bkk.getUTCFullYear();
  const m = String(bkk.getUTCMonth() + 1).padStart(2, "0");
  const day = String(bkk.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isWalkInLocation(loc?: string | null): boolean {
  const l = String(loc || "").trim().toLowerCase();
  if (!l) return false;
  return (
    l.startsWith("walk-in") ||
    l.startsWith("walk in") ||
    l.includes("customer pickup at shop") ||
    l.includes("customer drop-off at shop") ||
    l.includes("customer dropoff at shop") ||
    l.includes("self pickup") ||
    l.includes("self-pickup")
  );
}

function resolveLegScheduledDate(job: Job, legType: "pickup" | "delivery"): Date | null {
  if (!job) return null;
  const raw =
    legType === "pickup"
      ? job.pickupScheduledAt || job.scheduledAt || null
      : job.type === "full_service"
        ? job.deliveryScheduledAt || null
        : job.deliveryScheduledAt || job.scheduledAt || null;
  if (!raw) return null;
  const dt = raw instanceof Date ? new Date(raw.getTime()) : new Date(raw as any);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function isValidLatLng(coords?: LatLng | null): coords is LatLng {
  return Boolean(
    coords &&
      typeof coords.lat === "number" &&
      typeof coords.lng === "number" &&
      coords.lat !== 0 &&
      coords.lng !== 0 &&
      !Number.isNaN(coords.lat) &&
      !Number.isNaN(coords.lng)
  );
}

function resolveExpressInfo(speed: SerializedSimTask["serviceSpeed"]) {
  if (speed === "express_100") return { isExpress: true, label: "EXP 100%", is100: true };
  if (speed === "express_50") return { isExpress: true, label: "EXP 50%", is100: false };
  return null;
}

function getSimBranchShortLabel(branchId?: string | null): string {
  if (!branchId) return "Soi 15";
  const lower = branchId.toLowerCase();
  if (branchId === "SHOP-MOGWZ0X0" || lower.includes("pk") || lower.includes("phattanakarn")) return "PK";
  if (branchId === "SHOP-MOLCJ2X8" || lower.includes("pty") || lower.includes("pattaya")) return "PTY";
  return "Soi 15";
}

function getSimClockDate(hourFloat: number, dateKey?: string): Date {
  const d = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
    ? new Date(`${dateKey}T00:00:00`)
    : new Date();
  if (isNaN(d.getTime())) {
    const fallback = new Date();
    const h = Math.floor(hourFloat);
    const m = Math.round((hourFloat - h) * 60);
    fallback.setHours(h, m, 0, 0);
    return fallback;
  }
  const h = Math.floor(hourFloat);
  const m = Math.round((hourFloat - h) * 60);
  d.setHours(h, m, 0, 0);
  return d;
}

function formatSimClockHour(hourFloat: number): string {
  const h = Math.floor(hourFloat);
  const m = Math.round((hourFloat - h) * 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function hydrateSimTask(s: SerializedSimTask, completedAtStr?: string): SimTaskItem {
  const sched = new Date(s.scheduledAtIso);
  const expressInfo = resolveExpressInfo(s.serviceSpeed);
  const handoverMode: "lobby" | "meetup" = s.handoverMode || "lobby";
  const isReady = s.isReady !== undefined ? Boolean(s.isReady) : true;
  const isCsoPaid = s.isCsoPaid !== undefined ? Boolean(s.isCsoPaid) : true;
  const laundryBranchId = s.laundryBranchId || s.branchId || "shop-head";
  const laundryBranchLabel = getSimBranchShortLabel(laundryBranchId);
  const handoverRemark =
    handoverMode === "meetup"
      ? "Pickup: Meet up | Delivery: Meet up"
      : "Pickup: Leave at Lobby | Delivery: Leave at Lobby";
  const mockJob: Job = {
    id: s.jobId,
    type: s.legType,
    customerId: s.customerId,
    customerName: s.customerName,
    customerPhone: s.customerPhone,
    pickupLocation: s.targetLocation,
    dropoffLocation: s.targetLocation,
    pickupCoords: s.targetCoords,
    dropoffCoords: s.targetCoords,
    distance: 0,
    fee: 0,
    status: s.legType === "pickup" ? "pickup" : "delivery",
    // Keep subStatus = "ready" on mockJob so Auto Assign distributes first, while task.isReady controls stack sorting!
    subStatus: s.legType === "delivery" ? "ready" : undefined,
    serviceSpeed: s.serviceSpeed,
    remark: handoverRemark,
    branchId: s.branchId,
    adminNotesJson: JSON.stringify({ processingBranchId: laundryBranchId }),
    createdAt: sched,
    scheduledAt: sched,
    pickupScheduledAt: sched,
    deliveryScheduledAt: sched,
    isStuck: false,
  } as Job;

  return {
    taskId: s.taskId,
    job: mockJob,
    legType: s.legType,
    handoverMode,
    laundryBranchId,
    laundryBranchLabel,
    scheduledAt: sched,
    targetLocation: s.targetLocation,
    targetCoords: s.targetCoords,
    expressInfo,
    isReady,
    isCsoPaid,
    isCompleted: Boolean(completedAtStr),
    commissionBaht: typeof s.commissionBaht === "number" ? s.commissionBaht : 0,
  };
}

export function AdminDispatchAutoSim({
  canManageAutoAssign = false,
  allJobs = [],
  riders,
  shopLocations,
  effectiveArea,
  isAreaRestricted,
  allowedBranchIds,
  getRiderOriginCoords,
  onOpenJobDetail,
}: {
  canManageAutoAssign?: boolean;
  allJobs?: Job[];
  riders: Rider[];
  shopLocations: ShopLocation[];
  effectiveArea: string;
  isAreaRestricted?: boolean;
  allowedBranchIds?: Set<string>;
  getRiderOriginCoords: (rider: Rider) => LatLng;
  onOpenJobDetail?: (job: Job) => void;
}) {
  const { user } = useAuth();
  const customers = useCustomers();
  const systemSettings = useSyncExternalStore(
    settingsStore.subscribe,
    settingsStore.getSnapshot,
    settingsStore.getSnapshot
  );
  const [previewStaffView, setPreviewStaffView] = useState<boolean>(false);
  const showManagementControls = Boolean(canManageAutoAssign && !previewStaffView);
  const isRiderRole = (user?.role || "").toLowerCase() === "rider";
  const canOpenRealJobModal = Boolean(onOpenJobDetail);
  const todayKey = getBangkokDateKey(new Date());
  const [viewLiveDateKey, setViewLiveDateKey] = useState<string>(todayKey);
  const isLiveArchiveMode = viewLiveDateKey !== todayKey;
  const dbStateKey = `${viewLiveDateKey}_LIVE_SHADOW`;
  const roleLower = (user?.role || "").toLowerCase();
  const canForceRiderOnlineStatus =
    !isLiveArchiveMode &&
    !isRiderRole &&
    (["admin", "superadmin", "manager"].includes(roleLower) || canManageAutoAssign);

  const [simState, setSimState] = useState<PersistedSimState>({
    dateKey: todayKey,
    simTasks: [],
    assignments: {},
    nextSeq: 1,
    settings: DEFAULT_SETTINGS,
  });
  const simStateRef = useRef<PersistedSimState>(simState);
  simStateRef.current = simState;

  const [isDbLoaded, setIsDbLoaded] = useState(false);
  const [syncStatus, setSyncStatus] = useState<"loading" | "synced" | "saving" | "error">("loading");
  const serverAutoTriggerRef = useRef<{ inFlight: boolean; lastRunAt: number }>({
    inFlight: false,
    lastRunAt: 0,
  });
  const [historicalJobsForDate, setHistoricalJobsForDate] = useState<Job[]>([]);
  const [realMetaByJobId, setRealMetaByJobId] = useState<Record<string, JobRealAssignmentMeta>>({});
  const fetchedMetaIdsRef = useRef<Set<string>>(new Set());
  const lastSavedJsonRef = useRef<string>("");

  const [draggedTask, setDraggedTask] = useState<SimTaskItem | null>(null);
  const draggedTaskRef = useRef<SimTaskItem | null>(null);
  const dragFromRiderIdRef = useRef<string | undefined>(undefined);
  const [dragOverColumnId, setDragOverColumnId] = useState<string | null>(null);
  const [syncingTaskIds, setSyncingTaskIds] = useState<Set<string>>(new Set());
  const [togglingRiderIds, setTogglingRiderIds] = useState<Set<string>>(new Set());
  const togglingRiderIdsRef = useRef<Set<string>>(new Set());
  const inFlightRealSyncRef = useRef<Map<string, { riderId: string; ts: number }>>(new Map());

  const getRealRiderIdForLeg = (job: Job, legType: "pickup" | "delivery"): string => {
    if (legType === "pickup") {
      return String(job.pickupRiderId || (job.type !== "delivery" ? job.riderId : "") || "").trim();
    }
    return String(job.deliveryRiderId || "").trim();
  };

  const syncRealJobRiderAssignment = async (
    task: { taskId: string; jobId: string; legType: "pickup" | "delivery"; scheduledAt: Date },
    targetRiderId: string,
    actorOverride?: { actorId?: string; actorName?: string; actorRole?: string }
  ): Promise<boolean> => {
    if (String(task.jobId).startsWith("SIM-")) return true;
    const syncTs = Date.now();
    inFlightRealSyncRef.current.set(task.taskId, { riderId: targetRiderId, ts: syncTs });
    setSyncingTaskIds((prev) => {
      const next = new Set(prev);
      next.add(task.taskId);
      return next;
    });
    const actorDetails =
      actorOverride ||
      (user
        ? {
            actorId: user.id,
            actorName: user.name || user.email,
            actorRole: user.role,
          }
        : undefined);
    try {
      const snapshotJob = jobStore.getSnapshot().find((j) => j.id === task.jobId);
      const inStore = Boolean(snapshotJob?.legs);
      const shouldPromotePendingToPickup =
        task.legType === "pickup" && Boolean(targetRiderId) && snapshotJob?.status === "pending";
      if (inStore) {
        if (task.legType === "pickup") {
          await jobStore.assignPickupRider(task.jobId, targetRiderId, task.scheduledAt, actorDetails);
          if (shouldPromotePendingToPickup) {
            await jobStore.updateJobDetails(task.jobId, { status: "pickup" }, actorDetails);
          }
        } else {
          await jobStore.assignDeliveryRider(task.jobId, targetRiderId, task.scheduledAt, actorDetails);
        }
      } else {
        if (task.legType === "pickup") {
          await jobStore.updateJobDetails(
            task.jobId,
            {
              pickupRiderId: targetRiderId,
              pickupScheduledAt: task.scheduledAt,
              ...(shouldPromotePendingToPickup ? { status: "pickup" } : {}),
            },
            actorDetails
          );
        } else {
          await jobStore.updateJobDetails(
            task.jobId,
            { deliveryRiderId: targetRiderId, deliveryScheduledAt: task.scheduledAt },
            actorDetails
          );
        }
      }
      return true;
    } catch (err) {
      console.error("[AutoAssignLive] Failed to sync real rider assignment:", err);
      return false;
    } finally {
      setSyncingTaskIds((prev) => {
        const next = new Set(prev);
        next.delete(task.taskId);
        return next;
      });
      setTimeout(() => {
        const cur = inFlightRealSyncRef.current.get(task.taskId);
        if (cur && cur.ts === syncTs) {
          inFlightRealSyncRef.current.delete(task.taskId);
        }
      }, 4000);
    }
  };

  const isRealLegCompleted = (j: Job, legType: "pickup" | "delivery"): boolean => {
    if (legType === "pickup") {
      return [
        "picked_up",
        "billing",
        "process",
        "active",
        "ready_to_wash",
        "washed",
        "delivery",
        "completed",
        "delivered",
        "cancel",
      ].includes(j.status);
    }
    let isDeliveredStage = false;
    if (j.status === "delivery" && j.adminNotesJson) {
      try {
        const parsed = JSON.parse(j.adminNotesJson);
        if (
          parsed?.kanbanStage === "delivered" ||
          parsed?.isRiderDelivered === true ||
          Boolean(parsed?.deliveredAt)
        ) {
          isDeliveredStage = true;
        }
      } catch {}
    }
    const hasDeliveryPhoto = Boolean(j.deliveryProofImageUrl && j.deliveryProofImageUrl !== "[]");
  
  return (
      ["delivered", "completed", "cancel"].includes(j.status) ||
      isDeliveredStage ||
      hasDeliveryPhoto ||
      j.legs?.deliveryOutbound?.status === "completed"
    );
  };

  // Build production queue tasks for a given date (read-only pull, never mutates real jobs)
  const buildLiveTasksForDate = (
    jobsSource: Job[],
    targetDateKey: string,
    includeCompleted: boolean
  ): SerializedSimTask[] => {
    const excludedStatuses = includeCompleted
      ? ["cancel", "tba"]
      : ["cancel", "completed", "delivered", "tba"];
    let jobs = jobsSource.filter((j) => !excludedStatuses.includes(j.status));
    if (effectiveArea !== "ALL") {
      jobs = jobs.filter((j) => {
        const branch = shopLocations.find((s) => s.id === j.branchId);
        if (isAreaRestricted && shopLocations.length > 0 && allowedBranchIds) {
          return Boolean(j.branchId && allowedBranchIds.has(j.branchId));
        }
      
  return (
          (branch?.area || "").toUpperCase() === effectiveArea.toUpperCase() ||
          j.branchId === effectiveArea
        );
      });
    }

    const result: SerializedSimTask[] = [];

    for (const j of jobs) {
      if ((j.type as string) === "in_store" && !j.deliveryRiderId && !j.pickupRiderId) {
        continue;
      }
      const rawPLat = Number((j as any).pickupLat ?? j.pickupCoords?.lat ?? (j as any).customer?.lat ?? 0);
      const rawPLng = Number((j as any).pickupLng ?? j.pickupCoords?.lng ?? (j as any).customer?.lng ?? 0);
      const rawDLat = Number((j as any).dropoffLat ?? j.dropoffCoords?.lat ?? (j as any).customer?.lat ?? 0);
      const rawDLng = Number((j as any).dropoffLng ?? j.dropoffCoords?.lng ?? (j as any).customer?.lng ?? 0);

      const resolvedP =
        rawPLat !== 0 && rawPLng !== 0
          ? { lat: rawPLat, lng: rawPLng }
          : isValidLatLng(j.pickupCoords)
            ? j.pickupCoords
            : null;
      const resolvedD =
        rawDLat !== 0 && rawDLng !== 0
          ? { lat: rawDLat, lng: rawDLng }
          : isValidLatLng(j.dropoffCoords)
            ? j.dropoffCoords
            : null;
      const validP = resolvedP || resolvedD;
      const validD = resolvedD || resolvedP;

      const remarkUpper = `${j.serviceSpeed || ""} ${j.remark || ""}`.toLowerCase();
      const serviceSpeed: SerializedSimTask["serviceSpeed"] =
        j.serviceSpeed === "express_100" || /express\s*100%|exp\s*100%/i.test(remarkUpper)
          ? "express_100"
          : j.serviceSpeed === "express_50" ||
              /express\s*50%|exp\s*50%|express/i.test(remarkUpper)
            ? "express_50"
            : "standard";
      const laundryBranchId =
        extractTaskJobProcessingBranchId({ job: j }) || j.branchId || "shop-head";

      // 1. Pickup leg
      if ((j.type === "pickup" || j.type === "full_service") && !isWalkInLocation(j.pickupLocation)) {
        const isPickupReady = ["pending", "accepted", "pickup"].includes(j.status);
        const isPickupDone = [
          "picked_up",
          "billing",
          "process",
          "active",
          "ready_to_wash",
          "washed",
          "delivery",
          "completed",
          "cancel",
        ].includes(j.status);
        const legEligible = includeCompleted ? true : isPickupReady && !isPickupDone;
        if (legEligible && validP) {
          const sched = resolveLegScheduledDate(j, "pickup");
          const schedDayKey = sched ? getBangkokDateKey(sched) : "";
          const matchesDate = schedDayKey === targetDateKey;
          if (sched && matchesDate) {
            result.push({
              taskId: `${j.id}-pickup`,
              jobId: j.id,
              customerId: j.customerId || j.id,
              customerName: j.customerName || "Customer",
              customerPhone: j.customerPhone || "-",
              branchId: j.branchId || "shop-head",
              laundryBranchId,
              legType: "pickup",
              handoverMode: extractTaskHandoverMode({ job: j, legType: "pickup" }),
              isReady: true,
              isCsoPaid: true,
              scheduledAtIso: sched.toISOString(),
              targetLocation: j.pickupLocation || j.dropoffLocation || "-",
              targetCoords: validP,
              serviceSpeed,
            });
          }
        }
      }

      // 2. Delivery leg
      if (j.status !== "pending" && (j.type === "delivery" || j.type === "full_service" || Boolean(j.deliveryRiderId))) {
        const isWalkInSelfPickup =
          ((j.type as string) === "in_store" && !j.deliveryRiderId) ||
          isWalkInLocation(j.deliveryAddress || j.dropoffLocation);
        if (isWalkInSelfPickup) continue;

        let isDeliveredStage = false;
        if (j.status === "delivery" && j.adminNotesJson) {
          try {
            const parsed = JSON.parse(j.adminNotesJson);
            if (
              parsed?.kanbanStage === "delivered" ||
              parsed?.isRiderDelivered === true ||
              Boolean(parsed?.deliveredAt)
            ) {
              isDeliveredStage = true;
            }
          } catch {}
        }
        const hasDeliveryPhoto = Boolean(j.deliveryProofImageUrl && j.deliveryProofImageUrl !== "[]");
        const isDeliveryDone =
          ["delivered", "completed", "cancel"].includes(j.status) ||
          isDeliveredStage ||
          hasDeliveryPhoto ||
          j.legs?.deliveryOutbound?.status === "completed";
        const isDeliveryReady =
          (["washed", "delivery"].includes(j.status) || j.subStatus === "ready") && !j.isStuck;
        const legEligible =
          j.isStuck && !isDeliveryDone
            ? false
            : includeCompleted
              ? true
              : isDeliveryReady && !isDeliveryDone;

        if (legEligible && validD) {
          const sched = resolveLegScheduledDate(j, "delivery");
          const schedDayKey = sched ? getBangkokDateKey(sched) : "";
          const matchesDate = schedDayKey === targetDateKey;
          if (sched && matchesDate) {
            result.push({
              taskId: `${j.id}-delivery`,
              jobId: j.id,
              customerId: j.customerId || j.id,
              customerName: j.customerName || "Customer",
              customerPhone: j.customerPhone || "-",
              branchId: j.branchId || "shop-head",
              laundryBranchId,
              legType: "delivery",
              handoverMode: extractTaskHandoverMode({ job: j, legType: "delivery" }),
              isReady:
                includeCompleted ||
                j.subStatus === "ready" ||
                j.status === "delivery" ||
                String(j.status) === "washed",
              isCsoPaid: j.isPaid !== false || isCashCodJob(j),
              scheduledAtIso: sched.toISOString(),
              targetLocation: j.deliveryAddress || j.dropoffLocation || j.pickupLocation || "-",
              targetCoords: validD,
              serviceSpeed,
            });
          }
        }
      }
    }

    result.sort(
      (a, b) => new Date(a.scheduledAtIso).getTime() - new Date(b.scheduledAtIso).getTime()
    );
    return result;
  };

  // Fetch historical jobs whenever todayKey changes for Live queue sync
  useEffect(() => {
    if (!todayKey) return;
    let cancelled = false;
    const base = new Date(`${todayKey}T00:00:00`);
    if (isNaN(base.getTime())) return;
    const start = new Date(base);
    start.setDate(start.getDate() - 3);
    const end = new Date(base);
    end.setDate(end.getDate() + 1);
    jobStore
      .fetchHistoricalJobs(start, end)
      .then((fetched) => {
        if (!cancelled && Array.isArray(fetched)) {
          setHistoricalJobsForDate(fetched);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [todayKey]);

  const mergedLiveJobs = useMemo<Job[]>(() => {
    const map = new Map<string, Job>();
    for (const j of allJobs) map.set(j.id, j);
    for (const j of historicalJobsForDate) {
      if (!map.has(j.id)) map.set(j.id, j);
    }
    return Array.from(map.values());
  }, [allJobs, historicalJobsForDate]);

  const liveProductionTasks = useMemo<SerializedSimTask[]>(() => {
    return buildLiveTasksForDate(mergedLiveJobs, todayKey, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mergedLiveJobs, todayKey, effectiveArea, isAreaRestricted, allowedBranchIds, shopLocations]);

  // Build historical dispatch behavior profile (30D) for Learned Dispatcher Mode checkbox
  const historicalDispatchProfile = useMemo(() => {
    const sourceJobs = mergedLiveJobs.length > 0 ? mergedLiveJobs : allJobs;
    return buildHistoricalDispatchAffinityProfile(sourceJobs, 30);
  }, [mergedLiveJobs, allJobs]);

  const loadFromDb = async () => {
    setSyncStatus("loading");
    try {
      const res = await getDispatchAutoSimStateAction(dbStateKey);
      if (res.success) {
        if (res.state && Array.isArray(res.state.simTasks)) {
          const loaded: PersistedSimState = {
            dateKey: todayKey,
            simTasks: res.state.simTasks,
            assignments: res.state.assignments || {},
            riderOnlineOverrides: res.state.riderOnlineOverrides || {},
            riderBranchOverrides: res.state.riderBranchOverrides || {},
            riderZoneOverrides: res.state.riderZoneOverrides || {},
            simClockHour: typeof res.state.simClockHour === "number" ? res.state.simClockHour : 10,
            completedTaskTimes: res.state.completedTaskTimes || {},
            riderLastLocations: res.state.riderLastLocations || {},
            rejectedRiderIdsByTask: res.state.rejectedRiderIdsByTask || {},
            manualUnassignedTaskIds: res.state.manualUnassignedTaskIds || {},
            nextSeq: res.state.nextSeq || res.state.simTasks.length + 1,
            settings: { ...DEFAULT_SETTINGS, ...(res.state.settings || {}) },
            updatedAt: res.state.updatedAt,
          };
          lastSavedJsonRef.current = JSON.stringify(loaded);
          setSimState(loaded);
        } else {
          setSimState({
            dateKey: todayKey,
            simTasks: [],
            assignments: {},
            nextSeq: 1,
            settings: { ...DEFAULT_SETTINGS, ...(res.persistedSettings || {}) },
          });
        }
        setSyncStatus("synced");
      } else {
        setSyncStatus("error");
      }
    } catch {
      setSyncStatus("error");
    } finally {
      setIsDbLoaded(true);
    }
  };

  useEffect(() => {
    setIsDbLoaded(false);
    loadFromDb();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbStateKey]);

  // Single-source-of-truth Server-Side Auto-Assign trigger (never auto-commits under logged-in user's name)
  const requestServerAutoAssign = async (force = false) => {
    if (isLiveArchiveMode) return;
    const now = Date.now();
    if (serverAutoTriggerRef.current.inFlight) return;
    if (!force && now - serverAutoTriggerRef.current.lastRunAt < 6000) return;

    serverAutoTriggerRef.current.inFlight = true;
    serverAutoTriggerRef.current.lastRunAt = now;
    try {
      const res = (await triggerAutoAssignLiveNowAction()) as {
        success?: boolean;
        newlyAssigned?: number;
        newlyAdded?: number;
        markedDone?: number;
      };
      if (res?.success && ((res.newlyAssigned ?? 0) > 0 || (res.newlyAdded ?? 0) > 0 || (res.markedDone ?? 0) > 0)) {
        await loadFromDb();
        import("@/lib/api")
          .then((m) => m.api.reconcileDelta(0))
          .catch(() => {});
      }
    } catch (err) {
      console.warn("[AutoAssignLive] Server trigger failed:", err);
    } finally {
      serverAutoTriggerRef.current.inFlight = false;
    }
  };

  // Auto-Assign Live (2-Way Full Live Sync):
  // 1) Auto-pull today's jobs on initial open AND new jobs created mid-day into Unassigned Queue
  // 2) Keep finished legs in place and mark them as DONE when real job status completes
  // 3) Synchronize real Job pickupRiderId / deliveryRiderId changes bidirectionally with board state
  useEffect(() => {
    if (isLiveArchiveMode || !isDbLoaded) return;
    const todayAllTasks = buildLiveTasksForDate(mergedLiveJobs, todayKey, true);
    const freshTaskById = new Map<string, SerializedSimTask>();
    for (const ft of todayAllTasks) freshTaskById.set(ft.taskId, ft);
    const jobById = new Map<string, Job>();
    for (const j of mergedLiveJobs) jobById.set(j.id, j);

    let needsServerAutoAssign = false;

    setSimState((prev) => {
      const newTasksToAppend: SerializedSimTask[] = [];
      const nextCompleted = { ...(prev.completedTaskTimes || {}) };
      const nextAssignments: Record<string, SimAssignmentRecord> = { ...(prev.assignments || {}) };
      const nextManualUnassigned: Record<string, boolean> = { ...(prev.manualUnassignedTaskIds || {}) };
      const nextRejected: Record<string, string[]> = { ...(prev.rejectedRiderIdsByTask || {}) };
      let changed = false;

      const syncTaskAssignmentWithRealJob = (task: SerializedSimTask, realJob: Job, isDone: boolean) => {
        if (isDone) return;
        const pendingSync = inFlightRealSyncRef.current.get(task.taskId);
        if (pendingSync && Date.now() - pendingSync.ts < 4000) return;

        const realRiderId = getRealRiderIdForLeg(realJob, task.legType);
        const curRec = nextAssignments[task.taskId];
        const isRunnable =
          task.legType === "delivery" ? task.isReady !== false && task.isCsoPaid !== false : task.isReady !== false;

        if (realRiderId) {
          if (!curRec || curRec.simRiderId !== realRiderId || !curRec.syncedToRealJob || curRec.isPreStaged) {
            const matchedSameRider = curRec && curRec.simRiderId === realRiderId;
            nextAssignments[task.taskId] = matchedSameRider
              ? { ...curRec, syncedToRealJob: true, isPreStaged: false }
              : {
                  taskId: task.taskId,
                  jobId: task.jobId,
                  legType: task.legType,
                  simRiderId: realRiderId,
                  assignedAt: new Date().toISOString(),
                  reason: "🔄 Synced from Real Job (ซิงก์จากงานจริง All Jobs / Rider)",
                  detourKm: 0,
                  distFromRiderKm: 0,
                  distToNearestStopKm: 0,
                  score: 0,
                  syncedToRealJob: true,
                  isPreStaged: false,
                };
            if (nextManualUnassigned[task.taskId]) {
              delete nextManualUnassigned[task.taskId];
            }
            if (nextRejected[task.taskId]?.includes(realRiderId)) {
              nextRejected[task.taskId] = nextRejected[task.taskId].filter((rid) => rid !== realRiderId);
            }
            changed = true;
          }
        } else {
          if (curRec?.syncedToRealJob) {
            let isRiderSelfCancelled = false;
            if (realJob.adminNotesJson) {
              try {
                const parsedNotes = JSON.parse(realJob.adminNotesJson);
                if (
                  parsedNotes?.riderCancelAlert &&
                  !parsedNotes.riderCancelAlert.acknowledged &&
                  parsedNotes.riderCancelAlert.legType === task.legType
                ) {
                  isRiderSelfCancelled = true;
                }
              } catch {}
            }
            const prevRiderId = curRec.simRiderId;
            delete nextAssignments[task.taskId];
            if (isRiderSelfCancelled && prevRiderId) {
              const curRej = nextRejected[task.taskId] || [];
              if (!curRej.includes(prevRiderId)) {
                nextRejected[task.taskId] = [...curRej, prevRiderId];
              }
            } else {
              nextManualUnassigned[task.taskId] = true;
            }
            changed = true;
          } else if (curRec?.isPreStaged && isRunnable) {
            needsServerAutoAssign = true;
          }
        }
      };

      // Sync readiness, CSO paid status, scheduled time, speed, handover mode, and DONE status on existing tasks from live jobs
      // Prune any incomplete task whose leg schedule moved off todayKey or became cancelled/TBA/pending/stuck/walk-in (without touching real DB rider)
      const updatedExistingTasks: SerializedSimTask[] = [];
      for (const t of prev.simTasks) {
        const realJob = jobById.get(t.jobId);
        if (!realJob) {
          const schedDt = new Date(t.scheduledAtIso);
          if (!nextCompleted[t.taskId] && (Number.isNaN(schedDt.getTime()) || getBangkokDateKey(schedDt) !== todayKey)) {
            if (nextAssignments[t.taskId]) delete nextAssignments[t.taskId];
            if (nextManualUnassigned[t.taskId]) delete nextManualUnassigned[t.taskId];
            if (nextRejected[t.taskId]) delete nextRejected[t.taskId];
            changed = true;
            continue;
          }
          updatedExistingTasks.push(t);
          continue;
        }

        const isCancelled = realJob.status === "cancel";
        const legDoneNow = !isCancelled && isRealLegCompleted(realJob, t.legType);
        const isAlreadyDone = Boolean(nextCompleted[t.taskId]) || legDoneNow;

        if (!isAlreadyDone) {
          const latestSchedDate = resolveLegScheduledDate(realJob, t.legType);
          const isOutOfToday = !latestSchedDate || getBangkokDateKey(latestSchedDate) !== todayKey;
          const isIneligible =
            isCancelled ||
            realJob.status === "tba" ||
            (t.legType === "delivery" && realJob.status === "pending") ||
            (t.legType === "pickup"
              ? isWalkInLocation(realJob.pickupLocation)
              : Boolean(realJob.isStuck) ||
                ((realJob.type as string) === "in_store" && !realJob.deliveryRiderId) ||
                isWalkInLocation(realJob.deliveryAddress || realJob.dropoffLocation));

          if (isOutOfToday || isIneligible) {
            // Remove from today's board state only; never overwrite real Job rider assignment in DB
            if (nextAssignments[t.taskId]) delete nextAssignments[t.taskId];
            if (nextManualUnassigned[t.taskId]) delete nextManualUnassigned[t.taskId];
            if (nextRejected[t.taskId]) delete nextRejected[t.taskId];
            changed = true;
            continue;
          }
        }

        const freshTask = freshTaskById.get(t.taskId);
        let nextTask = t;

        const latestSchedDate = resolveLegScheduledDate(realJob, t.legType);
        const latestSchedIso =
          freshTask?.scheduledAtIso ||
          (latestSchedDate ? latestSchedDate.toISOString() : t.scheduledAtIso);
        const latestSpeed = freshTask?.serviceSpeed || t.serviceSpeed;
        const latestHandover = freshTask?.handoverMode || t.handoverMode;
        const latestLaundryBranch = freshTask?.laundryBranchId || t.laundryBranchId;
        const latestTargetLocation = freshTask?.targetLocation || t.targetLocation;

        if (
          nextTask.scheduledAtIso !== latestSchedIso ||
          nextTask.serviceSpeed !== latestSpeed ||
          nextTask.handoverMode !== latestHandover ||
          nextTask.laundryBranchId !== latestLaundryBranch ||
          nextTask.targetLocation !== latestTargetLocation
        ) {
          nextTask = {
            ...nextTask,
            scheduledAtIso: latestSchedIso,
            serviceSpeed: latestSpeed,
            handoverMode: latestHandover,
            laundryBranchId: latestLaundryBranch,
            targetLocation: latestTargetLocation,
          };
          changed = true;
        }

        if (t.legType === "delivery") {
          const liveReady =
            realJob.subStatus === "ready" ||
            realJob.status === "delivery" ||
            String(realJob.status) === "washed" ||
            legDoneNow;
          const livePaid = realJob.isPaid !== false || isCashCodJob(realJob);
          if (Boolean(nextTask.isReady) !== liveReady || Boolean(nextTask.isCsoPaid) !== livePaid) {
            nextTask = { ...nextTask, isReady: liveReady, isCsoPaid: livePaid };
            changed = true;
          }
        } else {
          const livePickupReady =
            ["pending", "accepted", "pickup"].includes(realJob.status) || legDoneNow;
          if (Boolean(nextTask.isReady) !== livePickupReady) {
            nextTask = { ...nextTask, isReady: livePickupReady };
            changed = true;
          }
        }
        if (legDoneNow && !nextCompleted[t.taskId]) {
          const doneDt = realJob.completedAt
            ? new Date(realJob.completedAt)
            : realJob.updatedAt
              ? new Date(realJob.updatedAt)
              : new Date();
          nextCompleted[t.taskId] = !isNaN(doneDt.getTime()) ? format(doneDt, "HH:mm") : "Done";
          changed = true;
        }
        syncTaskAssignmentWithRealJob(nextTask, realJob, Boolean(nextCompleted[t.taskId] || legDoneNow));
        updatedExistingTasks.push(nextTask);
      }

      const keptIds = new Set(updatedExistingTasks.map((t) => t.taskId));
      // Append today's active/new jobs (or all today's jobs on initial empty state)
      for (const t of todayAllTasks) {
        if (keptIds.has(t.taskId)) continue;
        const realJob = jobById.get(t.jobId);
        const legDone = realJob ? isRealLegCompleted(realJob, t.legType) : false;
        if (prev.simTasks.length === 0 || !legDone) {
          newTasksToAppend.push(t);
          if (legDone && !nextCompleted[t.taskId]) {
            const doneDt = realJob?.completedAt
              ? new Date(realJob.completedAt)
              : realJob?.updatedAt
                ? new Date(realJob.updatedAt)
                : new Date();
            nextCompleted[t.taskId] = !isNaN(doneDt.getTime()) ? format(doneDt, "HH:mm") : "Done";
          }
          if (realJob) {
            syncTaskAssignmentWithRealJob(t, realJob, Boolean(nextCompleted[t.taskId] || legDone));
          }
          changed = true;
        }
      }

      if (!changed) return prev;
      return {
        ...prev,
        simTasks: [...updatedExistingTasks, ...newTasksToAppend],
        assignments: nextAssignments,
        completedTaskTimes: nextCompleted,
        manualUnassignedTaskIds: nextManualUnassigned,
        rejectedRiderIdsByTask: nextRejected,
        nextSeq: Math.max(prev.nextSeq || 1, updatedExistingTasks.length + newTasksToAppend.length + 1),
      };
    });

    if (needsServerAutoAssign) {
      void requestServerAutoAssign();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDbLoaded, mergedLiveJobs, todayKey, effectiveArea, isAreaRestricted, allowedBranchIds, shopLocations]);

  // Auto-Assign Live: trigger server-side Auto-Assign whenever >= 09:50 Asia/Bangkok, at least 1 rider is online/busy, and unassigned tasks exist
  useEffect(() => {
    if (isLiveArchiveMode || !isDbLoaded) return;
    const AUTO_ASSIGN_START_MINUTES = 9 * 60 + 50; // 09:50 Asia/Bangkok
    const tryStartAutoAssign = () => {
      const hasOnlineRider = riders.some((r) => {
        const override = simState.riderOnlineOverrides?.[r.id];
        return override !== undefined
          ? override
          : ["online", "busy"].includes((r.status || "").toLowerCase());
      });
      if (!hasOnlineRider) return;
      const hasUnassignedTask = simState.simTasks.some((t) => {
        if (simState.assignments[t.taskId]) return false;
        if (simState.completedTaskTimes?.[t.taskId]) return false;
        if (simState.manualUnassignedTaskIds?.[t.taskId]) return false;
        if (getBangkokDateKey(new Date(t.scheduledAtIso)) !== todayKey) return false;
        return true;
      });
      if (hasUnassignedTask) {
        void requestServerAutoAssign();
      }
    };

    const bkkNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const bkkMins = bkkNow.getUTCHours() * 60 + bkkNow.getUTCMinutes();
    if (bkkMins < AUTO_ASSIGN_START_MINUTES) {
      const delayMs = Math.max(
        1000,
        (AUTO_ASSIGN_START_MINUTES - bkkMins) * 60_000 - bkkNow.getUTCSeconds() * 1000 + 1000
      );
      const timer = setTimeout(tryStartAutoAssign, delayMs);
      return () => clearTimeout(timer);
    }

    tryStartAutoAssign();
  }, [
    isDbLoaded,
    isLiveArchiveMode,
    todayKey,
    riders,
    simState.riderOnlineOverrides,
    simState.simTasks,
    simState.assignments,
    simState.completedTaskTimes,
    simState.manualUnassignedTaskIds,
  ]);

  // Fetch real job creation & storefront assignment timestamps from ActivityLog
  useEffect(() => {
    const missingIds = Array.from(
      new Set(
        simState.simTasks
          .map((t) => t.jobId)
          .filter((id) => Boolean(id) && !fetchedMetaIdsRef.current.has(id))
      )
    );
    if (missingIds.length === 0) return;
    missingIds.forEach((id) => fetchedMetaIdsRef.current.add(id));
    getJobRealAssignmentMetaAction(missingIds)
      .then((res) => {
        if (res?.success && res.metaByJobId) {
          setRealMetaByJobId((prev) => ({ ...prev, ...res.metaByJobId }));
        }
      })
      .catch(() => {});
  }, [simState.simTasks]);

  // Save simulation state to shared DB Setting table
  useEffect(() => {
    if (!isDbLoaded || isLiveArchiveMode) return;
    const payload: PersistedSimState = {
      ...simState,
      dateKey: todayKey,
      updatedAt: new Date().toISOString(),
    };
    const serialized = JSON.stringify(payload);
    const comparable = JSON.stringify({
      simTasks: payload.simTasks,
      assignments: payload.assignments,
      riderOnlineOverrides: payload.riderOnlineOverrides || {},
      riderBranchOverrides: payload.riderBranchOverrides || {},
      riderZoneOverrides: payload.riderZoneOverrides || {},
      simClockHour: payload.simClockHour ?? 10,
      completedTaskTimes: payload.completedTaskTimes || {},
      riderLastLocations: payload.riderLastLocations || {},
      rejectedRiderIdsByTask: payload.rejectedRiderIdsByTask || {},
      manualUnassignedTaskIds: payload.manualUnassignedTaskIds || {},
      nextSeq: payload.nextSeq,
      settings: payload.settings,
    });
    const prevComparable = (() => {
      if (!lastSavedJsonRef.current) return "";
      try {
        const p = JSON.parse(lastSavedJsonRef.current);
        return JSON.stringify({
          simTasks: p.simTasks,
          assignments: p.assignments,
          riderOnlineOverrides: p.riderOnlineOverrides || {},
          riderBranchOverrides: p.riderBranchOverrides || {},
          riderZoneOverrides: p.riderZoneOverrides || {},
          simClockHour: p.simClockHour ?? 10,
          completedTaskTimes: p.completedTaskTimes || {},
          riderLastLocations: p.riderLastLocations || {},
          rejectedRiderIdsByTask: p.rejectedRiderIdsByTask || {},
          manualUnassignedTaskIds: p.manualUnassignedTaskIds || {},
          nextSeq: p.nextSeq,
          settings: p.settings,
        });
      } catch {
        return "";
      }
    })();

    if (comparable === prevComparable) return;

    const timer = setTimeout(async () => {
      setSyncStatus("saving");
      try {
        const res = await saveDispatchAutoSimStateAction(dbStateKey, serialized);
        if (res.success) {
          lastSavedJsonRef.current = serialized;
          setSyncStatus("synced");
        } else {
          setSyncStatus("error");
        }
      } catch {
        setSyncStatus("error");
      }
    }, 350);

  
  return () => clearTimeout(timer);
  }, [simState, isDbLoaded, todayKey]);

  const settings = simState.settings;
  const assignments = simState.assignments;
  const riderOnlineOverrides = simState.riderOnlineOverrides || {};
  const riderBranchOverrides = simState.riderBranchOverrides || {};
  const riderZoneOverrides = simState.riderZoneOverrides || {};
  const simClockHour = simState.simClockHour ?? 10;
  const completedTaskTimes = simState.completedTaskTimes || {};
  const riderLastLocations = simState.riderLastLocations || {};

  const getSimRiderBranchId = (
    rider: Rider,
    overrides: Record<string, string> = riderBranchOverrides
  ): string => {
    if (overrides[rider.id]) return overrides[rider.id];
    const nn = (rider.nickname || rider.name || "").toLowerCase();
    if (nn === "jub" || nn.startsWith("jub ") || nn === "toei" || nn.startsWith("toei ")) {
      return "SHOP-MOGWZ0X0";
    }
    return rider.branchId || "shop-head";
  };

  const setSimRiderBranch = (riderId: string, nextBranchId: string) => {
    setSimState((prev) => ({
      ...prev,
      riderBranchOverrides: {
        ...(prev.riderBranchOverrides || {}),
        [riderId]: nextBranchId,
      },
    }));
  };

  const getSimRiderZone = (
    riderId: string,
    overrides: Record<string, BkkRiderZone> = riderZoneOverrides
  ): BkkRiderZone => {
    return overrides[riderId] || "AUTO";
  };

  const setSimRiderZone = (riderId: string, nextZone: BkkRiderZone) => {
    setSimState((prev) => ({
      ...prev,
      riderZoneOverrides: {
        ...(prev.riderZoneOverrides || {}),
        [riderId]: nextZone,
      },
    }));
  };

  const isSimRiderOnline = (rider: Rider, overrides: Record<string, boolean> = riderOnlineOverrides): boolean => {
    if (overrides[rider.id] !== undefined) return Boolean(overrides[rider.id]);
    return ["online", "busy"].includes((rider.status || "").toLowerCase());
  };

  const hasUploadedProof = (val?: string | null): boolean => {
    if (!val) return false;
    const trimmed = String(val).trim();
    if (!trimmed || trimmed === "[]" || trimmed === "null") return false;
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) && parsed.length > 0;
      } catch {}
    }
    return true;
  };

  const isTaskUnstartedForForceOffline = (task: SimTaskItem, realJob?: Job): boolean => {
    if (task.isCompleted) return false;
    if (!realJob) return true;
    const status = String(realJob.status || "").toLowerCase();
    const subStatus = String(realJob.subStatus || "").toLowerCase();
    let parsedNotes: any = null;
    if (realJob.adminNotesJson) {
      try {
        parsedNotes = JSON.parse(realJob.adminNotesJson);
      } catch {}
    }
    if (task.legType === "pickup") {
      if (["picked_up", "billing", "active", "ready_to_wash", "washed", "delivery", "completed", "cancel"].includes(status)) {
        return false;
      }
      if (
        subStatus === "in_transit" ||
        realJob.legs?.pickupOutbound?.status === "in_transit" ||
        realJob.legs?.pickupOutbound?.status === "completed" ||
        realJob.legs?.pickupInbound?.status === "in_transit" ||
        realJob.legs?.pickupInbound?.status === "completed" ||
        hasUploadedProof(realJob.pickupProofImageUrl) ||
        hasUploadedProof(realJob.bagImageUrl)
      ) {
        return false;
      }
      return true;
    }
    if (["completed", "cancel"].includes(status)) {
      return false;
    }
    if (
      subStatus === "in_transit" ||
      realJob.legs?.deliveryOutbound?.status === "in_transit" ||
      realJob.legs?.deliveryOutbound?.status === "completed" ||
      hasUploadedProof(realJob.deliveryProofImageUrl) ||
      parsedNotes?.deliveryLoadedOnVehicleAt ||
      (Array.isArray(parsedNotes?.deliveryLoadedImageUrls) && parsedNotes.deliveryLoadedImageUrls.length > 0)
    ) {
      return false;
    }
    return true;
  };

  const toggleSimRiderOnline = async (rider: Rider) => {
    if (!canForceRiderOnlineStatus || togglingRiderIdsRef.current.has(rider.id)) return;

    const curState = simStateRef.current;
    const currentOverrides = curState.riderOnlineOverrides || {};
    const currentlyOnline = isSimRiderOnline(rider, currentOverrides);
    const riderLabel = rider.nickname || rider.name;

    if (currentlyOnline) {
      const compMap = curState.completedTaskTimes || {};
      const realJobById = new Map<string, Job>();
      for (const j of mergedLiveJobs) realJobById.set(j.id, j);

      const unstartedTasks = curState.simTasks
        .filter((s) => curState.assignments?.[s.taskId]?.simRiderId === rider.id)
        .map((s) => hydrateSimTask(s, compMap[s.taskId]))
        .filter((t) => isTaskUnstartedForForceOffline(t, realJobById.get(t.job.id)));

      const confirmMsg =
        unstartedTasks.length > 0
          ? `ยืนยันตัด ${riderLabel} เป็น Offline ทั้งระบบ?\n• Rider จะถูกเปลี่ยนสถานะเป็น Offline ในแอป Rider ด้วย\n• งานที่ยังไม่เริ่มของ ${riderLabel} จำนวน ${unstartedTasks.length} งาน จะถูกดีดกลับเข้า Unassigned ทันที (งานที่เริ่ม/ขึ้นรถแล้วจะยังอยู่กับ Rider)`
          : `ยืนยันตัด ${riderLabel} เป็น Offline ทั้งระบบ? (สถานะในแอป Rider จะเป็น Offline ด้วย)`;

      if (!window.confirm(confirmMsg)) return;

      togglingRiderIdsRef.current.add(rider.id);
      setTogglingRiderIds(new Set(togglingRiderIdsRef.current));
      try {
        // Protect tasks from client sync re-attachment during async DB updates
        const nowTs = Date.now();
        for (const t of unstartedTasks) {
          inFlightRealSyncRef.current.set(t.taskId, { riderId: "", ts: nowTs });
        }

        try {
          await riderStore.updateRider(rider.id, { status: "offline" });
        } catch (err) {
          for (const t of unstartedTasks) {
            inFlightRealSyncRef.current.delete(t.taskId);
          }
          console.error("[AutoAssignLive] Failed to force rider offline:", err);
          toast.error(`ไม่สามารถเปลี่ยนสถานะ ${riderLabel} เป็น Offline ได้`);
          return;
        }

        const tasksNeedingRealUnassign = unstartedTasks.filter((t) => {
          const rj = realJobById.get(t.job.id);
          return Boolean(
            (rj && getRealRiderIdForLeg(rj, t.legType) === rider.id) ||
              curState.assignments?.[t.taskId]?.syncedToRealJob
          );
        });

        const failedTaskIds = new Set<string>();
        if (tasksNeedingRealUnassign.length > 0) {
          const results = await Promise.all(
            tasksNeedingRealUnassign.map(async (t) => {
              const ok = await syncRealJobRiderAssignment(
                { taskId: t.taskId, jobId: t.job.id, legType: t.legType, scheduledAt: t.scheduledAt },
                ""
              );
              return { taskId: t.taskId, ok };
            })
          );
          for (const r of results) {
            if (!r.ok) {
              failedTaskIds.add(r.taskId);
              inFlightRealSyncRef.current.delete(r.taskId);
            }
          }
        }

        const bouncedTasks = unstartedTasks.filter((t) => !failedTaskIds.has(t.taskId));

        const latestState = simStateRef.current;
        const nextOverrides = { ...(latestState.riderOnlineOverrides || {}) };
        delete nextOverrides[rider.id];
        const nextAssignments: Record<string, SimAssignmentRecord> = { ...(latestState.assignments || {}) };
        const nextManualUnassigned: Record<string, boolean> = { ...(latestState.manualUnassignedTaskIds || {}) };
        for (const t of bouncedTasks) {
          delete nextAssignments[t.taskId];
          delete nextManualUnassigned[t.taskId];
        }

        const nextState: PersistedSimState = {
          ...latestState,
          dateKey: todayKey,
          assignments: nextAssignments,
          riderOnlineOverrides: nextOverrides,
          manualUnassignedTaskIds: nextManualUnassigned,
          updatedAt: new Date().toISOString(),
        };
        simStateRef.current = nextState;
        setSimState(nextState);

        if (isDbLoaded) {
          try {
            const serialized = JSON.stringify(nextState);
            setSyncStatus("saving");
            const saveRes = await saveDispatchAutoSimStateAction(dbStateKey, serialized);
            if (saveRes.success) {
              lastSavedJsonRef.current = serialized;
              setSyncStatus("synced");
            } else {
              setSyncStatus("error");
            }
          } catch {
            setSyncStatus("error");
          }
        }

        if (failedTaskIds.size > 0) {
          toast.warning(
            `ตัด ${riderLabel} เป็น Offline แล้ว แต่มี ${failedTaskIds.size} งานที่ปลด Rider จริงไม่สำเร็จ (คงไว้กับ Rider)`
          );
        } else {
          toast.success(
            bouncedTasks.length > 0
              ? `ตัด ${riderLabel} เป็น Offline ทั้งระบบแล้ว และดีด ${bouncedTasks.length} งานที่ยังไม่เริ่มกลับเข้า Unassigned`
              : `ตัด ${riderLabel} เป็น Offline ทั้งระบบแล้ว`
          );
        }

        if (bouncedTasks.length > 0) {
          void requestServerAutoAssign(true);
        }
      } finally {
        togglingRiderIdsRef.current.delete(rider.id);
        setTogglingRiderIds(new Set(togglingRiderIdsRef.current));
      }
      return;
    }

    // Setting rider ONLINE system-wide
    togglingRiderIdsRef.current.add(rider.id);
    setTogglingRiderIds(new Set(togglingRiderIdsRef.current));
    try {
      const latestState = simStateRef.current;
      if (latestState.riderOnlineOverrides?.[rider.id] !== undefined) {
        const nextOverrides = { ...(latestState.riderOnlineOverrides || {}) };
        delete nextOverrides[rider.id];
        const nextState: PersistedSimState = {
          ...latestState,
          dateKey: todayKey,
          riderOnlineOverrides: nextOverrides,
          updatedAt: new Date().toISOString(),
        };
        simStateRef.current = nextState;
        setSimState(nextState);

        if (isDbLoaded) {
          try {
            const serialized = JSON.stringify(nextState);
            setSyncStatus("saving");
            const saveRes = await saveDispatchAutoSimStateAction(dbStateKey, serialized);
            if (saveRes.success) {
              lastSavedJsonRef.current = serialized;
              setSyncStatus("synced");
            } else {
              setSyncStatus("error");
            }
          } catch {
            setSyncStatus("error");
          }
        }
      }

      try {
        await riderStore.updateRider(rider.id, { status: "online" });
      } catch (err) {
        console.error("[AutoAssignLive] Failed to set rider online:", err);
        toast.error(`ไม่สามารถเปลี่ยนสถานะ ${riderLabel} เป็น Online ได้`);
        return;
      }

      toast.success(`ตั้ง ${riderLabel} เป็น Online ทั้งระบบแล้ว`);
    } finally {
      togglingRiderIdsRef.current.delete(rider.id);
      setTogglingRiderIds(new Set(togglingRiderIdsRef.current));
    }
  };

  const computeSimTaskCommission = (s: SerializedSimTask, hydrated: SimTaskItem): number => {
    const cust = customers.find((c) => c.id === s.customerId);
    const realJob = mergedLiveJobs.find((j) => j.id === s.jobId);
    const bShop = shopLocations.find((b) => b.id === hydrated.laundryBranchId) || shopLocations[0];
    const dKm =
      bShop && isValidLatLng(bShop.coords) && isValidLatLng(hydrated.targetCoords)
        ? calculateEstimatedDistanceKm(bShop.coords, hydrated.targetCoords)
        : 2;
    const jobNoComm =
      Boolean((realJob as any)?.noRiderCommission) ||
      /no\s*rider\s*comm/i.test(String(realJob?.remark || ""));
    const commRes = calculateRiderCommission({
      customer: cust,
      isPickup: hydrated.legType === "pickup",
      pickupDist: dKm,
      isDelivery: hydrated.legType === "delivery",
      deliveryDist: dKm,
      systemSettings,
      branchId: bShop?.id,
      area: bShop?.area,
      branchName: bShop?.name,
      isVIP: Boolean(cust?.isVIP),
      noRiderCommission: Boolean(bShop?.noCommission) || jobNoComm,
    });
    return hydrated.legType === "pickup" ? commRes.pickupCommission : commRes.deliveryCommission;
  };

  const hydratedTasks = useMemo(
    () =>
      simState.simTasks
        .map((s) => {
          const hydrated = hydrateSimTask(s, completedTaskTimes[s.taskId]);
          hydrated.commissionBaht = computeSimTaskCommission(s, hydrated);
          return hydrated;
        })
        .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [simState.simTasks, completedTaskTimes, shopLocations, customers, mergedLiveJobs, systemSettings]
  );

  const isTaskInEffectiveArea = (task: SimTaskItem): boolean => {
    if (!isAreaRestricted && (!effectiveArea || effectiveArea === "ALL")) return true;
    const rawBranchId = String(task.laundryBranchId || task.job.branchId || "").trim();
    const jobBranchId = String(task.job.branchId || "").trim();
    if (isAreaRestricted && allowedBranchIds && allowedBranchIds.size > 0) {
      return Boolean(
        (rawBranchId && allowedBranchIds.has(rawBranchId)) ||
        (jobBranchId && allowedBranchIds.has(jobBranchId))
      );
    }
    const targetArea = String(effectiveArea || "").trim().toUpperCase();
    if (!targetArea || targetArea === "ALL") return true;
    const shop =
      shopLocations.find((s) => s.id === rawBranchId) ||
      shopLocations.find((s) => s.id === jobBranchId);
    if (shop?.area) {
      return String(shop.area).trim().toUpperCase() === targetArea;
    }
    const label = `${task.laundryBranchLabel || ""} ${rawBranchId}`.toLowerCase();
    if (targetArea === "PTY") {
      return rawBranchId === "SHOP-MOLCJ2X8" || label.includes("pty") || label.includes("pattaya");
    }
    if (targetArea === "BKK") {
      return !(rawBranchId === "SHOP-MOLCJ2X8" || label.includes("pty") || label.includes("pattaya"));
    }
    return true;
  };

  const visibleHydratedTasks = useMemo(
    () => hydratedTasks.filter(isTaskInEffectiveArea),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hydratedTasks, effectiveArea, isAreaRestricted, allowedBranchIds, shopLocations]
  );

  const isSimTaskRunnable = (t: SimTaskItem): boolean =>
    t.legType === "delivery" ? t.isReady && t.isCsoPaid : t.isReady;

  const isManRiderObj = (r: Rider): boolean =>
    r.id === "RIDER-005" ||
    (r.nickname || "").trim().toLowerCase() === "man" ||
    (r.name || "").trim().toLowerCase().startsWith("man ");

  // Build candidate riders using their current recorded position (last completed stop or branch origin)
  // and ONLY their remaining uncompleted RUNNABLE tasks so Not-Ready/Unpaid staging jobs never distort active ETAs!
  const buildSimCandidates = (currentState: PersistedSimState) => {
    const compMap = currentState.completedTaskTimes || {};
    const lastLocMap = currentState.riderLastLocations || {};
    const curHour = currentState.simClockHour ?? 10;
    const activeDateKey = todayKey;
    const simClockRef = getSimClockDate(curHour, activeDateKey);

    const tasks = currentState.simTasks
      .map((s) => hydrateSimTask(s, compMap[s.taskId]))
      .sort((a, b) => {
        const tierA = a.expressInfo?.isExpress ? (a.expressInfo.is100 ? 2 : 1) : 0;
        const tierB = b.expressInfo?.isExpress ? (b.expressInfo.is100 ? 2 : 1) : 0;
        if (tierA !== tierB) return tierB - tierA;
        return a.scheduledAt.getTime() - b.scheduledAt.getTime();
      });

    const branchInfos = shopLocations.map((s) => ({
      id: s.id,
      name: s.name,
      coords: s.coords,
      area: s.area,
    }));

    const riderStackMap = new Map<string, SimTaskItem[]>();
    riders.forEach((r) => riderStackMap.set(r.id, []));
    for (const t of tasks) {
      const rec = currentState.assignments[t.taskId];
      if (rec) {
        const arr = riderStackMap.get(rec.simRiderId);
        if (arr) arr.push(t);
      }
    }

    const candidates: CandidateRiderForAutoAssign<SimTaskItem>[] = riders
      .filter((r) => isSimRiderOnline(r, currentState.riderOnlineOverrides || {}))
      .map((r) => {
        const fullStack = riderStackMap.get(r.id) || [];
        const remainingRunnable = fullStack.filter((t) => !t.isCompleted && isSimTaskRunnable(t));
        const pendingBlocked = fullStack.filter((t) => !t.isCompleted && !isSimTaskRunnable(t));
        const effBranchId = getSimRiderBranchId(r, currentState.riderBranchOverrides || {});
        const riderBranch = shopLocations.find((s) => s.id === effBranchId) || null;
        const origin = lastLocMap[r.id]?.coords || riderBranch?.coords || getRiderOriginCoords(r);
        const totalCommissionBaht = fullStack.reduce((sum, t) => sum + (t.commissionBaht || 0), 0);
        return {
          riderId: r.id,
          riderName: r.name,
          riderNickname: r.nickname,
          status: "online",
          area: riderBranch?.area || null,
          homeBranchId: effBranchId,
          assignedBkkZone: getSimRiderZone(r.id, currentState.riderZoneOverrides || {}),
          origin,
          hasLiveGps: Boolean(lastLocMap[r.id]?.coords),
          currentTasks: remainingRunnable,
          totalDayCount: fullStack.length,
          totalCommissionBaht,
          pendingTasksCount: pendingBlocked.length,
          isDedicatedReserveRider: isManRiderObj(r),
          baseEval: optimizeSmartRiderRoute(origin, remainingRunnable, {
            branches: branchInfos,
            referenceTime: simClockRef,
            fallbackOriginCoords: origin,
            respectStrictTimeWindows: currentState.settings.respectStrictTimeWindows,
            ignoreNonMeetupTimeWindows: Boolean(currentState.settings.ignoreNonMeetupTimeWindows),
            ignoreBranchRouting: Boolean(currentState.settings.ignoreBranchRouting),
          }),
        };
      });

    return { tasks, branchInfos, simClockRef, candidates, riderStackMap };
  };

  // Master 5-Wave Optimal Dispatch Engine:
  // Wave 1: Dedicated Corporate (Prime Syn / Evolve -> Rider Man only)
  // Wave 2: Express Runnable Jobs (EXP 100% -> EXP 50%, strict on-time ETA)
  // Wave 3: Zero-Idle Online Rider Seeding (Global best [IdleRider, Task] branch-matched pair)
  // Wave 4: Standard Runnable Jobs (Same-Condo/Branch-Sweep bundle -> Chronological best-fit -> Extended zone fallback)
  // Wave 5: Blocked Staging Jobs (Not Ready / Unpaid CSO -> Pre-assigned to matching branch & zone at bottom of stack)
  const assignOneNextTask = (
    currentState: PersistedSimState
  ): {
    nextState: PersistedSimState;
    assignedTaskId: string | null;
    assignedTask?: SimTaskItem;
    assignedRiderId?: string;
    isPreStaged?: boolean;
  } => {
    const { tasks, branchInfos, simClockRef, candidates, riderStackMap } = buildSimCandidates(currentState);

    const unassigned = tasks.filter(
      (t) =>
        !t.isCompleted &&
        !currentState.assignments[t.taskId] &&
        !currentState.manualUnassignedTaskIds?.[t.taskId] &&
        getBangkokDateKey(t.scheduledAt) === todayKey
    );
    if (unassigned.length === 0 || candidates.length === 0) {
      return { nextState: currentState, assignedTaskId: null };
    }

    const manRider = riders.find(isManRiderObj);
    const manRiderIds = manRider ? [manRider.id] : ["RIDER-005"];

    const commitAssignment = (
      task: SimTaskItem,
      suggestion: RiderAutoAssignSuggestion,
      prefixTag?: string,
      isPreStaged = false
    ): {
      nextState: PersistedSimState;
      assignedTaskId: string;
      assignedTask: SimTaskItem;
      assignedRiderId: string;
      isPreStaged: boolean;
    } => {
      const isManDedicated = isDedicatedCorporateManTask(task);
      const tags: string[] = [];
      if (isManDedicated) tags.push("Dedicated Rider (Man Only)");
      if (prefixTag) tags.push(prefixTag);
      tags.push(suggestion.reason);

      return {
        nextState: {
          ...currentState,
          assignments: {
            ...currentState.assignments,
            [task.taskId]: {
              taskId: task.taskId,
              jobId: task.job.id,
              legType: task.legType,
              simRiderId: suggestion.riderId,
              assignedAt: new Date().toISOString(),
              reason: tags.join(" • "),
              detourKm: suggestion.detourKm,
              distFromRiderKm: suggestion.distFromRiderKm,
              distToNearestStopKm: suggestion.distToNearestStopKm,
              score: Math.round(suggestion.score * 100) / 100,
              insertedStopNumber: suggestion.insertedStopNumber,
              syncedToRealJob: !isPreStaged,
              isPreStaged,
            },
          },
        },
        assignedTaskId: task.taskId,
        assignedTask: task,
        assignedRiderId: suggestion.riderId,
        isPreStaged,
      };
    };

    const evalTask = (
      task: SimTaskItem,
      poolCandidates: CandidateRiderForAutoAssign<SimTaskItem>[],
      ignoreRadius = false,
      allowLateIfUnavoidable = false,
      allowCrossZoneFallback = false
    ): RiderAutoAssignSuggestion | null => {
      const jobBranch = task.job.branchId
        ? shopLocations.find((s) => s.id === task.job.branchId)
        : null;
      const isManDedicated = isDedicatedCorporateManTask(task);
      const taskBkkZone = classifyBkkTaskZone(task);
      return suggestBestRiderForTask(task, poolCandidates, {
        branches: branchInfos,
        referenceTime: simClockRef,
        maxRadiusKm: currentState.settings.maxRadiusKm,
        maxStopsPerRider: currentState.settings.maxDailyJobs,
        maxDailyTotalStops: currentState.settings.maxDailyJobs,
        shiftEndHour: currentState.settings.shiftEndHour,
        jobArea: jobBranch?.area || null,
        allowedRiderIds: isManDedicated ? manRiderIds : undefined,
        excludedRiderIds: currentState.rejectedRiderIdsByTask?.[task.taskId],
        respectStrictTimeWindows: currentState.settings.respectStrictTimeWindows,
        strictLateOnlyMeetup: true,
        ignoreNonMeetupTimeWindows: Boolean(currentState.settings.ignoreNonMeetupTimeWindows),
        disableWorkloadBalance: Boolean(currentState.settings.disableWorkloadBalance),
        balanceCommission: Boolean(currentState.settings.balanceCommission),
        taskCommissionBaht: task.commissionBaht,
        ignoreBranchRouting: Boolean(currentState.settings.ignoreBranchRouting),
        ignoreRadiusLimit: ignoreRadius,
        allowLateIfUnavoidable,
        taskBkkZone,
        allowCrossZoneFallback,
        useHistoricalPatterns: Boolean(currentState.settings.useHistoricalPatterns),
        historicalPatternProfile: currentState.settings.useHistoricalPatterns
          ? historicalDispatchProfile
          : null,
      });
    };

    const runnableUnassigned = unassigned.filter(isSimTaskRunnable);
    const blockedUnassigned = unassigned.filter((t) => !isSimTaskRunnable(t));
    const hasPendingCorporate = unassigned.some((t) => isDedicatedCorporateManTask(t));

    // WAVE 1: Dedicated Corporate Runnable Jobs (Prime Syn / Evolve -> Man Only, always bypass zone lock)
    const corporateRunnable = runnableUnassigned.filter((t) => isDedicatedCorporateManTask(t));
    for (const corpTask of corporateRunnable) {
      const sug =
        evalTask(corpTask, candidates, false, false, true) ||
        evalTask(corpTask, candidates, true, false, true) ||
        evalTask(corpTask, candidates, true, true, true);
      if (sug) return commitAssignment(corpTask, sug);
    }

    // WAVE 2: Express Runnable Jobs (EXP 100% -> EXP 50%, guaranteed on-time priority)
    const expressRunnable = runnableUnassigned.filter(
      (t) => Boolean(t.expressInfo?.isExpress) && !isDedicatedCorporateManTask(t)
    );
    for (const expTask of expressRunnable) {
      const sug =
        evalTask(expTask, candidates, false, false) ||
        evalTask(expTask, candidates, true, false) ||
        evalTask(expTask, candidates, true, true);
      if (sug) return commitAssignment(expTask, sug);
    }

    // WAVE 3A: Mandatory Start-At-Branch Laundry Load! (Skipped when ignoreBranchRouting is enabled)
    if (!currentState.settings.ignoreBranchRouting) {
      const ridersWithoutHomeBranchLoad = candidates.filter((c) => {
      if (c.isDedicatedReserveRider && hasPendingCorporate && (c.totalDayCount ?? 0) > 0) return false;
      const hasHomeDelivery = c.currentTasks.some(
        (ct) => ct.legType === "delivery" && ct.laundryBranchId === c.homeBranchId
      );
      return !hasHomeDelivery;
    });
    if (ridersWithoutHomeBranchLoad.length > 0) {
      const runnableDeliveries = runnableUnassigned.filter(
        (t) => t.legType === "delivery" && !isDedicatedCorporateManTask(t)
      );
      if (runnableDeliveries.length > 0) {
        for (const ignoreRad of [false, true]) {
          let bestStartTask: SimTaskItem | null = null;
          let bestStartSug: RiderAutoAssignSuggestion | null = null;
          for (const dTask of runnableDeliveries) {
            const sameBranchRiders = ridersWithoutHomeBranchLoad.filter(
              (c) => c.homeBranchId === dTask.laundryBranchId
            );
            if (sameBranchRiders.length === 0) continue;
            const sug = evalTask(dTask, sameBranchRiders, ignoreRad);
            if (sug && (!bestStartSug || sug.score < bestStartSug.score)) {
              bestStartSug = sug;
              bestStartTask = dTask;
            }
          }
          if (bestStartTask && bestStartSug) {
            return commitAssignment(bestStartTask, bestStartSug, "🏁 Start at Home Branch (รับผ้าที่สาขาก่อน)");
          }
        }
      }
    }
    }

    // WAVE 3B: Zero-Idle Online Rider Seeding (Fallback if a branch had fewer Deliveries than Riders)
    // Prefer seeding idle riders with buildings NOT already owned by another active rider so same-building jobs bundle together!
    const idleCandidates = candidates.filter(
      (c) =>
        (c.totalDayCount ?? 0) === 0 &&
        !(c.isDedicatedReserveRider && hasPendingCorporate)
    );
    if (idleCandidates.length > 0 && runnableUnassigned.length > 0) {
      const nonCorpRunnable = runnableUnassigned.filter((t) => !isDedicatedCorporateManTask(t));
      const isBuildingClaimedByActiveRider = (task: SimTaskItem) =>
        candidates.some(
          (c) =>
            c.currentTasks.length > 0 &&
            c.currentTasks.some((ct) => isSameBuildingTask(ct, task))
        );
      const unclaimedBuildingTasks = nonCorpRunnable.filter((t) => !isBuildingClaimedByActiveRider(t));
      const seedPools = unclaimedBuildingTasks.length > 0 ? [unclaimedBuildingTasks, nonCorpRunnable] : [nonCorpRunnable];

      for (const seedPool of seedPools) {
        for (const ignoreRad of [false, true]) {
          let bestSeedTask: SimTaskItem | null = null;
          let bestSeedSug: RiderAutoAssignSuggestion | null = null;
          for (const t of seedPool) {
            const sug = evalTask(t, idleCandidates, ignoreRad);
            if (sug && (!bestSeedSug || sug.score < bestSeedSug.score)) {
              bestSeedSug = sug;
              bestSeedTask = t;
            }
          }
          if (bestSeedTask && bestSeedSug) {
            return commitAssignment(bestSeedTask, bestSeedSug, "Initial Branch Seed");
          }
        }
      }
    }

    // WAVE 4: Standard Runnable Jobs (when balanceCommission is ON, assign highest-commission jobs first [LPT] to keep <= 50 THB spread)
    const rawStandardRunnable = runnableUnassigned.filter((t) => !isDedicatedCorporateManTask(t));
    const standardRunnable = currentState.settings.balanceCommission
      ? [...rawStandardRunnable].sort((a, b) => (b.commissionBaht || 0) - (a.commissionBaht || 0))
      : rawStandardRunnable;
    if (standardRunnable.length > 0) {
      // 4A: Lock in Ultra-High Synergy Bundles first (Same-Building/Condo <= 0.15km or balanced Home-Branch Sweep)
      let bestSynergyTask: SimTaskItem | null = null;
      let bestSynergySug: RiderAutoAssignSuggestion | null = null;
      for (const t of standardRunnable) {
        const sug = evalTask(t, candidates, false);
        if (!sug) continue;
        const wonCand = candidates.find((c) => c.riderId === sug.riderId);
        const isSameCondo =
          sug.distToNearestStopKm <= 0.15 ||
          Boolean(wonCand?.currentTasks.some((ct) => isSameBuildingTask(ct, t)));
        const areaCands = candidates.filter((c) => !wonCand?.area || !c.area || c.area === wonCand.area);
        const minAreaCount = areaCands.length > 0 ? Math.min(...areaCands.map((c) => c.totalDayCount ?? 0)) : 0;
        const minAreaComm = areaCands.length > 0 ? Math.min(...areaCands.map((c) => c.totalCommissionBaht ?? 0)) : 0;
        const withinBalance =
          (Boolean(currentState.settings.disableWorkloadBalance) ||
            (wonCand?.totalDayCount ?? 0) - minAreaCount <= 2) &&
          (!currentState.settings.balanceCommission ||
            (wonCand?.totalCommissionBaht ?? 0) - minAreaComm <= 50);
        if ((isSameCondo || (sug.score <= -1.2 && withinBalance)) && (!bestSynergySug || sug.score < bestSynergySug.score)) {
          bestSynergySug = sug;
          bestSynergyTask = t;
        }
      }
      if (bestSynergyTask && bestSynergySug) {
        return commitAssignment(bestSynergyTask, bestSynergySug);
      }

      // 4B: Chronological Best-Fit within Zone / maxRadiusKm (strict SLA first, then unavoidable-late within same Zone)
      for (const t of standardRunnable) {
        const sug =
          evalTask(t, candidates, false, false, false) ||
          evalTask(t, candidates, false, true, false);
        if (sug) return commitAssignment(t, sug);
      }

      // 4C: Extended Area Sweep Fallback (absorbs outlying stops in the same city while keeping Meetup/Express on-time!)
      let bestFallbackTask: SimTaskItem | null = null;
      let bestFallbackSug: RiderAutoAssignSuggestion | null = null;
      for (const t of standardRunnable) {
        const sug =
          evalTask(t, candidates, true, false, false) ||
          evalTask(t, candidates, true, true, false) ||
          evalTask(t, candidates, true, false, true) ||
          evalTask(t, candidates, true, true, true);
        if (sug && (!bestFallbackSug || sug.score < bestFallbackSug.score)) {
          bestFallbackSug = sug;
          bestFallbackTask = t;
        }
      }
      if (bestFallbackTask && bestFallbackSug) {
        return commitAssignment(bestFallbackTask, bestFallbackSug, "Extended Zone Fit");
      }
    }

    // WAVE 5: Pre-Assign Blocked Jobs (Not Ready / Unpaid CSO -> Staged at bottom of best branch/zone rider)
    if (blockedUnassigned.length > 0) {
      const sortedBlocked = [...blockedUnassigned].sort((a, b) => {
        const corpA = isDedicatedCorporateManTask(a) ? 1 : 0;
        const corpB = isDedicatedCorporateManTask(b) ? 1 : 0;
        if (corpA !== corpB) return corpB - corpA;
        const expA = a.expressInfo?.isExpress ? (a.expressInfo.is100 ? 2 : 1) : 0;
        const expB = b.expressInfo?.isExpress ? (b.expressInfo.is100 ? 2 : 1) : 0;
        if (expA !== expB) return expB - expA;
        return a.scheduledAt.getTime() - b.scheduledAt.getTime();
      });

      for (const bTask of sortedBlocked) {
        const isManDedicated = isDedicatedCorporateManTask(bTask);
        const jobBranch = bTask.job.branchId
          ? shopLocations.find((s) => s.id === bTask.job.branchId)
          : null;
        const jobAreaUpper = (jobBranch?.area || "").toUpperCase();

        let bestCand: CandidateRiderForAutoAssign<SimTaskItem> | null = null;
        let bestStagingScore = Infinity;
        let bestDistKm = 0;

        for (const cand of candidates) {
          if (isManDedicated && !manRiderIds.includes(cand.riderId)) continue;
          if ((currentState.rejectedRiderIdsByTask?.[bTask.taskId] || []).includes(cand.riderId)) continue;
          const dayCount = cand.totalDayCount ?? 0;
          if (dayCount >= currentState.settings.maxDailyJobs) continue;
          if (jobAreaUpper && cand.area && cand.area.toUpperCase() !== jobAreaUpper) continue;

          const distOrigin = isValidLatLng(cand.origin) && isValidLatLng(bTask.targetCoords)
            ? calculateEstimatedDistanceKm(cand.origin, bTask.targetCoords)
            : 8;
          const fullStack = riderStackMap.get(cand.riderId) || [];
          let minStopDist = distOrigin;
          let sameLaundryBranchCount = 0;
          let sumLat = 0;
          let sumLng = 0;
          let coordCount = 0;
          for (const st of fullStack) {
            if (st.laundryBranchId === bTask.laundryBranchId) sameLaundryBranchCount++;
            if (isValidLatLng(st.targetCoords) && isValidLatLng(bTask.targetCoords)) {
              const d = calculateEstimatedDistanceKm(st.targetCoords, bTask.targetCoords);
              if (d < minStopDist) minStopDist = d;
              const w = coordCount === 0 ? 2 : 1;
              sumLat += st.targetCoords.lat * w;
              sumLng += st.targetCoords.lng * w;
              coordCount += w;
            }
          }
          const distFromZoneCentroid =
            coordCount > 0 && isValidLatLng(bTask.targetCoords)
              ? calculateEstimatedDistanceKm({ lat: sumLat / coordCount, lng: sumLng / coordCount }, bTask.targetCoords)
              : distOrigin;
          const zoneCohesionPenalty =
            coordCount > 0
              ? distFromZoneCentroid * 0.65 + (distFromZoneCentroid <= 2.5 ? -2.0 : 0)
              : 0;

          const areaEligible = candidates.filter(
            (c) =>
              (!isManDedicated || manRiderIds.includes(c.riderId)) &&
              !(currentState.rejectedRiderIdsByTask?.[bTask.taskId] || []).includes(c.riderId) &&
              (!jobAreaUpper || !c.area || c.area.toUpperCase() === jobAreaUpper)
          );
          const minDayInArea =
            areaEligible.length > 0 ? Math.min(...areaEligible.map((c) => c.totalDayCount ?? 0)) : 0;
          const excessJobs = Math.max(0, dayCount - minDayInArea);

          const balancePenalty = currentState.settings.disableWorkloadBalance
            ? 0
            : excessJobs * 2.0;

          const minCommInArea =
            areaEligible.length > 0 ? Math.min(...areaEligible.map((c) => c.totalCommissionBaht ?? 0)) : 0;
          const excessComm = Math.max(0, (cand.totalCommissionBaht ?? 0) - minCommInArea);
          const commPenalty = currentState.settings.balanceCommission
            ? excessComm <= 50
              ? excessComm * 0.04
              : 50 * 0.04 + (excessComm - 50) * 0.18
            : 0;

          const bTaskZone = classifyBkkTaskZone(bTask);
          const candAssignedZone = cand.assignedBkkZone || "AUTO";
          const bkkZoneBonus =
            bTaskZone && candAssignedZone === bTaskZone
              ? -6.5
              : bTaskZone && candAssignedZone !== "AUTO" && candAssignedZone !== bTaskZone
                ? 9.0
                : 0;

          let stagingScore = minStopDist * 0.35 + zoneCohesionPenalty + bkkZoneBonus + dayCount * (currentState.settings.disableWorkloadBalance ? 0.05 : 0.45) + balancePenalty + commPenalty;
          if (dayCount === 0) stagingScore -= 8.0;
          if (!currentState.settings.ignoreBranchRouting) {
            if (cand.homeBranchId === bTask.laundryBranchId) stagingScore -= 3.5;
            else if (sameLaundryBranchCount > 0) stagingScore -= 2.0;
          }
          if (cand.isDedicatedReserveRider && !isManDedicated && dayCount > 0) stagingScore += 1.2;

          if (stagingScore < bestStagingScore) {
            bestStagingScore = stagingScore;
            bestCand = cand;
            bestDistKm = Math.round(minStopDist * 10) / 10;
          }
        }

        if (bestCand) {
          const stagingSug: RiderAutoAssignSuggestion = {
            riderId: bestCand.riderId,
            riderName: bestCand.riderName,
            riderNickname: bestCand.riderNickname,
            detourKm: 0,
            distFromRiderKm: bestDistKm,
            distToNearestStopKm: bestDistKm,
            insertedStopNumber: (bestCand.totalDayCount ?? 0) + 1,
            score: bestStagingScore,
            reason: `⏳ Pre-staged @ ${bTask.laundryBranchLabel} (รอ Ready / CSO Paid • ${bestDistKm} km)`,
          };
          return commitAssignment(bTask, stagingSug, undefined, true);
        }
      }
    }

    return { nextState: currentState, assignedTaskId: null };
  };

  // Resume auto-assign for a card that was manually parked in Unassigned Queue
  const handleResumeAutoAssignTask = async (taskId: string) => {
    const cur = simStateRef.current;
    if (!cur.manualUnassignedTaskIds?.[taskId]) return;
    const nextManual = { ...(cur.manualUnassignedTaskIds || {}) };
    delete nextManual[taskId];
    const nextState: PersistedSimState = {
      ...cur,
      manualUnassignedTaskIds: nextManual,
      updatedAt: new Date().toISOString(),
    };
    setSimState(nextState);
    toast.info("Auto-Assign resumed (ปลดล็อกงานกลับเข้าคิวอัตโนมัติแล้ว)");
    try {
      const serialized = JSON.stringify(nextState);
      const res = await saveDispatchAutoSimStateAction(dbStateKey, serialized);
      if (res.success) {
        lastSavedJsonRef.current = serialized;
      }
    } catch {}
    void requestServerAutoAssign(true);
  };

  // Cancel an assigned job -> return it to Unassigned, exclude cancelled rider, and clear real Job rider assignment
  const handleCancelAssignedTask = async (
    taskId: string,
    riderId: string,
    jobId: string,
    riderLabel: string
  ) => {
    const taskObj = hydratedTasks.find((t) => t.taskId === taskId);
    const prevSnapshot = simStateRef.current;

    setSimState((prev) => {
      const nextAssignments = { ...prev.assignments };
      delete nextAssignments[taskId];
      const nextManual = { ...(prev.manualUnassignedTaskIds || {}) };
      delete nextManual[taskId];
      const prevRejected = prev.rejectedRiderIdsByTask?.[taskId] || [];
      const nextRejected = prevRejected.includes(riderId) ? prevRejected : [...prevRejected, riderId];
      return {
        ...prev,
        assignments: nextAssignments,
        manualUnassignedTaskIds: nextManual,
        rejectedRiderIdsByTask: {
          ...(prev.rejectedRiderIdsByTask || {}),
          [taskId]: nextRejected,
        },
      };
    });

    if (taskObj) {
      const ok = await syncRealJobRiderAssignment(
        {
          taskId: taskObj.taskId,
          jobId: taskObj.job.id,
          legType: taskObj.legType,
          scheduledAt: taskObj.scheduledAt,
        },
        ""
      );
      if (!ok) {
        setSimState(prevSnapshot);
        toast.error(`Failed to unassign Rider for #${jobId} (ถอด Rider จริงไม่สำเร็จ คืนค่าเดิมแล้ว)`);
        return;
      }
    }

    toast.info(`Cancelled #${jobId} from ${riderLabel} → Unassigned (ถอด Rider จริงแล้ว ไม่จ่ายซ้ำคนเดิม)`);
  };

  // Open full Edit Job modal for a task by looking up the real job from mergedLiveJobs / allJobs
  const handleOpenRealJobDetail = (jobId: string, fallbackJob: Job) => {
    if (!onOpenJobDetail) return;
    const realJob =
      mergedLiveJobs.find((j) => String(j.id) === String(jobId)) ||
      allJobs.find((j) => String(j.id) === String(jobId)) ||
      fallbackJob;
    onOpenJobDetail(realJob);
  };

  // Manual reassign a task to another Rider (or back to Unassigned if targetRiderId is "") with full 2-Way Real Job sync
  const handleManualReassignTask = async (
    task: SimTaskItem,
    targetRiderId: string,
    fromRiderId?: string
  ) => {
    const curAssign = simStateRef.current.assignments[task.taskId];
    const effectiveFromRiderId = fromRiderId ?? curAssign?.simRiderId;

    if (!targetRiderId) {
      if (!effectiveFromRiderId) return;
      const fromRider = riders.find((r) => r.id === effectiveFromRiderId);
      const fromLabel = fromRider?.nickname || fromRider?.name || effectiveFromRiderId;
      const prevSnapshot = simStateRef.current;

      setSimState((prev) => {
        const nextAssignments = { ...prev.assignments };
        delete nextAssignments[task.taskId];
        return {
          ...prev,
          assignments: nextAssignments,
          manualUnassignedTaskIds: {
            ...(prev.manualUnassignedTaskIds || {}),
            [task.taskId]: true,
          },
        };
      });

      const ok = await syncRealJobRiderAssignment(
        {
          taskId: task.taskId,
          jobId: task.job.id,
          legType: task.legType,
          scheduledAt: task.scheduledAt,
        },
        ""
      );
      if (!ok) {
        setSimState(prevSnapshot);
        toast.error(`Failed to unassign Rider for #${task.job.id} (ถอด Rider จริงไม่สำเร็จ)`);
        return;
      }

      toast.info(`Moved #${task.job.id} from ${fromLabel} → Unassigned (ถอด Rider จริงแล้ว)`);
      return;
    }

    if (targetRiderId === effectiveFromRiderId) return;

    const targetRider = riders.find((r) => r.id === targetRiderId);
    if (!targetRider) return;
    const fromRider = effectiveFromRiderId ? riders.find((r) => r.id === effectiveFromRiderId) : null;
    const targetLabel = targetRider.nickname || targetRider.name.split(" ")[0];
    const fromLabel = fromRider ? fromRider.nickname || fromRider.name.split(" ")[0] : null;
    const riderOrigin = getRiderOriginCoords(targetRider);
    const distKm = Math.round(calculateEstimatedDistanceKm(riderOrigin, task.targetCoords) * 10) / 10;
    const prevSnapshot = simStateRef.current;

    setSimState((prev) => {
      const nextAssignments = { ...prev.assignments };
      nextAssignments[task.taskId] = {
        taskId: task.taskId,
        jobId: task.job.id,
        legType: task.legType,
        simRiderId: targetRiderId,
        assignedAt: new Date().toISOString(),
        reason: fromLabel
          ? `⇄ Manual Move: ${fromLabel} ➔ ${targetLabel} (โยกงานเอง)`
          : `⇄ Manual Assign ➔ ${targetLabel} (จ่ายงานเอง)`,
        detourKm: distKm,
        distFromRiderKm: distKm,
        distToNearestStopKm: distKm,
        score: 0,
        syncedToRealJob: true,
        isPreStaged: false,
      };
      const nextManual = { ...(prev.manualUnassignedTaskIds || {}) };
      delete nextManual[task.taskId];
      const prevRejected = (prev.rejectedRiderIdsByTask?.[task.taskId] || []).filter(
        (id) => id !== targetRiderId
      );
      if (effectiveFromRiderId && !prevRejected.includes(effectiveFromRiderId)) {
        prevRejected.push(effectiveFromRiderId);
      }
      return {
        ...prev,
        assignments: nextAssignments,
        manualUnassignedTaskIds: nextManual,
        rejectedRiderIdsByTask: {
          ...(prev.rejectedRiderIdsByTask || {}),
          [task.taskId]: prevRejected,
        },
      };
    });

    const ok = await syncRealJobRiderAssignment(
      {
        taskId: task.taskId,
        jobId: task.job.id,
        legType: task.legType,
        scheduledAt: task.scheduledAt,
      },
      targetRiderId
    );
    if (!ok) {
      setSimState(prevSnapshot);
      toast.error(`Failed to sync real Rider for #${task.job.id} (บันทึกเข้า Rider จริงไม่สำเร็จ คืนค่าเดิมแล้ว)`);
      return;
    }

    toast.success(
      fromLabel
        ? `Reassigned #${task.job.id} (${task.legType.toUpperCase()}) ${fromLabel} ➔ ${targetLabel} (ซิงก์ Rider จริงแล้ว)`
        : `Assigned #${task.job.id} (${task.legType.toUpperCase()}) ➔ ${targetLabel} (ซิงก์ Rider จริงแล้ว)`
    );
  };

  const handleStartDragTask = (
    e: React.DragEvent<HTMLDivElement>,
    task: SimTaskItem,
    fromRiderId?: string
  ) => {
    if (isLiveArchiveMode || task.isCompleted || syncingTaskIds.has(task.taskId)) {
      e.preventDefault();
      return;
    }
    draggedTaskRef.current = task;
    dragFromRiderIdRef.current = fromRiderId;
    try {
      e.dataTransfer.setData("text/plain", task.taskId);
      e.dataTransfer.effectAllowed = "move";
    } catch {}
    requestAnimationFrame(() => {
      setDraggedTask(task);
    });
  };

  const handleEndDragTask = () => {
    draggedTaskRef.current = null;
    dragFromRiderIdRef.current = undefined;
    setDraggedTask(null);
    setDragOverColumnId(null);
  };

  // Re-evaluate a task when it becomes Ready + CSO Paid (it may re-route to a better qualified rider at current sim time)
  const maybeRerouteNewlyUnlockedTask = (nextState: PersistedSimState, taskId: string): PersistedSimState => {
    const compMap = nextState.completedTaskTimes || {};
    if (compMap[taskId]) return nextState; // Already completed

    const serialized = nextState.simTasks.find((s) => s.taskId === taskId);
    if (!serialized) return nextState;
    const task = hydrateSimTask(serialized, undefined);
    const isRunnable = task.legType === "delivery" ? task.isReady && task.isCsoPaid : task.isReady;
    if (!isRunnable) return nextState;

    const existingRec = nextState.assignments[taskId];
    const { branchInfos, simClockRef, candidates } = buildSimCandidates(nextState);
    // Exclude this task itself from candidates' baseEval before re-evaluating best rider
    const cleanCandidates = candidates.map((c) => {
      const filteredTasks = c.currentTasks.filter((t) => t.taskId !== taskId);
      const otherDayCount = nextState.simTasks.filter(
        (s) => s.taskId !== taskId && nextState.assignments[s.taskId]?.simRiderId === c.riderId
      ).length;
      return {
        ...c,
        currentTasks: filteredTasks,
        totalDayCount: otherDayCount,
        baseEval: optimizeSmartRiderRoute(c.origin, filteredTasks, {
          branches: branchInfos,
          referenceTime: simClockRef,
          fallbackOriginCoords: c.origin,
          respectStrictTimeWindows: nextState.settings.respectStrictTimeWindows,
          ignoreNonMeetupTimeWindows: Boolean(nextState.settings.ignoreNonMeetupTimeWindows),
          ignoreBranchRouting: Boolean(nextState.settings.ignoreBranchRouting),
        }),
      };
    });

    const isManDedicatedJob = isDedicatedCorporateManTask(task);
    let allowedRiderIds: string[] | undefined = undefined;
    if (isManDedicatedJob) {
      const manRider = riders.find(isManRiderObj);
      allowedRiderIds = manRider ? [manRider.id] : ["RIDER-005"];
    }

    const jobBranch = task.job.branchId ? shopLocations.find((s) => s.id === task.job.branchId) : null;
    const baseOpts = {
      branches: branchInfos,
      referenceTime: simClockRef,
      maxRadiusKm: nextState.settings.maxRadiusKm,
      maxStopsPerRider: nextState.settings.maxDailyJobs,
      maxDailyTotalStops: nextState.settings.maxDailyJobs,
      shiftEndHour: nextState.settings.shiftEndHour,
      jobArea: jobBranch?.area || null,
      allowedRiderIds,
      excludedRiderIds: nextState.rejectedRiderIdsByTask?.[taskId],
      respectStrictTimeWindows: nextState.settings.respectStrictTimeWindows,
      strictLateOnlyMeetup: true,
      ignoreNonMeetupTimeWindows: Boolean(nextState.settings.ignoreNonMeetupTimeWindows),
      disableWorkloadBalance: Boolean(nextState.settings.disableWorkloadBalance),
      ignoreBranchRouting: Boolean(nextState.settings.ignoreBranchRouting),
      useHistoricalPatterns: Boolean(nextState.settings.useHistoricalPatterns),
      historicalPatternProfile: nextState.settings.useHistoricalPatterns
        ? historicalDispatchProfile
        : null,
    };
    const suggestion =
      suggestBestRiderForTask(task, cleanCandidates, baseOpts) ||
      suggestBestRiderForTask(task, cleanCandidates, { ...baseOpts, ignoreRadiusLimit: true });

    if (!suggestion) return nextState;

    const changedRider = existingRec && existingRec.simRiderId !== suggestion.riderId;
    if (changedRider) {
      toast.success(
        `Job #${task.job.id} ready → routed to ${suggestion.riderNickname || suggestion.riderName} @ ${formatSimClockHour(nextState.simClockHour ?? 10)} (พร้อมส่งแล้ว ย้ายสายใกล้สุด)`
      );
    }

    return {
      ...nextState,
      assignments: {
        ...nextState.assignments,
        [taskId]: {
          taskId,
          jobId: task.job.id,
          legType: task.legType,
          simRiderId: suggestion.riderId,
          assignedAt: new Date().toISOString(),
          reason: `${changedRider ? "Re-routed @ " + formatSimClockHour(nextState.simClockHour ?? 10) + " • " : ""}${
            isManDedicatedJob ? "Dedicated Rider (Man Only) • " : ""
          }${suggestion.reason}`,
          detourKm: suggestion.detourKm,
          distFromRiderKm: suggestion.distFromRiderKm,
          distToNearestStopKm: suggestion.distToNearestStopKm,
          score: Math.round(suggestion.score * 100) / 100,
          insertedStopNumber: suggestion.insertedStopNumber,
          syncedToRealJob: true,
          isPreStaged: false,
        },
      },
    };
  };

  const applyUnlockRerouteAndSync = (updated: PersistedSimState, taskId: string) => {
    const next = maybeRerouteNewlyUnlockedTask(updated, taskId);
    setSimState(next);
  };

  const toggleTaskReady = (taskId: string) => {
    if (isRiderRole) return;
    const cur = simStateRef.current;
    const updated: PersistedSimState = {
      ...cur,
      simTasks: cur.simTasks.map((t) =>
        t.taskId === taskId ? { ...t, isReady: !(t.isReady !== false) } : t
      ),
    };
    applyUnlockRerouteAndSync(updated, taskId);
  };

  const toggleTaskCsoPaid = (taskId: string) => {
    if (isRiderRole) return;
    const cur = simStateRef.current;
    const updated: PersistedSimState = {
      ...cur,
      simTasks: cur.simTasks.map((t) =>
        t.taskId === taskId ? { ...t, isCsoPaid: !(t.isCsoPaid !== false) } : t
      ),
    };
    applyUnlockRerouteAndSync(updated, taskId);
  };

  const updateSetting = <K extends keyof SimSettings>(key: K, value: SimSettings[K]) => {
    setSimState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        [key]: value,
      },
    }));
  };

  const { simRiderColumns, unassignedTasks, kpis } = useMemo(() => {
    const branchInfos = shopLocations.map((s) => ({
      id: s.id,
      name: s.name,
      coords: s.coords,
      area: s.area,
    }));
    const activeDateKey = todayKey;
    const simClockRef = getSimClockDate(simClockHour, activeDateKey);

    const cols = riders.map((rider) => {
      const stackEntries: Array<{ task: SimTaskItem; record: SimAssignmentRecord }> = [];
      for (const task of hydratedTasks) {
        const rec = assignments[task.taskId];
        if (rec && rec.simRiderId === rider.id) {
          stackEntries.push({ task, record: rec });
        }
      }

      const riderHomeBranchId = getSimRiderBranchId(rider, riderBranchOverrides);
      const riderHomeBranchLabel = getSimBranchShortLabel(riderHomeBranchId);

      const isTaskRunnable = (t: SimTaskItem) =>
        t.legType === "delivery" ? t.isReady && t.isCsoPaid : t.isReady;

      const activeTasks = stackEntries.map((e) => e.task);
      const readyUncompletedTasks = activeTasks.filter((t) => !t.isCompleted && isTaskRunnable(t));
      const riderBranchObj = shopLocations.find((s) => s.id === riderHomeBranchId) || null;
      const lastLoc = riderLastLocations[rider.id];
      const origin = lastLoc?.coords || riderBranchObj?.coords || getRiderOriginCoords(rider);
      const activeEval = optimizeSmartRiderRoute(origin, readyUncompletedTasks, {
        branches: branchInfos,
        referenceTime: getSimClockDate(simClockHour, activeDateKey),
        fallbackOriginCoords: origin,
        respectStrictTimeWindows: settings.respectStrictTimeWindows,
        ignoreNonMeetupTimeWindows: Boolean(settings.ignoreNonMeetupTimeWindows),
        ignoreBranchRouting: Boolean(settings.ignoreBranchRouting),
      });

      const stopOrderMap = new Map<string, number>();
      activeEval.stops.forEach((s, idx) => {
        stopOrderMap.set(s.task.taskId, idx);
      });

      // Sort stack:
      // 1. Completed jobs stay on top as history
      // 2. Runnable (Ready+Paid) follow the exact optimized route order (Express prioritized on-time)
      // 3. Blocked (Not Ready / Unpaid CSO) stay at bottom (Express first, then scheduled time)
      stackEntries.sort((a, b) => {
        if (a.task.isCompleted !== b.task.isCompleted) {
          return a.task.isCompleted ? -1 : 1;
        }
        const aRun = isTaskRunnable(a.task);
        const bRun = isTaskRunnable(b.task);
        if (aRun !== bRun) {
          return aRun ? -1 : 1;
        }
        if (aRun && bRun && !a.task.isCompleted && !b.task.isCompleted) {
          const orderA = stopOrderMap.get(a.task.taskId) ?? Number.MAX_SAFE_INTEGER;
          const orderB = stopOrderMap.get(b.task.taskId) ?? Number.MAX_SAFE_INTEGER;
          if (orderA !== orderB) return orderA - orderB;
        }
        const expA = a.task.expressInfo?.isExpress ? (a.task.expressInfo.is100 ? 2 : 1) : 0;
        const expB = b.task.expressInfo?.isExpress ? (b.task.expressInfo.is100 ? 2 : 1) : 0;
        if (expA !== expB) return expB - expA;
        return a.task.scheduledAt.getTime() - b.task.scheduledAt.getTime();
      });

      const soi15Count = stackEntries.filter((e) => e.task.laundryBranchLabel === "Soi 15").length;
      const pkCount = stackEntries.filter((e) => e.task.laundryBranchLabel === "PK").length;
      const completedCount = stackEntries.filter((e) => e.task.isCompleted).length;

      const pickupCount = activeTasks.filter((t) => t.legType === "pickup").length;
      const deliveryCount = activeTasks.filter((t) => t.legType === "delivery").length;
      const estFinishTime =
        readyUncompletedTasks.length > 0 && activeEval.stops.length > 0
          ? activeEval.stops[activeEval.stops.length - 1].estimatedArrivalAt
          : null;

      const areaCode = (riderBranchObj?.area || "").toUpperCase() === "PTY" ||
        (riderBranchObj?.name || "").toLowerCase().includes("pattaya") ||
        riderHomeBranchId.toLowerCase().includes("pty")
        ? "PTY"
        : "BKK";
      const isSimOnline = isSimRiderOnline(rider, riderOnlineOverrides);

      const fallbackAllEval =
        !activeEval.googleMapsUrl && activeTasks.length > 0
          ? optimizeSmartRiderRoute(
              riderBranchObj?.coords || getRiderOriginCoords(rider),
              activeTasks,
              {
                branches: branchInfos,
                referenceTime: getSimClockDate(simClockHour, activeDateKey),
                fallbackOriginCoords: origin,
                respectStrictTimeWindows: settings.respectStrictTimeWindows,
                ignoreNonMeetupTimeWindows: Boolean(settings.ignoreNonMeetupTimeWindows),
                ignoreBranchRouting: Boolean(settings.ignoreBranchRouting),
              }
            )
          : null;

      const totalCommissionBaht = activeTasks.reduce((sum, t) => sum + (t.commissionBaht || 0), 0);

      return {
        rider,
        riderHomeBranchId,
        riderHomeBranchLabel,
        soi15Count,
        pkCount,
        completedCount,
        lastLoc,
        areaCode,
        isSimOnline,
        stackEntries,
        pickupCount,
        deliveryCount,
        totalCommissionBaht,
        totalDistanceKm: activeEval.totalRealDistanceKm,
        googleMapsUrl: activeEval.googleMapsUrl || fallbackAllEval?.googleMapsUrl || "",
        estFinishTime,
      };
    });

    cols.sort((a, b) => {
      // 1. Online riders always move to the left first
      const aOnline = a.isSimOnline ? 1 : 0;
      const bOnline = b.isSimOnline ? 1 : 0;
      if (aOnline !== bOnline) return bOnline - aOnline;

      // 2. BKK before PTY
      const aBkk = a.areaCode === "BKK" ? 1 : 0;
      const bBkk = b.areaCode === "BKK" ? 1 : 0;
      if (aBkk !== bBkk) return bBkk - aBkk;

      // 3. Higher stack count, then name
      if (b.stackEntries.length !== a.stackEntries.length) {
        return b.stackEntries.length - a.stackEntries.length;
      }
      return a.rider.name.localeCompare(b.rider.name);
    });

    const activeBoardDateKey = isLiveArchiveMode ? viewLiveDateKey : todayKey;
    const unassigned = visibleHydratedTasks.filter(
      (t) =>
        !assignments[t.taskId] &&
        !t.isCompleted &&
        getBangkokDateKey(t.scheduledAt) === activeBoardDateKey
    );
    const assignedCount = visibleHydratedTasks.length - unassigned.length;
    const pickupTotal = visibleHydratedTasks.filter((t) => t.legType === "pickup").length;
    const deliveryTotal = visibleHydratedTasks.filter((t) => t.legType === "delivery").length;

    return {
      simRiderColumns: cols,
      unassignedTasks: unassigned,
      kpis: {
        totalSimulatedJobs: visibleHydratedTasks.length,
        assignedCount,
        unassignedCount: unassigned.length,
        pickupTotal,
        deliveryTotal,
      },
    };
  }, [riders, hydratedTasks, visibleHydratedTasks, assignments, riderOnlineOverrides, riderBranchOverrides, riderLastLocations, simClockHour, shopLocations, getRiderOriginCoords, settings.respectStrictTimeWindows, settings.ignoreNonMeetupTimeWindows, settings.ignoreBranchRouting, isLiveArchiveMode, viewLiveDateKey, todayKey, effectiveArea, isAreaRestricted, allowedBranchIds]);


  const buildExportRows = () => {
    const activeDate = viewLiveDateKey;
    return visibleHydratedTasks.map((t) => {
      const assignRec = assignments[t.taskId];
      const meta = realMetaByJobId[t.job.id];
      const createdIso =
        meta?.createdAtIso || (t.job.createdAt ? new Date(t.job.createdAt).toISOString() : "");
      const storefrontAssignedIso =
        t.legType === "delivery" ? meta?.deliveryAssignedAtIso : meta?.pickupAssignedAtIso;
      const storefrontRider =
        t.legType === "delivery" ? meta?.deliveryAssignedRiderName : meta?.pickupAssignedRiderName;
      const assignedRiderObj = assignRec ? riders.find((r) => r.id === assignRec.simRiderId) : null;
      const autoRiderLabel = assignedRiderObj
        ? assignedRiderObj.nickname || assignedRiderObj.name
        : assignRec?.simRiderId || "Unassigned";
      const doneAtLabel = simState.completedTaskTimes?.[t.taskId];
      return {
        date: activeDate,
        jobId: t.job.id,
        leg: t.legType === "pickup" ? "Pickup" : "Delivery",
        handover: t.handoverMode === "meetup" ? "Meet up" : "Lobby",
        customer: t.job.customerName || "-",
        location: t.targetLocation || "-",
        branch: t.laundryBranchLabel || "-",
        scheduledAt: format(t.scheduledAt, "dd/MM/yyyy HH:mm"),
        createdAt: createdIso ? format(new Date(createdIso), "dd/MM/yyyy HH:mm") : "-",
        storefrontAssignedAt: storefrontAssignedIso
          ? format(new Date(storefrontAssignedIso), "dd/MM/yyyy HH:mm")
          : "-",
        storefrontRider: storefrontRider || "-",
        autoAssignRider: autoRiderLabel,
        autoAssignTime: assignRec?.assignedAt
          ? format(new Date(assignRec.assignedAt), "HH:mm:ss")
          : "-",
        detourKm: assignRec ? String(assignRec.detourKm ?? 0) : "-",
        reason: assignRec?.reason || "-",
        status: t.isCompleted ? `Done (${doneAtLabel || "-"})` : assignRec ? "Assigned" : "Unassigned",
      };
    });
  };

  const handleExportLiveCsv = () => {
    const rows = buildExportRows();
    if (rows.length === 0) {
      toast.info("No jobs to export (ยังไม่มีข้อมูลคิวงานสำหรับ Export)");
      return;
    }
    const headers = [
      "Date",
      "Job ID",
      "Leg",
      "Handover",
      "Customer",
      "Location",
      "Branch",
      "Scheduled Time",
      "Created At",
      "Storefront Assigned At",
      "Storefront Rider",
      "Auto-Assign Rider",
      "Auto-Assign Time",
      "Detour Km",
      "Reason",
      "Status",
    ];
    const escCsv = (v: string) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csvLines = [
      headers.map(escCsv).join(","),
      ...rows.map((r) =>
        [
          r.date,
          `#${r.jobId}`,
          r.leg,
          r.handover,
          r.customer,
          r.location,
          r.branch,
          r.scheduledAt,
          r.createdAt,
          r.storefrontAssignedAt,
          r.storefrontRider,
          r.autoAssignRider,
          r.autoAssignTime,
          r.detourKm,
          r.reason,
          r.status,
        ]
          .map(escCsv)
          .join(",")
      ),
    ];
    const blob = new Blob(["\uFEFF" + csvLines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const activeDate = viewLiveDateKey;
    a.href = url;
    a.download = `auto-assign-report-${activeDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported CSV for ${activeDate} (${rows.length} jobs / รายการ)`);
  };

  const handleExportLivePdf = () => {
    const rows = buildExportRows();
    if (rows.length === 0) {
      toast.info("No jobs to export (ยังไม่มีข้อมูลคิวงานสำหรับ Export)");
      return;
    }
    const activeDate = viewLiveDateKey;
    const esc = (s: any) =>
      String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    const doneCount = visibleHydratedTasks.filter((t) => t.isCompleted).length;
    const totalKm = simRiderColumns.reduce((s, c) => s + (c.totalDistanceKm || 0), 0);

    const riderSummaryRows = simRiderColumns
      .filter((c) => c.stackEntries.length > 0 || c.isSimOnline)
      .map(
        (c, i) => `
        <tr>
          <td style="text-align:center;">${i + 1}</td>
          <td><strong>${esc(c.rider.nickname || c.rider.name)}</strong></td>
          <td>${esc(c.riderHomeBranchLabel)}</td>
          <td style="text-align:center;">${c.isSimOnline ? "Online" : "Offline"}</td>
          <td class="num">${c.stackEntries.length}</td>
          <td class="num">${c.pickupCount}</td>
          <td class="num">${c.deliveryCount}</td>
          <td class="num">${c.completedCount}</td>
          <td class="num">${(c.totalDistanceKm || 0).toFixed(1)} km</td>
          <td class="num">${c.estFinishTime ? esc(format(c.estFinishTime, "HH:mm")) : "–"}</td>
        </tr>`
      )
      .join("");

    const taskDetailRows = rows
      .map(
        (r, i) => `
        <tr>
          <td style="text-align:center;">${i + 1}</td>
          <td style="font-weight:700;">#${esc(r.jobId)}</td>
          <td>${esc(r.leg)}</td>
          <td>${esc(r.handover)}</td>
          <td><strong>${esc(r.customer)}</strong><br/><span style="color:#64748b;font-size:9px;">${esc(r.location)}</span></td>
          <td class="num">${esc(r.scheduledAt.slice(11))}</td>
          <td class="num">${esc(r.createdAt)}</td>
          <td>${r.storefrontAssignedAt !== "-" ? `<strong>${esc(r.storefrontAssignedAt.slice(11))}</strong> (${esc(r.storefrontRider)})` : "–"}</td>
          <td><strong>${esc(r.autoAssignRider)}</strong>${r.autoAssignTime !== "-" ? `<br/><span style="color:#64748b;font-size:9px;">@${esc(r.autoAssignTime)}</span>` : ""}</td>
          <td class="num">${r.detourKm !== "-" ? `+${esc(r.detourKm)} km` : "–"}</td>
          <td>${esc(r.status)}</td>
        </tr>`
      )
      .join("");

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>auto-assign-report-${esc(activeDate)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=Noto+Sans+Thai:wght@400;600;700&display=swap" rel="stylesheet">
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: 'Inter', 'Noto Sans Thai', sans-serif; color: #0f172a; margin: 0; font-size: 10px; line-height: 1.4; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 10px; }
    .title { font-size: 17px; font-weight: 800; margin: 0; }
    .kpi-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 12px; }
    .kpi { border: 1px solid #e2e8f0; border-top: 3px solid #4f46e5; border-radius: 8px; padding: 7px 10px; }
    .kpi-l { font-size: 8.5px; color: #64748b; font-weight: 700; text-transform: uppercase; }
    .kpi-v { font-size: 14px; font-weight: 800; margin-top: 2px; font-variant-numeric: tabular-nums; }
    .sec { font-size: 11px; font-weight: 700; margin: 12px 0 6px; padding-left: 8px; border-left: 3px solid #4f46e5; }
    table { width: 100%; border-collapse: collapse; border: 1px solid #e2e8f0; margin-bottom: 10px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 5px 6px; text-align: left; vertical-align: middle; }
    th { background: #f8fafc; font-size: 8.5px; font-weight: 700; text-transform: uppercase; color: #475569; white-space: nowrap; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">Auto-Assign Live Dispatch Report</h1>
      <div style="color:#475569;margin-top:2px;">Date: <strong>${esc(activeDate)}</strong> • Mode: Live Shadow</div>
    </div>
    <div style="text-align:right;color:#475569;">Printed: ${esc(format(new Date(), "dd/MM/yyyy HH:mm"))}</div>
  </div>
  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-l">Total Tasks</div><div class="kpi-v">${kpis.totalSimulatedJobs}</div></div>
    <div class="kpi" style="border-top-color:#7c3aed;"><div class="kpi-l">Auto-Assigned</div><div class="kpi-v">${kpis.assignedCount}</div></div>
    <div class="kpi" style="border-top-color:#d97706;"><div class="kpi-l">Unassigned</div><div class="kpi-v">${kpis.unassignedCount}</div></div>
    <div class="kpi" style="border-top-color:#059669;"><div class="kpi-l">Completed (Done)</div><div class="kpi-v">${doneCount}</div></div>
    <div class="kpi" style="border-top-color:#0284c7;"><div class="kpi-l">Est. Total Route</div><div class="kpi-v">${totalKm.toFixed(1)} km</div></div>
  </div>
  <div class="sec">1. Rider Dispatch Summary</div>
  <table>
    <thead><tr><th style="text-align:center;">#</th><th>Rider</th><th>Branch</th><th style="text-align:center;">Status</th><th class="num">Total</th><th class="num">Pickup</th><th class="num">Delivery</th><th class="num">Done</th><th class="num">Distance</th><th class="num">Est. Finish</th></tr></thead>
    <tbody>${riderSummaryRows}</tbody>
  </table>
  <div class="sec">2. Detailed Task &amp; Storefront Comparison</div>
  <table>
    <thead><tr><th style="text-align:center;">#</th><th>Job ID</th><th>Leg</th><th>Handover</th><th>Customer / Location</th><th class="num">Sched.</th><th class="num">Created At</th><th>Storefront Assign</th><th>Auto-Assign</th><th class="num">Detour</th><th>Status</th></tr></thead>
    <tbody>${taskDetailRows}</tbody>
  </table>
  <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 400); };</script>
</body>
</html>`;

    const win = window.open("", "_blank");
    if (!win) {
      toast.error("Pop-up blocked — please allow pop-ups to print (กรุณาอนุญาต Pop-up เพื่อพิมพ์ Report)");
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-slate-50/70 overflow-hidden">
      {/* Top Simulation Control Bar */}
      <div className="px-4 py-3 bg-white border-b border-slate-200 flex flex-col gap-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-violet-600 text-white flex items-center justify-center shadow-sm">
              <Bot size={18} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-black text-slate-900">
                  {showManagementControls ? "Auto-Assign Management (Live)" : "Auto-Assign Live"}
                </h3>
                <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-extrabold">
                  {showManagementControls
                    ? "Management • Full Controls"
                    : canOpenRealJobModal
                      ? "Live View • Click Job to Edit / Reassign"
                      : "Live View • Drag & Drop / Reassign"}
                </Badge>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                  ⏰ Auto 09:50
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    syncStatus === "synced"
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : syncStatus === "saving" || syncStatus === "loading"
                        ? "bg-amber-50 text-amber-700 border border-amber-200"
                        : "bg-rose-50 text-rose-700 border border-rose-200"
                  }`}
                >
                  <Cloud size={10} />
                  {syncStatus === "synced"
                    ? "Synced"
                    : syncStatus === "saving"
                      ? "Saving..."
                      : syncStatus === "loading"
                        ? "Loading..."
                        : "Sync Error"}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                {`Real-Time 2-Way Live Sync (${liveProductionTasks.length.toLocaleString()} jobs) — ซิงก์งานจริง 2 ทาง ลากสลับสายหรือ Auto-Assign จะอัปเดตเข้าแอป Rider ทันที`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 h-8 shadow-2xs">
                <CalendarDays size={13} className="text-indigo-600 shrink-0" />
                <span className="text-[11px] font-bold text-slate-500">Date (วันที่):</span>
                <input
                  type="date"
                  value={viewLiveDateKey}
                  max={todayKey}
                  onChange={(e) => {
                    const next = e.target.value || todayKey;
                    setViewLiveDateKey(next);
                  }}
                  className="bg-transparent text-xs font-black text-slate-800 focus:outline-none cursor-pointer"
                  title="View past Auto-Assign Live history (ดูประวัติย้อนหลังตามวันที่)"
                />
                {isLiveArchiveMode && (
                  <button
                    type="button"
                    onClick={() => setViewLiveDateKey(todayKey)}
                    className="ml-1 px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[10px] font-bold hover:bg-indigo-700 cursor-pointer"
                  >
                    Today (กลับวันนี้)
                  </button>
                )}
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleExportLiveCsv}
                disabled={visibleHydratedTasks.length === 0}
                className="h-8 text-xs font-bold gap-1.5 rounded-xl border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              >
                <Download size={13} />
                Export CSV
              </Button>

              <Button
                type="button"
                size="sm"
                onClick={handleExportLivePdf}
                disabled={visibleHydratedTasks.length === 0}
                className="h-8 text-xs font-bold gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white cursor-pointer shadow-xs"
              >
                <Printer size={13} />
                Export Report
              </Button>

              {canManageAutoAssign && (
                <button
                  type="button"
                  onClick={() => setPreviewStaffView((v) => !v)}
                  className={`h-8 px-2.5 text-[11px] font-bold rounded-xl border transition-colors cursor-pointer ${
                    previewStaffView
                      ? "bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100"
                      : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                  }`}
                  title="Toggle general staff view — hide Constraints (สลับมุมมองพนักงานทั่วไป ซ่อนเงื่อนไข)"
                >
                  {previewStaffView ? "⚙️ Management View (มุมมองจัดการ)" : "👁️ Staff View (มุมมองทั่วไป)"}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Tuning & KPI Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          {/* Tuning Parameters (Visible only to users with Auto-Assign Management permission) */}
          {showManagementControls ? (
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="inline-flex items-center gap-1 font-bold text-slate-600">
              <SlidersHorizontal size={13} className="text-violet-600" />
              Constraints:
            </span>

            {[
              {
                key: "respectStrictTimeWindows" as const,
                checked: Boolean(settings.respectStrictTimeWindows),
                label: "Strict Meet up Time (ห้ามแทรกจนงาน Meet up สาย)",
              },
              {
                key: "useHistoricalPatterns" as const,
                checked: Boolean(settings.useHistoricalPatterns),
                label: `Learned Patterns (${historicalDispatchProfile.analyzedLegsCount}) — เรียนรู้จากสถิติจริง`,
                title: `Use 30-day real dispatch history (${historicalDispatchProfile.analyzedLegsCount.toLocaleString()} legs / สถิติ 30 วัน)`,
              },
              {
                key: "ignoreNonMeetupTimeWindows" as const,
                checked: Boolean(settings.ignoreNonMeetupTimeWindows),
                label: "Ignore Lobby Time (ตัดเวลา Lobby สนแค่ Meet up)",
                title: "Ignore Lobby time windows; enforce Meet up strictly (ตัดเวลา Lobby คุมเข้มเฉพาะ Meet up)",
              },
              {
                key: "disableWorkloadBalance" as const,
                checked: Boolean(settings.disableWorkloadBalance),
                label: "Nearest/Zone First (ไม่เฉลี่ยจำนวนงาน)",
                title: "Prioritize nearest zone/distance over equal job count (เน้นใกล้/โซน แทนเฉลี่ยจำนวนงาน)",
              },
              {
                key: "balanceCommission" as const,
                checked: Boolean(settings.balanceCommission),
                label: "Balance Comm ±50฿ (เฉลี่ยค่าคอม)",
              },
              {
                key: "ignoreBranchRouting" as const,
                checked: Boolean(settings.ignoreBranchRouting),
                label: "Ignore Branch Routing (ไม่สนสาขารับ/คืนผ้า)",
                title: "Ignore pickup/return laundry branch rules (ไม่สนสาขารับ/คืนผ้า จัดตามโซนล้วนๆ)",
              },
            ].map((item) => (
              <label
                key={item.key}
                title={item.title}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg cursor-pointer select-none font-semibold border transition-colors ${
                  item.checked
                    ? "bg-indigo-50 text-indigo-900 border-indigo-300 shadow-2xs"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-800"
                }`}
              >
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={(e) => updateSetting(item.key, e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 accent-indigo-600 focus:ring-indigo-500 cursor-pointer"
                />
                <span>{item.label}</span>
              </label>
            ))}

            <div className="inline-flex items-center gap-1.5 bg-slate-100 px-2.5 py-1 rounded-lg font-semibold text-slate-700">
              <span>Max Radius:</span>
              <select
                value={settings.maxRadiusKm}
                onChange={(e) => updateSetting("maxRadiusKm", Number(e.target.value))}
                className="bg-white border border-slate-200 rounded px-1.5 py-0.5 text-xs font-bold text-indigo-700 cursor-pointer"
              >
                <option value={2.5}>2.5 km</option>
                <option value={3.5}>3.5 km</option>
                <option value={4.5}>4.5 km</option>
                <option value={6}>6.0 km</option>
                <option value={10}>10.0 km</option>
                <option value={999}>Unlimited (ไม่จำกัด)</option>
              </select>
            </div>

            <div className="inline-flex items-center gap-1.5 bg-slate-100 px-2.5 py-1 rounded-lg font-semibold text-slate-700">
              <span>Max Daily:</span>
              <select
                value={settings.maxDailyJobs}
                onChange={(e) => updateSetting("maxDailyJobs", Number(e.target.value))}
                className="bg-white border border-slate-200 rounded px-1.5 py-0.5 text-xs font-bold text-indigo-700 cursor-pointer"
              >
                <option value={20}>20 jobs/day (งาน/วัน)</option>
                <option value={25}>25 jobs/day (งาน/วัน)</option>
                <option value={30}>30 jobs/day (งาน/วัน)</option>
                <option value={35}>35 jobs/day (งาน/วัน)</option>
                <option value={40}>40 jobs/day (งาน/วัน)</option>
                <option value={45}>45 jobs/day (งาน/วัน)</option>
                <option value={50}>50 jobs/day (งาน/วัน)</option>
                <option value={60}>60 jobs/day (งาน/วัน)</option>
              </select>
            </div>

            <div className="inline-flex items-center gap-1.5 bg-slate-100 px-2.5 py-1 rounded-lg font-semibold text-slate-700">
              <span>Finish By:</span>
              <select
                value={settings.shiftEndHour ?? "none"}
                onChange={(e) =>
                  updateSetting(
                    "shiftEndHour",
                    e.target.value === "none" ? null : Number(e.target.value)
                  )
                }
                className="bg-white border border-slate-200 rounded px-1.5 py-0.5 text-xs font-bold text-emerald-700 cursor-pointer"
              >
                <option value={17.5}>17:30</option>
                <option value={18}>18:00</option>
                <option value={18.5}>18:30</option>
                <option value={19}>19:00</option>
                <option value="none">Unlimited (ไม่จำกัด)</option>
              </select>
            </div>
          </div>
          ) : (
            <div className="text-[11px] font-semibold text-slate-500">
              {canOpenRealJobModal ? (
                <>
                  💡 Click <strong className="text-slate-700">#Job</strong> or customer to <strong className="text-indigo-700">Edit Job</strong> (คลิกแก้ไขงาน) • Drag cards or use dropdown to reassign Rider (ลากหรือเลือกสลับ Rider)
                </>
              ) : (
                <>
                  💡 Drag cards to another Rider column or use the dropdown to reassign (ลากการ์ดไปคอลัมน์ Rider อื่น หรือใช้เมนูเพื่อสลับจ่ายงาน)
                </>
              )}
            </div>
          )}

          {/* Live Simulation KPIs */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700">
              Total Jobs (ทั้งหมด): <strong className="text-slate-900">{kpis.totalSimulatedJobs}</strong>{" "}
              <span className="text-slate-500 font-medium">
                (P:{kpis.pickupTotal} / D:{kpis.deliveryTotal})
              </span>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200/70">
              Unassigned: <strong>{kpis.unassignedCount}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-violet-50 text-violet-700 border border-violet-200/70">
              Assigned: <strong>{kpis.assignedCount}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Main Simulation Columns */}
      <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden p-3.5">
        <div className="flex items-stretch gap-3.5 h-full min-h-0 min-w-max">
          {/* Column 1: Unassigned Queue */}
          <div
            onDragEnter={(e) => {
              if (isLiveArchiveMode) return;
              e.preventDefault();
              if (dragOverColumnId !== "__unassigned__") {
                setDragOverColumnId("__unassigned__");
              }
            }}
            onDragOver={(e) => {
              if (isLiveArchiveMode) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dragOverColumnId !== "__unassigned__") {
                setDragOverColumnId("__unassigned__");
              }
            }}
            onDragLeave={(e) => {
              const related = e.relatedTarget as Node | null;
              if (related && e.currentTarget.contains(related)) return;
              setDragOverColumnId((prev) => (prev === "__unassigned__" ? null : prev));
            }}
            onDrop={(e) => {
              if (isLiveArchiveMode) return;
              e.preventDefault();
              const taskToMove = draggedTaskRef.current || draggedTask;
              const fromRiderId = dragFromRiderIdRef.current;
              handleEndDragTask();
              if (taskToMove && fromRiderId) {
                void handleManualReassignTask(taskToMove, "", fromRiderId);
              }
            }}
            className={`w-[295px] h-full min-h-0 shrink-0 flex flex-col rounded-2xl border transition-all ${
              dragOverColumnId === "__unassigned__"
                ? "border-amber-400 ring-2 ring-amber-400/35 bg-amber-50/70"
                : "border-amber-200/90 bg-amber-50/40"
            }`}
          >
            <div className="px-3.5 py-3 bg-white rounded-t-2xl border-b border-amber-200/70 flex items-center justify-between shrink-0">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                  <h4 className="text-xs font-black text-slate-900 uppercase">
                    Unassigned Queue
                  </h4>
                </div>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  Drag card to a Rider column to assign (ลากไปวางที่คอลัมน์ Rider เพื่อจ่ายงานจริง)
                </p>
              </div>
              <span className="px-2 py-0.5 rounded-full text-xs font-black bg-amber-100 text-amber-800">
                {unassignedTasks.length}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {unassignedTasks.length === 0 ? (
                <div className="text-center py-10 px-4 text-xs text-slate-400 font-medium">
                  <CheckCircle2 size={24} className="mx-auto mb-2 text-emerald-400" />
                  {visibleHydratedTasks.length === 0
                    ? "No jobs for selected date (ยังไม่มีคิวงานในวันที่เลือก)"
                    : "All unassigned jobs dispatched (จ่ายงานออกจากคิวครบแล้ว)"}
                </div>
              ) : (
                unassignedTasks.map((task) => {
                  const isSyncing = syncingTaskIds.has(task.taskId);
                  const isManualParked = Boolean(simState.manualUnassignedTaskIds?.[task.taskId]);
                  return (
                  <div
                    key={task.taskId}
                    draggable={!isLiveArchiveMode && !isSyncing}
                    onDragStart={(e) => handleStartDragTask(e, task)}
                    onDragEnd={handleEndDragTask}
                    className={`rounded-xl border border-l-4 p-2.5 shadow-2xs space-y-1.5 transition-all ${
                      !isLiveArchiveMode ? "cursor-grab active:cursor-grabbing hover:shadow-md" : ""
                    } ${isSyncing ? "opacity-50 pointer-events-none" : ""} ${
                      task.legType === "pickup"
                        ? "border-amber-200 border-l-amber-500 bg-amber-50/45"
                        : "border-sky-200 border-l-sky-600 bg-sky-50/45"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      {canOpenRealJobModal ? (
                        <button
                          type="button"
                          onClick={() => handleOpenRealJobDetail(task.job.id, task.job)}
                          className="font-mono text-[11px] font-black text-slate-800 hover:text-indigo-600 hover:underline cursor-pointer"
                          title="Click to Edit Job (คลิกเพื่อเปิดแก้ไขงาน)"
                        >
                          #{task.job.id}
                        </button>
                      ) : (
                        <span className="font-mono text-[11px] font-black text-slate-800">
                          #{task.job.id}
                        </span>
                      )}
                      <div className="flex items-center gap-1">
                        {task.expressInfo?.isExpress && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-rose-600 text-white inline-flex items-center gap-0.5">
                            <Zap size={8} className="fill-white" />
                            {task.expressInfo.label}
                          </span>
                        )}
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-black ${
                            task.handoverMode === "meetup"
                              ? "bg-rose-50 text-rose-700 border border-rose-200"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {task.handoverMode === "meetup" ? "Meet up" : "Lobby"}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9.5px] font-black uppercase ${
                            task.legType === "pickup"
                              ? "bg-amber-500 text-white"
                              : "bg-sky-600 text-white"
                          }`}
                        >
                          {task.legType}
                        </span>
                      </div>
                    </div>
                    <div
                      onClick={canOpenRealJobModal ? () => handleOpenRealJobDetail(task.job.id, task.job) : undefined}
                      className={canOpenRealJobModal ? "cursor-pointer group space-y-1" : "space-y-1"}
                      title={canOpenRealJobModal ? "Click to Edit Job (คลิกเพื่อเปิดแก้ไขงาน)" : undefined}
                    >
                      <p className="text-xs font-bold text-slate-900 group-hover:text-indigo-600 truncate">
                        {task.job.customerName}
                      </p>
                      <div className="flex items-start gap-1.5 text-[13px] font-medium text-slate-700 group-hover:text-indigo-700 leading-snug">
                        <MapPin size={13} className="shrink-0 mt-0.5 text-slate-500" />
                        <span className="line-clamp-2">{task.targetLocation}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 text-[10px] font-bold">
                      <span
                        className={`px-1.5 py-0.5 rounded border ${
                          task.laundryBranchLabel === "PK"
                            ? "bg-purple-50 text-purple-700 border-purple-200"
                            : task.laundryBranchLabel === "PTY"
                              ? "bg-orange-50 text-orange-700 border-orange-200"
                              : "bg-indigo-50 text-indigo-700 border-indigo-200"
                        }`}
                      >
                        {task.legType === "delivery"
                          ? `📦 Laundry @ ${task.laundryBranchLabel} (ผ้าอยู่สาขา)`
                          : `🏭 Return @ ${task.laundryBranchLabel} (คืนผ้าสาขา)`}
                      </span>
                      {(simState.rejectedRiderIdsByTask?.[task.taskId]?.length || 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded border bg-rose-50 text-rose-700 border-rose-200">
                          🚫 Skip (เว้น):{" "}
                          {(simState.rejectedRiderIdsByTask?.[task.taskId] || [])
                            .map((rid) => {
                              const r = riders.find((x) => x.id === rid);
                              return r?.nickname || r?.name || rid;
                            })
                            .join(", ")}
                        </span>
                      )}
                    </div>
                    {(() => {
                      const meta = realMetaByJobId[task.job.id];
                      const createdIso = meta?.createdAtIso || (task.job.createdAt ? new Date(task.job.createdAt).toISOString() : null);
                      const assignedIso = task.legType === "delivery" ? meta?.deliveryAssignedAtIso : meta?.pickupAssignedAtIso;
                      const assignedRider = task.legType === "delivery" ? meta?.deliveryAssignedRiderName : meta?.pickupAssignedRiderName;
                      if (!createdIso && !assignedIso) return null;
                    
  return (
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[9.5px] text-slate-500 bg-white/70 rounded-lg px-1.5 py-0.5 border border-slate-200/70">
                          {createdIso && (
                            <span>Created (สร้าง): <strong className="text-slate-700">{format(new Date(createdIso), "dd/MM HH:mm")}</strong></span>
                          )}
                          <span>
                            Assigned (หน้าร้านจ่าย):{" "}
                            {assignedIso ? (
                              <strong className="text-indigo-700">
                                {format(new Date(assignedIso), "HH:mm")}
                                {assignedRider ? ` (${assignedRider.split(" ")[0]})` : ""}
                              </strong>
                            ) : (
                              <span className="text-slate-400">Pending (ยังไม่จ่าย)</span>
                            )}
                          </span>
                        </div>
                      );
                    })()}
                    <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[10px] text-slate-500 gap-1">
                      <span className="inline-flex items-center gap-1 shrink-0">
                        <Clock size={10} />
                        {format(task.scheduledAt, "HH:mm")}
                      </span>
                      <div className="flex items-center gap-1 flex-wrap justify-end">
                        <select
                          value=""
                          onChange={(e) => {
                            if (e.target.value) {
                              handleManualReassignTask(task, e.target.value);
                            }
                          }}
                          className="h-5 text-[9.5px] font-bold bg-white hover:bg-indigo-50 border border-indigo-200 rounded px-1 text-indigo-700 max-w-[130px] truncate cursor-pointer"
                          title="Assign to Rider immediately (จ่ายงานให้ Rider ทันที)"
                        >
                          <option value="">➔ Assign Rider (จ่ายงาน)...</option>
                          {simRiderColumns.map((rc) => (
                            <option key={rc.rider.id} value={rc.rider.id}>
                              ➔ {rc.rider.nickname || rc.rider.name.split(" ")[0]}
                            </option>
                          ))}
                        </select>
                        {task.legType === "delivery" && (() => {
                          const isCodExempt = task.isCsoPaid && task.job?.isPaid === false && isCashCodJob(task.job);
                          return (
                            <button
                              type="button"
                              disabled={isRiderRole}
                              onClick={() => !isRiderRole && toggleTaskCsoPaid(task.taskId)}
                              className={`px-1.5 py-0.5 rounded font-bold border ${
                                isRiderRole ? "cursor-default" : "cursor-pointer"
                              } ${
                                isCodExempt
                                  ? `bg-amber-50 text-amber-800 border-amber-300 ${!isRiderRole ? "hover:bg-amber-100" : ""}`
                                  : task.isCsoPaid
                                    ? `bg-emerald-50 text-emerald-700 border-emerald-200 ${!isRiderRole ? "hover:bg-emerald-100" : ""}`
                                    : `bg-rose-50 text-rose-700 border-rose-300 ${!isRiderRole ? "hover:bg-rose-100" : ""}`
                              }`}
                              title={isRiderRole ? undefined : isCodExempt ? "Cash / COD — ไม่ต้องรอ CSO Paid สามารถจัดส่งได้ทันที" : "Toggle CSO Paid status (สลับสถานะชำระเงิน)"}
                            >
                              {isCodExempt ? "💵 Cash / COD" : task.isCsoPaid ? "✓ CSO Paid" : "💳 Unpaid (รอจ่าย)"}
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          disabled={isRiderRole}
                          onClick={() => !isRiderRole && toggleTaskReady(task.taskId)}
                          className={`px-1.5 py-0.5 rounded font-bold border ${
                            isRiderRole ? "cursor-default" : "cursor-pointer"
                          } ${
                            task.isReady
                              ? `bg-emerald-50 text-emerald-700 border-emerald-200 ${!isRiderRole ? "hover:bg-emerald-100" : ""}`
                              : `bg-orange-50 text-orange-700 border-orange-300 ${!isRiderRole ? "hover:bg-orange-100" : ""}`
                          }`}
                          title={isRiderRole ? undefined : "Toggle Ready / Not Ready (สลับสถานะความพร้อม)"}
                        >
                          {task.isReady ? "✓ Ready" : "⏳ Not Ready"}
                        </button>
                        {isManualParked && !isLiveArchiveMode && (
                          <button
                            type="button"
                            onClick={() => handleResumeAutoAssignTask(task.taskId)}
                            className="px-1.5 py-0.5 rounded font-bold cursor-pointer border border-violet-300 bg-violet-50 text-violet-700 hover:bg-violet-100"
                            title="Unlock for automatic assignment (ปลดล็อกให้ Auto-Assign จ่ายอัตโนมัติ)"
                          >
                            ⚡ Auto-Assign (ปล่อย Auto)
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Rider Live Stack Columns */}
          {simRiderColumns.map((col) => {
            const isSimOnline = isSimRiderOnline(col.rider);
            const isDropHighlight = dragOverColumnId === col.rider.id;

            return (
              <div
                key={col.rider.id}
                onDragEnter={(e) => {
                  if (isLiveArchiveMode) return;
                  e.preventDefault();
                  if (dragOverColumnId !== col.rider.id) {
                    setDragOverColumnId(col.rider.id);
                  }
                }}
                onDragOver={(e) => {
                  if (isLiveArchiveMode) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverColumnId !== col.rider.id) {
                    setDragOverColumnId(col.rider.id);
                  }
                }}
                onDragLeave={(e) => {
                  const related = e.relatedTarget as Node | null;
                  if (related && e.currentTarget.contains(related)) return;
                  setDragOverColumnId((prev) => (prev === col.rider.id ? null : prev));
                }}
                onDrop={(e) => {
                  if (isLiveArchiveMode) return;
                  e.preventDefault();
                  const taskToMove = draggedTaskRef.current || draggedTask;
                  const fromRiderId = dragFromRiderIdRef.current;
                  handleEndDragTask();
                  if (taskToMove && fromRiderId !== col.rider.id) {
                    void handleManualReassignTask(taskToMove, col.rider.id, fromRiderId);
                  }
                }}
                className={`w-[315px] h-full min-h-0 shrink-0 flex flex-col rounded-2xl border shadow-2xs transition-all ${
                  isDropHighlight
                    ? "border-indigo-500 ring-2 ring-indigo-400/35 bg-indigo-50/35"
                    : isSimOnline
                      ? "border-slate-200/90 bg-white"
                      : "border-slate-200/70 bg-white opacity-65"
                }`}
              >
                {/* Rider Header */}
                <div className="px-3.5 py-3 border-b border-slate-200/80 space-y-2 shrink-0 bg-slate-50/70 rounded-t-2xl">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="relative shrink-0">
                        <img
                          src={col.rider.avatarUrl || "https://i.pravatar.cc/80"}
                          alt={col.rider.name}
                          className="w-8 h-8 rounded-full object-cover border border-slate-200"
                        />
                        <span
                          className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${
                            isSimOnline ? "bg-emerald-500" : "bg-slate-300"
                          }`}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h4 className="text-xs font-black text-slate-900 truncate">
                            {col.rider.nickname || col.rider.name}
                          </h4>
                          <span
                            className={`px-1 py-0.2 rounded text-[8.5px] font-black shrink-0 ${
                              col.areaCode === "BKK"
                                ? "bg-blue-50 text-blue-700 border border-blue-200/80"
                                : "bg-orange-50 text-orange-700 border border-orange-200/80"
                            }`}
                          >
                            {col.areaCode}
                          </span>
                          <button
                            type="button"
                            disabled={!canForceRiderOnlineStatus || togglingRiderIds.has(col.rider.id)}
                            onClick={() => toggleSimRiderOnline(col.rider)}
                            className={`px-1.5 py-0.5 rounded-full text-[9px] font-black border transition-colors shrink-0 ${
                              canForceRiderOnlineStatus && !togglingRiderIds.has(col.rider.id)
                                ? "cursor-pointer"
                                : "cursor-default opacity-80"
                            } ${
                              isSimOnline
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                : "bg-slate-100 text-slate-500 border-slate-300 hover:bg-slate-200"
                            }`}
                            title={
                              canForceRiderOnlineStatus
                                ? isSimOnline
                                  ? "คลิกเพื่อ Force Offline ทั้งระบบ (+ ดีดงานที่ยังไม่เริ่มกลับ Unassigned)"
                                  : "คลิกเพื่อตั้ง Online ทั้งระบบ"
                                : "สถานะออนไลน์ของ Rider (อ่านอย่างเดียว)"
                            }
                          >
                            {togglingRiderIds.has(col.rider.id) ? "..." : isSimOnline ? "● ONLINE" : "○ OFFLINE"}
                          </button>
                        </div>
                        <p className="text-[10px] text-slate-500 truncate">
                          {col.rider.name}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0 flex flex-col items-end gap-0.5">
                      <div className="flex items-center gap-1">
                        {showManagementControls && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200">
                            ฿{col.totalCommissionBaht.toLocaleString()}
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black ${
                            col.stackEntries.length >= settings.maxDailyJobs
                              ? "bg-rose-100 text-rose-700"
                              : col.stackEntries.length >= settings.maxDailyJobs - 5
                                ? "bg-amber-100 text-amber-800"
                                : "bg-indigo-100 text-indigo-800"
                          }`}
                        >
                          {col.stackEntries.length}/{settings.maxDailyJobs}
                        </span>
                      </div>
                      {col.estFinishTime && (
                        <span
                          className={`text-[9.5px] font-bold ${
                            settings.shiftEndHour !== null &&
                            col.estFinishTime.getHours() * 60 + col.estFinishTime.getMinutes() >
                              Math.round(settings.shiftEndHour * 60)
                              ? "text-rose-600"
                              : "text-emerald-600"
                          }`}
                        >
                          Est. {format(col.estFinishTime, "HH:mm")}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Rider Stack Metrics */}
                  <div className="grid grid-cols-4 gap-1 text-center text-[10px] bg-white rounded-xl border border-slate-200/80 p-1.5">
                    <div>
                      <div className="font-black text-amber-600">{col.pickupCount}</div>
                      <div className="text-slate-400 text-[9px]">Pickup</div>
                    </div>
                    <div className="border-l border-slate-100">
                      <div className="font-black text-sky-600">{col.deliveryCount}</div>
                      <div className="text-slate-400 text-[9px]">Delivery</div>
                    </div>
                    <div className="border-l border-slate-100">
                      <div className="font-black text-emerald-700">{col.completedCount}</div>
                      <div className="text-slate-400 text-[9px]">Done</div>
                    </div>
                    <div className="border-l border-slate-100">
                      <div className="font-black text-indigo-700">
                        {col.areaCode === "PTY" ? "PTY" : `15:${col.soi15Count} PK:${col.pkCount}`}
                      </div>
                      <div className="text-slate-400 text-[9px]">Branch ({col.riderHomeBranchLabel})</div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 text-[10px] bg-white/90 rounded-lg border border-slate-200/70 px-2 py-1">
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-slate-400 font-semibold">Start (เริ่ม):</span>
                      <select
                        value={col.riderHomeBranchId}
                        onChange={(e) => setSimRiderBranch(col.rider.id, e.target.value)}
                        className="bg-indigo-50 border border-indigo-200 rounded px-1 py-0.2 text-[10px] font-black text-indigo-800 cursor-pointer focus:outline-none"
                        title="Select Rider's starting branch (เลือกสาขาเริ่มต้นของ Rider)"
                      >
                        {shopLocations.map((s) => (
                          <option key={s.id} value={s.id}>
                            {getSimBranchShortLabel(s.id)}
                          </option>
                        ))}
                      </select>
                      {col.areaCode === "BKK" && (
                        <select
                          value={getSimRiderZone(col.rider.id)}
                          onChange={(e) => setSimRiderZone(col.rider.id, e.target.value as BkkRiderZone)}
                          className={`border rounded px-1 py-0.2 text-[10px] font-black cursor-pointer focus:outline-none ${
                            getSimRiderZone(col.rider.id) === "AUTO"
                              ? "bg-slate-50 border-slate-200 text-slate-600"
                              : "bg-amber-50 border-amber-300 text-amber-800"
                          }`}
                          title="Select Bangkok Rider Zone (เลือกโซนวิ่งในกรุงเทพฯ)"
                        >
                          <option value="AUTO">Zone: Auto</option>
                          <option value="SUKHUMVIT">Zone: Sukhumvit (สุขุมวิท)</option>
                          <option value="SATHORN">Zone: Sathorn (สาทร)</option>
                          <option value="RATCHADA">Zone: Ratchada (รัชดา)</option>
                        </select>
                      )}
                    </div>
                    <span
                      className="text-slate-600 truncate"
                      title={
                        col.lastLoc
                          ? `${col.lastLoc.locationName} (#${col.lastLoc.jobId} @ ${col.lastLoc.atTimeStr})`
                          : `Home Branch ${col.riderHomeBranchLabel} (ประจำสาขา)`
                      }
                    >
                      📍 {col.lastLoc ? `${col.lastLoc.locationName} (${col.lastLoc.atTimeStr})` : `Branch ${col.riderHomeBranchLabel} (สาขา)`}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-bold text-slate-700">{col.totalDistanceKm} km</span>
                      {col.googleMapsUrl && (
                        <a
                          href={col.googleMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[9.5px] font-black transition-colors"
                          title="Open full Rider route in Google Maps (เปิดเส้นทางใน Google Maps)"
                        >
                          <ExternalLink size={9.5} />
                          Maps
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* Rider Stack Cards + Branch Hub Divider Cards */}
                <div className="flex-1 overflow-y-auto p-2.5 space-y-2 bg-slate-50/40">
                  {col.stackEntries.length === 0 ? (
                    <div className="text-center py-10 px-4 text-[11px] text-slate-400">
                      No jobs in stack (ยังไม่มีงานในสาย)
                    </div>
                  ) : (
                    (() => {
                      const isRunnable = (t: SimTaskItem) =>
                        t.legType === "delivery" ? t.isReady && t.isCsoPaid : t.isReady;

                      const runnableEntries = col.stackEntries.filter((e) => isRunnable(e.task));
                      const delivCountsByBranch = new Map<string, number>();
                      const pickupCountsByBranch = new Map<string, number>();
                      const lastPickupIndexByBranch = new Map<string, number>();

                      runnableEntries.forEach((e, i) => {
                        const b = e.task.laundryBranchLabel;
                        if (e.task.legType === "delivery") {
                          delivCountsByBranch.set(b, (delivCountsByBranch.get(b) || 0) + 1);
                        } else {
                          pickupCountsByBranch.set(b, (pickupCountsByBranch.get(b) || 0) + 1);
                          lastPickupIndexByBranch.set(b, i);
                        }
                      });

                      const shownPickupHubForDeliv = new Set<string>([col.riderHomeBranchLabel]);
                      const homeRunnableDelivCount = delivCountsByBranch.get(col.riderHomeBranchLabel) || 0;
                      const homePendingDelivCount = col.stackEntries.filter(
                        (e) =>
                          e.task.legType === "delivery" &&
                          e.task.laundryBranchLabel === col.riderHomeBranchLabel &&
                          !isRunnable(e.task)
                      ).length;
                      let runnableIdx = -1;

                    
  return (
                        <>
                          {/* Mandatory Step 0: Every Rider with jobs MUST Start at their Home Branch picking up laundry first! */}
                          {!settings.ignoreBranchRouting && (
                            <div className="rounded-xl border-2 border-indigo-400 bg-gradient-to-r from-indigo-600 to-sky-600 px-3 py-2 flex items-center justify-between shadow-xs text-white">
                              <div className="flex items-center gap-2">
                                <span className="text-base">🏁</span>
                                <div>
                                  <div className="text-[11px] font-black">
                                    START: Load at {col.riderHomeBranchLabel} (รับผ้าที่สาขาไปส่ง)
                                  </div>
                                  <div className="text-[9.5px] text-indigo-100 font-semibold">
                                    {homeRunnableDelivCount > 0
                                      ? `Load ready bags at ${col.riderHomeBranchLabel} before departure (โหลดผ้าสะอาดก่อนออกวิ่ง)`
                                      : homePendingDelivCount > 0
                                        ? `Waiting Ready/CSO Paid at ${col.riderHomeBranchLabel} (${homePendingDelivCount} jobs / รอพร้อมส่ง)`
                                        : `Depart from ${col.riderHomeBranchLabel} (เริ่มออกวิ่งจากสาขา)`}
                                  </div>
                                </div>
                              </div>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-white text-indigo-700 shrink-0">
                                {homeRunnableDelivCount} Deliv (งานส่ง)
                              </span>
                            </div>
                          )}

                          {col.stackEntries.map(({ task, record }, idx) => {
                            const isBlockedDelivery = task.legType === "delivery" && (!task.isReady || !task.isCsoPaid);
                            const isBlockedPickup = task.legType === "pickup" && !task.isReady;
                            const isBlocked = !task.isCompleted && (isBlockedDelivery || isBlockedPickup);
                            const completedAtStr = completedTaskTimes[task.taskId];

                            const curRunnable = !isBlocked;
                            if (curRunnable) runnableIdx++;

                            let showBranchLoadBanner: string | null = null;
                            if (!settings.ignoreBranchRouting && curRunnable && task.legType === "delivery" && !shownPickupHubForDeliv.has(task.laundryBranchLabel)) {
                              shownPickupHubForDeliv.add(task.laundryBranchLabel);
                              showBranchLoadBanner = task.laundryBranchLabel;
                            }

                            const dropoffBranchesAfterThis: string[] = [];
                            if (!settings.ignoreBranchRouting && curRunnable && task.legType === "pickup") {
                              for (const [bLabel, lastIdx] of lastPickupIndexByBranch.entries()) {
                                if (lastIdx === runnableIdx) {
                                  dropoffBranchesAfterThis.push(bLabel);
                                }
                              }
                            }

                          
  return (
                              <React.Fragment key={task.taskId}>
                                {showBranchLoadBanner && (
                                  <div className="rounded-xl border border-indigo-300 bg-gradient-to-r from-indigo-50 to-sky-50 px-3 py-2 flex items-center justify-between shadow-2xs">
                                    <div className="flex items-center gap-2">
                                      <span className="text-sm">📦</span>
                                      <div>
                                        <div className="text-[11px] font-black text-indigo-900">
                                          Load more at {showBranchLoadBanner} (แวะรับผ้าเพิ่มที่สาขา)
                                        </div>
                                        <div className="text-[9.5px] text-indigo-600 font-semibold">
                                          Pick up ready bags en route (โหลดผ้าขึ้นรถระหว่างทาง)
                                        </div>
                                      </div>
                                    </div>
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-600 text-white">
                                      {delivCountsByBranch.get(showBranchLoadBanner) || 1} jobs (งาน)
                                    </span>
                                  </div>
                                )}

                            <div
                              draggable={!isLiveArchiveMode && !task.isCompleted && !syncingTaskIds.has(task.taskId)}
                              onDragStart={(e) => handleStartDragTask(e, task, col.rider.id)}
                              onDragEnd={handleEndDragTask}
                              className={`rounded-xl border border-l-4 p-2.5 shadow-2xs space-y-1.5 transition-all ${
                                !isLiveArchiveMode && !task.isCompleted ? "cursor-grab active:cursor-grabbing hover:shadow-md" : ""
                              } ${syncingTaskIds.has(task.taskId) ? "opacity-50 pointer-events-none" : ""} ${
                                task.isCompleted
                                  ? "border-emerald-300 border-l-emerald-600 bg-emerald-50/55"
                                  : isBlocked
                                    ? "border-dashed border-slate-300 border-l-slate-400 bg-slate-100/80 opacity-75"
                                    : task.legType === "pickup"
                                      ? "border-amber-200 border-l-amber-500 bg-amber-50/45"
                                      : "border-sky-200 border-l-sky-600 bg-sky-50/45"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center text-white ${
                                      task.isCompleted
                                        ? "bg-emerald-600"
                                        : task.legType === "pickup"
                                          ? "bg-amber-500"
                                          : "bg-sky-600"
                                    }`}
                                  >
                                    {idx + 1}
                                  </span>
                                  {canOpenRealJobModal ? (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenRealJobDetail(task.job.id, task.job)}
                                      className="font-mono text-[11px] font-black text-slate-800 hover:text-indigo-600 hover:underline cursor-pointer"
                                      title="Click to Edit Job (คลิกเพื่อเปิดแก้ไขงาน)"
                                    >
                                      #{task.job.id}
                                    </button>
                                  ) : (
                                    <span className="font-mono text-[11px] font-black text-slate-800">
                                      #{task.job.id}
                                    </span>
                                  )}
                                  {task.isCompleted && (
                                    <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-600 text-white">
                                      ✓ Done {completedAtStr}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1">
                                  {task.expressInfo?.isExpress && (
                                    <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-rose-600 text-white">
                                      {task.expressInfo.label}
                                    </span>
                                  )}
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-black ${
                                      task.handoverMode === "meetup"
                                        ? "bg-rose-50 text-rose-700 border border-rose-200"
                                        : "bg-slate-100 text-slate-600"
                                    }`}
                                  >
                                    {task.handoverMode === "meetup" ? "Meet up" : "Lobby"}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                                      task.legType === "pickup"
                                        ? "bg-amber-500 text-white"
                                        : "bg-sky-600 text-white"
                                    }`}
                                  >
                                    {task.legType === "pickup" ? "P" : "D"}
                                  </span>
                                </div>
                              </div>

                              <div
                                onClick={canOpenRealJobModal ? () => handleOpenRealJobDetail(task.job.id, task.job) : undefined}
                                className={canOpenRealJobModal ? "cursor-pointer group space-y-1" : "space-y-1"}
                                title={canOpenRealJobModal ? "Click to Edit Job (คลิกเพื่อเปิดแก้ไขงาน)" : undefined}
                              >
                                <p className="text-xs font-bold text-slate-900 group-hover:text-indigo-600 truncate">
                                  {task.job.customerName}
                                </p>
                                <div className="flex items-start gap-1.5 text-[13px] font-medium text-slate-700 group-hover:text-indigo-700 leading-snug">
                                  <MapPin size={13} className="shrink-0 mt-0.5 text-slate-500" />
                                  <span className="line-clamp-2">{task.targetLocation}</span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 text-[10px] font-bold">
                                <span
                                  className={`px-1.5 py-0.5 rounded border ${
                                    task.laundryBranchLabel === "PK"
                                      ? "bg-purple-50 text-purple-700 border-purple-200"
                                      : task.laundryBranchLabel === "PTY"
                                        ? "bg-orange-50 text-orange-700 border-orange-200"
                                        : "bg-indigo-50 text-indigo-700 border-indigo-200"
                                  }`}
                                >
                                  {task.legType === "delivery"
                                    ? `📦 Laundry @ ${task.laundryBranchLabel} (ผ้าอยู่สาขา)`
                                    : `🏭 Return @ ${task.laundryBranchLabel} (คืนผ้าสาขา)`}
                                </span>
                                {showManagementControls && (
                                  <span className="px-1.5 py-0.5 rounded border bg-emerald-50 text-emerald-700 border-emerald-200">
                                    +฿{task.commissionBaht}
                                  </span>
                                )}
                              </div>

                              {(() => {
                                const meta = realMetaByJobId[task.job.id];
                                const createdIso = meta?.createdAtIso || (task.job.createdAt ? new Date(task.job.createdAt).toISOString() : null);
                                const assignedIso = task.legType === "delivery" ? meta?.deliveryAssignedAtIso : meta?.pickupAssignedAtIso;
                                const assignedRider = task.legType === "delivery" ? meta?.deliveryAssignedRiderName : meta?.pickupAssignedRiderName;
                                if (!createdIso && !assignedIso) return null;
                              
  return (
                                  <div className="flex flex-wrap items-center justify-between gap-1 text-[9.5px] text-slate-500 bg-white/70 rounded-lg px-1.5 py-0.5 border border-slate-200/70">
                                    {createdIso && (
                                      <span>Created (สร้าง): <strong className="text-slate-700">{format(new Date(createdIso), "dd/MM HH:mm")}</strong></span>
                                    )}
                                    <span>
                                      Assigned (หน้าร้านจ่าย):{" "}
                                      {assignedIso ? (
                                        <strong className="text-indigo-700">
                                          {format(new Date(assignedIso), "HH:mm")}
                                          {assignedRider ? ` (${assignedRider.split(" ")[0]})` : ""}
                                        </strong>
                                      ) : (
                                        <span className="text-slate-400">Pending (ยังไม่จ่าย)</span>
                                      )}
                                    </span>
                                  </div>
                                );
                              })()}

                              <div className="pt-1.5 border-t border-slate-100 space-y-1 text-[10px]">
                                <div className="flex items-center justify-between text-slate-500 gap-1">
                                  <span className="inline-flex items-center gap-1 shrink-0">
                                    <Clock size={10} />
                                    {format(task.scheduledAt, "HH:mm")}
                                  </span>
                                  <div className="flex items-center gap-1 flex-wrap justify-end">
                                    {task.legType === "delivery" && (() => {
                                      const isCodExempt = task.isCsoPaid && task.job?.isPaid === false && isCashCodJob(task.job);
                                      return (
                                        <button
                                          type="button"
                                          disabled={isRiderRole}
                                          onClick={() => !isRiderRole && toggleTaskCsoPaid(task.taskId)}
                                          className={`px-1.5 py-0.5 rounded font-bold border ${
                                            isRiderRole ? "cursor-default" : "cursor-pointer"
                                          } ${
                                            isCodExempt
                                              ? `bg-amber-50 text-amber-800 border-amber-300 ${!isRiderRole ? "hover:bg-amber-100" : ""}`
                                              : task.isCsoPaid
                                                ? `bg-emerald-50 text-emerald-700 border-emerald-200 ${!isRiderRole ? "hover:bg-emerald-100" : ""}`
                                                : `bg-rose-50 text-rose-700 border-rose-300 ${!isRiderRole ? "hover:bg-rose-100" : ""}`
                                          }`}
                                          title={isRiderRole ? undefined : isCodExempt ? "Cash / COD — ไม่ต้องรอ CSO Paid สามารถจัดส่งได้ทันที" : "Toggle CSO Paid status (ต้อง Paid ก่อนถึงจะส่งได้)"}
                                        >
                                          {isCodExempt ? "💵 Cash / COD" : task.isCsoPaid ? "✓ CSO Paid" : "💳 Unpaid (รอจ่าย)"}
                                        </button>
                                      );
                                    })()}
                                    <button
                                      type="button"
                                      disabled={isRiderRole}
                                      onClick={() => !isRiderRole && toggleTaskReady(task.taskId)}
                                      className={`px-1.5 py-0.5 rounded font-bold border ${
                                        isRiderRole ? "cursor-default" : "cursor-pointer"
                                      } ${
                                        task.isReady
                                          ? `bg-emerald-50 text-emerald-700 border-emerald-200 ${!isRiderRole ? "hover:bg-emerald-100" : ""}`
                                          : `bg-orange-100 text-orange-800 border-orange-300 ${!isRiderRole ? "hover:bg-orange-200" : ""}`
                                      }`}
                                      title={isRiderRole ? undefined : "Toggle Ready / Not Ready (งาน Not Ready จะถูกย้ายไปล่างสุด)"}
                                    >
                                      {task.isReady ? "✓ Ready" : "⏳ Not Ready"}
                                    </button>
                                    <span className="font-bold text-violet-700">
                                      +{record.detourKm} km
                                    </span>
                                    {!task.isCompleted && (
                                      <>
                                        <select
                                          value={col.rider.id}
                                          onChange={(e) =>
                                            handleManualReassignTask(task, e.target.value, col.rider.id)
                                          }
                                          className="h-5 text-[9.5px] font-bold bg-indigo-50/80 hover:bg-indigo-100 border border-indigo-200 rounded px-1 text-indigo-800 max-w-[105px] truncate cursor-pointer"
                                          title="Reassign to another Rider (โยกงานให้ Rider คนอื่น)"
                                        >
                                          <option value="">-- Unassign --</option>
                                          {simRiderColumns.map((rc) => (
                                            <option key={rc.rider.id} value={rc.rider.id}>
                                              ⇄ {rc.rider.nickname || rc.rider.name.split(" ")[0]}
                                            </option>
                                          ))}
                                        </select>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleCancelAssignedTask(
                                              task.taskId,
                                              col.rider.id,
                                              task.job.id,
                                              col.rider.nickname || col.rider.name
                                            )
                                          }
                                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded font-bold cursor-pointer border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                          title="Cancel back to Unassigned — excludes current Rider (ยกเลิกกลับคิว ไม่จ่ายซ้ำคนเดิม)"
                                        >
                                          <X size={10} />
                                          Cancel
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                                <div className="text-[10px] text-violet-700 bg-violet-50/80 px-2 py-1 rounded-md font-medium">
                                  {record.reason}
                                </div>
                              </div>
                            </div>

                            {dropoffBranchesAfterThis.map((bLabel) => (
                              <div
                                key={`dropoff-${task.taskId}-${bLabel}`}
                                className="rounded-xl border border-amber-300 bg-gradient-to-r from-amber-50 to-orange-50 px-3 py-2 flex items-center justify-between shadow-2xs"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="text-sm">🏭</span>
                                  <div>
                                    <div className="text-[11px] font-black text-amber-900">
                                      Return laundry to {bLabel} (ส่งผ้ากลับมาซักที่สาขา)
                                    </div>
                                    <div className="text-[9.5px] text-amber-700 font-semibold">
                                      Drop off collected bags for washing (นำผ้าที่รับมาส่งเข้าซัก)
                                    </div>
                                  </div>
                                </div>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-600 text-white">
                                  {pickupCountsByBranch.get(bLabel) || 1} jobs (งาน)
                                </span>
                              </div>
                            ))}
                          </React.Fragment>
                            );
                          })}
                        </>
                      );
                    })()
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
