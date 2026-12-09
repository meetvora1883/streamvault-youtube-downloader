package com.streamvault.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.system.Os;
import android.util.Base64;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Port of YTDLnis's on-device BotGuard PO Token minting engine:
 * - Extracts yt_dlp_plugins/ytdlnispot/yt_dlp_plugins/extractor/getpot_ytdlnis.py to app filesDir.
 * - Runs a loopback HTTP server on 127.0.0.1:<ephemeralPort> (POST /get_pot) protected by SV_POT_KEY.
 * - Publishes YTDLNIS_POT_PORT and YTDLNIS_POT_KEY via Os.setenv so yt-dlp child processes inherit them.
 * - Mints fresh GVS, Player, and Subs PO Tokens off-screen via po_token.html + BotGuard VM.
 */
public final class PoTokenGenerator {
    private static final String TAG = "PoTokenGenerator";
    private static final String GOOGLE_API_KEY = "AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw";
    private static final String REQUEST_KEY = "O43z0dpjhgX20SCx4KAo";
    private static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    private static final String JS_INTERFACE = "PoTokenWebView";
    private static final int MAX_LINE = 8 * 1024;
    private static final int MAX_BODY = 64 * 1024;
    private static final long INIT_TIMEOUT_SEC = 15;
    private static final long MINT_TIMEOUT_SEC = 10;

    private static final String POT_KEY = UUID.randomUUID().toString().replace("-", "");
    private static final ExecutorService HTTP_POOL = Executors.newCachedThreadPool();
    private static final ExecutorService BG_POOL = Executors.newCachedThreadPool();
    private static final Object SESSION_LOCK = new Object();

    private static volatile ServerSocket serverSocket;
    private static volatile int serverPort = -1;
    private static volatile String pluginDirPath = "";
    private static volatile Context appContext;
    private static BotGuardSession currentSession;

    private PoTokenGenerator() {}

    public static synchronized void start(Context ctx) {
        if (ctx != null) appContext = ctx.getApplicationContext();
        if (appContext == null) return;
        ensurePluginExtracted(appContext);
        if (serverSocket != null && !serverSocket.isClosed()) return;
        try {
            ServerSocket ss = new ServerSocket(0, 50, InetAddress.getByAddress(new byte[] { 127, 0, 0, 1 }));
            serverSocket = ss;
            serverPort = ss.getLocalPort();
            try {
                Os.setenv("YTDLNIS_POT_PORT", String.valueOf(serverPort), true);
                Os.setenv("YTDLNIS_POT_KEY", POT_KEY, true);
            } catch (Throwable t) {
                Log.w(TAG, "Os.setenv failed", t);
            }
            Thread t = new Thread(() -> {
                while (!ss.isClosed()) {
                    try {
                        Socket client = ss.accept();
                        HTTP_POOL.execute(() -> handleClient(client));
                    } catch (IOException e) {
                        break;
                    }
                }
            }, "StreamVault-PoTokenServer");
            t.setDaemon(true);
            t.start();
            DownloadForegroundService.logDevEvent(appContext, "potoken", android.os.SystemClock.elapsedRealtime(),
                    "timing", "POT_SERVER_READY", "Loopback PO Token server listening on 127.0.0.1:" + serverPort);
        } catch (IOException e) {
            Log.e(TAG, "Failed to start loopback PO Token server", e);
        }
    }

    public static synchronized String getPluginDir(Context ctx) {
        if (pluginDirPath != null && !pluginDirPath.isEmpty() && new File(pluginDirPath).isDirectory()) {
            return pluginDirPath;
        }
        return ensurePluginExtracted(ctx != null ? ctx.getApplicationContext() : appContext);
    }

    public static boolean isRunning() {
        return serverSocket != null && !serverSocket.isClosed() && serverPort > 0;
    }

    public static int getPort() {
        return serverPort;
    }

