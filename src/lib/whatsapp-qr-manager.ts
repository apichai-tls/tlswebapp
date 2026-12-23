import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { gzipSync, gunzipSync } from 'zlib';
import { Client as PgClient } from 'pg';
import QRCode from 'qrcode';
import pino from 'pino';
import { prisma } from '@/lib/prisma';
import { uploadBufferToGcs, downloadBufferFromGcs } from '@/lib/gcs';
import {
  isLiveMessagingDisabled,
  getLiveMessagingDisabledReason,
} from '@/lib/messaging-env-guard';
import { formatDisplayPhone, formatPhoneForWhatsApp } from '@/lib/social-helpers';
import {
  extractWhatsAppLidDigits,
  isWhatsAppBsuid,
  isWhatsAppLidId,
  normalizeWhatsAppLidContactId,
  resolveWhatsAppCloudCredentials,
} from '@/lib/whatsapp-cloud-api';
import { SocialMessageAttachment } from '@/types/social-inbox';

export interface WhatsAppQrState {
  status: 'disconnected' | 'connecting' | 'qr_ready' | 'connected';
  qrDataUrl: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  updatedAt: string;
}

interface SocketLeaseRecord {
  instanceId: string;
  updatedAtMs: number;
  phone: string | null;
}

interface GlobalWhatsAppSingleton {
  instanceId: string;
  sock: any | null;
  state: WhatsAppQrState;
  startingPromise: Promise<WhatsAppQrState> | null;
  sentMessageIds: Set<string>;
  sentMessagesById: Map<string, { message: any; savedAtMs: number }>;
  recentSentDirty: boolean;
  recentSentHydrated: boolean;
  lastInboundKeys: Map<string, any>;
  lidToPhoneMap: Map<string, string>;
  lidToExternalIdMap: Map<string, string>;
  externalIdToLidMap: Map<string, string>;
  lidExtMapSaveTimer: ReturnType<typeof setTimeout> | null;
  backfilledChatJids: Map<string, number>;
  connectedAtMs: number;
  autoStartChecked: boolean;
  replacedByAnotherInstance: boolean;
  resolvedAuthDir: string | null;
  backupTimer: ReturnType<typeof setTimeout> | null;
  backupScheduledForMs: number;
  backupInFlight: Promise<void> | null;
  backupPendingAgain: boolean;
  isShuttingDown: boolean;
  leaseHeartbeatTimer: ReturnType<typeof setInterval> | null;
  watchdogTimer: ReturnType<typeof setInterval> | null;
  sigtermRegistered: boolean;
  relayPgClient: PgClient | null;
  relayKeepaliveTimer: ReturnType<typeof setInterval> | null;
  relayConnectingPromise: Promise<void> | null;
  pendingRelayWaiters: Map<string, (res: WhatsAppQrSendResult) => void>;
  cachedLease: (SocketLeaseRecord & { checkedAtMs: number }) | null;
  cachedWaVersion: [number, number, number] | null;
  cachedWaVersionAtMs: number;
  consecutiveCloseFailures: number;
  onWhatsAppCache: Map<string, { exists: boolean; checkedAtMs: number }>;
  retryReceiptTracker: Map<
    string,
    {
      count: number;
      msgIds: Set<string>;
      firstAtMs: number;
      lastAtMs: number;
      alertedMsgIds: Set<string>;
      maxAlertedCount: number;
    }
  >;
  warnedExternalMsgIds: Set<string>;
  cachedCredsMeta: {
    hasCreds: boolean;
    connectedPhone: string | null;
    connectedName: string | null;
    checkedAt: number;
  } | null;
}

const DB_AUTH_BACKUP_KEY = 'whatsapp_baileys_auth_backup';
const AUTH_BACKUP_GZIP_PREFIX = 'gz:';

function encodeAuthBackupPayload(filesMap: Record<string, string>): string {
  const jsonBuf = Buffer.from(JSON.stringify(filesMap), 'utf8');
  return AUTH_BACKUP_GZIP_PREFIX + gzipSync(jsonBuf).toString('base64');
}

function decodeAuthBackupPayload(raw: string): Record<string, string> | null {
  try {
    if (raw.startsWith(AUTH_BACKUP_GZIP_PREFIX)) {
      const gzBuf = Buffer.from(raw.slice(AUTH_BACKUP_GZIP_PREFIX.length), 'base64');
      const jsonStr = gunzipSync(gzBuf).toString('utf8');
      return JSON.parse(jsonStr) as Record<string, string>;
    }
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return null;
  }
}
const DB_RECENT_SENT_MSGS_KEY = 'whatsapp_qr_recent_sent_msgs';
const DB_SOCKET_LEASE_KEY = 'whatsapp_qr_socket_lease';
const DB_PENDING_QR_KEY = 'whatsapp_qr_pending_qr';
const DB_LID_EXT_MAP_KEY = 'whatsapp_qr_lid_ext_map';
const LID_TO_PHONE_CACHE_MAX = 10_000;
const DB_LID_EXT_MAP_MAX_ITEMS = 1_500;
const PG_QR_RELAY_CHANNEL = 'tls_wa_qr_relay';
const SOCKET_LEASE_TTL_MS = 65_000;
const PENDING_QR_TTL_MS = 65_000;
const WA_VERSION_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const SENT_MESSAGE_CACHE_MAX = 1000;
const SENT_MESSAGE_ID_DEDUP_MAX = 2000;
const DB_RECENT_SENT_MAX_ITEMS = 120;
const DB_RECENT_SENT_MAX_ENTRY_BYTES = 8 * 1024;
const DB_RECENT_SENT_MAX_TOTAL_BYTES = 150 * 1024;
const DB_RECENT_SENT_TTL_MS = 24 * 60 * 60 * 1000;

const globalForWa = globalThis as unknown as {
  __tlsWhatsAppQrSingleton?: GlobalWhatsAppSingleton;
};

function getSingleton(): GlobalWhatsAppSingleton {
  if (!globalForWa.__tlsWhatsAppQrSingleton) {
    globalForWa.__tlsWhatsAppQrSingleton = {
      instanceId: crypto.randomUUID(),
      sock: null,
      state: {
        status: 'disconnected',
        qrDataUrl: null,
        connectedPhone: null,
        connectedName: null,
        lastError: null,
        updatedAt: new Date().toISOString(),
      },
      startingPromise: null,
      sentMessageIds: new Set<string>(),
      sentMessagesById: new Map<string, { message: any; savedAtMs: number }>(),
      recentSentDirty: false,
      recentSentHydrated: false,
      lastInboundKeys: new Map<string, any>(),
      lidToPhoneMap: new Map<string, string>(),
      lidToExternalIdMap: new Map<string, string>(),
      externalIdToLidMap: new Map<string, string>(),
      lidExtMapSaveTimer: null,
      backfilledChatJids: new Map<string, number>(),
      connectedAtMs: 0,
      autoStartChecked: false,
      replacedByAnotherInstance: false,
      resolvedAuthDir: null,
      backupTimer: null,
      backupScheduledForMs: 0,
      backupInFlight: null,
      backupPendingAgain: false,
      isShuttingDown: false,
      leaseHeartbeatTimer: null,
      watchdogTimer: null,
      sigtermRegistered: false,
      relayPgClient: null,
      relayKeepaliveTimer: null,
      relayConnectingPromise: null,
      pendingRelayWaiters: new Map(),
      cachedLease: null,
      cachedWaVersion: null,
      cachedWaVersionAtMs: 0,
      consecutiveCloseFailures: 0,
      onWhatsAppCache: new Map(),
      retryReceiptTracker: new Map(),
      warnedExternalMsgIds: new Set<string>(),
      cachedCredsMeta: null,
    };
  }
  const inst = globalForWa.__tlsWhatsAppQrSingleton;
  if (!inst.instanceId) inst.instanceId = crypto.randomUUID();
  if (!inst.sentMessagesById) inst.sentMessagesById = new Map();
  if (inst.recentSentDirty === undefined) inst.recentSentDirty = false;
  if (inst.recentSentHydrated === undefined) inst.recentSentHydrated = false;
  if (!inst.lidToPhoneMap) inst.lidToPhoneMap = new Map<string, string>();
  if (!inst.lidToExternalIdMap) inst.lidToExternalIdMap = new Map<string, string>();
  if (!inst.externalIdToLidMap) inst.externalIdToLidMap = new Map<string, string>();
  if (inst.lidExtMapSaveTimer === undefined) inst.lidExtMapSaveTimer = null;
  if (!inst.backfilledChatJids) inst.backfilledChatJids = new Map<string, number>();
  if (!inst.pendingRelayWaiters) inst.pendingRelayWaiters = new Map();
  if (!inst.onWhatsAppCache) inst.onWhatsAppCache = new Map();
  if (!inst.retryReceiptTracker) inst.retryReceiptTracker = new Map();
  if (!inst.warnedExternalMsgIds) inst.warnedExternalMsgIds = new Set<string>();
  if (inst.backupScheduledForMs === undefined) inst.backupScheduledForMs = 0;
  if (inst.backupInFlight === undefined) inst.backupInFlight = null;
  if (inst.backupPendingAgain === undefined) inst.backupPendingAgain = false;
  if (inst.isShuttingDown === undefined) inst.isShuttingDown = false;
  if (inst.sigtermRegistered === undefined) inst.sigtermRegistered = false;
  if (inst.cachedWaVersionAtMs === undefined) inst.cachedWaVersionAtMs = 0;
  if (inst.consecutiveCloseFailures === undefined) inst.consecutiveCloseFailures = 0;
  return inst;
}

async function writePendingQrToDb(qrDataUrl: string): Promise<void> {
  const s = getSingleton();
  const payload = JSON.stringify({
    qrDataUrl,
    updatedAtMs: Date.now(),
    instanceId: s.instanceId,
  });
  await prisma.setting.upsert({
    where: { key: DB_PENDING_QR_KEY },
    update: { value: payload },
    create: { key: DB_PENDING_QR_KEY, value: payload },
  });
}

async function clearPendingQrInDb(): Promise<void> {
  await prisma.setting.deleteMany({ where: { key: DB_PENDING_QR_KEY } }).catch(() => {});
}

async function readPendingQrFromDb(): Promise<{ qrDataUrl: string; updatedAtMs: number } | null> {
  try {
    const row = await prisma.setting.findUnique({ where: { key: DB_PENDING_QR_KEY } });
    if (!row?.value) return null;
    const parsed = JSON.parse(row.value);
    if (!parsed?.qrDataUrl || !parsed?.updatedAtMs) return null;
    if (Date.now() - Number(parsed.updatedAtMs) >= PENDING_QR_TTL_MS) return null;
    return {
      qrDataUrl: String(parsed.qrDataUrl),
      updatedAtMs: Number(parsed.updatedAtMs),
    };
  } catch {
    return null;
  }
}

async function readSocketLeaseFromDb(maxAgeMs = 8000): Promise<SocketLeaseRecord | null> {
  const s = getSingleton();
  if (s.cachedLease && maxAgeMs > 0 && Date.now() - s.cachedLease.checkedAtMs < maxAgeMs) {
    return s.cachedLease;
  }
  try {
    const row = await prisma.setting.findUnique({ where: { key: DB_SOCKET_LEASE_KEY } });
    if (!row?.value) {
      s.cachedLease = null;
      return null;
    }
    const parsed = JSON.parse(row.value) as Partial<SocketLeaseRecord>;
    const lease: SocketLeaseRecord = {
      instanceId: String(parsed?.instanceId || ''),
      updatedAtMs: Number(parsed?.updatedAtMs) || 0,
      phone: parsed?.phone ? String(parsed.phone) : null,
    };
    s.cachedLease = { ...lease, checkedAtMs: Date.now() };
    return lease;
  } catch {
    return null;
  }
}

async function writeSocketLeaseToDb(phone: string | null): Promise<void> {
  const s = getSingleton();
  const nowMs = Date.now();
  const payload: SocketLeaseRecord = {
    instanceId: s.instanceId,
    updatedAtMs: nowMs,
    phone,
  };
  s.cachedLease = { ...payload, checkedAtMs: nowMs };
  try {
    await prisma.setting.upsert({
      where: { key: DB_SOCKET_LEASE_KEY },
      update: { value: JSON.stringify(payload) },
      create: { key: DB_SOCKET_LEASE_KEY, value: JSON.stringify(payload) },
    });
  } catch {}
}

async function releaseSocketLeaseInDb(): Promise<void> {
  const s = getSingleton();
  try {
    const existing = await readSocketLeaseFromDb(0);
    if (existing && existing.instanceId === s.instanceId) {
      const cleared: SocketLeaseRecord = { instanceId: s.instanceId, updatedAtMs: 0, phone: null };
      s.cachedLease = { ...cleared, checkedAtMs: Date.now() };
      await prisma.setting.upsert({
        where: { key: DB_SOCKET_LEASE_KEY },
        update: { value: JSON.stringify(cleared) },
        create: { key: DB_SOCKET_LEASE_KEY, value: JSON.stringify(cleared) },
      });
    }
  } catch {}
}

function isAnotherInstanceActivelyHoldingLease(lease: SocketLeaseRecord | null): boolean {
  if (!lease || !lease.instanceId || lease.updatedAtMs <= 0) return false;
  const s = getSingleton();
  if (lease.instanceId === s.instanceId) return false;
  return Date.now() - lease.updatedAtMs < SOCKET_LEASE_TTL_MS;
}

function stopLeaseHeartbeat(): void {
  const s = getSingleton();
  if (s.leaseHeartbeatTimer) {
    clearInterval(s.leaseHeartbeatTimer);
    s.leaseHeartbeatTimer = null;
  }
}

function startLeaseHeartbeat(): void {
  const s = getSingleton();
  stopLeaseHeartbeat();
  const t = setInterval(() => {
    if (s.sock && s.state.status === 'connected' && !isLiveMessagingDisabled()) {
      void writeSocketLeaseToDb(s.state.connectedPhone);
    } else {
      stopLeaseHeartbeat();
    }
  }, 25_000);
  (t as any)?.unref?.();
  s.leaseHeartbeatTimer = t;
}

function cancelPendingBackupTimer(): void {
  const s = getSingleton();
  if (s.backupTimer) {
    clearTimeout(s.backupTimer);
    s.backupTimer = null;
  }
  s.backupScheduledForMs = 0;
}

function ensureSigtermHandoffRegistered(): void {
  if (isLiveMessagingDisabled()) return;
  if (typeof process === 'undefined' || typeof process.once !== 'function') return;
  const s = getSingleton();
  if (s.sigtermRegistered) return;
  s.sigtermRegistered = true;

  const runGracefulShutdown = async (): Promise<void> => {
    if (s.isShuttingDown) return;
    s.isShuttingDown = true;
    try {
      stopLeaseHeartbeat();
      if (s.watchdogTimer) {
        clearInterval(s.watchdogTimer);
        s.watchdogTimer = null;
      }
      cancelPendingBackupTimer();
      if (s.sock && s.state.status === 'connected') {
        try {
          s.sock?.end?.(undefined);
        } catch {}
        s.sock = null;
        // Allow any in-flight useMultiFileAuthState file mutex writes to flush to disk
        await new Promise<void>((r) => setTimeout(r, 150));
        const authDir = s.resolvedAuthDir || (await resolveWritableAuthDir().catch(() => null));
        if (authDir) {
          await Promise.race([
            backupAuthDirToDbNow(authDir),
            new Promise<void>((resolve) => setTimeout(resolve, 8000)),
          ]);
        }
      } else if (s.backupInFlight) {
        await Promise.race([
          s.backupInFlight,
          new Promise<void>((resolve) => setTimeout(resolve, 4000)),
        ]);
      }
      await releaseSocketLeaseInDb();
    } catch {}
  };

  if (process.env.NEXT_MANUAL_SIG_HANDLE) {
    const g = globalThis as unknown as {
      __tlsGracefulShutdownHooks?: Map<string, () => Promise<void>>;
      __tlsGracefulShutdownRegistered?: boolean;
    };
    if (!g.__tlsGracefulShutdownHooks) {
      g.__tlsGracefulShutdownHooks = new Map();
    }
    g.__tlsGracefulShutdownHooks.set('whatsapp-qr', runGracefulShutdown);

    if (!g.__tlsGracefulShutdownRegistered) {
      g.__tlsGracefulShutdownRegistered = true;
      const fallbackExit = (exitCode: number) => {
        void runGracefulShutdown().finally(() => {
          process.exit(exitCode);
        });
      };
      process.once('SIGTERM', () => fallbackExit(143));
      process.once('SIGINT', () => fallbackExit(130));
    }
  } else {
    process.once('SIGTERM', () => {
      void runGracefulShutdown();
    });
  }
}

