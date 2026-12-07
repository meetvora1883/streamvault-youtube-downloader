package com.streamvault.app;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;

import androidx.core.content.FileProvider;

import java.io.File;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.Executors;

/**
 * Handles interactive notification action buttons (Pause, Resume, Cancel, Retry, Dismiss, Open, Share)
 * independently for each download notification.
 */
public class NotificationActionReceiver extends BroadcastReceiver {
    public static final String ACTION_PAUSE = "com.streamvault.app.ACTION_PAUSE";
    public static final String ACTION_RESUME = "com.streamvault.app.ACTION_RESUME";
    public static final String ACTION_CANCEL = "com.streamvault.app.ACTION_CANCEL";
    public static final String ACTION_RETRY = "com.streamvault.app.ACTION_RETRY";
    public static final String ACTION_DISMISS = "com.streamvault.app.ACTION_DISMISS";
    public static final String ACTION_OPEN = "com.streamvault.app.ACTION_OPEN";
    public static final String ACTION_SHARE = "com.streamvault.app.ACTION_SHARE";

    public static final String EXTRA_TASK_ID = "task_id";
    public static final String EXTRA_FILE_PATH = "file_path";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_NOTIF_ID = "notif_id";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        String taskId = intent.getStringExtra(EXTRA_TASK_ID);
        String filePath = intent.getStringExtra(EXTRA_FILE_PATH);
        String title = intent.getStringExtra(EXTRA_TITLE);
        int notifId = intent.getIntExtra(EXTRA_NOTIF_ID, -1);

        if (ACTION_DISMISS.equals(action)) {
            if (notifId > 0) {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(notifId);
            }
            if (taskId != null) {
                ThumbnailProcessor.clearThumbnailCache(context, taskId);
                DownloadForegroundService.removeTask(context, taskId);
            }
            return;
        }

        if (ACTION_OPEN.equals(action) && filePath != null) {
            openMediaFile(context, filePath);
            return;
        }

        if (ACTION_SHARE.equals(action) && filePath != null) {
            shareMediaFile(context, filePath, title);
            return;
        }

        if (taskId == null) return;

        String op = null;
        if (ACTION_PAUSE.equals(action)) {
            op = "pause";
            StudioEngine.cancelProcess(taskId);
        } else if (ACTION_RESUME.equals(action)) {
            op = "resume";
        } else if (ACTION_CANCEL.equals(action)) {
            op = "stop";
            StudioEngine.cancelProcess(taskId);
            ThumbnailProcessor.clearThumbnailCache(context, taskId);
        } else if (ACTION_RETRY.equals(action)) {
            op = "retry";
        }

        if (op != null) {
            StreamVaultNotificationPlugin.dispatchNotificationAction(context, taskId, op);
            triggerRemoteBackendIfConfigured(context, taskId, op);
        }
    }

    private void openMediaFile(Context ctx, String path) {
        try {
            File f = new File(path);
            if (!f.isFile()) return;
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, StudioEngine.mime(f.getName()));
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(view);
        } catch (Exception ignored) {}
    }

    private void shareMediaFile(Context ctx, String path, String title) {
        try {
            File f = new File(path);
            if (!f.isFile()) return;
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(StudioEngine.mime(f.getName()));
            send.putExtra(Intent.EXTRA_STREAM, uri);
            if (title != null) send.putExtra(Intent.EXTRA_SUBJECT, title);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Share via StreamVault");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(chooser);
        } catch (Exception ignored) {}
    }

    private void triggerRemoteBackendIfConfigured(Context ctx, String taskId, String op) {
        SharedPreferences prefs = ctx.getSharedPreferences(DownloadForegroundService.PREFS_NAME, Context.MODE_PRIVATE);
        String serverUrl = prefs.getString("serverUrl", "");
        String sessionId = prefs.getString("sessionId", "");
        if (serverUrl == null || serverUrl.isEmpty()) return;

        Executors.newSingleThreadExecutor().execute(() -> {
            HttpURLConnection conn = null;
            try {
                String base = serverUrl.endsWith("/") ? serverUrl.substring(0, serverUrl.length() - 1) : serverUrl;
                URL url = new URL(base + "/api/task/" + taskId + "/" + op);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(4000);
                conn.setReadTimeout(4000);
                if (sessionId != null && !sessionId.isEmpty()) {
                    conn.setRequestProperty("X-Session-Id", sessionId);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }
}
