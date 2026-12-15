const globalForShutdown = globalThis as unknown as {
  __tlsGracefulShutdownHooks?: Map<string, () => Promise<void>>;
  __tlsGracefulShutdownRegistered?: boolean;
};

/**
 * Node.js-only shutdown signal coordinator when `NEXT_MANUAL_SIG_HANDLE=1` is set
 * (Cloud Run standalone Docker runner) so even idle containers exit cleanly on
 * SIGTERM/SIGINT, while active WhatsApp QR holders flush Signal keys first.
 */
export function registerNodeShutdownHandlers(): void {
  if (typeof process === 'undefined' || typeof process.once !== 'function') return;
  if (globalForShutdown.__tlsGracefulShutdownRegistered) return;
  globalForShutdown.__tlsGracefulShutdownRegistered = true;

  if (!globalForShutdown.__tlsGracefulShutdownHooks) {
    globalForShutdown.__tlsGracefulShutdownHooks = new Map();
  }

  let shuttingDown = false;
  const handleSignal = (exitCode: number) => {
    if (shuttingDown) return;
    shuttingDown = true;
    void (async () => {
      try {
        const hooks = Array.from(globalForShutdown.__tlsGracefulShutdownHooks?.values() || []);
        if (hooks.length > 0) {
          await Promise.race([
            Promise.allSettled(hooks.map((fn) => fn())),
            new Promise<void>((resolve) => setTimeout(resolve, 8500)),
          ]);
        }
      } catch {
      } finally {
        process.exit(exitCode);
      }
    })();
  };

  process.once('SIGTERM', () => handleSignal(143));
  process.once('SIGINT', () => handleSignal(130));
}
