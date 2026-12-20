import crypto from 'crypto';
import { Client } from 'pg';
import { prisma } from '@/lib/prisma';
import { dbCache, invalidateDbCache, primeJobCache, primeCustomerCache, patchSettingsInCache, sanitizeCustomerRecord, getOrFetchJobById } from '@/lib/db-cache';

export interface RealtimeOrderEvent {
  eventId: string;
  type: 'job.created' | 'job.updated' | 'customer.updated' | 'shift.updated' | 'social.updated' | 'setting.updated';
  jobId?: string;
  customerId?: string;
  settingKey?: string;
  customer?: any;
  revision: number; // epoch ms of updatedAt
  updatedAt: string; // ISO string
  branchId?: string | null;
  brand?: string | null;
  status?: string | null;
  subStatus?: string | null;
  isPaid?: boolean;
  isShopPaid?: boolean;
  riderId?: string | null;
  pickupRiderId?: string | null;
  deliveryRiderId?: string | null;
  previousRiderIds?: string[];
  action?: string;
  changedFields?: string[];
  actorId?: string | null;
  actorName?: string | null;
  socialPayload?: {
    kind: 'message' | 'read' | 'read_all';
    conversation?: any;
    message?: any;
    conversationId?: string;
    readConversationIds?: string[];
    readById?: string | null;
    readByName?: string | null;
    readAt?: string;
    channel?: string;
    version?: string;
    refreshRequired?: boolean;
    timing?: {
      webhookReceivedAtMs?: number;
      dbSavedAtMs: number;
    };
  };
  instanceId: string;
}

type EventSubscriber = (event: RealtimeOrderEvent) => void;

interface RealtimeBusState {
  instanceId: string;
  subscribers: Set<EventSubscriber>;
  recentEvents: RealtimeOrderEvent[];
  seenEventKeys: Map<string, number>;
  pgClient: Client | null;
  isConnectingPg: boolean;
  pgConnected: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  keepaliveTimer: ReturnType<typeof setInterval> | null;
  watermarkTimer: ReturnType<typeof setInterval> | null;
  lastWatermarkMs: number;
}

const PG_CHANNEL = 'tls_realtime_events';
const MAX_RECENT_EVENTS = 500;

const globalForRealtime = globalThis as unknown as {
  __tlsRealtimeBus?: RealtimeBusState;
};

const bus: RealtimeBusState = globalForRealtime.__tlsRealtimeBus || {
  instanceId: crypto.randomUUID().slice(0, 8),
  subscribers: new Set(),
  recentEvents: [],
  seenEventKeys: new Map(),
  pgClient: null,
  isConnectingPg: false,
  pgConnected: false,
  reconnectTimer: null,
  keepaliveTimer: null,
  watermarkTimer: null,
  lastWatermarkMs: Date.now() - 5000,
};

globalForRealtime.__tlsRealtimeBus = bus;

function recordAndDispatchLocal(event: RealtimeOrderEvent, fromRemoteInstance: boolean) {
  const dedupKey =
    event.type === 'setting.updated'
      ? `setting:${event.settingKey || ''}:${event.revision}`
      : event.jobId
      ? `job:${event.jobId}:${event.revision}`
      : `${event.type}:${event.customerId || ''}:${event.revision}`;

  const now = Date.now();
  if (bus.seenEventKeys.has(dedupKey)) {
    return;
  }
  bus.seenEventKeys.set(dedupKey, now);

  if (bus.seenEventKeys.size > 1000) {
    const cutoff = now - 120000;
    for (const [k, ts] of bus.seenEventKeys.entries()) {
      if (ts < cutoff) bus.seenEventKeys.delete(k);
    }
  }

  if (
    (event.type === 'job.created' || event.type === 'job.updated' || event.type === 'customer.updated') &&
    event.revision > bus.lastWatermarkMs
  ) {
    bus.lastWatermarkMs = event.revision;
  }

  // If received from another Cloud Run instance via PG LISTEN/NOTIFY,
  // evict stale single-job micro-cache entry (or social RAM cache for social.updated events)
  if (fromRemoteInstance) {
    if (event.type === 'social.updated') {
      import('@/lib/social-inbox-internal')
        .then((m) => m.invalidateSocialStoreCache())
        .catch(() => {});
    } else if (event.type === 'setting.updated') {
      if (event.settingKey) {
        const key = event.settingKey;
        prisma.setting
          .findUnique({ where: { key }, select: { value: true } })
          .then((row) => {
            if (row && typeof row.value === 'string') {
              patchSettingsInCache({ [key]: row.value });
            } else {
              invalidateDbCache('master');
            }
          })
          .catch(() => {
            invalidateDbCache('master');
          });
      } else {
        invalidateDbCache('master');
      }
    } else if (event.jobId) {
      const existingMicro = dbCache.jobRevisionCache.get(event.jobId);
      if (existingMicro && existingMicro.revision < event.revision) {
        dbCache.jobRevisionCache.delete(event.jobId);
      }
      getOrFetchJobById(event.jobId, event.revision).catch(() => {});
    } else if (event.type === 'customer.updated') {
      if (event.customer && event.customer.id) {
        primeCustomerCache(event.customer);
      } else {
        invalidateDbCache('customers');
      }
    } else {
      dbCache.lastTime = 0;
      dbCache.etag = null;
    }
  }

  bus.recentEvents.push(event);
  if (bus.recentEvents.length > MAX_RECENT_EVENTS) {
    bus.recentEvents.splice(0, bus.recentEvents.length - MAX_RECENT_EVENTS);
  }

  for (const sub of bus.subscribers) {
    try {
      sub(event);
    } catch (err) {
      console.error('[RealtimeBus] Subscriber error:', err);
    }
  }
}

