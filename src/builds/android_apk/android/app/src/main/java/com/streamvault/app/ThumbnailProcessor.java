package com.streamvault.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.util.LruCache;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Fetches, caches, crops, blurs, and decorates video thumbnails for StreamVault notifications.
 * All disk cache lives inside context.getCacheDir()/streamvault_thumbs and is deleted on task completion/cancel.
 */
public final class ThumbnailProcessor {
    private static final String CACHE_DIR_NAME = "streamvault_thumbs";
    private static final LruCache<String, Bitmap> MEM_CACHE = new LruCache<String, Bitmap>(16 * 1024 * 1024) {
        @Override
        protected int sizeOf(String key, Bitmap value) {
            return value.getByteCount();
        }
    };

    private ThumbnailProcessor() {}

    public static File getCacheDir(Context ctx) {
        File dir = new File(ctx.getCacheDir(), CACHE_DIR_NAME);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    public static void clearThumbnailCache(Context ctx, String taskId) {
        if (taskId == null) return;
        MEM_CACHE.remove(taskId);
        File f = new File(getCacheDir(ctx), safeName(taskId) + ".jpg");
        if (f.exists()) f.delete();
    }

    public static void clearAllCache(Context ctx) {
        MEM_CACHE.evictAll();
        File dir = getCacheDir(ctx);
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) f.delete();
        }
    }

    private static String safeName(String id) {
        return id.replaceAll("[^a-zA-Z0-9_-]", "_");
    }

    public static Bitmap loadRawThumbnail(Context ctx, String taskId, String thumbUrl) {
        if (taskId == null) return createFallbackArtwork(240, 160);
        Bitmap cached = MEM_CACHE.get(taskId);
        if (cached != null && !cached.isRecycled()) return cached;

        File diskFile = new File(getCacheDir(ctx), safeName(taskId) + ".jpg");
        if (diskFile.isFile() && diskFile.length() > 0) {
            Bitmap b = BitmapFactory.decodeFile(diskFile.getAbsolutePath());
            if (b != null) {
                MEM_CACHE.put(taskId, b);
                return b;
            }
        }

        if (thumbUrl != null && thumbUrl.startsWith("http")) {
            java.util.List<String> candidates = new java.util.ArrayList<>();
            candidates.add(thumbUrl);
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("/vi(?:_webp)?/([A-Za-z0-9_-]{11})/").matcher(thumbUrl);
            if (m.find()) {
                String vid = m.group(1);
                candidates.add("https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg");
                candidates.add("https://i.ytimg.com/vi/" + vid + "/mqdefault.jpg");
            }
            for (String candUrl : candidates) {
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(candUrl).openConnection();
                    conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36");
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(6000);
                    conn.setInstanceFollowRedirects(true);
                    if (conn.getResponseCode() == 200) {
                        try (InputStream is = conn.getInputStream()) {
                            Bitmap b = BitmapFactory.decodeStream(is);
                            if (b != null) {
                                try (FileOutputStream fos = new FileOutputStream(diskFile)) {
                                    b.compress(Bitmap.CompressFormat.JPEG, 88, fos);
                                } catch (Exception ignored) {}
                                MEM_CACHE.put(taskId, b);
                                return b;
                            }
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }
        return createFallbackArtwork(240, 160);
    }

    /** Smart center-crop without aspect-ratio distortion, clipped to rounded corners, with quality badge & state overlay. */
    public static Bitmap buildNotificationThumbnail(
            Bitmap src,
            int outW,
            int outH,
            String qualityBadge,
            int percent,
            String status
    ) {
        if (src == null || src.isRecycled()) src = createFallbackArtwork(outW, outH);
        Bitmap out = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);

        // Clip rounded rect
        float radius = Math.min(outW, outH) * 0.14f;
        Path clip = new Path();
        clip.addRoundRect(new RectF(0, 0, outW, outH), radius, radius, Path.Direction.CW);
        canvas.clipPath(clip);

        // Center crop
        float srcRatio = (float) src.getWidth() / Math.max(1, src.getHeight());
        float dstRatio = (float) outW / Math.max(1, outH);
        Rect srcRect;
        if (srcRatio > dstRatio) {
            int cropW = Math.round(src.getHeight() * dstRatio);
            int x = Math.max(0, (src.getWidth() - cropW) / 2);
            srcRect = new Rect(x, 0, x + cropW, src.getHeight());
        } else {
            int cropH = Math.round(src.getWidth() / dstRatio);
            int y = Math.max(0, (src.getHeight() - cropH) / 2);
            srcRect = new Rect(0, y, src.getWidth(), y + cropH);
        }
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        canvas.drawBitmap(src, srcRect, new RectF(0, 0, outW, outH), p);

        // Progress overlay at bottom of thumbnail during active download
        boolean isCompleted = "COMPLETED".equals(status);
        boolean isActive = "DOWNLOADING".equals(status) || "MERGING".equals(status) || "EMBEDDING METADATA".equals(status);
        if (isActive) {
            Paint track = new Paint(Paint.ANTI_ALIAS_FLAG);
            track.setColor(Color.argb(170, 7, 10, 16));
            float barH = Math.max(6f, outH * 0.08f);
            canvas.drawRect(0, outH - barH, outW, outH, track);

            Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
            fill.setColor(Color.rgb(99, 102, 241));
            float w = outW * Math.max(0f, Math.min(100f, percent)) / 100f;
            canvas.drawRect(0, outH - barH, w, outH, fill);
        }

        // Dynamic quality badge in top-left corner
        if (qualityBadge != null && !qualityBadge.isEmpty()) {
            Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            textPaint.setColor(Color.WHITE);
            textPaint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
            textPaint.setTextSize(Math.max(18f, outH * 0.16f));

            float padH = 10f;
            float padV = 5f;
            float tw = textPaint.measureText(qualityBadge);
            Paint.FontMetrics fm = textPaint.getFontMetrics();
            float th = fm.descent - fm.ascent;
            RectF badgeRect = new RectF(8f, 8f, 8f + tw + padH * 2, 8f + th + padV * 2);

            Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            bgPaint.setColor(Color.argb(215, 15, 23, 42));
            canvas.drawRoundRect(badgeRect, 10f, 10f, bgPaint);

            Paint borderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            borderPaint.setStyle(Paint.Style.STROKE);
            borderPaint.setStrokeWidth(1.5f);
            borderPaint.setColor(Color.argb(140, 129, 140, 248));
            canvas.drawRoundRect(badgeRect, 10f, 10f, borderPaint);

            canvas.drawText(qualityBadge, badgeRect.left + padH, badgeRect.top + padV - fm.ascent, textPaint);
        }

        // Completion emerald checkmark badge in bottom-right corner
        if (isCompleted) {
            float r = Math.max(16f, outH * 0.16f);
            float cx = outW - r - 8f;
            float cy = outH - r - 8f;
            Paint circle = new Paint(Paint.ANTI_ALIAS_FLAG);
            circle.setColor(Color.rgb(16, 185, 129));
            canvas.drawCircle(cx, cy, r, circle);

            Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
            ring.setStyle(Paint.Style.STROKE);
            ring.setStrokeWidth(2.5f);
            ring.setColor(Color.WHITE);
            canvas.drawCircle(cx, cy, r, ring);

            Paint check = new Paint(Paint.ANTI_ALIAS_FLAG);
            check.setStyle(Paint.Style.STROKE);
            check.setStrokeWidth(3.5f);
            check.setStrokeCap(Paint.Cap.ROUND);
            check.setStrokeJoin(Paint.Join.ROUND);
            check.setColor(Color.WHITE);
            Path cp = new Path();
            cp.moveTo(cx - r * 0.42f, cy + r * 0.02f);
            cp.lineTo(cx - r * 0.10f, cy + r * 0.34f);
            cp.lineTo(cx + r * 0.44f, cy - r * 0.30f);
            canvas.drawPath(cp, check);
        }

        return out;
    }

    /** Softly blurred and darkened version of the original thumbnail for notification background. */
    public static Bitmap buildBlurredBackground(Bitmap src, int outW, int outH) {
        if (src == null || src.isRecycled()) src = createFallbackArtwork(outW, outH);
        // Fast downscale + upscale blur
        Bitmap tiny = Bitmap.createScaledBitmap(src, 24, 14, true);
        Bitmap blurred = Bitmap.createScaledBitmap(tiny, outW, outH, true);
        if (tiny != src) tiny.recycle();

        Bitmap out = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        c.drawBitmap(blurred, 0, 0, null);
        if (blurred != src) blurred.recycle();

        Paint scrim = new Paint();
        scrim.setColor(Color.argb(185, 7, 10, 16));
        c.drawRect(0, 0, outW, outH, scrim);
        return out;
    }

    public static Bitmap createFallbackArtwork(int w, int h) {
        Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
        bg.setShader(new LinearGradient(0, 0, w, h,
                Color.rgb(15, 23, 42), Color.rgb(49, 46, 129), Shader.TileMode.CLAMP));
        c.drawRect(0, 0, w, h, bg);

        Paint txt = new Paint(Paint.ANTI_ALIAS_FLAG);
        txt.setColor(Color.WHITE);
        txt.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        txt.setTextAlign(Paint.Align.CENTER);
        txt.setTextSize(Math.min(w, h) * 0.36f);
        Paint.FontMetrics fm = txt.getFontMetrics();
        c.drawText("SV", w / 2f, h / 2f - (fm.ascent + fm.descent) / 2f, txt);
        return out;
    }
}
