"""Thread-safe download queue with pause/resume/stop, persistence and recovery."""
import hashlib, json, threading, time, uuid
from pathlib import Path
from . import engine
from .config import DATA_DIR, MAX_ACTIVE_PER_SESSION, MAX_QUEUE_PER_SESSION, log, resolve_download_dir, settings as settings_store
from .history_manager import HistoryManager
from .media_processor import fmt_bytes, fmt_eta, free_space, has_ffmpeg
from .websocket_manager import manager as ws

ACTIVE = {"FETCHING INFO", "DOWNLOADING", "MERGING", "EMBEDDING METADATA"}
TERMINAL = {"COMPLETED", "STOPPED", "ERROR"}
CLEAR_MAP = {"completed": {"COMPLETED"}, "stopped": {"STOPPED"}, "failed": {"ERROR"}, "all": TERMINAL}
PUBLIC = ("id", "url", "title", "channel", "thumbnail", "mode", "height", "codec", "format_id", "expected_bytes", "container", "audio_format", "bitrate", "status", "stage", "percent",
          "downloaded", "total", "downloaded_h", "total_h", "speed", "speed_h", "eta", "eta_h", "error", "detail", "queue_pos", "created_at", "playlist")


class QueueManager:
    def __init__(self, history: HistoryManager, path: Path = DATA_DIR / "queue.json", autostart=True, settings_for=None, dir_for=None, active_cap=None):
        self.history, self.path = history, path
        self.settings_for = settings_for or (lambda owner: settings_store.get())
        self.dir_for = dir_for or (lambda owner: resolve_download_dir(settings_store.get()["download_dir"]))
        self.active_cap = active_cap or (lambda owner: MAX_ACTIVE_PER_SESSION)
        self.lock = threading.RLock(); self.cv = threading.Condition(self.lock)
        self.tasks: dict[str, dict] = {}; self.order: list[str] = []
        self.ctl: dict[str, dict] = {}  # id -> {"pause": Event(set=running), "stop": bool}
        self._last_emit: dict[str, float] = {}
        self._load()
        self._stop_dispatch = False
        if autostart:
            threading.Thread(target=self._dispatch, daemon=True, name="dispatcher").start()

    # persistence -------------------------------------------------
    def _load(self):
        if not self.path.exists(): return
        try: data = json.loads(self.path.read_text("utf-8"))
        except Exception: return
        for t in data:
            t.setdefault("owner", "local")
            if t["status"] in ACTIVE: t["status"] = "QUEUED"  # recovered; yt-dlp resumes .part files
            self.tasks[t["id"]] = t; self.order.append(t["id"])

    def _save(self):
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps([self.tasks[i] for i in self.order]), "utf-8"); tmp.replace(self.path)

    # helpers -----------------------------------------------------
    @staticmethod
    def key_for(p: dict) -> str:
        raw = "|".join(str(p.get(k, "")) for k in ("url", "mode", "height", "codec", "format_id", "container", "audio_format", "bitrate"))
        return hashlib.sha1(raw.encode()).hexdigest()

    def _view(self, t):
        pos = [i for i in self.order if self.tasks[i]["status"] == "QUEUED" and self.tasks[i]["owner"] == t["owner"]]
        v = {k: t.get(k) for k in PUBLIC}; v["queue_pos"] = pos.index(t["id"]) + 1 if t["id"] in pos else None
        return v

    def snapshot(self, owner=None):
        with self.lock: return [self._view(self.tasks[i]) for i in self.order if owner is None or self.tasks[i]["owner"] == owner]

    def _emit(self, t, force=False):
        now = time.monotonic()
        if not force and now - self._last_emit.get(t["id"], 0) < 0.25: return
        self._last_emit[t["id"]] = now
        ws.emit({"type": "task", "task": self._view(t)}, t["owner"])

    def _set(self, t, **kw):
        with self.lock:
            t.update(kw); self._save()
        self._emit(t, force=True)

    # public API --------------------------------------------------
    def submit(self, p: dict, owner="local") -> tuple[dict, bool]:
        key = self.key_for(p)
        with self.lock:
            open_n = 0
            for i in self.order:
                t = self.tasks[i]
                if t["owner"] != owner: continue
                if t["key"] == key and t["status"] not in TERMINAL:
                    return self._view(t), False
                if t["status"] not in TERMINAL: open_n += 1
            if open_n >= MAX_QUEUE_PER_SESSION: raise ValueError(f"You can have at most {MAX_QUEUE_PER_SESSION} unfinished downloads. Wait for some to finish or remove them.")
            tid = uuid.uuid4().hex[:12]
            t = {"id": tid, "key": key, "owner": owner, "status": "QUEUED", "percent": 0, "created_at": time.time(), "error": None, "filepath": None,
                 **{k: p.get(k) for k in ("url", "title", "channel", "thumbnail", "mode", "height", "codec", "format_id", "expected_bytes", "container", "audio_format", "bitrate", "playlist")}}
            self.tasks[tid] = t; self.order.append(tid); self._save(); self.cv.notify_all()
        self._emit(t, force=True)
        return self._view(t), True

    def pause(self, tid, owner=None):
        with self.lock:
            t = self._get(tid, owner)
            if t["status"] == "QUEUED": self._set(t, status="PAUSED"); return
            if t["status"] not in ACTIVE: raise ValueError("Only queued or active tasks can be paused")
            c = self.ctl.get(tid)
            if c: c["run"].clear()
            self._set(t, status="PAUSED", speed=None, eta=None, speed_h=None, eta_h=None)

    def resume(self, tid, owner=None):
        with self.lock:
            t = self._get(tid, owner)
            if t["status"] != "PAUSED": raise ValueError("Task is not paused")
            c = self.ctl.get(tid)
            if c:  # still attached to a live worker: just release it
                self._set(t, status="DOWNLOADING"); c["run"].set()
            else:
                self._set(t, status="QUEUED"); self.cv.notify_all()

    def stop(self, tid, owner=None):
        with self.lock:
            t = self._get(tid, owner)
            if t["status"] in TERMINAL: raise ValueError("Task already finished")
            c = self.ctl.get(tid)
            if c: c["stop"] = True; c["run"].set()
            else: self._set(t, status="STOPPED")

    def retry(self, tid, owner=None):
        with self.lock:
            t = self._get(tid, owner)
            if t["status"] not in ("ERROR", "STOPPED"): raise ValueError("Only failed or stopped tasks can be retried")
            self._set(t, status="QUEUED", error=None, detail=None, percent=0); self.cv.notify_all()

    def remove(self, tid, owner=None):
        with self.lock:
            t = self._get(tid, owner)
            if t["status"] in ACTIVE or tid in self.ctl: raise ValueError("Stop the task before removing it")
            o = t["owner"]; del self.tasks[tid]; self.order.remove(tid); self._save()
        ws.emit({"type": "removed", "id": tid}, o)

    def clear(self, kind: str, owner=None) -> int:
        if kind not in CLEAR_MAP: raise ValueError("kind must be completed, stopped, failed or all")
        with self.lock:
            ids = [i for i in self.order if self.tasks[i]["status"] in CLEAR_MAP[kind] and i not in self.ctl and (owner is None or self.tasks[i]["owner"] == owner)]
            owners = {i: self.tasks[i]["owner"] for i in ids}
            for i in ids: del self.tasks[i]; self.order.remove(i)
            self._save()
        for i in ids: ws.emit({"type": "removed", "id": i}, owners[i])
        return len(ids)

    def _get(self, tid, owner=None):
        t = self.tasks.get(tid)
        if not t or (owner is not None and t["owner"] != owner): raise KeyError(tid)
        return t

    # scheduling --------------------------------------------------
    def _dispatch(self):
        while not self._stop_dispatch:
            with self.cv:
                limit = settings_store.get()["max_concurrent"]
                running = len(self.ctl); per: dict = {}
                for i in self.ctl: o = self.tasks[i]["owner"]; per[o] = per.get(o, 0) + 1
                cands = [i for i in self.order if self.tasks[i]["status"] == "QUEUED" and per.get(self.tasks[i]["owner"], 0) < self.active_cap(self.tasks[i]["owner"])] if running < limit else []
                # fairness: the session with the fewest running downloads goes first, then oldest
                nxt = min(cands, key=lambda i: per.get(self.tasks[i]["owner"], 0)) if cands else None
                if nxt is None: self.cv.wait(1.0); continue
                self.ctl[nxt] = {"run": threading.Event(), "stop": False}; self.ctl[nxt]["run"].set()
                self._set(self.tasks[nxt], status="FETCHING INFO")
            threading.Thread(target=self._worker, args=(nxt,), daemon=True, name=f"dl-{nxt}").start()

    def shutdown(self):
        self._stop_dispatch = True
        with self.lock:
            for c in self.ctl.values(): c["stop"] = True; c["run"].set()

    def _worker(self, tid):
        t, c = self.tasks[tid], self.ctl[tid]
        s = self.settings_for(t["owner"])
        try:
            outdir = self.dir_for(t["owner"])
            if free_space(outdir) < 200 * 1024 * 1024: raise OSError("No space left on disk")
            if not has_ffmpeg() and (t["mode"] == "audio" or t["mode"] == "video"): raise RuntimeError("ffmpeg not found (searched PATH and the usual install folders)")
            info = None; tries = 0; minimal = False
            while True:
                if c["stop"]: raise engine.DownloadStopped()
                try:
                    info = self._run_once(t, c, s, str(outdir), minimal); break
                except engine.DownloadStopped: raise
                except Exception as e:
                    log.warning("task %s failed (%s): %s", tid, type(e).__name__, engine.error_detail(e)[:300].replace("\n", " | "))
                    # Converting/tagging failed after the media was downloaded: redo it without cover art and embedded subtitles.
                    if "postprocessing" in str(e).lower() and not minimal:
                        minimal = True; self._set(t, status="FETCHING INFO", error="Retrying without cover art…"); continue
                    tries += 1
                    if tries > s["retries"] or not engine.is_retryable(e): raise
                    self._set(t, status="FETCHING INFO", error=f"Retrying ({tries}/{s['retries']})…")
                    for _ in range(int(s["retry_delay"] * 10)):
                        if c["stop"]: raise engine.DownloadStopped()
                        time.sleep(0.1)
            fp = self._final_path(info, t)
            self._set(t, status="COMPLETED", percent=100, filepath=fp, error=None, detail=None, speed=None, eta=None, speed_h=None, eta_h=None)
            size = Path(fp).stat().st_size if fp and Path(fp).exists() else None
            self.history.add({"id": tid, "title": t["title"], "channel": t["channel"], "thumbnail": t["thumbnail"], "url": t["url"], "filepath": fp,
                              "owner": t["owner"], "size": size, "format": Path(fp).suffix.lstrip(".").lower() if fp else None, "mode": t["mode"], "status": "COMPLETED"})
            ws.emit({"type": "completed", "task": self._view(t)}, t["owner"])
        except engine.DownloadStopped:
            self._set(t, status="STOPPED", speed=None, eta=None, speed_h=None, eta_h=None)
        except Exception as e:
            self._set(t, status="ERROR", error=engine.friendly_error(e), detail=engine.error_detail(e), speed=None, eta=None, speed_h=None, eta_h=None)
        finally:
            with self.cv:
                self.ctl.pop(tid, None); self.cv.notify_all()

    def _run_once(self, t, c, s, outdir, minimal=False):
        def wait_gate():
            c["run"].wait()
            if c["stop"]: raise engine.DownloadStopped()

        stream_done: dict[str, int] = {}

        def progress(d):
            wait_gate()  # blocks here while paused; the HTTP stream idles until resumed (may time out on some servers)
            fn = d.get("filename") or "__default__"
            info_d = d.get("info_dict") or {}
            is_audio = info_d.get("vcodec") in (None, "none") and info_d.get("acodec") not in (None, "none")
            if d["status"] == "downloading":
                cur_tot = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                cur_done = d.get("downloaded_bytes") or 0
                prev_bytes = sum(v for k, v in stream_done.items() if k != fn)
                done = prev_bytes + cur_done
                tot = max(t.get("expected_bytes") or 0, prev_bytes + cur_tot) if (cur_tot or t.get("expected_bytes")) else None
                stage = "Downloading"
                with self.lock:
                    t.update(status="DOWNLOADING" if t["status"] != "PAUSED" else "PAUSED", stage=stage, downloaded=done, total=tot,
                             downloaded_h=fmt_bytes(done), total_h=fmt_bytes(tot), percent=round(min(99.9, done / tot * 100), 1) if tot else 0,
                             speed=d.get("speed"), speed_h=(fmt_bytes(d["speed"]) + "/s") if d.get("speed") else None,
                             eta=d.get("eta"), eta_h=fmt_eta(d.get("eta")) if d.get("eta") is not None else None)
                self._emit(t)
            elif d["status"] == "finished":
                stream_done[fn] = d.get("total_bytes") or d.get("downloaded_bytes") or stream_done.get(fn, 0)
                self._emit(t, force=True)

        def pp(d):
            if d["status"] == "started":
                name = d.get("postprocessor", "")
                st = "MERGING" if "Merger" in name else "EMBEDDING METADATA"
                self._set(t, status=st, stage="Merging & Embedding Thumbnail", speed=None, eta=None, speed_h=None, eta_h=None)

        if not t.get("title"):
            self._set(t, status="FETCHING INFO")
        self._set(t, status="DOWNLOADING")
        if minimal: s = {**s, "embed_thumbnail": False, "subtitles": False}
        opts = engine.build_download_opts(t, s, outdir, progress, pp)
        return engine.run_download(t["url"], opts)

    @staticmethod
    def _final_path(info, t):
        if not info: return None
        if info.get("_type") == "playlist": return info.get("requested_downloads", [{}])[0].get("filepath") if info.get("requested_downloads") else None
        rd = info.get("requested_downloads") or []
        return (rd[0].get("filepath") if rd else None) or info.get("filepath")
