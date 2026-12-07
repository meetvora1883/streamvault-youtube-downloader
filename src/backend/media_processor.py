"""FFmpeg discovery, size estimation and formatting helpers."""
import os, shutil
from pathlib import Path

AUDIO_PRESETS = [("320", "STUDIO"), ("256", "HIGH"), ("192", "STANDARD"), ("128", "LITE")]


def ffmpeg_location():
    from .tools import ffmpeg_dir
    return ffmpeg_dir()


def has_ffmpeg() -> bool:
    return ffmpeg_location() is not None


def fmt_bytes(n):
    if n is None: return "—"
    n = float(n)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024 or unit == "TB":
            return f"{n:.0f} {unit}" if unit == "B" else (f"{n:.2f} {unit}" if unit in ("GB", "TB") else f"{n:.1f} {unit}")
        n /= 1024


def fmt_eta(s):
    if s is None: return "—"
    s = int(s); h, r = divmod(s, 3600); m, sec = divmod(r, 60)
    return f"{h}h {m}m {sec}s" if h else (f"{m}m {sec}s" if m else f"{sec}s")


def audio_size_estimate(duration_s, kbps):
    """Bytes for a constant-bitrate stream."""
    if not duration_s: return None
    return int(duration_s * int(kbps) * 1000 / 8)


def free_space(path: Path) -> int:
    return shutil.disk_usage(path).free


def safe_join(base: Path, rel: str) -> Path:
    """Resolve rel inside base or raise ValueError (path traversal guard)."""
    p = (base / rel).resolve()
    if base.resolve() != p and base.resolve() not in p.parents:
        raise ValueError("Path escapes the download directory")
    return p
