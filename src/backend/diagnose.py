"""Self-check for the download system.   python -m src.backend.diagnose [--download [URL]]
Prints what is installed, what is missing and, with --download, runs a real test download so the
exact failure (if any) is shown instead of a generic message."""
import importlib.util, os, subprocess, sys, tempfile, time, urllib.request
from datetime import date
from pathlib import Path

TEST_URL = "https://www.youtube.com/watch?v=jNQXAC9IVRw"  # 19-second public clip


def _run(cmd):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
        return (r.stdout or r.stderr).strip().splitlines()[0]
    except Exception as e:
        return f"could not run: {type(e).__name__}"


def run_checks(download=False, url=TEST_URL) -> list:
    from . import engine, tools
    from .config import resolve_download_dir, settings
    out = []
    add = lambda name, ok, detail, hint="": out.append({"name": name, "ok": ok, "detail": detail, "hint": hint})
    add("Python", sys.version_info >= (3, 10), sys.version.split()[0], "Install Python 3.10 or newer.")
    try:
        import yt_dlp
        ver = yt_dlp.version.__version__
        try:
            y, m, d = (int(x) for x in ver.split(".")[:3]); age = (date.today() - date(y, m, d)).days
        except Exception: age = 0
        add("yt-dlp", age <= 60, f"{ver} ({age} days old)" if age else ver, "YouTube changes often. Update: Settings → Advanced → Update yt-dlp, or run: pip install -U \"yt-dlp[default]\"")
    except ImportError:
        add("yt-dlp", False, "not installed", "Run 1_setup_windows.bat (or: pip install -r requirements.txt).")
    add("yt-dlp-ejs (YouTube solver)", importlib.util.find_spec("yt_dlp_ejs") is not None, "installed" if importlib.util.find_spec("yt_dlp_ejs") else "missing",
        "Install with: pip install -U \"yt-dlp[default]\"")
    add("mutagen (cover art for audio)", importlib.util.find_spec("mutagen") is not None, "installed" if importlib.util.find_spec("mutagen") else "missing", "pip install mutagen")
    ff, fp = tools.find_tool("ffmpeg"), tools.find_tool("ffprobe")
    add("FFmpeg", bool(ff), f"{ff} — {_run([ff, '-version'])[:60]}" if ff else "not found", "Run 1_setup_windows.bat, or put ffmpeg.exe and ffprobe.exe in the 'bin' folder next to src.")
    add("ffprobe", bool(fp), fp or "not found", "ffprobe ships with FFmpeg. Reinstall FFmpeg (Gyan.FFmpeg).")
    rt = tools.js_runtimes()
    add("JavaScript runtime (Deno/Node)", bool(rt), ", ".join(f"{k}: {v['path']}" for k, v in rt.items()) or "not found",
        "Without it most YouTube formats are missing. Run 1_setup_windows.bat, or: winget install DenoLand.Deno")
    try:
        d = resolve_download_dir(settings.get()["download_dir"]); probe = d / ".write_test"; probe.write_text("x"); probe.unlink()
        import shutil; add("Download folder", True, f"{d} ({shutil.disk_usage(d).free // 2**30} GB free)")
    except Exception as e:
        add("Download folder", False, f"{type(e).__name__}: {e}", "Choose a writable folder in Settings → Storage.")
    try:
        urllib.request.urlopen(urllib.request.Request("https://www.youtube.com/", headers={"User-Agent": "Mozilla/5.0"}), timeout=8).close()
        add("Internet / YouTube reachable", True, "ok")
    except Exception as e:
        add("Internet / YouTube reachable", False, f"{type(e).__name__}", "Check your connection, VPN, proxy or firewall.")
    if download:
        t0 = time.time()
        try:
            tmp = tempfile.mkdtemp(prefix="studio-test-"); s = {**settings.get(), "output_template": "%(title)s [%(id)s].%(ext)s", "embed_thumbnail": True}
            opts = engine.build_download_opts({"mode": "video", "height": 360, "codec": "any", "container": "mp4"}, s, tmp, lambda d: None, lambda d: None)
            info = engine.run_download(url, opts); rd = (info.get("requested_downloads") or [{}])[0].get("filepath")
            ok = bool(rd) and Path(rd).exists()
            add("Test download (360p)", ok, f"{Path(rd).name} — {Path(rd).stat().st_size // 1024} KB in {time.time() - t0:.0f}s" if ok else "no file produced")
        except Exception as e:
            add("Test download (360p)", False, engine.error_detail(e), engine.friendly_error(e))
    return out


def main():
    dl = "--download" in sys.argv; url = next((a for a in sys.argv[1:] if a.startswith("http")), TEST_URL)
    print("StreamVault: system check\n")
    res = run_checks(dl, url)
    for r in res:
        print(f"[{'OK' if r['ok'] else 'FAIL'}] {r['name']}: {r['detail']}")
        if not r["ok"] and r["hint"]: print(f"       -> {r['hint']}")
    bad = [r for r in res if not r["ok"]]
    print("\nAll checks passed." if not bad else f"\n{len(bad)} problem(s) found. Fix the lines marked FAIL, then run this again.")
    if not dl: print("Tip: run with --download to also test a real download.")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