function getPgClientConfig() {
  const connStr = process.env.DIRECT_URL || process.env.DATABASE_URL || '';
  const isLocalOrSocket =
    connStr.includes('localhost') ||
    connStr.includes('127.0.0.1') ||
    connStr.includes('/cloudsql/');
  return {
    connectionString: connStr,
    ssl: isLocalOrSocket ? false : { rejectUnauthorized: false },
    keepAlive: true,
    connectionTimeoutMillis: 10000,
  };
}

let pgConnectPromise: Promise<void> | null = null;

export async function ensurePgListenerStarted(): Promise<void> {
  if (bus.pgConnected) return;
  if (pgConnectPromise) return pgConnectPromise;
  const connStr = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!connStr) return;

  bus.isConnectingPg = true;
  pgConnectPromise = (async () => {
    try {
      const client = new Client(getPgClientConfig());

      client.on('notification', (msg) => {
        if (msg.channel !== PG_CHANNEL || !msg.payload) return;
        try {
          const parsed = JSON.parse(msg.payload) as RealtimeOrderEvent;
          if (!parsed || !parsed.revision) return;
          const isRemote = parsed.instanceId !== bus.instanceId;
          recordAndDispatchLocal(parsed, isRemote);
        } catch (err) {
          console.warn('[RealtimeBus] Failed to parse PG notification payload:', err);
        }
      });

      client.on('error', (err) => {
        console.warn('[RealtimeBus] PG listener connection error, scheduling reconnect:', err.message);
        cleanupPgClient();
        schedulePgReconnect(2000);
      });

      client.on('end', () => {
        cleanupPgClient();
        if (bus.subscribers.size > 0) {
          schedulePgReconnect(2000);
        }
      });

      await client.connect();
      await client.query(`LISTEN ${PG_CHANNEL}`);

      bus.pgClient = client;
      bus.pgConnected = true;
      bus.isConnectingPg = false;

      if (bus.keepaliveTimer) clearInterval(bus.keepaliveTimer);
      bus.keepaliveTimer = setInterval(() => {
        if (bus.pgClient && bus.pgConnected) {
          bus.pgClient.query('SELECT 1').catch(() => {
            cleanupPgClient();
            schedulePgReconnect(1500);
          });
        }
      }, 25000);

      ensureWatermarkLoop();
    } catch (err: any) {
      bus.isConnectingPg = false;
      cleanupPgClient();
      console.warn('[RealtimeBus] Initial PG LISTEN failed, using DB watermark fallback & retrying:', err?.message);
      ensureWatermarkLoop();
      schedulePgReconnect(3000);
    } finally {
      pgConnectPromise = null;
    }
  })();

  return pgConnectPromise;
}

function cleanupPgClient() {
  bus.pgConnected = false;
  bus.isConnectingPg = false;
  if (bus.keepaliveTimer) {
    clearInterval(bus.keepaliveTimer);
    bus.keepaliveTimer = null;
  }
  const c = bus.pgClient;
  bus.pgClient = null;
  if (c) {
    c.removeAllListeners();
    c.end().catch(() => {});
  }
}

