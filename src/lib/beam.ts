/**
 * Beam Checkout Payment Gateway Service
 * Handles communication with Beam API for online payments.
 */

export interface CreatePaymentLinkParams {
  referenceId: string;
  amount: number; // in THB, e.g. 150.00
  description?: string;
  redirectUrl?: string;
  customerPhone?: string;
  orderItems?: Array<{
    itemName: string;
    price: number; // in satang
    quantity: number;
    description?: string;
  }>;
}

export interface BeamPaymentLinkResponse {
  id: string;
  url: string;
}

export interface BeamApiResult<T = any> {
  success: boolean;
  data?: T;
  error?: string;
}

/**
 * Checks whether a payment channel string represents a Beam payment
 */
export function isBeamPaymentChannel(channel?: string | null): boolean {
  if (!channel) return false;
  return String(channel).toLowerCase().includes('beam');
}

/**
 * Resolves the effective accounting / settlement timestamp for Beam payments.
 * Rule: Any Beam payment occurring at or after 19:00 (7:00 PM) Thailand time (UTC+7)
 * is rolled over to the next calendar day at 09:00 (9:00 AM) Thailand time.
 */
export function resolveBeamSettlementDate(
  actualDate: Date = new Date(),
  channel?: string | null
): {
  effectiveDate: Date;
  actualDate: Date;
  isRolledOver: boolean;
} {
  // If a channel is explicitly provided and is NOT a Beam channel, return actualDate as-is
  if (channel !== undefined && channel !== null && !isBeamPaymentChannel(channel)) {
    return {
      effectiveDate: actualDate,
      actualDate,
      isRolledOver: false,
    };
  }

  const BKK_OFFSET_MS = 7 * 60 * 60 * 1000;
  const bkkTime = new Date(actualDate.getTime() + BKK_OFFSET_MS);
  const bkkYear = bkkTime.getUTCFullYear();
  const bkkMonth = bkkTime.getUTCMonth();
  const bkkDay = bkkTime.getUTCDate();
  const bkkHour = bkkTime.getUTCHours();

  // Cut-off at 19:00 (7:00 PM) Thailand time -> roll over to next day 09:00 AM Thailand time (02:00 UTC)
  if (bkkHour >= 19) {
    const nextDayNineAmBkkUtc = new Date(Date.UTC(bkkYear, bkkMonth, bkkDay + 1, 9 - 7, 0, 0, 0));
    return {
      effectiveDate: nextDayNineAmBkkUtc,
      actualDate,
      isRolledOver: true,
    };
  }

  return {
    effectiveDate: actualDate,
    actualDate,
    isRolledOver: false,
  };
}

function getBeamConfig() {
  const merchantId = process.env.BEAM_MERCHANT_ID || 'thatlaundryshop-0yf371';
  const apiKey = process.env.BEAM_API_KEY || 'PwPOMzqGWp+v66fpLu0meKrj+Xiz6PWKIgVNo7qtxzc=';
  const baseUrl = process.env.BEAM_API_BASE_URL || 'https://api.beamcheckout.com';

  const basicAuth = Buffer.from(`${merchantId}:${apiKey}`).toString('base64');
  const authHeader = `Basic ${basicAuth}`;

  return { merchantId, apiKey, baseUrl, authHeader };
}

/**
 * Normalizes a Beam Checkout URL to force the English (`/en/...`) locale path
 * without altering the payment link ID, path segments, or query string.
 */
export function toEnglishBeamUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return rawUrl;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'beamcheckout.com' && !host.endsWith('.beamcheckout.com')) {
      return rawUrl;
    }
    if (/^\/en(\/|$)/i.test(parsed.pathname)) {
      return trimmed;
    }
    if (/^\/th(\/|$)/i.test(parsed.pathname)) {
      parsed.pathname = parsed.pathname.replace(/^\/th(\/|$)/i, '/en$1');
    } else {
      parsed.pathname = `/en${parsed.pathname.startsWith('/') ? '' : '/'}${parsed.pathname}`;
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Create a hosted Beam Payment Link (supports Credit Card, PromptPay, Mobile Banking)
 */
export async function createBeamPaymentLink(
  params: CreatePaymentLinkParams
): Promise<BeamApiResult<BeamPaymentLinkResponse>> {
  try {
    const { baseUrl, authHeader } = getBeamConfig();
    const netAmountSatang = Math.round(params.amount * 100);

    const payload: any = {
      order: {
        currency: 'THB',
        description: params.description || `Order #${params.referenceId}`,
        netAmount: netAmountSatang,
        referenceId: params.referenceId,
      },
      linkSettings: {
        card: { isEnabled: true },
        qrPromptPay: { isEnabled: true },
        mobileBanking: { isEnabled: false },
        eWallets: { isEnabled: false },
        buyNowPayLater: { isEnabled: false },
      },
    };

    if (params.redirectUrl) {
      payload.redirectUrl = params.redirectUrl;
    }

    if (params.orderItems && params.orderItems.length > 0) {
      payload.order.orderItems = params.orderItems;
    }

    const response = await fetch(`${baseUrl}/api/v1/payment-links`, {
      method: 'POST',
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const resData = await response.json();

    if (!response.ok || !resData.id) {
      console.error('[Beam API] Create Payment Link failed:', resData);
      return {
        success: false,
        error: resData.message || resData.error?.errorMessage || `HTTP ${response.status}`,
      };
    }

    return {
      success: true,
      data: {
        id: resData.id,
        url: toEnglishBeamUrl(resData.url),
      },
    };
  } catch (err: any) {
    console.error('[Beam API] Exception creating payment link:', err);
    return {
      success: false,
      error: err.message || 'Failed to connect to Beam Payment Gateway',
    };
  }
}

/**
 * Check charge status directly from Beam API
 */
export async function getBeamChargesByReference(referenceId: string): Promise<BeamApiResult<any[]>> {
  try {
    const { baseUrl, authHeader } = getBeamConfig();

    const response = await fetch(`${baseUrl}/api/v1/charges`, {
      method: 'GET',
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    });

    if (!response.ok) {
      return { success: false, error: `HTTP ${response.status}` };
    }

    const resData = await response.json();
    const allCharges = resData.data || [];
    
    // Filter by referenceId
    const matching = allCharges.filter((c: any) => 
      c.referenceId === referenceId || 
      c.reference_id === referenceId ||
      c.customer?.referenceId === referenceId
    );

    return {
      success: true,
      data: matching,
    };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Get Payment Link details directly from Beam API
 */
export async function getBeamPaymentLink(paymentLinkId: string): Promise<BeamApiResult<any>> {
  try {
    const { baseUrl, authHeader } = getBeamConfig();
    const response = await fetch(`${baseUrl}/api/v1/payment-links/${paymentLinkId}`, {
      method: 'GET',
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });

    if (!response.ok) {
      return { success: false, error: `HTTP ${response.status}` };
    }

    const resData = await response.json();
    return {
      success: true,
      data: resData,
    };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Disable a Beam Payment Link
 */
export async function disableBeamPaymentLink(paymentLinkId: string): Promise<boolean> {
  try {
    const { baseUrl, authHeader } = getBeamConfig();
    const response = await fetch(`${baseUrl}/api/v1/payment-links/${paymentLinkId}/disable`, {
      method: 'PATCH',
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json',
      },
    });
    return response.ok;
  } catch {
    return false;
  }
}
