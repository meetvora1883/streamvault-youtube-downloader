package com.streamvault.app;

import android.accounts.AccountManager;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Auto-capturing Google Sign-In WebView for YouTube with a 1.5s periodic SPA cookie watcher
 * and a high-contrast bottom status/save bar.
 */
public class YouTubeLoginActivity extends Activity {
    public static final String EXTRA_SUCCESS = "cookies_saved";
    public static final String EXTRA_ACCOUNT_EMAIL = "account_email";
    private static final int REQ_PICK_ACCOUNT = 9001;
    private static final String LOGIN_URL =
            "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fm.youtube.com%2F";

    private WebView webView;
    private ProgressBar progressBar;
    private TextView subtitleView;
    private TextView bottomStatusView;
    private String selectedEmail = "";
    private final Handler watcherHandler = new Handler(Looper.getMainLooper());
    private boolean finishedSaving = false;

    private final Runnable cookieWatcher = new Runnable() {
        @Override
        public void run() {
            if (finishedSaving) return;
            int count = countCapturedCookies();
            boolean authReady = hasAuthenticatedYouTubeCookies();
            if (authReady) {
                if (bottomStatusView != null) {
                    bottomStatusView.setText("Cookies captured: " + count + " (SID/SAPISID ready)! Saving…");
                    bottomStatusView.setTextColor(Color.parseColor("#3DDC97"));
                }
                saveCookiesAndFinish(false);
                return;
            }
            if (bottomStatusView != null) {
                bottomStatusView.setText("Cookies captured: " + count + " • Waiting for SID + SAPISID");
            }
            watcherHandler.postDelayed(this, 1500);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#070A10"));

        // Top Header
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(24, 18, 20, 18);
        topBar.setBackgroundColor(Color.parseColor("#0E131C"));

        LinearLayout titleBox = new LinearLayout(this);
        titleBox.setOrientation(LinearLayout.VERTICAL);

        TextView title = new TextView(this);
        title.setText("Sign in to YouTube");
        title.setTextColor(Color.WHITE);
        title.setTextSize(16f);
        titleBox.addView(title);

        subtitleView = new TextView(this);
        subtitleView.setText("Sign in once — session cookies save automatically");
        subtitleView.setTextColor(Color.parseColor("#9AA6BA"));
        subtitleView.setTextSize(11.5f);
        titleBox.addView(subtitleView);

        topBar.addView(titleBox, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button emailBtn = new Button(this);
        emailBtn.setText("Email");
        emailBtn.setOnClickListener(v -> {
            try {
                Intent pickIntent = AccountManager.newChooseAccountIntent(
                        null, null, new String[]{"com.google"}, null, null, null, null);
                startActivityForResult(pickIntent, REQ_PICK_ACCOUNT);
            } catch (Exception ignored) {}
        });
        topBar.addView(emailBtn);

        Button cancelBtn = new Button(this);
        cancelBtn.setText("Cancel");
        cancelBtn.setOnClickListener(v -> {
            setResult(RESULT_CANCELED);
            finish();
        });
        topBar.addView(cancelBtn);

        root.addView(topBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setVisibility(View.GONE);
        root.addView(progressBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 8));

        // WebView
        webView = new WebView(this);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setUserAgentString("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progressBar.setProgress(newProgress);
                progressBar.setVisibility(newProgress < 100 ? View.VISIBLE : View.GONE);
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                progressBar.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progressBar.setVisibility(View.GONE);
                if (!finishedSaving && url != null && url.contains("youtube.com") && hasAuthenticatedYouTubeCookies()) {
                    if (bottomStatusView != null) {
                        bottomStatusView.setText("Account detected! Saving cookies…");
                        bottomStatusView.setTextColor(Color.parseColor("#3DDC97"));
                    }
                    saveCookiesAndFinish(false);
                }
            }
        });

        root.addView(webView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // Prominent Bottom Status & Manual Save Bar
        LinearLayout bottomBar = new LinearLayout(this);
        bottomBar.setOrientation(LinearLayout.HORIZONTAL);
        bottomBar.setGravity(Gravity.CENTER_VERTICAL);
        bottomBar.setPadding(24, 16, 20, 20);
        bottomBar.setBackgroundColor(Color.parseColor("#0E131C"));

        bottomStatusView = new TextView(this);
        bottomStatusView.setText("Waiting for Google sign-in…");
        bottomStatusView.setTextColor(Color.parseColor("#E8EDF5"));
        bottomStatusView.setTextSize(12.5f);
        bottomBar.addView(bottomStatusView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button saveBtn = new Button(this);
        saveBtn.setText("Save Cookies");
        saveBtn.setBackgroundColor(Color.parseColor("#3DD9EB"));
        saveBtn.setTextColor(Color.parseColor("#04121A"));
        saveBtn.setOnClickListener(v -> saveCookiesAndFinish(true));
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sp.setMarginStart(12);
        bottomBar.addView(saveBtn, sp);

        root.addView(bottomBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        setContentView(root);
        watcherHandler.postDelayed(cookieWatcher, 1500);

        String preEmail = getIntent() != null ? getIntent().getStringExtra(EXTRA_ACCOUNT_EMAIL) : null;
        if (preEmail != null && !preEmail.trim().isEmpty()) {
            loadLoginForEmail(preEmail.trim());
        } else {
            try {
                Intent pickIntent = AccountManager.newChooseAccountIntent(
                        null, null, new String[]{"com.google"}, null, null, null, null);
                startActivityForResult(pickIntent, REQ_PICK_ACCOUNT);
            } catch (Exception e) {
                webView.loadUrl(LOGIN_URL);
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK_ACCOUNT) {
            String acct = (resultCode == RESULT_OK && data != null)
                    ? data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME)
                    : null;
            if (acct != null && !acct.trim().isEmpty()) {
                loadLoginForEmail(acct.trim());
            } else {
                webView.loadUrl(LOGIN_URL);
            }
        }
    }

    private void loadLoginForEmail(String email) {
        selectedEmail = email;
        SharedPreferences prefs = getSharedPreferences(DownloadForegroundService.PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putString("selected_google_email", email).apply();
        if (subtitleView != null) {
            subtitleView.setText("Signing in as " + email);
        }
        try {
            String url = "https://accounts.google.com/ServiceLogin?service=youtube&Email="
                    + URLEncoder.encode(email, "UTF-8")
                    + "&continue=https%3A%2F%2Fm.youtube.com%2F";
            webView.loadUrl(url);
        } catch (Exception e) {
            webView.loadUrl(LOGIN_URL);
        }
    }

    private int countCapturedCookies() {
        CookieManager cm = CookieManager.getInstance();
        cm.flush();
        Map<String, String> merged = new LinkedHashMap<>();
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
                if (eq > 0) merged.put(pair.substring(0, eq).trim(), pair.substring(eq + 1).trim());
            }
        }
        return merged.size();
    }

    private boolean hasAuthenticatedYouTubeCookies() {
        CookieManager cm = CookieManager.getInstance();
        cm.flush();
        String c1 = cm.getCookie("https://www.youtube.com");
        String c2 = cm.getCookie("https://m.youtube.com");
        String c3 = cm.getCookie("https://youtube.com");
        String combined = (c1 != null ? c1 : "") + ";" + (c2 != null ? c2 : "") + ";" + (c3 != null ? c3 : "");
        boolean hasSid = combined.contains("SID=")
                || combined.contains("__Secure-1PSID=")
                || combined.contains("__Secure-3PSID=");
        boolean hasAuth = combined.contains("SAPISID=")
                || combined.contains("__Secure-1PAPISID=")
                || combined.contains("__Secure-3PAPISID=");
        return hasSid && hasAuth;
    }

    private void saveCookiesAndFinish(boolean manual) {
        if (finishedSaving) return;
        CookieManager cm = CookieManager.getInstance();
        cm.flush();
        Map<String, String> merged = new LinkedHashMap<>();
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

        if (!manual && merged.isEmpty()) return;
        finishedSaving = true;
        watcherHandler.removeCallbacks(cookieWatcher);

        StringBuilder netscape = new StringBuilder("# Netscape HTTP Cookie File\n");
        long exp = (System.currentTimeMillis() / 1000L) + 31536000L;
        for (Map.Entry<String, String> e : merged.entrySet()) {
            netscape.append(".youtube.com\tTRUE\t/\tTRUE\t")
                    .append(exp).append("\t")
                    .append(e.getKey()).append("\t")
                    .append(e.getValue()).append("\n");
            netscape.append("www.youtube.com\tFALSE\t/\tTRUE\t")
                    .append(exp).append("\t")
                    .append(e.getKey()).append("\t")
                    .append(e.getValue()).append("\n");
        }

        try {
            File out = new File(getFilesDir(), "cookies.txt");
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write(netscape.toString().getBytes(StandardCharsets.UTF_8));
            }
            Intent res = new Intent();
            res.putExtra(EXTRA_SUCCESS, !merged.isEmpty());
            res.putExtra(EXTRA_ACCOUNT_EMAIL, selectedEmail != null ? selectedEmail : "");
            setResult(RESULT_OK, res);
        } catch (Exception e) {
            setResult(RESULT_CANCELED);
        }
        finish();
    }

    @Override
    protected void onDestroy() {
        watcherHandler.removeCallbacks(cookieWatcher);
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
