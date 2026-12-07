"""Configuration, paths and persistent settings."""
import json, logging, os, secrets, sys, threading
from pathlib import Path

try:
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover
    load_dotenv = None

FROZEN = getattr(sys, "frozen", False)
BASE = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[2])) if FROZEN else Path(__file__).resolve().parents[1]
ROOT = BASE.parent if not FROZEN else Path(sys.executable).parent
SRC = BASE if not FROZEN else BASE
UI_DIR = (Path(__file__).resolve().parents[1] / "ui") if not FROZEN else BASE / "ui"
ASSETS_DIR = UI_DIR.parent / "assets"
DATA_DIR = Path(os.environ.get("STUDIO_DATA_DIR", "")) if os.environ.get("STUDIO_DATA_DIR") else (
    Path(os.environ.get("APPDATA", Path.home())) / "StreamVault" if FROZEN else Path(__file__).resolve().parents[1] / "data")
DATA_DIR.mkdir(parents=True, exist_ok=True)

if load_dotenv:
    for cand in (Path(__file__).resolve().parents[2] / ".env", Path.cwd() / ".env", Path(sys.executable).parent / ".env"):
        if cand.exists():
            load_dotenv(cand)
            break

logging.basicConfig(level=logging.INFO, format='{"t":"%(asctime)s","lvl":"%(levelname)s","mod":"%(name)s","msg":"%(message)s"}')
log = logging.getLogger("studio")

APP_HOST = os.environ.get("APP_HOST", "0.0.0.0")
APP_PORT = int(os.environ.get("APP_PORT", "8000"))
FILE_TTL_HOURS = float(os.environ.get("FILE_TTL_HOURS", "24"))
SESSION_TTL_DAYS = float(os.environ.get("SESSION_TTL_DAYS", "30"))
MAX_ACTIVE_PER_SESSION = int(os.environ.get("MAX_ACTIVE_PER_SESSION", "2"))
MAX_QUEUE_PER_SESSION = int(os.environ.get("MAX_QUEUE_PER_SESSION", "30"))
MAX_PLAYLIST_ITEMS = int(os.environ.get("MAX_PLAYLIST_ITEMS", "50"))
MAX_FILESIZE_MB = int(os.environ.get("MAX_FILESIZE_MB", "0"))


def resolve_download_dir(value: str | None = None) -> Path:
    value = (value or os.environ.get("DEFAULT_DOWNLOAD_DIR", "auto")).strip()
    if value.lower() == "auto":
        if os.environ.get("ANDROID_ROOT"):
            p = Path(os.environ.get("EXTERNAL_STORAGE", "/sdcard")) / "Download" / "StreamVault"
        else:
            p = Path(os.environ.get("USERPROFILE", Path.home())) / "Downloads" / "StreamVault"
    else:
        p = Path(value).expanduser()
    p.mkdir(parents=True, exist_ok=True)
    return p.resolve()


DEFAULT_SETTINGS = {
    "download_dir": "auto", "max_concurrent": int(os.environ.get("MAX_CONCURRENT_DOWNLOADS", "2")),
    "container": "mp4", "video_codec": "any", "audio_format": "mp3", "audio_bitrate": "320",
    "output_template": "%(title)s [%(id)s].%(ext)s", "playlist": False,
    "subtitles": False, "subtitle_langs": "en", "embed_metadata": True, "embed_thumbnail": True,
    "retries": 3, "retry_delay": 5, "timeout": 30, "proxy": "", "po_token": "", "cookie_browser": "none",
    "language": "en", "theme": "obsidian", "auto_update_check": True, "sidebar_collapsed": False,
}
# Server-wide settings: only the server owner (local PC or admin token) may change these.
GLOBAL_KEYS = {"download_dir", "max_concurrent", "retries", "retry_delay", "timeout", "proxy", "po_token", "cookie_browser", "auto_update_check"}
# Everything else is a per-session preference.
PREF_KEYS = set(DEFAULT_SETTINGS) - GLOBAL_KEYS
SETTING_LIMITS = {"max_concurrent": (1, 8), "retries": (0, 20), "retry_delay": (0, 300), "timeout": (5, 300)}
ENUMS = {
    "container": {"mp4", "mkv", "webm"}, "video_codec": {"any", "avc1", "vp9", "av01"},
    "audio_format": {"mp3", "m4a", "original"}, "audio_bitrate": {"320", "256", "192", "128"},
    "cookie_browser": {"none", "chrome", "firefox", "edge", "brave", "opera", "vivaldi", "safari"},
    "language": {"en", "es", "fr", "de", "pt", "hi", "ja"},
}


class SettingsStore:
    def __init__(self, path: Path):
        self.path, self._lock = path, threading.RLock()
        self._data = dict(DEFAULT_SETTINGS)
        if path.exists():
            try:
                self._data.update({k: v for k, v in json.loads(path.read_text("utf-8")).items() if k in DEFAULT_SETTINGS})
            except Exception:
                log.warning("settings file unreadable, using defaults")

    def get(self):
        with self._lock:
            return dict(self._data)

    def update(self, patch: dict):
        clean = validate_settings(patch)
        with self._lock:
            self._data.update(clean)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._data, indent=2), "utf-8")
            tmp.replace(self.path)
            return dict(self._data)


def validate_settings(patch: dict) -> dict:
    out = {}
    for k, v in patch.items():
        if k not in DEFAULT_SETTINGS:
            raise ValueError(f"Unknown setting: {k}")
        d = DEFAULT_SETTINGS[k]
        if isinstance(d, bool):
            if not isinstance(v, bool): raise ValueError(f"{k} must be true or false")
        elif isinstance(d, int):
            if isinstance(v, bool) or not isinstance(v, (int, float)): raise ValueError(f"{k} must be a number")
            v = int(v); lo, hi = SETTING_LIMITS.get(k, (0, 10**6))
            if not lo <= v <= hi: raise ValueError(f"{k} must be between {lo} and {hi}")
        else:
            if not isinstance(v, str) or len(v) > 500: raise ValueError(f"{k} must be text under 500 characters")
            if k in ENUMS and v not in ENUMS[k]: raise ValueError(f"{k} has an unsupported value")
            if k == "output_template" and (".." in v or v.startswith(("/", "\\")) or ":" in v): raise ValueError("Output template must be a relative filename pattern")
            if k == "proxy" and v and not v.startswith(("http://", "https://", "socks5://", "socks4://", "socks5h://")): raise ValueError("Proxy must start with http://, https:// or socks5://")
        out[k] = v
    return out


def load_or_create_token() -> str:
    f = DATA_DIR / "auth_token.txt"
    if f.exists() and f.read_text().strip():
        return f.read_text().strip()
    tok = secrets.token_urlsafe(24)
    f.write_text(tok)
    try: os.chmod(f, 0o600)
    except OSError: pass
    return tok


settings = SettingsStore(DATA_DIR / "settings.json")
AUTH_TOKEN = load_or_create_token()


def secret_key() -> bytes:
    f = DATA_DIR / "secret.key"
    if not f.exists():
        f.write_bytes(secrets.token_bytes(32))
        try: os.chmod(f, 0o600)
        except OSError: pass
    return f.read_bytes()


SECRET = secret_key()
