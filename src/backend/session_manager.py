"""Anonymous per-browser sessions. The client keeps a random token; only its hash is stored."""
import hashlib, json, secrets, threading, time
from pathlib import Path
from .config import DATA_DIR, SESSION_TTL_DAYS


def hash_token(tok: str) -> str:
    return hashlib.sha256(tok.encode()).hexdigest()[:32]


class SessionManager:
    def __init__(self, path: Path = DATA_DIR / "sessions.json"):
        self.path, self._lock, self._dirty_at = path, threading.RLock(), 0.0
        self._d: dict[str, dict] = {}
        if path.exists():
            try: self._d = json.loads(path.read_text("utf-8"))
            except Exception: self._d = {}

    def _save(self):
        tmp = self.path.with_suffix(".tmp"); tmp.write_text(json.dumps(self._d), "utf-8"); tmp.replace(self.path); self._dirty_at = time.time()

    def create(self, local: bool) -> str:
        tok = secrets.token_urlsafe(32)
        with self._lock:
            self._d[hash_token(tok)] = {"created": time.time(), "seen": time.time(), "local": local, "prefs": {}, "themes": []}; self._save()
        return tok

    def resolve(self, tok: str | None):
        """Returns {'id','local'} or None for unknown/expired tokens."""
        if not tok or len(tok) > 100: return None
        sid = hash_token(tok)
        with self._lock:
            s = self._d.get(sid)
            if not s: return None
            now = time.time()
            if not s["local"] and now - s["seen"] > SESSION_TTL_DAYS * 86400: return None
            s["seen"] = now
            if now - self._dirty_at > 60: self._save()
            return {"id": sid, "local": s["local"]}

    def is_local(self, sid) -> bool:
        with self._lock: return bool(self._d.get(sid, {}).get("local"))

    def prefs(self, sid):
        with self._lock: return dict(self._d.get(sid, {}).get("prefs", {}))

    def set_prefs(self, sid, patch):
        with self._lock:
            self._d[sid]["prefs"].update(patch); self._save(); return dict(self._d[sid]["prefs"])

    def themes(self, sid):
        with self._lock: return list(self._d.get(sid, {}).get("themes", []))

    def set_themes(self, sid, themes):
        with self._lock: self._d[sid]["themes"] = themes; self._save()

    def purge_expired(self) -> list[str]:
        cutoff = time.time() - SESSION_TTL_DAYS * 86400
        with self._lock:
            old = [k for k, v in self._d.items() if v["seen"] < cutoff and not v["local"]]
            for k in old: del self._d[k]
            if old: self._save()
            return old
