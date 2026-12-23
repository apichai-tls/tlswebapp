import { prisma } from '@/lib/prisma';
import { invalidateDbCache } from '@/lib/db-cache';

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAILY_RESET_SETTING_KEY = 'rider_daily_reset_date';
const GPS_SETTING_PREFIX = 'rider_gps_at:';
const FORCE_OFFLINE_SETTING_PREFIX = 'rider_force_offline_at:';

let lastVerifiedBangkokDate: string | null = null;
let inFlightResetPromise: Promise<boolean> | null = null;

let gpsTimestampsCache: Map<string, string> | null = null;
let gpsTimestampsLoadedAt = 0;
const GPS_CACHE_TTL_MS = 30000;
const GPS_DB_WRITE_THROTTLE_MS = 150_000; // 2.5 minutes per rider
const lastGpsDbWriteAtMs = new Map<string, number>();

let lastInactiveCheckAt = 0;
let inFlightInactivePromise: Promise<boolean> | null = null;
const INACTIVE_CHECK_INTERVAL_MS = 30000;
const DEFAULT_RIDER_IDLE_MINUTES = 20;

/**
 * Returns the current date string ("YYYY-MM-DD") in Asia/Bangkok (UTC+7).
 */
export function getBangkokDateKey(now: Date = new Date()): string {
  const bkk = new Date(now.getTime() + BANGKOK_OFFSET_MS);
  const yyyy = bkk.getUTCFullYear();
  const mm = String(bkk.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(bkk.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getBangkokMinutesOfDay(now: Date = new Date()): number {
  const bkk = new Date(now.getTime() + BANGKOK_OFFSET_MS);
  return bkk.getUTCHours() * 60 + bkk.getUTCMinutes();
}

/**
 * Automatically sets any non-offline rider whose last GPS/heartbeat timestamp
 * (`rider_gps_at:<id>`) is older than `sessionTimeoutMinutes` (default 20 mins)
 * to `status = 'offline'`. Throttled in-memory to run at most once every 30s.
 */
export async function ensureInactiveRidersOffline(now: Date = new Date()): Promise<boolean> {
  const nowMs = now.getTime();
  if (nowMs - lastInactiveCheckAt < INACTIVE_CHECK_INTERVAL_MS) {
    return false;
  }
  if (inFlightInactivePromise) {
    return inFlightInactivePromise;
  }

  lastInactiveCheckAt = nowMs;
  inFlightInactivePromise = (async () => {
    try {
      const [activeOnlineRiders, timeoutSetting, gpsMap] = await Promise.all([
        prisma.rider.findMany({
          where: {
            status: { not: 'offline' },
          },
          select: { id: true, name: true, status: true },
        }),
        prisma.setting.findUnique({
          where: { key: 'sessionTimeoutMinutes' },
        }),
        getRiderGpsTimestampsMap(),
      ]);

      if (activeOnlineRiders.length === 0) {
        return false;
      }

      const rawMins = timeoutSetting?.value !== undefined ? Number(timeoutSetting.value) : DEFAULT_RIDER_IDLE_MINUTES;
      const timeoutMins = !isNaN(rawMins) && rawMins >= 0 ? rawMins : DEFAULT_RIDER_IDLE_MINUTES;
      if (timeoutMins <= 0) {
        return false; // 0 = disabled
      }
      const timeoutMs = timeoutMins * 60 * 1000;
      const todayKey = getBangkokDateKey(now);
      const bkkMinutes = getBangkokMinutesOfDay(now);
      // Protect riders who went online/pinged today while waiting for 09:50 morning Auto-Assign (07:00-10:15 BKK)
      const isMorningStandbyWindow = bkkMinutes >= 7 * 60 && bkkMinutes < 10 * 60 + 15;

      const staleRiderIds: string[] = [];
      for (const r of activeOnlineRiders) {
        const lastIso = gpsMap.get(r.id);
        if (!lastIso) {
          // Initialize baseline timestamp so newly online riders without a prior GPS ping start their window now
          await recordRiderGpsTimestamp(r.id, now);
          continue;
        }
        const lastDate = new Date(lastIso);
        const lastMs = lastDate.getTime();
        if (isMorningStandbyWindow && !isNaN(lastMs) && getBangkokDateKey(lastDate) === todayKey) {
          continue;
        }
        if (!isNaN(lastMs) && nowMs - lastMs >= timeoutMs) {
          staleRiderIds.push(r.id);
        }
      }

      if (staleRiderIds.length === 0) {
        return false;
      }

      // Never mark riders offline while they still have active/pending pickup or delivery jobs
      const activeJobsForStale = await prisma.job.findMany({
        where: {
          status: { notIn: ['cancel', 'completed', 'delivered'] },
          OR: [
            { pickupRiderId: { in: staleRiderIds } },
            { deliveryRiderId: { in: staleRiderIds } },
            { riderId: { in: staleRiderIds } },
          ],
        },
        select: {
          status: true,
          pickupRiderId: true,
          deliveryRiderId: true,
          riderId: true,
          deliveryProofImageUrl: true,
          adminNotesJson: true,
        },
      });

      const protectedRiderIds = new Set<string>();
      for (const j of activeJobsForStale) {
        const pRider = j.pickupRiderId || j.riderId;
        if (pRider && ['accepted', 'pickup'].includes(j.status)) {
          protectedRiderIds.add(pRider);
        }
        if (j.deliveryRiderId) {
          let isDeliveredStage = false;
          if (j.status === 'delivery' && j.adminNotesJson) {
            try {
              const parsed = JSON.parse(j.adminNotesJson);
              if (
                parsed?.kanbanStage === 'delivered' ||
                parsed?.isRiderDelivered === true ||
                Boolean(parsed?.deliveredAt)
              ) {
                isDeliveredStage = true;
              }
            } catch {}
          }
          const hasDeliveryPhoto = Boolean(j.deliveryProofImageUrl && j.deliveryProofImageUrl !== '[]');
          if (!isDeliveredStage && !hasDeliveryPhoto) {
            protectedRiderIds.add(j.deliveryRiderId);
          }
        }
      }

      const ridersToMarkOffline = staleRiderIds.filter((id) => !protectedRiderIds.has(id));
      if (ridersToMarkOffline.length === 0) {
        return false;
      }

      const updateRes = await prisma.rider.updateMany({
        where: {
          id: { in: ridersToMarkOffline },
          status: { not: 'offline' },
        },
        data: {
          status: 'offline',
        },
      });

      if (updateRes.count > 0) {
        invalidateDbCache('riders');
        console.log(
          `[RiderIdleOffline] Marked ${updateRes.count} inactive rider(s) offline after ${timeoutMins}m idle: ${ridersToMarkOffline.join(', ')}`
        );
        return true;
      }
      return false;
    } catch (err) {
      console.error('[RiderIdleOffline] Failed to check inactive riders:', err);
      return false;
    } finally {
      inFlightInactivePromise = null;
    }
  })();

  return inFlightInactivePromise;
}

/**
 * Immediately marks a rider as offline in the database (used on Logout or Idle Timeout).
 */
export async function setRiderOfflineOnLogout(riderId: string): Promise<boolean> {
  if (!riderId) return false;
  try {
    const res = await prisma.rider.updateMany({
      where: {
        id: riderId,
        status: { not: 'offline' },
      },
      data: {
        status: 'offline',
      },
    });
    if (res.count > 0) {
      invalidateDbCache('riders');
      console.log(`[RiderPresence] Set rider ${riderId} to offline on logout/timeout`);
      return true;
    }
    return false;
  } catch (err) {
    console.error(`[RiderPresence] Failed to set rider ${riderId} offline on logout:`, err);
    return false;
  }
}

/**
 * Ensures all riders are automatically set to "offline" once a new calendar day
 * begins at 00:00 Bangkok time (UTC+7), while preserving their last known coordinates
 * (currentLat / currentLng), and also checks for idle riders (>20m inactive).
 *
 * Uses an in-memory date check so subsequent calls within the same day take 0ms.
 */
export async function ensureDailyRiderOfflineReset(now: Date = new Date()): Promise<boolean> {
  const todayKey = getBangkokDateKey(now);

  if (lastVerifiedBangkokDate === todayKey) {
    return ensureInactiveRidersOffline(now);
  }

  if (inFlightResetPromise) {
    return inFlightResetPromise;
  }

  inFlightResetPromise = (async () => {
    try {
      const existingSetting = await prisma.setting.findUnique({
        where: { key: DAILY_RESET_SETTING_KEY },
      });

      if (existingSetting?.value === todayKey) {
        lastVerifiedBangkokDate = todayKey;
        return false;
      }

      // New day detected (>= 00:00 Bangkok time): reset all non-offline riders to 'offline'
      // while keeping their last known currentLat and currentLng untouched.
      const updateResult = await prisma.rider.updateMany({
        where: {
          status: { not: 'offline' },
        },
        data: {
          status: 'offline',
        },
      });

      await prisma.setting.upsert({
        where: { key: DAILY_RESET_SETTING_KEY },
        create: { key: DAILY_RESET_SETTING_KEY, value: todayKey },
        update: { value: todayKey },
      });

      lastVerifiedBangkokDate = todayKey;
      invalidateDbCache('riders');

      if (updateResult.count > 0) {
        console.log(
          `[RiderDailyReset] Reset ${updateResult.count} rider(s) to offline for new day ${todayKey} (Bangkok 00:00)`
        );
      }
      return updateResult.count > 0;
    } catch (err) {
      console.error('[RiderDailyReset] Failed to run daily rider offline reset:', err);
      return false;
    } finally {
      inFlightResetPromise = null;
    }
  })();

  return inFlightResetPromise;
}

/**
 * Records the latest GPS update timestamp for a rider in the Setting table
 * and updates the in-memory map immediately.
 */
export async function recordRiderGpsTimestamp(
  riderId: string,
  now: Date = new Date(),
  options?: { force?: boolean }
): Promise<string> {
  const iso = now.toISOString();
  const key = `${GPS_SETTING_PREFIX}${riderId}`;

  if (gpsTimestampsCache) {
    gpsTimestampsCache.set(riderId, iso);
  }

  const nowMs = now.getTime();
  const lastWritten = lastGpsDbWriteAtMs.get(riderId) ?? 0;
  if (!options?.force && lastWritten > 0 && nowMs - lastWritten < GPS_DB_WRITE_THROTTLE_MS) {
    return iso;
  }

  try {
    await prisma.setting.upsert({
      where: { key },
      create: { key, value: iso },
      update: { value: iso },
    });
    lastGpsDbWriteAtMs.set(riderId, nowMs);
  } catch (err) {
    console.error(`[RiderPresence] Failed to persist GPS timestamp for ${riderId}:`, err);
  }

  return iso;
}

/**
 * Retrieves the map of riderId -> ISO timestamp of their last GPS update.
 */
export async function getRiderGpsTimestampsMap(): Promise<Map<string, string>> {
  const nowMs = Date.now();
  if (gpsTimestampsCache && nowMs - gpsTimestampsLoadedAt < GPS_CACHE_TTL_MS) {
    return gpsTimestampsCache;
  }

  try {
    const rows = await prisma.setting.findMany({
      where: {
        key: { startsWith: GPS_SETTING_PREFIX },
      },
    });
    const nextMap = new Map<string, string>();
    for (const row of rows) {
      const riderId = row.key.slice(GPS_SETTING_PREFIX.length);
      if (riderId && row.value) {
        nextMap.set(riderId, row.value);
      }
    }
    gpsTimestampsCache = nextMap;
    gpsTimestampsLoadedAt = nowMs;
    return nextMap;
  } catch (err) {
    console.error('[RiderPresence] Failed to load GPS timestamps:', err);
    return gpsTimestampsCache || new Map<string, string>();
  }
}

/**
 * Marks a rider as force-offline by an admin/manager so background GPS/heartbeat pings
 * do not automatically flip them back to online until they or an admin explicitly set online.
 */
export async function markRiderForceOffline(
  riderId: string,
  now: Date = new Date()
): Promise<string> {
  const iso = now.toISOString();
  const key = `${FORCE_OFFLINE_SETTING_PREFIX}${riderId}`;
  try {
    await prisma.setting.upsert({
      where: { key },
      create: { key, value: iso },
      update: { value: iso },
    });
  } catch (err) {
    console.error(`[RiderPresence] Failed to mark force-offline for ${riderId}:`, err);
  }
  return iso;
}

/**
 * Clears the force-offline marker once the rider or an admin sets the rider back to online/busy.
 */
export async function clearRiderForceOffline(riderId: string): Promise<void> {
  const key = `${FORCE_OFFLINE_SETTING_PREFIX}${riderId}`;
  try {
    await prisma.setting.deleteMany({
      where: { key },
    });
  } catch (err) {
    console.error(`[RiderPresence] Failed to clear force-offline for ${riderId}:`, err);
  }
}

/**
 * Checks whether a rider has an active admin/manager force-offline marker.
 */
export async function isRiderForceOffline(riderId: string): Promise<boolean> {
  const key = `${FORCE_OFFLINE_SETTING_PREFIX}${riderId}`;
  try {
    const row = await prisma.setting.findUnique({
      where: { key },
    });
    return Boolean(row?.value);
  } catch (err) {
    console.error(`[RiderPresence] Failed to check force-offline for ${riderId}:`, err);
    return false;
  }
}
