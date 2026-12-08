package com.streamvault.app;

import android.accounts.AccountManager;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Bundle;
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

import java.net.URLEncoder;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * User-controlled YouTube authentication WebView:
 * 1) User signs in manually (optional Account button prefills device Google email).
 * 2) User taps "Find YouTube Cookies" to validate YouTube-domain auth cookies (values never exposed).
 * 3) "Save YouTube Session" becomes enabled only after validation and encrypts via Android Keystore.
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
    private Button findCookiesBtn;
    private Button saveSessionBtn;
    private String selectedEmail = "";
    private Map<String, String> validatedCookies = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#070A10"));

        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(24, 18, 20, 18);
        topBar.setBackgroundColor(Color.parseColor("#0E131C"));

        LinearLayout titleBox = new LinearLayout(this);
        titleBox.setOrientation(LinearLayout.VERTICAL);

        TextView title = new TextView(this);
        title.setText("Connect YouTube");
        title.setTextColor(Color.WHITE);
        title.setTextSize(16f);
        titleBox.addView(title);

        subtitleView = new TextView(this);
        subtitleView.setText("Sign in manually, then tap Find YouTube Cookies");
        subtitleView.setTextColor(Color.parseColor("#9AA6BA"));
        subtitleView.setTextSize(11.5f);
        titleBox.addView(subtitleView);

        topBar.addView(titleBox, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button emailBtn = new Button(this);
        emailBtn.setText("Account");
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
                if (awaitingRobotsTxt && url != null && url.contains("robots.txt")) {
                    awaitingRobotsTxt = false;
                    performFinalCookieSave();
                }
            }
        });

        root.addView(webView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // Bottom validation & explicit save bar
        LinearLayout bottomWrap = new LinearLayout(this);
        bottomWrap.setOrientation(LinearLayout.VERTICAL);
        bottomWrap.setPadding(24, 14, 24, 18);
        bottomWrap.setBackgroundColor(Color.parseColor("#0E131C"));

        bottomStatusView = new TextView(this);
        bottomStatusView.setText("Step 1: Sign in above • Step 2: Tap Find YouTube Cookies");
        bottomStatusView.setTextColor(Color.parseColor("#E8EDF5"));
        bottomStatusView.setTextSize(12f);
        bottomStatusView.setPadding(0, 0, 0, 10);
        bottomWrap.addView(bottomStatusView);

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.END);

        findCookiesBtn = new Button(this);
        findCookiesBtn.setText("Find YouTube Cookies");
        findCookiesBtn.setOnClickListener(v -> inspectAndValidateCookies());
        btnRow.addView(findCookiesBtn, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        saveSessionBtn = new Button(this);
        saveSessionBtn.setText("Save YouTube Session");
        saveSessionBtn.setEnabled(false);
        saveSessionBtn.setAlpha(0.45f);
        saveSessionBtn.setBackgroundColor(Color.parseColor("#3DD9EB"));
        saveSessionBtn.setTextColor(Color.parseColor("#04121A"));
        saveSessionBtn.setOnClickListener(v -> saveValidatedSession());
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        sp.setMarginStart(12);
        btnRow.addView(saveSessionBtn, sp);

        bottomWrap.addView(btnRow);
        root.addView(bottomWrap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        setContentView(root);

        String preEmail = getIntent() != null ? getIntent().getStringExtra(EXTRA_ACCOUNT_EMAIL) : null;
        if (preEmail != null && !preEmail.trim().isEmpty()) {
            loadLoginForEmail(preEmail.trim());
        } else {
            webView.loadUrl(LOGIN_URL);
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
            }
        }
    }

    private void loadLoginForEmail(String email) {
        selectedEmail = email;
        SharedPreferences prefs = getSharedPreferences(DownloadForegroundService.PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putString("selected_google_email", email).apply();
        if (subtitleView != null) subtitleView.setText("Account: " + email);
        try {
            String url = "https://accounts.google.com/ServiceLogin?service=youtube&Email="
                    + URLEncoder.encode(email, "UTF-8")
                    + "&continue=https%3A%2F%2Fm.youtube.com%2F";
            webView.loadUrl(url);
        } catch (Exception e) {
            webView.loadUrl(LOGIN_URL);
        }
    }

    private void inspectAndValidateCookies() {
        CookieManager cm = CookieManager.getInstance();
        cm.flush();
        Map<String, String> ytCookies = new LinkedHashMap<>();
        String[] ytUrls = new String[]{"https://www.youtube.com", "https://m.youtube.com", "https://youtube.com"};
        for (String u : ytUrls) {
            String raw = cm.getCookie(u);
            if (raw == null || raw.isEmpty()) continue;
            for (String pair : raw.split(";")) {
                int eq = pair.indexOf('=');
                if (eq <= 0) continue;
                String k = pair.substring(0, eq).trim();
                String v = pair.substring(eq + 1).trim();
                if (!k.isEmpty() && !v.isEmpty()) ytCookies.put(k, v);
            }
        }
        boolean hasSid = ytCookies.containsKey("SID")
                || ytCookies.containsKey("__Secure-1PSID")
                || ytCookies.containsKey("__Secure-3PSID");
        boolean hasAuth = ytCookies.containsKey("SAPISID")
                || ytCookies.containsKey("__Secure-1PAPISID")
                || ytCookies.containsKey("__Secure-3PAPISID");

        if (hasSid && hasAuth) {
            validatedCookies = ytCookies;
            saveSessionBtn.setEnabled(true);
            saveSessionBtn.setAlpha(1.0f);
            bottomStatusView.setText("Validated: " + ytCookies.size() + " YouTube cookies ready (authenticated). Tap Save YouTube Session.");
            bottomStatusView.setTextColor(Color.parseColor("#3DDC97"));
        } else {
            validatedCookies = null;
            saveSessionBtn.setEnabled(false);
            saveSessionBtn.setAlpha(0.45f);
            bottomStatusView.setText("Not authenticated yet (" + ytCookies.size() + " cookies found, missing SID/SAPISID). Complete sign-in first.");
            bottomStatusView.setTextColor(Color.parseColor("#F59E0B"));
        }
    }

    private boolean awaitingRobotsTxt = false;

    private void saveValidatedSession() {
        if (validatedCookies == null || validatedCookies.isEmpty()) return;
        if (webView != null) {
            awaitingRobotsTxt = true;
            saveSessionBtn.setEnabled(false);
            saveSessionBtn.setAlpha(0.45f);
            bottomStatusView.setText("Stabilizing durable YouTube session cookies…");
            bottomStatusView.setTextColor(Color.parseColor("#3DD9EB"));
            webView.loadUrl("https://www.youtube.com/robots.txt");
            return;
        }
        performFinalCookieSave();
    }

    private void performFinalCookieSave() {
        CookieManager cm = CookieManager.getInstance();
        cm.flush();
        Map<String, String> merged = new LinkedHashMap<>(validatedCookies != null ? validatedCookies : new LinkedHashMap<>());
        for (String u : new String[]{"https://www.youtube.com", "https://m.youtube.com", "https://youtube.com"}) {
            String raw = cm.getCookie(u);
            if (raw == null || raw.isEmpty()) continue;
            for (String pair : raw.split(";")) {
                int eq = pair.indexOf('=');
                if (eq <= 0) continue;
                String k = pair.substring(0, eq).trim();
                String v = pair.substring(eq + 1).trim();
                if (!k.isEmpty() && !v.isEmpty()) merged.put(k, v);
            }
        }
        StringBuilder netscape = new StringBuilder("# Netscape HTTP Cookie File\n");
        long exp = (System.currentTimeMillis() / 1000L) + 31536000L;
        for (Map.Entry<String, String> e : merged.entrySet()) {
            for (String domain : new String[]{".youtube.com", "www.youtube.com", "m.youtube.com", ".google.com"}) {
                boolean sub = domain.startsWith(".");
                netscape.append(domain).append("\t").append(sub ? "TRUE" : "FALSE").append("\t/\tTRUE\t")
                        .append(exp).append("\t")
                        .append(e.getKey()).append("\t")
                        .append(e.getValue()).append("\n");
            }
        }
        try {
            StudioEngine.saveEncryptedCookies(this, netscape.toString());
            Intent res = new Intent();
            res.putExtra(EXTRA_SUCCESS, true);
            res.putExtra(EXTRA_ACCOUNT_EMAIL, selectedEmail != null ? selectedEmail : "");
            setResult(RESULT_OK, res);
            finish();
        } catch (Exception e) {
            bottomStatusView.setText("Failed to encrypt/save session: " + e.getMessage());
            bottomStatusView.setTextColor(Color.parseColor("#EF4444"));
            saveSessionBtn.setEnabled(true);
            saveSessionBtn.setAlpha(1.0f);
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
