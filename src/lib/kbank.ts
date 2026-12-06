/**
 * Kasikorn Bank (K-Payment Gateway v2) Service
 * Supports:
 * 1. Direct Thai QR PromptPay Order & Base64 QR Code Generation (`POST /qr/v2/order` + `POST /qr/v2/qr`)
 * 2. Real-time QR Transaction Status Inquiry (`GET /qr/v2/qr/{order_id}`)
 * 3. 3D Secure Credit/Debit Card Token Charge (`POST /card/v2/charge`) & Inquiry (`GET /card/v2/charge/{charge_id}`)
 * 4. Hosted Customer Checkout Page URL (`/pay/kbank/{jobId}`) supporting both Thai QR & 3DS Visa/MasterCard/JCB
 */

import crypto from 'crypto';

export interface KBankConfig {
  publicKey: string;
  secretKey: string;
  apiBaseUrl: string;
  uiScriptUrl: string;
  cardMid: string;
  cardTid: string;
  thaiQrMid: string;
  merchantName: string;
}

export function getKBankConfig(): KBankConfig {
  const publicKey = (
    process.env.KBANK_PUBLIC_KEY ||
    'pkey_prod_3584Wdpy1EPZUDvbNymbFhtatcsJ8yrbQbi8'
  ).trim();

  const secretKey = (
    process.env.KBANK_SECRET_KEY ||
    'skey_prod_3584ySKKF8MkVqWPLyeBe10T49hoVCBycANO'
  ).trim();

  const apiBaseUrl = (
    process.env.KBANK_API_BASE_URL ||
    'https://kpaymentgateway-services.kasikornbank.com'
  ).trim();

  const uiScriptUrl = (
    process.env.KBANK_UI_SCRIPT_URL ||
    'https://kpaymentgateway.kasikornbank.com/ui/v2/kpayment.min.js'
  ).trim();

  const cardMid = (process.env.KBANK_CARD_MID || '401012100955001').trim();
  const cardTid = (process.env.KBANK_CARD_TID || '74477758').trim();
  const thaiQrMid = (process.env.KBANK_THAI_QR_MID || 'KB000001778493').trim();
  const merchantName = (process.env.KBANK_MERCHANT_NAME || 'THAT LAUNDRY SHOP').trim();

  return {
    publicKey,
    secretKey,
    apiBaseUrl,
    uiScriptUrl,
    cardMid,
    cardTid,
    thaiQrMid,
    merchantName,
  };
}

export function isKBankPaymentChannel(channel?: string | null): boolean {
  if (!channel) return false;
  const lower = String(channel).toLowerCase();
  return lower.includes('kbank') || lower.includes('k-payment') || lower.includes('kasikorn');
}

export interface KBankQrSessionResult {
  success: boolean;
  orderId?: string;
  qrId?: string;
  qrImageBase64?: string;
  qrCodeDataUri?: string;
  rawEmvPayload?: string;
  accountName?: string;
  expireTimeSeconds?: number;
  referenceOrder?: string;
  error?: string;
}

/**
 * Step 1 + Step 2: Create a K-Payment Gateway QR Order (`POST /qr/v2/order`)
 * and immediately generate the official KBank Thai QR PromptPay image (`POST /qr/v2/qr`).
 */
