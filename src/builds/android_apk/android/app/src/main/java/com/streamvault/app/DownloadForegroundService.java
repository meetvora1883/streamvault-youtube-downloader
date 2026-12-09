package com.streamvault.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import com.getcapacitor.JSArray;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import com.yausername.youtubedl_android.YoutubeDLResponse;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Foreground Service managing independent per-download notifications, live telemetry,
 * original video thumbnail rendering, smart ETA/speed tracking, and network recovery.
 */
public class DownloadForegroundService extends Service {
    public static final String PREFS_NAME = "streamvault_prefs";
    public static final String KEY_TASKS_JSON = "active_tasks_json";
    public static final String KEY_PAYLOADS_JSON = "active_payloads_json";

    public static final String CHANNEL_ACTIVE = "streamvault_active_downloads";
    public static final String CHANNEL_COMPLETED = "streamvault_completed_downloads";
    public static final String CHANNEL_ALERTS = "streamvault_alerts";
    public static final String GROUP_KEY = "com.streamvault.app.DOWNLOADS";

    public static final int SUMMARY_ID = 100;
    public static final int NETWORK_ALERT_ID = 101;
    public static final int PREVIEW_NOTIF_ID = 109;

    public static final String ACTION_UPDATE_TASK = "com.streamvault.app.FG_UPDATE_TASK";
    public static final String ACTION_REMOVE_TASK = "com.streamvault.app.FG_REMOVE_TASK";
    public static final String ACTION_SHOW_ALERT = "com.streamvault.app.FG_SHOW_ALERT";
    public static final String ACTION_PREVIEW_STYLE = "com.streamvault.app.FG_PREVIEW_STYLE";
    public static final String EXTRA_TASK_JSON = "task_json";
    public static final String EXTRA_TASK_ID = "task_id";
    public static final String EXTRA_ALERT_TITLE = "alert_title";
    public static final String EXTRA_ALERT_MSG = "alert_msg";

    private static final Map<String, TaskSnapshot> TASKS = new LinkedHashMap<>();
    private static final Map<String, JSONObject> PAYLOADS = new ConcurrentHashMap<>();
    private static final Set<String> ACTIVE_IDS = ConcurrentHashMap.newKeySet();
    private static final Set<String> PAUSED_IDS = ConcurrentHashMap.newKeySet();
    private static final Set<String> CANCELLED_IDS = ConcurrentHashMap.newKeySet();
    private static final ExecutorService BG_RUNNER = Executors.newCachedThreadPool();
    private static final ScheduledExecutorService WAKE_RENEWER = Executors.newSingleThreadScheduledExecutor();
    private static final long WAKE_LOCK_TIMEOUT_MS = 10 * 60 * 1000L;
    private static final long WAKE_LOCK_RENEW_MS = 8 * 60 * 1000L;
    private static ScheduledFuture<?> wakeRenewFuture;
    private static final String KEY_DEV_LOGS = "dev_logs_json";
    private static int completedCountSession = 0;
    private static long completedBytesSession = 0L;
    private static PowerManager.WakeLock wakeLock;

    private final ExecutorService renderPool = Executors.newFixedThreadPool(2);
    private NotificationManager nm;
    private ConnectivityManager cm;
    private ConnectivityManager.NetworkCallback netCallback;
    private boolean isForeground = false;
    private boolean wasDisconnected = false;

    public static class TaskSnapshot {
        public String id;
        public String title;
        public String status;
        public String stage;
        public String quality;
        public int percent;
        public long downloaded;
        public long total;
        public double speed;
        public double avgSpeed;
        public int speedSamples;
        public double etaSeconds;
        public String durationText;
        public String thumbnailUrl;
        public String filepath;
        public String storageState;
        public String savedLocation;
        public boolean muted;
        public String error;

        public static TaskSnapshot fromJson(JSONObject o) {
            TaskSnapshot t = new TaskSnapshot();
            t.id = o.optString("id", "");
            t.title = o.optString("title", "StreamVault Download");
            t.status = o.optString("status", "QUEUED");
            t.stage = o.optString("stage", "");
            t.quality = o.optString("quality", "");
            t.percent = (int) Math.round(o.optDouble("percent", 0));
            t.downloaded = o.optLong("downloaded", 0);
            t.total = o.optLong("total", 0);
            t.speed = o.optDouble("speed", 0);
            t.etaSeconds = o.optDouble("eta", -1);
            t.durationText = o.optString("duration_h", "");
            t.thumbnailUrl = o.optString("thumbnail", "");
            t.filepath = o.optString("filepath", "");
            t.storageState = o.optString("storage_state", "");
            t.savedLocation = o.optString("saved_location", "");
            t.muted = o.optBoolean("muted", false);
            t.error = o.optString("error", "");
            return t;
        }

        public JSONObject toJson() {
            JSONObject o = new JSONObject();
            try {
                o.put("id", id);
                o.put("title", title);
                o.put("status", status);
                o.put("stage", stage != null ? stage : "");
                o.put("quality", quality);
                o.put("percent", percent);
                o.put("downloaded", downloaded);
                o.put("total", total);
                o.put("speed", speed);
                o.put("eta", etaSeconds);
                o.put("duration_h", durationText);
                o.put("thumbnail", thumbnailUrl);
                o.put("filepath", filepath);
                o.put("storage_state", storageState != null ? storageState : "");
                o.put("saved_location", savedLocation != null ? savedLocation : "");
                o.put("muted", muted);
                o.put("error", error);
            } catch (Exception ignored) {}
            return o;
        }

        public boolean isOngoing() {
            return "QUEUED".equals(status)
                    || "FETCHING INFO".equals(status)
                    || "DOWNLOADING".equals(status)
                    || "PAUSED".equals(status)
                    || "MERGING".equals(status)
                    || "EMBEDDING METADATA".equals(status);
        }
    }

    public static int notifIdFor(String taskId) {
        return 1000 + Math.abs(taskId.hashCode() % 100000);
    }

    public static boolean hasActiveDownloads() {
        synchronized (TASKS) {
            for (TaskSnapshot t : TASKS.values()) {
                if ("DOWNLOADING".equals(t.status) || "FETCHING INFO".equals(t.status) || "MERGING".equals(t.status)) {
                    return true;
                }
            }
        }
        return false;
    }

    public static boolean hasAnyOngoing() {
        synchronized (TASKS) {
            for (TaskSnapshot t : TASKS.values()) {
                if (t.isOngoing()) return true;
            }
        }
        return false;
    }

