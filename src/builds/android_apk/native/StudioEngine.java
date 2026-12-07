package com.streamvault.app;

import android.app.Application;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Environment;
import android.os.StatFs;
import android.provider.MediaStore;

import androidx.activity.result.ActivityResult;
import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.yausername.aria2c.Aria2c;
import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLException;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import com.yausername.youtubedl_android.YoutubeDLResponse;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.ReentrantReadWriteLock;

/**
 * Runs the bundled yt-dlp (Python), FFmpeg, QuickJS, and Aria2c on the phone.
 * No network server is involved.
 */
@CapacitorPlugin(name = "StudioEngine")
public class StudioEngine extends Plugin {
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final AtomicBoolean updating = new AtomicBoolean(false);
    private final ReentrantReadWriteLock engineLock = new ReentrantReadWriteLock();
    private boolean ready = false;

    public static File getDownloadDir(android.content.Context ctx) {
        File base = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (base == null) base = new File(ctx.getFilesDir(), "downloads");
        File dir = new File(base, "StreamVault");
        dir.mkdirs();
        return dir;
    }

    private File downloadDir() {
        return getDownloadDir(getContext());
    }

    private File cookieFile() {
        return new File(getContext().getFilesDir(), "cookies.txt");
    }

    private static String message(Throwable e) {
        StringBuilder sb = new StringBuilder();
        String m = e.getMessage();
        if (m != null && !m.isEmpty()) sb.append(m);
        Throwable c = e.getCause();
        if (c != null && c.getMessage() != null && !c.getMessage().isEmpty() && !sb.toString().contains(c.getMessage())) {
            sb.append("\n").append(c.getMessage());
        }
        String out = sb.toString().trim();
        return out.isEmpty() ? e.getClass().getSimpleName() : out;
    }

    /** Turns ["-f","best","--no-playlist"] into yt-dlp options. */
    public static void addArgs(YoutubeDLRequest req, JSArray args) throws Exception {
        List<String> list = new ArrayList<>();
        if (args != null) for (int i = 0; i < args.length(); i++) list.add(args.getString(i));
        addArgsList(req, list);
    }

    public static void addArgsList(YoutubeDLRequest req, List<String> list) {
        if (list == null) return;
        for (int i = 0; i < list.size(); i++) {
            String a = list.get(i);
            if (a.startsWith("-") && i + 1 < list.size() && !list.get(i + 1).startsWith("-")) {
                req.addOption(a, list.get(i + 1));
                i++;
            } else {
                req.addOption(a);
            }
        }
    }

    public static void cancelProcess(String id) {
        if (id == null) return;
        try {
            YoutubeDL.getInstance().destroyProcessById(id);
        } catch (Throwable ignored) {
        }
    }

    private String currentVersion(Application app) {
        try {
            String v = YoutubeDL.getInstance().version(app);
            return (v != null && !v.isEmpty()) ? v : "bundled";
        } catch (Throwable ignored) {
            return "bundled";
        }
    }

    private static final AtomicBoolean autoUpdating = new AtomicBoolean(false);
    private static final ReentrantReadWriteLock sharedEngineLock = new ReentrantReadWriteLock();

    /** Self-healing static update entry point used by DownloadForegroundService on persistent 403/SABR errors. */
    public static boolean performAutoEngineUpdate(android.content.Context ctx) {
        if (ctx == null || !autoUpdating.compareAndSet(false, true)) return false;
        sharedEngineLock.writeLock().lock();
        try {
            Application app = (Application) ctx.getApplicationContext();
            YoutubeDL.getInstance().init(app);
            FFmpeg.getInstance().init(app);
            YoutubeDL.UpdateStatus st;
            try {
                st = YoutubeDL.getInstance().updateYoutubeDL(app, YoutubeDL.UpdateChannel._NIGHTLY);
            } catch (Throwable nightlyErr) {
                st = YoutubeDL.getInstance().updateYoutubeDL(app, YoutubeDL.UpdateChannel._STABLE);
            }
            app.getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                    .edit().putLong("last_ytdlp_update", System.currentTimeMillis()).apply();
            return st == YoutubeDL.UpdateStatus.DONE || st == YoutubeDL.UpdateStatus.ALREADY_UP_TO_DATE;
        } catch (Throwable ignored) {
            return false;
        } finally {
            sharedEngineLock.writeLock().unlock();
            autoUpdating.set(false);
        }
    }