function ensureQrWatchdogStarted(): void {
  if (isLiveMessagingDisabled()) return;
  ensureSigtermHandoffRegistered();
  const s = getSingleton();
  if (s.watchdogTimer) return;
  const t = setInterval(async () => {
    if (isLiveMessagingDisabled() || s.isShuttingDown) return;
    try {
      if (s.sock && s.state.status === 'connected') {
        await writeSocketLeaseToDb(s.state.connectedPhone);
        // Holder must be listening for relay requests; retry if the initial LISTEN connect failed
        ensureRelayPgListenerStarted().catch(() => {});
        return;
      }
      if (s.startingPromise) return;
      const meta = await readSavedCredsMetadata();
      if (!meta.hasCreds) return;
      const lease = await readSocketLeaseFromDb(0);
      if (isAnotherInstanceActivelyHoldingLease(lease)) {
        s.replacedByAnotherInstance = true;
        cancelPendingBackupTimer();
        return;
      }
      // No active socket holder across any Cloud Run instance — reclaim & reconnect.
      // Only overwrite local auth files from the DB backup when ANOTHER instance held the socket last;
      // otherwise this instance's own disk files are newer than the (up to 45s stale) DB backup.
      const lastHolderWasOther = Boolean(lease?.instanceId && lease.instanceId !== s.instanceId);
      s.replacedByAnotherInstance = false;
      await startWhatsAppQrConnection(false, lastHolderWasOther);
    } catch {}
  }, 30_000);
  (t as any)?.unref?.();
  s.watchdogTimer = t;
}

/**
 * Resolves a writable directory for Baileys multi-file auth state.
 * Tries `<cwd>/storage/whatsapp-auth` first; if the container filesystem
 * denies mkdir (e.g. EACCES in Docker/Cloud Run), falls back to `/tmp/tls-whatsapp-auth`.
 */
async function resolveWritableAuthDir(): Promise<string> {
  const s = getSingleton();
  if (s.resolvedAuthDir) {
    try {
      await fs.promises.mkdir(s.resolvedAuthDir, { recursive: true });
      return s.resolvedAuthDir;
    } catch {
      s.resolvedAuthDir = null;
    }
  }

  const primaryDir = path.resolve(process.cwd(), 'storage', 'whatsapp-auth');
  try {
    await fs.promises.mkdir(primaryDir, { recursive: true });
    s.resolvedAuthDir = primaryDir;
    return primaryDir;
  } catch {
    const tmpFallbackDir = path.join(os.tmpdir(), 'tls-whatsapp-auth');
    await fs.promises.mkdir(tmpFallbackDir, { recursive: true });
    s.resolvedAuthDir = tmpFallbackDir;
    return tmpFallbackDir;
  }
}

function isTrackedAuthFileName(name: string): boolean {
  if (!name || !name.endsWith('.json') || name.includes('/') || name.includes('\\')) {
    return false;
  }
  return (
    name === 'creds.json' ||
    name.startsWith('app-state-sync-') ||
    name.startsWith('session-') ||
    name.startsWith('lid-mapping-') ||
    name.startsWith('pre-key-') ||
    name.startsWith('sender-key-') ||
    name.startsWith('device-list-') ||
    name.startsWith('tctoken-') ||
    name.startsWith('identity-key-') ||
    name.startsWith('message-secret-')
  );
}

function rememberOutboundMessageForRetry(msgId: string, message: any): void {
  if (!msgId || !message) return;
  const s = getSingleton();
  s.sentMessagesById.delete(msgId);
  s.sentMessagesById.set(msgId, { message, savedAtMs: Date.now() });
  while (s.sentMessagesById.size > SENT_MESSAGE_CACHE_MAX) {
    const oldest = s.sentMessagesById.keys().next().value;
    if (oldest !== undefined) s.sentMessagesById.delete(oldest);
    else break;
  }
  s.recentSentDirty = true;
}

function rememberSentBaileysMessage(sent: any): void {
  const id = sent?.key?.id ? String(sent.key.id) : '';
  if (!id) return;
  const s = getSingleton();
  s.sentMessageIds.add(id);
  while (s.sentMessageIds.size > SENT_MESSAGE_ID_DEDUP_MAX) {
    const oldest = s.sentMessageIds.values().next().value;
    if (oldest !== undefined) s.sentMessageIds.delete(oldest);
    else break;
  }
  if (sent?.message) {
    rememberOutboundMessageForRetry(id, sent.message);
  }
}

async function persistRecentSentMessagesToDb(bufferJson?: any): Promise<void> {
  const s = getSingleton();
  if (!s.recentSentDirty) return;
  try {
    let resolvedBufferJson = bufferJson;
    if (!resolvedBufferJson) {
      const baileys: any = await import('@whiskeysockets/baileys');
      resolvedBufferJson = baileys.BufferJSON || baileys.default?.BufferJSON;
    }
    const cutoffMs = Date.now() - DB_RECENT_SENT_TTL_MS;
    const recentEntries = Array.from(s.sentMessagesById.entries())
      .filter(([, entry]) => entry.savedAtMs >= cutoffMs)
      .slice(-DB_RECENT_SENT_MAX_ITEMS);

    // Keep newest messages first within the byte budget, then preserve chronological order
    const serializedItems: string[] = [];
    let totalBytes = 2;
    for (let i = recentEntries.length - 1; i >= 0; i--) {
      const [id, entry] = recentEntries[i];
      const itemJson = JSON.stringify(
        { id, savedAtMs: entry.savedAtMs, message: entry.message },
        resolvedBufferJson?.replacer
      );
      if (itemJson.length > DB_RECENT_SENT_MAX_ENTRY_BYTES) continue;
      const commaByte = serializedItems.length > 0 ? 1 : 0;
      if (totalBytes + commaByte + itemJson.length > DB_RECENT_SENT_MAX_TOTAL_BYTES) break;
      serializedItems.push(itemJson);
      totalBytes += commaByte + itemJson.length;
    }
    serializedItems.reverse();
    const payload = `[${serializedItems.join(',')}]`;

    s.recentSentDirty = false;
    await prisma.setting.upsert({
      where: { key: DB_RECENT_SENT_MSGS_KEY },
      update: { value: payload },
      create: { key: DB_RECENT_SENT_MSGS_KEY, value: payload },
    });
  } catch (err) {
    s.recentSentDirty = true;
    console.warn('[WhatsApp QR Bridge] Failed to persist recent sent messages:', err);
  }
}

async function hydrateRecentSentMessagesFromDb(
  bufferJson?: any,
  forceRefresh = false
): Promise<void> {
  const s = getSingleton();
  if (s.recentSentHydrated && !forceRefresh) return;
  s.recentSentHydrated = true;
  try {
    const row = await prisma.setting.findUnique({ where: { key: DB_RECENT_SENT_MSGS_KEY } });
    if (!row?.value) return;
    let resolvedBufferJson = bufferJson;
    if (!resolvedBufferJson) {
      const baileys: any = await import('@whiskeysockets/baileys');
      resolvedBufferJson = baileys.BufferJSON || baileys.default?.BufferJSON;
    }
    const parsed = JSON.parse(row.value, resolvedBufferJson?.reviver);
    if (!Array.isArray(parsed)) return;
    const cutoffMs = Date.now() - DB_RECENT_SENT_TTL_MS;
    for (const item of parsed) {
      const id = item?.id ? String(item.id) : '';
      const savedAtMs = Number(item?.savedAtMs) || 0;
      if (!id || !item?.message || savedAtMs < cutoffMs) continue;
      if (!s.sentMessagesById.has(id)) {
        s.sentMessagesById.set(id, { message: item.message, savedAtMs });
        while (s.sentMessagesById.size > SENT_MESSAGE_CACHE_MAX) {
          const oldest = s.sentMessagesById.keys().next().value;
          if (oldest !== undefined) s.sentMessagesById.delete(oldest);
          else break;
        }
      }
    }
  } catch (err) {
    console.warn('[WhatsApp QR Bridge] Failed to hydrate recent sent messages:', err);
  }
}

function parseLidReverseValue(raw: string): string {
  try {
    const parsed = JSON.parse(raw);
    const digits = String(parsed || '').replace(/\D/g, '');
    return digits.length >= 7 && digits.length <= 15 ? digits : '';
  } catch {
    const digits = String(raw || '').replace(/\D/g, '');
    return digits.length >= 7 && digits.length <= 15 ? digits : '';
  }
}

function cacheLidToPhoneEntry(lidKey: string, phoneDigits: string): void {
  if (!lidKey || !phoneDigits || phoneDigits.length < 7) return;
  const s = getSingleton();
  s.lidToPhoneMap.set(lidKey, phoneDigits);
  while (s.lidToPhoneMap.size > LID_TO_PHONE_CACHE_MAX) {
    const oldest = s.lidToPhoneMap.keys().next().value;
    if (oldest) s.lidToPhoneMap.delete(oldest);
    else break;
  }
}

function scheduleSaveLidExtMapToDb(): void {
  const s = getSingleton();
  if (s.isShuttingDown || s.replacedByAnotherInstance) return;
  if (s.lidExtMapSaveTimer) return;
  const timer = setTimeout(() => {
    s.lidExtMapSaveTimer = null;
    if (s.isShuttingDown || s.replacedByAnotherInstance) return;
    const entries = Array.from(s.lidToExternalIdMap.entries()).slice(-DB_LID_EXT_MAP_MAX_ITEMS);
    if (entries.length === 0) return;
    const obj: Record<string, string> = {};
    for (const [lidKey, extId] of entries) {
      obj[lidKey] = extId;
    }
    const payload = JSON.stringify(obj);
    prisma.setting
      .upsert({
        where: { key: DB_LID_EXT_MAP_KEY },
        update: { value: payload },
        create: { key: DB_LID_EXT_MAP_KEY, value: payload },
      })
      .catch(() => {});
  }, 10_000);
  if (typeof (timer as any).unref === 'function') {
    (timer as any).unref();
  }
  s.lidExtMapSaveTimer = timer;
}

async function preloadLidMappingsFromAuthDir(authDir: string): Promise<void> {
  const s = getSingleton();
  try {
    const entries = await fs.promises.readdir(authDir).catch(() => [] as string[]);
    const revFiles = entries.filter((name) => /^lid-mapping-(\d+)_reverse\.json$/.test(name));
    const BATCH_SIZE = 256;
    for (let i = 0; i < revFiles.length; i += BATCH_SIZE) {
      await Promise.all(
        revFiles.slice(i, i + BATCH_SIZE).map(async (fileName) => {
          const m = fileName.match(/^lid-mapping-(\d+)_reverse\.json$/);
          if (!m?.[1]) return;
          if (s.lidToPhoneMap.has(m[1])) return;
          try {
            const raw = await fs.promises.readFile(path.join(authDir, fileName), 'utf8');
            const digits = parseLidReverseValue(raw);
            if (digits) cacheLidToPhoneEntry(m[1], digits);
          } catch {}
        })
      );
    }
  } catch {}

  try {
    const row = await prisma.setting.findUnique({ where: { key: DB_LID_EXT_MAP_KEY } });
    if (row?.value) {
      const parsed = JSON.parse(row.value) as Record<string, string>;
      if (parsed && typeof parsed === 'object') {
        for (const [lidKey, extId] of Object.entries(parsed)) {
          const cleanLid = String(lidKey || '').trim();
          const cleanExt = String(extId || '').trim();
          if (!cleanLid || !cleanExt) continue;
          s.lidToExternalIdMap.set(cleanLid, cleanExt);
          s.externalIdToLidMap.set(cleanExt, cleanLid);
          if (/^\d{7,15}$/.test(cleanExt) && cleanExt !== cleanLid) {
            cacheLidToPhoneEntry(cleanLid, cleanExt);
          }
        }
      }
    }
  } catch {}
}

export async function restoreAuthDirFromDbIfNeeded(authDir: string, forceFromDb = false): Promise<boolean> {
  try {
    const credsPath = path.join(authDir, 'creds.json');
    if (!forceFromDb && fs.existsSync(credsPath)) {
      return true;
    }
    const row = await prisma.setting.findUnique({ where: { key: DB_AUTH_BACKUP_KEY } });
    if (!row?.value) return fs.existsSync(credsPath);

    const filesMap = decodeAuthBackupPayload(row.value);
    if (!filesMap || typeof filesMap !== 'object' || !filesMap['creds.json']) {
      return fs.existsSync(credsPath);
    }

    await fs.promises.mkdir(authDir, { recursive: true });
    const BATCH_SIZE = 256;
    if (forceFromDb) {
      const existingEntries = await fs.promises.readdir(authDir).catch(() => [] as string[]);
      const staleEntries = existingEntries.filter(
        (name) => name !== 'creds.json' && isTrackedAuthFileName(name) && !(name in filesMap)
      );
      for (let i = 0; i < staleEntries.length; i += BATCH_SIZE) {
        await Promise.all(
          staleEntries
            .slice(i, i + BATCH_SIZE)
            .map((name) => fs.promises.unlink(path.join(authDir, name)).catch(() => {}))
        );
      }
    }

    const otherEntries = Object.entries(filesMap).filter(
      ([fileName]) => fileName !== 'creds.json' && isTrackedAuthFileName(fileName)
    );
    for (const [fileName, fileContent] of otherEntries) {
      const m = fileName.match(/^lid-mapping-(\d+)_reverse\.json$/);
      if (m?.[1]) {
        const digits = parseLidReverseValue(fileContent);
        if (digits) cacheLidToPhoneEntry(m[1], digits);
      }
    }
    for (let i = 0; i < otherEntries.length; i += BATCH_SIZE) {
      await Promise.all(
        otherEntries.slice(i, i + BATCH_SIZE).map(([fileName, fileContent]) =>
          fs.promises.writeFile(path.join(authDir, fileName), fileContent, 'utf8')
        )
      );
    }
    // Write creds.json last so fs.existsSync(credsPath) is only true once the full directory is restored
    await fs.promises.writeFile(credsPath, filesMap['creds.json'], 'utf8');
    return fs.existsSync(credsPath);
  } catch (err) {
    console.warn('[WhatsApp QR Bridge] Failed to restore auth from DB:', err);
    return false;
  }
}

async function readValidJsonFile(filePath: string): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await fs.promises.readFile(filePath, 'utf8').catch(() => null);
    if (raw === null) return null;
    if (raw.trim().length > 0) {
      try {
        JSON.parse(raw);
        return raw;
      } catch {
        // Possible mid-write truncation from non-atomic fs.writeFile; retry once after a brief delay
      }
    }
    if (attempt === 0) {
      await new Promise<void>((r) => setTimeout(r, 50));
    }
  }
  return null;
}

async function performBackupAuthDirToDbNow(authDir: string): Promise<void> {
  if (getSingleton().replacedByAnotherInstance) return;
  try {
    const credsPath = path.join(authDir, 'creds.json');
    if (!fs.existsSync(credsPath)) return;
    const validCreds = await readValidJsonFile(credsPath);
    if (!validCreds) {
      console.warn('[WhatsApp QR Bridge] Skipping DB auth backup: creds.json failed JSON validation');
      return;
    }
    const entries = await fs.promises.readdir(authDir);
    const matchingEntries = entries.filter((name) => name !== 'creds.json' && isTrackedAuthFileName(name));
    const filesMap: Record<string, string> = { 'creds.json': validCreds };
    const BATCH_SIZE = 256;
    for (let i = 0; i < matchingEntries.length; i += BATCH_SIZE) {
      const chunk = matchingEntries.slice(i, i + BATCH_SIZE);
      const contents = await Promise.all(
        chunk.map((name) => readValidJsonFile(path.join(authDir, name)))
      );
      chunk.forEach((name, idx) => {
        if (contents[idx] !== null) {
          filesMap[name] = contents[idx] as string;
        }
      });
    }
    if (getSingleton().replacedByAnotherInstance) return;
    const encoded = encodeAuthBackupPayload(filesMap);
    await prisma.setting.upsert({
      where: { key: DB_AUTH_BACKUP_KEY },
      update: { value: encoded },
      create: { key: DB_AUTH_BACKUP_KEY, value: encoded },
    });
    await persistRecentSentMessagesToDb().catch(() => {});
  } catch (err) {
    console.warn('[WhatsApp QR Bridge] Failed to backup auth to DB:', err);
  }
}

