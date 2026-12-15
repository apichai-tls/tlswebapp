/**
 * Runs once when a Next.js server instance starts.
 * Delegates Node-specific shutdown handling to `./instrumentation-node` so Edge builds stay warning-free.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_MANUAL_SIG_HANDLE) {
    const { registerNodeShutdownHandlers } = await import('./instrumentation-node');
    registerNodeShutdownHandlers();
  }
}
