"use client";

import { toast } from "sonner";

export const SIMULATION_READONLY_COOKIE = "tls_sim_readonly";
export const SIMULATION_READONLY_HEADER = "x-tls-sim-readonly";
export const SIMULATION_READONLY_MESSAGE =
  "โหมดจำลองมุมมอง (View Only) — ไม่สามารถแก้ไขหรือบันทึกข้อมูลได้ กรุณากดออกจากโหมดจำลองก่อน";

const ALLOWED_SIM_MUTATING_API_PATHS = new Set([
  "/api/auth/login",
  "/api/pos/promo/check",
  "/api/reports/sales-forecast/ai-insights",
]);

const WRITE_HTTP_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const INTERCEPTOR_INSTALLED_KEY = Symbol.for("tls.simulation.fetch.interceptor");
const ORIGINAL_FETCH_KEY = Symbol.for("tls.simulation.fetch.original");

let simulationActive = false;
let lastToastAt = 0;

export function clearLegacySimulationCookie(): void {
  if (typeof document !== "undefined" && document.cookie.includes(`${SIMULATION_READONLY_COOKIE}=`)) {
    document.cookie = `${SIMULATION_READONLY_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
  }
}

export function installSimulationFetchInterceptor(): void {
  if (typeof window === "undefined" || typeof window.fetch !== "function") return;
  const win = window as unknown as Record<symbol, unknown>;
  if (win[INTERCEPTOR_INSTALLED_KEY]) return;

  const originalFetch = window.fetch.bind(window);
  win[ORIGINAL_FETCH_KEY] = originalFetch;
  win[INTERCEPTOR_INSTALLED_KEY] = true;

  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!simulationActive) {
      return originalFetch(input, init);
    }

    let resolvedUrl: URL | null = null;
    try {
      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      resolvedUrl = new URL(rawUrl, window.location.href);
    } catch {
      return originalFetch(input, init);
    }

    if (resolvedUrl.origin !== window.location.origin) {
      return originalFetch(input, init);
    }

    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();

    if (
      resolvedUrl.pathname.startsWith("/api/") &&
      WRITE_HTTP_METHODS.has(method) &&
      !ALLOWED_SIM_MUTATING_API_PATHS.has(resolvedUrl.pathname)
    ) {
      notifySimulationReadOnly();
      return Promise.resolve(
        new Response(
          JSON.stringify({
            error: SIMULATION_READONLY_MESSAGE,
            readOnlySimulation: true,
          }),
          {
            status: 403,
            headers: { "Content-Type": "application/json" },
          }
        )
      );
    }

    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers.set(key, value);
      });
    }
    headers.set(SIMULATION_READONLY_HEADER, "1");

    return originalFetch(input, { ...init, headers });
  };
}

export function isUserSimulationActive(): boolean {
  return simulationActive;
}

export function setUserSimulationActive(active: boolean): void {
  simulationActive = Boolean(active);
  if (simulationActive) {
    installSimulationFetchInterceptor();
  }
}

export function notifySimulationReadOnly(): void {
  const now = Date.now();
  if (now - lastToastAt < 1500) return;
  lastToastAt = now;
  toast.warning(SIMULATION_READONLY_MESSAGE);
}

export function assertNotSimulatingWrite(): void {
  if (simulationActive) {
    notifySimulationReadOnly();
    throw new Error(SIMULATION_READONLY_MESSAGE);
  }
}