export async function createKBankQrPaymentSession(params: {
  referenceId: string;
  amount: number;
  description?: string;
}): Promise<KBankQrSessionResult> {
  try {
    const { apiBaseUrl, publicKey, secretKey } = getKBankConfig();
    const formattedAmount = Number(params.amount.toFixed(2));
    const cleanRef = String(params.referenceId || '')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 20) || `TLS${Date.now().toString().slice(-8)}`;
    const desc = (params.description || `TLS Order #${params.referenceId}`).slice(0, 100);

    // Step 1: Create QR Order using Secret Key
    const orderRes = await fetch(`${apiBaseUrl}/qr/v2/order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': secretKey,
      },
      body: JSON.stringify({
        amount: formattedAmount,
        currency: 'THB',
        description: desc,
        source_type: 'qr',
        reference_order: cleanRef,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });

    const orderData = await orderRes.json().catch(() => ({}));
    if (!orderRes.ok || !orderData?.id) {
      console.error('[KBank API] Create QR Order failed:', orderData);
      return {
        success: false,
        error:
          orderData?.failure_message ||
          orderData?.message ||
          `KBank Create Order HTTP ${orderRes.status}`,
      };
    }

    const orderId = String(orderData.id);

    // Step 2: Generate Thai QR image & EMV payload using Public Key
    const qrRes = await fetch(`${apiBaseUrl}/qr/v2/qr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': publicKey,
      },
      body: JSON.stringify({
        sof: 'ThaiQR',
        order_id: orderId,
        amount: formattedAmount.toFixed(2),
        currency: 'THB',
        reference_order: cleanRef,
        description: desc,
        metadata: [],
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });

    const qrData = await qrRes.json().catch(() => ({}));
    if (!qrRes.ok || !qrData?.id || !qrData?.image_with_base64) {
      console.error('[KBank API] Generate Thai QR failed:', qrData);
      return {
        success: false,
        orderId,
        error:
          qrData?.failure_message ||
          qrData?.message ||
          `KBank Generate QR HTTP ${qrRes.status}`,
      };
    }

    const base64Raw = String(qrData.image_with_base64).trim();
    const qrCodeDataUri = base64Raw.startsWith('data:image')
      ? base64Raw
      : `data:image/png;base64,${base64Raw}`;

    return {
      success: true,
      orderId,
      qrId: String(qrData.id),
      qrImageBase64: base64Raw,
      qrCodeDataUri,
      rawEmvPayload: qrData.paint_text ? String(qrData.paint_text) : undefined,
      accountName: qrData.account_name ? String(qrData.account_name) : 'บจก. แดท ลอนดรี้ ช็อป',
      expireTimeSeconds: Number(qrData.expire_time_seconds) || 600,
      referenceOrder: cleanRef,
    };
  } catch (err: any) {
    console.error('[KBank API] createKBankQrPaymentSession error:', err);
    return {
      success: false,
      error: err?.message || 'Failed to connect to Kasikorn Bank K-Payment Gateway',
    };
  }
}

export interface KBankTransactionInquiryResult {
  success: boolean;
  isPaid: boolean;
  chargeId?: string;
  orderId?: string;
  amount?: number;
  transactionState?: string;
  paymentMethod?: 'qr' | 'card';
  brand?: string;
  cardMasking?: string;
  redirectUrl?: string;
  failureMessage?: string;
  error?: string;
}

/**
 * Inquire QR Payment Status by KBank `order_id` (`GET /qr/v2/qr/{order_id}`)
 */