    private static String ensurePluginExtracted(Context ctx) {
        if (ctx == null) return "";
        try {
            File base = new File(ctx.getFilesDir(), "yt_dlp_plugins/ytdlnispot");
            File target = new File(base, "yt_dlp_plugins/extractor/getpot_ytdlnis.py");
            File parent = target.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            try (InputStream in = ctx.getAssets().open("yt_dlp_plugins/ytdlnispot/yt_dlp_plugins/extractor/getpot_ytdlnis.py");
                 FileOutputStream out = new FileOutputStream(target)) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            pluginDirPath = base.getAbsolutePath();
            return pluginDirPath;
        } catch (Throwable e) {
            Log.w(TAG, "Plugin extraction failed", e);
            return "";
        }
    }

    private static void handleClient(Socket client) {
        try (Socket s = client) {
            s.setSoTimeout(15000);
            int status = 200;
            JSONObject respBody;
            try {
                respBody = processRequest(s.getInputStream());
            } catch (HttpException he) {
                status = he.status;
                respBody = new JSONObject().put("error", he.getMessage());
            } catch (Exception e) {
                status = 500;
                respBody = new JSONObject().put("error", e.getMessage() != null ? e.getMessage() : "Minting error");
            }
            byte[] bytes = respBody.toString().getBytes(StandardCharsets.UTF_8);
            String head = "HTTP/1.1 " + status + (status == 200 ? " OK" : " Error") + "\r\n"
                    + "Content-Type: application/json\r\n"
                    + "Content-Length: " + bytes.length + "\r\n"
                    + "Connection: close\r\n\r\n";
            OutputStream out = s.getOutputStream();
            out.write(head.getBytes(StandardCharsets.UTF_8));
            out.write(bytes);
            out.flush();
        } catch (Exception ignored) {}
    }

    private static JSONObject processRequest(InputStream in) throws Exception {
        String reqLine = readHttpLine(in);
        if (!reqLine.startsWith("POST /get_pot ")) {
            throw new HttpException(404, "Not found");
        }
        int contentLength = -1;
        while (true) {
            String line = readHttpLine(in);
            if (line.isEmpty()) break;
            int idx = line.indexOf(':');
            if (idx > 0) {
                String k = line.substring(0, idx).trim().toLowerCase(Locale.US);
                if ("content-length".equals(k)) {
                    contentLength = Integer.parseInt(line.substring(idx + 1).trim());
                }
            }
        }
        if (contentLength <= 0 || contentLength > MAX_BODY) {
            throw new HttpException(400, "Invalid Content-Length");
        }
        byte[] raw = new byte[contentLength];
        new DataInputStream(in).readFully(raw);
        JSONObject req = new JSONObject(new String(raw, StandardCharsets.UTF_8));
        String givenKey = req.optString("key", "");
        if (!MessageDigest.isEqual(givenKey.getBytes(StandardCharsets.UTF_8), POT_KEY.getBytes(StandardCharsets.UTF_8))) {
            throw new HttpException(403, "Invalid key");
        }
        String contentBinding = req.optString("content_binding", "");
        if (contentBinding.trim().isEmpty()) {
            throw new HttpException(400, "Missing content_binding");
        }

        MintedToken minted;
        try {
            minted = mint(appContext, contentBinding);
            DownloadForegroundService.logDevEvent(appContext, "potoken", android.os.SystemClock.elapsedRealtime(),
                    "timing", "POT_MINT_OK", "Minted PO Token (" + minted.poToken.length() + " chars)");
        } catch (Exception e) {
            DownloadForegroundService.logDevEvent(appContext, "potoken", android.os.SystemClock.elapsedRealtime(),
                    "error", "POT_MINT_ERR", e.getMessage() != null ? e.getMessage() : "PO Token mint failed");
            throw e;
        }
        JSONObject out = new JSONObject();
        out.put("po_token", minted.poToken);
        out.put("expires_at", minted.expiresAtEpochSec);
        return out;
    }

