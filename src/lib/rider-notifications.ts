import { Capacitor, registerPlugin } from "@capacitor/core";

export type RiderAlertKind = "assigned" | "removed";

interface RiderAlertServicePlugin {
  start(options: { baseUrl: string; riderId: string; token?: string }): Promise<{ started: boolean }>;
  stop(): Promise<{ stopped: boolean }>;
  markSelfAction(options: { taskId: string }): Promise<void>;
  isRunning(): Promise<{ running: boolean }>;
}

const RiderAlertServiceNative = registerPlugin<RiderAlertServicePlugin>("RiderAlertService");

const CHANNEL_ID = "tls_rider_jobs";
let nextNotificationId = 1000;
let isInitialized = false;
let audioCtxRef: AudioContext | null = null;

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!audioCtxRef) {
    audioCtxRef = new AudioCtx();
  }
  if (audioCtxRef.state === "suspended") {
    audioCtxRef.resume().catch(() => {});
  }
  return audioCtxRef;
}

/**
 * Unlocks WebView / mobile AudioContext on user gesture so alert chimes play reliably at full volume.
 */
export function unlockRiderAlertAudio(): void {
  try {
    getOrCreateAudioContext();
  } catch {
    // Safe no-op if audio is unavailable
  }
}

/**
 * Returns true once Asia/Bangkok (UTC+7) local time reaches 10:00 AM,
 * avoiding notification noise before/during the 09:50 AM Auto-Assign batch.
 */
export function isAfter10AmBangkok(now: Date = new Date()): boolean {
  const bkkMs = now.getTime() + 7 * 60 * 60 * 1000;
  const bkkHour = new Date(bkkMs).getUTCHours();
  return bkkHour >= 10;
}

function getLocalNotificationsPlugin() {
  if (!Capacitor.isNativePlatform()) return null;
  if (!Capacitor.isPluginAvailable("LocalNotifications")) return null;
  return import("@capacitor/local-notifications").then((m) => m.LocalNotifications);
}

/**
 * Initializes Android notification permissions, channel, and tap handler.
 * Safe no-op on Web and on older APKs without LocalNotifications compiled in.
 */
export async function initRiderLocalNotifications(
  onTapJob?: (jobId: string) => void
): Promise<() => void> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("LocalNotifications")) {
    return () => {};
  }

  let removed = false;
  let tapHandle: { remove: () => Promise<void> } | null = null;

  try {
    const LocalNotifications = await getLocalNotificationsPlugin();
    if (!LocalNotifications || removed) return () => {};

    if (!isInitialized) {
      isInitialized = true;
      const perm = await LocalNotifications.checkPermissions().catch(() => ({ display: "prompt" }));
      if (perm?.display !== "granted") {
        await LocalNotifications.requestPermissions().catch(() => {});
      }

      if (Capacitor.getPlatform() === "android") {
        await LocalNotifications.createChannel({
          id: CHANNEL_ID,
          name: "Rider Job Alerts (แจ้งเตือนงานไรเดอร์)",
          description: "Alerts for newly assigned, cancelled, or moved rider jobs",
          importance: 5,
          visibility: 1,
          vibration: true,
        }).catch(() => {});
      }
    }

    if (onTapJob) {
      tapHandle = await LocalNotifications.addListener(
        "localNotificationActionPerformed",
        (action) => {
          const jobId = action?.notification?.extra?.jobId;
          if (typeof jobId === "string" && jobId) {
            onTapJob(jobId);
          }
        }
      );
      if (removed) {
        tapHandle.remove().catch(() => {});
      }
    }
  } catch (err) {
    console.warn("[RiderNotifications] Init skipped:", err);
  }

  return () => {
    removed = true;
    if (tapHandle) {
      tapHandle.remove().catch(() => {});
    }
  };
}

/**
 * Plays a loud, clear chime in WebView through a dynamics compressor + master gain so riders can hear
 * alerts outdoors over traffic/engine noise, paired with vibration when supported.
 */
