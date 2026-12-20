import { prisma } from "@/lib/prisma";
import {
  isLiveMessagingDisabled,
  getLiveMessagingDisabledReason,
} from "@/lib/messaging-env-guard";
import { invalidateDbCache, primeCustomerCache } from "@/lib/db-cache";
import { publishOrderEvent } from "@/lib/realtime-bus";
import { formatJobDisplayId, isValidPhoneNumber } from "@/lib/utils";
import {
  getLineBotInfo,
  getLineUserProfile,
  sendLinePushMessage,
  sendLineReplyMessage,
  isValidLineGroupId,
  isValidLineRoomId,
  isValidLineTargetId,
  isValidLineUserId,
  issueLineChannelAccessTokenFromCredentials,
  fetchLineFollowerIdsPage,
  type LineBotInfo,
  type LineContactRecord,
  type LineMessageObject,
} from "@/lib/line";
import {
  resolvePublicHttpsMediaUrl,
  recordOutboundSocialMessageFromSystemInternal,
} from "@/lib/social-inbox-internal";

// Primary Brand: ThatLaundryShop (@thatlaundryshop / @wnp4531h)
export const TLS_CHANNEL_ID = "1657371072";
export const TLS_CHANNEL_SECRET = "b6eb43581993184cac88721953b211dd";
export const DEFAULT_LINE_BASIC_ID = "@thatlaundryshop";
export const DEFAULT_LINE_BOT_NAME = "ThatLaundryShop";

// Secondary Brand: NoName Laundry (@050ehvzb, Channel 2011968333)
export const NONAME_ACCESS_TOKEN =
  "m37vbSx77LMvPDo1W96a25iygwrnEqsBdtzOeXM5qQoYBugNMtab0l1Xhvv7BinKNuTSFGz0dlPTZM7dWZxiYxhxASsfd0pmGvCHp0GAjTn0867M7DMdZWnM1ry+K//X7dbvrR2jEG3ec4MG4UCMAwdB04t89/1O/w1cDnyilFU=";

export interface LineOaSettings {
  enableLineOa: boolean;
  channelAccessToken: string;
  channelSecret: string;
  lineBasicId: string;
  botName: string;
  autoSendDeliveryPhoto: boolean;
}

export async function getStoredLineOaSettings(brand?: string | null): Promise<LineOaSettings> {
  try {
    const keys = [
      "enableLineOa",
      "lineChannelAccessToken",
      "lineChannelSecret",
      "lineBasicId",
      "lineBotName",
      "lineAutoSendDeliveryPhoto",
    ];
    const rows = await prisma.setting.findMany({
      where: { key: { in: keys } },
    });
    const map = new Map(rows.map((r) => [r.key, r.value]));

    if (brand === "noname_laundry") {
      return {
        enableLineOa: map.get("enableLineOa") !== "false",
        channelAccessToken: process.env.NONAME_LINE_ACCESS_TOKEN || NONAME_ACCESS_TOKEN,
        channelSecret: process.env.NONAME_LINE_CHANNEL_SECRET || "",
        lineBasicId: "@050ehvzb",
        botName: "NoName Laundry",
        autoSendDeliveryPhoto: map.get("lineAutoSendDeliveryPhoto") !== "false",
      };
    }

    const rawStoredToken = map.get("lineChannelAccessToken") || "";
    const cleanStoredToken = rawStoredToken && !rawStoredToken.includes("••••") ? rawStoredToken : "";
    let storedToken = cleanStoredToken || process.env.LINE_CHANNEL_ACCESS_TOKEN || "";
    if (!storedToken || storedToken === NONAME_ACCESS_TOKEN) {
      storedToken = await issueLineChannelAccessTokenFromCredentials(
        TLS_CHANNEL_ID,
        TLS_CHANNEL_SECRET
      );
    }

    const rawSecret = map.get("lineChannelSecret") || "";
    const cleanSecret = rawSecret && !rawSecret.includes("••••") ? rawSecret : "";

    return {
      enableLineOa: map.get("enableLineOa") !== "false",
      channelAccessToken: storedToken,
      channelSecret:
        cleanSecret ||
        process.env.LINE_CHANNEL_SECRET ||
        TLS_CHANNEL_SECRET,
      lineBasicId: map.get("lineBasicId") || DEFAULT_LINE_BASIC_ID,
      botName: map.get("lineBotName") || DEFAULT_LINE_BOT_NAME,
      autoSendDeliveryPhoto: map.get("lineAutoSendDeliveryPhoto") !== "false",
    };
  } catch {
    const fallbackToken = await issueLineChannelAccessTokenFromCredentials(
      TLS_CHANNEL_ID,
      TLS_CHANNEL_SECRET
    ).catch(() => "");
    return {
      enableLineOa: true,
      channelAccessToken: fallbackToken,
      channelSecret: TLS_CHANNEL_SECRET,
      lineBasicId: DEFAULT_LINE_BASIC_ID,
      botName: DEFAULT_LINE_BOT_NAME,
      autoSendDeliveryPhoto: true,
    };
  }
}

export async function testLineOaConnectionInternal(customToken?: string): Promise<{
  success: boolean;
  botInfo?: LineBotInfo;
  resolvedToken?: string;
  error?: string;
}> {
  try {
    let token = customToken && !customToken.includes("••••") ? customToken.trim() : "";
    if (!token || token === NONAME_ACCESS_TOKEN) {
      token = await issueLineChannelAccessTokenFromCredentials(
        TLS_CHANNEL_ID,
        TLS_CHANNEL_SECRET
      );
    }

    const botInfo = await getLineBotInfo(token);
    return {
      success: true,
      botInfo,
      resolvedToken: token,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to connect to LINE Messaging API.",
    };
  }
}

function normalizeHandle(str?: string | null): string {
  if (!str) return "";
  const cleaned = str.trim().toLowerCase().replace(/^@+/, "").trim();
  if (
    !cleaned ||
    cleaned.length < 2 ||
    cleaned === "-" ||
    cleaned === "--" ||
    cleaned === "n/a" ||
    cleaned === "na" ||
    cleaned === "none" ||
    cleaned === "null" ||
    cleaned === "undefined" ||
    cleaned === "line user" ||
    !/[a-z0-9\u0E00-\u0E7F\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/i.test(cleaned)
  ) {
    return "";
  }
  return cleaned;
}

function normalizeValidPhoneDigits(phone?: string | null): string {
  if (!isValidPhoneNumber(phone)) return "";
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 8 || /^0+$/.test(digits)) return "";
  if (digits.startsWith("66") && digits.length >= 10) {
    return "0" + digits.slice(2);
  }
  return digits;
}

