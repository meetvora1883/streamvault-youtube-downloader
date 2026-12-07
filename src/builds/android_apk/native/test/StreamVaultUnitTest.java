package com.streamvault.app;

import org.junit.Test;

import static org.junit.Assert.*;

/**
 * JVM unit tests for StreamVault Android native classes (runs via `gradlew testDebugUnitTest`).
 */
public class StreamVaultUnitTest {

    @Test
    public void mimeTypes_matchExpectedMediaFormats() {
        assertEquals("video/mp4", StudioEngine.mime("video.mp4"));
        assertEquals("video/x-matroska", StudioEngine.mime("movie.MKV"));
        assertEquals("video/webm", StudioEngine.mime("clip.webm"));
        assertEquals("audio/mpeg", StudioEngine.mime("song.mp3"));
        assertEquals("audio/mp4", StudioEngine.mime("track.m4a"));
        assertEquals("audio/ogg", StudioEngine.mime("voice.opus"));
        assertEquals("application/octet-stream", StudioEngine.mime("unknown.bin"));
    }

    @Test
    public void notificationIds_areDeterministicAndOutsideSummaryRange() {
        int idA1 = DownloadForegroundService.notifIdFor("task_alpha");
        int idA2 = DownloadForegroundService.notifIdFor("task_alpha");
        int idB = DownloadForegroundService.notifIdFor("task_beta");

        assertEquals(idA1, idA2);
        assertNotEquals(idA1, idB);
        assertTrue(idA1 >= 1000);
        assertTrue(idB >= 1000);
        assertNotEquals(DownloadForegroundService.SUMMARY_ID, idA1);
        assertNotEquals(DownloadForegroundService.NETWORK_ALERT_ID, idA1);
    }

    @Test
    public void taskSnapshot_ongoingStatesMatchLifecycle() {
        DownloadForegroundService.TaskSnapshot snap = new DownloadForegroundService.TaskSnapshot();
        snap.id = "abc123";
        snap.title = "Test Video";
        snap.quality = "1080p";
        snap.percent = 67;

        for (String s : new String[]{"QUEUED", "FETCHING INFO", "DOWNLOADING", "PAUSED", "MERGING", "EMBEDDING METADATA"}) {
            snap.status = s;
            assertTrue("Expected ongoing for " + s, snap.isOngoing());
        }
        for (String s : new String[]{"COMPLETED", "ERROR", "STOPPED"}) {
            snap.status = s;
            assertFalse("Expected terminal for " + s, snap.isOngoing());
        }
    }

    @Test
    public void notificationActionConstants_areNamespacedToStreamVault() {
        assertTrue(NotificationActionReceiver.ACTION_PAUSE.startsWith("com.streamvault.app."));
        assertTrue(NotificationActionReceiver.ACTION_RESUME.startsWith("com.streamvault.app."));
        assertTrue(NotificationActionReceiver.ACTION_CANCEL.startsWith("com.streamvault.app."));
        assertTrue(NotificationActionReceiver.ACTION_RETRY.startsWith("com.streamvault.app."));
        assertTrue(NotificationActionReceiver.ACTION_OPEN.startsWith("com.streamvault.app."));
        assertTrue(NotificationActionReceiver.ACTION_SHARE.startsWith("com.streamvault.app."));
    }
}