export function playRiderAlertSound(kind: RiderAlertKind): void {
  if (typeof window === "undefined") return;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(kind === "assigned" ? [220, 90, 260] : [300, 100, 300]);
      } catch {}
    }

    const ctx = getOrCreateAudioContext();
    if (!ctx) return;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-10, ctx.currentTime);
    compressor.knee.setValueAtTime(6, ctx.currentTime);
    compressor.ratio.setValueAtTime(6, ctx.currentTime);
    compressor.attack.setValueAtTime(0.003, ctx.currentTime);
    compressor.release.setValueAtTime(0.15, ctx.currentTime);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.95, ctx.currentTime);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    const now = ctx.currentTime;
    const isAssigned = kind === "assigned";
    const freqs = isAssigned ? [783.99, 987.77, 1318.51] : [659.25, 440.0];
    const noteStep = isAssigned ? 0.11 : 0.14;
    const noteLen = isAssigned ? 0.22 : 0.24;
    const repeatOffsets = isAssigned ? [0, 0.5] : [0, 0.42];

    for (const offset of repeatOffsets) {
      freqs.forEach((freq, idx) => {
        const startAt = now + offset + idx * noteStep;
        const stopAt = startAt + noteLen;

        // Primary triangle tone (bright & loud without harsh square clipping)
        const oscMain = ctx.createOscillator();
        const gainMain = ctx.createGain();
        oscMain.type = "triangle";
        oscMain.frequency.setValueAtTime(freq, startAt);
        gainMain.gain.setValueAtTime(0.001, startAt);
        gainMain.gain.exponentialRampToValueAtTime(0.85, startAt + 0.015);
        gainMain.gain.exponentialRampToValueAtTime(0.001, stopAt);
        oscMain.connect(gainMain);
        gainMain.connect(compressor);
        oscMain.start(startAt);
        oscMain.stop(stopAt + 0.02);

        // Octave overtone for outdoor clarity
        const oscHarmonic = ctx.createOscillator();
        const gainHarmonic = ctx.createGain();
        oscHarmonic.type = "sine";
        oscHarmonic.frequency.setValueAtTime(freq * 2, startAt);
        gainHarmonic.gain.setValueAtTime(0.001, startAt);
        gainHarmonic.gain.exponentialRampToValueAtTime(0.3, startAt + 0.015);
        gainHarmonic.gain.exponentialRampToValueAtTime(0.001, stopAt);
        oscHarmonic.connect(gainHarmonic);
        gainHarmonic.connect(compressor);
        oscHarmonic.start(startAt);
        oscHarmonic.stop(stopAt + 0.02);
      });
    }
  } catch {
    // AudioContext may be blocked prior to user gesture on web
  }
}

/**
 * Plays alert sound and schedules an immediate Android LocalNotification when available.
 */
export async function dispatchRiderJobNotification(params: {
  title: string;
  body: string;
  kind: RiderAlertKind;
  jobId: string;
}): Promise<void> {
  playRiderAlertSound(params.kind);

  try {
    const LocalNotifications = await getLocalNotificationsPlugin();
    if (!LocalNotifications) return;

    nextNotificationId = (nextNotificationId % 900000) + 1;
    await LocalNotifications.schedule({
      notifications: [
        {
          id: nextNotificationId,
          title: params.title,
          body: params.body,
          channelId: CHANNEL_ID,
          extra: {
            jobId: params.jobId,
            kind: params.kind,
          },
        },
      ],
    });
  } catch (err) {
    console.warn("[RiderNotifications] Schedule failed:", err);
  }
}

/**
 * Starts the native Android Foreground Service (v1.3+) so alerts arrive even when minimized or screen-locked.
 * Safe no-op on Web browsers and older APKs without RiderAlertService.
 */
export async function startRiderBackgroundAlertService(params: {
  baseUrl: string;
  riderId: string;
  token?: string;
}): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("RiderAlertService")) {
    return false;
  }
  try {
    const res = await RiderAlertServiceNative.start({
      baseUrl: params.baseUrl,
      riderId: params.riderId,
      token: params.token || "",
    });
    return Boolean(res?.started);
  } catch (err) {
    console.warn("[RiderAlertService] Start skipped:", err);
    return false;
  }
}

/**
 * Stops the native Android background alert polling service when the rider goes offline or logs out.
 */
export async function stopRiderBackgroundAlertService(): Promise<void> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("RiderAlertService")) {
    return;
  }
  try {
    await RiderAlertServiceNative.stop();
  } catch (err) {
    console.warn("[RiderAlertService] Stop skipped:", err);
  }
}

/**
 * Prevents the background service from alerting on a task the rider just completed/cancelled themselves.
 */
export function markRiderBackgroundSelfAction(taskId: string): void {
  if (!taskId || !Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("RiderAlertService")) {
    return;
  }
  RiderAlertServiceNative.markSelfAction({ taskId }).catch(() => {});
}