let isBackgroundFollowerSyncRunning = false;
let lastFollowerListCheckAt = 0;
let cachedTotalFollowerCount = 0;
let cachedRemainingUnsyncedCount = 0;
let cachedEnrichedContacts: LineContactRecord[] | null = null;
let cachedEnrichedContactsAt = 0;

export function invalidateLineContactsCache(): void {
  cachedEnrichedContacts = null;
  cachedEnrichedContactsAt = 0;
}

const LINE_REPLY_TOKEN_KEY_PREFIX = "TLS_LINE_REPLY_TOKEN:";
const LINE_REPLY_TOKEN_TTL_MS = 19 * 60 * 1000;

export async function saveLineReplyToken(
  targetId: string,
  replyToken?: string | null
): Promise<void> {
  const cleanTarget = String(targetId || "").trim();
  const cleanToken = String(replyToken || "").trim();
  if (!isValidLineTargetId(cleanTarget) || !cleanToken || /^(0+|f+)$/i.test(cleanToken)) {
    return;
  }
  const now = Date.now();
  const key = `${LINE_REPLY_TOKEN_KEY_PREFIX}${cleanTarget}`;
  const value = JSON.stringify({
    token: cleanToken,
    receivedAtMs: now,
    expiresAtMs: now + LINE_REPLY_TOKEN_TTL_MS,
  });
  await prisma.setting.upsert({
    where: { key },
    update: { value },
    create: { key, value },
  });
}

export async function claimLineReplyToken(targetId: string): Promise<string | null> {
  const cleanTarget = String(targetId || "").trim();
  if (!isValidLineTargetId(cleanTarget)) return null;

  const key = `${LINE_REPLY_TOKEN_KEY_PREFIX}${cleanTarget}`;
  const row = await prisma.setting.findUnique({ where: { key } }).catch(() => null);
  if (!row?.value) return null;

  let parsed: { token?: string; expiresAtMs?: number } | null = null;
  try {
    parsed = JSON.parse(row.value);
  } catch {
    parsed = null;
  }

  const token = String(parsed?.token || "").trim();
  const expiresAtMs = Number(parsed?.expiresAtMs || 0);
  if (!token || !expiresAtMs || Date.now() >= expiresAtMs) {
    await prisma.setting.deleteMany({ where: { key } }).catch(() => {});
    return null;
  }

  // Atomic single-use claim so concurrent requests never double-spend the same replyToken
  const claimed = await prisma.setting
    .deleteMany({ where: { key, value: row.value } })
    .catch(() => ({ count: 0 }));

  return claimed.count === 1 ? token : null;
}

export async function sendLineMessageSavingQuota(opts: {
  channelAccessToken: string;
  to: string;
  messages: LineMessageObject[];
}): Promise<{ ok: boolean; usedReplyApi: boolean; error?: string }> {
  if (isLiveMessagingDisabled()) {
    const res = await sendLinePushMessage(opts.channelAccessToken, opts.to, opts.messages);
    return { ok: res.ok, usedReplyApi: false, error: res.error };
  }

  const replyToken = await claimLineReplyToken(opts.to).catch(() => null);
  if (replyToken) {
    const replyRes = await sendLineReplyMessage(
      opts.channelAccessToken,
      replyToken,
      opts.messages
    );
    if (replyRes.ok) {
      return { ok: true, usedReplyApi: true };
    }
    console.info(
      "[LINE Quota Saver] Reply API failed, falling back to Push API:",
      replyRes.error
    );
  }

  const pushRes = await sendLinePushMessage(opts.channelAccessToken, opts.to, opts.messages);
  return { ok: pushRes.ok, usedReplyApi: false, error: pushRes.error };
}

const globalForLineContactSchema = globalThis as unknown as {
  __tlsLineContactInitPromise?: Promise<void> | null;
  __tlsLineContactReady?: boolean;
};

function parseValidDateOrDefault(raw?: string | Date | null, fallback?: Date): Date {
  if (raw instanceof Date && !isNaN(raw.getTime())) return raw;
  if (raw) {
    const parsed = new Date(raw);
    if (!isNaN(parsed.getTime())) return parsed;
  }
  return fallback || new Date();
}

function parseOptionalDate(raw?: string | Date | null): Date | null {
  if (!raw) return null;
  const parsed = raw instanceof Date ? raw : new Date(raw);
  return isNaN(parsed.getTime()) ? null : parsed;
}

export function mapLineContactRow(row: any): LineContactRecord {
  return {
    userId: String(row.userId),
    displayName: row.displayName || "LINE User",
    pictureUrl: row.pictureUrl || undefined,
    statusMessage: row.statusMessage || undefined,
    lastInteractionAt:
      row.lastInteractionAt instanceof Date
        ? row.lastInteractionAt.toISOString()
        : row.lastInteractionAt
        ? new Date(row.lastInteractionAt).toISOString()
        : new Date().toISOString(),
    followedAt: row.followedAt
      ? row.followedAt instanceof Date
        ? row.followedAt.toISOString()
        : new Date(row.followedAt).toISOString()
      : undefined,
    lastMessageText: row.lastMessageText || undefined,
    linkedCustomerId: row.linkedCustomerId ?? null,
    linkedCustomerName: row.linkedCustomerName ?? null,
    linkedCustomerPhone: row.linkedCustomerPhone ?? null,
  };
}

