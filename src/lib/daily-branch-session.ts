export const WORKING_BRANCH_STORAGE_KEY = "tls_working_branch_v1";
export const LAST_LOGIN_BANGKOK_DATE_KEY = "lastLoginBangkokDate";

export interface DailyBranchShopRef {
  id: string;
  area?: string | null;
}

export interface DailyBranchUserRef {
  role?: string | null;
  area?: string | null;
  branchId?: string | null;
  requiresDailyRelogin?: boolean;
}

/**
 * Returns the calendar date string "YYYY-MM-DD" in Asia/Bangkok (UTC+7).
 */
export function getBangkokDateKey(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    const bkk = new Date(date.getTime() + 7 * 3600 * 1000);
    const y = bkk.getUTCFullYear();
    const m = String(bkk.getUTCMonth() + 1).padStart(2, "0");
    const d = String(bkk.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
}

/**
 * Returns seconds remaining until 00:00:00 next day in Asia/Bangkok (UTC+7),
 * clamped between 300s (5m) and 86,400s (24h).
 */
export function getSecondsUntilNextBangkokMidnight(date: Date = new Date()): number {
  const bkkMs = date.getTime() + 7 * 3600 * 1000;
  const secsIntoDay = Math.floor((bkkMs % 86_400_000) / 1000);
  return Math.max(300, Math.min(86_400, 86_400 - secsIntoDay));
}

function resolveAssignedShopIdsPure(
  user: DailyBranchUserRef,
  shops: DailyBranchShopRef[]
): string[] {
  if ((!user.area && !user.branchId) || user.area === "ALL") {
    return shops.map((s) => s.id);
  }

  const ids = new Set<string>();

  if (user.branchId && user.branchId !== "all" && user.branchId !== "ALL") {
    const matched = shops.find(
      (b) => b.id === user.branchId || b.id.toLowerCase() === user.branchId!.toLowerCase()
    );
    if (matched) ids.add(matched.id);
  }

  if (user.area) {
    const parts = user.area.split(",").map((p) => p.trim());
    for (const part of parts) {
      if (!part) continue;
      if (part.toUpperCase() === "ALL") {
        return shops.map((s) => s.id);
      }
      const matchedById = shops.find(
        (b) => b.id === part || b.id.toLowerCase() === part.toLowerCase()
      );
      if (matchedById) {
        ids.add(matchedById.id);
      } else {
        shops
          .filter((b) => (b.area || "BKK").toUpperCase() === part.toUpperCase())
          .forEach((b) => ids.add(b.id));
      }
    }
  }

  return Array.from(ids);
}

/**
 * Returns true if the user is a BKK branch manager (`role === "manager"` with access
 * to at least one BKK branch) — requiring a fresh sign-in every Bangkok calendar day.
 */
export function doesUserRequireDailyRelogin(
  user?: DailyBranchUserRef | null,
  shops: DailyBranchShopRef[] = []
): boolean {
  if (!user) return false;
  const role = (user.role || "").toLowerCase();
  if (role !== "manager") return false;

  if (shops.length > 0) {
    const assignedIds = new Set(resolveAssignedShopIdsPure(user, shops));
    for (const shop of shops) {
      if (!assignedIds.has(shop.id)) continue;
      if ((shop.area || "BKK").toUpperCase() === "BKK") {
        return true;
      }
    }
    return false;
  }

  if (typeof user.requiresDailyRelogin === "boolean") {
    return user.requiresDailyRelogin;
  }

  // Fallback heuristic when shops are not hydrated yet (legacy cached sessions)
  const rawArea = (user.area || "").trim();
  const rawBranch = (user.branchId || "").trim();
  if (!rawArea && !rawBranch) return true;

  const areaTokens = rawArea
    .split(",")
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);
  const bkkFallbackIds = new Set(["SHOP-HEAD", "SHOP-MOGWZ0X0"]);

  if (
    areaTokens.includes("ALL") ||
    areaTokens.includes("BKK") ||
    areaTokens.some((t) => bkkFallbackIds.has(t))
  ) {
    return true;
  }

  if (rawBranch && bkkFallbackIds.has(rawBranch.toUpperCase())) {
    return true;
  }

  return false;
}

export function readStoredWorkingBranch(userId: string): string | null {
  if (typeof window === "undefined" || !userId) return null;
  try {
    const raw = window.localStorage.getItem(WORKING_BRANCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.userId === userId &&
      parsed.date === getBangkokDateKey() &&
      typeof parsed.branchId === "string" &&
      parsed.branchId.trim().length > 0
    ) {
      return parsed.branchId;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeStoredWorkingBranch(userId: string, branchId: string): void {
  if (typeof window === "undefined" || !userId || !branchId) return;
  try {
    window.localStorage.setItem(
      WORKING_BRANCH_STORAGE_KEY,
      JSON.stringify({
        userId,
        branchId,
        date: getBangkokDateKey(),
      })
    );
    window.localStorage.setItem("pos_active_branch_id", branchId);
  } catch {}
}

export function clearStoredWorkingBranch(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(WORKING_BRANCH_STORAGE_KEY);
    window.localStorage.removeItem("pos_active_branch_id");
  } catch {}
}
