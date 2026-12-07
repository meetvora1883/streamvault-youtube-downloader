package com.streamvault.app;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StudioEngine.class);
        registerPlugin(StreamVaultNotificationPlugin.class);
        super.onCreate(savedInstanceState);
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
}