export async function backupAuthDirToDbNow(authDir: string): Promise<void> {
  const s = getSingleton();
  if (s.backupInFlight) {
    s.backupPendingAgain = true;
    await s.backupInFlight;
    if (!s.backupPendingAgain) return;
  }
  s.backupPendingAgain = false;
  const run = performBackupAuthDirToDbNow(authDir);
  s.backupInFlight = run;
  try {
    await run;
  } finally {
    if (s.backupInFlight === run) {
      s.backupInFlight = null;
    }
  }
  if (s.backupPendingAgain) {
    s.backupPendingAgain = false;
    await backupAuthDirToDbNow(authDir);
  }
}

function scheduleBackupAuthDirToDb(authDir: string, delayMs = 45000): void {
  const s = getSingleton();
  if (s.replacedByAnotherInstance || s.isShuttingDown) return;
  const targetMs = Date.now() + delayMs;
  if (s.backupTimer && s.backupScheduledForMs > 0 && s.backupScheduledForMs <= targetMs) {
    // Already scheduled for an earlier or equal deadline; keep it to avoid starvation or DB spam
    return;
  }
  if (s.backupTimer) {
    clearTimeout(s.backupTimer);
    s.backupTimer = null;
  }
  s.backupScheduledForMs = targetMs;
  const t = setTimeout(async () => {
    s.backupTimer = null;
    s.backupScheduledForMs = 0;
    await backupAuthDirToDbNow(authDir);
  }, delayMs);
  (t as any)?.unref?.();
  s.backupTimer = t;
}

async function clearAuthFromDiskAndDb(): Promise<void> {
  const s = getSingleton();
  cancelPendingBackupTimer();
  if (s.lidExtMapSaveTimer) {
    clearTimeout(s.lidExtMapSaveTimer);
    s.lidExtMapSaveTimer = null;
  }
  s.cachedCredsMeta = null;
  s.sentMessagesById.clear();
  s.sentMessageIds.clear();
  s.lidToExternalIdMap.clear();
  s.externalIdToLidMap.clear();
  s.recentSentDirty = false;
  s.recentSentHydrated = false;
  const candidates = [
    s.resolvedAuthDir,
    path.resolve(process.cwd(), 'storage', 'whatsapp-auth'),
    path.join(os.tmpdir(), 'tls-whatsapp-auth'),
  ].filter(Boolean) as string[];

  for (const dir of candidates) {
    try {
      await fs.promises.rm(dir, { recursive: true, force: true });
    } catch {}
  }

  try {
    await prisma.setting.deleteMany({
      where: { key: { in: [DB_AUTH_BACKUP_KEY, DB_RECENT_SENT_MSGS_KEY, DB_LID_EXT_MAP_KEY] } },
    });
  } catch {}
}

function rememberLidMapping(a?: string | null, b?: string | null): void {
  const s = getSingleton();
  const candidates = [a, b].filter(Boolean) as string[];
  let lidKey = '';
  let phoneDigits = '';
  for (const c of candidates) {
    if (c.endsWith('@lid')) {
      lidKey = c.split('@')[0].split(':')[0].trim();
    } else if (c.endsWith('@s.whatsapp.net') || c.endsWith('@c.us')) {
      const digits = c.split('@')[0].split(':')[0].replace(/\D/g, '');
      if (digits.length >= 7) phoneDigits = digits;
    } else if (/^\+?\d{7,15}$/.test(c.trim())) {
      phoneDigits = c.replace(/\D/g, '');
    }
  }
  if (lidKey && phoneDigits) {
    cacheLidToPhoneEntry(lidKey, phoneDigits);
  }
}

