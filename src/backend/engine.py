"""yt-dlp wrapper: metadata, quality matrix and download options."""
import ipaddress, os, re, socket, threading, time
from collections import deque
from urllib.parse import urlparse
from . import tools
from .media_processor import AUDIO_PRESETS, audio_size_estimate, ffmpeg_location

URL_RE = re.compile(r"^https?://[^\s]{3,2040}$")
LABELS = {4320: "8K", 2160: "4K", 1440: "2K", 1080: "1080p", 720: "720p", 480: "480p", 360: "360p", 240: "240p", 144: "144p"}
CODEC_PREFIX = {"avc1": "avc1", "vp9": "vp09", "av01": "av01"}
CODEC_RANK = {"av01": 3, "vp09": 2, "vp9": 2, "avc1": 1}
_INFO_CACHE: dict[tuple, tuple[float, dict]] = {}
_CACHE_LOCK = threading.Lock()
_CACHE_TTL = 300.0


class DownloadStopped(Exception): pass


ANSI = re.compile(r"\x1b\[[0-9;]*m")


class DownloadFailed(Exception):
    """A yt-dlp failure that also carries the warnings printed before it (they usually explain the cause)."""
    def __init__(self, msg, warnings=()):
        super().__init__(msg); self.warnings = list(warnings)


class YtLog:
    """Collects yt-dlp's warnings/errors instead of discarding them."""
    def __init__(self): self.lines = deque(maxlen=12)
    def debug(self, m): pass
    def info(self, m): pass
    def warning(self, m): self.lines.append(ANSI.sub("", str(m)))
    def error(self, m): self.lines.append(ANSI.sub("", str(m)))


def validate_url(url: str) -> str:
    url = (url or "").strip()
    if not URL_RE.match(url): raise ValueError("Enter a full http(s) link")
    return url