    /** Attempts Nightly update first, falling back to Stable if GitHub Nightly is unreachable/rate-limited. */
    private YoutubeDL.UpdateStatus performEngineUpdate(Application app) throws Exception {
        try {
            return YoutubeDL.getInstance().updateYoutubeDL(app, YoutubeDL.UpdateChannel._NIGHTLY);
        } catch (Throwable nightlyErr) {
            try {
                return YoutubeDL.getInstance().updateYoutubeDL(app, YoutubeDL.UpdateChannel._STABLE);
            } catch (Throwable stableErr) {
                throw new Exception("Nightly update failed (" + message(nightlyErr) + "); Stable failed (" + message(stableErr) + ")");
            }
        }
    }

    @PluginMethod
    public void init(final PluginCall call) {
        pool.execute(() -> {
            engineLock.writeLock().lock();
            try {
                Application app = (Application) getContext().getApplicationContext();
                if (!ready) {
                    YoutubeDL.getInstance().init(app);
                    FFmpeg.getInstance().init(app);
                    try { Aria2c.getInstance().init(app); } catch (Throwable ignored) {}

                    android.content.SharedPreferences prefs = getContext()
                            .getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE);
                    long lastUpdate = prefs.getLong("last_ytdlp_update", 0L);
                    long now = System.currentTimeMillis();
                    if (lastUpdate == 0L || (now - lastUpdate) > 12L * 60L * 60L * 1000L) {
                        try {
                            performEngineUpdate(app);
                            prefs.edit().putLong("last_ytdlp_update", now).apply();
                        } catch (Throwable ignored) {
                            // Will retry explicitly with surfaced error if extraction hits outdated yt-dlp
                        }
                    }
                    ready = true;
                }
                String acctEmail = getContext()
                        .getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                        .getString("selected_google_email", "");
                if (acctEmail != null && !acctEmail.isEmpty()) {
                    syncYouTubeSessionBackground(getContext());
                }
                JSObject r = new JSObject();
                r.put("downloadDir", downloadDir().getAbsolutePath());
                r.put("cookies", cookieFile().exists());
                r.put("cookiesPath", cookieFile().getAbsolutePath());
                r.put("accountEmail", acctEmail != null ? acctEmail : "");
                r.put("ytdlpVersion", currentVersion(app));
                call.resolve(r);
            } catch (Throwable e) {
                call.reject(message(e));
            } finally {
                engineLock.writeLock().unlock();
            }
        });
    }

    @PluginMethod
    public void getInfo(final PluginCall call) {
        final String url = call.getString("url");
        final JSArray args = call.getArray("args");
        pool.execute(() -> {
            engineLock.readLock().lock();
            try {
                YoutubeDLRequest req = new YoutubeDLRequest(url);
                req.addOption("-J");
                addArgs(req, args);
                YoutubeDLResponse res = YoutubeDL.getInstance().execute(req, null, null);
                JSObject o = new JSObject();
                o.put("json", res.getOut());
                call.resolve(o);
            } catch (Throwable e) {
                call.reject(message(e));
            } finally {
                engineLock.readLock().unlock();
            }
        });
    }

    @PluginMethod
    public void download(final PluginCall call) {
        final String id = call.getString("id");
        final String url = call.getString("url");
        final JSArray args = call.getArray("args");
        pool.execute(() -> {
            engineLock.readLock().lock();
            try {
                YoutubeDLRequest req = new YoutubeDLRequest(url);
                addArgs(req, args);
                YoutubeDLResponse res = YoutubeDL.getInstance().execute(req, id, (progress, eta, line) -> {
                    JSObject p = new JSObject();
                    p.put("id", id);
                    p.put("percent", progress);
                    p.put("eta", eta);
                    p.put("line", line);
                    notifyListeners("progress", p);
                    return kotlin.Unit.INSTANCE;
                });
                JSObject o = new JSObject();
                o.put("out", res.getOut());
                call.resolve(o);
            } catch (Throwable e) {
                call.reject(message(e));
            } finally {
                engineLock.readLock().unlock();
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelProcess(call.getString("id"));
        call.resolve();
    }

    @PluginMethod
    public void storageInfo(PluginCall call) {
        try {
            StatFs fs = new StatFs(downloadDir().getAbsolutePath());
            JSObject o = new JSObject();
            o.put("free", fs.getAvailableBytes());
            o.put("dir", downloadDir().getAbsolutePath());
            call.resolve(o);
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    private File inside(String path) throws Exception {
        File f = new File(path).getCanonicalFile();
        String root = downloadDir().getCanonicalPath() + File.separator;
        if (!f.getPath().startsWith(root)) throw new Exception("Path is outside the app's download folder");
        return f;
    }

    @PluginMethod
    public void fileInfo(PluginCall call) {
        try {
            File f = inside(call.getString("path"));
            JSObject o = new JSObject();
            o.put("exists", f.isFile());
            o.put("size", f.isFile() ? f.length() : 0);
            call.resolve(o);
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    @PluginMethod
    public void fileInfos(PluginCall call) {
        try {
            JSArray paths = call.getArray("paths");
            JSArray out = new JSArray();
            for (int i = 0; i < paths.length(); i++) {
                JSObject o = new JSObject();
                try {
                    File f = inside(paths.getString(i));
                    o.put("exists", f.isFile());
                    o.put("size", f.isFile() ? f.length() : 0);
                } catch (Exception e) {
                    o.put("exists", false);
                    o.put("size", 0);
                }
                out.put(o);
            }
            JSObject r = new JSObject();
            r.put("infos", out);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        try {
            inside(call.getString("path")).delete();
            call.resolve();
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    @PluginMethod
    public void findFileById(PluginCall call) {
        String vid = call.getString("videoId", "");
        File best = null;
        if (vid != null && !vid.isEmpty()) {
            File[] files = downloadDir().listFiles();
            if (files != null) {
                for (File f : files) {
                    if (!f.isFile()) continue;
                    String n = f.getName();
                    if (n.endsWith(".part") || n.endsWith(".ytdl")) continue;
                    if (n.contains("[" + vid + "]") && (best == null || f.lastModified() > best.lastModified())) {
                        best = f;
                    }
                }
            }
        }
        JSObject o = new JSObject();
        o.put("path", best != null ? best.getAbsolutePath() : "");
        o.put("size", best != null ? best.length() : 0);
        call.resolve(o);
    }

    @PluginMethod
    public void saveCookies(PluginCall call) {
        try (FileOutputStream os = new FileOutputStream(cookieFile())) {
            os.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            JSObject o = new JSObject();
            o.put("path", cookieFile().getAbsolutePath());
            call.resolve(o);
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    @PluginMethod
    public void deleteCookies(PluginCall call) {
        cookieFile().delete();
        getContext().getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .edit().remove("selected_google_email").apply();
        try {
            android.webkit.CookieManager.getInstance().removeAllCookies(null);
            android.webkit.CookieManager.getInstance().flush();
        } catch (Throwable ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void openYouTubeApp(PluginCall call) {
        try {
            PackageManager pm = getContext().getPackageManager();
            String[] pkgs = new String[]{"com.google.android.youtube", "com.google.android.apps.youtube.music"};
            for (String pkg : pkgs) {
                Intent launch = pm.getLaunchIntentForPackage(pkg);
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(launch);
                    JSObject r = new JSObject();
                    r.put("launched", pkg);
                    call.resolve(r);
                    return;
                }
            }
            openYouTubeCustomTab(call);
        } catch (Exception e) {
            call.reject("Could not open YouTube app: " + message(e));
        }
    }

    @PluginMethod
    public void openYouTubeCustomTab(PluginCall call) {
        try {
            CustomTabColorSchemeParams colors = new CustomTabColorSchemeParams.Builder()
                    .setToolbarColor(Color.parseColor("#070A10"))
                    .build();
            CustomTabsIntent customTabs = new CustomTabsIntent.Builder()
                    .setDefaultColorSchemeParams(colors)
                    .setShowTitle(true)
                    .build();
            customTabs.intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            customTabs.launchUrl(getContext(), Uri.parse("https://m.youtube.com"));
            JSObject r = new JSObject();
            r.put("launched", "custom_tab");
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Could not open browser tab: " + message(e));
        }
    }

    @PluginMethod
    public void updateEngine(PluginCall call) {
        updateYtdlp(call);
    }

    @PluginMethod
    public void updateYtdlp(final PluginCall call) {
        if (!updating.compareAndSet(false, true)) {
            call.reject("Engine update already in progress");
            return;
        }
        pool.execute(() -> {
            engineLock.writeLock().lock();
            try {
                Application app = (Application) getContext().getApplicationContext();
                if (!ready) {
                    YoutubeDL.getInstance().init(app);
                    FFmpeg.getInstance().init(app);
                    ready = true;
                }
                YoutubeDL.UpdateStatus status = performEngineUpdate(app);
                getContext()
                        .getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                        .edit().putLong("last_ytdlp_update", System.currentTimeMillis()).apply();
                JSObject o = new JSObject();
                o.put("status", status != null ? status.name() : "DONE");
                o.put("updated", status == YoutubeDL.UpdateStatus.DONE);
                o.put("version", currentVersion(app));
                call.resolve(o);
            } catch (Throwable e) {
                call.reject(message(e));
            } finally {
                engineLock.writeLock().unlock();
                updating.set(false);
            }
        });
    }

    @PluginMethod
    public void loginYouTube(PluginCall call) {
        try {
            Intent intent = new Intent(getContext(), YouTubeLoginActivity.class);
            startActivityForResult(call, intent, "onYouTubeLoginResult");
        } catch (Exception e) {
            call.reject("Could not open YouTube login: " + message(e));
        }
    }

    private static final ExecutorService BG_COOKIE_POOL = Executors.newSingleThreadExecutor();

    /**
     * Flushes WebView CookieManager off the UI thread and writes a 7-column Netscape cookies.txt
     * across YouTube/Google domains, logging BG_COOKIE_SYNC to Developer Logs.
     */
    public static void syncYouTubeSessionBackground(android.content.Context ctx) {
        if (ctx == null) return;
        final android.content.Context appCtx = ctx.getApplicationContext();
        BG_COOKIE_POOL.execute(() -> {
            long t0 = android.os.SystemClock.elapsedRealtime();
            try {
                android.webkit.CookieManager cm = android.webkit.CookieManager.getInstance();
                cm.flush();
                java.util.Map<String, String> merged = new java.util.LinkedHashMap<>();
                String[] urls = new String[]{
                        "https://www.youtube.com",
                        "https://m.youtube.com",
                        "https://youtube.com",
                        "https://accounts.google.com",
                        "https://www.google.com"
                };
                for (String u : urls) {
                    String raw = cm.getCookie(u);
                    if (raw == null || raw.isEmpty()) continue;
                    for (String pair : raw.split(";")) {
                        int eq = pair.indexOf('=');
                        if (eq <= 0) continue;
                        String k = pair.substring(0, eq).trim();
                        String v = pair.substring(eq + 1).trim();
                        if (!k.isEmpty()) merged.put(k, v);
                    }
                }
                if (merged.isEmpty()) return;
                StringBuilder netscape = new StringBuilder("# Netscape HTTP Cookie File\n");
                long exp = (System.currentTimeMillis() / 1000L) + 31536000L;
                for (java.util.Map.Entry<String, String> e : merged.entrySet()) {
                    netscape.append(".youtube.com\tTRUE\t/\tTRUE\t").append(exp).append("\t")
                            .append(e.getKey()).append("\t").append(e.getValue()).append("\n");
                    netscape.append("www.youtube.com\tFALSE\t/\tTRUE\t").append(exp).append("\t")
                            .append(e.getKey()).append("\t").append(e.getValue()).append("\n");
                }
                File out = new File(appCtx.getFilesDir(), "cookies.txt");
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    fos.write(netscape.toString().getBytes(StandardCharsets.UTF_8));
                }
                DownloadForegroundService.logDevEvent(appCtx, "auth", t0, "timing", "BG_COOKIE_SYNC",
                        "Synced " + merged.size() + " YouTube/Google cookies in "
                                + (android.os.SystemClock.elapsedRealtime() - t0) + "ms");
            } catch (Throwable ignored) {}
        });
    }

    @ActivityCallback
    private void onYouTubeLoginResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        boolean saved = cookieFile().exists() && cookieFile().length() > 30;
        if (saved) syncYouTubeSessionBackground(getContext());
        String email = "";
        if (result != null && result.getData() != null) {
            String fromIntent = result.getData().getStringExtra(YouTubeLoginActivity.EXTRA_ACCOUNT_EMAIL);
            if (fromIntent != null) email = fromIntent;
        }
        if (email.isEmpty()) {
            email = getContext().getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                    .getString("selected_google_email", "");
        }
        JSObject o = new JSObject();
        o.put("cookies", saved);
        o.put("path", cookieFile().getAbsolutePath());
        o.put("accountEmail", email != null ? email : "");
        call.resolve(o);
    }

    public static String mime(String name) {
        String n = name == null ? "" : name.toLowerCase();
        if (n.endsWith(".mp4")) return "video/mp4";
        if (n.endsWith(".mkv")) return "video/x-matroska";
        if (n.endsWith(".webm")) return "video/webm";
        if (n.endsWith(".mp3")) return "audio/mpeg";
        if (n.endsWith(".m4a")) return "audio/mp4";
        if (n.endsWith(".opus") || n.endsWith(".ogg")) return "audio/ogg";
        return "application/octet-stream";
    }

    public static String getSaveSubdir(android.content.Context ctx) {
        String raw = ctx.getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .getString("download_subdir", "StreamVault");
        String cleaned = (raw == null ? "StreamVault" : raw).replace("\\", "/").replace("..", "").replaceAll("^/+|/+$", "").trim();
        return cleaned.isEmpty() ? "StreamVault" : cleaned;
    }

    public static String saveFileToPublicDownloads(android.content.Context ctx, File src) throws Exception {
        if (src == null || !src.isFile()) throw new Exception("The file no longer exists");
        String subdir = getSaveSubdir(ctx);
        String mimeType = mime(src.getName());
        ContentResolver resolver = ctx.getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, src.getName());
        v.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + subdir);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (uri == null) throw new Exception("Couldn't create the file in Downloads");
        try (InputStream in = new FileInputStream(src); OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) throw new Exception("Couldn't write to Downloads");
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
        File publicFile = new File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
            subdir + "/" + src.getName()
        );
        MediaScannerConnection.scanFile(ctx, new String[]{ publicFile.getAbsolutePath() }, new String[]{ mimeType }, null);
        return "Downloads/" + subdir + "/" + src.getName();
    }

    @PluginMethod
    public void saveToDownloads(final PluginCall call) {
        pool.execute(() -> {
            try {
                File src = inside(call.getString("path"));
                String loc = saveFileToPublicDownloads(getContext(), src);
                JSObject o = new JSObject();
                o.put("location", loc);
                call.resolve(o);
            } catch (Exception e) {
                call.reject(message(e));
            }
        });
    }

    @PluginMethod
    public void getDownloadSubdir(PluginCall call) {
        String sub = getSaveSubdir(getContext());
        JSObject o = new JSObject();
        o.put("subdir", sub);
        o.put("display", "Downloads/" + sub);
        call.resolve(o);
    }

    @PluginMethod
    public void setDownloadSubdir(PluginCall call) {
        String raw = call.getString("subdir", "StreamVault");
        String cleaned = (raw == null ? "StreamVault" : raw).replace("\\", "/").replace("..", "").replaceAll("^/+|/+$", "").trim();
        if (cleaned.isEmpty()) cleaned = "StreamVault";
        getContext().getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .edit().putString("download_subdir", cleaned).apply();
        JSObject o = new JSObject();
        o.put("subdir", cleaned);
        o.put("display", "Downloads/" + cleaned);
        call.resolve(o);
    }

    @PluginMethod
    public void enqueueNativeDownload(PluginCall call) {
        try {
            DownloadForegroundService.enqueueNativeDownload(getContext(), call.getData());
            call.resolve();
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    @PluginMethod
    public void pauseNativeTask(PluginCall call) {
        String id = call.getString("id");
        if (id != null) DownloadForegroundService.pauseNativeTask(getContext(), id);
        call.resolve();
    }

    @PluginMethod
    public void resumeNativeTask(PluginCall call) {
        String id = call.getString("id");
        if (id != null) DownloadForegroundService.resumeNativeTask(getContext(), id);
        call.resolve();
    }

    @PluginMethod
    public void cancelNativeTask(PluginCall call) {
        String id = call.getString("id");
        if (id != null) DownloadForegroundService.cancelNativeTask(getContext(), id);
        call.resolve();
    }

    @PluginMethod
    public void getNativeTasks(PluginCall call) {
        JSObject o = new JSObject();
        o.put("tasks", DownloadForegroundService.getPersistedTasksArray(getContext()));
        call.resolve(o);
    }

    @PluginMethod
    public void getDevLogs(PluginCall call) {
        JSObject o = new JSObject();
        o.put("logs", DownloadForegroundService.getDevLogsArray(getContext()));
        call.resolve(o);
    }

    @PluginMethod
    public void clearDevLogs(PluginCall call) {
        DownloadForegroundService.clearDevLogs(getContext());
        call.resolve();
    }

    @PluginMethod
    public void saveDevLogsToDownloads(final PluginCall call) {
        pool.execute(() -> {
            try {
                String txt = DownloadForegroundService.formatDevLogsText(getContext());
                String subdir = getSaveSubdir(getContext());
                String fname = "streamvault-dev-" + System.currentTimeMillis() + ".log";
                ContentResolver resolver = getContext().getContentResolver();
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, fname);
                v.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + subdir);
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new Exception("Couldn't create log file in Downloads");
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) throw new Exception("Couldn't write log file");
                    out.write(txt.getBytes(StandardCharsets.UTF_8));
                }
                JSObject o = new JSObject();
                o.put("location", "Downloads/" + subdir + "/" + fname);
                call.resolve(o);
            } catch (Exception e) {
                call.reject(message(e));
            }
        });
    }

    @PluginMethod
    public void setWorkingClient(PluginCall call) {
        String c = call.getString("client", "");
        getContext().getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .edit().putString("sv_working_client", c).apply();
        call.resolve();
    }

    @PluginMethod
    public void getWorkingClient(PluginCall call) {
        String c = getContext().getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .getString("sv_working_client", "");
        JSObject o = new JSObject();
        o.put("client", c);
        call.resolve(o);
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        try {
            File f = inside(call.getString("path"));
            if (!f.isFile()) throw new Exception("File not found");
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, mime(f.getName()));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    @PluginMethod
    public void shareFile(PluginCall call) {
        try {
            File f = inside(call.getString("path"));
            if (!f.isFile()) throw new Exception("File not found");
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType(mime(f.getName()));
            intent.putExtra(Intent.EXTRA_STREAM, uri);
            String title = call.getString("title", f.getName());
            intent.putExtra(Intent.EXTRA_SUBJECT, title);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(intent, "Share via StreamVault");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject(message(e));
        }
    }
}
