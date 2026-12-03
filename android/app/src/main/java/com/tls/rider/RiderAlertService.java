package com.tls.rider;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;
import android.webkit.CookieManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

public class RiderAlertService extends Service {
    private static final String TAG = "RiderAlertService";

    public static final String ACTION_START = "com.tls.rider.action.START_ALERTS";
    public static final String ACTION_STOP = "com.tls.rider.action.STOP_ALERTS";
    public static final String EXTRA_BASE_URL = "baseUrl";
    public static final String EXTRA_RIDER_ID = "riderId";
    public static final String EXTRA_TOKEN = "token";

    private static final String PREFS_NAME = "tls_rider_bg_alert_prefs";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_BASE_URL = "baseUrl";
    private static final String KEY_RIDER_ID = "riderId";
    private static final String KEY_TOKEN = "token";

    private static final String CHANNEL_SERVICE_ID = "tls_rider_bg_service_v1";
    private static final String CHANNEL_ASSIGNED_ID = "tls_rider_bg_assigned_v1";
    private static final String CHANNEL_REMOVED_ID = "tls_rider_bg_removed_v1";
    private static final int SERVICE_NOTIF_ID = 41001;
    private static final long POLL_INTERVAL_SECONDS = 20L;
    private static final long SELF_SUPPRESS_TTL_MS = 30_000L;

    public static volatile boolean isServiceRunning = false;

    private static final ConcurrentHashMap<String, Long> suppressedSelfTaskIds = new ConcurrentHashMap<>();

    public static void markSelfAction(String taskId) {
        if (taskId != null && !taskId.isEmpty()) {
            suppressedSelfTaskIds.put(taskId, System.currentTimeMillis() + SELF_SUPPRESS_TTL_MS);
        }
    }

    private static boolean isSelfSuppressed(String taskId) {
        Long expiry = suppressedSelfTaskIds.get(taskId);
        if (expiry == null) return false;
        if (System.currentTimeMillis() > expiry) {
            suppressedSelfTaskIds.remove(taskId);
            return false;
        }
        return true;
    }

    private static class TaskSnapshot {
        final String taskId;
        final String jobId;
        final String legType;
        final String customerName;
        final String location;
        final String timeLabel;

        TaskSnapshot(String taskId, String jobId, String legType, String customerName, String location, String timeLabel) {
            this.taskId = taskId;
            this.jobId = jobId;
            this.legType = legType;
            this.customerName = customerName;
            this.location = location;
            this.timeLabel = timeLabel;
        }
    }

    private ScheduledExecutorService scheduler;
    private ScheduledFuture<?> pollFuture;
    private final AtomicInteger alertNotifId = new AtomicInteger(42000);

    private String baseUrl = "";
    private String riderId = "";
    private String token = "";

    private final Map<String, TaskSnapshot> prevActiveMap = new HashMap<>();
    private boolean hasBaseline = false;

    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannels();
        scheduler = Executors.newSingleThreadScheduledExecutor();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String action = intent != null ? intent.getAction() : null;

        if (ACTION_STOP.equals(action)) {
            prefs.edit().putBoolean(KEY_ENABLED, false).apply();
            stopPolling();
            stopSelfCleanly();
            return START_NOT_STICKY;
        }

        if (intent != null && ACTION_START.equals(action)) {
            String nextUrl = intent.getStringExtra(EXTRA_BASE_URL);
            String nextRider = intent.getStringExtra(EXTRA_RIDER_ID);
            String nextToken = intent.getStringExtra(EXTRA_TOKEN);
            if (nextUrl != null) baseUrl = nextUrl;
            if (nextRider != null) riderId = nextRider;
            if (nextToken != null) token = nextToken;

            prefs.edit()
                .putBoolean(KEY_ENABLED, true)
                .putString(KEY_BASE_URL, baseUrl)
                .putString(KEY_RIDER_ID, riderId)
                .putString(KEY_TOKEN, token)
                .apply();
        } else {
            boolean enabled = prefs.getBoolean(KEY_ENABLED, false);
            if (!enabled) {
                stopSelfCleanly();
                return START_NOT_STICKY;
            }
            baseUrl = prefs.getString(KEY_BASE_URL, "");
            riderId = prefs.getString(KEY_RIDER_ID, "");
            token = prefs.getString(KEY_TOKEN, "");
        }

        if (baseUrl == null || baseUrl.isEmpty() || riderId == null || riderId.isEmpty()) {
            stopSelfCleanly();
            return START_NOT_STICKY;
        }

