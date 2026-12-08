package com.streamvault.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.os.StatFs;
import android.provider.Settings;

import androidx.core.content.ContextCompat;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.lang.ref.WeakReference;
import java.util.concurrent.TimeUnit;

/**
 * Capacitor Native Bridge for StreamVault Notifications, Foreground Service,
 * Storage/Duplicate Checks, Battery Optimization, Scheduling, and Share Intents.
 */
@CapacitorPlugin(
        name = "StreamVaultNotification",
        permissions = {
                @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
        }
)
public class StreamVaultNotificationPlugin extends Plugin {
    private static WeakReference<StreamVaultNotificationPlugin> instanceRef;
    private static String pendingSharedUrl = null;
    private static String pendingRoute = null;

    @Override
    public void load() {
        super.load();
        instanceRef = new WeakReference<>(this);
    }

    public static void setPendingSharedUrl(String url) {
        pendingSharedUrl = url;
        StreamVaultNotificationPlugin p = instanceRef != null ? instanceRef.get() : null;
        if (p != null) {
            JSObject o = new JSObject();
            o.put("url", url);
            p.notifyListeners("sharedUrl", o);
        }
    }

    public static void setPendingRoute(String route) {
        pendingRoute = route;
        StreamVaultNotificationPlugin p = instanceRef != null ? instanceRef.get() : null;
        if (p != null) {
            JSObject o = new JSObject();
            o.put("route", route);
            p.notifyListeners("shortcutRoute", o);
        }
    }

    public static void dispatchNotificationAction(Context ctx, String taskId, String action) {
        StreamVaultNotificationPlugin p = instanceRef != null ? instanceRef.get() : null;
        if (p != null) {
            JSObject o = new JSObject();
            o.put("id", taskId);
            o.put("action", action);
            p.notifyListeners("notificationAction", o);
        }
    }

    public static void dispatchTileAction(String action) {
        StreamVaultNotificationPlugin p = instanceRef != null ? instanceRef.get() : null;
        if (p != null) {
            JSObject o = new JSObject();
            o.put("action", action);
            p.notifyListeners("tileAction", o);
        }
    }

    public static void dispatchNetworkRestored() {
        StreamVaultNotificationPlugin p = instanceRef != null ? instanceRef.get() : null;
        if (p != null) {
            p.notifyListeners("networkRestored", new JSObject());
        }
    }

    public static void dispatchScheduledReady(JSONObject task) {
        StreamVaultNotificationPlugin p = instanceRef != null ? instanceRef.get() : null;
        if (p != null) {
            try {
                JSObject o = JSObject.fromJSONObject(task);
                p.notifyListeners("scheduledReady", o);
            } catch (Exception ignored) {}
        }
    }

    public static void dispatchNativeTaskUpdate(JSONObject task) {
        StreamVaultNotificationPlugin p = instanceRef != null ? instanceRef.get() : null;
        if (p != null && task != null) {
            try {
                JSObject o = JSObject.fromJSONObject(task);
                p.notifyListeners("nativeTaskUpdate", o);
            } catch (Exception ignored) {}
        }
    }

    public static void dispatchDevLog(JSONObject entry) {
        StreamVaultNotificationPlugin p = instanceRef != null ? instanceRef.get() : null;
        if (p != null && entry != null) {
            try {
                JSObject o = JSObject.fromJSONObject(entry);
                p.notifyListeners("devLog", o);
            } catch (Exception ignored) {}
        }
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
            return;
        }
        if (getPermissionState("notifications") == PermissionState.GRANTED
                || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsCallback");
    }

    @PermissionCallback
    private void notificationsCallback(PluginCall call) {
        boolean granted = getPermissionState("notifications") == PermissionState.GRANTED;
        JSObject r = new JSObject();
        r.put("granted", granted);
        call.resolve(r);
    }

