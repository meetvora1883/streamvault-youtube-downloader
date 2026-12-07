"""Per-session cookies.txt storage. Cookie content is never logged or returned."""
import os
from .config import DATA_DIR

MAX_BYTES = 1_000_000
COOKIE_DIR = DATA_DIR / "cookies"
COOKIE_DIR.mkdir(exist_ok=True)


def _file(sid: str):
    if not sid.isalnum(): raise ValueError("bad session")
    return COOKIE_DIR / f"{sid}.txt"


def save(sid: str, raw: bytes) -> dict:
    if len(raw) > MAX_BYTES: raise ValueError("Cookie file is larger than 1 MB")
    try: text = raw.decode("utf-8")
    except UnicodeDecodeError: raise ValueError("Cookie file must be UTF-8 text in Netscape format")
    lines = [l for l in text.splitlines() if l.strip() and not l.startswith("#")]
    if not lines or not all(l.count("\t") >= 6 for l in lines[:20]):
        raise ValueError("Not a Netscape-format cookies.txt (tab-separated, 7 columns)")
    f = _file(sid); f.write_text(text, "utf-8")
    try: os.chmod(f, 0o600)
    except OSError: pass
    return {"entries": len(lines)}


def path(sid: str):
    f = _file(sid); return str(f) if f.exists() else None


def delete(sid: str): _file(sid).unlink(missing_ok=True)