    public static void updateTask(Context ctx, JSONObject taskJson) {
        Intent i = new Intent(ctx, DownloadForegroundService.class);
        i.setAction(ACTION_UPDATE_TASK);
        i.putExtra(EXTRA_TASK_JSON, taskJson.toString());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(i);
        } else {
            ctx.startService(i);
        }
    }

    public static void removeTask(Context ctx, String taskId) {
        Intent i = new Intent(ctx, DownloadForegroundService.class);
        i.setAction(ACTION_REMOVE_TASK);
        i.putExtra(EXTRA_TASK_ID, taskId);
        ctx.startService(i);
    }

    public static void showAlert(Context ctx, String title, String msg) {
        Intent i = new Intent(ctx, DownloadForegroundService.class);
        i.setAction(ACTION_SHOW_ALERT);
        i.putExtra(EXTRA_ALERT_TITLE, title);
        i.putExtra(EXTRA_ALERT_MSG, msg);
        ctx.startService(i);
    }

    public static void previewStyle(Context ctx) {
        Intent i = new Intent(ctx, DownloadForegroundService.class);
        i.setAction(ACTION_PREVIEW_STYLE);
        ctx.startService(i);
    }

    private static synchronized void acquireWakeLock(Context ctx) {
        try {
            if (wakeLock == null && ctx != null) {
                PowerManager pm = (PowerManager) ctx.getApplicationContext().getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StreamVault::DownloadWakeLock");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null) {
                wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
            }
            if (wakeRenewFuture == null || wakeRenewFuture.isCancelled() || wakeRenewFuture.isDone()) {
                wakeRenewFuture = WAKE_RENEWER.scheduleAtFixedRate(
                        DownloadForegroundService::renewWakeLockIfActive,
                        WAKE_LOCK_RENEW_MS,
                        WAKE_LOCK_RENEW_MS,
                        TimeUnit.MILLISECONDS
                );
            }
        } catch (Exception ignored) {}
    }

    private static synchronized void renewWakeLockIfActive() {
        try {
            if (hasAnyOngoing() || !ACTIVE_IDS.isEmpty()) {
                if (wakeLock != null) {
                    wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
                }
            } else {
                releaseWakeLockIfIdle();
            }
        } catch (Exception ignored) {}
    }

    private static synchronized void releaseWakeLockIfIdle() {
        try {
            if (!hasAnyOngoing() && ACTIVE_IDS.isEmpty()) {
                if (wakeRenewFuture != null) {
                    wakeRenewFuture.cancel(false);
                    wakeRenewFuture = null;
                }
                if (wakeLock != null && wakeLock.isHeld()) {
                    wakeLock.release();
                }
            }
        } catch (Exception ignored) {}
    }

    private static synchronized void forceReleaseWakeLock() {
        try {
            if (wakeRenewFuture != null) {
                wakeRenewFuture.cancel(false);
                wakeRenewFuture = null;
            }
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {}
    }

    public static void logDevEvent(Context ctx, String taskId, long startElapsed, String category, String stage, String detail) {
        try {
            double elapsedSec = Math.max(0, (SystemClock.elapsedRealtime() - startElapsed) / 1000.0);
            JSONObject entry = new JSONObject();
            entry.put("ts", System.currentTimeMillis());
            entry.put("elapsed", String.format(Locale.US, "+%.2fs", elapsedSec));
            entry.put("taskId", taskId != null ? taskId : "global");
            entry.put("category", category != null ? category : "timing");
            entry.put("stage", stage != null ? stage : "INFO");
            entry.put("detail", detail != null ? detail : "");
            SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            synchronized (KEY_DEV_LOGS) {
                JSONArray arr = new JSONArray(prefs.getString(KEY_DEV_LOGS, "[]"));
                JSONArray next = new JSONArray();
                int start = Math.max(0, arr.length() - 299);
                for (int i = start; i < arr.length(); i++) next.put(arr.get(i));
                next.put(entry);
                prefs.edit().putString(KEY_DEV_LOGS, next.toString()).apply();
            }
            StreamVaultNotificationPlugin.dispatchDevLog(entry);
        } catch (Exception ignored) {}
    }

    public static JSArray getDevLogsArray(Context ctx) {
        try {
            String raw = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_DEV_LOGS, "[]");
            return new JSArray(raw);
        } catch (Exception e) {
            return new JSArray();
        }
    }

    public static void clearDevLogs(Context ctx) {
        ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit().putString(KEY_DEV_LOGS, "[]").apply();
    }

    public static String formatDevLogsText(Context ctx) {
        StringBuilder sb = new StringBuilder("StreamVault Developer Timing Logs\n=================================\n");
        try {
            JSONArray arr = new JSONArray(ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getString(KEY_DEV_LOGS, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                sb.append("[").append(o.optString("elapsed")).append("] [")
                  .append(o.optString("taskId")).append("] ")
                  .append(o.optString("stage")).append(" — ")
                  .append(o.optString("detail")).append("\n");
            }
        } catch (Exception ignored) {}
        return sb.toString();
    }

    public static JSArray getPersistedTasksArray(Context ctx) {
        JSArray out = new JSArray();
        synchronized (TASKS) {
            for (TaskSnapshot t : TASKS.values()) out.put(t.toJson());
        }
        return out;
    }

    public static void pauseNativeTask(Context ctx, String taskId) {
        PAUSED_IDS.add(taskId);
        StudioEngine.cancelProcess(taskId);
        logDevEvent(ctx, taskId, SystemClock.elapsedRealtime(), "timing", "PAUSE", "User paused download");
        synchronized (TASKS) {
            TaskSnapshot t = TASKS.get(taskId);
            if (t != null) {
                t.status = "PAUSED";
                t.speed = 0;
                t.etaSeconds = -1;
                updateTask(ctx, t.toJson());
                StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(t.toJson());
            }
        }
    }

    public static void cancelNativeTask(Context ctx, String taskId) {
        CANCELLED_IDS.add(taskId);
        PAUSED_IDS.remove(taskId);
        StudioEngine.cancelProcess(taskId);
        logDevEvent(ctx, taskId, SystemClock.elapsedRealtime(), "timing", "CANCEL", "User cancelled download");
        synchronized (TASKS) {
            TaskSnapshot t = TASKS.get(taskId);
            if (t != null) {
                t.status = "STOPPED";
                t.speed = 0;
                t.etaSeconds = -1;
                StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(t.toJson());
            }
        }
        removeTask(ctx, taskId);
    }

    public static void resumeNativeTask(Context ctx, String taskId) {
        PAUSED_IDS.remove(taskId);
        CANCELLED_IDS.remove(taskId);
        JSONObject payload = PAYLOADS.get(taskId);
        if (payload != null) {
            logDevEvent(ctx, taskId, SystemClock.elapsedRealtime(), "timing", "RESUME", "Resuming immediately on .part file");
            enqueueNativeDownload(ctx, payload);
        }
    }

    private static void persistPayloads(Context ctx) {
        try {
            JSONObject root = new JSONObject();
            for (Map.Entry<String, JSONObject> e : PAYLOADS.entrySet()) {
                root.put(e.getKey(), e.getValue());
            }
            ctx.getApplicationContext()
                    .getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .edit()
                    .putString(KEY_PAYLOADS_JSON, root.toString())
                    .apply();
        } catch (Exception ignored) {}
    }

    public static void enqueueNativeDownload(Context ctx, JSONObject payload) {
        if (payload == null) return;
        final Context appCtx = ctx.getApplicationContext();
        final String id = payload.optString("id", "");
        if (id.isEmpty()) return;
        if (!ACTIVE_IDS.add(id)) {
            return;
        }
        PAYLOADS.put(id, payload);
        persistPayloads(appCtx);
        PAUSED_IDS.remove(id);
        CANCELLED_IDS.remove(id);
        acquireWakeLock(appCtx);

        final long t0 = SystemClock.elapsedRealtime();
        BG_RUNNER.execute(() -> {
            try {
                runNativeTask(appCtx, payload, t0);
            } finally {
                ACTIVE_IDS.remove(id);
                releaseWakeLockIfIdle();
            }
        });

        TaskSnapshot initSnap = TaskSnapshot.fromJson(payload);
        initSnap.status = "DOWNLOADING";
        initSnap.stage = "Starting engine…";
        initSnap.error = "";
        updateTask(appCtx, initSnap.toJson());
        StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(initSnap.toJson());
        logDevEvent(appCtx, id, t0, "timing", "TASK_QUEUED",
                payload.optString("quality", "") + " | " + payload.optString("url", ""));
    }

    private static List<String> jsonArrayToList(JSONArray arr) {
        List<String> out = new ArrayList<>();
        if (arr != null) for (int i = 0; i < arr.length(); i++) out.add(arr.optString(i, ""));
        return out;
    }

    private static long parseSizeBytes(String num, String unit) {
        try {
            double v = Double.parseDouble(num);
            String u = unit.toUpperCase(Locale.US);
            if (u.equals("KIB")) return Math.round(v * 1024);
            if (u.equals("MIB")) return Math.round(v * 1048576);
            if (u.equals("GIB")) return Math.round(v * 1073741824);
            if (u.equals("KB")) return Math.round(v * 1000);
            if (u.equals("MB")) return Math.round(v * 1000000);
            if (u.equals("GB")) return Math.round(v * 1000000000);
            return Math.round(v);
        } catch (Exception e) {
            return 0;
        }
    }

    private static void runNativeTask(Context ctx, JSONObject payload, long t0) {
        String id = payload.optString("id", "");
        String url = payload.optString("url", "");
        JSONArray rawArgs = payload.optJSONArray("args");
        if (rawArgs == null) rawArgs = payload.optJSONArray("primaryArgs");
        List<String> argsToRun = jsonArrayToList(rawArgs);
        JSONArray rawFallback = payload.optJSONArray("fallbackArgs");
        List<String> fallbackArgs = jsonArrayToList(rawFallback);

        TaskSnapshot snap = TaskSnapshot.fromJson(payload);
        snap.status = "DOWNLOADING";
        snap.stage = payload.optBoolean("isAudio", false) ? "Downloading Audio" : "Downloading Media";
        snap.error = "";

        final Pattern pctPat = Pattern.compile("(\\d+(?:\\.\\d+)?)%");
        final Pattern szPat = Pattern.compile("of\\s+~?\\s*([\\d.]+)\\s*([KMG]i?B)", Pattern.CASE_INSENSITIVE);
        final Pattern spPat = Pattern.compile("at\\s+([\\d.]+)\\s*([KMG]i?B)/s", Pattern.CASE_INSENSITIVE);
        final Pattern etaPat = Pattern.compile("ETA\\s+(?:(\\d+):)?(\\d{1,2}):(\\d{2})", Pattern.CASE_INSENSITIVE);

        final long[] lastEmitMs = {0L};
        final long[] baseDone = {0L};
        final long[] curTotal = {0L};
        final long expectedBytes = payload.optLong("expected_bytes", 0L);

        YoutubeDLResponse res = null;
        Exception lastErr = null;

        if (!PAUSED_IDS.contains(id) && !CANCELLED_IDS.contains(id)) {
            logDevEvent(ctx, id, t0, "timing", "YTDLP_EXEC_START", "Authoritative single-pass execution");
            final boolean[] stalled = {false};
            final boolean[] execDone = {false};
            final boolean[] isMuxing = {false};
            final boolean[] firstByteLogged = {false};
            final long[] lastBytesTime = {SystemClock.elapsedRealtime()};
            final long[] lastBytesVal = {0L};
            Thread watchdog = new Thread(() -> {
                while (!execDone[0] && !PAUSED_IDS.contains(id) && !CANCELLED_IDS.contains(id)) {
                    try { Thread.sleep(2000L); } catch (InterruptedException ie) { break; }
                    if (PAUSED_IDS.contains(id) || isMuxing[0] || snap.percent >= 98 || !"DOWNLOADING".equals(snap.status)) {
                        lastBytesTime[0] = SystemClock.elapsedRealtime();
                        continue;
                    }
                    long idleMs = SystemClock.elapsedRealtime() - lastBytesTime[0];
                    long thresholdMs = firstByteLogged[0] ? 30000L : 60000L;
                    if (!execDone[0] && idleMs > thresholdMs) {
                        stalled[0] = true;
                        logDevEvent(ctx, id, t0, "error", "STALL_WATCHDOG",
                                String.format(Locale.US, "No progress for %.1fs (%d%%, %s, stage=%s) — cancelling stalled process",
                                        idleMs / 1000.0, snap.percent, fmtBytes(snap.downloaded), snap.stage != null ? snap.stage : ""));
                        StudioEngine.cancelProcess(id);
                        break;
                    }
                }
            }, "sv-stall-" + id);
            watchdog.start();
            try {
                PoTokenGenerator.start(ctx);
                YoutubeDLRequest req = new YoutubeDLRequest(url);
                StudioEngine.addArgsList(req, argsToRun);
                res = YoutubeDL.getInstance().execute(req, id, (progress, eta, line) -> {
                    if (PAUSED_IDS.contains(id) || CANCELLED_IDS.contains(id)) return kotlin.Unit.INSTANCE;
                    String l = line != null ? line : "";
                    if (!firstByteLogged[0] && (l.contains("[youtube]") || l.contains("[info]") || l.contains("Destination:"))) {
                        lastBytesTime[0] = SystemClock.elapsedRealtime();
                    }
                    if (l.contains("ERROR:") || l.contains("WARNING:")) {
                        logDevEvent(ctx, id, t0, l.contains("ERROR:") ? "error" : "raw", "RAW_YTDLP", l);
                    }
                    if (l.contains("[Merger]") || l.contains("Merging")) {
                        isMuxing[0] = true;
                        lastBytesTime[0] = SystemClock.elapsedRealtime();
                        snap.status = "MERGING";
                        snap.speed = 0;
                        logDevEvent(ctx, id, t0, "timing", "FFMPEG_MERGE", "Merging streams & metadata");
                        updateTask(ctx, snap.toJson());
                        StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(snap.toJson());
                        return kotlin.Unit.INSTANCE;
                    }
                    if (l.contains("[ExtractAudio]") || l.contains("[EmbedThumbnail]") || l.contains("[Metadata]") || l.contains("[FixupM4a]")) {
                        isMuxing[0] = true;
                        lastBytesTime[0] = SystemClock.elapsedRealtime();
                        snap.status = "EMBEDDING METADATA";
                        snap.speed = 0;
                        updateTask(ctx, snap.toJson());
                        StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(snap.toJson());
                        return kotlin.Unit.INSTANCE;
                    }
                    Matcher pm = pctPat.matcher(l);
                    double rawPct = progress >= 0 ? progress : (pm.find() ? Double.parseDouble(pm.group(1)) : -1);
                    if (rawPct < 0) return kotlin.Unit.INSTANCE;

                    Matcher szm = szPat.matcher(l);
                    long streamTot = szm.find() ? parseSizeBytes(szm.group(1), szm.group(2)) : (curTotal[0] > 0 ? curTotal[0] : expectedBytes);
                    if (curTotal[0] > 0 && streamTot > 0 && Math.abs(streamTot - curTotal[0]) > 1048576L && rawPct < 25) {
                        baseDone[0] += curTotal[0];
                        logDevEvent(ctx, id, t0, "timing", "STREAM_2_START", "Audio stream started");
                    }
                    if (streamTot > 0) curTotal[0] = streamTot;
                    long curDone = streamTot > 0 ? Math.round(streamTot * Math.min(100.0, rawPct) / 100.0) : 0;
                    long done = baseDone[0] + curDone;
                    long tot = Math.max(expectedBytes, Math.max(baseDone[0] + streamTot, done));
                    int pct = tot > 0 ? (int) Math.min(99, Math.round(done * 100.0 / tot)) : (int) Math.round(rawPct);

                    Matcher spm = spPat.matcher(l);
                    double spd = spm.find() ? parseSizeBytes(spm.group(1), spm.group(2)) : 0;
                    Matcher etam = etaPat.matcher(l);
                    double parsedEta = eta >= 0 ? eta : (etam.find()
                            ? (Integer.parseInt(etam.group(1) != null ? etam.group(1) : "0") * 3600
                            + Integer.parseInt(etam.group(2)) * 60 + Integer.parseInt(etam.group(3))) : -1);

                    if (!firstByteLogged[0] && done > 0) {
                        firstByteLogged[0] = true;
                        logDevEvent(ctx, id, t0, "timing", "FIRST_BYTE", fmtBytes(done) + " received");
                    }

                    snap.status = "DOWNLOADING";
                    snap.stage = payload.optBoolean("isAudio", false) ? "Downloading Audio" : "Downloading Media";
                    snap.error = "";
                    snap.percent = pct;
                    if (done > lastBytesVal[0] || (rawPct >= 0 && (done > 0 || spd > 0))) {
                        if (done > lastBytesVal[0]) lastBytesVal[0] = done;
                        lastBytesTime[0] = SystemClock.elapsedRealtime();
                    }
                    snap.downloaded = done;
                    snap.total = tot;
                    if (spd > 0) snap.speed = spd;
                    if (parsedEta >= 0) snap.etaSeconds = parsedEta;

                    long now = SystemClock.elapsedRealtime();
                    if (now - lastEmitMs[0] >= 350L) {
                        lastEmitMs[0] = now;
                        updateTask(ctx, snap.toJson());
                        StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(snap.toJson());
                    }
                    return kotlin.Unit.INSTANCE;
                });
                execDone[0] = true;
                lastErr = null;
            } catch (Exception e) {
                execDone[0] = true;
                if (!PAUSED_IDS.contains(id) && !CANCELLED_IDS.contains(id)) {
                    lastErr = e;
                    String msg = e.getMessage() != null ? e.getMessage() : "Download failed";
                    if (stalled[0]) msg = "Network stall (>25s with no progress): " + msg;
                    logDevEvent(ctx, id, t0, "error", "TASK_ERROR", msg);
                }
            }
        }

        if (PAUSED_IDS.contains(id) || CANCELLED_IDS.contains(id)) {
            releaseWakeLockIfIdle();
            return;
        }

        if (lastErr != null && !PAUSED_IDS.contains(id) && !CANCELLED_IDS.contains(id)) {
            String errLow = (lastErr.getMessage() != null ? lastErr.getMessage() : "").toLowerCase(Locale.US);
            boolean shouldFallback = errLow.contains("403") || errLow.contains("sabr")
                    || errLow.contains("requested format") || errLow.contains("po_token")
                    || errLow.contains("new_player_ytcfg") || errLow.contains("only images")
                    || errLow.contains("unable to extract");
            if (shouldFallback) {
                logDevEvent(ctx, id, t0, "fallback", "FALLBACK_SWITCH",
                        "Primary client hit SABR/403; updating yt-dlp and retrying with tv,android_vr,ios,mweb");
                try {
                    StudioEngine.performAutoEngineUpdate(ctx);
                } catch (Throwable ignored) {}

                List<String> retryArgs = !fallbackArgs.isEmpty() ? fallbackArgs : buildFallbackArgs(argsToRun);
                lastErr = null;
                res = null;
                try {
                    PoTokenGenerator.start(ctx);
                    YoutubeDLRequest retryReq = new YoutubeDLRequest(url);
                    StudioEngine.addArgsList(retryReq, retryArgs);
                    res = YoutubeDL.getInstance().execute(retryReq, id, (progress, eta, line) -> {
                        if (PAUSED_IDS.contains(id) || CANCELLED_IDS.contains(id)) return kotlin.Unit.INSTANCE;
                        String l = line != null ? line : "";
                        if (l.contains("[Merger]") || l.contains("Merging")) {
                            snap.status = "MERGING";
                            snap.speed = 0;
                            updateTask(ctx, snap.toJson());
                            StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(snap.toJson());
                            return kotlin.Unit.INSTANCE;
                        }
                        if (l.contains("[ExtractAudio]") || l.contains("[EmbedThumbnail]") || l.contains("[Metadata]") || l.contains("[FixupM4a]")) {
                            snap.status = "EMBEDDING METADATA";
                            snap.speed = 0;
                            updateTask(ctx, snap.toJson());
                            StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(snap.toJson());
                            return kotlin.Unit.INSTANCE;
                        }
                        Matcher pm = pctPat.matcher(l);
                        double rawPct = progress >= 0 ? progress : (pm.find() ? Double.parseDouble(pm.group(1)) : -1);
                        if (rawPct >= 0) {
                            snap.status = "DOWNLOADING";
                            snap.percent = Math.min(99, (int) Math.round(rawPct));
                            long now = SystemClock.elapsedRealtime();
                            if (now - lastEmitMs[0] >= 500L) {
                                lastEmitMs[0] = now;
                                updateTask(ctx, snap.toJson());
                                StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(snap.toJson());
                            }
                        }
                        return kotlin.Unit.INSTANCE;
                    });
                } catch (Exception e2) {
                    if (!PAUSED_IDS.contains(id) && !CANCELLED_IDS.contains(id)) {
                        lastErr = e2;
                        logDevEvent(ctx, id, t0, "error", "FALLBACK_ERROR",
                                e2.getMessage() != null ? e2.getMessage() : "Fallback download failed");
                    }
                }
            }
        }

        if (lastErr == null && res != null) {
            try {
                String out = res.getOut() != null ? res.getOut() : "";
                String fp = "";
                String[] lines = out.split("\\r?\\n");
                for (int i = lines.length - 1; i >= 0; i--) {
                    String l = lines[i].trim();
                    if (l.startsWith("/")) { fp = l; break; }
                }
                File f = !fp.isEmpty() ? new File(fp) : null;
                if (f != null && f.isFile() && f.length() > 0) {
                    String pubLoc = StudioEngine.saveFileToDestination(ctx, f, "auto");
                    snap.status = "COMPLETED";
                    snap.storageState = "SAVED";
                    snap.savedLocation = pubLoc;
                    snap.percent = 100;
                    snap.filepath = f.getAbsolutePath();
                    snap.total = f.length();
                    snap.downloaded = f.length();
                    snap.error = "";
                    logDevEvent(ctx, id, t0, "timing", "SAVED_PUBLIC", pubLoc + " (" + fmtBytes(f.length()) + ")");
                    updateTask(ctx, snap.toJson());
                    StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(snap.toJson());
                    releaseWakeLockIfIdle();
                    return;
                }
            } catch (Exception e) {
                lastErr = e;
            }
        }

        snap.status = "ERROR";
        snap.storageState = "FAILED";
        snap.speed = 0;
        snap.error = lastErr != null && lastErr.getMessage() != null ? lastErr.getMessage() : "Download failed";
        logDevEvent(ctx, id, t0, "error", "TASK_FAILED", snap.error);
        updateTask(ctx, snap.toJson());
        StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(snap.toJson());
        releaseWakeLockIfIdle();
    }

    private static List<String> buildFallbackArgs(List<String> primary) {
        List<String> out = new ArrayList<>();
        boolean replacedExtractor = false;
        for (int i = 0; i < primary.size(); i++) {
            String a = primary.get(i);
            if ("--extractor-args".equals(a) && i + 1 < primary.size()) {
                out.add("--extractor-args");
                out.add("youtube:player_client=tv,android_vr,ios,mweb;skip=translated_subs");
                replacedExtractor = true;
                i++;
            } else {
                out.add(a);
            }
        }
        if (!replacedExtractor) {
            out.add("--extractor-args");
            out.add("youtube:player_client=tv,android_vr,ios,mweb;skip=translated_subs");
        }
        return out;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        createChannels();
        restorePersistedTasks();
        registerNetworkMonitor();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            // START_STICKY recovery
            if (hasAnyOngoing()) {
                acquireWakeLock(this);
                ensureForegroundWithFallback();
                rerenderAllOngoing();
                recoverInterruptedTasks();
            } else {
                releaseWakeLockIfIdle();
                stopSelf();
            }
            return START_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_UPDATE_TASK.equals(action)) {
            String jsonStr = intent.getStringExtra(EXTRA_TASK_JSON);
            if (jsonStr != null) {
                try {
                    TaskSnapshot incoming = TaskSnapshot.fromJson(new JSONObject(jsonStr));
                    handleTaskUpdate(incoming);
                } catch (Exception ignored) {}
            }
        } else if (ACTION_REMOVE_TASK.equals(action)) {
            String id = intent.getStringExtra(EXTRA_TASK_ID);
            if (id != null) {
                synchronized (TASKS) {
                    TASKS.remove(id);
                }
                if (nm != null) nm.cancel(notifIdFor(id));
                ThumbnailProcessor.clearThumbnailCache(this, id);
                persistTasks();
                checkStopForeground();
            }
        } else if (ACTION_SHOW_ALERT.equals(action)) {
            String t = intent.getStringExtra(EXTRA_ALERT_TITLE);
            String m = intent.getStringExtra(EXTRA_ALERT_MSG);
            postAlertNotification(t, m, (int) (System.currentTimeMillis() % 10000) + 200);
        } else if (ACTION_PREVIEW_STYLE.equals(action)) {
            renderPool.execute(() -> {
                if (nm == null) return;
                TaskSnapshot sample = new TaskSnapshot();
                sample.id = "preview_style";
                sample.title = "StreamVault Notification Preview";
                sample.status = "DOWNLOADING";
                sample.quality = "1080p";
                sample.percent = 64;
                sample.downloaded = 128L * 1024 * 1024;
                sample.total = 200L * 1024 * 1024;
                sample.speed = 8.4 * 1024 * 1024;
                sample.etaSeconds = 9;
                sample.durationText = "12:34";
                Notification n = buildTaskNotification(sample);
                n.flags &= ~Notification.FLAG_ONGOING_EVENT;
                n.flags |= Notification.FLAG_AUTO_CANCEL;
                nm.notify(PREVIEW_NOTIF_ID, n);
            });
        }

        return START_STICKY;
    }

    private void handleTaskUpdate(TaskSnapshot incoming) {
        if (incoming.id == null || incoming.id.isEmpty()) return;

        TaskSnapshot merged;
        synchronized (TASKS) {
            TaskSnapshot prev = TASKS.get(incoming.id);
            if (prev != null && incoming.speed > 0) {
                incoming.speedSamples = prev.speedSamples + 1;
                incoming.avgSpeed = prev.avgSpeed + (incoming.speed - prev.avgSpeed) / incoming.speedSamples;
                // Smooth rolling ETA if total & avgSpeed known
                if (incoming.avgSpeed > 0 && incoming.total > incoming.downloaded) {
                    incoming.etaSeconds = (incoming.total - incoming.downloaded) / incoming.avgSpeed;
                }
            } else if (prev != null) {
                incoming.avgSpeed = prev.avgSpeed;
                incoming.speedSamples = prev.speedSamples;
            } else if (incoming.speed > 0) {
                incoming.avgSpeed = incoming.speed;
                incoming.speedSamples = 1;
            }
            merged = incoming;
            if (merged.isOngoing()) {
                TASKS.put(merged.id, merged);
            } else {
                TASKS.remove(merged.id);
                if ("COMPLETED".equals(merged.status)) {
                    completedCountSession++;
                    completedBytesSession += Math.max(0, merged.total);
                }
            }
        }

        persistTasks();
        if (merged.isOngoing() && !isForeground) {
            ensureForegroundWithFallback();
        }

        final TaskSnapshot snap = merged;
        final boolean notifEnabled = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .getBoolean("notificationsEnabled",
                        getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean("notifEnabled", true));
        renderPool.execute(() -> {
            int nid = notifIdFor(snap.id);
            if (!notifEnabled) {
                if (!snap.isOngoing() && nm != null) {
                    nm.cancel(nid);
                }
            } else {
                Notification n = buildTaskNotification(snap);
                if (snap.isOngoing() && !isForeground) {
                    startFgCompat(nid, n);
                } else if (nm != null) {
                    nm.notify(nid, n);
                }
            }
            if (!snap.isOngoing()) {
                ThumbnailProcessor.clearThumbnailCache(this, snap.id);
            }
            updateSummaryNotification();
            checkStopForeground();
        });
    }

    private void ensureForegroundWithFallback() {
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ACTIVE)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("StreamVault")
                .setContentText("Preparing downloads…")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setGroup(GROUP_KEY);
        startFgCompat(SUMMARY_ID, b.build());
    }

    private void startFgCompat(int id, Notification n) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(id, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(id, n);
            }
            isForeground = true;
        } catch (Exception ignored) {}
    }

    private void checkStopForeground() {
        if (!hasAnyOngoing()) {
            if (isForeground) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_REMOVE);
                } else {
                    stopForeground(true);
                }
                isForeground = false;
            }
            stopSelf();
        }
    }

    private void rerenderAllOngoing() {
        synchronized (TASKS) {
            for (TaskSnapshot t : TASKS.values()) {
                renderPool.execute(() -> {
                    if (nm != null) nm.notify(notifIdFor(t.id), buildTaskNotification(t));
                });
            }
        }
        updateSummaryNotification();
    }

    private Notification buildTaskNotification(TaskSnapshot t) {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        boolean privacyMode = prefs.getBoolean("privacyMode", false);
        String notifStyle = prefs.getString("notifStyle", "rich");
        boolean isRich = "rich".equals(notifStyle);
        boolean isMinimal = "minimal".equals(notifStyle);

        String channel = "COMPLETED".equals(t.status) && !t.muted
                ? CHANNEL_COMPLETED
                : ("ERROR".equals(t.status) ? CHANNEL_ALERTS : CHANNEL_ACTIVE);

        Bitmap raw = ThumbnailProcessor.loadRawThumbnail(this, t.id, t.thumbnailUrl);
        Bitmap thumb = ThumbnailProcessor.buildNotificationThumbnail(raw, 220, 140, null, t.percent, t.status);
        Bitmap thumbSmall = ThumbnailProcessor.buildNotificationThumbnail(raw, 96, 72, null, t.percent, t.status);
        Bitmap blurredBg = isRich ? ThumbnailProcessor.buildBlurredBackground(raw, 640, 220) : null;

        int collapsedId = getResources().getIdentifier("notification_download_collapsed", "layout", getPackageName());
        int expandedId = getResources().getIdentifier("notification_download_expanded", "layout", getPackageName());
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, channel)
                .setSmallIcon("COMPLETED".equals(t.status)
                        ? android.R.drawable.stat_sys_download_done
                        : ("ERROR".equals(t.status) ? android.R.drawable.stat_notify_error : R.drawable.ic_stat_streamvault))
                .setOngoing(t.isOngoing())
                .setAutoCancel(!t.isOngoing())
                .setOnlyAlertOnce(t.isOngoing())
                .setGroup(GROUP_KEY)
                .setContentIntent(launchAppIntent("COMPLETED".equals(t.status) ? "history" : "queue"));

        // Lock screen visibility + privacy redaction
        if (privacyMode) {
            builder.setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
            Notification publicVer = new NotificationCompat.Builder(this, channel)
                    .setSmallIcon(android.R.drawable.stat_sys_download)
                    .setContentTitle("StreamVault")
                    .setContentText("COMPLETED".equals(t.status) ? "Media download completed" : "Downloading media…")
                    .setOngoing(t.isOngoing())
                    .build();
            builder.setPublicVersion(publicVer);
        } else {
            builder.setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        }

        // Content text fallback + Custom RemoteViews
        String statusLine = buildStatusText(t);
        String telemetryLine = buildTelemetryText(t);
        builder.setContentTitle(t.title + (t.quality != null && !t.quality.isEmpty() ? " [" + t.quality + "]" : ""));
        builder.setContentText(statusLine);

        boolean indet = "MERGING".equals(t.status) || "EMBEDDING METADATA".equals(t.status) || "FETCHING INFO".equals(t.status) || "QUEUED".equals(t.status);
        if (collapsedId != 0 && expandedId != 0) {
            RemoteViews collapsedRv = new RemoteViews(getPackageName(), collapsedId);
            int cThumb = id("notif_thumb"), cTitle = id("notif_title"), cPct = id("notif_percent"), cProg = id("notif_progress");
            if (cThumb != 0) collapsedRv.setImageViewBitmap(cThumb, thumbSmall);
            if (cTitle != 0) collapsedRv.setTextViewText(cTitle, t.title);
            if (cPct != 0) collapsedRv.setTextViewText(cPct, t.isOngoing() ? (indet ? "…" : t.percent + "%") : statusLine);
            if (cProg != 0) {
                if (t.isOngoing()) {
                    collapsedRv.setViewVisibility(cProg, View.VISIBLE);
                    collapsedRv.setProgressBar(cProg, 100, Math.max(0, Math.min(100, t.percent)), indet);
                } else {
                    collapsedRv.setViewVisibility(cProg, View.GONE);
                }
            }

            RemoteViews expandedRv = new RemoteViews(getPackageName(), expandedId);
            int bgId = id("notif_bg"), thumbId = id("notif_thumb"), titleId = id("notif_title"),
                    qualId = id("notif_quality"), pctId = id("notif_percent"), progId = id("notif_progress"),
                    telId = id("notif_telemetry"), durId = id("notif_duration");
            if (bgId != 0) {
                if (isRich && blurredBg != null) {
                    expandedRv.setViewVisibility(bgId, View.VISIBLE);
                    expandedRv.setImageViewBitmap(bgId, blurredBg);
                } else {
                    expandedRv.setViewVisibility(bgId, View.GONE);
                }
            }
            if (thumbId != 0) expandedRv.setImageViewBitmap(thumbId, thumb);
            if (titleId != 0) expandedRv.setTextViewText(titleId, t.title);
            if (qualId != 0) {
                if (!isMinimal && t.quality != null && !t.quality.isEmpty()) {
                    expandedRv.setViewVisibility(qualId, View.VISIBLE);
                    expandedRv.setTextViewText(qualId, t.quality);
                } else {
                    expandedRv.setViewVisibility(qualId, View.GONE);
                }
            }
            if (pctId != 0) expandedRv.setTextViewText(pctId, statusLine);
            if (progId != 0) {
                if (t.isOngoing()) {
                    expandedRv.setViewVisibility(progId, View.VISIBLE);
                    expandedRv.setProgressBar(progId, 100, Math.max(0, Math.min(100, t.percent)), indet);
                } else {
                    expandedRv.setViewVisibility(progId, View.GONE);
                }
            }
            if (telId != 0) {
                if (isMinimal) {
                    expandedRv.setViewVisibility(telId, View.GONE);
                } else {
                    expandedRv.setViewVisibility(telId, View.VISIBLE);
                    expandedRv.setTextViewText(telId, telemetryLine);
                }
            }
            if (durId != 0) {
                if (!isMinimal && t.durationText != null && !t.durationText.isEmpty()) {
                    expandedRv.setViewVisibility(durId, View.VISIBLE);
                    expandedRv.setTextViewText(durId, "Duration: " + t.durationText);
                } else {
                    expandedRv.setViewVisibility(durId, View.GONE);
                }
            }
            builder.setStyle(new NotificationCompat.DecoratedCustomViewStyle());
            builder.setCustomContentView(collapsedRv);
            builder.setCustomBigContentView(expandedRv);
        } else {
            builder.setLargeIcon(thumb);
            if (t.isOngoing()) {
                builder.setProgress(100, Math.max(0, Math.min(100, t.percent)), indet);
            }
        }

        // Context-aware interactive notification buttons
        int nid = notifIdFor(t.id);
        if ("DOWNLOADING".equals(t.status) || "QUEUED".equals(t.status) || "FETCHING INFO".equals(t.status)) {
            builder.addAction(R.drawable.ic_notif_pause, "Pause", actionPendingIntent(NotificationActionReceiver.ACTION_PAUSE, t, nid, 1));
            builder.addAction(R.drawable.ic_notif_cancel, "Cancel", actionPendingIntent(NotificationActionReceiver.ACTION_CANCEL, t, nid, 2));
        } else if ("PAUSED".equals(t.status)) {
            builder.addAction(R.drawable.ic_notif_play, "Resume", actionPendingIntent(NotificationActionReceiver.ACTION_RESUME, t, nid, 3));
            builder.addAction(R.drawable.ic_notif_cancel, "Cancel", actionPendingIntent(NotificationActionReceiver.ACTION_CANCEL, t, nid, 4));
        } else if ("MERGING".equals(t.status) || "EMBEDDING METADATA".equals(t.status)) {
            builder.addAction(R.drawable.ic_notif_cancel, "Cancel", actionPendingIntent(NotificationActionReceiver.ACTION_CANCEL, t, nid, 5));
        } else if ("COMPLETED".equals(t.status)) {
            if (t.filepath != null && !t.filepath.isEmpty()) {
                builder.addAction(R.drawable.ic_notif_open, "Open", directActivityPendingIntent(false, t, nid, 6));
                builder.addAction(R.drawable.ic_notif_share, "Share", directActivityPendingIntent(true, t, nid, 7));
            }
        } else if ("ERROR".equals(t.status) || "STOPPED".equals(t.status)) {
            builder.addAction(R.drawable.ic_notif_retry, "Retry", actionPendingIntent(NotificationActionReceiver.ACTION_RETRY, t, nid, 8));
            builder.addAction(R.drawable.ic_notif_cancel, "Dismiss", actionPendingIntent(NotificationActionReceiver.ACTION_DISMISS, t, nid, 9));
        }

        return builder.build();
    }

    private void updateSummaryNotification() {
        int activeCount;
        synchronized (TASKS) {
            activeCount = TASKS.size();
        }
        if (nm == null) return;
        boolean notifEnabled = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .getBoolean("notificationsEnabled",
                        getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getBoolean("notifEnabled", true));
        if (!notifEnabled) {
            if (activeCount == 0) nm.cancel(SUMMARY_ID);
            return;
        }
        if (activeCount < 2 && completedCountSession < 2) {
            nm.cancel(SUMMARY_ID);
            return;
        }
        String summaryText = activeCount >= 2
                ? String.format(Locale.US, "%d active downloads • %d completed (%s)",
                        activeCount, completedCountSession, fmtBytes(completedBytesSession))
                : String.format(Locale.US, "%d files • %s",
                        completedCountSession, fmtBytes(completedBytesSession));

        Notification summary = new NotificationCompat.Builder(this, CHANNEL_ACTIVE)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("StreamVault Downloads")
                .setContentText(summaryText)
                .setStyle(new NotificationCompat.InboxStyle().setSummaryText(summaryText))
                .setGroup(GROUP_KEY)
                .setGroupSummary(true)
                .setOnlyAlertOnce(true)
                .setAutoCancel(activeCount == 0)
                .setOngoing(activeCount > 0)
                .build();
        nm.notify(SUMMARY_ID, summary);
    }

    private void postAlertNotification(String title, String msg, int id) {
        if (nm == null) return;
        Notification n = new NotificationCompat.Builder(this, CHANNEL_ALERTS)
                .setSmallIcon(android.R.drawable.stat_notify_error)
                .setContentTitle(title != null ? title : "StreamVault Alert")
                .setContentText(msg != null ? msg : "")
                .setStyle(new NotificationCompat.BigTextStyle().bigText(msg))
                .setAutoCancel(true)
                .setContentIntent(launchAppIntent("queue"))
                .build();
        nm.notify(id, n);
    }

    private String buildStatusText(TaskSnapshot t) {
        switch (t.status) {
            case "DOWNLOADING":
                return t.percent + "% Downloaded";
            case "MERGING":
                return "Merging & Embedding Thumbnail…";
            case "EMBEDDING METADATA":
                return "Embedding Metadata & Artwork…";
            case "PAUSED":
                return "Paused • " + t.percent + "%";
            case "QUEUED":
                return "Queued…";
            case "FETCHING INFO":
                return "Fetching media info…";
            case "COMPLETED":
                return "Completed • " + fmtBytes(t.total);
            case "ERROR":
                return "Failed: " + (t.error != null && !t.error.isEmpty() ? t.error : "Check link & retry");
            default:
                return t.status;
        }
    }

    private String buildTelemetryText(TaskSnapshot t) {
        if ("DOWNLOADING".equals(t.status)) {
            String sizePart = t.total > 0 ? (fmtBytes(t.downloaded) + " / " + fmtBytes(t.total)) : fmtBytes(t.downloaded);
            String spdPart = t.speed > 0
                    ? fmtBytes((long) t.speed) + "/s" + (t.avgSpeed > 0 ? " • avg " + fmtBytes((long) t.avgSpeed) + "/s" : "")
                    : "—";
            String etaPart = t.etaSeconds >= 0 ? "ETA " + fmtEta((long) t.etaSeconds) : "";
            return sizePart + "  •  " + spdPart + (etaPart.isEmpty() ? "" : "  •  " + etaPart);
        }
        if ("COMPLETED".equals(t.status)) {
            if ("saf".equals(StudioEngine.getStorageMode(this))) {
                return "Saved to Custom Android Folder";
            }
            String sub = StudioEngine.getSaveSubdir(this);
            return sub.isEmpty() ? "Saved to Downloads" : ("Saved to Downloads/" + sub);
        }
        if ("PAUSED".equals(t.status) && t.total > 0) {
            return fmtBytes(t.downloaded) + " / " + fmtBytes(t.total) + " saved (.part)";
        }
        return "StreamVault Media Engine";
    }

    private int id(String resName) {
        return getResources().getIdentifier(resName, "id", getPackageName());
    }

    private PendingIntent launchAppIntent(String route) {
        Intent i = new Intent(this, MainActivity.class);
        i.putExtra("streamvault_route", route);
        i.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, route.hashCode(), i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent directActivityPendingIntent(boolean isShare, TaskSnapshot t, int notifId, int reqOffset) {
        Intent i = new Intent(this, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (isShare) {
            i.putExtra("sv_share_path", t.filepath);
            i.putExtra("sv_share_title", t.title);
        } else {
            i.putExtra("sv_open_path", t.filepath);
        }
        i.putExtra("sv_dismiss_notif_id", notifId);
        int reqCode = notifId * 10 + reqOffset;
        return PendingIntent.getActivity(this, reqCode, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent actionPendingIntent(String action, TaskSnapshot t, int notifId, int reqOffset) {
        Intent i = new Intent(this, NotificationActionReceiver.class);
        i.setAction(action);
        i.putExtra(NotificationActionReceiver.EXTRA_TASK_ID, t.id);
        i.putExtra(NotificationActionReceiver.EXTRA_FILE_PATH, t.filepath);
        i.putExtra(NotificationActionReceiver.EXTRA_TITLE, t.title);
        i.putExtra(NotificationActionReceiver.EXTRA_NOTIF_ID, notifId);
        int reqCode = notifId * 10 + reqOffset;
        return PendingIntent.getBroadcast(this, reqCode, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || nm == null) return;
        NotificationChannel active = new NotificationChannel(
                CHANNEL_ACTIVE, "Active Downloads", NotificationManager.IMPORTANCE_LOW);
        active.setDescription("Silent progress updates for active StreamVault downloads");
        active.setShowBadge(false);
        active.enableVibration(false);
        active.setSound(null, null);

        NotificationChannel completed = new NotificationChannel(
                CHANNEL_COMPLETED, "Completed Downloads", NotificationManager.IMPORTANCE_HIGH);
        completed.setDescription("Alerts when a download finishes");
        completed.enableVibration(true);

        NotificationChannel alerts = new NotificationChannel(
                CHANNEL_ALERTS, "Download Alerts & Warnings", NotificationManager.IMPORTANCE_DEFAULT);
        alerts.setDescription("Network disconnects, low storage, duplicate files, and failures");

        nm.createNotificationChannel(active);
        nm.createNotificationChannel(completed);
        nm.createNotificationChannel(alerts);
    }

    private void persistTasks() {
        try {
            JSONObject root = new JSONObject();
            synchronized (TASKS) {
                for (Map.Entry<String, TaskSnapshot> e : TASKS.entrySet()) {
                    root.put(e.getKey(), e.getValue().toJson());
                }
            }
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                    .edit()
                    .putString(KEY_TASKS_JSON, root.toString())
                    .apply();
        } catch (Exception ignored) {}
    }

    private void restorePersistedTasks() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String rawPayloads = prefs.getString(KEY_PAYLOADS_JSON, "");
            if (rawPayloads != null && !rawPayloads.isEmpty()) {
                JSONObject pRoot = new JSONObject(rawPayloads);
                Iterator<String> pKeys = pRoot.keys();
                while (pKeys.hasNext()) {
                    String pk = pKeys.next();
                    JSONObject pObj = pRoot.optJSONObject(pk);
                    if (pObj != null) PAYLOADS.putIfAbsent(pk, pObj);
                }
            }
            String raw = prefs.getString(KEY_TASKS_JSON, "");
            if (raw == null || raw.isEmpty()) return;
            JSONObject root = new JSONObject(raw);
            synchronized (TASKS) {
                Iterator<String> keys = root.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    TaskSnapshot t = TaskSnapshot.fromJson(root.getJSONObject(k));
                    if (t.isOngoing()) TASKS.put(k, t);
                }
            }
        } catch (Exception ignored) {}
    }

    private void recoverInterruptedTasks() {
        List<TaskSnapshot> snapshotList;
        synchronized (TASKS) {
            snapshotList = new ArrayList<>(TASKS.values());
        }
        for (TaskSnapshot t : snapshotList) {
            if (t == null || !t.isOngoing()) continue;
            if (ACTIVE_IDS.contains(t.id) || PAUSED_IDS.contains(t.id) || CANCELLED_IDS.contains(t.id)) continue;
            JSONObject payload = PAYLOADS.get(t.id);
            if (payload != null) {
                enqueueNativeDownload(this, payload);
            } else {
                t.status = "PAUSED";
                t.stage = "Interrupted — tap Resume";
                t.speed = 0;
                updateTask(this, t.toJson());
                StreamVaultNotificationPlugin.dispatchNativeTaskUpdate(t.toJson());
            }
        }
    }

    private void registerNetworkMonitor() {
        cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return;
        netCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network network) {
                if (wasDisconnected) {
                    wasDisconnected = false;
                    if (nm != null) nm.cancel(NETWORK_ALERT_ID);
                    SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                    boolean wifiOnly = prefs.getBoolean("wifiOnly", false);
                    NetworkCapabilities caps = cm.getNetworkCapabilities(network);
                    boolean isWifi = caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
                    if (!wifiOnly || isWifi) {
                        StreamVaultNotificationPlugin.dispatchNetworkRestored();
                    }
                }
            }

            @Override
            public void onLost(@NonNull Network network) {
                if (hasAnyOngoing()) {
                    wasDisconnected = true;
                    postAlertNotification("Waiting for network…",
                            "Connection lost. StreamVault will resume interrupted downloads automatically.",
                            NETWORK_ALERT_ID);
                }
            }
        };
        try {
            cm.registerNetworkCallback(new NetworkRequest.Builder().build(), netCallback);
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        if (cm != null && netCallback != null) {
            try { cm.unregisterNetworkCallback(netCallback); } catch (Exception ignored) {}
        }
        forceReleaseWakeLock();
        renderPool.shutdownNow();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private static String fmtBytes(long b) {
        if (b <= 0) return "0 B";
        if (b < 1024) return b + " B";
        double kb = b / 1024.0;
        if (kb < 1024) return String.format(Locale.US, "%.0f KB", kb);
        double mb = kb / 1024.0;
        if (mb < 1024) return String.format(Locale.US, "%.1f MB", mb);
        double gb = mb / 1024.0;
        return String.format(Locale.US, "%.2f GB", gb);
    }

    private static String fmtEta(long s) {
        if (s < 0) return "—";
        long h = s / 3600;
        long m = (s % 3600) / 60;
        long x = s % 60;
        if (h > 0) return String.format(Locale.US, "%dh %dm", h, m);
        if (m > 0) return String.format(Locale.US, "%dm %ds", m, x);
        return x + "s";
    }
}
