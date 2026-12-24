import {
  safeCeil,
  isExpressIncludedInItemPrice,
  computeExpressEligibleSubtotal,
} from "@/lib/utils";

export function isTopUpJob(job: { id?: string | null; status?: string | null } | null | undefined): boolean {
  if (!job) return false;
  return job.status === "topup" || String(job.id || "").toUpperCase().startsWith("TU-");
}

export function parseReportDate(value: unknown): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value as string | number);
  return isNaN(d.getTime()) ? null : d;
}

export function getJobEffectivePaymentDate(job: any): Date | null {
  if (!job) return null;
  if (job.status === "cancel") {
    return (
      parseReportDate(job.shopPaidAt) ||
      parseReportDate(job.csoPaidAt) ||
      parseReportDate(job.updatedAt) ||
      parseReportDate(job.createdAt)
    );
  }
  const directPaid = parseReportDate(job.shopPaidAt) || parseReportDate(job.csoPaidAt);
  if (directPaid) return directPaid;

  if (job.adminNotesJson) {
    try {
      const parsed = JSON.parse(job.adminNotesJson);
      if (Array.isArray(parsed?.payments) && parsed.payments.length > 0) {
        for (let i = parsed.payments.length - 1; i >= 0; i--) {
          const ts = parseReportDate(parsed.payments[i]?.timestamp);
          if (ts) return ts;
        }
      }
    } catch {}
  }

  return parseReportDate(job.createdAt);
}

export function isZeroPrepaidCancelStub(
  job: { status?: string | null; totalAmount?: number | null; paymentChannel?: string | null } | null | undefined
): boolean {
  if (!job) return false;
  return (
    job.status === "cancel" &&
    (Number(job.totalAmount) || 0) === 0 &&
    String(job.paymentChannel || "").toLowerCase().includes("pre-paid")
  );
}

export function isJobVatExempt(
  job: { remark?: string | null; adminNotesJson?: string | null } | null | undefined
): boolean {
  if (!job) return false;
  if (job.adminNotesJson) {
    try {
      const parsed = JSON.parse(job.adminNotesJson);
      if (String(parsed?.vatType || "").toLowerCase() === "none") {
        return true;
      }
    } catch {}
  }
  if (typeof job.remark === "string" && /VAT:\s*none/i.test(job.remark)) {
    return true;
  }
  return false;
}

export interface CommercialBreakdownLine {
  item: any;
  qty: number;
  baseLine: number;
  gross: number;
  net: number;
  discount: number;
}

export interface JobCommercialBreakdown {
  items: CommercialBreakdownLine[];
  expressSurcharge: number;
  expressGross: number;
  expressNet: number;
  expressDiscount: number;
  effectiveFee: number;
  feeGross: number;
  feeNet: number;
  feeDiscount: number;
  hasPickup: boolean;
  hasDelivery: boolean;
  targetGross: number;
  targetNet: number;
  explicitDiscount: number;
  fallbackLine: { gross: number; net: number; discount: number } | null;
}

/**
 * Computes commercial line breakdown for a Job so that items + express surcharge
 * + pickup/delivery fees (+ fallback when empty) ALWAYS reconcile 100% with
 * `job.totalAmount` (net) and `job.totalAmount + job.discount` (gross).
 */
export function computeJobCommercialBreakdown(job: any): JobCommercialBreakdown {
  let jobItems: any[] = [];
  if (Array.isArray(job?.items) && job.items.length > 0) {
    jobItems = job.items;
  } else if (job?.itemsJson) {
    try {
      const parsed = JSON.parse(job.itemsJson);
      if (Array.isArray(parsed)) jobItems = parsed;
    } catch {}
  }

  const parsedItems = jobItems.map((item) => {
    const rawQty = Number(item?.quantity ?? item?.qty);
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;
    const rawBase =
      item?.totalPrice != null
        ? Number(item.totalPrice)
        : safeCeil((Number(item?.price) || 0) * qty);
    const baseLine = Number.isFinite(rawBase) && rawBase > 0 ? rawBase : 0;
    return { item, qty, baseLine };
  });

  const remarkStr = String(job?.remark || "");
  const effectiveFee = /Free\s*Delivery/i.test(remarkStr)
    ? 0
    : Math.max(0, Number(job?.fee) || 0);

  const expressMatch = remarkStr.match(/Express\s*(\d+)%/i);
  const expressPercent = expressMatch ? parseInt(expressMatch[1], 10) : 0;
  const expressIncluded = isExpressIncludedInItemPrice({
    brand: job?.brand,
    items: jobItems,
    adminNotesJson: job?.adminNotesJson,
  });
  const expressSurcharge =
    !expressIncluded && expressPercent > 0
      ? safeCeil(computeExpressEligibleSubtotal(jobItems) * (expressPercent / 100))
      : 0;

  let hasPickup = true;
  let hasDelivery = true;
  if (job?.legs) {
    hasPickup = Boolean(job.legs.pickupOutbound || job.legs.pickupInbound);
    hasDelivery = Boolean(job.legs.deliveryOutbound || job.legs.deliveryInbound);
  } else if (job?.legsJson) {
    try {
      const legs = JSON.parse(job.legsJson);
      hasPickup = Boolean(legs?.pickupOutbound || legs?.pickupInbound);
      hasDelivery = Boolean(legs?.deliveryOutbound || legs?.deliveryInbound);
    } catch {}
  }

  const targetNet = Math.max(0, Number(job?.totalAmount) || 0);
  const explicitDiscount = Math.max(0, Number(job?.discount) || 0);
  const targetGross = targetNet + explicitDiscount;

  const itemsSum = parsedItems.reduce((s, it) => s + it.baseLine, 0);
  const rawSum = itemsSum + expressSurcharge + effectiveFee;

  if (rawSum > 0) {
    const grossScale = targetGross / rawSum;
    const netScale = targetNet / rawSum;

    const items: CommercialBreakdownLine[] = parsedItems.map((it) => {
      const gross = it.baseLine * grossScale;
      const net = it.baseLine * netScale;
      return {
        item: it.item,
        qty: it.qty,
        baseLine: it.baseLine,
        gross,
        net,
        discount: gross - net,
      };
    });

    const expressGross = expressSurcharge * grossScale;
    const expressNet = expressSurcharge * netScale;
    const feeGross = effectiveFee * grossScale;
    const feeNet = effectiveFee * netScale;

    return {
      items,
      expressSurcharge,
      expressGross,
      expressNet,
      expressDiscount: expressGross - expressNet,
      effectiveFee,
      feeGross,
      feeNet,
      feeDiscount: feeGross - feeNet,
      hasPickup,
      hasDelivery,
      targetGross,
      targetNet,
      explicitDiscount,
      fallbackLine: null,
    };
  }

  return {
    items: parsedItems.map((it) => ({
      item: it.item,
      qty: it.qty,
      baseLine: 0,
      gross: 0,
      net: 0,
      discount: 0,
    })),
    expressSurcharge: 0,
    expressGross: 0,
    expressNet: 0,
    expressDiscount: 0,
    effectiveFee: 0,
    feeGross: 0,
    feeNet: 0,
    feeDiscount: 0,
    hasPickup,
    hasDelivery,
    targetGross,
    targetNet,
    explicitDiscount,
    fallbackLine:
      targetGross > 0 || targetNet > 0
        ? { gross: targetGross, net: targetNet, discount: explicitDiscount }
        : null,
  };
}