function extractPhoneDigitsFromJid(jid?: string | null, altJid?: string | null): string {
  rememberLidMapping(jid, altJid);
  for (const candidate of [altJid, jid]) {
    if (!candidate) continue;
    if (candidate.endsWith('@s.whatsapp.net') || candidate.endsWith('@c.us')) {
      const userPart = candidate.split('@')[0].split(':')[0].replace(/\D/g, '');
      if (userPart.length >= 7) return userPart;
    }
  }
  // Resolve @lid via in-memory LID -> Phone map so non-contacts never split into ghost threads!
  const s = getSingleton();
  for (const candidate of [jid, altJid]) {
    if (candidate && candidate.endsWith('@lid')) {
      const lidKey = candidate.split('@')[0].split(':')[0].trim();
      const mapped = s.lidToPhoneMap.get(lidKey);
      if (mapped && mapped.length >= 7) return mapped;
    }
  }
  const fallback = (altJid || jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  return fallback;
}

async function resolvePhoneDigitsAsync(
  sock: any,
  jid?: string | null,
  altJid?: string | null,
  extraCandidates?: Array<string | null | undefined>
): Promise<string> {
  const all = [altJid, ...(extraCandidates || []), jid].filter(Boolean) as string[];
  for (const c of all) {
    if (c.endsWith('@s.whatsapp.net') || c.endsWith('@c.us')) {
      rememberLidMapping(jid, c);
      const userPart = c.split('@')[0].split(':')[0].replace(/\D/g, '');
      if (userPart.length >= 7) return userPart;
    }
  }
  const syncMapped = extractPhoneDigitsFromJid(jid, altJid);
  // If the primary jid is @lid and we didn't find a PN mapping yet, ask Baileys' internal lidMapping repo
  if (jid && jid.endsWith('@lid')) {
    const lidKey = jid.split('@')[0].split(':')[0].trim();
    const s = getSingleton();
    if (!s.lidToPhoneMap.has(lidKey)) {
      try {
        const pn = await sock?.signalRepository?.lidMapping?.getPNForLID?.(jid);
        if (pn) {
          rememberLidMapping(jid, pn);
          const digits = String(pn).split('@')[0].split(':')[0].replace(/\D/g, '');
          if (digits.length >= 7) return digits;
        }
        const bareLidJid = `${lidKey}@lid`;
        if (bareLidJid !== jid) {
          const pnBare = await sock?.signalRepository?.lidMapping?.getPNForLID?.(bareLidJid);
          if (pnBare) {
            rememberLidMapping(bareLidJid, pnBare);
            const digits = String(pnBare).split('@')[0].split(':')[0].replace(/\D/g, '');
            if (digits.length >= 7) return digits;
          }
        }
      } catch {}
      const cachedExt = s.lidToExternalIdMap.get(lidKey);
      if (cachedExt && /^\d{7,15}$/.test(cachedExt) && cachedExt !== lidKey) {
        cacheLidToPhoneEntry(lidKey, cachedExt);
        return cachedExt;
      }
      try {
        const authDir = s.resolvedAuthDir || (await resolveWritableAuthDir());
        const revPath = path.join(authDir, `lid-mapping-${lidKey}_reverse.json`);
        if (fs.existsSync(revPath)) {
          const raw = await fs.promises.readFile(revPath, 'utf8');
          const digits = parseLidReverseValue(raw);
          if (digits) {
            rememberLidMapping(jid, digits);
            return digits;
          }
        }
      } catch {}
    } else {
      return s.lidToPhoneMap.get(lidKey)!;
    }
  }
  return syncMapped;
}

function extractWhatsAppMessageTimestampIso(m: any): string {
  const rawTs = m?.messageTimestamp;
  let sec = 0;
  if (typeof rawTs === 'number') {
    sec = rawTs;
  } else if (typeof rawTs === 'string') {
    sec = Number(rawTs) || 0;
  } else if (rawTs && typeof rawTs === 'object') {
    if (typeof rawTs.toNumber === 'function') {
      sec = rawTs.toNumber();
    } else if (typeof rawTs.low === 'number') {
      sec = rawTs.low;
    }
  }
  if (sec > 1_000_000_000_000) {
    // Already in ms
    return new Date(sec).toISOString();
  }
  if (sec > 1_500_000_000) {
    return new Date(sec * 1000).toISOString();
  }
  return new Date().toISOString();
}

function unwrapWhatsAppMessageContent(rawMsg: any): any {
  let inner = rawMsg;
  for (let i = 0; i < 6 && inner; i++) {
    if (inner.deviceSentMessage?.message) {
      inner = inner.deviceSentMessage.message;
    } else if (inner.associatedChildMessage?.message) {
      inner = inner.associatedChildMessage.message;
    } else if (inner.ephemeralMessage?.message) {
      inner = inner.ephemeralMessage.message;
    } else if (inner.viewOnceMessage?.message) {
      inner = inner.viewOnceMessage.message;
    } else if (inner.viewOnceMessageV2?.message) {
      inner = inner.viewOnceMessageV2.message;
    } else if (inner.viewOnceMessageV2Extension?.message) {
      inner = inner.viewOnceMessageV2Extension.message;
    } else if (inner.documentWithCaptionMessage?.message) {
      inner = inner.documentWithCaptionMessage.message;
    } else if (inner.editedMessage?.message) {
      inner = inner.editedMessage.message;
    } else if (inner.protocolMessage?.editedMessage) {
      inner = inner.protocolMessage.editedMessage;
    } else {
      break;
    }
  }
  return inner;
}

type WhatsAppEditedMessagePayload =
  | { isEdit: true; targetOriginalMsgId?: string; editedText: string }
  | { isEdit: false };

function extractWhatsAppEditedMessagePayload(rawMsg: any): WhatsAppEditedMessagePayload {
  let cur = rawMsg;
  for (let i = 0; i < 3 && cur; i++) {
    if (cur.ephemeralMessage?.message) {
      cur = cur.ephemeralMessage.message;
    } else if (cur.viewOnceMessage?.message) {
      cur = cur.viewOnceMessage.message;
    } else if (cur.viewOnceMessageV2?.message) {
      cur = cur.viewOnceMessageV2.message;
    } else if (cur.viewOnceMessageV2Extension?.message) {
      cur = cur.viewOnceMessageV2Extension.message;
    } else {
      break;
    }
  }
  if (!cur || typeof cur !== 'object') {
    return { isEdit: false };
  }

  let targetOriginalMsgId: string | undefined;
  let editedInner: any = null;

  if (cur.editedMessage?.message) {
    targetOriginalMsgId = cur.editedMessage.message?.protocolMessage?.key?.id
      ? String(cur.editedMessage.message.protocolMessage.key.id)
      : undefined;
    editedInner = unwrapWhatsAppMessageContent(cur.editedMessage.message);
  } else if (cur.protocolMessage?.editedMessage || Number(cur.protocolMessage?.type) === 14) {
    targetOriginalMsgId = cur.protocolMessage?.key?.id
      ? String(cur.protocolMessage.key.id)
      : undefined;
    editedInner = cur.protocolMessage?.editedMessage
      ? unwrapWhatsAppMessageContent(cur.protocolMessage.editedMessage)
      : null;
  } else {
    return { isEdit: false };
  }

  const editedText = String(
    editedInner?.conversation ||
      editedInner?.extendedTextMessage?.text ||
      editedInner?.imageMessage?.caption ||
      editedInner?.videoMessage?.caption ||
      editedInner?.documentMessage?.caption ||
      ''
  ).trim();

  return {
    isEdit: true,
    targetOriginalMsgId,
    editedText,
  };
}

export function getWhatsAppQrStatus(): WhatsAppQrState {
  if (isLiveMessagingDisabled()) {
    return {
      status: 'disconnected',
      qrDataUrl: null,
      connectedPhone: null,
      connectedName: null,
      lastError: getLiveMessagingDisabledReason('WhatsApp'),
      updatedAt: new Date().toISOString(),
    };
  }
  const s = getSingleton();
  ensureQrWatchdogStarted();
  // Auto-resume saved session on server boot if creds exist on disk or in DB (unless another instance holds an active lease)
  if (!s.autoStartChecked) {
    s.autoStartChecked = true;
    if (s.state.status === 'disconnected' && !s.replacedByAnotherInstance) {
      (async () => {
        try {
          const lease = await readSocketLeaseFromDb(5000);
          if (isAnotherInstanceActivelyHoldingLease(lease)) {
            s.replacedByAnotherInstance = true;
            cancelPendingBackupTimer();
            return;
          }
          const lastHolderWasOther = Boolean(lease?.instanceId && lease.instanceId !== s.instanceId);
          const authDir = await resolveWritableAuthDir();
          const hasCreds = await restoreAuthDirFromDbIfNeeded(authDir, lastHolderWasOther);
          if (hasCreds && s.state.status === 'disconnected' && !s.replacedByAnotherInstance) {
            await startWhatsAppQrConnection(false, lastHolderWasOther);
          }
        } catch {}
      })();
    }
  }
  return { ...s.state };
}

async function readSavedCredsMetadata(): Promise<{
  hasCreds: boolean;
  connectedPhone: string | null;
  connectedName: string | null;
}> {
  const s = getSingleton();
  if (s.cachedCredsMeta) {
    const ttlMs = s.cachedCredsMeta.hasCreds ? 300_000 : 15_000;
    if (Date.now() - s.cachedCredsMeta.checkedAt < ttlMs) {
      return s.cachedCredsMeta;
    }
  }
  try {
    let rawCreds: string | null = null;
    const authDir = await resolveWritableAuthDir();
    const credsPath = path.join(authDir, 'creds.json');
    if (fs.existsSync(credsPath)) {
      rawCreds = await fs.promises.readFile(credsPath, 'utf8');
    } else {
      const row = await prisma.setting.findUnique({ where: { key: DB_AUTH_BACKUP_KEY } });
      if (row?.value) {
        const filesMap = decodeAuthBackupPayload(row.value);
        if (filesMap && typeof filesMap['creds.json'] === 'string') {
          rawCreds = filesMap['creds.json'];
        }
      }
    }

    if (!rawCreds) {
      s.cachedCredsMeta = {
        hasCreds: false,
        connectedPhone: null,
        connectedName: null,
        checkedAt: Date.now(),
      };
      return s.cachedCredsMeta;
    }
    const parsed = JSON.parse(rawCreds);
    const meId = parsed?.me?.id || '';
    const meLid = parsed?.me?.lid || '';
    if (!meId && !parsed?.registered) {
      s.cachedCredsMeta = {
        hasCreds: false,
        connectedPhone: null,
        connectedName: null,
        checkedAt: Date.now(),
      };
      return s.cachedCredsMeta;
    }
    const phoneDigits = extractPhoneDigitsFromJid(meId, meLid);
    const connectedPhone = phoneDigits ? `+${phoneDigits}` : meId || null;
    const connectedName = parsed?.me?.name || parsed?.me?.verifiedName || 'That Laundry Shop';
    s.cachedCredsMeta = {
      hasCreds: true,
      connectedPhone,
      connectedName,
      checkedAt: Date.now(),
    };
    return s.cachedCredsMeta;
  } catch {
    return { hasCreds: false, connectedPhone: null, connectedName: null };
  }
}

export async function getWhatsAppQrStatusAsync(allowAutoStart = false): Promise<WhatsAppQrState> {
  if (isLiveMessagingDisabled()) {
    return {
      status: 'disconnected',
      qrDataUrl: null,
      connectedPhone: null,
      connectedName: null,
      lastError: getLiveMessagingDisabledReason('WhatsApp'),
      updatedAt: new Date().toISOString(),
    };
  }
  const s = getSingleton();
  ensureQrWatchdogStarted();
  if (s.state.status === 'connected' && s.sock) {
    return { ...s.state };
  }
  if (s.state.status === 'qr_ready' && s.state.qrDataUrl) {
    return { ...s.state };
  }

  const meta = await readSavedCredsMetadata();
  if (meta.hasCreds) {
    const lease = await readSocketLeaseFromDb(5000);
    if (isAnotherInstanceActivelyHoldingLease(lease)) {
      s.replacedByAnotherInstance = true;
      cancelPendingBackupTimer();
      return {
        status: 'connected',
        qrDataUrl: null,
        connectedPhone: lease?.phone || s.state.connectedPhone || meta.connectedPhone,
        connectedName: s.state.connectedName || meta.connectedName || 'That Laundry Shop',
        lastError: null,
        updatedAt: new Date(lease!.updatedAtMs).toISOString(),
      };
    }

    // No other instance is actively holding the WhatsApp QR socket — auto-recover immediately!
    if (allowAutoStart && !s.startingPromise) {
      s.autoStartChecked = true;
      s.replacedByAnotherInstance = false;
      const lastHolderWasOther = Boolean(lease?.instanceId && lease.instanceId !== s.instanceId);
      startWhatsAppQrConnection(false, lastHolderWasOther).catch(() => {});
    }
    return {
      status: s.startingPromise || allowAutoStart ? 'connecting' : 'disconnected',
      qrDataUrl: null,
      connectedPhone: s.state.connectedPhone || meta.connectedPhone,
      connectedName: s.state.connectedName || meta.connectedName || 'That Laundry Shop',
      lastError: s.state.lastError,
      updatedAt: s.state.updatedAt || new Date().toISOString(),
    };
  }

  const pendingQr = await readPendingQrFromDb();
  if (pendingQr?.qrDataUrl) {
    return {
      status: 'qr_ready',
      qrDataUrl: pendingQr.qrDataUrl,
      connectedPhone: null,
      connectedName: null,
      lastError: null,
      updatedAt: new Date(pendingQr.updatedAtMs).toISOString(),
    };
  }

  return { ...s.state };
}

export async function startWhatsAppQrConnection(
  resetAuth = false,
  forceRefreshFromDb = false
): Promise<WhatsAppQrState> {
  if (isLiveMessagingDisabled()) {
    return {
      status: 'disconnected',
      qrDataUrl: null,
      connectedPhone: null,
      connectedName: null,
      lastError: getLiveMessagingDisabledReason('WhatsApp'),
      updatedAt: new Date().toISOString(),
    };
  }
  const s = getSingleton();
  if (s.isShuttingDown) {
    return { ...s.state };
  }

  if (resetAuth) {
    await disconnectWhatsAppQrSession(true);
  }

  if (s.state.status === 'connected' && s.sock) {
    return { ...s.state };
  }

  if (s.startingPromise) {
    return s.startingPromise;
  }

  s.startingPromise = (async () => {
    try {
      const baileys: any = await import('@whiskeysockets/baileys');
      const makeWASocket = baileys.default?.default || baileys.default || baileys.makeWASocket;
      const useMultiFileAuthState =
        baileys.useMultiFileAuthState || baileys.default?.useMultiFileAuthState;
      const makeCacheableSignalKeyStore =
        baileys.makeCacheableSignalKeyStore || baileys.default?.makeCacheableSignalKeyStore;
      const fetchLatestWaWebVersion =
        baileys.fetchLatestWaWebVersion || baileys.default?.fetchLatestWaWebVersion;
      const fetchLatestBaileysVersion =
        baileys.fetchLatestBaileysVersion || baileys.default?.fetchLatestBaileysVersion;
      const DisconnectReason = baileys.DisconnectReason || baileys.default?.DisconnectReason || {};
      const downloadMediaMessage =
        baileys.downloadMediaMessage || baileys.default?.downloadMediaMessage;
      const proto = baileys.proto || baileys.default?.proto;
      const BufferJSON = baileys.BufferJSON || baileys.default?.BufferJSON;

      await hydrateRecentSentMessagesFromDb(BufferJSON, forceRefreshFromDb);

      const authDir = await resolveWritableAuthDir();
      if (!resetAuth) {
        await restoreAuthDirFromDbIfNeeded(authDir, forceRefreshFromDb);
      }
      await preloadLidMappingsFromAuthDir(authDir).catch(() => {});

      const logger = pino({ level: 'silent' });
      const { state: rawAuthState, saveCreds } = await useMultiFileAuthState(authDir);
      const CRITICAL_SIGNAL_CATEGORIES = new Set([
        'session',
        'pre-key',
        'identity-key',
        'sender-key',
        'lid-mapping',
        'device-list',
        'message-secret',
      ]);
      const trackedKeyStore = {
        get: rawAuthState.keys.get.bind(rawAuthState.keys),
        set: async (data: any) => {
          await rawAuthState.keys.set(data);
          if (!data || typeof data !== 'object') return;
          const categories = Object.keys(data).filter(
            (cat) => data[cat] && Object.keys(data[cat]).length > 0
          );
          if (categories.some((cat) => CRITICAL_SIGNAL_CATEGORIES.has(cat))) {
            scheduleBackupAuthDirToDb(authDir, 60_000);
          } else if (categories.length > 0) {
            scheduleBackupAuthDirToDb(authDir, 120_000);
          }
        },
        ...(typeof rawAuthState.keys.clear === 'function'
          ? { clear: rawAuthState.keys.clear.bind(rawAuthState.keys) }
          : {}),
      };
      const authState = {
        creds: rawAuthState.creds,
        keys:
          typeof makeCacheableSignalKeyStore === 'function'
            ? makeCacheableSignalKeyStore(trackedKeyStore as any, logger)
            : trackedKeyStore,
      };

      if (s.cachedWaVersion && Date.now() - s.cachedWaVersionAtMs > WA_VERSION_CACHE_TTL_MS) {
        s.cachedWaVersion = null;
        s.cachedWaVersionAtMs = 0;
      }

      let version: [number, number, number] | undefined = s.cachedWaVersion || undefined;
      if (!version && typeof fetchLatestWaWebVersion === 'function') {
        try {
          const wRes = await Promise.race([
            fetchLatestWaWebVersion({}),
            new Promise<null>((r) => setTimeout(() => r(null), 4000)),
          ]);
          if (wRes?.version) {
            version = wRes.version;
            s.cachedWaVersion = wRes.version;
            s.cachedWaVersionAtMs = Date.now();
          }
        } catch {}
      }
      if (!version && typeof fetchLatestBaileysVersion === 'function') {
        try {
          const vRes = await Promise.race([
            fetchLatestBaileysVersion(),
            new Promise<null>((r) => setTimeout(() => r(null), 2500)),
          ]);
          if (vRes?.version) {
            version = vRes.version;
            s.cachedWaVersion = vRes.version;
            s.cachedWaVersionAtMs = Date.now();
          }
        } catch {}
      }

      if (s.sock) {
        try {
          s.sock.end?.(undefined);
        } catch {}
        s.sock = null;
      }

      s.state = {
        ...s.state,
        status: 'connecting',
        lastError: null,
        updatedAt: new Date().toISOString(),
      };

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: authState,
        logger,
        printQRInTerminal: false,
        browser: ['That Laundry Shop POS', 'Chrome', '122.0.0'],
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => true,
        markOnlineOnConnect: false,
        getMessage: async (key: any) => {
          const id = key?.id ? String(key.id) : '';
          if (!id) return undefined;
          const cached = s.sentMessagesById.get(id);
          if (!cached?.message) return undefined;
          try {
            return proto?.Message?.fromObject
              ? proto.Message.fromObject(cached.message)
              : cached.message;
          } catch {
            return cached.message;
          }
        },
      });

      s.sock = sock;
      ensureQrWatchdogStarted();

      sock.ev.on('creds.update', async () => {
        await saveCreds();
        scheduleBackupAuthDirToDb(authDir);
      });

      sock.ev.on('connection.update', async (update: any) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            const dataUrl = await QRCode.toDataURL(qr, {
              margin: 2,
              width: 280,
              color: {
                dark: '#0f172a',
                light: '#ffffff',
              },
            });
            s.consecutiveCloseFailures = 0;
            s.state = {
              status: 'qr_ready',
              qrDataUrl: dataUrl,
              connectedPhone: null,
              connectedName: null,
              lastError: null,
              updatedAt: new Date().toISOString(),
            };
            writePendingQrToDb(dataUrl).catch(() => {});
          } catch (qrErr: any) {
            s.state.lastError = qrErr?.message || 'Failed to generate QR image';
          }
        }

        if (connection === 'open') {
          const meId = sock.user?.id || '';
          const phoneDigits = extractPhoneDigitsFromJid(meId, sock.user?.lid);
          const displayPhone = phoneDigits ? `+${phoneDigits}` : meId;
          const displayName = sock.user?.name || sock.user?.verifiedName || 'That Laundry Shop';

          s.consecutiveCloseFailures = 0;
          clearPendingQrInDb().catch(() => {});
          s.replacedByAnotherInstance = false;
          s.connectedAtMs = Date.now();
          s.backfilledChatJids.clear();
          s.cachedCredsMeta = {
            hasCreds: true,
            connectedPhone: displayPhone,
            connectedName: displayName,
            checkedAt: Date.now(),
          };
          s.state = {
            status: 'connected',
            qrDataUrl: null,
            connectedPhone: displayPhone,
            connectedName: displayName,
            lastError: null,
            updatedAt: new Date().toISOString(),
          };
          await writeSocketLeaseToDb(displayPhone);
          startLeaseHeartbeat();
          ensureSigtermHandoffRegistered();
          ensureRelayPgListenerStarted().catch(() => {});
          scheduleBackupAuthDirToDb(authDir, 2000);
          console.log(`[WhatsApp QR Bridge] Connected as ${displayName} (${displayPhone})`);
        }

        if (connection === 'close') {
          if (s.isShuttingDown) {
            stopLeaseHeartbeat();
            s.sock = null;
            return;
          }
          const statusCode =
            (lastDisconnect?.error as any)?.output?.statusCode ||
            (lastDisconnect?.error as any)?.statusCode;
          const loggedOut = statusCode === (DisconnectReason?.loggedOut ?? 401);
          const connectionReplaced = statusCode === (DisconnectReason?.connectionReplaced ?? 440);

          stopLeaseHeartbeat();
          s.sock = null;
          if (loggedOut) {
            const freshLease = await readSocketLeaseFromDb(0);
            if (isAnotherInstanceActivelyHoldingLease(freshLease)) {
              s.replacedByAnotherInstance = true;
              cancelPendingBackupTimer();
              s.state = {
                ...s.state,
                status: 'connected',
                qrDataUrl: null,
                lastError: null,
                updatedAt: new Date().toISOString(),
              };
            } else {
              s.replacedByAnotherInstance = false;
              cancelPendingBackupTimer();
              await releaseSocketLeaseInDb();
              await clearPendingQrInDb();
              await clearAuthFromDiskAndDb();
              s.state = {
                status: 'disconnected',
                qrDataUrl: null,
                connectedPhone: null,
                connectedName: null,
                lastError: 'Session logged out from phone. Please scan QR again.',
                updatedAt: new Date().toISOString(),
              };
            }
          } else if (connectionReplaced) {
            // Another Cloud Run instance took over the WhatsApp socket — do NOT ping-pong in a 2.5s loop!
            // Watchdog monitors DB_SOCKET_LEASE_KEY every 30s and automatically reclaims if that instance scales down.
            s.replacedByAnotherInstance = true;
            cancelPendingBackupTimer();
            s.state = {
              ...s.state,
              status: 'connected',
              qrDataUrl: null,
              lastError: null,
              updatedAt: new Date().toISOString(),
            };
          } else {
            await releaseSocketLeaseInDb();
            if (statusCode === 405) {
              s.cachedWaVersion = null;
              s.cachedWaVersionAtMs = 0;
            }
            s.consecutiveCloseFailures = (s.consecutiveCloseFailures || 0) + 1;
            const hasSavedCreds = Boolean(
              s.cachedCredsMeta?.hasCreds || fs.existsSync(path.join(authDir, 'creds.json'))
            );
            if (!hasSavedCreds && s.consecutiveCloseFailures >= 3) {
              await clearPendingQrInDb();
              s.state = {
                status: 'disconnected',
                qrDataUrl: null,
                connectedPhone: null,
                connectedName: null,
                lastError: `WhatsApp connection failed (code ${statusCode || 'unknown'}). Please click Generate QR Code to retry.`,
                updatedAt: new Date().toISOString(),
              };
            } else {
              s.state = {
                ...s.state,
                status: 'connecting',
                qrDataUrl: null,
                connectedPhone: s.state.connectedPhone || s.cachedCredsMeta?.connectedPhone || null,
                connectedName: s.state.connectedName || s.cachedCredsMeta?.connectedName || null,
                lastError:
                  s.consecutiveCloseFailures >= 3
                    ? `Reconnecting WhatsApp session (code ${statusCode || 'unknown'}, attempt ${s.consecutiveCloseFailures})...`
                    : null,
                updatedAt: new Date().toISOString(),
              };
              const backoffMs = Math.min(
                20_000,
                2500 * Math.pow(2, Math.min(s.consecutiveCloseFailures - 1, 3))
              );
              setTimeout(() => {
                void (async () => {
                  try {
                    if (s.isShuttingDown) return;
                    const freshLease = await readSocketLeaseFromDb(0);
                    if (isAnotherInstanceActivelyHoldingLease(freshLease)) {
                      s.replacedByAnotherInstance = true;
                      cancelPendingBackupTimer();
                      s.state = {
                        ...s.state,
                        status: 'connected',
                        qrDataUrl: null,
                        connectedPhone:
                          freshLease?.phone || s.state.connectedPhone || s.cachedCredsMeta?.connectedPhone || null,
                        connectedName: s.state.connectedName || s.cachedCredsMeta?.connectedName || 'That Laundry Shop',
                        lastError: null,
                        updatedAt: new Date().toISOString(),
                      };
                      return;
                    }
                    if (!s.replacedByAnotherInstance) {
                      const lastHolderWasOther = Boolean(
                        freshLease?.instanceId && freshLease.instanceId !== s.instanceId
                      );
                      startWhatsAppQrConnection(false, lastHolderWasOther).catch(() => {});
                    }
                  } catch {}
                })();
              }, backoffMs);
            }
          }
        }
      });

      // Populate LID <-> Phone map from contacts & chats so non-contacts never split into ghost threads
      const indexContactsForLid = (contacts: any[]) => {
        if (!Array.isArray(contacts)) return;
        for (const c of contacts) {
          if (!c) continue;
          rememberLidMapping(c.id, c.lid || c.phoneNumber);
          if (c.lid && c.phoneNumber) rememberLidMapping(c.lid, c.phoneNumber);
        }
      };

      sock.ev.on('contacts.upsert', (contacts: any[]) => indexContactsForLid(contacts));
      sock.ev.on('contacts.update', (contacts: any[]) => indexContactsForLid(contacts));

      const ingestWhatsAppMessage = async (m: any, opts: { isHistorySync: boolean }) => {
        if (!m?.message || !m?.key) return;
        const remoteJid = String(m.key.remoteJid || '');
        // Ignore group chats, status broadcasts, and newsletter channels
        if (
          !remoteJid ||
          remoteJid === 'status@broadcast' ||
          remoteJid.endsWith('@g.us') ||
          remoteJid.endsWith('@newsletter') ||
          remoteJid.endsWith('@broadcast')
        ) {
          return;
        }

        const msgId = String(m.key.id || '');
        if (
          !opts.isHistorySync &&
          m.key.fromMe &&
          msgId &&
          m.message &&
          s.sentMessageIds.has(msgId) &&
          !s.sentMessagesById.has(msgId) &&
          !m.message?.protocolMessage &&
          !m.message?.senderKeyDistributionMessage
        ) {
          rememberOutboundMessageForRetry(msgId, m.message);
        }
        if (msgId && s.sentMessageIds.has(msgId)) {
          // Already recorded when sent from Omnichannel Live Chat Hub
          return;
        }

        const deviceSentDestJid =
          typeof m?.message?.deviceSentMessage?.destinationJid === 'string'
            ? m.message.deviceSentMessage.destinationJid
            : null;

        const editPayload = extractWhatsAppEditedMessagePayload(m.message);
        if (editPayload.isEdit) {
          if (!editPayload.editedText) return;
          const editCreatedAtIso = extractWhatsAppMessageTimestampIso(m);
          const editPhoneDigits = await resolvePhoneDigitsAsync(
            sock,
            remoteJid,
            m.key.remoteJidAlt,
            [deviceSentDestJid, m.key.senderPn, m.key.participantAlt, m.key.participant]
          );
          let externalContactIdForEdit = editPhoneDigits || '';
          if (remoteJid.endsWith('@lid')) {
            const rawLidDigits = extractWhatsAppLidDigits(remoteJid);
            if (rawLidDigits && (!editPhoneDigits || editPhoneDigits === rawLidDigits)) {
              const cachedMapped = s.lidToExternalIdMap.get(rawLidDigits) || '';
              if (cachedMapped) {
                externalContactIdForEdit = cachedMapped;
              } else if (!resolveWhatsAppCloudCredentials().isConfigured && rawLidDigits.length >= 14) {
                externalContactIdForEdit = normalizeWhatsAppLidContactId(remoteJid);
              } else {
                externalContactIdForEdit = '';
              }
            }
          }
          const editFromMe = Boolean(m.key.fromMe);
          const editIsNonPhone =
            !externalContactIdForEdit ||
            isWhatsAppBsuid(externalContactIdForEdit) ||
            isWhatsAppLidId(externalContactIdForEdit);
          const editDisplayPhone = editIsNonPhone
            ? ''
            : formatDisplayPhone(externalContactIdForEdit, '66');
          const editPushName = !editFromMe && m.pushName ? String(m.pushName).trim() : '';

          const { recordWhatsAppMessageEditInternal } = await import('@/lib/social-inbox-internal');
          await recordWhatsAppMessageEditInternal({
            externalContactId: externalContactIdForEdit,
            contactName: editPushName || editDisplayPhone || undefined,
            contactPhone: editDisplayPhone || undefined,
            direction: editFromMe ? 'outbound' : 'inbound',
            originalStanzaId: editPayload.targetOriginalMsgId || msgId || undefined,
            newText: editPayload.editedText,
            editedAt: editCreatedAtIso,
            editEventId: msgId || undefined,
            deliveryMethod: 'whatsapp_web_bridge',
            isHistorySync: opts.isHistorySync,
          });
          return;
        }

        const inner = unwrapWhatsAppMessageContent(m.message);
        if (!inner) return;

        let textBody = String(
          inner?.conversation ||
            inner?.extendedTextMessage?.text ||
            inner?.imageMessage?.caption ||
            inner?.videoMessage?.caption ||
            inner?.documentMessage?.caption ||
            inner?.buttonsResponseMessage?.selectedDisplayText ||
            inner?.listResponseMessage?.title ||
            inner?.templateButtonReplyMessage?.selectedDisplayText ||
            ''
        ).trim();

        const createdAtIso = extractWhatsAppMessageTimestampIso(m);
        const createdAtMs = new Date(createdAtIso).getTime();

        let phoneDigits = await resolvePhoneDigitsAsync(
          sock,
          remoteJid,
          m.key.remoteJidAlt,
          [deviceSentDestJid, m.key.senderPn, m.key.participantAlt, m.key.participant]
        );
        if (!phoneDigits || phoneDigits.length < 6) return;

        let resolvedExternalContactId = phoneDigits;

        const rememberLidExternalIdPair = (lidDigitsKey: string, extId: string) => {
          if (!lidDigitsKey || !extId) return;
          const changed = s.lidToExternalIdMap.get(lidDigitsKey) !== extId;
          s.lidToExternalIdMap.set(lidDigitsKey, extId);
          if (s.lidToExternalIdMap.size > 5000) {
            const oldest = s.lidToExternalIdMap.keys().next().value;
            if (oldest) s.lidToExternalIdMap.delete(oldest);
          }
          s.externalIdToLidMap.set(extId, lidDigitsKey);
          if (s.externalIdToLidMap.size > 5000) {
            const oldest = s.externalIdToLidMap.keys().next().value;
            if (oldest) s.externalIdToLidMap.delete(oldest);
          }
          if (changed) {
            scheduleSaveLidExtMapToDb();
          }
        };

        // Prevent unresolved WhatsApp @lid (14-15 digit internal Linked Identity like 70046772645922)
        // from creating ghost duplicate threads, while correlating username/BSUID @lid threads cleanly!
        if (remoteJid.endsWith('@lid')) {
          const rawLidDigits = extractWhatsAppLidDigits(remoteJid);
          if (rawLidDigits && phoneDigits === rawLidDigits) {
            const cachedExternalId = s.lidToExternalIdMap.get(rawLidDigits);
            if (cachedExternalId) {
              resolvedExternalContactId = cachedExternalId;
            } else {
              let resolvedFromDb = '';
              // Only the text-correlation match is confident enough to remember for later messages from this LID.
              let isHighConfidenceMatch = false;

              const tryFindCloudTextCorrelation = async (): Promise<string> => {
                if (m.key.fromMe || !textBody || textBody.length < 2 || !Number.isFinite(createdAtMs)) {
                  return '';
                }
                const windowMs = textBody.length < 6 ? 30_000 : 90_000;
                try {
                  const cloudMatches = await prisma.socialMessage.findMany({
                    where: {
                      channel: 'whatsapp',
                      direction: 'inbound',
                      text: { equals: textBody },
                      createdAt: {
                        gte: new Date(createdAtMs - windowMs),
                        lte: new Date(createdAtMs + windowMs),
                      },
                    },
                    select: { conversationId: true },
                    take: 5,
                  });
                  const distinctConvIds = Array.from(
                    new Set(cloudMatches.map((r) => r.conversationId).filter(Boolean))
                  );
                  if (distinctConvIds.length === 1) {
                    const convRow = await prisma.socialConversation.findUnique({
                      where: { id: distinctConvIds[0] },
                      select: { externalContactId: true },
                    });
                    const rawConvExt = String(convRow?.externalContactId || '').trim();
                    if (isWhatsAppBsuid(rawConvExt)) {
                      return rawConvExt;
                    }
                    const candDigits = rawConvExt.replace(/\D/g, '');
                    if (candDigits.length >= 7 && candDigits.length <= 15 && candDigits !== rawLidDigits) {
                      return candDigits;
                    }
                  }
                } catch {}
                return '';
              };

              // 1. Inbound text + timestamp correlation with the Meta Cloud API copy.
              //    If QR arrives slightly ahead of the Cloud API webhook on an inbound message, wait 1500ms once and re-check.
              resolvedFromDb = await tryFindCloudTextCorrelation();
              if (!resolvedFromDb && !m.key.fromMe && !opts.isHistorySync && textBody.length >= 2) {
                await new Promise((resolve) => setTimeout(resolve, 1500));
                resolvedFromDb = await tryFindCloudTextCorrelation();
              }
              if (resolvedFromDb) {
                isHighConfidenceMatch = true;
              }

              // 2. Contact name lookup: only conversations active within the last 15 minutes, and only
              //    when exactly one matches (duplicate names like 2x "Anthony" must not be guessed).
              const pushNameLookup = String(m.pushName || '').trim();
              if (!resolvedFromDb && !m.key.fromMe && pushNameLookup.length >= 3) {
                try {
                  const nameMatches = await prisma.socialConversation.findMany({
                    where: {
                      channel: 'whatsapp',
                      contactName: { equals: pushNameLookup, mode: 'insensitive' },
                      lastMessageAt: { gte: new Date(Date.now() - 15 * 60 * 1000) },
                    },
                    orderBy: { lastMessageAt: 'desc' },
                    select: { externalContactId: true },
                    take: 5,
                  });
                  const distinctMatches = Array.from(
                    new Set(
                      nameMatches
                        .map((r) => {
                          const raw = String(r.externalContactId || '').trim();
                          if (isWhatsAppBsuid(raw)) return raw;
                          const d = raw.replace(/\D/g, '');
                          return d.length >= 7 && d.length <= 13 && d !== rawLidDigits ? d : '';
                        })
                        .filter(Boolean)
                    )
                  );
                  if (distinctMatches.length === 1) {
                    resolvedFromDb = distinctMatches[0];
                  }
                } catch {}
              }

              if (resolvedFromDb) {
                resolvedExternalContactId = resolvedFromDb;
                if (isWhatsAppBsuid(resolvedFromDb)) {
                  // Always remember BSUID <-> LID pair in our memory map for outbound QR/echo routing
                  rememberLidExternalIdPair(rawLidDigits, resolvedFromDb);
                } else if (isHighConfidenceMatch) {
                  // NEVER write heuristic guesses into Baileys' own lid-mapping store: Baileys uses it to
                  // route OUTBOUND encryption (PN -> LID), so a wrong pair could deliver messages to the wrong person.
                  rememberLidMapping(remoteJid, resolvedFromDb);
                }
              } else if (rawLidDigits.length >= 14) {
                const cloudCreds = resolveWhatsAppCloudCredentials();
                if (!cloudCreds.isConfigured) {
                  // QR-only mode: preserve the thread under `lid:<digits>` so username/hidden-phone chats still sync & reply!
                  resolvedExternalContactId = normalizeWhatsAppLidContactId(remoteJid);
                  rememberLidExternalIdPair(rawLidDigits, resolvedExternalContactId);
                } else {
                  // Skip creating a ghost +7004... thread; Meta Cloud API delivers the real phone number or BSUID
                  console.warn(
                    `[WhatsApp QR Bridge] Skipping unresolved @lid (${rawLidDigits}) to prevent ghost duplicate thread.`
                  );
                  return;
                }
              }
            }
          }
        }

        // Preserve non-text message types (voice notes, locations, documents, contacts, stickers)
        if (!textBody) {
          if (inner?.audioMessage) textBody = '🎤 [Voice note via WhatsApp]';
          else if (inner?.videoMessage) textBody = '🎥 [Sent a video via WhatsApp]';
          else if (inner?.documentMessage) {
            const docName = inner.documentMessage.fileName || inner.documentMessage.title || 'Document';
            textBody = `📎 [Document: ${docName}]`;
          } else if (inner?.locationMessage) {
            const locName = inner.locationMessage.name || inner.locationMessage.address || '';
            const lat = inner.locationMessage.degreesLatitude;
            const lng = inner.locationMessage.degreesLongitude;
            textBody = locName
              ? `📍 [Location: ${locName}]${lat && lng ? ` (${lat}, ${lng})` : ''}`
              : lat && lng
              ? `📍 [Shared Location: ${lat}, ${lng}]`
              : '📍 [Shared a location via WhatsApp]';
          } else if (inner?.contactMessage) {
            textBody = `👤 [Shared Contact: ${inner.contactMessage.displayName || 'Contact'}]`;
          } else if (inner?.stickerMessage) {
            textBody = '🎭 [Sticker]';
          }
        }

        const attachments: SocialMessageAttachment[] = [];
        const imageUrls: string[] = [];

        if (
          typeof downloadMediaMessage === 'function' &&
          (inner?.imageMessage ||
            inner?.documentMessage ||
            inner?.stickerMessage ||
            inner?.audioMessage ||
            inner?.videoMessage)
        ) {
          try {
            const buffer = await downloadMediaMessage(
              m,
              'buffer',
              {},
              { logger, reuploadRequest: sock.updateMediaMessage }
            );
            if (buffer) {
              const rawBuffer = Buffer.from(buffer);
              let mime = 'application/octet-stream';
              let ext = 'bin';
              let attType: SocialMessageAttachment['type'] = 'file';
              let attName = 'WhatsApp Attachment';

              if (inner?.imageMessage) {
                mime = inner.imageMessage.mimetype || 'image/jpeg';
                ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
                attType = 'image';
                attName = 'WhatsApp Photo';
              } else if (inner?.stickerMessage) {
                mime = inner.stickerMessage.mimetype || 'image/webp';
                ext = 'webp';
                attType = 'image';
                attName = 'WhatsApp Sticker';
              } else if (inner?.documentMessage) {
                mime = inner.documentMessage.mimetype || 'application/octet-stream';
                attName =
                  inner.documentMessage.fileName ||
                  inner.documentMessage.title ||
                  'WhatsApp Document';
                const nameExt = attName.includes('.')
                  ? attName
                      .split('.')
                      .pop()
                      ?.toLowerCase()
                      .replace(/[^a-z0-9]/g, '')
                  : '';
                ext =
                  (nameExt && nameExt.length <= 5 ? nameExt : '') ||
                  (mime === 'application/pdf'
                    ? 'pdf'
                    : mime.includes('png')
                    ? 'png'
                    : mime.includes('jpeg') || mime.includes('jpg')
                    ? 'jpg'
                    : mime.includes('webp')
                    ? 'webp'
                    : 'bin');
                attType = mime.startsWith('image/') ? 'image' : 'file';
              } else if (inner?.audioMessage) {
                mime = inner.audioMessage.mimetype || 'audio/ogg';
                ext = mime.includes('mpeg') ? 'mp3' : mime.includes('mp4') ? 'm4a' : 'ogg';
                attType = 'file';
                attName = 'WhatsApp Voice Note';
              } else if (inner?.videoMessage) {
                mime = inner.videoMessage.mimetype || 'video/mp4';
                ext = 'mp4';
                attType = 'video';
                attName = 'WhatsApp Video';
              }

              const safeId = (msgId || `${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
              const filename = `wa-${safeId}.${ext}`;

              // 1. Primary: Upload directly to Google Cloud Storage for permanent retention
              const safeEntityExt = resolvedExternalContactId.replace(/[^a-zA-Z0-9._-]/g, '_');
              let mediaUrl: string | null = await uploadBufferToGcs(rawBuffer, {
                entityType: 'system',
                entityId: `wa_${safeEntityExt}`,
                subType: 'chat',
                contentType: mime,
                extension: ext,
                customFileName: filename,
              });

              // 2. Fallback: Local storage or inline base64 (for images) if GCS is unavailable
              if (!mediaUrl && attType === 'image') {
                try {
                  const uploadDir = path.resolve(process.cwd(), 'storage', 'uploads', 'system', 'chat');
                  await fs.promises.mkdir(uploadDir, { recursive: true });
                  await fs.promises.writeFile(path.join(uploadDir, filename), rawBuffer);
                  mediaUrl = `/uploads/system/chat/${filename}`;
                } catch {
                  mediaUrl = `data:${mime};base64,${rawBuffer.toString('base64')}`;
                }
              }
              if (mediaUrl) {
                if (attType === 'image') imageUrls.push(mediaUrl);
                attachments.push({
                  type: attType,
                  url: mediaUrl,
                  name: attName,
                });
              }
            }
          } catch (imgErr) {
            console.warn('[WhatsApp QR Bridge] Failed to download media:', imgErr);
          }
        }

        if (!textBody && attachments.length === 0 && inner?.imageMessage) {
          textBody = '📷 [Sent a photo via WhatsApp]';
        }
        if (!textBody && attachments.length === 0) return;

        const fromMe = Boolean(m.key.fromMe);
        const isNonPhoneExt =
          isWhatsAppBsuid(resolvedExternalContactId) || isWhatsAppLidId(resolvedExternalContactId);
        const displayPhone = isNonPhoneExt ? '' : formatDisplayPhone(resolvedExternalContactId, '66');
        const pushName = !fromMe && m.pushName ? String(m.pushName).trim() : '';

        const {
          recordInboundSocialMessageInternal,
          recordOutboundSocialMessageFromSystemInternal,
        } = await import('@/lib/social-inbox-internal');

        if (!fromMe) {
          s.retryReceiptTracker.delete(remoteJid);
          if (m.key?.id && m.key?.remoteJid) {
            s.lastInboundKeys.set(resolvedExternalContactId, m.key);
            if (s.lastInboundKeys.size > 400) {
              const oldest = s.lastInboundKeys.keys().next().value;
              if (oldest) s.lastInboundKeys.delete(oldest);
            }
          }
          await recordInboundSocialMessageInternal({
            channel: 'whatsapp',
            externalContactId: resolvedExternalContactId,
            contactName: pushName || displayPhone || resolvedExternalContactId,
            contactPhone: displayPhone || undefined,
            text: textBody || '📷 [Sent a photo via WhatsApp]',
            attachments: attachments.length > 0 ? attachments : undefined,
            messageId: msgId ? `msg_wa_in_${msgId}` : undefined,
            externalMessageId: msgId || undefined,
            createdAt: createdAtIso,
            isHistorySync: opts.isHistorySync,
          });
        } else {
          // Sent by Admin from WhatsApp phone app or WhatsApp Web! Sync into Omnichannel Hub too!
          await recordOutboundSocialMessageFromSystemInternal({
            channel: 'whatsapp',
            externalContactId: resolvedExternalContactId,
            contactPhone: displayPhone || undefined,
            text: textBody || '📷 [Sent a photo via WhatsApp]',
            imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
            attachments: attachments.length > 0 ? attachments : undefined,
            senderName: 'Admin (WhatsApp App)',
            messageId: msgId ? `msg_wa_echo_${msgId}` : undefined,
            externalMessageId: msgId || undefined,
            createdAt: createdAtIso,
            isHistorySync: opts.isHistorySync,
          });
        }

        // On-demand gap backfill: the first time an active chat emits a live message on this socket
        // (e.g. after reconnect), pull the preceding 30 messages from the primary device so any
        // WA Web replies sent during a disconnect window are recovered into Omnichannel Hub!
        if (
          !opts.isHistorySync &&
          m.key?.id &&
          m.key?.remoteJid &&
          typeof sock?.fetchMessageHistory === 'function'
        ) {
          const prevBackfill = s.backfilledChatJids.get(remoteJid) || 0;
          if (Date.now() - prevBackfill > 5 * 60 * 1000) {
            s.backfilledChatJids.set(remoteJid, Date.now());
            if (s.backfilledChatJids.size > 500) {
              const firstKey = s.backfilledChatJids.keys().next().value;
              if (firstKey) s.backfilledChatJids.delete(firstKey);
            }
            // WAProto.HistorySyncOnDemandRequest.oldestMsgTimestampMs expects epoch milliseconds
            const anchorMs =
              Number.isFinite(createdAtMs) && createdAtMs > 0 ? createdAtMs : Date.now();
            sock.fetchMessageHistory(30, m.key, anchorMs).catch(() => {});
          }
        }
      };

      sock.ev.on('messages.upsert', async (event: any) => {
        try {
          if (event?.type !== 'notify' && event?.type !== 'append') return;
          const msgs: any[] = Array.isArray(event?.messages) ? event.messages : [];
          for (const m of msgs) {
            await ingestWhatsAppMessage(m, { isHistorySync: false });
          }
        } catch (err) {
          console.warn('[WhatsApp QR Bridge] messages.upsert handler error:', err);
        }
      });

      // 2-WAY READ SYNC: Clear unread badges immediately when staff read/clear chats on WhatsApp phone or Web!
      const syncClearedWhatsAppChats = async (chatList: any[]) => {
        try {
          if (!Array.isArray(chatList) || chatList.length === 0) return;
          const readPhones: string[] = [];
          let recoveredMsgCount = 0;
          for (const ch of chatList) {
            const jid = String(ch?.id || '');
            if (!jid || jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) {
              continue;
            }
            rememberLidMapping(jid, ch?.pnJid || ch?.lidJid);
            if (Array.isArray(ch?.messages) && ch.messages.length > 0) {
              for (const rawItem of ch.messages.slice(-10)) {
                const msgObj = rawItem?.message?.key ? rawItem.message : rawItem;
                if (msgObj?.key && msgObj?.message) {
                  await ingestWhatsAppMessage(msgObj, { isHistorySync: true });
                  recoveredMsgCount++;
                }
              }
            }
            // Note: In Baileys, unreadCount === -1 means explicitly "Marked as Unread", so only treat === 0 as cleared!
            const cleared =
              ch?.unreadCount === 0 ||
              ch?.markedAsUnread === false;
            if (cleared) {
              const digits = await resolvePhoneDigitsAsync(sock, jid, ch?.pnJid || ch?.lidJid);
              if (digits && digits.length >= 6) {
                readPhones.push(digits);
              }
            }
          }
          if (recoveredMsgCount > 0) {
            try {
              const { bumpSocialStoreVersion } = await import('@/lib/social-inbox-internal');
              const { publishOrderEvent } = await import('@/lib/realtime-bus');
              const version = await bumpSocialStoreVersion();
              await publishOrderEvent({
                type: 'social.updated',
                jobId: `__SOCIAL_WA_CHATSYNC_${Date.now()}`,
                updatedAt: new Date(),
                socialPayload: {
                  kind: 'history_sync' as any,
                  channel: 'whatsapp',
                  version,
                },
              });
            } catch {}
          }
          if (readPhones.length > 0) {
            const { syncExternalReadStatesInternal } = await import('@/lib/social-inbox-internal');
            await syncExternalReadStatesInternal('whatsapp', readPhones, { readByName: 'WhatsApp' });
          }
        } catch (err) {
          console.warn('[WhatsApp QR Bridge] read-state sync error:', err);
        }
      };

      sock.ev.on('chats.update', async (updates: any[]) => {
        await syncClearedWhatsAppChats(updates);
      });

      sock.ev.on('chats.upsert', async (chats: any[]) => {
        await syncClearedWhatsAppChats(chats);
      });

      // Also listen to `messages.update` for `read-self` receipts (when WhatsApp Web / Phone reads an inbound message,
      // Baileys emits status >= 4 (READ/PLAYED) with key.fromMe === false even before App State Sync `chats.update` arrives).
      sock.ev.on('messages.update', async (updates: any[]) => {
        try {
          if (!Array.isArray(updates) || updates.length === 0) return;
          const readPhones = new Set<string>();
          const readMsgIds = new Set<string>();
          for (const item of updates) {
            const key = item?.key;
            const editPayload = item?.update?.message
              ? extractWhatsAppEditedMessagePayload(item.update.message)
              : ({ isEdit: false } as const);
            if (editPayload.isEdit) {
              if (editPayload.editedText && key) {
                const jid = String(key.remoteJid || '');
                if (
                  jid &&
                  jid !== 'status@broadcast' &&
                  !jid.endsWith('@g.us') &&
                  !jid.endsWith('@broadcast') &&
                  !jid.endsWith('@newsletter')
                ) {
                  const digits = await resolvePhoneDigitsAsync(
                    sock,
                    jid,
                    key.remoteJidAlt,
                    [key.participantAlt, key.participant]
                  );
                  let externalContactIdForEdit = digits || '';
                  if (jid.endsWith('@lid')) {
                    const rawLidDigits = extractWhatsAppLidDigits(jid);
                    if (rawLidDigits && (!digits || digits === rawLidDigits)) {
                      const cachedMapped = s.lidToExternalIdMap.get(rawLidDigits) || '';
                      if (cachedMapped) {
                        externalContactIdForEdit = cachedMapped;
                      } else if (!resolveWhatsAppCloudCredentials().isConfigured && rawLidDigits.length >= 14) {
                        externalContactIdForEdit = normalizeWhatsAppLidContactId(jid);
                      } else {
                        externalContactIdForEdit = '';
                      }
                    }
                  }
                  const editIsNonPhone =
                    !externalContactIdForEdit ||
                    isWhatsAppBsuid(externalContactIdForEdit) ||
                    isWhatsAppLidId(externalContactIdForEdit);
                  const editDisplayPhone = editIsNonPhone
                    ? ''
                    : formatDisplayPhone(externalContactIdForEdit, '66');
                  const editedAtIso = item.update.messageTimestamp
                    ? extractWhatsAppMessageTimestampIso({
                        messageTimestamp: item.update.messageTimestamp,
                      })
                    : new Date().toISOString();
                  const { recordWhatsAppMessageEditInternal } = await import(
                    '@/lib/social-inbox-internal'
                  );
                  await recordWhatsAppMessageEditInternal({
                    externalContactId: externalContactIdForEdit,
                    contactPhone: editDisplayPhone || undefined,
                    direction: key.fromMe ? 'outbound' : 'inbound',
                    originalStanzaId:
                      editPayload.targetOriginalMsgId || (key.id ? String(key.id) : undefined),
                    newText: editPayload.editedText,
                    editedAt: editedAtIso,
                    deliveryMethod: 'whatsapp_web_bridge',
                  });
                }
              }
              continue;
            }
            const status = item?.update?.status;
            if (!key) continue;
            if (key.fromMe) {
              if (typeof status === 'number' && status >= 3 && key.id) {
                const extMsgId = String(key.id);
                if (key.remoteJid) {
                  s.retryReceiptTracker.delete(String(key.remoteJid));
                }
                if (s.warnedExternalMsgIds.has(extMsgId)) {
                  s.warnedExternalMsgIds.delete(extMsgId);
                  try {
                    const updatedWarnRows = await prisma.socialMessage.findMany({
                      where: {
                        externalMessageId: extMsgId,
                        externalError: { startsWith: '[WA_RETRY_WARN]' },
                      },
                      select: { id: true, conversationId: true },
                    });
                    if (updatedWarnRows.length > 0) {
                      const nextStatus = status >= 4 ? 'read' : 'delivered';
                      await prisma.socialMessage.updateMany({
                        where: { id: { in: updatedWarnRows.map((r) => r.id) } },
                        data: { externalError: null, status: nextStatus },
                      });
                      const {
                        findSocialConversationById,
                        mapDbRowToMessage,
                        bumpSocialStoreVersion,
                      } = await import('@/lib/social-inbox-internal');
                      const { publishOrderEvent } = await import('@/lib/realtime-bus');
                      const version = await bumpSocialStoreVersion().catch(() => undefined);
                      const lastRow = await prisma.socialMessage.findUnique({
                        where: { id: updatedWarnRows[updatedWarnRows.length - 1].id },
                      });
                      if (lastRow) {
                        const conv = await findSocialConversationById(lastRow.conversationId).catch(
                          () => null
                        );
                        await publishOrderEvent({
                          type: 'social.updated',
                          jobId: `__SOCIAL_WA_RETRY_CLEAR_${lastRow.id}_${Date.now()}`,
                          updatedAt: new Date(),
                          socialPayload: {
                            kind: 'message',
                            conversation: conv ?? undefined,
                            message: mapDbRowToMessage(lastRow),
                            version,
                          },
                        }).catch(() => {});
                      }
                    }
                  } catch (clearErr) {
                    console.warn('[WhatsApp QR Bridge] Failed to clear retry warning on ACK:', clearErr);
                  }
                }
              }
              continue;
            }
            if (typeof status !== 'number' || status < 4) continue;
            const jid = String(key.remoteJid || '');
            if (!jid || jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) {
              continue;
            }
            if (key.id) {
              readMsgIds.add(String(key.id));
            }
            const digits = await resolvePhoneDigitsAsync(
              sock,
              jid,
              key.remoteJidAlt,
              [key.participantAlt, key.participant]
            );
            if (digits && digits.length >= 6) {
              readPhones.add(digits);
            }
          }
          // Fallback: if any message came in under an unresolved @lid, match its conversation directly via messageId
          let readConversationIds: string[] = [];
          if (readMsgIds.size > 0) {
            try {
              const idCandidates = Array.from(readMsgIds).map((id) => `msg_wa_in_${id}`);
              const matchedMsgs = await prisma.socialMessage.findMany({
                where: { id: { in: idCandidates } },
                select: { conversationId: true },
              });
              readConversationIds = Array.from(
                new Set(matchedMsgs.map((m) => m.conversationId).filter(Boolean))
              );
            } catch {}
          }
          if (readPhones.size > 0 || readConversationIds.length > 0) {
            const { syncExternalReadStatesInternal } = await import('@/lib/social-inbox-internal');
            await syncExternalReadStatesInternal('whatsapp', Array.from(readPhones), {
              readConversationIds,
              readByName: 'WhatsApp',
            });
          }
        } catch (err) {
          console.warn('[WhatsApp QR Bridge] messages.update read-self sync error:', err);
        }
      });

      sock.ev.on('messaging-history.set', async (payload: any) => {
        try {
          if (Array.isArray(payload?.contacts) && payload.contacts.length > 0) {
            indexContactsForLid(payload.contacts);
          }
          if (Array.isArray(payload?.chats) && payload.chats.length > 0) {
            for (const ch of payload.chats) {
              rememberLidMapping(ch?.id, ch?.pnJid || ch?.lidJid);
            }
          }
          // Backfill any missed messages from the last 72 hours (e.g. sent during Cloud Run restart/deploy or while QR was unlinked)
          if (Array.isArray(payload?.messages) && payload.messages.length > 0) {
            const cutoffMs = Date.now() - 72 * 60 * 60 * 1000;
            const recentMsgs = payload.messages
              .filter((m: any) => {
                if (!m?.message || !m?.key) return false;
                const tsIso = extractWhatsAppMessageTimestampIso(m);
                return new Date(tsIso).getTime() >= cutoffMs;
              })
              .sort(
                (a: any, b: any) =>
                  new Date(extractWhatsAppMessageTimestampIso(a)).getTime() -
                  new Date(extractWhatsAppMessageTimestampIso(b)).getTime()
              )
              .slice(-800);
            for (const m of recentMsgs) {
              await ingestWhatsAppMessage(m, { isHistorySync: true });
            }
            // Broadcast a live social.updated refresh event after history backfill completes
            // so open browser tabs immediately see all backfilled replies without manual reload!
            try {
              const { bumpSocialStoreVersion } = await import('@/lib/social-inbox-internal');
              const { publishOrderEvent } = await import('@/lib/realtime-bus');
              const version = await bumpSocialStoreVersion();
              await publishOrderEvent({
                type: 'social.updated',
                jobId: `__SOCIAL_WA_HISTORY_${Date.now()}`,
                updatedAt: new Date(),
                socialPayload: {
                  kind: 'history_sync' as any,
                  channel: 'whatsapp',
                  version,
                },
              });
            } catch {}
          }
          if (Array.isArray(payload?.chats) && payload.chats.length > 0) {
            await syncClearedWhatsAppChats(payload.chats);
          }
        } catch (err) {
          console.warn('[WhatsApp QR Bridge] messaging-history.set handler error:', err);
        }
      });

      // Read-only Retry-Storm detector: flags outbound WA QR messages in Social Inbox when the
      // customer's phone keeps sending Signal retry receipts (meaning "Waiting for this message" E2EE failure).
      if (typeof (sock as any)?.ws?.on === 'function') {
        (sock as any).ws.on('CB:receipt', async (node: any) => {
          try {
            if (node?.attrs?.type !== 'retry') return;
            const fromAttr = String(node.attrs.from || '');
            const participantAttr = String(node.attrs.participant || '');
            const peerJid = participantAttr || fromAttr;
            if (
              !peerJid ||
              fromAttr.endsWith('@g.us') ||
              fromAttr.endsWith('@broadcast') ||
              fromAttr.endsWith('@newsletter') ||
              fromAttr === 'status@broadcast'
            ) {
              return;
            }
            const peerUserDigits = peerJid.split('@')[0].split(':')[0].trim();
            const mePnUser = String(sock.user?.id || '').split('@')[0].split(':')[0].trim();
            const meLidUser = String(sock.user?.lid || '').split('@')[0].split(':')[0].trim();
            if (!peerUserDigits || peerUserDigits === mePnUser || (meLidUser && peerUserDigits === meLidUser)) {
              return;
            }

            const contentArr = Array.isArray(node.content) ? node.content : [];
            const retryChild = contentArr.find((c: any) => c?.tag === 'retry');
            const retryCount = Number(retryChild?.attrs?.count) || 1;
            const msgIdSet = new Set<string>();
            if (node.attrs.id) msgIdSet.add(String(node.attrs.id));
            const listContainer = contentArr.find((c: any) => c?.tag === 'list') || contentArr[0];
            if (Array.isArray(listContainer?.content)) {
              for (const child of listContainer.content) {
                if (child?.tag === 'item' && child?.attrs?.id) {
                  msgIdSet.add(String(child.attrs.id));
                }
              }
            }
            const msgIds = Array.from(msgIdSet).filter(Boolean);
            const nowMs = Date.now();
            const WINDOW_MS = 10 * 60 * 1000;

            let tracker = s.retryReceiptTracker.get(peerJid);
            if (!tracker || nowMs - tracker.lastAtMs > WINDOW_MS) {
              tracker = {
                count: 0,
                msgIds: new Set<string>(),
                firstAtMs: nowMs,
                lastAtMs: nowMs,
                alertedMsgIds: new Set<string>(),
                maxAlertedCount: 0,
              };
            }
            tracker.count += 1;
            tracker.lastAtMs = nowMs;
            for (const id of msgIds) tracker.msgIds.add(id);
            s.retryReceiptTracker.set(peerJid, tracker);
            while (s.retryReceiptTracker.size > 500) {
              const oldest = s.retryReceiptTracker.keys().next().value;
              if (oldest) s.retryReceiptTracker.delete(oldest);
              else break;
            }

            const effectiveCount = Math.max(retryCount, tracker.count);
            if (effectiveCount < 2) return;

            const hasUnalertedId = msgIds.some((id) => !tracker!.alertedMsgIds.has(id));
            const escalatedEnough = effectiveCount - tracker.maxAlertedCount >= 2;
            if (!hasUnalertedId && !escalatedEnough) return;

            for (const id of msgIds) tracker.alertedMsgIds.add(id);
            tracker.maxAlertedCount = effectiveCount;

            const warningText = `[WA_RETRY_WARN] ลูกค้าอาจไม่เห็นข้อความนี้ (มือถือลูกค้าถอดรหัสไม่ผ่าน - Retry x${effectiveCount}) แนะนำกดส่งซ้ำผ่าน WA App`;

            let matchedMessages: Array<{
              id: string;
              conversationId: string;
              externalMessageId: string | null;
            }> = [];

            if (tracker.msgIds.size > 0) {
              matchedMessages = await prisma.socialMessage.findMany({
                where: {
                  channel: 'whatsapp',
                  direction: 'outbound',
                  externalMessageId: { in: Array.from(tracker.msgIds) },
                },
                select: { id: true, conversationId: true, externalMessageId: true },
              });
            }

            // Resolve conversation by phone/LID so a burst of welcome bubbles in the last 15 mins are all flagged together
            let resolvedExtId = '';
            const resolvedDigits = await resolvePhoneDigitsAsync(
              sock,
              peerJid,
              node?.attrs?.sender_pn,
              []
            ).catch(() => '');
            if (resolvedDigits && resolvedDigits.length >= 6) {
              resolvedExtId = resolvedDigits;
            }
            if (peerJid.endsWith('@lid')) {
              const lidKey = extractWhatsAppLidDigits(peerJid);
              const mappedExt = lidKey ? s.lidToExternalIdMap.get(lidKey) : '';
              if (mappedExt) resolvedExtId = mappedExt;
            }

            const targetConvIds = new Set<string>(matchedMessages.map((m) => m.conversationId));
            if (targetConvIds.size === 0 && resolvedExtId) {
              const cleanDigits = resolvedExtId.replace(/\D/g, '');
              const convCandidates = await prisma.socialConversation.findMany({
                where: {
                  channel: 'whatsapp',
                  OR: [
                    { externalContactId: resolvedExtId },
                    ...(cleanDigits
                      ? [
                          { externalContactId: cleanDigits },
                          { externalContactId: `+${cleanDigits}` },
                          ...(cleanDigits.length >= 9
                            ? [{ externalContactId: { endsWith: cleanDigits.slice(-9) } }]
                            : []),
                        ]
                      : []),
                  ],
                },
                select: { id: true, externalContactId: true },
                take: 10,
              });
              for (const c of convCandidates) {
                const cDigits = String(c.externalContactId || '').replace(/\D/g, '');
                if (
                  c.externalContactId === resolvedExtId ||
                  (cleanDigits.length >= 9 &&
                    (cDigits === cleanDigits || cDigits.endsWith(cleanDigits.slice(-9))))
                ) {
                  targetConvIds.add(c.id);
                }
              }
            }

            if (targetConvIds.size > 0) {
              const recentBurstMsgs = await prisma.socialMessage.findMany({
                where: {
                  conversationId: { in: Array.from(targetConvIds) },
                  channel: 'whatsapp',
                  direction: 'outbound',
                  deliveryMethod: 'whatsapp_gateway_api',
                  createdAt: { gte: new Date(nowMs - 15 * 60 * 1000) },
                },
                select: { id: true, conversationId: true, externalMessageId: true, status: true },
              });
              const seenIds = new Set(matchedMessages.map((m) => m.id));
              for (const rm of recentBurstMsgs) {
                if (rm.status !== 'read' && rm.status !== 'failed' && !seenIds.has(rm.id)) {
                  seenIds.add(rm.id);
                  matchedMessages.push({
                    id: rm.id,
                    conversationId: rm.conversationId,
                    externalMessageId: rm.externalMessageId,
                  });
                }
              }
            }

            if (matchedMessages.length === 0) return;

            const idsToUpdate = matchedMessages.map((m) => m.id);
            await prisma.socialMessage.updateMany({
              where: {
                id: { in: idsToUpdate },
                status: { notIn: ['failed', 'read'] },
              },
              data: { externalError: warningText },
            });

            for (const m of matchedMessages) {
              if (m.externalMessageId) {
                s.warnedExternalMsgIds.add(m.externalMessageId);
                while (s.warnedExternalMsgIds.size > 500) {
                  const oldest = s.warnedExternalMsgIds.values().next().value;
                  if (oldest) s.warnedExternalMsgIds.delete(oldest);
                  else break;
                }
              }
            }

            const {
              findSocialConversationById,
              mapDbRowToMessage,
              bumpSocialStoreVersion,
            } = await import('@/lib/social-inbox-internal');
            const { publishOrderEvent } = await import('@/lib/realtime-bus');
            const version = await bumpSocialStoreVersion().catch(() => undefined);
            const latestRow = await prisma.socialMessage.findFirst({
              where: { id: { in: idsToUpdate } },
              orderBy: { createdAt: 'desc' },
            });
            if (latestRow) {
              const conv = await findSocialConversationById(latestRow.conversationId).catch(() => null);
              await publishOrderEvent({
                type: 'social.updated',
                jobId: `__SOCIAL_WA_RETRY_WARN_${latestRow.id}_${effectiveCount}`,
                updatedAt: new Date(),
                socialPayload: {
                  kind: 'message',
                  conversation: conv ?? undefined,
                  message: mapDbRowToMessage(latestRow),
                  version,
                },
              }).catch(() => {});
            }
          } catch (retryDetectErr) {
            console.warn('[WhatsApp QR Bridge] Retry-storm detector error:', retryDetectErr);
          }
        });
      }

      // Wait briefly up to 3.5s so if QR is generated immediately, the first call already returns it
      for (let i = 0; i < 14; i++) {
        if (s.state.status === 'qr_ready' || s.state.status === 'connected') {
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }

      return { ...s.state };
    } catch (err: any) {
      s.state = {
        status: 'disconnected',
        qrDataUrl: null,
        connectedPhone: null,
        connectedName: null,
        lastError: err?.message || 'Failed to start WhatsApp QR engine',
        updatedAt: new Date().toISOString(),
      };
      return { ...s.state };
    } finally {
      s.startingPromise = null;
    }
  })();

  return s.startingPromise;
}

export async function disconnectWhatsAppQrSession(clearFiles = true): Promise<WhatsAppQrState> {
  if (isLiveMessagingDisabled()) {
    return {
      status: 'disconnected',
      qrDataUrl: null,
      connectedPhone: null,
      connectedName: null,
      lastError: getLiveMessagingDisabledReason('WhatsApp'),
      updatedAt: new Date().toISOString(),
    };
  }
  const s = getSingleton();
  s.consecutiveCloseFailures = 0;
  cancelPendingBackupTimer();
  stopLeaseHeartbeat();
  cleanupRelayPgClient();
  await releaseSocketLeaseInDb();
  await clearPendingQrInDb();
  if (s.sock) {
    try {
      if (typeof s.sock.logout === 'function') {
        await Promise.race([
          s.sock.logout(),
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ]);
      }
    } catch {}
    try {
      s.sock.end?.(undefined);
    } catch {}
    s.sock = null;
  }
  if (clearFiles) {
    await clearAuthFromDiskAndDb();
  }
  s.state = {
    status: 'disconnected',
    qrDataUrl: null,
    connectedPhone: null,
    connectedName: null,
    lastError: null,
    updatedAt: new Date().toISOString(),
  };
  return { ...s.state };
}

function cleanupRelayPgClient(): void {
  const s = getSingleton();
  if (s.relayKeepaliveTimer) {
    clearInterval(s.relayKeepaliveTimer);
    s.relayKeepaliveTimer = null;
  }
  const c = s.relayPgClient;
  s.relayPgClient = null;
  if (c) {
    c.removeAllListeners();
    c.end().catch(() => {});
  }
}

async function ensureRelayPgListenerStarted(): Promise<void> {
  if (isLiveMessagingDisabled()) return;
  const s = getSingleton();
  if (s.relayPgClient) return;
  if (s.relayConnectingPromise) return s.relayConnectingPromise;

  const connStr = process.env.DIRECT_URL || process.env.DATABASE_URL || '';
  if (!connStr) return;

  s.relayConnectingPromise = (async () => {
    try {
      const isLocalOrSocket =
        connStr.includes('localhost') ||
        connStr.includes('127.0.0.1') ||
        connStr.includes('/cloudsql/');
      const client = new PgClient({
        connectionString: connStr,
        ssl: isLocalOrSocket ? false : { rejectUnauthorized: false },
        keepAlive: true,
        connectionTimeoutMillis: 8000,
      });

      client.on('notification', async (msg) => {
        if (msg.channel !== PG_QR_RELAY_CHANNEL || !msg.payload) return;
        try {
          const parsed = JSON.parse(msg.payload);
          if (!parsed || typeof parsed !== 'object') return;

          if (parsed.kind === 'ack' && parsed.requestId) {
            const waiter = s.pendingRelayWaiters.get(String(parsed.requestId));
            if (waiter) {
              s.pendingRelayWaiters.delete(String(parsed.requestId));
              waiter({
                ok: Boolean(parsed.ok),
                error: parsed.error || undefined,
                ...(parsed.externalMessageId
                  ? { externalMessageId: String(parsed.externalMessageId) }
                  : {}),
                ...(parsed.notOnWhatsApp ? { notOnWhatsApp: true } : {}),
                ...(parsed.uncertain ? { uncertain: true } : {}),
              });
            }
            return;
          }

          if (parsed.kind === 'mark_read' && parsed.phone) {
            if (s.sock && s.state.status === 'connected') {
              const rawKey = String(parsed.phone).trim();
              const digits = rawKey.replace(/\D/g, '');
              const lastKey = s.lastInboundKeys.get(rawKey) || s.lastInboundKeys.get(digits);
              if (lastKey && typeof s.sock.readMessages === 'function') {
                await s.sock.readMessages([lastKey]).catch(() => {});
                s.lastInboundKeys.delete(rawKey);
                s.lastInboundKeys.delete(digits);
              }
            }
            return;
          }

          if (parsed.kind === 'req' && parsed.requestId) {
            if (!s.sock || s.state.status !== 'connected') return;
            if (parsed.targetInstanceId && parsed.targetInstanceId !== s.instanceId) return;

            const reqId = String(parsed.requestId);
            const reqKey = `wa_qr_relay_req_${reqId}`;
            const resKey = `wa_qr_relay_res_${reqId}`;
            const row = await prisma.setting.findUnique({ where: { key: reqKey } });
            if (!row?.value) return;

            // Atomic claim: exactly one side deletes the request row — this holder (=> MUST send)
            // or the requester on timeout (=> cancelled, requester may safely fall back to Cloud API).
            // Prevents the customer receiving the same message twice (QR late + Cloud fallback).
            const claim = await prisma.setting.deleteMany({ where: { key: reqKey } });
            if (claim.count !== 1) return;

            const sendParams = JSON.parse(row.value);
            const sendRes = await executeLocalWhatsAppQrSend(sendParams);
            const resJson = JSON.stringify(sendRes);

            await prisma.setting.upsert({
              where: { key: resKey },
              update: { value: resJson },
              create: { key: resKey, value: resJson },
            });
            const cleanupResTimer = setTimeout(() => {
              void prisma.setting.deleteMany({ where: { key: resKey } }).catch(() => {});
            }, 60_000);
            (cleanupResTimer as any)?.unref?.();

            const ackPayload = JSON.stringify({
              kind: 'ack',
              requestId: reqId,
              ok: sendRes.ok,
              error: sendRes.error,
              ...(sendRes.externalMessageId
                ? { externalMessageId: sendRes.externalMessageId }
                : {}),
              ...(sendRes.notOnWhatsApp ? { notOnWhatsApp: true } : {}),
              ...(sendRes.uncertain ? { uncertain: true } : {}),
            });
            await prisma.$executeRaw`SELECT pg_notify(${PG_QR_RELAY_CHANNEL}, ${ackPayload})`.catch(
              () => {}
            );

            if (sendParams?.messageId && !sendRes.uncertain) {
              void reconcileLateWhatsAppQrRelayResult(String(sendParams.messageId), sendRes);
            }
          }
        } catch (err) {
          console.warn('[WhatsApp QR Relay] Notification handler error:', err);
        }
      });

      client.on('error', () => {
        cleanupRelayPgClient();
        if (s.sock && s.state.status === 'connected') {
          setTimeout(() => ensureRelayPgListenerStarted().catch(() => {}), 2500);
        }
      });

      client.on('end', () => {
        cleanupRelayPgClient();
        if (s.sock && s.state.status === 'connected') {
          setTimeout(() => ensureRelayPgListenerStarted().catch(() => {}), 2500);
        }
      });

      await client.connect();
      await client.query(`LISTEN ${PG_QR_RELAY_CHANNEL}`);
      s.relayPgClient = client;

      const kt = setInterval(() => {
        if (s.relayPgClient) {
          s.relayPgClient.query('SELECT 1').catch(() => {
            cleanupRelayPgClient();
            if (s.sock && s.state.status === 'connected') {
              setTimeout(() => ensureRelayPgListenerStarted().catch(() => {}), 2000);
            }
          });
        }
      }, 25_000);
      (kt as any)?.unref?.();
      s.relayKeepaliveTimer = kt;
    } catch {
      cleanupRelayPgClient();
    } finally {
      s.relayConnectingPromise = null;
    }
  })();

  return s.relayConnectingPromise;
}

export interface WhatsAppQrSendResult {
  ok: boolean;
  error?: string;
  externalMessageId?: string;
  notOnWhatsApp?: boolean;
  /**
   * The live QR holder accepted (claimed) the message but no result arrived in time.
   * It may already be delivered — callers MUST NOT fall back to Cloud API (would duplicate the message).
   */
  uncertain?: boolean;
}

async function reconcileLateWhatsAppQrRelayResult(
  messageId: string,
  sendRes: { ok: boolean; error?: string; externalMessageId?: string }
): Promise<void> {
  try {
    const cleanId = (messageId || '').trim();
    if (!cleanId) return;

    const retryDelays = [0, 1500, 3500];
    let row: any = null;
    for (const delayMs of retryDelays) {
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      row = await prisma.socialMessage
        .findUnique({ where: { id: cleanId } })
        .catch(() => null);
      if (row) break;
    }

    if (!row) return;
    if (
      row.deliveryMethod !== 'whatsapp_gateway_api' ||
      row.status !== 'sent' ||
      !row.externalError
    ) {
      return;
    }

    const updatedRow = await prisma.socialMessage.update({
      where: { id: cleanId },
      data: sendRes.ok
        ? {
            status: 'delivered',
            externalError: null,
            ...(sendRes.externalMessageId ? { externalMessageId: sendRes.externalMessageId } : {}),
          }
        : {
            status: 'failed',
            externalError: sendRes.error || 'WhatsApp QR send failed',
          },
    });

    const {
      mapDbRowToMessage,
      findSocialConversationById,
      bumpSocialStoreVersion,
    } = await import('@/lib/social-inbox-internal');
    const updatedMsg = mapDbRowToMessage(updatedRow);
    const conv = await findSocialConversationById(updatedMsg.conversationId).catch(() => null);
    const version = await bumpSocialStoreVersion().catch(() => undefined);

    try {
      const { publishOrderEvent } = await import('@/lib/realtime-bus');
      await publishOrderEvent({
        type: 'social.updated',
        jobId: `__SOCIAL_QR_RECONCILE_${updatedMsg.id}_${updatedMsg.status}`,
        updatedAt: new Date(),
        socialPayload: {
          kind: 'message',
          conversation: conv ?? undefined,
          message: updatedMsg,
          version,
        },
      });
    } catch {}
  } catch (err) {
    console.warn('[WhatsApp QR Relay] Late reconciliation error:', err);
  }
}

async function relayWhatsAppQrSendToActiveInstance(
  params: {
    phone: string;
    countryCode?: string;
    text?: string;
    attachments?: SocialMessageAttachment[];
    messageId?: string;
    skipOnWhatsAppCheck?: boolean;
  },
  targetInstanceId: string,
  timeoutMs = 4000,
  hasAttachments = false
): Promise<WhatsAppQrSendResult> {
  const s = getSingleton();
  const requestId = crypto.randomUUID();
  const reqKey = `wa_qr_relay_req_${requestId}`;
  const resKey = `wa_qr_relay_res_${requestId}`;
  let requestCreated = false;

  // Wait for the holder's result via PG ack (fast) or DB poll (fallback). Resolves null on timeout.
  const waitForResult = (waitMs: number) =>
    new Promise<WhatsAppQrSendResult | null>((resolve) => {
      let settled = false;
      let pollTimer: ReturnType<typeof setInterval> | null = null;
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = (res: WhatsAppQrSendResult | null) => {
        if (settled) return;
        settled = true;
        if (pollTimer) clearInterval(pollTimer);
        if (killTimer) clearTimeout(killTimer);
        s.pendingRelayWaiters.delete(requestId);
        resolve(res);
      };
      s.pendingRelayWaiters.set(requestId, (res) => finish(res));
      pollTimer = setInterval(async () => {
        try {
          const resRow = await prisma.setting.findUnique({ where: { key: resKey } });
          if (resRow?.value) finish(JSON.parse(resRow.value));
        } catch {}
      }, 250);
      killTimer = setTimeout(() => finish(null), waitMs);
    });

  try {
    ensureRelayPgListenerStarted().catch(() => {});

    await prisma.setting.create({
      data: { key: reqKey, value: JSON.stringify(params) },
    });
    requestCreated = true;

    const notifyPayload = JSON.stringify({ kind: 'req', requestId, targetInstanceId });
    await prisma.$executeRaw`SELECT pg_notify(${PG_QR_RELAY_CHANNEL}, ${notifyPayload})`;

    const first = await waitForResult(timeoutMs);
    if (first) return first;

    // Timed out: try to cancel. If we delete the request row, the holder never claimed it,
    // so it will never send — safe for the caller to fall back to Cloud API.
    const cancel = await prisma.setting.deleteMany({ where: { key: reqKey } });
    if (cancel.count === 1) {
      return { ok: false, error: 'WhatsApp QR relay timed out (not sent)' };
    }

    // The holder already claimed the message and is sending it (e.g. large attachment upload).
    const lateWaitMs = hasAttachments ? 25_000 : 15_000;
    const late = await waitForResult(lateWaitMs);
    if (late) return late;
    return {
      ok: false,
      uncertain: true,
      error: 'ส่งผ่าน WhatsApp QR แล้ว แต่ยังไม่ได้รับผลยืนยัน (ไม่ส่งซ้ำทาง Cloud API เพื่อกันลูกค้าได้ข้อความซ้ำ)',
    };
  } catch (err: any) {
    // If we never created the request, or we can still delete it, the holder never claimed it
    // => safe for the caller to fall back. Otherwise the holder may be sending it right now.
    if (!requestCreated) {
      return { ok: false, error: err?.message || 'WhatsApp QR relay failed' };
    }
    const cancel = await prisma.setting
      .deleteMany({ where: { key: reqKey } })
      .catch(() => ({ count: 0 }));
    return {
      ok: false,
      uncertain: cancel.count === 1 ? undefined : true,
      error: err?.message || 'WhatsApp QR relay failed',
    };
  } finally {
    s.pendingRelayWaiters.delete(requestId);
    await prisma.setting
      .deleteMany({ where: { key: { in: [reqKey, resKey] } } })
      .catch(() => {});
  }
}

async function ensureWhatsAppQrReadyForSend(timeoutMs = 12000): Promise<boolean> {
  const s = getSingleton();
  if (s.state.status === 'connected' && s.sock) {
    return true;
  }

  // Never steal a healthy QR socket from another Cloud Run instance!
  const lease = await readSocketLeaseFromDb(2000);
  if (isAnotherInstanceActivelyHoldingLease(lease)) {
    return false;
  }

  const meta = await readSavedCredsMetadata();
  if (!meta.hasCreds && s.state.status !== 'connecting') {
    return false;
  }

  const lastHolderWasOther = Boolean(lease?.instanceId && lease.instanceId !== s.instanceId);
  s.replacedByAnotherInstance = false;
  if (!s.startingPromise && (!s.sock || s.state.status !== 'connected')) {
    startWhatsAppQrConnection(false, lastHolderWasOther).catch(() => {});
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (s.state.status === 'connected' && s.sock) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 50));
  }

  return Boolean(s.state.status === 'connected' && s.sock);
}

async function sendBaileysMessageWithTimeout(
  sock: any,
  jid: string,
  payload: any,
  timeoutMs = 25_000
): Promise<any> {
  const isMediaPayload = Boolean(
    payload && (payload.image || payload.video || payload.document)
  );
  const attemptSend = () =>
    Promise.race([
      sock.sendMessage(jid, payload),
      new Promise((_, reject) => {
        const t = setTimeout(() => {
          const err = new Error(`WhatsApp QR sendMessage timed out after ${timeoutMs}ms`);
          (err as any).isSendTimeout = true;
          reject(err);
        }, timeoutMs);
        (t as any)?.unref?.();
      }),
    ]);

  try {
    return await attemptSend();
  } catch (err: any) {
    const isTransientMediaUploadErr =
      isMediaPayload &&
      !err?.isSendTimeout &&
      /fetch failed|ECONNRESET|EAI_AGAIN|socket hang up|UND_ERR_/i.test(String(err?.message || ''));
    if (!isTransientMediaUploadErr) {
      throw err;
    }
    await new Promise((r) => setTimeout(r, 600));
    return await attemptSend();
  }
}

async function executeLocalWhatsAppQrSend(params: {
  phone: string;
  countryCode?: string;
  text?: string;
  attachments?: SocialMessageAttachment[];
  messageId?: string;
  skipOnWhatsAppCheck?: boolean;
}): Promise<WhatsAppQrSendResult> {
  const s = getSingleton();
  if (!s.sock || s.state.status !== 'connected') {
    return { ok: false, error: 'WhatsApp QR session is not connected on this instance' };
  }

  try {
    const rawTarget = String(params.phone || '').trim();
    let jid = '';
    if (isWhatsAppLidId(rawTarget)) {
      const lidDigits = extractWhatsAppLidDigits(rawTarget);
      if (!lidDigits || lidDigits.length < 6) {
        return { ok: false, error: 'Invalid WhatsApp LID' };
      }
      jid = `${lidDigits}@lid`;
    } else if (isWhatsAppBsuid(rawTarget)) {
      const mappedLid = s.externalIdToLidMap.get(rawTarget);
      if (!mappedLid) {
        return { ok: false, error: 'No cached WhatsApp LID for BSUID' };
      }
      jid = `${mappedLid}@lid`;
    } else {
      const e164 = formatPhoneForWhatsApp(rawTarget, params.countryCode || '66');
      if (!e164 || e164.length < 7) {
        return { ok: false, error: 'Invalid WhatsApp phone number' };
      }
      jid = `${e164}@s.whatsapp.net`;

      // Pre-check whether this phone number is registered on WhatsApp (only when not already known)
      let knownLid = s.externalIdToLidMap.has(e164);
      if (!knownLid) {
        for (const mappedPhone of s.lidToPhoneMap.values()) {
          if (mappedPhone === e164) {
            knownLid = true;
            break;
          }
        }
      }
      if (!knownLid && !params.skipOnWhatsAppCheck) {
        const nowMs = Date.now();
        const cachedCheck = s.onWhatsAppCache.get(e164);
        const cacheTtlMs = cachedCheck?.exists ? 24 * 60 * 60 * 1000 : 30 * 60 * 1000;
        if (cachedCheck && nowMs - cachedCheck.checkedAtMs < cacheTtlMs) {
          if (!cachedCheck.exists) {
            return {
              ok: false,
              notOnWhatsApp: true,
              error: 'เบอร์นี้ไม่ได้ลงทะเบียน WhatsApp (ไม่พบบัญชีบน WhatsApp)',
            };
          }
        } else if (typeof s.sock.onWhatsApp === 'function') {
          try {
            const checkRes = await Promise.race([
              s.sock.onWhatsApp(jid),
              new Promise<null>((r) => setTimeout(() => r(null), 3000)),
            ]);
            if (Array.isArray(checkRes)) {
              const exists = Boolean(checkRes.length > 0 && checkRes[0]?.exists);
              s.onWhatsAppCache.set(e164, { exists, checkedAtMs: nowMs });
              while (s.onWhatsAppCache.size > 2000) {
                const oldest = s.onWhatsAppCache.keys().next().value;
                if (oldest) s.onWhatsAppCache.delete(oldest);
                else break;
              }
              if (!exists) {
                return {
                  ok: false,
                  notOnWhatsApp: true,
                  error: 'เบอร์นี้ไม่ได้ลงทะเบียน WhatsApp (ไม่พบบัญชีบน WhatsApp)',
                };
              }
            }
          } catch {
            // Non-fatal: transient USync error falls through to sendMessage
          }
        }
      }
    }
    const text = (params.text || '').trim();
    const imageAtts = (params.attachments || []).filter((a) => a.type === 'image' && a.url);
    const videoAtts = (params.attachments || []).filter((a) => a.type === 'video' && a.url);
    const fileAtts = (params.attachments || []).filter((a) => a.type === 'file' && a.url);

    const loadAttachmentBuffer = async (urlStr: string): Promise<Buffer | null> => {
      if (urlStr.startsWith('data:')) {
        const commaIdx = urlStr.indexOf(',');
        if (commaIdx > -1) return Buffer.from(urlStr.slice(commaIdx + 1), 'base64');
      } else if (urlStr.startsWith('/uploads/')) {
        const rel = urlStr.replace(/^\/+/, '');
        const candidates = [
          path.resolve(process.cwd(), 'storage', rel),
          path.resolve(process.cwd(), 'public', rel),
        ];
        const found = candidates.find((p) => fs.existsSync(p));
        if (found) return fs.promises.readFile(found);
      } else {
        if (urlStr.startsWith('https://storage.googleapis.com/')) {
          const gcsBuf = await downloadBufferFromGcs(urlStr).catch(() => null);
          if (gcsBuf) return gcsBuf;
        }
        if (urlStr.startsWith('http://') || urlStr.startsWith('https://')) {
          for (let attempt = 1; attempt <= 2; attempt++) {
            try {
              const res = await fetch(urlStr, {
                signal: AbortSignal.timeout(15_000),
              });
              if (res.ok) {
                return Buffer.from(await res.arrayBuffer());
              }
              if (res.status < 500) break;
            } catch {
              // retry once on transient network / timeout error
            }
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 500));
            }
          }
        }
      }
      return null;
    };

    if (imageAtts.length > 0 || videoAtts.length > 0 || fileAtts.length > 0) {
      // Pre-load all attachment buffers BEFORE sending any text so a failed download never sends partial text
      const loadedImages: Array<{ att: SocialMessageAttachment; buf: Buffer }> = [];
      for (const att of imageAtts) {
        const buf = await loadAttachmentBuffer((att.url || '').trim());
        if (buf) loadedImages.push({ att, buf });
      }
      const loadedVideos: Array<{ att: SocialMessageAttachment; buf: Buffer }> = [];
      for (const att of videoAtts) {
        const buf = await loadAttachmentBuffer((att.url || '').trim());
        if (buf) loadedVideos.push({ att, buf });
      }
      const loadedFiles: Array<{ att: SocialMessageAttachment; buf: Buffer }> = [];
      for (const att of fileAtts) {
        const buf = await loadAttachmentBuffer((att.url || '').trim());
        if (buf) loadedFiles.push({ att, buf });
      }

      if (loadedImages.length === 0 && loadedVideos.length === 0 && loadedFiles.length === 0) {
        return {
          ok: false,
          error: 'Failed to download attachment image/file for WhatsApp QR',
        };
      }

      let captionSent = false;
      let sentMediaCount = 0;
      let lastSentId: string | undefined;
      for (const { buf } of loadedImages) {
        const caption = !captionSent && text ? text : undefined;
        if (caption) captionSent = true;
        const sent = await sendBaileysMessageWithTimeout(s.sock, jid, {
          image: buf,
          ...(caption ? { caption } : {}),
        });
        if (sent?.key?.id) lastSentId = String(sent.key.id);
        sentMediaCount++;
        rememberSentBaileysMessage(sent);
      }
      for (const { buf } of loadedVideos) {
        const caption = !captionSent && text ? text : undefined;
        if (caption) captionSent = true;
        const sent = await sendBaileysMessageWithTimeout(s.sock, jid, {
          video: buf,
          mimetype: 'video/mp4',
          ...(caption ? { caption } : {}),
        });
        if (sent?.key?.id) lastSentId = String(sent.key.id);
        sentMediaCount++;
        rememberSentBaileysMessage(sent);
      }
      for (const { att, buf } of loadedFiles) {
        const caption = !captionSent && text ? text : undefined;
        if (caption) captionSent = true;
        const fileName = att.name || 'document.pdf';
        const lowerName = fileName.toLowerCase();
        const mimetype = lowerName.endsWith('.pdf')
          ? 'application/pdf'
          : lowerName.endsWith('.xlsx')
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : lowerName.endsWith('.csv')
          ? 'text/csv'
          : 'application/octet-stream';
        const sent = await sendBaileysMessageWithTimeout(s.sock, jid, {
          document: buf,
          mimetype,
          fileName,
          ...(caption ? { caption } : {}),
        });
        if (sent?.key?.id) lastSentId = String(sent.key.id);
        sentMediaCount++;
        rememberSentBaileysMessage(sent);
      }
      if (!captionSent && text) {
        const sent = await sendBaileysMessageWithTimeout(s.sock, jid, { text });
        if (sent?.key?.id) lastSentId = String(sent.key.id);
        rememberSentBaileysMessage(sent);
      }
      if (sentMediaCount === 0) {
        return {
          ok: false,
          error: 'Failed to load or send attachment via WhatsApp QR',
        };
      }
      return { ok: true, externalMessageId: lastSentId };
    }

    if (text) {
      const sent = await sendBaileysMessageWithTimeout(s.sock, jid, { text });
      const lastSentId = sent?.key?.id ? String(sent.key.id) : undefined;
      rememberSentBaileysMessage(sent);
      return { ok: true, externalMessageId: lastSentId };
    }

    return { ok: false, error: 'Nothing to send' };
  } catch (err: any) {
    console.warn('[WhatsApp QR Bridge] Send error:', err);
    if (err?.isSendTimeout) {
      return {
        ok: false,
        uncertain: true,
        error: 'ส่งผ่าน WhatsApp QR แล้ว แต่ยังไม่ได้รับผลยืนยัน (ไม่ส่งซ้ำทาง Cloud API เพื่อกันลูกค้าได้ข้อความซ้ำ)',
      };
    }
    return { ok: false, error: err?.message || 'WhatsApp direct send failed' };
  }
}

export async function sendDirectWhatsAppQrMessage(params: {
  phone: string;
  countryCode?: string;
  text?: string;
  attachments?: SocialMessageAttachment[];
  messageId?: string;
  skipOnWhatsAppCheck?: boolean;
}): Promise<WhatsAppQrSendResult> {
  if (isLiveMessagingDisabled()) {
    return { ok: false, error: getLiveMessagingDisabledReason('WhatsApp') };
  }
  const s = getSingleton();

  // 1. Fast path: this Cloud Run instance holds the open WhatsApp QR socket
  if (s.state.status === 'connected' && s.sock) {
    return executeLocalWhatsAppQrSend(params);
  }

  // 2. Multi-instance non-stealing path: relay via PG LISTEN/NOTIFY to whichever instance holds the live socket!
  const lease = await readSocketLeaseFromDb(2000);
  if (isAnotherInstanceActivelyHoldingLease(lease)) {
    const hasAttachments = Boolean(params.attachments && params.attachments.length > 0);
    return relayWhatsAppQrSendToActiveInstance(params, lease!.instanceId, 4000, hasAttachments);
  }

  // 3. No active holder anywhere: reclaim socket locally and send
  const ready = await ensureWhatsAppQrReadyForSend(12000);
  if (!ready || !s.sock) {
    return { ok: false, error: 'WhatsApp QR session is not connected' };
  }
  return executeLocalWhatsAppQrSend(params);
}

/**
 * 2-way read sync: when staff read a WhatsApp chat in our Omnichannel Hub,
 * send the read receipt back to the linked WhatsApp device so both stay in sync.
 */
export async function markWhatsAppChatReadOnDevice(phoneOrExtId?: string | null): Promise<void> {
  if (isLiveMessagingDisabled()) return;
  try {
    if (!phoneOrExtId) return;
    const rawKey = String(phoneOrExtId).trim();
    const isNonPhone = isWhatsAppBsuid(rawKey) || isWhatsAppLidId(rawKey);
    const digits = isNonPhone ? '' : rawKey.replace(/\D/g, '');
    const lookupKey = isNonPhone ? rawKey : digits;
    if (!lookupKey || (!isNonPhone && digits.length < 7)) return;

    const s = getSingleton();
    if (s.sock && s.state.status === 'connected') {
      const lastKey = s.lastInboundKeys.get(lookupKey);
      if (lastKey && typeof s.sock.readMessages === 'function') {
        await s.sock.readMessages([lastKey]);
        s.lastInboundKeys.delete(lookupKey);
      }
      return;
    }

    // If another Cloud Run instance holds the live QR socket, forward the read-receipt signal to it
    const lease = await readSocketLeaseFromDb(5000);
    if (isAnotherInstanceActivelyHoldingLease(lease)) {
      const payload = JSON.stringify({ kind: 'mark_read', phone: lookupKey });
      await prisma.$executeRaw`SELECT pg_notify(${PG_QR_RELAY_CHANNEL}, ${payload})`.catch(
        () => {}
      );
    }
  } catch (err) {
    // Non-fatal: never block UI if read-receipt push fails
    console.warn('[WhatsApp QR Bridge] markWhatsAppChatReadOnDevice error:', err);
  }
}
