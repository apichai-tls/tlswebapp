import { format } from "date-fns";
import type { ReceiptData, ShopInfo } from "@/components/thermal-receipt-dialog";
import { ensureReceiptFontsLoaded } from "@/lib/receipt-font-loader";
import { inlineLoadedStylesheetsIntoClone } from "@/lib/html2canvas-style-inline";
import { getTransportFeeBreakdown, safeCeil, roundGrandTotal, findMatchingCustomer, formatReceiptCustomerPhone } from "@/lib/utils";
import { customerStore } from "@/lib/store";
import { getClientAuthHeaders } from "@/lib/api";




function formatCurrency(val: number): string {
  return (val || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function cleanRemarkForDisplay(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .split("|")
    .map(p => p.trim())
    .filter(p => !p.startsWith("Proforma:") && !p.startsWith("Revision:") && !p.startsWith("VAT:") && !p.startsWith("VAT [") && !p.startsWith("Promo:") && !p.startsWith("Express") && !p.startsWith("Discount:"))
    .join(" | ")
    .trim();
}

let thermalRenderQueue: Promise<unknown> = Promise.resolve();

/**
 * Generate Thermal Receipt Image using Method 1 (HTML DOM + html2canvas-pro)
 * Guarantees 100% identical styling, logo, fonts, and layout.
 * Serialized via render queue so concurrent captures never collide on document.body.
 */
export function generateThermalReceiptImage(
  receiptData: ReceiptData,
  activeShop?: ShopInfo | null
): Promise<Blob | null> {
  const next = thermalRenderQueue.then(
    () => generateThermalReceiptImageInternal(receiptData, activeShop),
    () => generateThermalReceiptImageInternal(receiptData, activeShop)
  );
  thermalRenderQueue = next.catch(() => {});
  return next;
}

async function generateThermalReceiptImageInternal(
  receiptData: ReceiptData,
  activeShop?: ShopInfo | null
): Promise<Blob | null> {
  if (typeof document === "undefined") return null;

  const container = document.createElement("div");
  container.style.position = "fixed";
  container.style.top = "0";
  container.style.left = "0";
  container.style.zIndex = "-99999";
  container.style.opacity = "0.01";
  container.style.pointerEvents = "none";
  container.style.width = "280px";

  const safeCreatedAt = receiptData.createdAt 
    ? (receiptData.createdAt instanceof Date ? receiptData.createdAt : new Date(receiptData.createdAt))
    : new Date();
  const validCreatedAt = isNaN(safeCreatedAt.getTime()) ? new Date() : safeCreatedAt;
  const formattedDate = format(validCreatedAt, "dd/MM/yyyy HH:mm");

  const subtotalVal = receiptData.subtotal + receiptData.expressSurcharge + (receiptData.deliveryFee || 0) - receiptData.discount;
  const cleanRemark = cleanRemarkForDisplay(receiptData.remark);
  const logoUrl = activeShop?.logoUrl || "/logo.png";
  const docId = receiptData.isDraft 
    ? (receiptData.proformaRevision && receiptData.proformaRevision > 0 
        ? `${cleanRemarkForDisplay(receiptData.proformaId || receiptData.id || "DRAFT")}-R${receiptData.proformaRevision}` 
        : (receiptData.proformaId || receiptData.id || "DRAFT"))
    : `#${receiptData.id}`;

  const itemsHtml = receiptData.items.map(item => `
    <div style="display: flex; font-size: 10px; line-height: 1.25; margin-bottom: 4px;">
      <span style="flex: 1; min-width: 0; padding-right: 8px; text-align: left;">${item.nameEn || item.name}</span>
      <span style="width: 32px; text-align: center; font-family: monospace;">${item.quantity}</span>
      <span style="width: 60px; text-align: right; font-family: monospace;">฿${formatCurrency(safeCeil((item.price || 0) * (item.quantity || 0)))}</span>


    </div>
  `).join("");

  const effectiveDeliveryFee = /Free\s*Delivery/i.test(receiptData.remark || "") ? 0 : receiptData.deliveryFee;
  const feeItems = getTransportFeeBreakdown(effectiveDeliveryFee, receiptData.jobType);
  const deliveryFeeHtml = feeItems.map(item => `
    <div style="display: flex; font-size: 10px; line-height: 1.25; margin-bottom: 4px; font-weight: 500;">
      <span style="flex: 1; min-width: 0; padding-right: 8px; text-align: left;">${item.name}</span>
      <span style="width: 32px; text-align: center; font-family: monospace;">${item.qty}</span>
      <span style="width: 60px; text-align: right; font-family: monospace;">฿${formatCurrency(item.total)}</span>
    </div>
  `).join("");

  container.innerHTML = `
    <div style="width: 280px; background-color: #ffffff; color: #27272a; padding: 20px; font-family: 'Inter', system-ui, -apple-system, sans-serif; position: relative; box-sizing: border-box; text-align: left; font-size: 10px;">
      ${receiptData.isDraft ? `
        <div style="text-align: center; margin-bottom: 8px;">
          <span style="background-color: #e5e5e5; color: #171717; font-weight: bold; font-size: 8px; padding: 2px 8px; border-radius: 9999px; text-transform: uppercase; border: 1px solid #a3a3a3;">
            PROFORMA RECEIPT
          </span>
        </div>
      ` : ""}
      <div style="text-align: center; margin-bottom: 12px;">
        <img src="${logoUrl}" alt="Shop Logo" style="height: 36px; max-width: 120px; object-fit: contain; filter: grayscale(100%) contrast(125%); display: block; margin: 0 auto 6px auto;" />
        <h3 style="font-size: 12px; font-weight: 900; color: #171717; text-transform: uppercase; margin: 0 0 2px 0;">${activeShop?.name || "That Laundry Shop"}</h3>
        <p style="font-size: 9px; color: #52525b; margin: 0 0 2px 0;">${activeShop?.address || "123 Sukhumvit Road, Bangkok"}</p>
        <p style="font-size: 9px; color: #52525b; margin: 0 0 2px 0;">Tel: ${activeShop?.phone || "081-111-2222"}</p>
        ${activeShop?.taxId ? `<p style="font-size: 8.5px; color: #52525b; margin: 0;">TAX ID: ${activeShop.taxId}</p>` : ""}
        <div style="border-top: 1px dashed #a3a3a3; margin: 8px 0;"></div>
      </div>

      <div style="margin-bottom: 8px; line-height: 1.4;">
        <div style="display: flex; justify-content: space-between; font-weight: bold; color: #171717;">
          <span>${receiptData.isDraft ? "PROFORMA NO:" : "RECEIPT NO:"}</span>
          <span style="font-family: monospace;">${docId}</span>
        </div>
        ${!receiptData.isDraft && receiptData.proformaId ? `
          <div style="display: flex; justify-content: space-between; font-weight: bold; color: #171717;">
            <span>PROFORMA NO:</span>
            <span style="font-family: monospace;">${receiptData.proformaRevision && receiptData.proformaRevision > 0 ? `${receiptData.proformaId}-R${receiptData.proformaRevision}` : receiptData.proformaId}</span>
          </div>
        ` : ""}
        <div style="display: flex; justify-content: space-between;">
          <span>DATE:</span>
          <span>${formattedDate}</span>
        </div>
        <div style="display: flex; justify-content: space-between;">
          <span>CUSTOMER:</span>
          <span style="font-weight: bold; color: #171717;">${receiptData.customerName || "Walk-In"}</span>
        </div>
        ${(receiptData.memberId || receiptData.isMember) ? `
        <div style="display: flex; justify-content: space-between;">
          <span>MEMBER ID:</span>
          <span style="font-family: monospace; font-weight: bold; color: #171717;">${receiptData.memberId ? (receiptData.memberId.startsWith("#") ? receiptData.memberId : `#${receiptData.memberId}`) : "MEMBER"}</span>
        </div>
        ` : ""}
        <div style="display: flex; justify-content: space-between;">
          <span>PHONE:</span>
          <span>${formatReceiptCustomerPhone({ jobPhone: receiptData.customerPhone, customer: findMatchingCustomer(customerStore.getSnapshot(), { customerId: receiptData.customerId, customerName: receiptData.customerName, customerPhone: receiptData.customerPhone }) })}</span>
        </div>
        <div style="border-top: 1px dashed #a3a3a3; margin: 8px 0;"></div>
      </div>

      <div style="margin-bottom: 8px;">
        <div style="display: flex; font-weight: bold; color: #171717; margin-bottom: 4px;">
          <span style="flex: 1; text-align: left;">ITEM</span>
          <span style="width: 32px; text-align: center;">QTY</span>
          <span style="width: 60px; text-align: right;">TOTAL</span>
        </div>
        ${itemsHtml}
        <div style="border-top: 1px dashed #a3a3a3; margin: 8px 0;"></div>
      </div>

      <div style="line-height: 1.5; margin-bottom: 12px;">
        <div style="display: flex; justify-content: space-between; border-bottom: 1px dashed #a3a3a3; padding-bottom: 4px; margin-bottom: 4px;">
          <span>SUBTOTAL</span>
          <span style="font-family: monospace;">฿${formatCurrency(receiptData.subtotal != null ? receiptData.subtotal : receiptData.total)}</span>
        </div>
        ${deliveryFeeHtml}
        ${receiptData.expressSurcharge && receiptData.expressSurcharge > 0 ? `
          <div style="display: flex; justify-content: space-between; font-weight: bold; color: #171717;">
            <span>EXPRESS SURCHARGE:</span>
            <span style="font-family: monospace;">+฿${formatCurrency(receiptData.expressSurcharge)}</span>
          </div>
        ` : ""}
        ${receiptData.vatType === "exclusive" && receiptData.vatRate > 0 ? `
          <div style="display: flex; justify-content: space-between; font-weight: bold; color: #171717;">
            <span>VAT (${receiptData.vatRate}%):</span>
            <span style="font-family: monospace;">+฿${formatCurrency(receiptData.vatAmount)}</span>
          </div>
        ` : ""}
        ${receiptData.discount && receiptData.discount > 0 ? `
          <div style="display: flex; justify-content: space-between; font-weight: bold; color: #171717;">
            <span>${receiptData.discountPercent && receiptData.discountPercent > 0 ? `DISCOUNT (${receiptData.discountPercent}%):` : "MANUAL ADJUST:"}</span>
            <span style="font-family: monospace;">-฿${formatCurrency(receiptData.discount)}</span>
          </div>
        ` : ""}
        ${receiptData.promoDiscount && receiptData.promoDiscount > 0 ? `
          <div style="display: flex; justify-content: space-between; font-weight: bold; color: #b45309;">
            <span>PROMO${receiptData.promoCode ? ` (${receiptData.promoCode})` : ""}:</span>
            <span style="font-family: monospace;">-฿${formatCurrency(receiptData.promoDiscount)}</span>
          </div>
        ` : ""}
        ${receiptData.vatType === "inclusive" && receiptData.vatRate > 0 ? `
          <div style="display: flex; justify-content: space-between; font-size: 8px; color: #737373;">
            <span>Includes VAT ${receiptData.vatRate}%</span>
            <span style="font-family: monospace;">฿${formatCurrency(receiptData.vatAmount)}</span>
          </div>
        ` : ""}
        <div style="display: flex; justify-content: space-between; font-size: 13px; font-weight: 900; color: #171717; border-top: 1px solid #171717; padding-top: 4px; margin-top: 4px;">
          <span>GRAND TOTAL</span>
          <span style="font-family: monospace;">฿${formatCurrency(roundGrandTotal(receiptData.total, receiptData.vatType))}</span>
        </div>
      </div>

      <div style="text-align: center; margin-bottom: 8px; padding-top: 4px; border-top: 1px dashed #a3a3a3;">
        <div style="font-size: 11px; font-weight: 900; color: #000000; text-transform: uppercase;">
          ${receiptData.status === "cancel"
            ? "VOIDED / REFUNDED"
            : (receiptData.isPaid && !receiptData.isDraft
                ? `PAID (${receiptData.paymentChannel || "CASH"})`
                : "UNPAID - PAY ON PICKUP")}
        </div>
        ${receiptData.isMember && (receiptData.walletBalanceAfter != null || receiptData.walletBalance !== undefined) ? `
          <div style="display: flex; justify-content: space-between; font-weight: bold; color: #171717; border-top: 1px dashed #a3a3a3; border-bottom: 1px dashed #a3a3a3; padding: 4px 0; margin-top: 4px; font-size: 9px;">
            <span>MEMBER BALANCE:</span>
            <span style="font-family: monospace;">฿${formatCurrency(Number((!receiptData.isDraft && receiptData.walletBalanceAfter != null) ? receiptData.walletBalanceAfter : (receiptData.walletBalance ?? 0)))}</span>
          </div>
        ` : ""}
      </div>

      ${cleanRemark ? `
        <div style="padding: 6px; background-color: #f5f5f5; border-radius: 4px; font-size: 8.5px; border: 1px solid #e5e7eb; margin-bottom: 8px;">
          <strong>REMARKS:</strong> ${cleanRemark}
        </div>
      ` : ""}

      <div style="text-align: center; border-top: 1px solid #e5e7eb; padding-top: 8px; color: #737373; font-size: 8px;">
        ${receiptData.isDraft ? "This is a proforma invoice, not an official tax receipt." : "Thank you for your business!"}
      </div>
    </div>
  `;

  document.body.appendChild(container);

  try {
    // Ensure Inter font is loaded before capturing — key fix for font consistency
    await ensureReceiptFontsLoaded();

    const html2canvas = (await import("html2canvas-pro")).default;
    const targetEl = container.firstElementChild as HTMLElement;
    const canvas = await html2canvas(targetEl, {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      backgroundColor: "#ffffff",
      logging: false,
      imageTimeout: 5000,
      onclone: (clonedDoc: Document) => {
        inlineLoadedStylesheetsIntoClone(clonedDoc);
      },
      ignoreElements: (el) => {
        const tag = el.tagName?.toUpperCase();
        if (tag === "HEAD" || tag === "STYLE" || tag === "LINK" || el.closest?.("head")) return false;
        if (el.querySelector?.("style, link[rel='stylesheet']")) return false;
        if (targetEl.contains(el) || el.contains(targetEl)) return false;
        return true;
      },
    });

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png")
    );
    return blob;
  } catch (err) {
    console.error("DOM Thermal receipt capture failed:", err);
    return null;
  } finally {
    if (container.parentNode) {
      container.parentNode.removeChild(container);
    }
  }
}

/**
 * Upload a receipt/proforma image blob to GCS with fallback to local storage
 */
export async function uploadReceiptImage(blob: Blob, entityId: string, filename: string): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const signRes = await fetch("/api/upload-url", {
        method: "POST",
        headers: getClientAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          entityType: "job",
          entityId: entityId || "unknown",
          subType: "proofs",
          contentType: "image/png",
          filename
        })
      });
      if (signRes.ok) {
        const signData = await signRes.json();
        if (signData.uploadUrl && signData.publicUrl) {
          const putRes = await fetch(signData.uploadUrl, {
            method: "PUT",
            headers: { "Content-Type": "image/png" },
            body: blob
          });
          if (putRes.ok) return (filename.startsWith("receipt-") || filename.startsWith("proforma-")) ? `${signData.publicUrl}?v=${Date.now()}` : signData.publicUrl;
        }
      }
    } catch (gcsErr) {
      console.warn(`GCS upload attempt ${attempt + 1} failed:`, gcsErr);
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  try {
    const file = new File([blob], filename, { type: "image/png" });
    const formData = new FormData();
    formData.append("file", file);
    formData.append("entityType", "job");
    formData.append("entityId", entityId || "unknown");
    formData.append("subType", "proofs");
    const res = await fetch("/api/upload-local", {
      method: "POST",
      headers: getClientAuthHeaders(),
      body: formData,
    });
    const data = await res.json();
    if (data.success && data.publicUrl) return (filename.startsWith("receipt-") || filename.startsWith("proforma-")) ? `${data.publicUrl}?v=${Date.now()}` : data.publicUrl;
  } catch (localErr) {
    console.error("Local upload failed:", localErr);
  }
  return null;
}