def assert_public(url: str):
    """SSRF guard for hosted use: refuse links that resolve to private/loopback/link-local addresses."""
    host = urlparse(url).hostname or ""
    try: infos = socket.getaddrinfo(host, None)
    except OSError: raise ValueError("That address can't be resolved")
    for i in infos:
        ip = ipaddress.ip_address(i[4][0].split("%")[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise ValueError("That address isn't allowed")


def _ydl():
    import yt_dlp  # lazy so tests run without it
    return yt_dlp


def base_opts(s: dict) -> dict:
    o = {"quiet": True, "no_warnings": True, "noprogress": True, "logger": YtLog(), "trim_file_name": 120, "socket_timeout": s["timeout"],
         "retries": s["retries"], "fragment_retries": s["retries"], "continuedl": True, "noplaylist": not s["playlist"]}
    if s["proxy"]: o["proxy"] = s["proxy"]
    if ffmpeg_location(): o["ffmpeg_location"] = ffmpeg_location()
    rt = tools.js_runtimes()
    if rt: o["js_runtimes"] = rt  # YouTube needs Deno/Node to solve its JavaScript challenges
    if os.environ.get("YTDLP_REMOTE_COMPONENTS"): o["remote_components"] = os.environ["YTDLP_REMOTE_COMPONENTS"].split(",")
    if s["cookie_browser"] != "none": o["cookiesfrombrowser"] = (s["cookie_browser"],)
    elif s.get("_cookiefile"): o["cookiefile"] = s["_cookiefile"]
    if s.get("po_token", "").strip():
        o["extractor_args"] = {"youtube": {"po_token": [s["po_token"].strip()]}}
    if s.get("_max_filesize"): o["max_filesize"] = s["_max_filesize"]
    if s.get("_max_playlist"): o["playlistend"] = s["_max_playlist"]
    return o


def _text(e) -> str:
    return (str(e) + " " + " ".join(getattr(e, "warnings", []))).lower()


FRIENDLY = [
    ("n challenge", "YouTube needs a JavaScript runtime (Deno or Node.js) to unlock formats. Install Deno (run 1_setup_windows.bat) and restart Studio."),
    ("js runtime", "YouTube needs a JavaScript runtime (Deno or Node.js) to unlock formats. Install Deno (run 1_setup_windows.bat) and restart Studio."),
    ("javascript runtime", "YouTube needs a JavaScript runtime (Deno or Node.js) to unlock formats. Install Deno (run 1_setup_windows.bat) and restart Studio."),
    ("unsupported url", "This link isn't supported."),
    ("private video", "This video is private. Upload cookies.txt for an account that can view it."),
    ("confirm you", "The site wants proof you're not a bot. Upload a fresh cookies.txt (Settings) from a signed-in browser."),
    ("sign in", "Sign-in is required. Upload cookies.txt in Settings."),
    ("age-restricted", "This video is age-restricted. Upload cookies.txt from a signed-in browser."),
    ("cookies", "Cookies are missing or expired. Upload a fresh cookies.txt."),
    ("no space", "The disk is full. Free some space and retry."),
    ("ffprobe", "FFmpeg (ffprobe) wasn't found. Run 1_setup_windows.bat, then restart Studio."),
    ("ffmpeg", "FFmpeg wasn't found or failed. Run 1_setup_windows.bat, then restart Studio."),
    ("requested format", "That quality isn't available. Pick another. If every quality fails, update yt-dlp (Settings → Advanced) and make sure Deno is installed."),
    ("only images", "No video formats were returned. Update yt-dlp (Settings → Advanced) and make sure Deno is installed."),
    ("http error 403", "The site refused the download (HTTP 403). Update yt-dlp (Settings → Advanced) and try again."),
    ("http error 429", "The site is rate-limiting you. Wait a few minutes and retry."),
    ("too many requests", "The site is rate-limiting you. Wait a few minutes and retry."),
    ("video unavailable", "This video is unavailable."),
    ("filesize", "That file is larger than this server allows."),
    ("geo", "This video isn't available in your region."),
    ("timed out", "The connection timed out. Retry or raise the timeout in Settings."),
    ("unable to download", "Network problem. Check your connection and retry."),
    ("postprocessing", "The download finished but converting or tagging it failed. Details below."),
]
NO_RETRY = ("unsupported url", "private video", "sign in", "confirm you", "age-restricted", "ffmpeg", "ffprobe", "requested format", "only images",
            "js runtime", "javascript runtime", "n challenge", "video unavailable", "no space", "geo", "filesize", "http error 403", "postprocessing")


def friendly_error(e) -> str:
    t = _text(e)
    for k, msg in FRIENDLY:
        if k in t: return msg
    return "Download failed. See Details below for the exact reason."


def error_detail(e) -> str:
    raw = ANSI.sub("", str(e)).strip()
    extra = [w for w in getattr(e, "warnings", []) if w not in raw]
    return "\n".join([raw] + extra)[-900:]


def is_retryable(e) -> bool:
    t = _text(e)
    return not any(k in t for k in NO_RETRY)


def estimate_size(f: dict, duration):
    if f.get("filesize"): return int(f["filesize"]), False
    if f.get("filesize_approx"): return int(f["filesize_approx"]), True
    tbr = f.get("vbr") or f.get("tbr")
    if tbr and duration: return int(tbr * 1000 / 8 * duration), True
    return None, True


def _norm_codec(vc: str) -> str:
    vc = (vc or "").split(".")[0].lower()
    if vc == "vp09": return "vp9"
    if vc.startswith("av01"): return "av01"
    if vc.startswith("avc1"): return "avc1"
    return vc


def build_matrix(info: dict) -> list:
    dur = info.get("duration")
    audio_formats = [
        f for f in info.get("formats", [])
        if f.get("vcodec") in (None, "none") and f.get("acodec") not in (None, "none")
    ]
    def _pick_audio(prefer_exts):
        return max(
            audio_formats,
            key=lambda f: (bool(f.get("filesize")), f.get("ext") in prefer_exts, f.get("abr") or 0),
            default=None,
        )
    best_audio = _pick_audio(("m4a",))
    m4a_audio = _pick_audio(("m4a",))
    webm_audio = _pick_audio(("webm", "opus"))
    a_size, a_est = estimate_size(best_audio, dur) if best_audio else (0, False)
    m4a_size, m4a_est = estimate_size(m4a_audio, dur) if m4a_audio else (a_size, a_est)
    webm_size, webm_est = estimate_size(webm_audio, dur) if webm_audio else (a_size, a_est)
    audio_sizes = {"mp4": m4a_size or 0, "webm": webm_size or 0, "mkv": a_size or 0}

    by_h: dict[int, dict[str, dict]] = {}
    for f in info.get("formats", []):
        h = f.get("height")
        if not h or f.get("vcodec") in (None, "none"): continue
        proto = (f.get("protocol") or "").lower()
        is_direct = not proto or proto in ("https", "http")
        v_size, v_est = estimate_size(f, dur)
        has_audio = f.get("acodec") not in (None, "none")
        add_a = 0 if has_audio else (a_size or 0)
        total = None if v_size is None else v_size + add_a
        vcodec_raw = (f.get("vcodec") or "").split(".")[0]
        ck = _norm_codec(vcodec_raw) or "other"
        variant = {
            "format_id": f.get("format_id"),
            "height": h,
            "label": LABELS.get(h, f"{h}p"),
            "fps": int(f.get("fps") or 0),
            "vcodec": vcodec_raw,
            "codec_key": ck,
            "container": f.get("ext"),
            "hdr": (f.get("dynamic_range") or "SDR") != "SDR" and f.get("dynamic_range") or None,
            "has_audio": has_audio or bool(best_audio),
            "video_bytes": v_size,
            "audio_bytes": add_a,
            "size": total,
            "estimated": v_est or (not has_audio and a_est),
            "_rank": (is_direct, not v_est, int(f.get("fps") or 0), CODEC_RANK.get(vcodec_raw, 0), f.get("tbr") or 0),
        }
        cmap = by_h.setdefault(h, {})
        cur = cmap.get(ck)
        if cur is None or variant["_rank"] > cur["_rank"]:
            cmap[ck] = variant

    out = []
    for h in sorted(by_h.keys(), reverse=True):
        cmap = by_h[h]
        best = max(cmap.values(), key=lambda r: r["_rank"])
        codecs = {}
        for ck, var in cmap.items():
            c_copy = dict(var)
            c_copy.pop("_rank", None)
            codecs[ck] = c_copy
        top = dict(best)
        top.pop("_rank", None)
        top["codecs"] = codecs
        top["audio_sizes"] = audio_sizes
        out.append(top)
    return out


def audio_matrix(duration):
    return [{"bitrate": b, "label": f"{b} kbps — {name}", "size": audio_size_estimate(duration, b), "estimated": True} for b, name in AUDIO_PRESETS]


_YT_ID_RE = re.compile(r"(?:v=|youtu\.be/|shorts/|live/)([A-Za-z0-9_-]{11})")


def _normalize_cache_url(url: str) -> str:
    u = (url or "").strip()
    if "youtube.com" in u.lower() or "youtu.be" in u.lower():
        if "list=" not in u:
            m = _YT_ID_RE.search(u)
            if m:
                return f"yt:{m.group(1)}"
    return u


def fetch_info(url: str, s: dict) -> dict:
    ck = (_normalize_cache_url(url), bool(s.get("playlist")), s.get("cookie_browser", "none"), s.get("_cookiefile") or "")
    now = time.monotonic()
    with _CACHE_LOCK:
        hit = _INFO_CACHE.get(ck)
        if hit and now - hit[0] < _CACHE_TTL:
            return hit[1]
    yt = _ydl()
    yt_args = {"skip": ["hls", "translated_subs"]}
    if (s.get("po_token") or "").strip():
        yt_args["po_token"] = [s["po_token"].strip()]
    opts = {**base_opts(s), "skip_download": True, "extract_flat": "in_playlist" if s["playlist"] else False,
            "socket_timeout": min(int(s.get("timeout", 30)), 10), "retries": min(int(s.get("retries", 3)), 1),
            "extractor_args": {"youtube": yt_args}}
    try:
        with yt.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as e:
        msg_l = str(e).lower()
        if any(k in msg_l for k in ("innertube_context", "confirm you", "403", "forbidden", "sabr", "po_token", "missing a url", "only images", "requested format", "new_player_ytcfg")):
            has_cookies = bool(s.get("cookie_browser", "none") != "none" or s.get("_cookiefile"))
            fb_yt = {"player_client": ["tv_samsung", "web_embedded", "android"]}
            opts["extractor_args"] = {"youtube": fb_yt}
            try:
                with yt.YoutubeDL(opts) as ydl:
                    info = ydl.extract_info(url, download=False)
            except Exception as e2:
                if has_cookies and any(k in str(e2).lower() for k in ("innertube_context", "confirm you")):
                    opts.pop("cookiesfrombrowser", None)
                    opts.pop("cookiefile", None)
                    opts["extractor_args"] = {"youtube": {"player_client": ["default", "android", "web_embedded"]}}
                    try:
                        with yt.YoutubeDL(opts) as ydl:
                            info = ydl.extract_info(url, download=False)
                    except Exception as e3:
                        raise DownloadFailed(str(e3), opts["logger"].lines) from e3
                else:
                    raise DownloadFailed(str(e2), opts["logger"].lines) from e2
        else:
            raise DownloadFailed(str(e), opts["logger"].lines) from e
    is_pl = info.get("_type") == "playlist"
    first = info if not is_pl else next(iter(info.get("entries") or []), {}) or {}
    dur = info.get("duration") or first.get("duration")
    res = {"url": url, "id": info.get("id"), "title": info.get("title"), "channel": info.get("uploader") or info.get("channel") or first.get("uploader"),
           "duration": dur, "thumbnail": info.get("thumbnail") or first.get("thumbnail"), "is_playlist": is_pl,
           "playlist_count": len(info.get("entries") or []) if is_pl else None,
           "video_formats": [] if is_pl else build_matrix(info), "audio_formats": audio_matrix(dur)}
    with _CACHE_LOCK:
        if len(_INFO_CACHE) > 64: _INFO_CACHE.clear()
        _INFO_CACHE[ck] = (time.monotonic(), res)
    return res


def format_selector(p: dict) -> str:
    if p["mode"] == "audio": return "bestaudio/best"
    h = f"[height<={int(p['height'])}]" if p.get("height") else ""
    c = f"[vcodec^={CODEC_PREFIX[p['codec']]}]" if p.get("codec", "any") != "any" else ""
    fid = p.get("format_id")
    cont = p.get("container")
    if fid:
        if cont == "mp4":
            return f"{fid}+bestaudio[ext=m4a]/{fid}+bestaudio/bestvideo{h}{c}+bestaudio[ext=m4a]/bestvideo{h}+bestaudio/best{h}"
        if cont == "webm":
            return f"{fid}+bestaudio[ext=webm]/{fid}+bestaudio/bestvideo{h}{c}+bestaudio/bestvideo{h}+bestaudio/best{h}"
        return f"{fid}+bestaudio/bestvideo{h}{c}+bestaudio/bestvideo{h}+bestaudio/best{h}"
    if cont == "mp4":   # AAC audio muxes cleanly into MP4 and plays everywhere
        return f"bestvideo{h}{c}+bestaudio[ext=m4a]/bestvideo{h}{c}+bestaudio/bestvideo{h}+bestaudio/best{h}"
    if cont == "webm":
        return f"bestvideo{h}{c}[ext=webm]+bestaudio[ext=webm]/bestvideo{h}{c}+bestaudio/bestvideo{h}+bestaudio/best{h}"
    return f"bestvideo{h}{c}+bestaudio/bestvideo{h}+bestaudio/best{h}"


def build_download_opts(p: dict, s: dict, outdir: str, progress_hook, pp_hook) -> dict:
    o = base_opts(s)
    o.update({"format": format_selector(p), "outtmpl": f"{outdir}/{s['output_template']}", "progress_hooks": [progress_hook],
              "postprocessor_hooks": [pp_hook], "windowsfilenames": True, "restrictfilenames": False, "writethumbnail": s["embed_thumbnail"],
              "noplaylist": not (p.get("playlist") and s["playlist"])})
    pps = []
    if p["mode"] == "audio":
        fmt = p.get("audio_format", s["audio_format"])
        pps.append({"key": "FFmpegExtractAudio", "preferredcodec": "best" if fmt == "original" else fmt,
                    "preferredquality": "0" if fmt == "original" else str(p.get("bitrate", s["audio_bitrate"]))})
    else:
        o["merge_output_format"] = p.get("container", s["container"])
    if s["subtitles"]:
        o.update({"writesubtitles": True, "writeautomaticsub": True, "subtitleslangs": [x.strip() for x in s["subtitle_langs"].split(",") if x.strip()]})
        if p["mode"] == "video" and p.get("container", s["container"]) in ("mp4", "mkv"): pps.append({"key": "FFmpegEmbedSubtitle"})
    if s["embed_thumbnail"]:
        pps.append({"key": "FFmpegThumbnailsConvertor", "format": "jpg", "when": "before_dl"})
    if s["embed_metadata"]: pps.append({"key": "FFmpegMetadata", "add_metadata": True})
    can_embed = p["mode"] == "video" and p.get("container", s["container"]) in ("mp4", "mkv") or p["mode"] == "audio" and p.get("audio_format", s["audio_format"]) in ("mp3", "m4a")
    if s["embed_thumbnail"] and can_embed: pps.append({"key": "EmbedThumbnail"})
    o["postprocessors"] = pps
    return o


def run_download(url, opts):
    yt = _ydl()
    try:
        with yt.YoutubeDL(opts) as ydl:
            return ydl.extract_info(url, download=True)
    except Exception as e:
        if isinstance(e, DownloadStopped): raise
        msg_l = str(e).lower()
        if any(k in msg_l for k in ("innertube_context", "confirm you", "403", "forbidden", "sabr", "po_token", "missing a url", "only images", "requested format")):
            fb_opts = dict(opts)
            ea = dict(opts.get("extractor_args") or {})
            yt_ea = dict(ea.get("youtube") or {})
            has_cookies = bool(opts.get("cookiefile") or opts.get("cookiesfrombrowser"))
            yt_ea["player_client"] = ["tv_samsung", "web_embedded", "android"] if has_cookies else ["default", "android", "web_embedded"]
            yt_ea.pop("formats", None)
            ea["youtube"] = yt_ea
            fb_opts["extractor_args"] = ea
            try:
                with yt.YoutubeDL(fb_opts) as ydl:
                    return ydl.extract_info(url, download=True)
            except Exception as e2:
                if isinstance(e2, DownloadStopped): raise
                if has_cookies and any(k in str(e2).lower() for k in ("innertube_context", "confirm you")):
                    fb_opts.pop("cookiefile", None)
                    fb_opts.pop("cookiesfrombrowser", None)
                    fb_opts["extractor_args"] = {"youtube": {"player_client": ["default", "android", "web_embedded"]}}
                    try:
                        with yt.YoutubeDL(fb_opts) as ydl:
                            return ydl.extract_info(url, download=True)
                    except Exception as e3:
                        if isinstance(e3, DownloadStopped): raise
                        raise DownloadFailed(str(e3), fb_opts.get("logger").lines if fb_opts.get("logger") else []) from e3
                raise DownloadFailed(str(e2), fb_opts.get("logger").lines if fb_opts.get("logger") else []) from e2
        raise DownloadFailed(str(e), opts["logger"].lines) from e


def ytdlp_version():
    try: return _ydl().version.__version__
    except Exception: return None
