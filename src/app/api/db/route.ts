import { NextResponse, NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import {
  dbCache,
  invalidateDbCache,
  JOB_SELECT_FIELDS,
  formatJobRecord,
  sanitizeCustomerRecord,
  computeDeterministicEtag,
  computeSettingsFingerprint,
  seedJobsIntoRevisionCache,
  EXCLUDED_DB_POLL_SETTING_KEYS,
  SAFE_UI_SETTING_EXACT_KEY_LIST,
  isSafeUiPollSettingKey,
  isRiderAllowedSettingKey,
} from '@/lib/db-cache';
import { ensurePgListenerStarted } from '@/lib/realtime-bus';
import {
  resolveRequestUser,
  canUserAccessJob,
  canAccessCustomerRecords,
  canAccessShifts,
  canAccessFinancialData,
  hasAutoAssignLiveAccess,
  type ServerAuthUser
} from '@/lib/server-auth';
import {
  ensureDailyRiderOfflineReset,
  getRiderGpsTimestampsMap,
} from '@/lib/rider-presence';

export { invalidateDbCache };
export const dynamic = 'force-dynamic';

const CACHE_TTL_MS = 120000;          // 120s overall payload cache (patched in-place across instances via PG LISTEN/NOTIFY)
const CUSTOMERS_TTL_MS = 300000;      // 300s customer master data cache (invalidated immediately on customer mutations)
const MASTER_DATA_TTL_MS = 300000;    // 300s services, price lists, shop locations, settings cache
const RIDER_EARNINGS_TTL_MS = 180000; // 180s rider earnings aggregations cache

export function filterPayloadForUser(payload: any, user: ServerAuthUser): any {
  const role = (user.role || '').toLowerCase();
  const isRider = role === 'rider';
  const safeSettings: Record<string, string> = {};
  if (payload.settings && typeof payload.settings === 'object') {
    for (const [k, v] of Object.entries(payload.settings)) {
      if (!isSafeUiPollSettingKey(k)) continue;
      if (isRider && !isRiderAllowedSettingKey(k)) continue;
      safeSettings[k] = String(v);
    }
  }

  // 1. Riders: Only assigned jobs (or all branch jobs if granted Auto-Assign Live), NO full customer DB, NO shifts, NO other riders' earnings
  if (role === 'rider') {
    const riderTargetId = (user as any).riderId || user.id;
    const canDispatchLive = hasAutoAssignLiveAccess(user);
    const filteredJobs = (payload.jobs || []).filter((j: any) => canUserAccessJob(user, j));
    const filteredRiders = canDispatchLive
      ? (payload.riders || [])
          .filter((r: any) =>
            user.allowedBranchIds === 'ALL' || !r.branchId
              ? true
              : user.allowedBranchIds.includes(r.branchId)
          )
          .map((r: any) => {
            const isSelf = r.id === user.id || r.id === riderTargetId;
            return isSelf
              ? r
              : {
                  ...r,
                  nationalId: null,
                  lifetimeEarnings: 0,
                  monthEarnings: 0,
                  commissionBalance: 0,
                };
          })
      : (payload.riders || []).filter((r: any) => r.id === user.id || r.id === riderTargetId);
    const ownEarnings = payload.riderEarnings ? {
      lifetimeEarnings: (payload.riderEarnings.lifetimeEarnings || []).filter((r: any) => r.riderId === user.id || r.riderId === riderTargetId),
      monthEarnings: (payload.riderEarnings.monthEarnings || []).filter((r: any) => r.riderId === user.id || r.riderId === riderTargetId),
      completedJobsCounts: (payload.riderEarnings.completedJobsCounts || []).filter((r: any) => r.riderId === user.id || r.riderId === riderTargetId),
    } : undefined;

    const result: any = {
      ...payload,
      jobs: filteredJobs,
      customers: [], // Riders never receive the full customer database
      riders: filteredRiders,
      openShifts: [],
      cashierShifts: [],
      settings: safeSettings,
    };
    if (ownEarnings !== undefined || 'riderEarnings' in payload) {
      result.riderEarnings = ownEarnings ?? null;
    }
    return result;
  }

  // 2. Branch-Scoped Staff (Managers, Cashiers, Branch Ops)
  const isFullBranchAccess =
    user.allowedBranchIds === 'ALL' ||
    (user.allowedBranchIds === undefined &&
      (role === 'admin' ||
        role === 'superadmin' ||
        (!user.branchId && !user.area) ||
        user.branchId === 'all' ||
        user.area === 'ALL'));

  if (!isFullBranchAccess) {
    const allowedList = Array.isArray(user.allowedBranchIds)
      ? user.allowedBranchIds
      : user.branchId && user.branchId !== 'all'
      ? [user.branchId]
      : [];
    const filteredJobs = (payload.jobs || []).filter((j: any) => canUserAccessJob(user, j));
    const linkedCustomerIds = new Set<string>();
    for (const j of filteredJobs) {
      if (j?.customerId) linkedCustomerIds.add(j.customerId);
    }
    const filteredCustomers = (payload.customers || []).filter(
      (c: any) => canAccessCustomerRecords(user, c.branchId) || (c?.id && linkedCustomerIds.has(c.id))
    );
    const filteredOpenShifts = (payload.openShifts || []).filter((s: any) => canAccessShifts(user, s.branchId));
    const filteredCashierShifts = (payload.cashierShifts || []).filter((s: any) => canAccessShifts(user, s.branchId));
    const hasFinAccess = canAccessFinancialData(user);
    const filteredRiders = (payload.riders || [])
      .filter((r: any) => !r.branchId || allowedList.includes(r.branchId))
      .map((r: any) => (hasFinAccess ? r : { ...r, nationalId: null }));

    const result: any = {
      ...payload,
      jobs: filteredJobs,
      customers: filteredCustomers,
      riders: filteredRiders,
      openShifts: filteredOpenShifts,
      settings: (() => {
        const filteredJobIds = new Set(filteredJobs.map((j: any) => String(j.id)));
        const scoped: Record<string, string> = {};
        for (const [k, v] of Object.entries(safeSettings)) {
          if (k.startsWith('job_checklist:') && !filteredJobIds.has(k.slice('job_checklist:'.length))) {
            continue;
          }
          scoped[k] = v;
        }
        return scoped;
      })(),
    };
    if ('cashierShifts' in payload) {
      result.cashierShifts = filteredCashierShifts;
    }
    return result;
  }

  // 3. Full Branch Access (Admin, Superadmin, HQ Accounting / Management)
  const filteredOpenShifts = canAccessShifts(user)
    ? (payload.openShifts || []).filter((s: any) => canAccessShifts(user, s.branchId))
    : [];
  const fullJobIds = new Set((payload.jobs || []).map((j: any) => String(j.id)));
  const scopedFullSettings: Record<string, string> = {};
  for (const [k, v] of Object.entries(safeSettings)) {
    if (k.startsWith('job_checklist:') && !fullJobIds.has(k.slice('job_checklist:'.length))) {
      continue;
    }
    scopedFullSettings[k] = v;
  }
  const result: any = {
    ...payload,
    openShifts: filteredOpenShifts,
    settings: scopedFullSettings,
  };
  if ('cashierShifts' in payload) {
    result.cashierShifts = canAccessShifts(user)
      ? (payload.cashierShifts || []).filter((s: any) => canAccessShifts(user, s.branchId))
      : [];
  }
  return result;
}

export async function GET(request?: NextRequest) {
  try {
    ensurePgListenerStarted().catch(() => {});

    const { user, explicitCredentialsProvided } = await resolveRequestUser(request);
    if (!user) {
      return NextResponse.json(
        { error: explicitCredentialsProvided ? 'Unauthorized: Invalid or expired staff session' : 'Unauthorized: Valid server-verified staff session required' },
        { status: 401 }
      );
    }
    if (!user.isActive) {
      return NextResponse.json(
        { error: 'Forbidden: This account has been deactivated (Resigned)' },
        { status: 403 }
      );
    }

    ensureDailyRiderOfflineReset().catch(() => {});

    const forceFresh = request ? new URL(request.url).searchParams.get('fresh') === 'true' : false;
    const ifNoneMatch = request?.headers.get('if-none-match');
    const now = Date.now();
    const userScopeSuffix =
      user && (user.allowedBranchIds !== 'ALL' || user.role === 'rider')
        ? `-${user.id}`
        : '';

    // 1. HTTP 304 Not Modified: If client sends current ETag and cache is warm, return 0 bytes in 0ms!
    const currentScopedEtag = dbCache.etag
      ? userScopeSuffix
        ? dbCache.etag.replace(/"$/, `${userScopeSuffix}"`)
        : dbCache.etag
      : null;

    if (
      !forceFresh &&
      ifNoneMatch &&
      currentScopedEtag &&
      ifNoneMatch === currentScopedEtag &&
      now - dbCache.lastTime < CACHE_TTL_MS
    ) {
      return new Response(null, {
        status: 304,
        headers: {
          'ETag': currentScopedEtag,
          'Cache-Control': 'no-cache, must-revalidate',
        },
      });
    }

    // 2. Warm In-Memory Payload Cache: Shield DB from rapid polling spikes
    if (!forceFresh && dbCache.payload && now - dbCache.lastTime < CACHE_TTL_MS) {
      const scopedPayload = filterPayloadForUser(dbCache.payload, user);
      return NextResponse.json(scopedPayload, {
        headers: {
          'ETag': currentScopedEtag || `W/"v${dbCache.version}-${dbCache.lastTime}"`,
          'X-Cache': 'HIT',
          'Cache-Control': 'no-cache, must-revalidate',
        },
      });
    }

    // 3. Singleflight Coalescer: If multiple staff clients hit /api/db simultaneously on cold cache,
    // share a single DB load promise so PostgreSQL only executes the queries once.
    if (!forceFresh && dbCache.inFlightDbLoad) {
      const basePayload = await dbCache.inFlightDbLoad;
      const scopedPayload = filterPayloadForUser(basePayload, user);
      const scopedEtag = dbCache.etag
        ? userScopeSuffix
          ? dbCache.etag.replace(/"$/, `${userScopeSuffix}"`)
          : dbCache.etag
        : `W/"v${dbCache.version}-${Date.now()}"`;

      if (ifNoneMatch && ifNoneMatch === scopedEtag) {
        return new Response(null, {
          status: 304,
          headers: {
            'ETag': scopedEtag,
            'Cache-Control': 'no-cache, must-revalidate',
          },
        });
      }

      return NextResponse.json(scopedPayload, {
        headers: {
          'ETag': scopedEtag,
          'X-Cache': 'COALESCED',
          'Cache-Control': 'no-cache, must-revalidate',
        },
      });
    }

    const loadDbPromise = (async () => {
      const fetchCustomersPromise =
        !forceFresh && dbCache.customers && now - dbCache.lastCustomersTime < CUSTOMERS_TTL_MS
          ? Promise.resolve(dbCache.customers)
          : Promise.all([
              prisma.customer.findMany({
                select: {
                  id: true,
                  name: true,
                  phone: true,
                  defaultAddress: true,
                  defaultLat: true,
                  defaultLng: true,
                  priceListId: true,
                  creditBalance: true,
                  tier: true,
                  isMember: true,
                  memberId: true,
                  isVIP: true,
                  isCorporate: true,
                  isWhatsapp: true,
                  isNew: true,
                  email: true,
                  lineId: true,
                  whatsappId: true,
                  language: true,
                  remark: true,
                  secondaryAddress: true,
                  dob: true,
                  taxId: true,
                  companyName: true,
                  vatType: true,
                  isFreeDelivery: true,
                  corporateDeliveryFee: true,
                  corporateCommissionType: true,
                  corporatePickupCommission: true,
                  corporateDeliveryCommission: true,
                  corporateCommissionRatePerKm: true,
                  createdAt: true,
                  updatedAt: true,
                  memberExpiryDate: true,
                  memberStartDate: true,
                  branchId: true,
                  attachments: true,
                  endDate: true,
                  roomNo: true,
                  startDate: true,
                  brand: true,
                  gender: true,
                  nickName: true,
                  secondaryPhone: true,
                  isSecondaryWhatsapp: true,
                  isVerified: true,
                  verifiedVia: true,
                  sourceSystem: true,
                },
              }),
              prisma.customerAddress.findMany({
                orderBy: { isPrimary: 'desc' },
              }),
            ]).then(([rawCustomers, allAddresses]) => {
              const addressesByCustomer = new Map<string, typeof allAddresses>();
              for (const addr of allAddresses) {
                const list = addressesByCustomer.get(addr.customerId);
                if (list) list.push(addr);
                else addressesByCustomer.set(addr.customerId, [addr]);
              }
              const res = rawCustomers.map((c) => ({
                ...c,
                addresses: addressesByCustomer.get(c.id) || [],
              }));
              dbCache.customers = res;
              dbCache.lastCustomersTime = Date.now();
              return res;
            });

      const fetchMasterDataPromise =
        !forceFresh && dbCache.masterData && now - dbCache.lastMasterDataTime < MASTER_DATA_TTL_MS
          ? Promise.resolve(dbCache.masterData)
          : Promise.all([
              prisma.serviceItem.findMany(),
              prisma.priceList.findMany(),
              prisma.shopLocation.findMany(),
              prisma.setting.findMany({
                where: {
                  OR: [
                    { key: { in: SAFE_UI_SETTING_EXACT_KEY_LIST } },
                    { key: { startsWith: 'promptpayId_' } },
                    { key: { startsWith: 'promptpayName_' } },
                  ],
                },
              }),
            ]).then(([services, priceListsRaw, shopLocations, settingsRaw]) => {
              const res = { services, priceListsRaw, shopLocations, settingsRaw };
              dbCache.masterData = res;
              dbCache.lastMasterDataTime = Date.now();
              return res;
            });

      const fetchRiderEarningsPromise =
        !forceFresh &&
        dbCache.riderEarnings &&
        now - dbCache.lastRiderEarningsTime < RIDER_EARNINGS_TTL_MS
          ? Promise.resolve(dbCache.riderEarnings)
          : Promise.all([
              prisma.riderTransaction.groupBy({
                by: ['riderId'],
                where: {
                  type: { in: ['commission_pickup', 'commission_delivery'] },
                },
                _sum: {
                  amount: true,
                },
              }),
              prisma.riderTransaction.groupBy({
                by: ['riderId'],
                where: {
                  type: { in: ['commission_pickup', 'commission_delivery'] },
                  createdAt: { gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) },
                },
                _sum: {
                  amount: true,
                },
              }),
              prisma.riderTransaction.groupBy({
                by: ['riderId'],
                where: {
                  type: { in: ['commission_pickup', 'commission_delivery'] },
                },
                _count: {
                  id: true,
                },
              }),
            ]).then(([lifetimeEarnings, monthEarnings, completedJobsCounts]) => {
              const res = { lifetimeEarnings, monthEarnings, completedJobsCounts };
              dbCache.riderEarnings = res;
              dbCache.lastRiderEarningsTime = Date.now();
              return res;
            });

      const [customers, masterData, jobsRaw, riders, riderEarnings, openShifts] = await Promise.all([
        fetchCustomersPromise,
        fetchMasterDataPromise,
        prisma.job.findMany({
          where: {
            OR: [
              { status: { notIn: ['completed', 'cancel'] } },
              { createdAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } },
              {
                status: { in: ['completed', 'cancel'] },
                OR: [
                  { completedAt: { gte: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) } },
                  { updatedAt: { gte: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) } },
                ],
              },
            ],
          },
          orderBy: { updatedAt: 'desc' },
          select: JOB_SELECT_FIELDS,
        }),
        prisma.rider.findMany(),
        fetchRiderEarningsPromise,
        prisma.cashierShift.findMany({
          where: { status: 'open' },
          select: {
            id: true,
            userId: true,
            branchId: true,
            userName: true,
            openedAt: true,
            startingCash: true,
            status: true,
          },
        }),
      ]);

      const { services, priceListsRaw, shopLocations, settingsRaw } = masterData;
      const { lifetimeEarnings, monthEarnings, completedJobsCounts } = riderEarnings;

      const jobs = jobsRaw.map((j) => formatJobRecord(j));

      const priceLists = priceListsRaw.map((pl: any) => {
        let parsedJson: any = {};
        try {
          parsedJson = JSON.parse(pl.servicePrices || '{}');
        } catch {
          parsedJson = {};
        }

        const isCorporate = Boolean(
          parsedJson.isCorporateCatalog ||
            (Array.isArray(parsedJson.customItems) && parsedJson.customItems.length > 0)
        );
        const customItems = Array.isArray(parsedJson.customItems) ? parsedJson.customItems : undefined;
        const servicePrices =
          parsedJson.servicePrices && typeof parsedJson.servicePrices === 'object'
            ? parsedJson.servicePrices
            : Array.isArray(parsedJson.customItems)
              ? {}
              : parsedJson;

        return {
          ...pl,
          isCorporate,
          customItems,
          servicePrices,
        };
      });

      const loadedJobIds = new Set<string>(jobs.map((j: any) => String(j.id)));
      const settings: Record<string, string> = {};
      settingsRaw.forEach((s: any) => {
        if (!isSafeUiPollSettingKey(s.key)) return;
        if (s.key.startsWith('job_checklist:') && !loadedJobIds.has(s.key.slice('job_checklist:'.length))) {
          return;
        }
        settings[s.key] = s.value;
      });

      const activeChecklistKeys = jobsRaw
        .filter((j: any) => j.status !== 'cancel' && j.status !== 'topup')
        .map((j: any) => `job_checklist:${j.id}`);
      if (activeChecklistKeys.length > 0) {
        const checklistRows = await prisma.setting.findMany({
          where: { key: { in: activeChecklistKeys } },
        });
        checklistRows.forEach((s: any) => {
          if (!isSafeUiPollSettingKey(s.key)) return;
          if (!loadedJobIds.has(s.key.slice('job_checklist:'.length))) return;
          settings[s.key] = s.value;
        });
      }

      const formattedCustomers = customers.map((c: any) => sanitizeCustomerRecord(c));

      const formattedShopLocations = shopLocations.map((s: any) => ({
        ...s,
        coords: { lat: s.lat, lng: s.lng },
      }));

      const gpsMap = await getRiderGpsTimestampsMap();
      const lifetimeMap = new Map<string, number>();
      for (const e of lifetimeEarnings) {
        lifetimeMap.set(e.riderId, e._sum?.amount || 0);
      }
      const monthMap = new Map<string, number>();
      for (const e of monthEarnings) {
        monthMap.set(e.riderId, e._sum?.amount || 0);
      }
      const countMap = new Map<string, number>();
      for (const e of completedJobsCounts) {
        countMap.set(e.riderId, e._count?.id || 0);
      }

      const formattedRiders = riders.map((r: any) => {
        const lifeSum = lifetimeMap.get(r.id) || 0;
        const monSum = monthMap.get(r.id) || 0;
        const jobCnt = countMap.get(r.id) || 0;
        const gpsUpdatedAt = gpsMap.get(r.id) || null;

        return {
          ...r,
          lifetimeEarnings: lifeSum,
          monthEarnings: monSum,
          completedJobsCount: jobCnt,
          currentLocation:
            r.currentLat && r.currentLng ? { lat: r.currentLat, lng: r.currentLng } : undefined,
          gpsUpdatedAt,
        };
      });

      const maxJobUpdated =
        jobs.length > 0 ? (jobs[0].updatedAt ? new Date(jobs[0].updatedAt).getTime() : 0) : 0;
      const maxCustUpdated = formattedCustomers.reduce((max: number, c: any) => {
        const t = c.updatedAt ? new Date(c.updatedAt).getTime() : 0;
        return t > max ? t : max;
      }, 0);

      const newEtag = computeDeterministicEtag({
        jobsCount: jobs.length,
        maxJobUpdated,
        customersCount: formattedCustomers.length,
        maxCustomerUpdated: maxCustUpdated,
        openShiftsCount: openShifts.length,
        settingsHash: computeSettingsFingerprint(settings),
      });

      const payload = {
        customers: formattedCustomers,
        jobs,
        riders: formattedRiders,
        services,
        priceLists,
        shopLocations: formattedShopLocations,
        pois: [],
        settings,
        openShifts,
      };

      dbCache.payload = payload;
      dbCache.lastTime = Date.now();
      dbCache.etag = newEtag;
      seedJobsIntoRevisionCache(jobs);

      return payload;
    })().finally(() => {
      dbCache.inFlightDbLoad = null;
    });

    if (!forceFresh) {
      dbCache.inFlightDbLoad = loadDbPromise;
    }

    const basePayload = await loadDbPromise;
    const scopedPayload = filterPayloadForUser(basePayload, user);
    const scopedEtag = dbCache.etag
      ? userScopeSuffix
        ? dbCache.etag.replace(/"$/, `${userScopeSuffix}"`)
        : dbCache.etag
      : `W/"v${dbCache.version}-${Date.now()}"`;

    if (ifNoneMatch && ifNoneMatch === scopedEtag) {
      return new Response(null, {
        status: 304,
        headers: {
          'ETag': scopedEtag,
          'Cache-Control': 'no-cache, must-revalidate',
        },
      });
    }

    return NextResponse.json(scopedPayload, {
      headers: {
        'ETag': scopedEtag,
        'X-Cache': 'MISS',
        'Cache-Control': 'no-cache, must-revalidate',
      },
    });
  } catch (error) {
    console.error('Failed to read from Prisma:', error);
    return NextResponse.json(
      {
        error: 'Database connection failed',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