    private static String readHttpLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        while (bos.size() < MAX_LINE) {
            int b = in.read();
            if (b == -1) break;
            if (b == '\n') {
                byte[] arr = bos.toByteArray();
                int len = arr.length;
                if (len > 0 && arr[len - 1] == '\r') len--;
                return new String(arr, 0, len, StandardCharsets.UTF_8);
            }
            bos.write(b);
        }
        return bos.toString("UTF-8");
    }

    private static MintedToken mint(Context ctx, String identifier) throws Exception {
        if (ctx == null) throw new IllegalStateException("Application context unavailable");
        SessionFetch sf = getSession(ctx, null);
        try {
            String token = sf.session.generatePoToken(identifier);
            return new MintedToken(token, sf.session.expiresAtEpochSec);
        } catch (Exception e) {
            if (sf.isNew) throw e;
            SessionFetch fresh = getSession(ctx, sf.session);
            String token = fresh.session.generatePoToken(identifier);
            return new MintedToken(token, fresh.session.expiresAtEpochSec);
        }
    }

    private static SessionFetch getSession(Context ctx, BotGuardSession broken) throws Exception {
        synchronized (SESSION_LOCK) {
            if (currentSession != null && currentSession != broken && !currentSession.isExpired()) {
                return new SessionFetch(currentSession, false);
            }
            if (currentSession != null) {
                BotGuardSession old = currentSession;
                currentSession = null;
                new Handler(Looper.getMainLooper()).post(old::close);
            }
            BotGuardSession fresh = BotGuardSession.create(ctx);
            currentSession = fresh;
            return new SessionFetch(fresh, true);
        }
    }

    private static final class SessionFetch {
        final BotGuardSession session;
        final boolean isNew;
        SessionFetch(BotGuardSession s, boolean n) { session = s; isNew = n; }
    }

    private static final class MintedToken {
        final String poToken;
        final long expiresAtEpochSec;
        MintedToken(String t, long e) { poToken = t; expiresAtEpochSec = e; }
    }

    private static final class HttpException extends Exception {
        final int status;
        HttpException(int status, String msg) { super(msg); this.status = status; }
    }

    private static final class BotGuardSession {
        private final Context ctx;
        private WebView webView;
        private final CompletableFuture<BotGuardSession> readyFuture = new CompletableFuture<>();
        private final Map<Long, CompletableFuture<String>> pending = new ConcurrentHashMap<>();
        private final AtomicLong nextId = new AtomicLong(0);
        private final AtomicBoolean closed = new AtomicBoolean(false);
        private volatile long expiresAtEpochSec = 0L;

        private BotGuardSession(Context ctx) {
            this.ctx = ctx;
        }

        static BotGuardSession create(Context ctx) throws Exception {
            BotGuardSession s = new BotGuardSession(ctx);
            Handler main = new Handler(Looper.getMainLooper());
            main.post(() -> s.initOnMain());
            return s.readyFuture.get(INIT_TIMEOUT_SEC, TimeUnit.SECONDS);
        }

        private void initOnMain() {
            try {
                webView = new WebView(ctx);
                WebSettings ws = webView.getSettings();
                ws.setJavaScriptEnabled(true);
                ws.setDomStorageEnabled(true);
                ws.setUserAgentString(USER_AGENT);
                ws.setBlockNetworkLoads(false);
                webView.addJavascriptInterface(this, JS_INTERFACE);
                webView.setWebChromeClient(new WebChromeClient() {
                    @Override
                    public boolean onConsoleMessage(ConsoleMessage m) {
                        if (m != null && m.message() != null && m.message().contains("Uncaught")) {
                            failInit(new IllegalStateException(m.message()));
                        }
                        return super.onConsoleMessage(m);
                    }
                });
                String html = readAssetText(ctx, "po_token.html");
                String injected = html.replaceFirst("</script>", "\n" + JS_INTERFACE + ".downloadAndRunBotguard()</script>");
                webView.loadDataWithBaseURL("https://www.youtube.com", injected, "text/html", "utf-8", null);
            } catch (Throwable t) {
                failInit(t);
            }
        }

        @JavascriptInterface
        public void downloadAndRunBotguard() {
            BG_POOL.execute(() -> {
                try {
                    JSONArray payload = new JSONArray().put(REQUEST_KEY);
                    String resp = postBotguard("https://www.youtube.com/api/jnn/v1/Create", payload.toString());
                    String challengeJson = parseChallengeData(resp);
                    new Handler(Looper.getMainLooper()).post(() -> {
                        if (closed.get() || webView == null) return;
                        String js = "try{data=" + challengeJson + ";runBotGuard(data).then(function(r){this.webPoSignalOutput=r.webPoSignalOutput;"
                                + JS_INTERFACE + ".onRunBotguardResult(r.botguardResponse);},function(e){"
                                + JS_INTERFACE + ".onJsInitializationError(String(e));});}catch(e){"
                                + JS_INTERFACE + ".onJsInitializationError(String(e));}";
                        webView.evaluateJavascript(js, null);
                    });
                } catch (Throwable t) {
                    failInit(t);
                }
            });
        }

        @JavascriptInterface
        public void onJsInitializationError(String error) {
            failInit(new IllegalStateException("BotGuard JS error: " + error));
        }

        @JavascriptInterface
        public void onRunBotguardResult(String botguardResponse) {
            BG_POOL.execute(() -> {
                try {
                    JSONArray payload = new JSONArray().put(REQUEST_KEY).put(botguardResponse);
                    String resp = postBotguard("https://www.youtube.com/api/jnn/v1/GenerateIT", payload.toString());
                    JSONArray arr = new JSONArray(resp);
                    String integrityB64 = arr.getString(0);
                    long durationSec = arr.getLong(1);
                    String integrityU8 = toUint8ArrayJs(decodeUrlSafeBase64(integrityB64));
                    expiresAtEpochSec = (System.currentTimeMillis() / 1000L) + Math.max(60L, durationSec - 600L);
                    new Handler(Looper.getMainLooper()).post(() -> {
                        if (closed.get() || webView == null) return;
                        webView.evaluateJavascript("this.integrityToken=" + integrityU8, v -> readyFuture.complete(this));
                    });
                } catch (Throwable t) {
                    failInit(t);
                }
            });
        }

        String generatePoToken(String identifier) throws Exception {
            long reqId = nextId.incrementAndGet();
            CompletableFuture<String> fut = new CompletableFuture<>();
            pending.put(reqId, fut);
            String u8Ident = toUint8ArrayJs(identifier.getBytes(StandardCharsets.UTF_8));
            new Handler(Looper.getMainLooper()).post(() -> {
                if (closed.get() || webView == null) {
                    CompletableFuture<String> f = pending.remove(reqId);
                    if (f != null) f.completeExceptionally(new IllegalStateException("PoTokenWebView closed"));
                    return;
                }
                String js = "try{var requestId=" + reqId + ";var u8Identifier=" + u8Ident
                        + ";var poTokenU8=obtainPoToken(webPoSignalOutput,integrityToken,u8Identifier);"
                        + "var poTokenU8String='';for(var i=0;i<poTokenU8.length;i++){if(i!==0)poTokenU8String+=',';poTokenU8String+=poTokenU8[i];}"
                        + JS_INTERFACE + ".onObtainPoTokenResult(requestId,poTokenU8String);"
                        + "}catch(e){" + JS_INTERFACE + ".onObtainPoTokenError(" + reqId + ",String(e));}";
                webView.evaluateJavascript(js, null);
            });
            try {
                return fut.get(MINT_TIMEOUT_SEC, TimeUnit.SECONDS);
            } finally {
                pending.remove(reqId);
            }
        }

        @JavascriptInterface
        public void onObtainPoTokenError(long requestId, String error) {
            CompletableFuture<String> f = pending.remove(requestId);
            if (f != null) f.completeExceptionally(new IllegalStateException(error));
        }

        @JavascriptInterface
        public void onObtainPoTokenResult(long requestId, String poTokenU8) {
            CompletableFuture<String> f = pending.remove(requestId);
            if (f == null) return;
            try {
                String[] parts = poTokenU8.split(",");
                byte[] bytes = new byte[parts.length];
                for (int i = 0; i < parts.length; i++) {
                    bytes[i] = (byte) Integer.parseInt(parts[i].trim());
                }
                String b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                        .replace('+', '-')
                        .replace('/', '_');
                f.complete(b64);
            } catch (Throwable t) {
                f.completeExceptionally(t);
            }
        }

        boolean isExpired() {
            return expiresAtEpochSec > 0 && (System.currentTimeMillis() / 1000L) >= expiresAtEpochSec;
        }

        private void failInit(Throwable t) {
            if (appContext != null) {
                DownloadForegroundService.logDevEvent(appContext, "potoken", android.os.SystemClock.elapsedRealtime(),
                        "error", "POT_INIT_ERR", t != null && t.getMessage() != null ? t.getMessage() : "BotGuard init failed");
            }
            readyFuture.completeExceptionally(t);
            new Handler(Looper.getMainLooper()).post(this::close);
        }

        void close() {
            if (!closed.compareAndSet(false, true)) return;
            for (Long k : pending.keySet()) {
                CompletableFuture<String> f = pending.remove(k);
                if (f != null) f.completeExceptionally(new IllegalStateException("PoTokenWebView closed"));
            }
            if (webView != null) {
                try {
                    webView.clearHistory();
                    webView.clearCache(true);
                    webView.loadUrl("about:blank");
                    webView.onPause();
                    webView.removeAllViews();
                    webView.destroy();
                } catch (Throwable ignored) {}
                webView = null;
            }
        }
    }

    private static String postBotguard(String urlStr, String jsonBody) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(10000);
        conn.setDoOutput(true);
        conn.setRequestProperty("User-Agent", USER_AGENT);
        conn.setRequestProperty("Accept", "application/json");
        conn.setRequestProperty("Content-Type", "application/json+protobuf");
        conn.setRequestProperty("x-goog-api-key", GOOGLE_API_KEY);
        conn.setRequestProperty("x-user-agent", "grpc-web-javascript/0.1");
        byte[] body = jsonBody.getBytes(StandardCharsets.UTF_8);
        try (OutputStream out = conn.getOutputStream()) {
            out.write(body);
        }
        int code = conn.getResponseCode();
        if (code != 200) throw new IOException("BotGuard HTTP " + code);
        try (InputStream in = conn.getInputStream(); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return bos.toString("UTF-8");
        } finally {
            conn.disconnect();
        }
    }

    private static String parseChallengeData(String raw) throws Exception {
        JSONArray scrambled = new JSONArray(raw);
        JSONArray cd;
        if (scrambled.length() > 1 && scrambled.get(1) instanceof String) {
            byte[] decoded = decodeUrlSafeBase64(scrambled.getString(1));
            for (int i = 0; i < decoded.length; i++) decoded[i] = (byte) (decoded[i] + 97);
            cd = new JSONArray(new String(decoded, StandardCharsets.UTF_8));
        } else {
            cd = scrambled.getJSONArray(0);
        }
        JSONObject interp = new JSONObject();
        interp.put("privateDoNotAccessOrElseSafeScriptWrappedValue", firstString(cd.optJSONArray(1)));
        interp.put("privateDoNotAccessOrElseTrustedResourceUrlWrappedValue", firstString(cd.optJSONArray(2)));

        JSONObject out = new JSONObject();
        out.put("messageId", cd.getString(0));
        out.put("interpreterJavascript", interp);
        out.put("interpreterHash", cd.getString(3));
        out.put("program", cd.getString(4));
        out.put("globalName", cd.getString(5));
        out.put("clientExperimentsStateBlob", cd.optString(7, ""));
        return out.toString();
    }

    private static Object firstString(JSONArray arr) {
        if (arr == null) return JSONObject.NULL;
        for (int i = 0; i < arr.length(); i++) {
            Object o = arr.opt(i);
            if (o instanceof String) return o;
        }
        return JSONObject.NULL;
    }

    private static byte[] decodeUrlSafeBase64(String b64) {
        String norm = b64.replace('-', '+').replace('_', '/');
        while (norm.length() % 4 != 0) norm += "=";
        return Base64.decode(norm, Base64.DEFAULT);
    }

    private static String toUint8ArrayJs(byte[] bytes) {
        StringBuilder sb = new StringBuilder("new Uint8Array([");
        for (int i = 0; i < bytes.length; i++) {
            if (i > 0) sb.append(',');
            sb.append(bytes[i] & 0xFF);
        }
        sb.append("])");
        return sb.toString();
    }

    private static String readAssetText(Context ctx, String path) throws IOException {
        try (InputStream in = ctx.getAssets().open(path); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return bos.toString("UTF-8");
        }
    }
}
