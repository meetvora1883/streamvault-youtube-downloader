package com.streamvault.app;

import android.app.Activity;
import android.app.Application;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.MediaStore;
import java.util.Locale;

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
        if (PoTokenGenerator.isRunning()) {
            String pluginDir = PoTokenGenerator.getPluginDir(null);
            if (pluginDir != null && !pluginDir.isEmpty()) {
                req.addOption("--plugin-dirs", pluginDir);
            }
        }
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
            String ver = "";
            try { ver = String.valueOf(YoutubeDL.getInstance().versionName(app)); } catch (Throwable ignored) {}
            DownloadForegroundService.logDevEvent(app, "engine", android.os.SystemClock.elapsedRealtime(),
                    "timing", "YTDLP_AUTO_UPDATE", "yt-dlp status=" + (st != null ? st.name() : "DONE") + " ver=" + ver);
            return st == YoutubeDL.UpdateStatus.DONE || st == YoutubeDL.UpdateStatus.ALREADY_UP_TO_DATE;
        } catch (Throwable err) {
            if (ctx != null) {
                DownloadForegroundService.logDevEvent(ctx, "engine", android.os.SystemClock.elapsedRealtime(),
                        "error", "YTDLP_AUTO_UPDATE_ERR", err.getMessage() != null ? err.getMessage() : "Update failed");
            }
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

    private static File encryptedSessionFile(android.content.Context ctx) {
        return new File(ctx.getFilesDir(), "yt_session.enc");
    }

    private static javax.crypto.SecretKey getOrCreateKeystoreKey() throws Exception {
        java.security.KeyStore ks = java.security.KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        String alias = "streamvault_yt_session_key";
        if (ks.containsAlias(alias)) {
            return ((java.security.KeyStore.SecretKeyEntry) ks.getEntry(alias, null)).getSecretKey();
        }
        javax.crypto.KeyGenerator kg = javax.crypto.KeyGenerator.getInstance(
                android.security.keystore.KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new android.security.keystore.KeyGenParameterSpec.Builder(
                alias,
                android.security.keystore.KeyProperties.PURPOSE_ENCRYPT
                        | android.security.keystore.KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    public static void saveEncryptedCookies(android.content.Context ctx, String netscapeText) throws Exception {
        if (ctx == null || netscapeText == null || netscapeText.isEmpty()) throw new Exception("Empty cookie data");
        javax.crypto.Cipher cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(javax.crypto.Cipher.ENCRYPT_MODE, getOrCreateKeystoreKey());
        byte[] iv = cipher.getIV();
        byte[] enc = cipher.doFinal(netscapeText.getBytes(StandardCharsets.UTF_8));
        try (FileOutputStream fos = new FileOutputStream(encryptedSessionFile(ctx))) {
            fos.write(iv.length);
            fos.write(iv);
            fos.write(enc);
        }
        // Also materialize runtime cookies.txt in private app filesDir for yt-dlp --cookies
        try (FileOutputStream fos = new FileOutputStream(new File(ctx.getFilesDir(), "cookies.txt"))) {
            fos.write(netscapeText.getBytes(StandardCharsets.UTF_8));
        }
        ctx.getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .edit().putLong("last_verified_ts", System.currentTimeMillis()).apply();
    }

    public static String decryptStoredCookies(android.content.Context ctx) {
        try {
            File f = encryptedSessionFile(ctx);
            if (!f.isFile()) return null;
            byte[] all;
            try (FileInputStream fis = new FileInputStream(f)) {
                all = new byte[(int) f.length()];
                int off = 0;
                while (off < all.length) {
                    int n = fis.read(all, off, all.length - off);
                    if (n < 0) break;
                    off += n;
                }
            }
            if (all.length < 14) return null;
            int ivLen = all[0] & 0xFF;
            if (all.length <= 1 + ivLen) return null;
            byte[] iv = java.util.Arrays.copyOfRange(all, 1, 1 + ivLen);
            byte[] enc = java.util.Arrays.copyOfRange(all, 1 + ivLen, all.length);
            javax.crypto.Cipher cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(javax.crypto.Cipher.DECRYPT_MODE, getOrCreateKeystoreKey(),
                    new javax.crypto.spec.GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(enc), StandardCharsets.UTF_8);
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static org.json.JSONObject validateNetscapeCookies(String text) {
        org.json.JSONObject res = new org.json.JSONObject();
        try {
            if (text == null || text.trim().isEmpty()) {
                res.put("valid", false);
                res.put("reason", "Cookie text is empty.");
                return res;
            }
            String[] lines = text.split("\\r?\\n");
            long nowSec = System.currentTimeMillis() / 1000L;
            int total = 0, expired = 0, duplicates = 0, malformed = 0;
            boolean hasSid = false, hasAuth = false;
            java.util.Set<String> seen = new java.util.HashSet<>();
            for (String raw : lines) {
                String l = raw.trim();
                if (l.isEmpty() || l.startsWith("#")) continue;
                String[] cols = l.split("\t", -1);
                if (cols.length < 7) { malformed++; continue; }
                String domain = cols[0].trim();
                String expStr = cols[4].trim();
                String name = cols[5].trim();
                if (domain.isEmpty() || name.isEmpty()) { malformed++; continue; }
                String key = domain + "|" + cols[2] + "|" + name;
                if (!seen.add(key)) duplicates++;
                long exp = 0;
                try { exp = Long.parseLong(expStr); } catch (Exception ignored) {}
                if (exp > 0 && exp < nowSec) expired++;
                if ("SID".equals(name) || "__Secure-1PSID".equals(name) || "__Secure-3PSID".equals(name)) hasSid = true;
                if ("SAPISID".equals(name) || "__Secure-1PAPISID".equals(name) || "__Secure-3PAPISID".equals(name)) hasAuth = true;
                total++;
            }
            boolean valid = total > 0 && malformed == 0 && (hasSid || hasAuth) && (expired < total);
            res.put("valid", valid);
            res.put("total", total);
            res.put("expired", expired);
            res.put("duplicates", duplicates);
            res.put("malformed", malformed);
            res.put("authenticated", hasSid && hasAuth);
            res.put("reason", !valid
                    ? (malformed > 0 ? "Malformed Netscape cookie lines (" + malformed + ")."
                    : expired >= total && total > 0 ? "All cookies in session are expired."
                    : "Missing required YouTube session cookies (SID / SAPISID).")
                    : "Validated YouTube session.");
        } catch (Exception ignored) {}
        return res;
    }

    private long initYtdlpMs = 0L;
    private long initFfmpegMs = 0L;
    private long initAria2cMs = 0L;
    private boolean ffmpegReady = false;
    private boolean aria2cReady = false;

    @PluginMethod
    public void init(final PluginCall call) {
        pool.execute(() -> {
            engineLock.writeLock().lock();
            try {
                long totalStart = System.currentTimeMillis();
                Application app = (Application) getContext().getApplicationContext();
                if (!ready) {
                    long t = System.currentTimeMillis();
                    YoutubeDL.getInstance().init(app);
                    initYtdlpMs = System.currentTimeMillis() - t;

                    t = System.currentTimeMillis();
                    FFmpeg.getInstance().init(app);
                    initFfmpegMs = System.currentTimeMillis() - t;
                    ffmpegReady = true;

                    t = System.currentTimeMillis();
                    try {
                        Aria2c.getInstance().init(app);
                        aria2cReady = true;
                    } catch (Throwable ignored) {
                        aria2cReady = false;
                    }
                    initAria2cMs = System.currentTimeMillis() - t;
                    ready = true;
                }
                PoTokenGenerator.start(app);
                long lastYtdlpUpd = getContext()
                        .getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                        .getLong("last_ytdlp_update", 0L);
                if (lastYtdlpUpd == 0L || (System.currentTimeMillis() - lastYtdlpUpd) > 12L * 3600L * 1000L) {
                    pool.execute(() -> performAutoEngineUpdate(app));
                }
                long cookiesStart = System.currentTimeMillis();
                android.content.SharedPreferences prefs = getContext()
                        .getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE);
                String acctEmail = prefs.getString("selected_google_email", "");
                long lastVerified = prefs.getLong("last_verified_ts", 0L);
                if (!cookieFile().exists() && encryptedSessionFile(getContext()).isFile()) {
                    String dec = decryptStoredCookies(getContext());
                    if (dec != null && !dec.isEmpty()) {
                        try (FileOutputStream fos = new FileOutputStream(cookieFile())) {
                            fos.write(dec.getBytes(StandardCharsets.UTF_8));
                        }
                    }
                }
                long cookiesMs = System.currentTimeMillis() - cookiesStart;
                boolean hasQjs = false;
                try {
                    File qjs = new File(app.getApplicationInfo().nativeLibraryDir, "libqjs.so");
                    hasQjs = qjs.isFile();
                } catch (Throwable ignored) {}
                JSObject timings = new JSObject();
                timings.put("ytdlpMs", initYtdlpMs);
                timings.put("ffmpegMs", initFfmpegMs);
                timings.put("aria2cMs", initAria2cMs);
                timings.put("cookiesMs", cookiesMs);
                timings.put("totalMs", System.currentTimeMillis() - totalStart);

                JSObject r = new JSObject();
                r.put("downloadDir", downloadDir().getAbsolutePath());
                r.put("cookies", cookieFile().exists() && cookieFile().length() > 30);
                r.put("cookiesPath", cookieFile().getAbsolutePath());
                r.put("accountEmail", acctEmail != null ? acctEmail : "");
                r.put("lastVerified", lastVerified);
                r.put("encrypted", encryptedSessionFile(getContext()).isFile());
                r.put("ytdlpVersion", currentVersion(app));
                r.put("jsRuntime", hasQjs);
                r.put("ffmpegReady", ffmpegReady);
                r.put("aria2cReady", aria2cReady);
                r.put("poTokenServer", PoTokenGenerator.isRunning());
                r.put("poTokenPort", PoTokenGenerator.getPort());
                r.put("timings", timings);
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
                PoTokenGenerator.start(getContext());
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
                PoTokenGenerator.start(getContext());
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
        try {
            String text = call.getString("text", "");
            org.json.JSONObject val = validateNetscapeCookies(text);
            if (!val.optBoolean("valid", false)) {
                call.reject(val.optString("reason", "Invalid Netscape cookies"));
                return;
            }
            saveEncryptedCookies(getContext(), text);
            JSObject o = new JSObject();
            o.put("path", cookieFile().getAbsolutePath());
            o.put("total", val.optInt("total", 0));
            o.put("encrypted", true);
            call.resolve(o);
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    @PluginMethod
    public void deleteCookies(PluginCall call) {
        cookieFile().delete();
        encryptedSessionFile(getContext()).delete();
        getContext().getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .edit().remove("selected_google_email").remove("last_verified_ts").apply();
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

    public static String getStorageMode(android.content.Context ctx) {
        return ctx.getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .getString("storage_mode", "mediastore");
    }

    public static String getSafTreeUri(android.content.Context ctx) {
        return ctx.getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .getString("saf_tree_uri", "");
    }

    public static String getSaveSubdir(android.content.Context ctx) {
        String raw = ctx.getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .getString("download_subdir", "StreamVault");
        if (raw == null) return "StreamVault";
        String cleaned = raw.replace("\\", "/").replace("..", "").replaceAll("^/+|/+$", "").trim();
        return cleaned;
    }

    public static boolean isSafUriAccessible(android.content.Context ctx, String uriStr) {
        if (uriStr == null || uriStr.isEmpty()) return false;
        try {
            Uri treeUri = Uri.parse(uriStr);
            androidx.documentfile.provider.DocumentFile doc = androidx.documentfile.provider.DocumentFile.fromTreeUri(ctx, treeUri);
            return doc != null && doc.exists() && doc.canWrite();
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static final Object SAVE_LOCK = new Object();

    public static String saveFileToDestination(android.content.Context ctx, File src) throws Exception {
        return saveFileToDestination(ctx, src, "auto");
    }

    public static String saveFileToDestination(android.content.Context ctx, File src, String conflictMode) throws Exception {
        synchronized (SAVE_LOCK) {
            if ("saf".equals(getStorageMode(ctx))) {
                String uriStr = getSafTreeUri(ctx);
                if (!uriStr.isEmpty() && isSafUriAccessible(ctx, uriStr)) {
                    return saveFileToSafTree(ctx, src, Uri.parse(uriStr), conflictMode);
                }
                throw new Exception("Custom Android folder permission was revoked or is unavailable. Open Settings → Storage to restore access.");
            }
            return saveFileToPublicDownloads(ctx, src, conflictMode);
        }
    }

    private static String[] splitNameExt(String name) {
        int dot = name.lastIndexOf('.');
        if (dot > 0) return new String[] { name.substring(0, dot), name.substring(dot) };
        return new String[] { name, "" };
    }

    public static String saveFileToSafTree(android.content.Context ctx, File src, Uri treeUri) throws Exception {
        return saveFileToSafTree(ctx, src, treeUri, "auto");
    }

    public static String saveFileToSafTree(android.content.Context ctx, File src, Uri treeUri, String conflictMode) throws Exception {
        if (src == null || !src.isFile()) throw new Exception("The file no longer exists");
        androidx.documentfile.provider.DocumentFile dir = androidx.documentfile.provider.DocumentFile.fromTreeUri(ctx, treeUri);
        if (dir == null || !dir.exists() || !dir.canWrite()) {
            throw new Exception("Selected folder is not writable");
        }
        String name = src.getName();
        String[] parts = splitNameExt(name);
        String base = parts[0], ext = parts[1];
        androidx.documentfile.provider.DocumentFile existing = dir.findFile(name);
        if (existing != null) {
            if ("auto".equals(conflictMode) && existing.length() == src.length()) {
                return "Custom Folder/" + name;
            }
            if ("replace".equals(conflictMode)) {
                existing.delete();
            }
        }
        String candidate = name;
        if (!"replace".equals(conflictMode)) {
            int idx = 1;
            while (dir.findFile(candidate) != null && idx < 100) {
                candidate = base + " (" + idx + ")" + ext;
                idx++;
            }
        }
        String mimeType = mime(name);
        androidx.documentfile.provider.DocumentFile target = dir.createFile(mimeType, candidate);
        if (target == null) throw new Exception("Couldn't create file in custom folder");
        try (InputStream in = new FileInputStream(src);
             OutputStream out = ctx.getContentResolver().openOutputStream(target.getUri())) {
            if (out == null) throw new Exception("Couldn't open output stream in custom folder");
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            out.flush();
        } catch (Exception e) {
            try { target.delete(); } catch (Throwable ignored) {}
            throw e;
        }
        return "Custom Folder/" + candidate;
    }

    private static Uri findMediaStoreEntry(ContentResolver resolver, String displayName, String relPath) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null;
        String[] proj = new String[] { MediaStore.MediaColumns._ID, MediaStore.MediaColumns.SIZE };
        String sel = MediaStore.MediaColumns.DISPLAY_NAME + "=? AND " + MediaStore.MediaColumns.RELATIVE_PATH + "=?";
        try (android.database.Cursor c = resolver.query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                proj,
                sel,
                new String[] { displayName, relPath.endsWith("/") ? relPath : (relPath + "/") },
                null)) {
            if (c != null && c.moveToFirst()) {
                long id = c.getLong(0);
                return android.content.ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, id);
            }
        } catch (Exception ignored) {}
        return null;
    }

    public static String saveFileToPublicDownloads(android.content.Context ctx, File src) throws Exception {
        return saveFileToPublicDownloads(ctx, src, "auto");
    }

    public static String saveFileToPublicDownloads(android.content.Context ctx, File src, String conflictMode) throws Exception {
        if (src == null || !src.isFile()) throw new Exception("The file no longer exists");
        String subdir = getSaveSubdir(ctx);
        String mimeType = mime(src.getName());
        ContentResolver resolver = ctx.getContentResolver();
        String relPath = subdir.isEmpty() ? Environment.DIRECTORY_DOWNLOADS : (Environment.DIRECTORY_DOWNLOADS + "/" + subdir);
        String targetName = src.getName();
        String[] parts = splitNameExt(targetName);
        Uri existing = findMediaStoreEntry(resolver, targetName, relPath);
        File publicDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File targetDir = subdir.isEmpty() ? publicDir : new File(publicDir, subdir);
        if (existing != null) {
            if ("auto".equals(conflictMode)) {
                File existingFile = new File(targetDir, targetName);
                if (existingFile.isFile() && existingFile.length() == src.length()) {
                    return (subdir.isEmpty() ? "Downloads/" : ("Downloads/" + subdir + "/")) + targetName;
                }
            }
            if ("replace".equals(conflictMode)) {
                try { resolver.delete(existing, null, null); } catch (Exception ignored) {}
            } else {
                int idx = 1;
                while (idx < 100) {
                    String cand = parts[0] + " (" + idx + ")" + parts[1];
                    if (findMediaStoreEntry(resolver, cand, relPath) == null && !new File(targetDir, cand).exists()) {
                        targetName = cand;
                        break;
                    }
                    idx++;
                }
            }
        }
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, targetName);
        v.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, relPath);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (uri == null) throw new Exception("Couldn't create the file in Downloads");
        try (InputStream in = new FileInputStream(src); OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) throw new Exception("Couldn't write to Downloads");
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
        File publicFile = new File(targetDir, targetName);
        MediaScannerConnection.scanFile(ctx, new String[]{ publicFile.getAbsolutePath() }, new String[]{ mimeType }, null);
        return (subdir.isEmpty() ? "Downloads/" : ("Downloads/" + subdir + "/")) + targetName;
    }

    @PluginMethod
    public void checkDestinationExists(final PluginCall call) {
        pool.execute(() -> {
            try {
                File src = inside(call.getString("path"));
                String name = src.getName();
                boolean exists = false;
                String loc = "";
                if ("saf".equals(getStorageMode(getContext()))) {
                    String uriStr = getSafTreeUri(getContext());
                    if (!uriStr.isEmpty() && isSafUriAccessible(getContext(), uriStr)) {
                        androidx.documentfile.provider.DocumentFile dir = androidx.documentfile.provider.DocumentFile.fromTreeUri(getContext(), Uri.parse(uriStr));
                        if (dir != null && dir.findFile(name) != null) {
                            exists = true;
                            loc = "Custom Folder/" + name;
                        }
                    }
                } else {
                    String subdir = getSaveSubdir(getContext());
                    String relPath = subdir.isEmpty() ? Environment.DIRECTORY_DOWNLOADS : (Environment.DIRECTORY_DOWNLOADS + "/" + subdir);
                    Uri existing = findMediaStoreEntry(getContext().getContentResolver(), name, relPath);
                    File pubDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    File pubFile = new File(subdir.isEmpty() ? pubDir : new File(pubDir, subdir), name);
                    if (existing != null || pubFile.isFile()) {
                        exists = true;
                        loc = (subdir.isEmpty() ? "Downloads/" : ("Downloads/" + subdir + "/")) + name;
                    }
                }
                JSObject o = new JSObject();
                o.put("exists", exists);
                o.put("filename", name);
                o.put("location", loc);
                call.resolve(o);
            } catch (Exception e) {
                call.reject(message(e));
            }
        });
    }

    @PluginMethod
    public void saveToDownloads(final PluginCall call) {
        pool.execute(() -> {
            try {
                File src = inside(call.getString("path"));
                String conflictMode = call.getString("conflictMode", "auto");
                String loc = saveFileToDestination(getContext(), src, conflictMode);
                JSObject o = new JSObject();
                o.put("location", loc);
                o.put("saved", true);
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
        o.put("display", sub.isEmpty() ? "Downloads" : ("Downloads/" + sub));
        call.resolve(o);
    }

    @PluginMethod
    public void setDownloadSubdir(PluginCall call) {
        String raw = call.getString("subdir", "StreamVault");
        String cleaned = (raw == null ? "StreamVault" : raw).replace("\\", "/").replace("..", "").replaceAll("^/+|/+$", "").trim();
        getContext().getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .edit()
                .putString("storage_mode", "mediastore")
                .putString("download_subdir", cleaned)
                .apply();
        JSObject o = new JSObject();
        o.put("mode", "mediastore");
        o.put("subdir", cleaned);
        o.put("display", cleaned.isEmpty() ? "Downloads" : ("Downloads/" + cleaned));
        o.put("accessible", true);
        call.resolve(o);
    }

    @PluginMethod
    public void pickDownloadFolder(PluginCall call) {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                    | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                    | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
            startActivityForResult(call, intent, "onFolderPicked");
        } catch (Exception e) {
            call.reject("Could not open Android folder picker: " + message(e));
        }
    }

    @ActivityCallback
    private void onFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null) {
            JSObject r = new JSObject();
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("No folder URI returned");
            return;
        }
        try {
            int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            getContext().getContentResolver().takePersistableUriPermission(treeUri, flags);
        } catch (Exception ignored) {}

        androidx.documentfile.provider.DocumentFile doc = androidx.documentfile.provider.DocumentFile.fromTreeUri(getContext(), treeUri);
        String label = (doc != null && doc.getName() != null) ? doc.getName() : treeUri.getLastPathSegment();
        getContext().getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE)
                .edit()
                .putString("storage_mode", "saf")
                .putString("saf_tree_uri", treeUri.toString())
                .putString("saf_display", "Custom Folder / " + label)
                .apply();

        JSObject r = new JSObject();
        r.put("cancelled", false);
        r.put("mode", "saf");
        r.put("safUri", treeUri.toString());
        r.put("display", "Custom Folder / " + label);
        r.put("accessible", isSafUriAccessible(getContext(), treeUri.toString()));
        call.resolve(r);
    }

    private String pendingThemeExportJson = null;

    @PluginMethod
    public void exportThemeFile(final PluginCall call) {
        final String filename = sanitizeThemeFilename(call.getString("filename", "theme.studio-theme.json"));
        final String json = call.getString("json", "");
        final String mode = call.getString("mode", "save_as");
        if (json == null || json.trim().isEmpty()) {
            call.reject("Empty theme payload");
            return;
        }
        if ("save_as".equals(mode)) {
            pendingThemeExportJson = json;
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("application/json");
            intent.putExtra(Intent.EXTRA_TITLE, filename);
            startActivityForResult(call, intent, "onThemeExportResult");
            return;
        }
        pool.execute(() -> {
            try {
                if ("share".equals(mode)) {
                    File cacheFile = new File(getContext().getCacheDir(), filename);
                    try (FileOutputStream fos = new FileOutputStream(cacheFile)) {
                        fos.write(json.getBytes(StandardCharsets.UTF_8));
                    }
                    Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", cacheFile);
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("application/json");
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.putExtra(Intent.EXTRA_SUBJECT, filename);
                    send.setClipData(android.content.ClipData.newRawUri("theme", uri));
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(send, "Share StreamVault Theme");
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(chooser);
                    JSObject o = new JSObject();
                    o.put("shared", true);
                    o.put("filename", filename);
                    call.resolve(o);
                    return;
                }
                File tmp = new File(getContext().getCacheDir(), filename);
                try (FileOutputStream fos = new FileOutputStream(tmp)) {
                    fos.write(json.getBytes(StandardCharsets.UTF_8));
                }
                String loc = saveFileToDestination(getContext(), tmp, "new_copy");
                tmp.delete();
                JSObject o = new JSObject();
                o.put("saved", true);
                o.put("location", loc);
                call.resolve(o);
            } catch (Exception e) {
                call.reject(message(e));
            }
        });
    }

    @ActivityCallback
    private void onThemeExportResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String payload = pendingThemeExportJson;
        pendingThemeExportJson = null;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject o = new JSObject();
            o.put("canceled", true);
            call.resolve(o);
            return;
        }
        Uri uri = result.getData().getData();
        pool.execute(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new Exception("Unable to open destination file");
                out.write((payload != null ? payload : "").getBytes(StandardCharsets.UTF_8));
                out.flush();
                JSObject o = new JSObject();
                o.put("canceled", false);
                o.put("saved", true);
                o.put("location", uri.toString());
                call.resolve(o);
            } catch (Exception e) {
                call.reject(message(e));
            }
        });
    }

    @PluginMethod
    public void importThemeFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {
                "application/json",
                "text/json",
                "application/octet-stream",
                "text/plain"
        });
        startActivityForResult(call, intent, "onThemeImportResult");
    }

    @ActivityCallback
    private void onThemeImportResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject o = new JSObject();
            o.put("canceled", true);
            call.resolve(o);
            return;
        }
        Uri uri = result.getData().getData();
        pool.execute(() -> {
            try {
                String name = "theme.studio-theme.json";
                long size = -1L;
                try (android.database.Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
                    if (c != null && c.moveToFirst()) {
                        int nameIdx = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                        int sizeIdx = c.getColumnIndex(android.provider.OpenableColumns.SIZE);
                        if (nameIdx >= 0) name = c.getString(nameIdx);
                        if (sizeIdx >= 0 && !c.isNull(sizeIdx)) size = c.getLong(sizeIdx);
                    }
                }
                String lower = name != null ? name.toLowerCase(Locale.US) : "";
                if (!lower.endsWith(".json") && !lower.endsWith(".studio-theme.json")) {
                    call.reject("Unsupported file extension. Choose a .studio-theme.json or .json file.");
                    return;
                }
                if (size > 2L * 1024L * 1024L) {
                    call.reject("Theme file is too large (max 2 MB).");
                    return;
                }
                java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                    if (in == null) throw new Exception("Unable to read selected file");
                    byte[] buf = new byte[8192];
                    int n;
                    int total = 0;
                    while ((n = in.read(buf)) > 0) {
                        total += n;
                        if (total > 2 * 1024 * 1024) throw new Exception("Theme file is too large (max 2 MB).");
                        bos.write(buf, 0, n);
                    }
                }
                JSObject o = new JSObject();
                o.put("canceled", false);
                o.put("filename", name);
                o.put("text", bos.toString("UTF-8"));
                call.resolve(o);
            } catch (Exception e) {
                call.reject(message(e));
            }
        });
    }

    private static String sanitizeThemeFilename(String raw) {
        String s = (raw == null ? "theme.studio-theme.json" : raw.trim()).replaceAll("[^A-Za-z0-9._-]+", "-");
        if (!s.toLowerCase(Locale.US).endsWith(".json")) s = s + ".studio-theme.json";
        return s;
    }

    @PluginMethod
    public void getAppUpdateInfo(PluginCall call) {
        try {
            android.content.pm.PackageManager pm = getContext().getPackageManager();
            String pkg = getContext().getPackageName();
            int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES
                    : android.content.pm.PackageManager.GET_SIGNATURES;
            android.content.pm.PackageInfo pi = pm.getPackageInfo(pkg, flags);
            long vc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode;
            String certSha = extractPackageCertSha256(pi);
            JSObject o = new JSObject();
            o.put("packageId", pkg);
            o.put("versionName", pi.versionName != null ? pi.versionName : "3.15.0");
            o.put("versionCode", vc);
            o.put("signingCertSha256", certSha);
            call.resolve(o);
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    @PluginMethod
    public void verifyEd25519(PluginCall call) {
        try {
            String payload = call.getString("payload", "");
            String sigB64 = call.getString("signatureB64", "");
            String pubB64 = call.getString("publicKeyB64", "");
            if (Build.VERSION.SDK_INT < 33) {
                JSObject o = new JSObject();
                o.put("supported", false);
                call.resolve(o);
                return;
            }
            byte[] rawPub = android.util.Base64.decode(pubB64, android.util.Base64.DEFAULT);
            byte[] sigBytes = android.util.Base64.decode(sigB64, android.util.Base64.DEFAULT);
            // Wrap 32-byte raw Ed25519 public key into X.509 SPKI DER (12-byte prefix)
            byte[] spkiPrefix = new byte[] { 0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00 };
            byte[] spki = new byte[spkiPrefix.length + rawPub.length];
            System.arraycopy(spkiPrefix, 0, spki, 0, spkiPrefix.length);
            System.arraycopy(rawPub, 0, spki, spkiPrefix.length, rawPub.length);
            java.security.KeyFactory kf = java.security.KeyFactory.getInstance("Ed25519");
            java.security.PublicKey pub = kf.generatePublic(new java.security.spec.X509EncodedKeySpec(spki));
            java.security.Signature sig = java.security.Signature.getInstance("Ed25519");
            sig.initVerify(pub);
            sig.update(payload.getBytes(StandardCharsets.UTF_8));
            boolean valid = sig.verify(sigBytes);
            JSObject o = new JSObject();
            o.put("supported", true);
            o.put("valid", valid);
            call.resolve(o);
        } catch (Throwable t) {
            JSObject o = new JSObject();
            o.put("supported", false);
            call.resolve(o);
        }
    }

    @PluginMethod
    public void canRequestPackageInstalls(PluginCall call) {
        boolean allowed = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            allowed = getContext().getPackageManager().canRequestPackageInstalls();
        }
        JSObject o = new JSObject();
        o.put("allowed", allowed);
        call.resolve(o);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                i.setData(Uri.parse("package:" + getContext().getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    @PluginMethod
    public void fetchUrlText(final PluginCall call) {
        final String urlStr = call.getString("url", "");
        pool.execute(() -> {
            java.net.HttpURLConnection conn = null;
            try {
                if (!isTrustedUpdateUrl(urlStr)) {
                    call.reject("Untrusted update URL");
                    return;
                }
                String curUrl = urlStr;
                for (int hop = 0; hop < 6; hop++) {
                    conn = (java.net.HttpURLConnection) new java.net.URL(curUrl).openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(20000);
                    conn.setRequestProperty("User-Agent", "StreamVault-Updater");
                    conn.setRequestProperty("Accept", "application/json, text/plain, */*");
                    int code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || !isTrustedUpdateUrl(loc)) {
                            call.reject("Redirected to untrusted host");
                            return;
                        }
                        curUrl = loc;
                        continue;
                    }
                    if (code != 200) {
                        call.reject("HTTP " + code);
                        return;
                    }
                    try (InputStream in = conn.getInputStream(); java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream()) {
                        byte[] buf = new byte[16384];
                        int n;
                        int total = 0;
                        while ((n = in.read(buf)) > 0) {
                            total += n;
                            if (total > 2 * 1024 * 1024) throw new Exception("Manifest too large");
                            bos.write(buf, 0, n);
                        }
                        JSObject o = new JSObject();
                        o.put("text", bos.toString("UTF-8"));
                        call.resolve(o);
                        return;
                    }
                }
                call.reject("Too many redirects");
            } catch (Exception e) {
                call.reject(message(e));
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void downloadAndVerifyUpdate(final PluginCall call) {
        final String urlStr = call.getString("url", "");
        final String rawName = call.getString("filename", "StreamVault-Android.apk");
        final String expectedSha = call.getString("expectedSha256", "").toLowerCase(Locale.US).trim();
        final long expectedSize = call.getData().optLong("expectedSize", 0L);
        final String expectedPkg = call.getString("expectedPackageId", getContext().getPackageName());
        final long expectedVc = call.getData().optLong("expectedVersionCode", 0L);
        final String expectedCert = call.getString("expectedCertSha256", "").toLowerCase(Locale.US).trim();

        pool.execute(() -> {
            File partFile = null;
            File finalFile = null;
            try {
                if (!isTrustedUpdateUrl(urlStr)) {
                    throw new Exception("Untrusted update download URL");
                }
                if (expectedSha.length() != 64) {
                    throw new Exception("Missing valid SHA-256 checksum");
                }
                String safeName = rawName.replaceAll("[^A-Za-z0-9._-]+", "-");
                if (!safeName.toLowerCase(Locale.US).endsWith(".apk")) safeName = safeName + ".apk";
                File baseDir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (baseDir == null) baseDir = getContext().getFilesDir();
                File updateDir = new File(baseDir, "updates");
                if (!updateDir.exists()) updateDir.mkdirs();

                finalFile = new File(updateDir, safeName);
                partFile = new File(updateDir, safeName + ".part");
                if (finalFile.exists()) finalFile.delete();

                downloadFileWithResume(urlStr, partFile, expectedSize);

                if (expectedSize > 0 && partFile.length() != expectedSize) {
                    partFile.delete();
                    throw new Exception("Downloaded APK size mismatch (" + partFile.length() + " vs " + expectedSize + ")");
                }

                notifyUpdateProgress("VERIFYING", 100, partFile.length(), partFile.length());
                String actualSha = sha256File(partFile);
                if (!actualSha.equalsIgnoreCase(expectedSha)) {
                    partFile.delete();
                    throw new Exception("SHA-256 verification failed. Corrupt APK deleted.");
                }

                if (!partFile.renameTo(finalFile)) {
                    throw new Exception("Failed to stage verified APK");
                }

                // Verify APK package ID, versionCode, and signing certificate compatibility
                android.content.pm.PackageManager pm = getContext().getPackageManager();
                int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                        ? android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES
                        : android.content.pm.PackageManager.GET_SIGNATURES;
                android.content.pm.PackageInfo archInfo = pm.getPackageArchiveInfo(finalFile.getAbsolutePath(), flags);
                if (archInfo == null) {
                    finalFile.delete();
                    throw new Exception("Downloaded file is not a valid Android APK");
                }
                if (!expectedPkg.equals(archInfo.packageName)) {
                    finalFile.delete();
                    throw new Exception("Package ID mismatch: " + archInfo.packageName);
                }
                android.content.pm.PackageInfo curInfo = pm.getPackageInfo(getContext().getPackageName(), flags);
                long curVc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? curInfo.getLongVersionCode() : curInfo.versionCode;
                long newVc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? archInfo.getLongVersionCode() : archInfo.versionCode;
                if (newVc < curVc || (expectedVc > 0 && newVc < expectedVc)) {
                    finalFile.delete();
                    throw new Exception("APK downgrade blocked (new=" + newVc + ", installed=" + curVc + ")");
                }
                String installedCert = extractPackageCertSha256(curInfo);
                String newCert = extractPackageCertSha256(archInfo);
                if (!installedCert.isEmpty() && !newCert.isEmpty() && !installedCert.equalsIgnoreCase(newCert)) {
                    finalFile.delete();
                    throw new Exception("Signing certificate mismatch with installed APK");
                }
                if (!expectedCert.isEmpty() && !newCert.isEmpty() && !expectedCert.equalsIgnoreCase(newCert)) {
                    finalFile.delete();
                    throw new Exception("Signing certificate does not match release manifest");
                }

                JSObject o = new JSObject();
                o.put("path", finalFile.getAbsolutePath());
                o.put("sha256", actualSha);
                o.put("size", finalFile.length());
                o.put("versionCode", newVc);
                call.resolve(o);
            } catch (Exception e) {
                if (partFile != null && partFile.exists()) partFile.delete();
                call.reject(message(e));
            }
        });
    }

    @PluginMethod
    public void launchApkInstaller(PluginCall call) {
        try {
            String path = call.getString("path", "");
            File apk = new File(path);
            if (!apk.isFile()) {
                call.reject("Verified APK file not found");
                return;
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.setClipData(android.content.ClipData.newRawUri("apk", uri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject(message(e));
        }
    }

    private void notifyUpdateProgress(String status, int percent, long downloaded, long total) {
        JSObject ev = new JSObject();
        ev.put("status", status);
        ev.put("percent", percent);
        ev.put("downloaded", downloaded);
        ev.put("total", total);
        notifyListeners("updateProgress", ev);
    }

    private static boolean isTrustedUpdateUrl(String raw) {
        try {
            java.net.URL u = new java.net.URL(raw);
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            String host = u.getHost().toLowerCase(Locale.US);
            return host.equals("github.com")
                    || host.equals("api.github.com")
                    || host.equals("objects.githubusercontent.com")
                    || host.equals("release-assets.githubusercontent.com")
                    || host.endsWith(".githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    private void downloadFileWithResume(String urlStr, File partFile, long expectedSize) throws Exception {
        int maxAttempts = 3;
        Exception lastErr = null;
        for (int attempt = 1; attempt <= maxAttempts; attempt++) {
            java.net.HttpURLConnection conn = null;
            try {
                long existing = partFile.isFile() ? partFile.length() : 0L;
                if (expectedSize > 0 && existing > expectedSize) {
                    partFile.delete();
                    existing = 0L;
                }
                conn = (java.net.HttpURLConnection) new java.net.URL(urlStr).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                if (existing > 0) conn.setRequestProperty("Range", "bytes=" + existing + "-");
                int code = conn.getResponseCode();
                if (code == 416) {
                    partFile.delete();
                    continue;
                }
                if (code != 200 && code != 206) {
                    throw new Exception("HTTP " + code);
                }
                if (!isTrustedUpdateUrl(conn.getURL().toString())) {
                    throw new Exception("Redirected to untrusted host");
                }
                boolean append = (code == 206 && existing > 0);
                if (!append && existing > 0) {
                    partFile.delete();
                    existing = 0L;
                }
                long contentLen = conn.getContentLengthLong();
                long total = contentLen > 0 ? (existing + contentLen) : expectedSize;
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(partFile, append)) {
                    byte[] buf = new byte[65536];
                    int n;
                    long downloaded = existing;
                    long lastEmit = 0L;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        downloaded += n;
                        long now = android.os.SystemClock.elapsedRealtime();
                        if (now - lastEmit >= 200) {
                            lastEmit = now;
                            int pct = total > 0 ? (int) Math.min(99, Math.round(downloaded * 100.0 / total)) : 0;
                            notifyUpdateProgress("DOWNLOADING", pct, downloaded, total);
                        }
                    }
                    out.flush();
                }
                return;
            } catch (Exception e) {
                lastErr = e;
                if (attempt < maxAttempts) {
                    try { Thread.sleep(1000L * attempt); } catch (InterruptedException ignored) {}
                }
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        throw lastErr != null ? lastErr : new Exception("Download failed");
    }

    private static String sha256File(File f) throws Exception {
        java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        byte[] digest = md.digest();
        StringBuilder sb = new StringBuilder(64);
        for (byte b : digest) sb.append(String.format(Locale.US, "%02x", b & 0xFF));
        return sb.toString();
    }

    private static String extractPackageCertSha256(android.content.pm.PackageInfo pi) {
        try {
            android.content.pm.Signature[] sigs = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && pi.signingInfo != null) {
                sigs = pi.signingInfo.getApkContentsSigners();
            } else {
                sigs = pi.signatures;
            }
            if (sigs == null || sigs.length == 0) return "";
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(sigs[0].toByteArray());
            StringBuilder sb = new StringBuilder(64);
            for (byte b : digest) sb.append(String.format(Locale.US, "%02x", b & 0xFF));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    @PluginMethod
    public void getStorageStatus(PluginCall call) {
        android.content.SharedPreferences p = getContext()
                .getSharedPreferences(DownloadForegroundService.PREFS_NAME, android.content.Context.MODE_PRIVATE);
        String mode = getStorageMode(getContext());
        String sub = getSaveSubdir(getContext());
        String safUri = getSafTreeUri(getContext());
        boolean accessible = !"saf".equals(mode) || isSafUriAccessible(getContext(), safUri);
        String display = "saf".equals(mode)
                ? p.getString("saf_display", "Custom Android Folder")
                : (sub.isEmpty() ? "Downloads (root)" : ("Downloads/" + sub));
        long free = 0L;
        try { free = new StatFs(downloadDir().getAbsolutePath()).getAvailableBytes(); } catch (Exception ignored) {}
        JSObject o = new JSObject();
        o.put("mode", mode);
        o.put("subdir", sub);
        o.put("safUri", safUri);
        o.put("display", display);
        o.put("accessible", accessible);
        o.put("freeBytes", free);
        call.resolve(o);
    }

    @PluginMethod
    public void testStorageAccess(PluginCall call) {
        String mode = getStorageMode(getContext());
        if (!"saf".equals(mode)) {
            JSObject o = new JSObject();
            o.put("ok", true);
            o.put("message", "MediaStore Public Downloads is ready and writable.");
            call.resolve(o);
            return;
        }
        String safUri = getSafTreeUri(getContext());
        if (!isSafUriAccessible(getContext(), safUri)) {
            JSObject o = new JSObject();
            o.put("ok", false);
            o.put("message", "Folder access was revoked or unavailable. Tap Restore Access or Browse Folders.");
            call.resolve(o);
            return;
        }
        try {
            androidx.documentfile.provider.DocumentFile dir = androidx.documentfile.provider.DocumentFile.fromTreeUri(getContext(), Uri.parse(safUri));
            androidx.documentfile.provider.DocumentFile probe = dir != null ? dir.createFile("text/plain", ".streamvault_probe") : null;
            if (probe != null) {
                probe.delete();
                JSObject o = new JSObject();
                o.put("ok", true);
                o.put("message", "Write access verified on custom Android folder.");
                call.resolve(o);
                return;
            }
        } catch (Exception e) {
            JSObject o = new JSObject();
            o.put("ok", false);
            o.put("message", "Write check failed: " + message(e));
            call.resolve(o);
            return;
        }
        JSObject o = new JSObject();
        o.put("ok", false);
        o.put("message", "Could not create probe file in selected folder.");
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
