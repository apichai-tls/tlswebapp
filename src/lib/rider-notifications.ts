import { Capacitor } from "@capacitor/core";

export type RiderAlertKind = "assigned" | "removed";

const CHANNEL_ID = "tls_rider_jobs";
let nextNotificationId = 1000;
let isInitialized = false;
let audioCtxRef: AudioContext | null = null;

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
 * Plays a short non-blocking chime in WebView (ascending for new job, descending for removed/cancelled).
 */
export function playRiderAlertSound(kind: RiderAlertKind): void {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtxRef) {
      audioCtxRef = new AudioCtx();
    }
    const ctx = audioCtxRef;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const freqs = kind === "assigned" ? [659.25, 880] : [523.25, 349.23];

    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.12);
      gain.gain.setValueAtTime(0.001, now + idx * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.16, now + idx * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.12);
      osc.stop(now + idx * 0.12 + 0.24);
    });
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
