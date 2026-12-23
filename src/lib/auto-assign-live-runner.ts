import { prisma } from "@/lib/prisma";
import { invalidateDbCache } from "@/lib/db-cache";
import { publishOrderEvent } from "@/lib/realtime-bus";
import {
  BkkRiderZone,
  buildHistoricalDispatchAffinityProfile,
  calculateEstimatedDistanceKm,
  CandidateRiderForAutoAssign,
  classifyBkkTaskZone,
  extractTaskHandoverMode,
  extractTaskJobProcessingBranchId,
  isDedicatedCorporateManTask,
  optimizeSmartRiderRoute,
  suggestBestRiderForTask,
} from "@/lib/route-optimizer";
import type { Job, LatLng } from "@/lib/store";

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
export const AUTO_ASSIGN_START_HOUR = 9;
export const AUTO_ASSIGN_START_MINUTE = 50;
export const AUTO_ASSIGN_START_MINUTES = AUTO_ASSIGN_START_HOUR * 60 + AUTO_ASSIGN_START_MINUTE; // 09:50 Asia/Bangkok
export const AUTO_ASSIGN_START_LABEL = "09:50";

interface ServerSimSettings {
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

const DEFAULT_SERVER_SIM_SETTINGS: ServerSimSettings = {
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

interface SerializedServerSimTask {
  taskId: string;
  jobId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  branchId: string;
  laundryBranchId: string;
  legType: "pickup" | "delivery";
  handoverMode?: "lobby" | "meetup";
  isReady?: boolean;
  isCsoPaid?: boolean;
  scheduledAtIso: string;
  targetLocation: string;
  targetCoords: LatLng;
  serviceSpeed?: "standard" | "express_50" | "express_100";
}

interface ServerSimAssignmentRecord {
  taskId: string;
  jobId: string;
  legType: "pickup" | "delivery";
  simRiderId: string;
  assignedAt: string;
  reason: string;
  detourKm: number;
  distFromRiderKm: number;
  insertedStopNumber: number;
  syncedToRealJob?: boolean;
  isPreStaged?: boolean;
}

interface ServerPersistedSimState {
  dateKey: string;
  simTasks: SerializedServerSimTask[];
  assignments: Record<string, ServerSimAssignmentRecord>;
  riderOnlineOverrides?: Record<string, boolean>;
  riderBranchOverrides?: Record<string, string>;
  riderZoneOverrides?: Record<string, BkkRiderZone>;
  simClockHour?: number;
  completedTaskTimes?: Record<string, string>;
  riderLastLocations?: Record<string, any>;
  rejectedRiderIdsByTask?: Record<string, string[]>;
  manualUnassignedTaskIds?: Record<string, boolean>;
  nextSeq: number;
  settings: ServerSimSettings;
  updatedAt?: string;
}

export function getBangkokDateKey(d: Date = new Date()): string {
  const bkk = new Date(d.getTime() + BANGKOK_OFFSET_MS);
  const y = bkk.getUTCFullYear();
  const m = String(bkk.getUTCMonth() + 1).padStart(2, "0");
  const day = String(bkk.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isCashCodJob(
  job?: { paymentChannel?: string | null; paymentMethod?: string | null } | null
): boolean {
  if (!job) return false;
  const ch = (job.paymentChannel || "").trim().toLowerCase();
  const pm = (job.paymentMethod || "").trim().toLowerCase();
  return ch === "cash / cod" || ch.includes("cod") || pm === "cash";
}

function getBangkokHourFloat(d: Date = new Date()): number {
  const bkk = new Date(d.getTime() + BANGKOK_OFFSET_MS);
  return bkk.getUTCHours() + bkk.getUTCMinutes() / 60;
}

function getBangkokMinutesOfDay(d: Date = new Date()): number {
  const bkk = new Date(d.getTime() + BANGKOK_OFFSET_MS);
  return bkk.getUTCHours() * 60 + bkk.getUTCMinutes();
}

function formatBangkokHHmm(d: Date = new Date()): string {
  const bkk = new Date(d.getTime() + BANGKOK_OFFSET_MS);
  return `${String(bkk.getUTCHours()).padStart(2, "0")}:${String(bkk.getUTCMinutes()).padStart(2, "0")}`;
}

function getClockDateForBangkokKey(dateKey: string, hourFloat: number): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const h = Math.floor(hourFloat);
  const min = Math.round((hourFloat - h) * 60);
  const utcMs = Date.UTC(y, m - 1, d, h, min, 0, 0) - BANGKOK_OFFSET_MS;
  return new Date(utcMs);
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

export function resolveLegScheduledDate(job: any, legType: "pickup" | "delivery"): Date | null {
  if (!job) return null;
  const raw =
    legType === "pickup"
      ? job.pickupScheduledAt || job.scheduledAt || null
      : job.type === "full_service"
        ? job.deliveryScheduledAt || null
        : job.deliveryScheduledAt || job.scheduledAt || null;
  if (!raw) return null;
  const dt = raw instanceof Date ? new Date(raw.getTime()) : new Date(raw);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function isRealLegCompleted(j: any, legType: "pickup" | "delivery"): boolean {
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
  let legsObj: any = null;
  if (j.legsJson) {
    try {
      legsObj = JSON.parse(j.legsJson);
    } catch {}
  }
  return (
    ["delivered", "completed", "cancel"].includes(j.status) ||
    isDeliveredStage ||
    hasDeliveryPhoto ||
    legsObj?.deliveryOutbound?.status === "completed"
  );
}

function getRealRiderIdForLeg(job: any, legType: "pickup" | "delivery"): string {
  if (!job) return "";
  if (legType === "pickup") {
    return String(job.pickupRiderId || (job.type !== "delivery" ? job.riderId : "") || "").trim();
  }
  return String(job.deliveryRiderId || "").trim();
}

async function commitRealJobRiderOnServer(
  job: any,
  legType: "pickup" | "delivery",
  riderId: string,
  riderName: string,
  scheduledAtIso: string
): Promise<boolean> {
  if (!job?.id || !riderId || String(job.id).startsWith("SIM-")) return false;
  try {
    const freshJob = await prisma.job.findUnique({
      where: { id: job.id },
      select: {
        id: true,
        type: true,
        status: true,
        pickupRiderId: true,
        deliveryRiderId: true,
        riderId: true,
        legsJson: true,
      },
    });
    if (!freshJob) return false;

    const existingRiderId = getRealRiderIdForLeg(freshJob, legType);
    if (existingRiderId === riderId) {
      job.status = freshJob.status;
      job.legsJson = freshJob.legsJson;
      if (legType === "pickup") {
        job.pickupRiderId = freshJob.pickupRiderId;
      } else {
        job.deliveryRiderId = freshJob.deliveryRiderId;
      }
      return true;
    }
    if (existingRiderId && existingRiderId !== riderId) {
      job.status = freshJob.status;
      job.legsJson = freshJob.legsJson;
      if (legType === "pickup") {
        job.pickupRiderId = freshJob.pickupRiderId;
      } else {
        job.deliveryRiderId = freshJob.deliveryRiderId;
      }
      return false;
    }

    let parsedLegs: any = {};
    if (freshJob.legsJson) {
      try {
        parsedLegs = JSON.parse(freshJob.legsJson);
      } catch {}
    }
    const schedIso = scheduledAtIso || new Date().toISOString();
    if (legType === "pickup") {
      parsedLegs.pickupOutbound = {
        ...(parsedLegs.pickupOutbound || {}),
        riderId,
        scheduledAt: parsedLegs.pickupOutbound?.scheduledAt || schedIso,
      };
      parsedLegs.pickupInbound = {
        ...(parsedLegs.pickupInbound || {}),
        riderId,
        scheduledAt: parsedLegs.pickupInbound?.scheduledAt || schedIso,
      };
    } else {
      parsedLegs.deliveryOutbound = {
        ...(parsedLegs.deliveryOutbound || {}),
        riderId,
        scheduledAt: parsedLegs.deliveryOutbound?.scheduledAt || schedIso,
      };
      parsedLegs.deliveryInbound = {
        ...(parsedLegs.deliveryInbound || {}),
        riderId,
        scheduledAt: parsedLegs.deliveryInbound?.scheduledAt || schedIso,
      };
    }
    const updatedLegsJson = JSON.stringify(parsedLegs);
    const updateData: Record<string, any> = {
      legsJson: updatedLegsJson,
      ...(legType === "pickup" ? { pickupRiderId: riderId } : { deliveryRiderId: riderId }),
    };
    if (legType === "pickup" && (freshJob.status === "pending" || freshJob.status === "tba")) {
      updateData.status = "pickup";
    } else if (freshJob.status === "tba") {
      updateData.status = "pending";
    }
    await prisma.job.update({
      where: { id: job.id },
      data: updateData,
    });
    invalidateDbCache("jobs");
    if (updateData.status) {
      job.status = updateData.status;
    }
    if (legType === "pickup") {
      job.pickupRiderId = riderId;
    } else {
      job.deliveryRiderId = riderId;
    }
    job.legsJson = updatedLegsJson;

    const logDetails =
      legType === "pickup"
        ? { pickupRiderId: riderId, pickupRiderName: riderName }
        : { deliveryRiderId: riderId, deliveryRiderName: riderName };
    await prisma.activityLog
      .create({
        data: {
          entityType: "job",
          entityId: job.id,
          action: "update",
          userName: "Auto-Assign Live",
          details: JSON.stringify(logDetails),
        },
      })
      .catch(() => {});
    return true;
  } catch (err) {
    console.warn(`[AutoAssignLiveRunner] Failed to commit ${legType} rider on job ${job?.id}:`, err);
    return false;
  }
}

let inFlightPromise: Promise<any> | null = null;
let rerunQueued = false;
let lastAutoSimPruneDateKey: string | null = null;

async function pruneOldAutoSimSettings(todayKey: string): Promise<void> {
  if (lastAutoSimPruneDateKey === todayKey) return;
  lastAutoSimPruneDateKey = todayKey;
  try {
    const [y, m, d] = todayKey.split("-").map(Number);
    if (!y || !m || !d) return;
    const cutoff = new Date(Date.UTC(y, m - 1, d - 7));
    const cutoffKey = cutoff.toISOString().slice(0, 10);

    const rows = await prisma.setting.findMany({
      where: { key: { startsWith: "TLS_DISPATCH_AUTO_SIM_V1_" } },
      select: { key: true },
    });
    const staleKeys = rows
      .map((r) => r.key)
      .filter((k) => {
        const match = /^TLS_DISPATCH_AUTO_SIM_V1_(\d{4}-\d{2}-\d{2})/.exec(k);
        return Boolean(match && match[1] < cutoffKey);
      });
    if (staleKeys.length > 0) {
      await prisma.setting.deleteMany({
        where: { key: { in: staleKeys } },
      });
      console.info(`[AutoAssignLive] Pruned ${staleKeys.length} stale auto-sim setting(s) older than ${cutoffKey}`);
    }
  } catch (err) {
    console.warn("[AutoAssignLive] Failed to prune stale auto-sim settings:", err);
  }
}

export async function runAutoAssignLiveOnServer(options?: { force?: boolean }): Promise<{
  success: boolean;
  dateKey: string;
  onlineRiders: number;
  totalTasks: number;
  newlyAdded: number;
  newlyAssigned: number;
  markedDone: number;
  unassignedRemaining: number;
  skippedAssignReason?: string;
  error?: string;
}> {
  if (inFlightPromise) {
    rerunQueued = true;
    return inFlightPromise;
  }

  const execute = async () => {
    const now = new Date();
    const todayKey = getBangkokDateKey(now);
    const stateKey = `TLS_DISPATCH_AUTO_SIM_V1_${todayKey}_LIVE_SHADOW`;
    const settingsKey = `TLS_DISPATCH_AUTO_SIM_SETTINGS_LIVE_SHADOW`;
    void pruneOldAutoSimSettings(todayKey);

    try {
      const since30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      const [stateRow, settingsRow, shops, riders, dbJobs] = await Promise.all([
        prisma.setting.findUnique({ where: { key: stateKey } }),
        prisma.setting.findUnique({ where: { key: settingsKey } }),
        prisma.shopLocation.findMany(),
        prisma.rider.findMany(),
        prisma.job.findMany({
          where: {
            status: { not: "cancel" },
            createdAt: { gte: since30 },
          },
          select: {
            id: true,
            type: true,
            status: true,
            subStatus: true,
            branchId: true,
            customerId: true,
            customerName: true,
            customerPhone: true,
            riderId: true,
            pickupRiderId: true,
            deliveryRiderId: true,
            pickupScheduledAt: true,
            deliveryScheduledAt: true,
            scheduledAt: true,
            createdAt: true,
            updatedAt: true,
            completedAt: true,
            pickupLocation: true,
            dropoffLocation: true,
            pickupLat: true,
            pickupLng: true,
            dropoffLat: true,
            dropoffLng: true,
            isPaid: true,
            paymentChannel: true,
            paymentMethod: true,
            isStuck: true,
            remark: true,
            adminNotesJson: true,
            legsJson: true,
            deliveryProofImageUrl: true,
          },
        }),
      ]);

      let persistedSettings: ServerSimSettings = { ...DEFAULT_SERVER_SIM_SETTINGS };
      if (settingsRow?.value) {
        try {
          persistedSettings = { ...DEFAULT_SERVER_SIM_SETTINGS, ...JSON.parse(settingsRow.value) };
        } catch {}
      }

      let state: ServerPersistedSimState = {
        dateKey: todayKey,
        simTasks: [],
        assignments: {},
        completedTaskTimes: {},
        riderOnlineOverrides: {},
        riderBranchOverrides: {},
        riderLastLocations: {},
        rejectedRiderIdsByTask: {},
        manualUnassignedTaskIds: {},
        nextSeq: 1,
        settings: persistedSettings,
      };

      if (stateRow?.value) {
        try {
          const parsed = JSON.parse(stateRow.value);
          state = {
            ...state,
            ...parsed,
            settings: { ...persistedSettings, ...(parsed.settings || {}) },
          };
        } catch {}
      }
      state.rejectedRiderIdsByTask = state.rejectedRiderIdsByTask || {};
      state.manualUnassignedTaskIds = state.manualUnassignedTaskIds || {};

      const jobMap = new Map<string, any>();
      for (const j of dbJobs) jobMap.set(j.id, j);

      const extraJobMap = new Map<string, any>();
      const missingSimJobIds = Array.from(
        new Set(state.simTasks.map((t) => t.jobId).filter((id) => Boolean(id) && !jobMap.has(id)))
      );
      if (missingSimJobIds.length > 0) {
        const extraJobs = await prisma.job.findMany({
          where: { id: { in: missingSimJobIds } },
          select: {
            id: true,
            type: true,
            status: true,
            subStatus: true,
            pickupScheduledAt: true,
            deliveryScheduledAt: true,
            scheduledAt: true,
            pickupLocation: true,
            dropoffLocation: true,
            pickupRiderId: true,
            deliveryRiderId: true,
            isStuck: true,
            isPaid: true,
            paymentChannel: true,
            paymentMethod: true,
            completedAt: true,
            updatedAt: true,
            adminNotesJson: true,
            legsJson: true,
            deliveryProofImageUrl: true,
          },
        });
        for (const ej of extraJobs) extraJobMap.set(ej.id, ej);
      }

      const candidateTodayTasks: SerializedServerSimTask[] = [];
      for (const j of dbJobs) {
        if (["cancel", "tba"].includes(j.status)) continue;
        if (j.type === "in_store" && !j.deliveryRiderId && !j.pickupRiderId) continue;

        const validP =
          j.pickupLat && j.pickupLng && j.pickupLat !== 0 && j.pickupLng !== 0
            ? { lat: j.pickupLat, lng: j.pickupLng }
            : j.dropoffLat && j.dropoffLng && j.dropoffLat !== 0 && j.dropoffLng !== 0
              ? { lat: j.dropoffLat, lng: j.dropoffLng }
              : null;
        const validD =
          j.dropoffLat && j.dropoffLng && j.dropoffLat !== 0 && j.dropoffLng !== 0
            ? { lat: j.dropoffLat, lng: j.dropoffLng }
            : validP;

        const remarkLower = String(j.remark || "").toLowerCase();
        const serviceSpeed: SerializedServerSimTask["serviceSpeed"] =
          /express\s*100%|exp\s*100%/i.test(remarkLower)
            ? "express_100"
            : /express\s*50%|exp\s*50%|express/i.test(remarkLower)
              ? "express_50"
              : "standard";
        const laundryBranchId =
          extractTaskJobProcessingBranchId({ job: j }) || j.branchId || "shop-head";

        if ((j.type === "pickup" || j.type === "full_service") && !isWalkInLocation(j.pickupLocation) && validP) {
          const sched = resolveLegScheduledDate(j, "pickup");
          if (sched && getBangkokDateKey(sched) === todayKey) {
            candidateTodayTasks.push({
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

        if (j.status !== "pending" && (j.type === "delivery" || j.type === "full_service" || Boolean(j.deliveryRiderId)) && validD) {
          const isWalkInDeliv =
            (j.type === "in_store" && !j.deliveryRiderId) ||
            isWalkInLocation(j.dropoffLocation);
          if (!isWalkInDeliv && !j.isStuck) {
            const sched = resolveLegScheduledDate(j, "delivery");
            if (sched && getBangkokDateKey(sched) === todayKey) {
              const legDone = isRealLegCompleted(j, "delivery");
              const isReady = j.subStatus === "ready" || j.status === "delivery" || j.status === "washed";
              candidateTodayTasks.push({
                taskId: `${j.id}-delivery`,
                jobId: j.id,
                customerId: j.customerId || j.id,
                customerName: j.customerName || "Customer",
                customerPhone: j.customerPhone || "-",
                branchId: j.branchId || "shop-head",
                laundryBranchId,
                legType: "delivery",
                handoverMode: extractTaskHandoverMode({ job: j, legType: "delivery" }),
                isReady: isReady || legDone,
                isCsoPaid: j.isPaid !== false || isCashCodJob(j),
                scheduledAtIso: sched.toISOString(),
                targetLocation: j.dropoffLocation || j.pickupLocation || "-",
                targetCoords: validD,
                serviceSpeed,
              });
            }
          }
        }
      }

      let changed = false;
      let newlyAdded = 0;
      let markedDone = 0;
      const completedTimes = { ...(state.completedTaskTimes || {}) };
      const candidateTaskById = new Map<string, SerializedServerSimTask>();
      for (const ct of candidateTodayTasks) candidateTaskById.set(ct.taskId, ct);

      const wasInitiallyEmpty = state.simTasks.length === 0;
      const keptSimTasks: SerializedServerSimTask[] = [];
      for (const t of state.simTasks) {
        const realJob = jobMap.get(t.jobId) || extraJobMap.get(t.jobId);
        if (!realJob) {
          const schedDt = new Date(t.scheduledAtIso);
          if (!completedTimes[t.taskId] && (Number.isNaN(schedDt.getTime()) || getBangkokDateKey(schedDt) !== todayKey)) {
            if (state.assignments[t.taskId]) delete state.assignments[t.taskId];
            if (state.manualUnassignedTaskIds?.[t.taskId]) delete state.manualUnassignedTaskIds[t.taskId];
            if (state.rejectedRiderIdsByTask?.[t.taskId]) delete state.rejectedRiderIdsByTask[t.taskId];
            changed = true;
            continue;
          }
          keptSimTasks.push(t);
          continue;
        }

        const isCancelled = realJob.status === "cancel";
        const legDone = !isCancelled && isRealLegCompleted(realJob, t.legType);
        const isAlreadyDone = Boolean(completedTimes[t.taskId]) || legDone;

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
                (realJob.type === "in_store" && !realJob.deliveryRiderId) ||
                isWalkInLocation(realJob.dropoffLocation));

          if (isOutOfToday || isIneligible) {
            // Prune from today's board state only — preserve real Job rider assignment in DB
            if (state.assignments[t.taskId]) delete state.assignments[t.taskId];
            if (state.manualUnassignedTaskIds?.[t.taskId]) delete state.manualUnassignedTaskIds[t.taskId];
            if (state.rejectedRiderIdsByTask?.[t.taskId]) delete state.rejectedRiderIdsByTask[t.taskId];
            changed = true;
            continue;
          }
        }

        const freshTask = candidateTaskById.get(t.taskId);
        const latestSchedDate = resolveLegScheduledDate(realJob, t.legType);
        const latestSchedIso =
          freshTask?.scheduledAtIso ||
          (latestSchedDate ? latestSchedDate.toISOString() : t.scheduledAtIso);
        if (t.scheduledAtIso !== latestSchedIso) {
          t.scheduledAtIso = latestSchedIso;
          changed = true;
        }
        if (freshTask?.serviceSpeed && t.serviceSpeed !== freshTask.serviceSpeed) {
          t.serviceSpeed = freshTask.serviceSpeed;
          changed = true;
        }
        if (freshTask?.handoverMode && t.handoverMode !== freshTask.handoverMode) {
          t.handoverMode = freshTask.handoverMode;
          changed = true;
        }
        if (freshTask?.laundryBranchId && t.laundryBranchId !== freshTask.laundryBranchId) {
          t.laundryBranchId = freshTask.laundryBranchId;
          changed = true;
        }
        if (freshTask?.targetLocation && t.targetLocation !== freshTask.targetLocation) {
          t.targetLocation = freshTask.targetLocation;
          changed = true;
        }

        if (t.legType === "delivery") {
          const liveReady =
            realJob.subStatus === "ready" ||
            realJob.status === "delivery" ||
            realJob.status === "washed" ||
            legDone;
          const livePaid = realJob.isPaid !== false || isCashCodJob(realJob);
          if (Boolean(t.isReady) !== liveReady) {
            t.isReady = liveReady;
            changed = true;
          }
          if (Boolean(t.isCsoPaid) !== livePaid) {
            t.isCsoPaid = livePaid;
            changed = true;
          }
        } else {
          const livePickupReady =
            ["pending", "accepted", "pickup"].includes(realJob.status) || legDone;
          if (Boolean(t.isReady) !== livePickupReady) {
            t.isReady = livePickupReady;
            changed = true;
          }
        }
        if (legDone && !completedTimes[t.taskId]) {
          const doneDt = realJob.completedAt || realJob.updatedAt || now;
          completedTimes[t.taskId] = formatBangkokHHmm(new Date(doneDt));
          markedDone++;
          changed = true;
        }
        keptSimTasks.push(t);
      }

      state.simTasks = keptSimTasks;
      const existingIds = new Set(state.simTasks.map((t) => t.taskId));
      for (const t of candidateTodayTasks) {
        if (existingIds.has(t.taskId)) continue;
        const realJob = jobMap.get(t.jobId);
        const legDone = realJob ? isRealLegCompleted(realJob, t.legType) : false;
        if (wasInitiallyEmpty || !legDone) {
          state.simTasks.push(t);
          existingIds.add(t.taskId);
          newlyAdded++;
          if (legDone && !completedTimes[t.taskId]) {
            const doneDt = realJob?.completedAt || realJob?.updatedAt || now;
            completedTimes[t.taskId] = formatBangkokHHmm(new Date(doneDt));
            markedDone++;
          }
          changed = true;
        }
      }
      state.completedTaskTimes = completedTimes;

      // Full Live 2-Way Sync between real Job rider assignments and Auto-Assign state
      const riderNameMap = new Map<string, string>();
      for (const r of riders) {
        riderNameMap.set(r.id, (r as any).nickname || r.name || r.id);
      }

      for (const t of state.simTasks) {
        if (completedTimes[t.taskId]) continue;
        const realJob = jobMap.get(t.jobId) || extraJobMap.get(t.jobId);
        if (!realJob || isRealLegCompleted(realJob, t.legType)) continue;

        const realRiderId = getRealRiderIdForLeg(realJob, t.legType);
        const curRec = state.assignments[t.taskId];
        const isRunnable =
          t.legType === "delivery" ? t.isReady !== false && t.isCsoPaid !== false : t.isReady !== false;

        if (realRiderId) {
          if (!curRec || curRec.simRiderId !== realRiderId || !curRec.syncedToRealJob || curRec.isPreStaged) {
            if (curRec && curRec.simRiderId === realRiderId) {
              curRec.syncedToRealJob = true;
              curRec.isPreStaged = false;
            } else {
              state.assignments[t.taskId] = {
                taskId: t.taskId,
                jobId: t.jobId,
                legType: t.legType,
                simRiderId: realRiderId,
                assignedAt: now.toISOString(),
                reason: "🔄 Synced from Real Job (ซิงก์จากงานจริง All Jobs / Rider)",
                detourKm: 0,
                distFromRiderKm: 0,
                insertedStopNumber: 1,
                syncedToRealJob: true,
                isPreStaged: false,
              };
            }
            if (state.manualUnassignedTaskIds?.[t.taskId]) {
              delete state.manualUnassignedTaskIds[t.taskId];
            }
            if (state.rejectedRiderIdsByTask?.[t.taskId]?.includes(realRiderId)) {
              state.rejectedRiderIdsByTask[t.taskId] = state.rejectedRiderIdsByTask[t.taskId].filter(
                (rid) => rid !== realRiderId
              );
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
                  parsedNotes.riderCancelAlert.legType === t.legType
                ) {
                  isRiderSelfCancelled = true;
                }
              } catch {}
            }
            const prevRiderId = curRec.simRiderId;
            delete state.assignments[t.taskId];
            if (isRiderSelfCancelled && prevRiderId) {
              const prevRej = state.rejectedRiderIdsByTask?.[t.taskId] || [];
              if (!prevRej.includes(prevRiderId)) {
                state.rejectedRiderIdsByTask![t.taskId] = [...prevRej, prevRiderId];
              }
            } else {
              state.manualUnassignedTaskIds![t.taskId] = true;
            }
            changed = true;
          } else if (curRec?.isPreStaged && isRunnable) {
            const committed = await commitRealJobRiderOnServer(
              realJob,
              t.legType,
              curRec.simRiderId,
              riderNameMap.get(curRec.simRiderId) || curRec.simRiderId,
              t.scheduledAtIso
            );
            if (committed) {
              curRec.isPreStaged = false;
              curRec.syncedToRealJob = true;
              changed = true;
            }
          }
        }
      }

      // Auto-assign runnable unassigned tasks whenever riders are online or busy (active on shift) and time >= 09:50 Asia/Bangkok
      const bkkMinutes = getBangkokMinutesOfDay(now);
      const isBeforeStartCutoff = !options?.force && bkkMinutes < AUTO_ASSIGN_START_MINUTES;
      const onlineRiders = riders.filter((r) => {
        const ov = state.riderOnlineOverrides?.[r.id];
        return ov !== undefined ? ov : ["online", "busy"].includes((r.status || "").toLowerCase());
      });

      let newlyAssigned = 0;
      if (!isBeforeStartCutoff && onlineRiders.length > 0) {
        const branchInfos = shops.map((s) => ({
          id: s.id,
          name: s.name,
          coords: s.lat && s.lng ? { lat: s.lat, lng: s.lng } : null,
          area: s.area || undefined,
        }));
        const curHour = Math.max(9.5, Math.min(20, getBangkokHourFloat(now)));
        const simClockRef = getClockDateForBangkokKey(todayKey, curHour);
        const historicalProfile = state.settings.useHistoricalPatterns
          ? buildHistoricalDispatchAffinityProfile(dbJobs as unknown as Job[], 30)
          : null;

        const hydratedForOpt = state.simTasks.map((s) => {
          const handoverMode: "lobby" | "meetup" = s.handoverMode || "lobby";
          const laundryBranchId = s.laundryBranchId || s.branchId || "shop-head";
          const handoverRemark =
            handoverMode === "meetup"
              ? "Pickup: Meet up | Delivery: Meet up"
              : "Pickup: Leave at Lobby | Delivery: Leave at Lobby";
          const sched = new Date(s.scheduledAtIso);
          const isReady = s.isReady !== false;
          const isCsoPaid = s.isCsoPaid !== false;
          return {
            ...s,
            handoverMode,
            laundryBranchId,
            job: {
              id: s.jobId,
              type: s.legType,
              branchId: s.branchId,
              customerId: s.customerId,
              customerName: s.customerName,
              customerPhone: s.customerPhone,
              pickupLocation: s.targetLocation,
              dropoffLocation: s.targetLocation,
              pickupCoords: s.targetCoords,
              dropoffCoords: s.targetCoords,
              status: s.legType === "pickup" ? "pickup" : "delivery",
              subStatus: s.legType === "delivery" && isReady ? "ready" : undefined,
              serviceSpeed: s.serviceSpeed,
              remark: handoverRemark,
              adminNotesJson: JSON.stringify({ processingBranchId: laundryBranchId }),
              scheduledAt: sched,
              pickupScheduledAt: sched,
              deliveryScheduledAt: sched,
              isStuck: false,
            } as unknown as Job,
            scheduledAt: sched,
            isCompleted: Boolean(completedTimes[s.taskId]),
            isReady,
            isCsoPaid,
          };
        });

        const assignments = { ...state.assignments };
        const unassigned = hydratedForOpt.filter(
          (t) =>
            !assignments[t.taskId] &&
            !t.isCompleted &&
            !state.manualUnassignedTaskIds?.[t.taskId] &&
            getBangkokDateKey(t.scheduledAt) === todayKey &&
            (t.legType === "delivery" ? t.isReady && t.isCsoPaid : t.isReady)
        );

        const buildCandidates = (): CandidateRiderForAutoAssign<any>[] => {
          return onlineRiders.map((r) => {
            const nn = ((r as any).nickname || r.name || "").toLowerCase();
            const defaultBranch =
              nn === "jub" || nn.startsWith("jub ") || nn === "toei" || nn.startsWith("toei ")
                ? "SHOP-MOGWZ0X0"
                : (r as any).branchId || "shop-head";
            const homeBranchId =
              state.riderBranchOverrides?.[r.id] || defaultBranch;
            const branchObj = shops.find((s) => s.id === homeBranchId);
            const origin: LatLng =
              r.currentLat && r.currentLng && r.currentLat !== 0 && r.currentLng !== 0
                ? { lat: r.currentLat, lng: r.currentLng }
                : branchObj?.lat && branchObj?.lng
                  ? { lat: branchObj.lat, lng: branchObj.lng }
                  : { lat: 13.7437, lng: 100.5582 };
            const currentTasks = hydratedForOpt.filter(
              (t) => !t.isCompleted && assignments[t.taskId]?.simRiderId === r.id
            );
            const totalDayCount = hydratedForOpt.filter(
              (t) => assignments[t.taskId]?.simRiderId === r.id
            ).length;
            const nickname = (r as any).nickname || r.name;
            const isMan =
              nickname.toLowerCase() === "man" ||
              r.name.toLowerCase().startsWith("man ");
            return {
              riderId: r.id,
              riderName: r.name,
              riderNickname: nickname,
              status: "online",
              homeBranchId,
              area: branchObj?.area || undefined,
              assignedBkkZone: state.riderZoneOverrides?.[r.id] || "AUTO",
              origin,
              hasLiveGps: Boolean(r.currentLat && r.currentLng),
              currentTasks,
              totalDayCount,
              isDedicatedReserveRider: isMan,
            };
          });
        };

        const manIds = onlineRiders
          .filter((r) => {
            const nn = ((r as any).nickname || r.name || "").toLowerCase();
            return nn === "man" || nn.startsWith("man ");
          })
          .map((r) => r.id);

        for (const task of unassigned) {
          const cands = buildCandidates();
          const jobBranch = shops.find((s) => s.id === task.branchId);
          const isManCorp = isDedicatedCorporateManTask(task);
          const baseOpts = {
            branches: branchInfos,
            referenceTime: simClockRef,
            maxRadiusKm: state.settings.maxRadiusKm,
            maxStopsPerRider: state.settings.maxDailyJobs,
            maxDailyTotalStops: state.settings.maxDailyJobs,
            shiftEndHour: state.settings.shiftEndHour,
            jobArea: jobBranch?.area || null,
            allowedRiderIds: isManCorp && manIds.length > 0 ? manIds : undefined,
            excludedRiderIds: state.rejectedRiderIdsByTask?.[task.taskId],
            respectStrictTimeWindows: state.settings.respectStrictTimeWindows,
            strictLateOnlyMeetup: true,
            ignoreNonMeetupTimeWindows: Boolean(state.settings.ignoreNonMeetupTimeWindows),
            disableWorkloadBalance: Boolean(state.settings.disableWorkloadBalance),
            ignoreBranchRouting: Boolean(state.settings.ignoreBranchRouting),
            useHistoricalPatterns: Boolean(state.settings.useHistoricalPatterns),
            historicalPatternProfile: state.settings.useHistoricalPatterns ? historicalProfile : null,
          };

          const sug =
            suggestBestRiderForTask(task, cands, baseOpts) ||
            suggestBestRiderForTask(task, cands, { ...baseOpts, ignoreRadiusLimit: true }) ||
            suggestBestRiderForTask(task, cands, {
              ...baseOpts,
              ignoreRadiusLimit: true,
              allowLateIfUnavoidable: true,
            });

          if (sug) {
            const realJob = jobMap.get(task.jobId);
            const committed = realJob
              ? await commitRealJobRiderOnServer(
                  realJob,
                  task.legType,
                  sug.riderId,
                  sug.riderNickname || sug.riderName,
                  task.scheduledAtIso
                )
              : false;
            assignments[task.taskId] = {
              taskId: task.taskId,
              jobId: task.jobId,
              legType: task.legType,
              simRiderId: sug.riderId,
              assignedAt: now.toISOString(),
              reason: sug.reason,
              detourKm: sug.detourKm,
              distFromRiderKm: sug.distFromRiderKm,
              insertedStopNumber: sug.insertedStopNumber,
              syncedToRealJob: committed,
              isPreStaged: false,
            };
            newlyAssigned++;
            changed = true;
          }
        }

        // Wave 5: Pre-stage Not Ready / Blocked unassigned tasks at the bottom of the best matching rider's route
        const blockedUnassigned = hydratedForOpt.filter(
          (t) =>
            !assignments[t.taskId] &&
            !t.isCompleted &&
            !state.manualUnassignedTaskIds?.[t.taskId] &&
            getBangkokDateKey(t.scheduledAt) === todayKey &&
            !(t.legType === "delivery" ? t.isReady && t.isCsoPaid : t.isReady)
        );
        for (const bTask of blockedUnassigned) {
          const cands = buildCandidates();
          const isManDedicated = isDedicatedCorporateManTask(bTask);
          const jobBranch = shops.find((s) => s.id === bTask.branchId);
          const jobAreaUpper = (jobBranch?.area || "").toUpperCase();

          let bestCand: CandidateRiderForAutoAssign<any> | null = null;
          let bestStagingScore = Infinity;
          let bestDistKm = 0;

          for (const cand of cands) {
            if (isManDedicated && !manIds.includes(cand.riderId)) continue;
            if ((state.rejectedRiderIdsByTask?.[bTask.taskId] || []).includes(cand.riderId)) continue;
            const dayCount = cand.totalDayCount ?? 0;
            if (dayCount >= state.settings.maxDailyJobs) continue;
            if (jobAreaUpper && cand.area && cand.area.toUpperCase() !== jobAreaUpper) continue;

            const distOrigin = calculateEstimatedDistanceKm(cand.origin, bTask.targetCoords);
            let minStopDist = distOrigin;
            let sameLaundryBranchCount = 0;
            for (const st of cand.currentTasks || []) {
              if (st.laundryBranchId === bTask.laundryBranchId) sameLaundryBranchCount++;
              const d = calculateEstimatedDistanceKm(st.targetCoords, bTask.targetCoords);
              if (d < minStopDist) minStopDist = d;
            }

            const bTaskZone = classifyBkkTaskZone(bTask);
            const candAssignedZone = cand.assignedBkkZone || "AUTO";
            const bkkZoneBonus =
              bTaskZone && candAssignedZone === bTaskZone
                ? -6.5
                : bTaskZone && candAssignedZone !== "AUTO" && candAssignedZone !== bTaskZone
                  ? 9.0
                  : 0;

            let stagingScore =
              minStopDist * 0.4 +
              bkkZoneBonus +
              dayCount * (state.settings.disableWorkloadBalance ? 0.05 : 0.65);
            if (dayCount === 0) stagingScore -= 8.0;
            if (!state.settings.ignoreBranchRouting) {
              if (cand.homeBranchId === bTask.laundryBranchId) stagingScore -= 3.5;
              else if (sameLaundryBranchCount > 0) stagingScore -= 2.0;
            }

            if (stagingScore < bestStagingScore) {
              bestStagingScore = stagingScore;
              bestCand = cand;
              bestDistKm = Math.round(minStopDist * 10) / 10;
            }
          }

          if (bestCand) {
            const laundryBranchObj = shops.find((s) => s.id === bTask.laundryBranchId);
            assignments[bTask.taskId] = {
              taskId: bTask.taskId,
              jobId: bTask.jobId,
              legType: bTask.legType,
              simRiderId: bestCand.riderId,
              assignedAt: now.toISOString(),
              reason: `⏳ Pre-staged @ ${laundryBranchObj?.name || bTask.laundryBranchId} (รอ Ready / CSO Paid • ${bestDistKm} km)`,
              detourKm: 0,
              distFromRiderKm: bestDistKm,
              insertedStopNumber: (bestCand.totalDayCount ?? 0) + 1,
              syncedToRealJob: false,
              isPreStaged: true,
            };
            newlyAssigned++;
            changed = true;
          }
        }

        state.assignments = assignments;
      }

      if (changed || !stateRow?.value) {
        state.nextSeq = Math.max(state.nextSeq || 1, state.simTasks.length + 1);
        state.updatedAt = now.toISOString();
        await prisma.setting.upsert({
          where: { key: stateKey },
          update: { value: JSON.stringify(state) },
          create: { key: stateKey, value: JSON.stringify(state) },
        });
        await publishOrderEvent({
          type: "job.updated",
          action: "auto_assign_live_server",
        }).catch(() => {});
      }

      const unassignedRemaining = state.simTasks.filter(
        (t) =>
          !state.assignments[t.taskId] &&
          !state.completedTaskTimes?.[t.taskId] &&
          getBangkokDateKey(new Date(t.scheduledAtIso)) === todayKey
      ).length;

      return {
        success: true,
        dateKey: todayKey,
        onlineRiders: onlineRiders.length,
        totalTasks: state.simTasks.length,
        newlyAdded,
        newlyAssigned,
        markedDone,
        unassignedRemaining,
        ...(isBeforeStartCutoff ? { skippedAssignReason: `Before ${AUTO_ASSIGN_START_LABEL} Asia/Bangkok` } : {}),
      };
    } catch (err: any) {
      console.error("[runAutoAssignLiveOnServer] Error:", err);
      return {
        success: false,
        dateKey: todayKey,
        onlineRiders: 0,
        totalTasks: 0,
        newlyAdded: 0,
        newlyAssigned: 0,
        markedDone: 0,
        unassignedRemaining: 0,
        error: err?.message || "Unknown error",
      };
    }
  };

  inFlightPromise = execute().finally(async () => {
    inFlightPromise = null;
    if (rerunQueued) {
      rerunQueued = false;
      triggerAutoAssignLiveBackground();
    }
  });

  return inFlightPromise;
}

export function triggerAutoAssignLiveBackground() {
  runAutoAssignLiveOnServer().catch((err) => {
    console.warn("[triggerAutoAssignLiveBackground] Error:", err?.message || err);
  });
}