    @PluginMethod
    public void getNotificationStatus(PluginCall call) {
        boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || getPermissionState("notifications") == PermissionState.GRANTED;
        SharedPreferences p = getContext().getSharedPreferences(DownloadForegroundService.PREFS_NAME, Context.MODE_PRIVATE);
        boolean enabled = p.getBoolean("notificationsEnabled", p.getBoolean("notifEnabled", true));
        JSObject r = new JSObject();
        r.put("granted", granted);
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("notificationsEnabled", enabled);
        call.resolve(r);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void updateTaskNotification(PluginCall call) {
        try {
            JSObject data = call.getData();
            DownloadForegroundService.updateTask(getContext(), data);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void dismissTaskNotification(PluginCall call) {
        String id = call.getString("id");
        if (id != null) DownloadForegroundService.removeTask(getContext(), id);
        call.resolve();
    }

    @PluginMethod
    public void previewNotification(PluginCall call) {
        DownloadForegroundService.previewStyle(getContext());
        call.resolve();
    }

    @PluginMethod
    public void showAlertNotification(PluginCall call) {
        String title = call.getString("title", "StreamVault");
        String message = call.getString("message", "");
        DownloadForegroundService.showAlert(getContext(), title, message);
        call.resolve();
    }

    @PluginMethod
    public void setPreferences(PluginCall call) {
        SharedPreferences.Editor ed = getContext()
                .getSharedPreferences(DownloadForegroundService.PREFS_NAME, Context.MODE_PRIVATE)
                .edit();
        if (call.hasOption("privacyMode")) ed.putBoolean("privacyMode", Boolean.TRUE.equals(call.getBoolean("privacyMode")));
        if (call.hasOption("wifiOnly")) ed.putBoolean("wifiOnly", Boolean.TRUE.equals(call.getBoolean("wifiOnly")));
        if (call.hasOption("notificationsEnabled")) ed.putBoolean("notificationsEnabled", Boolean.TRUE.equals(call.getBoolean("notificationsEnabled")));
        if (call.hasOption("notifEnabled")) ed.putBoolean("notifEnabled", Boolean.TRUE.equals(call.getBoolean("notifEnabled")));
        if (call.hasOption("notifStyle")) ed.putString("notifStyle", call.getString("notifStyle", "rich"));
        if (call.hasOption("serverUrl")) ed.putString("serverUrl", call.getString("serverUrl", ""));
        if (call.hasOption("sessionId")) ed.putString("sessionId", call.getString("sessionId", ""));
        ed.apply();
        call.resolve();
    }

    @PluginMethod
    public void checkStorage(PluginCall call) {
        try {
            long requiredBytes = call.getData().optLong("requiredBytes", 0L);
            File dir = StudioEngine.getDownloadDir(getContext());
            StatFs fs = new StatFs(dir.getAbsolutePath());
            long freeBytes = fs.getAvailableBytes();
            long neededWithBuffer = (long) Math.ceil(requiredBytes * 1.10);
            JSObject r = new JSObject();
            r.put("freeBytes", freeBytes);
            r.put("requiredWithBuffer", neededWithBuffer);
            r.put("sufficient", requiredBytes <= 0 || freeBytes >= neededWithBuffer);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void checkDuplicate(PluginCall call) {
        String videoId = call.getString("videoId", "");
        String ext = call.getString("ext", "");
        boolean exists = false;
        String matchPath = "";
        if (videoId != null && !videoId.isEmpty()) {
            File[] dirs = new File[] {
                    StudioEngine.getDownloadDir(getContext()),
                    new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "StreamVault")
            };
            for (File d : dirs) {
                if (!d.isDirectory()) continue;
                File[] files = d.listFiles();
                if (files == null) continue;
                for (File f : files) {
                    if (!f.isFile()) continue;
                    String n = f.getName();
                    if (n.contains("[" + videoId + "]") && (ext.isEmpty() || n.toLowerCase().endsWith("." + ext.toLowerCase()))) {
                        exists = true;
                        matchPath = f.getAbsolutePath();
                        break;
                    }
                }
                if (exists) break;
            }
        }
        JSObject r = new JSObject();
        r.put("exists", exists);
        r.put("path", matchPath);
        call.resolve(r);
    }

    @PluginMethod
    public void checkBatteryOptimization(PluginCall call) {
        boolean ignoring = true;
        boolean powerSave = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                ignoring = pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
                powerSave = pm.isPowerSaveMode();
            }
        }
        JSObject r = new JSObject();
        r.put("ignoring", ignoring);
        r.put("isPowerSaveMode", powerSave);
        r.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
        r.put("model", Build.MODEL != null ? Build.MODEL : "");
        r.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(r);
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        openBatteryOptimizationSettings(call);
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                i.setData(Uri.parse("package:" + getContext().getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
            }
            call.resolve();
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                call.resolve();
            } catch (Exception ex) {
                call.reject(ex.getMessage());
            }
        }
    }

    @PluginMethod
    public void scheduleDownload(PluginCall call) {
        try {
            String id = call.getString("id");
            long delayMs = call.getData().optLong("delayMs", 0L);
            if (id == null || delayMs <= 0) {
                call.reject("Invalid schedule parameters");
                return;
            }
            Data input = new Data.Builder()
                    .putString(DownloadSchedulerWorker.KEY_PAYLOAD, call.getData().toString())
                    .build();
            OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(DownloadSchedulerWorker.class)
                    .setInitialDelay(delayMs, TimeUnit.MILLISECONDS)
                    .setInputData(input)
                    .addTag("sv_sched_" + id)
                    .build();
            WorkManager.getInstance(getContext())
                    .enqueueUniqueWork("sv_sched_" + id, ExistingWorkPolicy.REPLACE, req);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void cancelScheduledDownload(PluginCall call) {
        String id = call.getString("id");
        if (id != null) {
            WorkManager.getInstance(getContext()).cancelUniqueWork("sv_sched_" + id);
        }
        call.resolve();
    }

    @PluginMethod
    public void getPendingLaunchData(PluginCall call) {
        JSObject r = new JSObject();
        r.put("sharedUrl", pendingSharedUrl != null ? pendingSharedUrl : "");
        r.put("route", pendingRoute != null ? pendingRoute : "");
        pendingSharedUrl = null;
        pendingRoute = null;

        try {
            SharedPreferences prefs = getContext().getSharedPreferences(DownloadForegroundService.PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(DownloadSchedulerWorker.KEY_PENDING_SCHEDULED, "[]");
            r.put("scheduled", new JSArray(raw));
            prefs.edit().putString(DownloadSchedulerWorker.KEY_PENDING_SCHEDULED, "[]").apply();
        } catch (Exception e) {
            r.put("scheduled", new JSArray());
        }
        call.resolve(r);
    }
}
