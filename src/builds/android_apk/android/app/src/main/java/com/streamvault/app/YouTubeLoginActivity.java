package com.streamvault.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * In-app WebView for signing into YouTube so yt-dlp can use session cookies
 * when carrier IPs are flagged or for age-restricted videos.
 */
public class YouTubeLoginActivity extends Activity {
    public static final String EXTRA_SUCCESS = "cookies_saved";
    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#070A10"));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(24, 24, 24, 24);
        bar.setBackgroundColor(Color.parseColor("#0F172A"));

        TextView title = new TextView(this);
        title.setText("Sign in to YouTube");
        title.setTextColor(Color.WHITE);
        title.setTextSize(16f);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        bar.addView(title, tp);

        Button cancelBtn = new Button(this);
        cancelBtn.setText("Cancel");
        cancelBtn.setOnClickListener(v -> {
            setResult(RESULT_CANCELED);
            finish();
        });
        bar.addView(cancelBtn);

        Button saveBtn = new Button(this);
        saveBtn.setText("Save Cookies");
        saveBtn.setBackgroundColor(Color.parseColor("#6366F1"));
        saveBtn.setTextColor(Color.WHITE);
        saveBtn.setOnClickListener(v -> saveCookiesAndFinish());
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sp.setMarginStart(16);
        bar.addView(saveBtn, sp);

        root.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        webView = new WebView(this);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient());
        webView.loadUrl("https://m.youtube.com");

        root.addView(webView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        setContentView(root);
    }

    private void saveCookiesAndFinish() {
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

        StringBuilder netscape = new StringBuilder("# Netscape HTTP Cookie File\n");
        long exp = (System.currentTimeMillis() / 1000L) + 31536000L;
        for (Map.Entry<String, String> e : merged.entrySet()) {
            netscape.append(".youtube.com\tTRUE\t/\tTRUE\t")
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