function schedulePgReconnect(delayMs: number) {
  if (bus.reconnectTimer) return;
  bus.reconnectTimer = setTimeout(() => {
    bus.reconnectTimer = null;
    if (bus.subscribers.size > 0) {
      ensurePgListenerStarted().catch(() => {});
    }
  }, delayMs);
}

let isPollingWatermark = false;
let lastWatermarkPollAt = 0;
let lastKnownSocialVersion = '';

function ensureWatermarkLoop() {
  if (bus.watermarkTimer) return;
  bus.watermarkTimer = setInterval(async () => {
    if (bus.subscribers.size === 0 || isPollingWatermark) return;
    isPollingWatermark = true;
    try {
      // 1. Check 20-byte Social Inbox version stamp every 2s so multi-instance Cloud Run webhooks
      //    (WhatsApp Cloud API / LINE OA) trigger an instant SSE push across all instances in <=2s!
      const socialVerRow = await prisma.setting.findUnique({
        where: { key: 'TLS_SOCIAL_VERSION_V1' },
        select: { value: true },
      });
      const currentSocialVer = socialVerRow?.value?.trim() || '';
      if (currentSocialVer && currentSocialVer !== lastKnownSocialVersion) {
        const hadPrev = Boolean(lastKnownSocialVersion);
        lastKnownSocialVersion = currentSocialVer;
        if (hadPrev) {
          const nowMs = Date.now();
          const socialEv: RealtimeOrderEvent = {
            eventId: `wm-social-${currentSocialVer}`,
            type: 'social.updated',
            jobId: `__SOCIAL_WM_${currentSocialVer}`,
            revision: nowMs,
            updatedAt: new Date(nowMs).toISOString(),
            socialPayload: {
              kind: 'message',
              version: currentSocialVer,
            },
            instanceId: bus.instanceId,
          };
          recordAndDispatchLocal(socialEv, true);
        }
      }

      // 2. Reconcile Job watermark
      const minInterval = bus.pgConnected ? 6000 : 2500;
      if (Date.now() - lastWatermarkPollAt < minInterval) return;
      lastWatermarkPollAt = Date.now();

      const sinceDate = new Date(bus.lastWatermarkMs);
      const recentJobs = await prisma.job.findMany({
        where: {
          updatedAt: { gt: sinceDate },
        },
        orderBy: { updatedAt: 'asc' },
        take: 30,
        select: {
          id: true,
          updatedAt: true,
          branchId: true,
          brand: true,
          status: true,
          subStatus: true,
          isPaid: true,
          isShopPaid: true,
          riderId: true,
          pickupRiderId: true,
          deliveryRiderId: true,
        },
      });

      for (const j of recentJobs) {
        const rev = j.updatedAt.getTime();
        if (rev > bus.lastWatermarkMs) {
          bus.lastWatermarkMs = rev;
        }
        const ev: RealtimeOrderEvent = {
          eventId: `wm-${j.id}-${rev}`,
          type: 'job.updated',
          jobId: j.id,
          revision: rev,
          updatedAt: j.updatedAt.toISOString(),
          branchId: j.branchId,
          brand: j.brand,
          status: j.status,
          subStatus: j.subStatus,
          isPaid: j.isPaid,
          isShopPaid: j.isShopPaid,
          riderId: j.riderId,
          pickupRiderId: j.pickupRiderId,
          deliveryRiderId: j.deliveryRiderId,
          action: 'watermark_sync',
          instanceId: bus.instanceId,
        };
        recordAndDispatchLocal(ev, true);
      }

      // 3. Reconcile Customer watermark (catches cross-instance customer creates/edits if PG NOTIFY ever drops)
      const recentCustomers = await prisma.customer.findMany({
        where: {
          updatedAt: { gt: sinceDate },
        },
        orderBy: { updatedAt: 'asc' },
        take: 20,
        include: {
          addresses: {
            orderBy: { isPrimary: 'desc' },
          },
        },
      });
      for (const cust of recentCustomers) {
        const rev = cust.updatedAt.getTime();
        if (rev > bus.lastWatermarkMs) {
          bus.lastWatermarkMs = rev;
        }
        const sanitized = sanitizeCustomerRecord(cust);
        const custEv: RealtimeOrderEvent = {
          eventId: `wm-cust-${cust.id}-${rev}`,
          type: 'customer.updated',
          customerId: cust.id,
          customer: sanitized,
          revision: rev,
          updatedAt: cust.updatedAt.toISOString(),
          branchId: cust.branchId,
          brand: cust.brand,
          action: 'watermark_sync',
          instanceId: bus.instanceId,
        };
        recordAndDispatchLocal(custEv, true);
      }
    } catch {
      // Ignore transient query errors
    } finally {
      isPollingWatermark = false;
    }
  }, 2000);
}

