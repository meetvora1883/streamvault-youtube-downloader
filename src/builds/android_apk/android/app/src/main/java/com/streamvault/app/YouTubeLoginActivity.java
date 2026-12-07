package com.streamvault.app;

import android.app.Activity;
import android.content.Intent;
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

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Auto-capturing Google Sign-In WebView for YouTube.
 * Strips "; wv)" from the User-Agent so Google Sign-In works cleanly and
 * auto-saves Netscape cookies.txt once authenticated YouTube cookies appear.
 */
public class YouTubeLoginActivity extends Activity {
    public static final String EXTRA_SUCCESS = "cookies_saved";
    private static final String LOGIN_URL =
            "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fm.youtube.com%2F";

    private WebView webView;
    private ProgressBar progressBar;
    private TextView subtitleView;
    private boolean finishedSaving = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#070A10"));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(24, 20, 20, 20);
        bar.setBackgroundColor(Color.parseColor("#0E131C"));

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

        bar.addView(titleBox, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button cancelBtn = new Button(this);
        cancelBtn.setText("Cancel");
        cancelBtn.setOnClickListener(v -> {
            setResult(RESULT_CANCELED);
            finish();
        });
        bar.addView(cancelBtn);

        Button saveBtn = new Button(this);
        saveBtn.setText("Done / Save");
        saveBtn.setBackgroundColor(Color.parseColor("#3DD9EB"));
        saveBtn.setTextColor(Color.parseColor("#04121A"));
        saveBtn.setOnClickListener(v -> saveCookiesAndFinish(true));
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sp.setMarginStart(12);
        bar.addView(saveBtn, sp);

        root.addView(bar, new LinearLayout.LayoutParams(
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
        String ua = ws.getUserAgentString();
        if (ua != null) {
            ws.setUserAgentString(ua.replace("; wv)", ")").replace("; wv ", " "));
        }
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
                if (!finishedSaving && url != null && url.contains("youtube.com")) {
                    if (hasAuthenticatedYouTubeCookies()) {
                        subtitleView.setText("Signed in! Saving session cookies…");
                        saveCookiesAndFinish(false);
                    }
                }
            }
        });

        webView.loadUrl(LOGIN_URL);
        root.addView(webView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);
    }

    private boolean hasAuthenticatedYouTubeCookies() {
        CookieManager cm = CookieManager.getInstance();
        cm.flush();
        String c1 = cm.getCookie("https://www.youtube.com");
        String c2 = cm.getCookie("https://m.youtube.com");
        String combined = (c1 != null ? c1 : "") + ";" + (c2 != null ? c2 : "");
        boolean hasSid = combined.contains("SID=");
        boolean hasAuth = combined.contains("SAPISID=") || combined.contains("__Secure-3PSID=");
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
            setResult(RESULT_OK, res);
        } catch (Exception e) {
            setResult(RESULT_CANCELED);
        }
        finish();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
