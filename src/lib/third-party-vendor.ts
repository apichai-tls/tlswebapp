export type ThirdPartyVendorKey = "grab" | "lalamove" | "other";

export const THIRD_PARTY_VENDOR_PREFIX = "vendor:";

export const THIRD_PARTY_VENDOR_OPTIONS: {
  id: string;
  key: ThirdPartyVendorKey;
  label: string;
  shortLabel: string;
  badgeClass: string;
  tableBadgeClass: string;
  accentBgClass: string;
  accentBorderClass: string;
  accentTextClass: string;
}[] = [
  {
    id: "vendor:grab",
    key: "grab",
    label: "Grab",
    shortLabel: "Grab",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
    tableBadgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
    accentBgClass: "bg-emerald-50/70",
    accentBorderClass: "border-emerald-200",
    accentTextClass: "text-emerald-800",
  },
  {
    id: "vendor:lalamove",
    key: "lalamove",
    label: "Lalamove",
    shortLabel: "Lalamove",
    badgeClass: "bg-orange-100 text-orange-800 border-orange-300",
    tableBadgeClass: "bg-orange-50 text-orange-800 border-orange-200",
    accentBgClass: "bg-orange-50/70",
    accentBorderClass: "border-orange-200",
    accentTextClass: "text-orange-800",
  },
  {
    id: "vendor:other",
    key: "other",
    label: "Other (3rd Party)",
    shortLabel: "3rd Party",
    badgeClass: "bg-purple-100 text-purple-800 border-purple-300",
    tableBadgeClass: "bg-purple-50 text-purple-800 border-purple-200",
    accentBgClass: "bg-purple-50/70",
    accentBorderClass: "border-purple-200",
    accentTextClass: "text-purple-800",
  },
];

export const FILTER_ALL_THIRD_PARTY = "__all_third_party__";

export interface ThirdPartyLegInfo {
  vendor: ThirdPartyVendorKey;
  vendorName?: string;
  trackingUrl?: string;
  cost?: number | null;
}

export interface JobThirdPartyInfo {
  pickup?: ThirdPartyLegInfo | null;
  delivery?: ThirdPartyLegInfo | null;
}

export function isThirdPartyRiderId(riderId?: string | null): boolean {
  return typeof riderId === "string" && riderId.startsWith(THIRD_PARTY_VENDOR_PREFIX);
}

export function getThirdPartyVendorKey(riderId?: string | null): ThirdPartyVendorKey | null {
  if (!isThirdPartyRiderId(riderId)) return null;
  const raw = String(riderId).slice(THIRD_PARTY_VENDOR_PREFIX.length).toLowerCase();
  if (raw === "grab" || raw === "lalamove" || raw === "other") return raw;
  return "other";
}

export function getThirdPartyVendorMeta(riderIdOrKey?: string | null) {
  if (!riderIdOrKey) return null;
  const key = isThirdPartyRiderId(riderIdOrKey)
    ? getThirdPartyVendorKey(riderIdOrKey)
    : (riderIdOrKey.toLowerCase() as ThirdPartyVendorKey);
  return THIRD_PARTY_VENDOR_OPTIONS.find((v) => v.key === key) || null;
}

export function getThirdPartyDisplayName(
  riderId?: string | null,
  legInfo?: ThirdPartyLegInfo | null
): string {
  if (!isThirdPartyRiderId(riderId)) return "";
  const key = getThirdPartyVendorKey(riderId);
  if (key === "other" && legInfo?.vendorName?.trim()) {
    return legInfo.vendorName.trim();
  }
  const meta = getThirdPartyVendorMeta(riderId);
  return meta ? meta.shortLabel : "3rd Party";
}

export function isHttpUrl(val?: string | null): boolean {
  if (!val) return false;
  const trimmed = val.trim();
  return /^https?:\/\/\S+$/i.test(trimmed);
}

export function normalizeThirdPartyLegInfo(
  riderId?: string | null,
  raw?: Partial<ThirdPartyLegInfo> | null
): ThirdPartyLegInfo | null {
  if (!isThirdPartyRiderId(riderId)) return null;
  const vendor = getThirdPartyVendorKey(riderId) || "other";
  const costNum =
    raw?.cost !== undefined && raw?.cost !== null && String(raw.cost).trim() !== ""
      ? Math.max(0, Number(raw.cost))
      : null;

  const trackingUrl = (raw?.trackingUrl || "").trim();

  return {
    vendor,
    ...(vendor === "other" && raw?.vendorName?.trim() ? { vendorName: raw.vendorName.trim() } : {}),
    ...(trackingUrl ? { trackingUrl } : {}),
    ...(costNum !== null && Number.isFinite(costNum) ? { cost: costNum } : {}),
  };
}

export function parseJobThirdPartyInfo(
  adminNotesJson?: string | null
): JobThirdPartyInfo {
  if (!adminNotesJson) return {};
  try {
    const parsed =
      typeof adminNotesJson === "string" ? JSON.parse(adminNotesJson) : adminNotesJson;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return {
      pickup: parsed.thirdPartyPickup && typeof parsed.thirdPartyPickup === "object"
        ? (parsed.thirdPartyPickup as ThirdPartyLegInfo)
        : null,
      delivery: parsed.thirdPartyDelivery && typeof parsed.thirdPartyDelivery === "object"
        ? (parsed.thirdPartyDelivery as ThirdPartyLegInfo)
        : null,
    };
  } catch {
    return {};
  }
}

export function getThirdPartySummaryText(
  riderId?: string | null,
  legInfo?: ThirdPartyLegInfo | null
): string {
  if (!isThirdPartyRiderId(riderId)) return "";
  const parts: string[] = [getThirdPartyDisplayName(riderId, legInfo)];
  if (legInfo?.cost !== undefined && legInfo?.cost !== null && Number(legInfo.cost) > 0) {
    parts.push(`฿${Number(legInfo.cost).toLocaleString()}`);
  }
  if (legInfo?.trackingUrl) {
    parts.push(legInfo.trackingUrl);
  }
  return parts.join(" • ");
}

export function formatRiderOrVendorName(
  riderId: string | null | undefined,
  riders: { id: string; name: string; nickname?: string }[],
  legInfo?: ThirdPartyLegInfo | null,
  preferNickname = false
): string {
  if (!riderId) return "";
  if (isThirdPartyRiderId(riderId)) {
    return getThirdPartyDisplayName(riderId, legInfo);
  }
  const r = riders.find((item) => item.id === riderId);
  if (!r) return riderId;
  return preferNickname ? r.nickname || r.name : r.name;
}