export async function inquireKBankQrStatus(orderId: string): Promise<KBankTransactionInquiryResult> {
  if (!orderId) return { success: false, isPaid: false, error: 'Missing orderId' };
  try {
    const { apiBaseUrl, secretKey } = getKBankConfig();
    const res = await fetch(`${apiBaseUrl}/qr/v2/qr/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': secretKey,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });

    const data = await res.json().catch(() => ({}));
    // HTTP 417 "no_transaction_found" simply means the customer hasn't scanned & paid the QR yet
    if (res.status === 417) {
      return {
        success: true,
        isPaid: false,
        transactionState: data?.code || 'Pending',
      };
    }

    if (!res.ok) {
      return {
        success: false,
        isPaid: false,
        error: data?.message || `HTTP ${res.status}`,
      };
    }

    const txState = String(data?.transaction_state || '').trim();
    const isPaid =
      (txState === 'Authorized' || txState === 'Captured' || txState === 'Settled') &&
      data?.status === 'success';

    return {
      success: true,
      isPaid,
      chargeId: data?.id ? String(data.id) : undefined,
      orderId: data?.order_id ? String(data.order_id) : orderId,
      amount: data?.amount !== undefined ? Number(data.amount) : undefined,
      transactionState: txState,
      paymentMethod: 'qr',
      brand: data?.source?.brand || 'ThaiQR',
    };
  } catch (err: any) {
    return {
      success: false,
      isPaid: false,
      error: err?.message || 'Failed to inquire KBank QR status',
    };
  }
}

/**
 * Create a 3D Secure Card Charge from a KPayment UI Token (`POST /card/v2/charge`)
 */
export async function createKBankCardCharge(params: {
  token: string;
  amount: number;
  referenceId: string;
  description?: string;
}): Promise<KBankTransactionInquiryResult> {
  try {
    const { apiBaseUrl, secretKey, cardMid, cardTid } = getKBankConfig();
    const formattedAmount = Number(params.amount.toFixed(2));
    const cleanRef = String(params.referenceId || '')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 20) || `TLS${Date.now().toString().slice(-8)}`;
    const desc = (params.description || `TLS Order #${params.referenceId}`).slice(0, 100);

    const payload: Record<string, any> = {
      amount: formattedAmount,
      currency: 'THB',
      description: desc,
      source_type: 'card',
      mode: 'token',
      token: params.token,
      reference_order: cleanRef,
      additional_data: {
        mid: cardMid,
        tid: cardTid,
      },
    };

    const res = await fetch(`${apiBaseUrl}/card/v2/charge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': secretKey,
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.id) {
      console.error('[KBank API] Card charge failed:', data);
      return {
        success: false,
        isPaid: false,
        error:
          data?.failure_message ||
          data?.message ||
          `KBank Card Charge HTTP ${res.status}`,
      };
    }

    const txState = String(data.transaction_state || '').trim();
    const isPaid =
      (txState === 'Authorized' || txState === 'Captured' || txState === 'Settled') &&
      data.status === 'success';

    return {
      success: true,
      isPaid,
      chargeId: String(data.id),
      amount: data.amount !== undefined ? Number(data.amount) : formattedAmount,
      transactionState: txState,
      paymentMethod: 'card',
      brand: data.source?.brand ? String(data.source.brand).toUpperCase() : 'CARD',
      cardMasking: data.source?.card_masking ? String(data.source.card_masking) : undefined,
      redirectUrl: data.redirect_url ? String(data.redirect_url) : undefined,
      failureMessage: data.failure_message ? String(data.failure_message) : undefined,
    };
  } catch (err: any) {
    console.error('[KBank API] createKBankCardCharge exception:', err);
    return {
      success: false,
      isPaid: false,
      error: err?.message || 'Failed to process KBank card charge',
    };
  }
}

/**
 * Inquire a KBank Card Charge status (`GET /card/v2/charge/{charge_id}`)
 */
export async function inquireKBankCardCharge(chargeId: string): Promise<KBankTransactionInquiryResult> {
  if (!chargeId) return { success: false, isPaid: false, error: 'Missing chargeId' };
  try {
    const { apiBaseUrl, secretKey } = getKBankConfig();
    const res = await fetch(`${apiBaseUrl}/card/v2/charge/${encodeURIComponent(chargeId)}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': secretKey,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });

    if (res.status === 417) {
      return { success: true, isPaid: false, transactionState: 'NotFound' };
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        success: false,
        isPaid: false,
        error: data?.message || `HTTP ${res.status}`,
      };
    }

    const txState = String(data?.transaction_state || '').trim();
    const isPaid =
      (txState === 'Authorized' || txState === 'Captured' || txState === 'Settled') &&
      data?.status === 'success';

    return {
      success: true,
      isPaid,
      chargeId: data?.id ? String(data.id) : chargeId,
      amount: data?.amount !== undefined ? Number(data.amount) : undefined,
      transactionState: txState,
      paymentMethod: 'card',
      brand: data?.source?.brand ? String(data.source.brand).toUpperCase() : 'CARD',
      cardMasking: data?.source?.card_masking ? String(data.source.card_masking) : undefined,
      failureMessage: data?.failure_message ? String(data.failure_message) : undefined,
    };
  } catch (err: any) {
    return {
      success: false,
      isPaid: false,
      error: err?.message || 'Failed to inquire KBank card charge',
    };
  }
}

/**
 * Verify K-Payment Gateway Webhook SHA-256 Checksum
 * Formula: SHA256(id + amount(4 decimals or exact) + currency + status + transaction_state + secretKey)
 */
export function verifyKBankWebhookChecksum(payload: any): boolean {
  if (!payload || !payload.checksum || !payload.id) return false;
  const { secretKey } = getKBankConfig();
  const incomingChecksum = String(payload.checksum).trim().toLowerCase();

  const id = String(payload.id || '');
  const currency = String(payload.currency || 'THB');
  const status = String(payload.status || '');
  const txState = String(payload.transaction_state || '');
  const numAmt = Number(payload.amount || 0);

  const amountCandidates = [
    numAmt.toFixed(4),
    numAmt.toFixed(2),
    String(payload.amount ?? ''),
  ];

  for (const amtStr of amountCandidates) {
    const raw = `${id}${amtStr}${currency}${status}${txState}${secretKey}`;
    const digest = crypto.createHash('sha256').update(raw).digest('hex').toLowerCase();
    if (digest === incomingChecksum) {
      return true;
    }
  }
  return false;
}
