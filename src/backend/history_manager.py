"""Persistent per-owner download history with atomic writes."""
import json, threading, time
from pathlib import Path
from .config import DATA_DIR


class HistoryManager:
    def __init__(self, path: Path = DATA_DIR / "history.json"):
        self.path, self._lock, self._items = path, threading.RLock(), []
        if path.exists():
            try: self._items = json.loads(path.read_text("utf-8"))
            except Exception: self._items = []

    def _save(self):
        tmp = self.path.with_suffix(".tmp"); tmp.write_text(json.dumps(self._items), "utf-8"); tmp.replace(self.path)

    def add(self, item: dict):
        with self._lock:
            item = {**item, "completed_at": time.time()}
            self._items = [i for i in self._items if i["id"] != item["id"]]
            self._items.insert(0, item); self._items = self._items[:20000]; self._save()

    @staticmethod
    def _mine(i, owner): return owner is None or i.get("owner", "local") == owner

    def get(self, id_, owner=None):
        with self._lock: return next((dict(i) for i in self._items if i["id"] == id_ and self._mine(i, owner)), None)

    def remove(self, id_, owner=None):
        with self._lock:
            self._items = [i for i in self._items if not (i["id"] == id_ and self._mine(i, owner))]; self._save()

    def list(self, owner=None):
        with self._lock: return [dict(i) for i in self._items if self._mine(i, owner)][:2000]

    def drop_owner(self, owner):
        with self._lock: self._items = [i for i in self._items if i.get("owner") != owner]; self._save()