export async function ensureLineContactTableAndMigrate(): Promise<void> {
  if (globalForLineContactSchema.__tlsLineContactReady) return;
  if (globalForLineContactSchema.__tlsLineContactInitPromise) {
    return globalForLineContactSchema.__tlsLineContactInitPromise;
  }

  globalForLineContactSchema.__tlsLineContactInitPromise = (async () => {
    try {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "LineContact" (
          "userId" TEXT NOT NULL,
          "displayName" TEXT NOT NULL DEFAULT 'LINE User',
          "pictureUrl" TEXT,
          "statusMessage" TEXT,
          "lastInteractionAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "followedAt" TIMESTAMP(3),
          "lastMessageText" TEXT,
          "linkedCustomerId" TEXT,
          "linkedCustomerName" TEXT,
          "linkedCustomerPhone" TEXT,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "LineContact_pkey" PRIMARY KEY ("userId")
        );
      `);
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "LineContact_lastInteractionAt_idx" ON "LineContact" ("lastInteractionAt" DESC);`
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "LineContact_linkedCustomerId_idx" ON "LineContact" ("linkedCustomerId");`
      );

      const existingCount = await prisma.lineContact.count();
      if (existingCount === 0) {
        const legacySetting = await prisma.setting.findUnique({
          where: { key: "lineOaContacts" },
        });
        if (legacySetting?.value) {
          let parsed: LineContactRecord[] = [];
          try {
            const raw = JSON.parse(legacySetting.value);
            if (Array.isArray(raw)) parsed = raw;
          } catch {}

          if (parsed.length > 0) {
            const now = new Date();
            const deduped = new Map<string, LineContactRecord>();
            for (const item of parsed) {
              if (!item?.userId || !String(item.userId).trim()) continue;
              const uid = String(item.userId).trim();
              if (!deduped.has(uid)) {
                deduped.set(uid, { ...item, userId: uid });
              }
            }
            const rowsToInsert = Array.from(deduped.values()).map((c) => ({
              userId: c.userId,
              displayName: String(c.displayName || "LINE User"),
              pictureUrl: c.pictureUrl || null,
              statusMessage: c.statusMessage || null,
              lastInteractionAt: parseValidDateOrDefault(c.lastInteractionAt, now),
              followedAt: parseOptionalDate(c.followedAt),
              lastMessageText: c.lastMessageText || null,
              linkedCustomerId: c.linkedCustomerId || null,
              linkedCustomerName: c.linkedCustomerName || null,
              linkedCustomerPhone: c.linkedCustomerPhone || null,
              createdAt: now,
              updatedAt: now,
            }));

            const chunkSize = 250;
            for (let i = 0; i < rowsToInsert.length; i += chunkSize) {
              await prisma.lineContact.createMany({
                data: rowsToInsert.slice(i, i + chunkSize),
                skipDuplicates: true,
              });
            }
          }
        }
      }

      globalForLineContactSchema.__tlsLineContactReady = true;
    } catch (err) {
      globalForLineContactSchema.__tlsLineContactInitPromise = null;
      throw err;
    }
  })();

  return globalForLineContactSchema.__tlsLineContactInitPromise;
}

export async function getLineContactsFromDb(limit?: number): Promise<LineContactRecord[]> {
  await ensureLineContactTableAndMigrate();
  const rows = await prisma.lineContact.findMany({
    orderBy: { lastInteractionAt: "desc" },
    ...(typeof limit === "number" && limit > 0 ? { take: limit } : { take: 20000 }),
  });
  return rows.map(mapLineContactRow);
}

export async function getLineContactsByUserIdsFromDb(
  userIds: string[]
): Promise<LineContactRecord[]> {
  if (!userIds || userIds.length === 0) return [];
  await ensureLineContactTableAndMigrate();
  const rows = await prisma.lineContact.findMany({
    where: { userId: { in: userIds } },
  });
  return rows.map(mapLineContactRow);
}

export async function upsertLineContactInDb(record: LineContactRecord): Promise<void> {
  if (!record?.userId) return;
  await ensureLineContactTableAndMigrate();
  const now = new Date();
  const interactionDate = parseValidDateOrDefault(record.lastInteractionAt, now);
  const followedDate = parseOptionalDate(record.followedAt);

  await prisma.lineContact.upsert({
    where: { userId: record.userId },
    create: {
      userId: record.userId,
      displayName: record.displayName || "LINE User",
      pictureUrl: record.pictureUrl || null,
      statusMessage: record.statusMessage || null,
      lastInteractionAt: interactionDate,
      followedAt: followedDate,
      lastMessageText: record.lastMessageText || null,
      linkedCustomerId: record.linkedCustomerId || null,
      linkedCustomerName: record.linkedCustomerName || null,
      linkedCustomerPhone: record.linkedCustomerPhone || null,
      updatedAt: now,
    },
    update: {
      displayName: record.displayName || "LINE User",
      ...(record.pictureUrl !== undefined ? { pictureUrl: record.pictureUrl || null } : {}),
      ...(record.statusMessage !== undefined ? { statusMessage: record.statusMessage || null } : {}),
      lastInteractionAt: interactionDate,
      ...(followedDate !== null ? { followedAt: followedDate } : {}),
      ...(record.lastMessageText !== undefined
        ? { lastMessageText: record.lastMessageText || null }
        : {}),
      ...(record.linkedCustomerId !== undefined
        ? { linkedCustomerId: record.linkedCustomerId || null }
        : {}),
      ...(record.linkedCustomerName !== undefined
        ? { linkedCustomerName: record.linkedCustomerName || null }
        : {}),
      ...(record.linkedCustomerPhone !== undefined
        ? { linkedCustomerPhone: record.linkedCustomerPhone || null }
        : {}),
      updatedAt: now,
    },
  });
}

export async function getLineContactsFromLiveDbOrSetting(
  roLiveDb: any,
  limit = 20000
): Promise<LineContactRecord[]> {
  if (!roLiveDb) return [];
  try {
    const rows = await roLiveDb.lineContact.findMany({
      orderBy: { lastInteractionAt: "desc" },
      take: limit,
    });
    if (Array.isArray(rows) && rows.length > 0) {
      return rows.map(mapLineContactRow);
    }
  } catch {
    // Fallback if roLiveDb does not have the LineContact table yet
  }
  try {
    const row = await roLiveDb.setting.findUnique({ where: { key: "lineOaContacts" } });
    if (row?.value) {
      const parsed = JSON.parse(row.value);
      if (Array.isArray(parsed)) {
        return limit > 0 ? parsed.slice(0, limit) : parsed;
      }
    }
  } catch {}
  return [];
}

function ensureBackgroundLineFollowerSyncLoop(): void {
  if (isLiveMessagingDisabled()) return;
  if (isBackgroundFollowerSyncRunning) return;
  isBackgroundFollowerSyncRunning = true;
  (async () => {
    try {
      let safetyIterations = 0;
      while (safetyIterations < 40) {
        safetyIterations++;
        const res = await syncLineOaFollowersInternal(500, true);
        if (!res.success || (res.remainingUnsyncedCount ?? 0) <= 0 || res.syncedCount === 0) {
          break;
        }
        await new Promise((r) => setTimeout(r, 80));
      }
    } catch (err) {
      console.warn("[LINE OA Auto-Sync] Background loop error:", err);
    } finally {
      isBackgroundFollowerSyncRunning = false;
    }
  })();
}

export async function syncLineOaFollowersInternal(
  maxToSync = 400,
  isInternalBackgroundCall = false
): Promise<{
  success: boolean;
  syncedCount: number;
  linkedCustomerCount: number;
  totalFollowersCount?: number;
  remainingUnsyncedCount?: number;
  isAutoSyncing?: boolean;
  contacts: LineContactRecord[];
  error?: string;
}> {
  if (isLiveMessagingDisabled()) {
    return {
      success: false,
      syncedCount: 0,
      linkedCustomerCount: 0,
      contacts: [],
      error: getLiveMessagingDisabledReason("LINE"),
    };
  }
  try {
    const settings = await getStoredLineOaSettings("that_laundry_shop");
    if (!settings.channelAccessToken) {
      return {
        success: false,
        syncedCount: 0,
        linkedCustomerCount: 0,
        contacts: [],
        error: "LINE Channel Access Token is not configured.",
      };
    }

    const existingContacts = await getLineContactsFromDb();
    const existingById = new Map(existingContacts.map((c) => [c.userId, c]));

    const followerIds: string[] = [];
    let nextCursor: string | undefined = undefined;
    do {
      const page = await fetchLineFollowerIdsPage(settings.channelAccessToken, nextCursor, 1000);
      followerIds.push(...page.userIds);
      nextCursor = page.next;
    } while (nextCursor && followerIds.length < 20000);

    lastFollowerListCheckAt = Date.now();
    cachedTotalFollowerCount = Math.max(followerIds.length, existingById.size);

    const allUnsyncedIds = followerIds.filter((id) => !existingById.has(id));
    const safeMax = Math.max(1, Math.min(1000, Number(maxToSync) || 400));
    const idsToFetch = allUnsyncedIds.slice(0, safeMax);
    const remainingAfterBatch = Math.max(0, allUnsyncedIds.length - idsToFetch.length);
    cachedRemainingUnsyncedCount = remainingAfterBatch;

    if (idsToFetch.length === 0) {
      cachedEnrichedContacts = existingContacts;
      cachedEnrichedContactsAt = Date.now();
      return {
        success: true,
        syncedCount: 0,
        linkedCustomerCount: 0,
        totalFollowersCount: cachedTotalFollowerCount,
        remainingUnsyncedCount: 0,
        isAutoSyncing: false,
        contacts: existingContacts,
      };
    }

    const allCustomers = await prisma.customer.findMany({
      select: {
        id: true,
        name: true,
        nickName: true,
        phone: true,
        lineId: true,
      },
    });

    let linkedCustomerCount = 0;
    const nowIso = new Date().toISOString();
    const newlySyncedRecords: LineContactRecord[] = [];

    // Pre-count LINE displayNames across existing contacts so duplicate display names are never auto-linked blindly
    const lineDisplayNameUsers = new Map<string, Set<string>>();
    for (const ec of existingContacts) {
      const nd = normalizeHandle(ec.displayName);
      if (!nd || !ec.userId) continue;
      if (!lineDisplayNameUsers.has(nd)) lineDisplayNameUsers.set(nd, new Set());
      lineDisplayNameUsers.get(nd)!.add(ec.userId);
    }

    const batchSize = 60;
    const fetchedProfiles: NonNullable<Awaited<ReturnType<typeof getLineUserProfile>>>[] = [];
    for (let i = 0; i < idsToFetch.length; i += batchSize) {
      const slice = idsToFetch.slice(i, i + batchSize);
      const profiles = await Promise.all(
        slice.map((uid) => getLineUserProfile(settings.channelAccessToken, uid))
      );

      for (const prof of profiles) {
        if (!prof || !prof.userId) continue;
        fetchedProfiles.push(prof);
        const nd = normalizeHandle(prof.displayName);
        if (!nd) continue;
        if (!lineDisplayNameUsers.has(nd)) lineDisplayNameUsers.set(nd, new Set());
        lineDisplayNameUsers.get(nd)!.add(prof.userId);
      }
    }

    for (const prof of fetchedProfiles) {
      const normDisplay = normalizeHandle(prof.displayName);
      const isUniqueLineDisplay = Boolean(normDisplay && (lineDisplayNameUsers.get(normDisplay)?.size ?? 0) <= 1);

      let matchedCust = allCustomers.find((c) => c.lineId === prof.userId);

      if (!matchedCust && isUniqueLineDisplay) {
        const handleMatches = allCustomers.filter(
          (c) =>
            c.lineId &&
            !isValidLineUserId(c.lineId) &&
            normalizeHandle(c.lineId) === normDisplay
        );
        if (handleMatches.length === 1) {
          matchedCust = handleMatches[0];
        }
      }

      if (!matchedCust && isUniqueLineDisplay) {
        const nameMatches = allCustomers.filter(
          (c) =>
            (!c.lineId || c.lineId === prof.userId) &&
            (normalizeHandle(c.name) === normDisplay ||
              (c.nickName && normalizeHandle(c.nickName) === normDisplay))
        );
        const allSameNameCount = allCustomers.filter(
          (c) =>
            normalizeHandle(c.name) === normDisplay ||
            (c.nickName && normalizeHandle(c.nickName) === normDisplay)
        ).length;
        // Strictly require 1 unique customer AND 1 unique LINE display name (never guess when duplicates exist)
        if (nameMatches.length === 1 && allSameNameCount === 1) {
          matchedCust = nameMatches[0];
        }
      }

      if (matchedCust && matchedCust.lineId !== prof.userId && (!matchedCust.lineId || !isValidLineUserId(matchedCust.lineId))) {
        prisma.customer
          .update({
            where: { id: matchedCust.id },
            data: { lineId: prof.userId },
          })
          .then((c) => primeCustomerCache(c))
          .catch(() => {});
        matchedCust.lineId = prof.userId;
        linkedCustomerCount++;
      }

      const newRec: LineContactRecord = {
        userId: prof.userId,
        displayName: prof.displayName || "LINE User",
        pictureUrl: prof.pictureUrl,
        statusMessage: prof.statusMessage,
        lastInteractionAt: nowIso,
        linkedCustomerId: matchedCust?.id || null,
        linkedCustomerName: matchedCust?.name || null,
        linkedCustomerPhone: isValidPhoneNumber(matchedCust?.phone) ? matchedCust!.phone : null,
      };
      existingById.set(prof.userId, newRec);
      newlySyncedRecords.push(newRec);
    }

    const mergedContacts = Array.from(existingById.values()).slice(0, 20000);
    if (newlySyncedRecords.length > 0) {
      const now = new Date();
      const rows = newlySyncedRecords.map((c) => ({
        userId: c.userId,
        displayName: c.displayName || "LINE User",
        pictureUrl: c.pictureUrl || null,
        statusMessage: c.statusMessage || null,
        lastInteractionAt: now,
        followedAt: null,
        lastMessageText: c.lastMessageText || null,
        linkedCustomerId: c.linkedCustomerId || null,
        linkedCustomerName: c.linkedCustomerName || null,
        linkedCustomerPhone: c.linkedCustomerPhone || null,
        createdAt: now,
        updatedAt: now,
      }));
      const chunkSize = 250;
      for (let i = 0; i < rows.length; i += chunkSize) {
        await prisma.lineContact.createMany({
          data: rows.slice(i, i + chunkSize),
          skipDuplicates: true,
        });
      }
      cachedEnrichedContacts = mergedContacts;
      cachedEnrichedContactsAt = Date.now();
    } else if (linkedCustomerCount > 0) {
      cachedEnrichedContacts = mergedContacts;
      cachedEnrichedContactsAt = Date.now();
    }

    if (!isInternalBackgroundCall && remainingAfterBatch > 0) {
      ensureBackgroundLineFollowerSyncLoop();
    }

    return {
      success: true,
      syncedCount: idsToFetch.length,
      linkedCustomerCount,
      totalFollowersCount: cachedTotalFollowerCount,
      remainingUnsyncedCount: remainingAfterBatch,
      isAutoSyncing: remainingAfterBatch > 0 || isBackgroundFollowerSyncRunning,
      contacts: mergedContacts,
    };
  } catch (err: any) {
    return {
      success: false,
      syncedCount: 0,
      linkedCustomerCount: 0,
      contacts: [],
      error: err instanceof Error ? err.message : "Failed to sync LINE followers",
    };
  }
}

export async function getLineOaContactsInternal(): Promise<{
  success: boolean;
  contacts: LineContactRecord[];
  totalFollowersCount?: number;
  remainingUnsyncedCount?: number;
  isAutoSyncing?: boolean;
  error?: string;
}> {
  try {
    if (
      cachedEnrichedContacts &&
      cachedEnrichedContacts.length > 0 &&
      !isBackgroundFollowerSyncRunning &&
      cachedRemainingUnsyncedCount === 0 &&
      Date.now() - cachedEnrichedContactsAt < 5 * 60 * 1000
    ) {
      return {
        success: true,
        contacts: cachedEnrichedContacts,
        totalFollowersCount: Math.max(cachedTotalFollowerCount, cachedEnrichedContacts.length),
        remainingUnsyncedCount: 0,
        isAutoSyncing: false,
      };
    }

    let contacts = await getLineContactsFromDb();

    if (contacts.length === 0) {
      const syncRes = await syncLineOaFollowersInternal(300);
      if (syncRes.success && syncRes.contacts.length > 0) {
        contacts = syncRes.contacts;
      }
    } else if (
      cachedRemainingUnsyncedCount > 0 ||
      (lastFollowerListCheckAt > 0 && Date.now() - lastFollowerListCheckAt > 6 * 60 * 60 * 1000)
    ) {
      ensureBackgroundLineFollowerSyncLoop();
    }

    if (contacts.length > 0) {
      const userIds = contacts.map((c) => c.userId).filter(Boolean);
      const linkedCustomers = await prisma.customer.findMany({
        where: { lineId: { in: userIds } },
        select: { id: true, name: true, phone: true, lineId: true },
      });
      const byLineId = new Map<string, (typeof linkedCustomers)[number]>();
      const lineIdCustomerIds = new Map<string, Set<string>>();
      for (const lc of linkedCustomers) {
        if (!lc.lineId) continue;
        if (!lineIdCustomerIds.has(lc.lineId)) lineIdCustomerIds.set(lc.lineId, new Set());
        lineIdCustomerIds.get(lc.lineId)!.add(lc.id);
        if (!byLineId.has(lc.lineId)) {
          byLineId.set(lc.lineId, lc);
        }
      }
      contacts = contacts.map((c) => {
        const uniqueCustomersCount = lineIdCustomerIds.get(c.userId)?.size ?? 0;
        const match = uniqueCustomersCount === 1 ? byLineId.get(c.userId) : undefined;
        const candidatePhone = match?.phone || (uniqueCustomersCount === 0 ? c.linkedCustomerPhone : null) || null;
        return {
          ...c,
          linkedCustomerId: match?.id || (uniqueCustomersCount === 0 ? c.linkedCustomerId : null) || null,
          linkedCustomerName: match?.name || (uniqueCustomersCount === 0 ? c.linkedCustomerName : null) || null,
          linkedCustomerPhone: isValidPhoneNumber(candidatePhone) ? candidatePhone : null,
        };
      });
    }

    cachedEnrichedContacts = contacts;
    cachedEnrichedContactsAt = Date.now();

    return {
      success: true,
      contacts,
      totalFollowersCount: Math.max(cachedTotalFollowerCount, contacts.length),
      remainingUnsyncedCount: cachedRemainingUnsyncedCount,
      isAutoSyncing: isBackgroundFollowerSyncRunning || cachedRemainingUnsyncedCount > 0,
    };
  } catch (err: any) {
    return {
      success: false,
      contacts: [],
      error: err instanceof Error ? err.message : "Failed to load LINE contacts",
    };
  }
}

export async function updateCachedLineContactsAfterLink(
  lineUserId: string,
  updatedCustomer: { id: string; name: string; phone: string | null }
): Promise<void> {
  try {
    await ensureLineContactTableAndMigrate();
    const validPhone = isValidPhoneNumber(updatedCustomer.phone) ? updatedCustomer.phone : null;
    await prisma.lineContact.updateMany({
      where: { userId: lineUserId },
      data: {
        linkedCustomerId: updatedCustomer.id,
        linkedCustomerName: updatedCustomer.name,
        linkedCustomerPhone: validPhone,
        updatedAt: new Date(),
      },
    });
    if (cachedEnrichedContacts) {
      cachedEnrichedContacts = cachedEnrichedContacts.map((c) =>
        c.userId === lineUserId
          ? {
              ...c,
              linkedCustomerId: updatedCustomer.id,
              linkedCustomerName: updatedCustomer.name,
              linkedCustomerPhone: validPhone,
            }
          : c
      );
      cachedEnrichedContactsAt = Date.now();
    }
  } catch {}
}

export async function syncLineContactsForCustomerLineIdChange(
  customerId: string,
  nextLineId: string | null,
  customerMeta?: { name: string; phone: string | null }
): Promise<void> {
  if (!customerId) return;
  try {
    await ensureLineContactTableAndMigrate();
    const trimmedNext = (nextLineId || "").trim();
    const hasValidNext = Boolean(trimmedNext && isValidLineUserId(trimmedNext));

    await prisma.lineContact.updateMany({
      where: hasValidNext
        ? { linkedCustomerId: customerId, NOT: { userId: trimmedNext } }
        : { linkedCustomerId: customerId },
      data: {
        linkedCustomerId: null,
        linkedCustomerName: null,
        linkedCustomerPhone: null,
        updatedAt: new Date(),
      },
    });

    if (cachedEnrichedContacts) {
      cachedEnrichedContacts = cachedEnrichedContacts.map((c) => {
        if (c.linkedCustomerId === customerId && (!hasValidNext || c.userId !== trimmedNext)) {
          return {
            ...c,
            linkedCustomerId: null,
            linkedCustomerName: null,
            linkedCustomerPhone: null,
          };
        }
        return c;
      });
      cachedEnrichedContactsAt = Date.now();
    }

    if (hasValidNext && customerMeta) {
      await updateCachedLineContactsAfterLink(trimmedNext, {
        id: customerId,
        name: customerMeta.name,
        phone: customerMeta.phone,
      });
    }
  } catch {}
}

function isBillOrInternalPhotoUrl(url: string, billImageUrlRaw?: string | null): boolean {
  const lower = (url || "").trim().toLowerCase();
  if (!lower) return true;
  if (
    lower.includes("/bills/") ||
    lower.includes("/bills-") ||
    lower.includes("subtype=bills") ||
    lower.includes("proforma-") ||
    lower.includes("receipt-")
  ) {
    return true;
  }
  if (billImageUrlRaw) {
    try {
      const parsed = JSON.parse(billImageUrlRaw);
      const billList = Array.isArray(parsed) ? parsed : [parsed];
      if (billList.some((b) => typeof b === "string" && b.trim() === url.trim())) {
        return true;
      }
    } catch {
      if (billImageUrlRaw.trim() === url.trim()) return true;
    }
  }
  return false;
}

export function parseJobDeliveryPhotos(job: {
  deliveryProofImageUrl?: string | null;
  proofImageUrl?: string | null;
  billImageUrl?: string | null;
  adminNotesJson?: string | null;
}): string[] {
  const urls: string[] = [];
  const pushParsed = (raw?: string | null) => {
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const u of parsed) {
          if (typeof u === "string" && u.trim() && !isBillOrInternalPhotoUrl(u.trim(), job.billImageUrl)) {
            urls.push(u.trim());
          }
        }
        return;
      }
    } catch {}
    if (typeof raw === "string" && raw.trim() && !isBillOrInternalPhotoUrl(raw.trim(), job.billImageUrl)) {
      urls.push(raw.trim());
    }
  };

  pushParsed(job.deliveryProofImageUrl);
  if (urls.length === 0) {
    pushParsed(job.proofImageUrl);
  }
  return Array.from(new Set(urls));
}

export async function sendDeliveryProofViaLineInternal(params: {
  jobId: string;
  overrideLineUserId?: string;
  customMessage?: string;
  actorName?: string;
  isAutoSend?: boolean;
}): Promise<{
  success: boolean;
  sentToUserId?: string;
  photoCount?: number;
  error?: string;
}> {
  try {
    const job = await prisma.job.findUnique({
      where: { id: params.jobId },
    });
    if (!job) {
      return { success: false, error: `Order #${params.jobId} not found.` };
    }

    let customer = job.customerId
      ? await prisma.customer.findUnique({ where: { id: job.customerId } })
      : null;

    if (!customer && isValidPhoneNumber(job.customerPhone)) {
      customer = await prisma.customer.findFirst({
        where: { phone: job.customerPhone! },
      });
    }

    const targetName = (customer?.name || job.customerName || "").trim();
    // In strict Auto-Send mode, NEVER guess a sibling customer's LINE UID by name!
    if (!params.isAutoSend && (!customer || !isValidLineTargetId(customer.lineId)) && targetName.length >= 2) {
      const siblingWithLine = await prisma.customer.findFirst({
        where: {
          name: { equals: targetName, mode: "insensitive" },
          lineId: { startsWith: "U" },
        },
      });
      if (siblingWithLine && isValidLineUserId(siblingWithLine.lineId)) {
        const otherCustomersWithSameLineId = await prisma.customer.findMany({
          where: { lineId: siblingWithLine.lineId },
          select: { name: true },
        });
        const distinctNames = new Set(
          otherCustomersWithSameLineId.map((c) => normalizeHandle(c.name)).filter(Boolean)
        );
        if (distinctNames.size <= 1) {
          if (customer) {
            const updatedC = await prisma.customer.update({
              where: { id: customer.id },
              data: { lineId: siblingWithLine.lineId },
            });
            primeCustomerCache(updatedC);
            customer.lineId = siblingWithLine.lineId;
          } else {
            customer = siblingWithLine;
          }
        }
      }
    }

    if (customer?.lineId && isValidLineUserId(customer.lineId) && !params.overrideLineUserId) {
      const sharedProfiles = await prisma.customer.findMany({
        where: { lineId: customer.lineId },
        select: { id: true, name: true },
      });
      const distinctNames = new Set(
        sharedProfiles.map((p) => normalizeHandle(p.name)).filter(Boolean)
      );
      if (distinctNames.size > 1) {
        customer.lineId = null;
      }
    }

    const brand = customer?.brand || "that_laundry_shop";
    const settings = await getStoredLineOaSettings(brand);
    if (!settings.channelAccessToken) {
      return {
        success: false,
        error: "LINE OA is not connected yet.",
      };
    }

    let jobLineIdFromNotes = "";
    let jobContactChannel = "";
    if (job.adminNotesJson) {
      try {
        const parsedNotes = JSON.parse(job.adminNotesJson);
        if (parsedNotes && typeof parsedNotes.customerLineId === "string") {
          jobLineIdFromNotes = parsedNotes.customerLineId.trim();
        }
        if (parsedNotes && typeof parsedNotes.contactChannel === "string") {
          jobContactChannel = parsedNotes.contactChannel.trim().toLowerCase();
        }
      } catch {}
    }

    // In strict Auto-Send mode, if this job's contactChannel is explicitly WhatsApp,
    // NEVER fire a LINE auto-notification (even if an old customerLineId is still present in adminNotesJson)!
    if (params.isAutoSend && jobContactChannel === "whatsapp") {
      return {
        success: false,
        error: "Skipped LINE auto-send: job contact channel is explicitly WhatsApp.",
      };
    }

    if (jobLineIdFromNotes && isValidLineUserId(jobLineIdFromNotes) && !params.overrideLineUserId) {
      const targetNorm = normalizeHandle(customer?.name || job.customerName);
      if (
        jobLineIdFromNotes === "U81d5e33ad54c67eaa7a761fdfa549c77" &&
        targetNorm &&
        !targetNorm.includes("nathan")
      ) {
        jobLineIdFromNotes = "";
      } else {
        const sharedByNotes = await prisma.customer.findMany({
          where: { lineId: jobLineIdFromNotes },
          select: { name: true },
        });
        const distinctNotesNames = new Set(
          sharedByNotes.map((p) => normalizeHandle(p.name)).filter(Boolean)
        );
        if (distinctNotesNames.size > 1) {
          jobLineIdFromNotes = "";
        }
      }
    }

    let lineUserId = (
      params.overrideLineUserId ||
      (isValidLineTargetId(jobLineIdFromNotes) ? jobLineIdFromNotes : "") ||
      customer?.lineId ||
      jobLineIdFromNotes ||
      ""
    ).trim();

    // In strict Auto-Send mode, NEVER guess a LINE recipient from displayName/handle in lineOaContacts!
    // Only send automatically when a verified LINE UID (`U...`) or Group ID (`C...`/`R...`) is already explicitly linked.
    if (!params.isAutoSend && !isValidLineTargetId(lineUserId)) {
      const contactsRes = await getLineOaContactsInternal();
      const normSavedLineHandle = normalizeHandle(jobLineIdFromNotes || customer?.lineId);
      const normCustomerName = normalizeHandle(customer?.name || job.customerName);
      const validJobPhoneDigits = normalizeValidPhoneDigits(
        job.customerPhone || customer?.phone
      );

      const matchedContact =
        contactsRes.contacts.find(
          (c) =>
            (customer &&
              c.linkedCustomerId === customer.id &&
              (!c.linkedCustomerName ||
                !normCustomerName ||
                normalizeHandle(c.linkedCustomerName) === normCustomerName)) ||
            (Boolean(validJobPhoneDigits) &&
              normalizeValidPhoneDigits(c.linkedCustomerPhone) === validJobPhoneDigits)
        ) ||
        (normSavedLineHandle
          ? contactsRes.contacts.find(
              (c) => normalizeHandle(c.displayName) === normSavedLineHandle
            )
          : undefined) ||
        (normCustomerName
          ? (() => {
              const byName = contactsRes.contacts.filter(
                (c) => normalizeHandle(c.displayName) === normCustomerName
              );
              return byName.length === 1 ? byName[0] : undefined;
            })()
          : undefined);

      if (matchedContact && isValidLineUserId(matchedContact.userId)) {
        lineUserId = matchedContact.userId;
        if (customer) {
          const updatedC = await prisma.customer.update({
            where: { id: customer.id },
            data: { lineId: lineUserId },
          });
          primeCustomerCache(updatedC);
        }
      }
    }

    if (!isValidLineTargetId(lineUserId)) {
      return {
        success: false,
        error: params.isAutoSend
          ? "Skipped LINE auto-send: no verified LINE UID or LINE Group linked (name-guessing disabled for safety)."
          : "Could not find a linked LINE ID or LINE Group for this customer yet. Please select their LINE profile from the dropdown below.",
      };
    }

    // In strict Auto-Send mode, verify that a linked LINE User ID (U...) is not owned by a DIFFERENT customer in SocialConversation
    if (params.isAutoSend && isValidLineUserId(lineUserId) && !params.overrideLineUserId) {
      const linkedLineConv = await prisma.socialConversation.findFirst({
        where: { channel: "line", externalContactId: lineUserId },
        select: { customerId: true, contactName: true, customerName: true },
      });
      if (linkedLineConv?.customerId && job.customerId && linkedLineConv.customerId !== job.customerId) {
        const linkedConvCust = await prisma.customer.findUnique({
          where: { id: linkedLineConv.customerId },
          select: { name: true },
        });
        const jobCustNorm = normalizeHandle(customer?.name || job.customerName);
        const convCustNorm = normalizeHandle(linkedConvCust?.name || linkedLineConv.customerName);
        if (jobCustNorm && convCustNorm && jobCustNorm !== convCustNorm) {
          return {
            success: false,
            error: `Skipped LINE auto-send: LINE ID ${lineUserId} belongs to a different customer (${linkedConvCust?.name || linkedLineConv.customerName || linkedLineConv.contactName}) in Live Chat.`,
          };
        }
      }
    }

    if (
      params.overrideLineUserId &&
      isValidLineTargetId(params.overrideLineUserId) &&
      customer &&
      customer.lineId !== lineUserId
    ) {
      const updatedC = await prisma.customer.update({
        where: { id: customer.id },
        data: { lineId: lineUserId },
      });
      primeCustomerCache(updatedC);
    }

    const rawPhotos = parseJobDeliveryPhotos(job);
    const resolvedPhotos = await Promise.all(
      rawPhotos.slice(0, 4).map((u) => resolvePublicHttpsMediaUrl(u))
    );
    const httpsPhotos = resolvedPhotos.filter((u): u is string => Boolean(u));

    const branch = job.branchId
      ? await prisma.shopLocation.findUnique({ where: { id: job.branchId } }).catch(() => null)
      : null;
    const locationSignal = [
      job.dropoffLocation || "",
      job.pickupLocation || "",
      (job as any).deliveryAddress || "",
      customer?.defaultAddress || "",
      branch?.name || "",
      branch?.area || "",
      job.branchId || "",
    ].join(" ");
    const dLat = Number((job as any).dropoffLat ?? (job as any).pickupLat ?? 0);
    const dLng = Number((job as any).dropoffLng ?? (job as any).pickupLng ?? 0);
    const isPattayaCoords =
      dLat > 12.5 && dLat < 13.35 && dLng > 100.75 && dLng < 101.15;
    const isPattayaLocation =
      (branch?.area || "").toUpperCase() === "PTY" ||
      isPattayaCoords ||
      /pattaya|พัทยา|chonburi|ชลบุรี|jomtien|จอมเทียน|naklua|นาเกลือ|pratumnak|พระตำหนัก|banglamung|บางละมุง/i.test(
        locationSignal
      );
    const googleReviewUrl = isPattayaLocation
      ? "https://g.page/r/Ca87xY1AD8r3EBE/review"
      : "https://g.page/r/CRQrSI5dp5a8EBE/review";

    const displayId = formatJobDisplayId(job.id);
    const customerDisplayName = job.customerName || customer?.name || "Valued Customer";
    const dropoffText = job.dropoffLocation ? `\n📍 Location: ${job.dropoffLocation}` : "";
    const shopBrandLabel =
      brand === "noname_laundry" ? "NoName Laundry" : "That Laundry Shop";

    const textMessage =
      params.customMessage?.trim() ||
      `✨ Hello ${customerDisplayName},\nYour laundry order #${displayId} has been delivered! 🧺🚚${dropoffText}\n\nThank you for choosing ${shopBrandLabel}! 💚\nIf you are happy with our service, please give us an honest good review on Google:\n${googleReviewUrl}`;

    const messages: LineMessageObject[] = [
      {
        type: "text",
        text: textMessage,
      },
    ];

    for (const photoUrl of httpsPhotos.slice(0, 4)) {
      messages.push({
        type: "image",
        originalContentUrl: photoUrl,
        previewImageUrl: photoUrl,
      });
    }

    const pushRes = await sendLineMessageSavingQuota({
      channelAccessToken: settings.channelAccessToken,
      to: lineUserId,
      messages,
    });

    if (!pushRes.ok) {
      return {
        success: false,
        error: pushRes.error || "Failed to send message via LINE OA.",
      };
    }

    let existingMeta: Record<string, any> = {};
    if (job.adminNotesJson) {
      try {
        existingMeta = JSON.parse(job.adminNotesJson) || {};
      } catch {}
    }

    const nowIso = new Date().toISOString();
    const nextMeta = {
      ...existingMeta,
      isDeliveryPhotoSent: true,
      deliveryPhotoSentAt: nowIso,
      deliveryPhotoSentBy: params.actorName || "LINE OA Bot",
      deliveryPhotoSentChannel: "LINE OA",
      deliveryPhotoSentLineUserId: lineUserId,
      deliveryPhotoSentMessageText: textMessage,
    };

    const updatedJob = await prisma.job.update({
      where: { id: job.id },
      data: {
        adminNotesJson: JSON.stringify(nextMeta),
      },
    });

    await prisma.activityLog.create({
      data: {
        entityId: job.id,
        entityType: "job",
        action: "LINE_DELIVERY_PROOF_SENT",
        details: JSON.stringify({
          lineUserId,
          photoCount: httpsPhotos.length,
          usedReplyApi: pushRes.usedReplyApi,
          sentBy: params.actorName || "LINE OA Auto",
          sentAt: nowIso,
        }),
        userName: params.actorName || "LINE OA Bot",
      },
    });

    try {
      const isGroupTarget = isValidLineGroupId(lineUserId) || isValidLineRoomId(lineUserId);
      await recordOutboundSocialMessageFromSystemInternal({
        channel: "line",
        externalContactId: lineUserId,
        contactName: isGroupTarget ? undefined : customer?.name || job.customerName || undefined,
        contactPhone: isGroupTarget
          ? ""
          : isValidPhoneNumber(customer?.phone || job.customerPhone)
            ? customer?.phone || job.customerPhone || ""
            : "",
        customerId: isGroupTarget ? null : customer?.id || job.customerId || null,
        text: textMessage,
        imageUrls: rawPhotos.slice(0, 4),
        senderName: params.actorName || "LINE OA Bot",
        messageId: `msg_line_job_${job.id}`,
      });
    } catch (inboxErr) {
      console.warn("[LINE OA] Failed to record outbound message to Social Inbox:", inboxErr);
    }

    invalidateDbCache("jobs");
    await publishOrderEvent({
      type: "job.updated",
      job: updatedJob,
      action: "update",
      changedFields: ["adminNotesJson"],
      actorName: params.actorName || "LINE OA Bot",
    }).catch(() => {});

    return {
      success: true,
      sentToUserId: lineUserId,
      photoCount: httpsPhotos.length,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unexpected error sending via LINE OA.",
    };
  }
}

export async function tryAutoSendLineDeliveryProofOnUpload(jobId: string): Promise<void> {
  try {
    const settings = await getStoredLineOaSettings();
    if (!settings.enableLineOa || !settings.autoSendDeliveryPhoto || !settings.channelAccessToken) {
      return;
    }

    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (!job) return;

    if (job.adminNotesJson) {
      try {
        const meta = JSON.parse(job.adminNotesJson);
        if (meta?.isDeliveryPhotoSent) return;
      } catch {}
    }

    const photos = parseJobDeliveryPhotos(job);
    if (photos.length === 0) return;

    const res = await sendDeliveryProofViaLineInternal({
      jobId,
      actorName: "LINE OA Auto-Send",
      isAutoSend: true,
    });

    if (res.success) {
      console.log(
        `[LINE OA Auto-Send] Automatically sent ${res.photoCount} delivery proof photo(s) for Job #${jobId} to LINE user ${res.sentToUserId}`
      );
    }
  } catch (err) {
    console.warn(`[LINE OA Auto-Send] Non-fatal error for job ${jobId}:`, err);
  }
}