        startForegroundSafely();
        isServiceRunning = true;
        restartPolling();
        return START_STICKY;
    }

    private void startForegroundSafely() {
        Notification notification = buildServiceNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(SERVICE_NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
        } else {
            startForeground(SERVICE_NOTIF_ID, notification);
        }
    }

    private void stopPolling() {
        if (pollFuture != null) {
            pollFuture.cancel(true);
            pollFuture = null;
        }
    }

    private void stopSelfCleanly() {
        isServiceRunning = false;
        prevActiveMap.clear();
        hasBaseline = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        stopSelf();
    }

    private void restartPolling() {
        stopPolling();
        if (scheduler == null || scheduler.isShutdown()) {
            scheduler = Executors.newSingleThreadScheduledExecutor();
        }
        pollFuture = scheduler.scheduleWithFixedDelay(
            this::pollOnceSafe,
            0L,
            POLL_INTERVAL_SECONDS,
            TimeUnit.SECONDS
        );
    }

    private void pollOnceSafe() {
        try {
            pollOnce();
        } catch (Throwable t) {
            Log.w(TAG, "Poll error: " + t.getMessage());
        }
    }

    private void pollOnce() throws Exception {
        String cleanBase = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        String endpoint = cleanBase + "/api/rider/task-snapshot?riderId=" + URLEncoder.encode(riderId, "UTF-8");

        HttpURLConnection conn = (HttpURLConnection) new URL(endpoint).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(10_000);
        conn.setReadTimeout(10_000);
        conn.setRequestProperty("Accept", "application/json");
        conn.setRequestProperty("Cache-Control", "no-store");

        if (token != null && !token.isEmpty()) {
            conn.setRequestProperty("Authorization", "Bearer " + token);
        }
        try {
            String cookies = CookieManager.getInstance().getCookie(endpoint);
            if (cookies != null && !cookies.isEmpty()) {
                conn.setRequestProperty("Cookie", cookies);
            }
        } catch (Throwable ignored) {
        }

        int code = conn.getResponseCode();
        if (code == 401 || code == 403) {
            Log.i(TAG, "Unauthorized (" + code + "), stopping background alert service.");
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, false).apply();
            stopPolling();
            stopSelfCleanly();
            return;
        }
        if (code < 200 || code >= 300) {
            return;
        }

        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
        } finally {
            conn.disconnect();
        }

        JSONObject root = new JSONObject(sb.toString());
        if (!root.optBoolean("ok", false)) return;

        String riderStatus = root.optString("riderStatus", "offline");
        if ("offline".equalsIgnoreCase(riderStatus)) {
            Log.i(TAG, "Rider is offline on server, stopping background alert service.");
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, false).apply();
            stopPolling();
            stopSelfCleanly();
            return;
        }

        boolean isAfter10AmBkk = root.optBoolean("isAfter10AmBkk", false);
        JSONArray activeArr = root.optJSONArray("activeTasks");
        JSONArray cancelledArr = root.optJSONArray("recentlyCancelledJobIds");
        JSONArray completedArr = root.optJSONArray("recentlyCompletedTaskIds");

        Set<String> cancelledJobIds = new HashSet<>();
        if (cancelledArr != null) {
            for (int i = 0; i < cancelledArr.length(); i++) {
                cancelledJobIds.add(cancelledArr.optString(i));
            }
        }

        Set<String> completedTaskIds = new HashSet<>();
        if (completedArr != null) {
            for (int i = 0; i < completedArr.length(); i++) {
                completedTaskIds.add(completedArr.optString(i));
            }
        }

        Map<String, TaskSnapshot> currMap = new HashMap<>();
        if (activeArr != null) {
            for (int i = 0; i < activeArr.length(); i++) {
                JSONObject item = activeArr.optJSONObject(i);
                if (item == null) continue;
                String taskId = item.optString("taskId");
                if (taskId.isEmpty()) continue;
                currMap.put(
                    taskId,
                    new TaskSnapshot(
                        taskId,
                        item.optString("jobId"),
                        item.optString("legType", "pickup"),
                        item.optString("customerName", "ลูกค้า"),
                        item.optString("location", "-"),
                        item.optString("timeLabel", "")
                    )
                );
            }
        }

        if (!hasBaseline) {
            prevActiveMap.clear();
            prevActiveMap.putAll(currMap);
            hasBaseline = true;
            return;
        }

        List<TaskSnapshot> added = new ArrayList<>();
        for (Map.Entry<String, TaskSnapshot> entry : currMap.entrySet()) {
            if (!prevActiveMap.containsKey(entry.getKey())) {
                added.add(entry.getValue());
            }
        }

        List<TaskSnapshot> removed = new ArrayList<>();
        for (Map.Entry<String, TaskSnapshot> entry : prevActiveMap.entrySet()) {
            String taskId = entry.getKey();
            if (currMap.containsKey(taskId)) continue;
            if (isSelfSuppressed(taskId)) continue;
            if (completedTaskIds.contains(taskId) && !cancelledJobIds.contains(entry.getValue().jobId)) {
                continue;
            }
            removed.add(entry.getValue());
        }

        prevActiveMap.clear();
        prevActiveMap.putAll(currMap);

        // Foreground app uses real-time SSE + Web Audio; skip duplicate system notifications while app is open
        if (MainActivity.isAppInForeground) {
            return;
        }

        if (!added.isEmpty() && isAfter10AmBkk) {
            if (added.size() <= 3) {
                for (TaskSnapshot t : added) {
                    boolean isPickup = "pickup".equals(t.legType);
                    String title = isPickup
                        ? ("📦 งานรับผ้าใหม่ #" + t.jobId)
                        : ("🚚 งานส่งผ้าใหม่ #" + t.jobId);
                    String body = t.customerName + " (" + t.timeLabel + " น.) • " + t.location;
                    postAlertNotification(CHANNEL_ASSIGNED_ID, title, body, true);
                }
            } else {
                String title = "📦 มีงานใหม่เพิ่ม " + added.size() + " งาน";
                StringBuilder body = new StringBuilder();
                for (int i = 0; i < Math.min(3, added.size()); i++) {
                    if (i > 0) body.append(", ");
                    TaskSnapshot t = added.get(i);
                    body.append("#").append(t.jobId).append(" ").append(t.customerName);
                }
                postAlertNotification(CHANNEL_ASSIGNED_ID, title, body.toString(), true);
            }
        }

        if (!removed.isEmpty()) {
            if (removed.size() <= 3) {
                for (TaskSnapshot t : removed) {
                    String legLabel = "pickup".equals(t.legType) ? "ขารับ" : "ขาส่ง";
                    boolean isCancelled = cancelledJobIds.contains(t.jobId);
                    String title = isCancelled
                        ? ("❌ งานถูกยกเลิก #" + t.jobId)
                        : ("🔄 งานถูกย้ายออก (" + legLabel + ") #" + t.jobId);
                    String body = t.customerName + " (" + t.timeLabel + " น.) • " + t.location;
                    postAlertNotification(CHANNEL_REMOVED_ID, title, body, false);
                }
            } else {
                String title = "🔄 มีการยกเลิก/ย้ายงานออก " + removed.size() + " งาน";
                StringBuilder body = new StringBuilder();
                for (int i = 0; i < Math.min(3, removed.size()); i++) {
                    if (i > 0) body.append(", ");
                    TaskSnapshot t = removed.get(i);
                    body.append("#").append(t.jobId).append(" ").append(t.customerName);
                }
                postAlertNotification(CHANNEL_REMOVED_ID, title, body.toString(), false);
            }
        }
    }

    private Notification buildServiceNotification() {
        PendingIntent openAppIntent = createLaunchAppPendingIntent();
        return new NotificationCompat.Builder(this, CHANNEL_SERVICE_ID)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle("TLS Rider Online")
            .setContentText("พร้อมรับแจ้งเตือนงานอัตโนมัติ (แม้อยู่หน้าจออื่น)")
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openAppIntent)
            .build();
    }

    private void postAlertNotification(String channelId, String title, String body, boolean isAssigned) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        Uri soundUri = getRawSoundUri(isAssigned ? R.raw.rider_job_assigned : R.raw.rider_job_removed);
        long[] pattern = isAssigned ? new long[]{0L, 220L, 90L, 260L} : new long[]{0L, 300L, 100L, 300L};

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, channelId)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setVibrate(pattern)
            .setSound(soundUri)
            .setContentIntent(createLaunchAppPendingIntent());

        nm.notify(alertNotifId.incrementAndGet(), builder.build());
    }

    private PendingIntent createLaunchAppPendingIntent() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(this, 0, launchIntent, flags);
    }

    private Uri getRawSoundUri(int resId) {
        return Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + getPackageName() + "/" + resId);
    }

    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel svcChannel = new NotificationChannel(
            CHANNEL_SERVICE_ID,
            "Rider Online Status",
            NotificationManager.IMPORTANCE_LOW
        );
        svcChannel.setDescription("สถานะรอรับแจ้งเตือนงานขณะออนไลน์");
        svcChannel.setSound(null, null);
        svcChannel.enableVibration(false);
        nm.createNotificationChannel(svcChannel);

        AudioAttributes audioAttrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        NotificationChannel assignedChannel = new NotificationChannel(
            CHANNEL_ASSIGNED_ID,
            "งานใหม่เข้า (Rider New Job)",
            NotificationManager.IMPORTANCE_HIGH
        );
        assignedChannel.setDescription("แจ้งเตือนดังชัดเมื่อมีงานรับ/ส่งใหม่ถูกจ่ายเข้ามา");
        assignedChannel.setSound(getRawSoundUri(R.raw.rider_job_assigned), audioAttrs);
        assignedChannel.enableVibration(true);
        assignedChannel.setVibrationPattern(new long[]{0L, 220L, 90L, 260L});
        assignedChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(assignedChannel);

        NotificationChannel removedChannel = new NotificationChannel(
            CHANNEL_REMOVED_ID,
            "งานยกเลิก/ย้ายออก (Rider Job Cancelled)",
            NotificationManager.IMPORTANCE_HIGH
        );
        removedChannel.setDescription("แจ้งเตือนเมื่อมีงานถูกยกเลิก เลื่อนเวลา หรือย้ายออก");
        removedChannel.setSound(getRawSoundUri(R.raw.rider_job_removed), audioAttrs);
        removedChannel.enableVibration(true);
        removedChannel.setVibrationPattern(new long[]{0L, 300L, 100L, 300L});
        removedChannel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(removedChannel);
    }

    @Override
    public void onDestroy() {
        isServiceRunning = false;
        stopPolling();
        if (scheduler != null) {
            scheduler.shutdownNow();
            scheduler = null;
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
