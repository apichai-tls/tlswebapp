import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { resolveRequestUser } from '@/lib/server-auth';
import { invalidateDbCache } from '@/lib/db-cache';
import {
  ensureDailyRiderOfflineReset,
  getRiderGpsTimestampsMap,
  recordRiderGpsTimestamp,
  isRiderForceOffline,
} from '@/lib/rider-presence';

let riderLocationCache: { data: any[]; cachedAt: number } | null = null;
const RIDER_LOC_CACHE_TTL_MS = 5000;

/**
 * PATCH /api/rider-location
 * Lightweight GPS-only update for Rider APK.
 * Only updates currentLat/currentLng — skips full rider update logic.
 */
export async function PATCH(req: NextRequest) {
  try {
    const { user } = await resolveRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized: Valid session required' }, { status: 401 });
    }
    if (!user.isActive) {
      return NextResponse.json({ error: 'Forbidden: Account is deactivated' }, { status: 403 });
    }

    await ensureDailyRiderOfflineReset();

    const body = await req.json();
    const riderId = body.riderId || body.id;
    const { lat, lng, heartbeat } = body;

    if (!riderId || (!heartbeat && (typeof lat !== 'number' || typeof lng !== 'number'))) {
      return NextResponse.json({ error: 'Missing riderId, lat, or lng' }, { status: 400 });
    }

    const role = (user.role || '').toLowerCase();
    if (role === 'rider' && riderId !== user.id) {
      return NextResponse.json({ error: 'Forbidden: Cannot update another rider location' }, { status: 403 });
    }

    const existingRider = await prisma.rider.findUnique({
      where: { id: riderId },
      select: { id: true, status: true, isActive: true },
    });
    if (!existingRider) {
      return NextResponse.json({ error: 'Rider not found' }, { status: 404 });
    }
    if (existingRider.isActive === false) {
      return NextResponse.json({ error: 'Forbidden: Rider account is inactive' }, { status: 403 });
    }

    const forcedOffline = existingRider.status === 'offline' ? await isRiderForceOffline(riderId) : false;
    if (forcedOffline) {
      return NextResponse.json({
        ok: true,
        status: 'offline',
        forcedOffline: true,
      });
    }

    const hasCoords = typeof lat === 'number' && typeof lng === 'number';
    const shouldEnsureOnline =
      body.ensureOnline !== false &&
      existingRider.status === 'offline' &&
      (hasCoords || Boolean(heartbeat));

    const updateData: Record<string, any> = {};
    if (hasCoords) {
      updateData.currentLat = lat;
      updateData.currentLng = lng;
    }
    if (shouldEnsureOnline) {
      updateData.status = 'online';
    }

    if (Object.keys(updateData).length > 0) {
      await prisma.rider.update({
        where: { id: riderId },
        data: updateData,
      });
    }

    const gpsUpdatedAt = await recordRiderGpsTimestamp(riderId);
    riderLocationCache = null;

    if (shouldEnsureOnline) {
      invalidateDbCache('riders');
      console.log(
        `[rider-location] Restored rider ${riderId} status offline -> online on active ${hasCoords ? 'GPS' : 'heartbeat'}`
      );
      import('@/lib/auto-assign-live-runner')
        .then(({ triggerAutoAssignLiveBackground }) => triggerAutoAssignLiveBackground())
        .catch(() => {});
    }

    return NextResponse.json({
      ok: true,
      gpsUpdatedAt,
      status: shouldEnsureOnline ? 'online' : existingRider.status,
    });
  } catch (err) {
    console.error('[rider-location] Failed to update GPS:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * GET /api/rider-location
 * Lightweight endpoint for Admin Live Map real-time GPS polling.
 * Returns only active riders with their current coordinates and status.
 */
export async function GET(req: NextRequest) {
  try {
    const { user } = await resolveRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized: Valid session required' }, { status: 401 });
    }
    if (!user.isActive) {
      return NextResponse.json({ error: 'Forbidden: Account is deactivated' }, { status: 403 });
    }

    const didReset = await ensureDailyRiderOfflineReset();
    if (didReset) {
      riderLocationCache = null;
    }

    if (riderLocationCache && Date.now() - riderLocationCache.cachedAt < RIDER_LOC_CACHE_TTL_MS) {
      return NextResponse.json(riderLocationCache.data);
    }

    const [riders, gpsMap] = await Promise.all([
      prisma.rider.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          nickname: true,
          status: true,
          currentLat: true,
          currentLng: true,
          branchId: true,
          avatarUrl: true,
          rating: true,
          completedJobs: true,
          vehicleType: true,
          vehiclePlate: true,
        },
      }),
      getRiderGpsTimestampsMap(),
    ]);

    const enrichedRiders = riders.map((r) => ({
      ...r,
      gpsUpdatedAt: gpsMap.get(r.id) || null,
    }));

    riderLocationCache = { data: enrichedRiders, cachedAt: Date.now() };
    return NextResponse.json(enrichedRiders);
  } catch (err) {
    console.error('[rider-location] Failed to fetch locations:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
