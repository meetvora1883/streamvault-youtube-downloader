package com.streamvault.app;

import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

import androidx.annotation.RequiresApi;

/**
 * Android Quick Settings Tile to pause/resume StreamVault downloads or open the app.
 */
@RequiresApi(api = Build.VERSION_CODES.N)
public class QuickSettingsTileService extends TileService {
    @Override
    public void onStartListening() {
        super.onStartListening();
        updateTileState();
    }

    @Override
    public void onClick() {
        super.onClick();
        if (DownloadForegroundService.hasActiveDownloads()) {
            StreamVaultNotificationPlugin.dispatchTileAction("pause_all");
        } else if (DownloadForegroundService.hasAnyOngoing()) {
            StreamVaultNotificationPlugin.dispatchTileAction("resume_all");
        } else {
            Intent i = new Intent(this, MainActivity.class);
            i.putExtra("streamvault_route", "queue");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startActivityAndCollapse(android.app.PendingIntent.getActivity(
                        this, 0, i, android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE));
            } else {
                startActivityAndCollapse(i);
            }
        }
        updateTileState();
    }

    private void updateTileState() {
        Tile tile = getQsTile();
        if (tile == null) return;
        boolean active = DownloadForegroundService.hasActiveDownloads();
        boolean ongoing = DownloadForegroundService.hasAnyOngoing();
        tile.setState(active ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        tile.setLabel("StreamVault");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.setSubtitle(active ? "Downloading (Tap to pause)" : (ongoing ? "Paused (Tap to resume)" : "Tap to open"));
        }
        tile.updateTile();
    }
}
