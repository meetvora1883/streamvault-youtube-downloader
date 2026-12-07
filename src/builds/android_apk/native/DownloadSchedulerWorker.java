package com.streamvault.app;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.annotation.NonNull;
import androidx.work.Data;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * WorkManager worker for scheduled StreamVault downloads.
 */
public class DownloadSchedulerWorker extends Worker {
    public static final String KEY_PAYLOAD = "payload_json";
    public static final String KEY_PENDING_SCHEDULED = "pending_scheduled_list";

    public DownloadSchedulerWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        String payload = getInputData().getString(KEY_PAYLOAD);
        if (payload == null || payload.isEmpty()) return Result.failure();
        try {
            JSONObject obj = new JSONObject(payload);
            String title = obj.optString("title", obj.optString("url", "Scheduled download"));

            Context ctx = getApplicationContext();
            SharedPreferences prefs = ctx.getSharedPreferences(DownloadForegroundService.PREFS_NAME, Context.MODE_PRIVATE);
            JSONArray list = new JSONArray(prefs.getString(KEY_PENDING_SCHEDULED, "[]"));
            list.put(obj);
            prefs.edit().putString(KEY_PENDING_SCHEDULED, list.toString()).apply();

            DownloadForegroundService.showAlert(ctx, "Scheduled download ready", title);
            StreamVaultNotificationPlugin.dispatchScheduledReady(obj);
            return Result.success(new Data.Builder().putString("id", obj.optString("id")).build());
        } catch (Exception e) {
            return Result.failure();
        }
    }
}
