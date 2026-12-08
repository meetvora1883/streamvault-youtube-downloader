package com.streamvault.app;

import android.app.NotificationManager;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;

import androidx.core.content.FileProvider;
import androidx.core.splashscreen.SplashScreen;

import com.getcapacitor.BridgeActivity;

import java.io.File;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        registerPlugin(StudioEngine.class);
        registerPlugin(StreamVaultNotificationPlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().getDecorView().setBackgroundColor(Color.parseColor("#070A10"));
        handleLaunchIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleLaunchIntent(intent);
    }

    private void handleLaunchIntent(Intent intent) {
        if (intent == null) return;
        int dismissNotifId = intent.getIntExtra("sv_dismiss_notif_id", -1);
        if (dismissNotifId > 0) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(dismissNotifId);
        }

        String openPath = intent.getStringExtra("sv_open_path");
        if (openPath != null && !openPath.trim().isEmpty()) {
            intent.removeExtra("sv_open_path");
            launchFileAction(openPath.trim(), false, null);
            return;
        }

        String sharePath = intent.getStringExtra("sv_share_path");
        if (sharePath != null && !sharePath.trim().isEmpty()) {
            String shareTitle = intent.getStringExtra("sv_share_title");
            intent.removeExtra("sv_share_path");
            launchFileAction(sharePath.trim(), true, shareTitle);
            return;
        }

        String action = intent.getAction();
        String type = intent.getType();
        if (Intent.ACTION_SEND.equals(action) && type != null && type.startsWith("text/")) {
            String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (sharedText != null && !sharedText.trim().isEmpty()) {
                StreamVaultNotificationPlugin.setPendingSharedUrl(sharedText.trim());
            }
        }
        String route = intent.getStringExtra("streamvault_route");
        if (route != null && !route.trim().isEmpty()) {
            StreamVaultNotificationPlugin.setPendingRoute(route.trim());
        }
    }

    private void launchFileAction(String path, boolean isShare, String title) {
        try {
            File f = new File(path);
            if (!f.isFile()) return;
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", f);
            String mimeType = StudioEngine.mime(f.getName());
            if (isShare) {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mimeType);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                if (title != null && !title.isEmpty()) {
                    send.putExtra(Intent.EXTRA_SUBJECT, title);
                }
                send.setClipData(ClipData.newRawUri("media", uri));
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(Intent.createChooser(send, "Share via StreamVault"));
            } else {
                Intent view = new Intent(Intent.ACTION_VIEW);
                view.setDataAndType(uri, mimeType);
                view.setClipData(ClipData.newRawUri("media", uri));
                view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(view);
            }
        } catch (Exception ignored) {}
    }
}