/**
 * Subscribe to cross-instance order events on this server instance.
 */
export function subscribeToOrderEvents(listener: EventSubscriber): () => void {
  bus.subscribers.add(listener);
  ensurePgListenerStarted().catch(() => {});
  ensureWatermarkLoop();
  return () => {
    bus.subscribers.delete(listener);
  };
}

/**
 * Retrieve buffered events strictly newer than `sinceRevisionMs` for fast SSE reconnect catch-up.
 */
export function getBufferedOrderEventsSince(sinceRevisionMs: number): RealtimeOrderEvent[] {
  if (!sinceRevisionMs || sinceRevisionMs <= 0) return [];
  return bus.recentEvents.filter((e) => e.revision > sinceRevisionMs);
}

/**
 * Publish an order change event strictly AFTER the database commit has succeeded.
 * Automatically updates local revision micro-cache and broadcasts across all Cloud Run instances via PostgreSQL NOTIFY.
 */
export async function publishOrderEvent(params: {
  type?: 'job.created' | 'job.updated' | 'customer.updated' | 'shift.updated' | 'social.updated' | 'setting.updated';
  job?: any;
  jobId?: string;
  customerId?: string;
  settingKey?: string;
  updatedAt?: Date | string | number;
  branchId?: string | null;
  brand?: string | null;
  status?: string | null;
  subStatus?: string | null;
  isPaid?: boolean;
  isShopPaid?: boolean;
  riderId?: string | null;
  pickupRiderId?: string | null;
  deliveryRiderId?: string | null;
  previousRiderIds?: string[];
  action?: string;
  changedFields?: string[];
  actorId?: string | null;
  actorName?: string | null;
  customer?: any;
  socialPayload?: RealtimeOrderEvent['socialPayload'];
}) {
  try {
    const rawJob = params.job;
    if (rawJob && rawJob.id) {
      primeJobCache(rawJob);
    } else if (params.type === 'customer.updated') {
      if (params.customer && params.customer.id) {
        primeCustomerCache(params.customer);
      } else {
        invalidateDbCache('customers');
      }
    } else if (params.type === 'social.updated') {
      // Social inbox updates do not affect jobs/customers caches
    } else if (params.type === 'setting.updated') {
      // Setting cache is already patched locally by the caller
    } else {
      invalidateDbCache('jobs');
    }

    const jobId = params.jobId || rawJob?.id;
    const rawUpdated = params.updatedAt || rawJob?.updatedAt || new Date();
    const updatedDate = rawUpdated instanceof Date ? rawUpdated : new Date(rawUpdated);
    const revision = !isNaN(updatedDate.getTime()) ? updatedDate.getTime() : Date.now();

    const sanitizedCustomerForEvent =
      params.type === 'customer.updated' && params.customer && params.customer.id
        ? sanitizeCustomerRecord(params.customer)
        : undefined;

    const event: RealtimeOrderEvent = {
      eventId: `${params.settingKey || jobId || params.customerId || 'evt'}-${revision}`,
      type: params.type || 'job.updated',
      jobId,
      customerId: params.customerId || rawJob?.customerId || sanitizedCustomerForEvent?.id || undefined,
      ...(params.settingKey ? { settingKey: params.settingKey } : {}),
      ...(sanitizedCustomerForEvent ? { customer: sanitizedCustomerForEvent } : {}),
      revision,
      updatedAt: new Date(revision).toISOString(),
      branchId: params.branchId !== undefined ? params.branchId : (rawJob?.branchId ?? sanitizedCustomerForEvent?.branchId ?? null),
      brand: params.brand !== undefined ? params.brand : (rawJob?.brand ?? sanitizedCustomerForEvent?.brand ?? null),
      status: params.status !== undefined ? params.status : rawJob?.status ?? null,
      subStatus: params.subStatus !== undefined ? params.subStatus : rawJob?.subStatus ?? null,
      isPaid: params.isPaid !== undefined ? params.isPaid : rawJob?.isPaid,
      isShopPaid: params.isShopPaid !== undefined ? params.isShopPaid : rawJob?.isShopPaid,
      riderId: params.riderId !== undefined ? params.riderId : rawJob?.riderId ?? null,
      pickupRiderId:
        params.pickupRiderId !== undefined ? params.pickupRiderId : rawJob?.pickupRiderId ?? null,
      deliveryRiderId:
        params.deliveryRiderId !== undefined
          ? params.deliveryRiderId
          : rawJob?.deliveryRiderId ?? null,
      previousRiderIds: params.previousRiderIds,
      action: params.action || 'update',
      changedFields: params.changedFields,
      actorId: params.actorId || null,
      actorName: params.actorName || null,
      ...(params.socialPayload ? { socialPayload: params.socialPayload } : {}),
      instanceId: bus.instanceId,
    };

    // 1. Dispatch full event immediately to local SSE clients on this instance (0ms synchronous)
    recordAndDispatchLocal(event, false);

    // 2. Broadcast to all other instances via PostgreSQL NOTIFY (hard limit: 8,000 UTF-8 bytes)
    const PG_NOTIFY_SAFE_MAX_BYTES = 7500;
    let pgPayloadStr = JSON.stringify(event);
    let pgByteLength = Buffer.byteLength(pgPayloadStr, 'utf8');

    if (pgByteLength > PG_NOTIFY_SAFE_MAX_BYTES) {
      const compactEvent: RealtimeOrderEvent = params.socialPayload
        ? {
            ...event,
            socialPayload: {
              kind: params.socialPayload.kind,
              version: params.socialPayload.version,
              channel:
                params.socialPayload.channel ||
                params.socialPayload.conversation?.channel ||
                params.socialPayload.message?.channel,
              conversationId:
                params.socialPayload.conversationId ||
                params.socialPayload.conversation?.id ||
                params.socialPayload.message?.conversationId,
              refreshRequired: true,
              timing: params.socialPayload.timing,
            },
          }
        : {
            eventId: event.eventId,
            type: event.type,
            jobId: event.jobId,
            customerId: event.customerId,
            settingKey: event.settingKey,
            revision: event.revision,
            updatedAt: event.updatedAt,
            action: event.action,
            instanceId: event.instanceId,
          };
      pgPayloadStr = JSON.stringify(compactEvent);
      pgByteLength = Buffer.byteLength(pgPayloadStr, 'utf8');
    }

    const logPgNotifyFailure = (source: string, err: any) => {
      console.error('[RealtimeBus] pg_notify failed:', {
        source,
        eventId: event.eventId,
        type: event.type,
        byteLength: pgByteLength,
        code: err?.code || undefined,
        reason: String(err?.message || 'unknown_error').slice(0, 160),
      });
    };

    if (bus.pgClient && bus.pgConnected) {
      bus.pgClient.query('SELECT pg_notify($1, $2)', [PG_CHANNEL, pgPayloadStr]).catch((pgErr) => {
        logPgNotifyFailure('pgClient', pgErr);
        prisma.$executeRaw`SELECT pg_notify(${PG_CHANNEL}, ${pgPayloadStr})`.catch((fallbackErr) => {
          logPgNotifyFailure('prismaFallback', fallbackErr);
        });
      });
    } else {
      prisma.$executeRaw`SELECT pg_notify(${PG_CHANNEL}, ${pgPayloadStr})`.catch((err) => {
        logPgNotifyFailure('prismaDirect', err);
      });
    }
  } catch (err: any) {
    console.error('[RealtimeBus] Failed to publish order event:', {
      type: params.type || 'job.updated',
      jobId: params.jobId || undefined,
      reason: String(err?.message || 'unknown_error').slice(0, 160),
    });
  }
}

export function getRealtimeBusStatus() {
  return {
    instanceId: bus.instanceId,
    pgConnected: bus.pgConnected,
    subscriberCount: bus.subscribers.size,
    bufferedEventsCount: bus.recentEvents.length,
    lastWatermarkMs: bus.lastWatermarkMs,
  };
}
