"""FastAPI application: hosted multi-session REST + WebSocket + static UI.

Every browser gets an anonymous session (POST /api/session). Queue, history, files, cookies,
preferences and themes are private to that session. Server-wide settings are admin-only
(the machine running the server, or a caller with the admin bearer token)."""
import asyncio, hashlib, hmac, json, os, re, secrets, shutil, subprocess, sys, time, urllib.request, uuid
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator
from . import __version__, cookie_manager, engine, tools
from .config import (APP_HOST, APP_PORT, ASSETS_DIR, AUTH_TOKEN, DATA_DIR, FILE_TTL_HOURS, GLOBAL_KEYS, MAX_ACTIVE_PER_SESSION, MAX_FILESIZE_MB,
                     MAX_PLAYLIST_ITEMS, PREF_KEYS, SECRET, UI_DIR, log, resolve_download_dir, settings, validate_settings)
from .history_manager import HistoryManager
from .media_processor import fmt_bytes, free_space, has_ffmpeg, safe_join
from .queue_manager import QueueManager
from .session_manager import SessionManager
from .websocket_manager import manager as ws

history = HistoryManager()
sessions = SessionManager()
queue: QueueManager | None = None
LOOPBACK = {"127.0.0.1", "::1", "localhost"}
PROXY_HEADERS = ("x-forwarded-for", "x-real-ip", "forwarded")
MAX_BODY = 2_000_000
LINK_TTL = 600


class Limiter:
    def __init__(self, n, per): self.n, self.per, self.hits = n, per, defaultdict(deque)
    def check(self, key):
        now = time.time(); q = self.hits[key]
        while q and now - q[0] > self.per: q.popleft()
        if len(q) >= self.n: raise HTTPException(429, "Too many requests. Please wait a moment and try again.")
        q.append(now)


lim_session, lim_info, lim_dl = Limiter(30, 3600), Limiter(40, 60), Limiter(60, 60)


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "?")


def is_loopback(request: Request) -> bool:
    """True only for the machine itself. Requests relayed by a reverse proxy never count."""
    return bool(request.client) and request.client.host in LOOPBACK and not any(h in request.headers for h in PROXY_HEADERS)


def is_admin(request: Request) -> bool:
    if is_loopback(request): return True
    got = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    return bool(got) and secrets.compare_digest(got, AUTH_TOKEN)


class Ctx:
    def __init__(self, sid, local, admin): self.sid, self.local, self.admin = sid, local, admin


def ctx(request: Request) -> Ctx:
    s = sessions.resolve(request.headers.get("x-session-id"))
    if not s: raise HTTPException(401, "Your session expired. Starting a new one…", headers={"X-Session": "expired"})
    return Ctx(s["id"], s["local"], is_admin(request))


def admin_only(c: Ctx = Depends(ctx)) -> Ctx:
    if not c.admin: raise HTTPException(403, "Only the server owner can do that.")
    return c


def root_dir() -> Path: return resolve_download_dir(settings.get()["download_dir"])


def session_dir(sid: str) -> Path:
    if sessions.is_local(sid): return root_dir()
    d = root_dir() / "sessions" / sid[:16]; d.mkdir(parents=True, exist_ok=True); return d


def effective_settings(sid: str) -> dict:
    s = settings.get(); local = sessions.is_local(sid)
    try: s.update(validate_settings({k: v for k, v in sessions.prefs(sid).items() if k in PREF_KEYS}))
    except ValueError: pass
    s["_cookiefile"] = cookie_manager.path(sid)
    if not local:
        s["cookie_browser"] = "none"  # never read the server owner's browser cookies for remote users
        if MAX_FILESIZE_MB: s["_max_filesize"] = MAX_FILESIZE_MB * 1024 * 1024
        s["_max_playlist"] = MAX_PLAYLIST_ITEMS
    return s


def cleanup_once():
    """Delete expired remote files, expired sessions and their data."""
    removed = 0
    for sid in sessions.purge_expired():
        shutil.rmtree(root_dir() / "sessions" / sid[:16], ignore_errors=True); history.drop_owner(sid); cookie_manager.delete(sid)
        if queue:
            for k in ("all",): queue.clear(k, sid)
    if FILE_TTL_HOURS > 0:
        cutoff = time.time() - FILE_TTL_HOURS * 3600; base = root_dir() / "sessions"
        if base.exists():
            for f in base.rglob("*"):
                try:
                    if f.is_file() and f.stat().st_mtime < cutoff: f.unlink(); removed += 1
                except OSError: pass
        for i in history.list():
            if not sessions.is_local(i.get("owner", "")) and i.get("owner") and i.get("completed_at", 0) < cutoff: history.remove(i["id"], i["owner"])
    return removed


async def maintenance():
    while True:
        await asyncio.sleep(1800)
        try: await run_in_threadpool(cleanup_once)
        except Exception as e: log.warning("cleanup failed: %s", type(e).__name__)


async def heartbeat():
    while True:
        await asyncio.sleep(20); ws.emit({"type": "ping", "t": time.time()})


@asynccontextmanager
async def lifespan(app):
    global queue
    ws.bind_loop(asyncio.get_running_loop())
    queue = QueueManager(history, settings_for=effective_settings, dir_for=session_dir, active_cap=lambda o: 99 if sessions.is_local(o) else MAX_ACTIVE_PER_SESSION)
    app.state.queue = queue
    tasks = [asyncio.create_task(heartbeat()), asyncio.create_task(maintenance())]
    log.info("StreamVault %s ready on %s:%s", __version__, APP_HOST, APP_PORT)
    yield
    for t in tasks: t.cancel()
    queue.shutdown()


app = FastAPI(title="StreamVault API", version=__version__, lifespan=lifespan,
              description="Hosted REST + WebSocket API. Call POST /api/session once, then send the returned token as `X-Session-Id`. Admin calls may also use `Authorization: Bearer <admin token>`.")
app.add_middleware(CORSMiddleware, allow_origin_regex=r"^(https?://(localhost|127\.0\.0\.1)(:\d+)?|capacitor://localhost|app://.*)$",
                   allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["Authorization", "Content-Type", "X-Session-Id"], expose_headers=["X-Session"], allow_credentials=False)


@app.middleware("http")
async def guard(request: Request, call_next):
    if int(request.headers.get("content-length") or 0) > MAX_BODY: return JSONResponse({"detail": "Request too large"}, 413)
    r = await call_next(request); r.headers["X-Content-Type-Options"] = "nosniff"; r.headers["Referrer-Policy"] = "no-referrer"
    if request.url.path.startswith("/ui"): r.headers["Cache-Control"] = "no-cache"
    return r


@app.exception_handler(Exception)
async def unhandled(request, exc):
    log.error("unhandled %s on %s", type(exc).__name__, request.url.path)
    return JSONResponse({"detail": "Something went wrong on the server."}, 500)


class InfoReq(BaseModel): url: str = Field(max_length=4096)
class DownloadReq(BaseModel):
    url: str = Field(max_length=4096); mode: str = Field(pattern="^(video|audio)$")
    # Display-only fields: long captions / CDN thumbnail URLs (TikTok, Instagram, Facebook) must not block a download, so trim instead of rejecting.
    title: str | None = None; channel: str | None = None; thumbnail: str | None = None

    @field_validator("title", mode="before")
    @classmethod
    def _title(cls, v): return v[:300] if isinstance(v, str) else None

    @field_validator("channel", mode="before")
    @classmethod
    def _channel(cls, v): return v[:200] if isinstance(v, str) else None

    @field_validator("thumbnail", mode="before")
    @classmethod
    def _thumb(cls, v): return v if isinstance(v, str) and len(v) <= 2000 else None

    height: int | None = Field(None, ge=144, le=4320); codec: str = Field("any", pattern="^(any|avc1|vp9|av01)$")
    format_id: str | None = Field(None, max_length=64, pattern="^[a-zA-Z0-9_.-]+$")
    expected_bytes: int | None = Field(None, ge=0)
    container: str | None = Field(None, pattern="^(mp4|mkv|webm)$"); audio_format: str | None = Field(None, pattern="^(mp3|m4a|original)$")
    bitrate: str | None = Field(None, pattern="^(320|256|192|128)$"); playlist: bool = False
class ClearReq(BaseModel): kind: str = "completed"
class ThemeReq(BaseModel): id: str | None = Field(None, max_length=60); name: str = Field(max_length=60); vars: dict


@app.post("/api/session")
def new_session(request: Request):
    local = is_loopback(request)
    if local:
        # The owner's own machine (desktop exe / local browser) always gets the same persistent session,
        # so history survives restarts even if the app's port or storage changes.
        f = DATA_DIR / "local_session.txt"
        tok = f.read_text().strip() if f.exists() else ""
        if not tok or not sessions.resolve(tok):
            tok = sessions.create(True); f.write_text(tok)
            try: os.chmod(f, 0o600)
            except OSError: pass
        return {"token": tok, "local": True, "admin": True}
    lim_session.check(client_ip(request))
    return {"token": sessions.create(False), "local": False, "admin": is_admin(request)}


@app.get("/api/health")
def health():
    return {"ok": True, "ready": queue is not None, "version": __version__, "ffmpeg": has_ffmpeg(), "js_runtime": bool(tools.js_runtimes())}


@app.get("/api/config")
def config(request: Request, c: Ctx = Depends(ctx)):
    out = {"version": __version__, "ffmpeg": has_ffmpeg(), "js_runtime": bool(tools.js_runtimes()), "local": c.local, "admin": c.admin, "retention_hours": 0 if c.local else FILE_TTL_HOURS,
           "max_playlist": None if c.local else MAX_PLAYLIST_ITEMS, "cookies": bool(cookie_manager.path(c.sid))}
    if c.admin:
        d = root_dir(); out.update({"download_dir": str(d), "free_bytes": free_space(d), "free_h": fmt_bytes(free_space(d)), "ytdlp": engine.ytdlp_version(), "platform": sys.platform})
    return out


@app.post("/api/info")
async def info(req: InfoReq, c: Ctx = Depends(ctx)):
    lim_info.check(c.sid)
    try:
        url = engine.validate_url(req.url)
        if not c.admin: await run_in_threadpool(engine.assert_public, url)
    except ValueError as e: raise HTTPException(422, str(e))
    try: return await run_in_threadpool(engine.fetch_info, url, effective_settings(c.sid))
    except Exception as e:
        detail = engine.error_detail(e)
        log.warning("info failed: %s", detail[:300].replace("\n", " | "))
        msg = engine.friendly_error(e)
        raise HTTPException(502, msg + (f"\n\nDetails: {detail[:400]}" if c.admin else ""))


@app.post("/api/download", status_code=202)
async def download(req: DownloadReq, c: Ctx = Depends(ctx)):
    lim_dl.check(c.sid)
    try:
        url = engine.validate_url(req.url)
        if not c.admin: await run_in_threadpool(engine.assert_public, url)
    except ValueError as e: raise HTTPException(422, str(e))
    p = req.model_dump(); p["url"] = url; s = effective_settings(c.sid)
    p["container"] = p["container"] or s["container"]; p["audio_format"] = p["audio_format"] or s["audio_format"]; p["bitrate"] = p["bitrate"] or s["audio_bitrate"]
    try: task, created = queue.submit(p, c.sid)
    except ValueError as e: raise HTTPException(429, str(e))
    return JSONResponse({"task": task, "duplicate": not created}, 202 if created else 200)


@app.get("/api/queue")
def get_queue(c: Ctx = Depends(ctx)): return {"tasks": queue.snapshot(c.sid)}


@app.get("/api/history")
def get_history(c: Ctx = Depends(ctx)):
    items = history.list(c.sid)
    for i in items:
        i.pop("owner", None)
        if not c.admin: i.pop("filepath", None)  # never reveal server paths to remote users
    return {"items": items}


@app.delete("/api/history/{id_}")
def delete_history(id_: str, c: Ctx = Depends(ctx)):
    """Removes only the history entry; the file stays until it expires or is deleted from the library."""
    history.remove(id_, c.sid); return {"ok": True}


@app.get("/api/library")
def library(q: str = "", sort: str = Query("date", pattern="^(date|name|size)$"), fmt: str = "", mode: str = "", c: Ctx = Depends(ctx)):
    items = []
    for i in history.list(c.sid):
        fp = i.get("filepath"); exists = bool(fp) and Path(fp).exists(); i["exists"] = exists; i.pop("owner", None)
        if exists: i["size"] = Path(fp).stat().st_size
        i.pop("filepath", None) if not c.admin else None
        items.append(i)
    if q: items = [i for i in items if q.lower() in (i.get("title") or "").lower() or q.lower() in (i.get("channel") or "").lower()]
    if fmt: items = [i for i in items if i.get("format") == fmt]
    if mode: items = [i for i in items if i.get("mode") == mode]
    key = {"date": lambda i: -i.get("completed_at", 0), "name": lambda i: (i.get("title") or "").lower(), "size": lambda i: -(i.get("size") or 0)}[sort]
    return {"items": sorted(items, key=key)}


def task_action(fn, tid, c):
    try: fn(tid, c.sid)
    except KeyError: raise HTTPException(404, "Task not found")
    except ValueError as e: raise HTTPException(409, str(e))
    return {"ok": True}


@app.post("/api/task/{tid}/pause")
def pause(tid: str, c: Ctx = Depends(ctx)): return task_action(queue.pause, tid, c)
@app.post("/api/task/{tid}/resume")
def resume(tid: str, c: Ctx = Depends(ctx)): return task_action(queue.resume, tid, c)
@app.post("/api/task/{tid}/stop")
def stop(tid: str, c: Ctx = Depends(ctx)): return task_action(queue.stop, tid, c)
@app.post("/api/task/{tid}/retry")
def retry(tid: str, c: Ctx = Depends(ctx)): return task_action(queue.retry, tid, c)
@app.delete("/api/task/{tid}")
def remove(tid: str, c: Ctx = Depends(ctx)): return task_action(queue.remove, tid, c)


@app.post("/api/queue/clear")
def clear(req: ClearReq, c: Ctx = Depends(ctx)):
    try: return {"removed": queue.clear(req.kind, c.sid)}
    except ValueError as e: raise HTTPException(422, str(e))


@app.post("/api/cookies/upload")
async def upload_cookies(file: UploadFile = File(...), c: Ctx = Depends(ctx)):
    raw = await file.read(cookie_manager.MAX_BYTES + 1)
    try: return cookie_manager.save(c.sid, raw)
    except ValueError as e: raise HTTPException(422, str(e))


@app.delete("/api/cookies")
def delete_cookies(c: Ctx = Depends(ctx)): cookie_manager.delete(c.sid); return {"ok": True}


def visible_settings(c: Ctx) -> dict:
    s = effective_settings(c.sid)
    return {k: v for k, v in s.items() if not k.startswith("_") and (c.admin or k in PREF_KEYS)}


@app.get("/api/settings")
def get_settings(c: Ctx = Depends(ctx)): return visible_settings(c)


@app.put("/api/settings")
def put_settings(patch: dict, c: Ctx = Depends(ctx)):
    try: clean = validate_settings(patch)
    except ValueError as e: raise HTTPException(422, str(e))
    g = {k: v for k, v in clean.items() if k in GLOBAL_KEYS}; p = {k: v for k, v in clean.items() if k in PREF_KEYS}
    if g and not c.admin: raise HTTPException(403, "Server settings can only be changed by the server owner.")
    if "download_dir" in g:
        try: resolve_download_dir(g["download_dir"])
        except OSError: raise HTTPException(422, "Can't create or write to that folder")
    if g: settings.update(g)
    if p: sessions.set_prefs(c.sid, p)
    with queue.cv: queue.cv.notify_all()
    return visible_settings(c)


@app.get("/api/themes")
def get_themes(c: Ctx = Depends(ctx)): return {"themes": sessions.themes(c.sid)}


@app.post("/api/themes")
def save_theme(t: ThemeReq, c: Ctx = Depends(ctx)):
    if len(json.dumps(t.vars)) > 8000: raise HTTPException(422, "Theme is too large")
    if not all(isinstance(k, str) and re.fullmatch(r"--[a-z0-9-]{1,40}", k) and isinstance(v, (str, int, float)) and len(str(v)) < 120 for k, v in t.vars.items()):
        raise HTTPException(422, "Theme contains invalid variables")
    themes = sessions.themes(c.sid); tid = t.id if t.id and re.fullmatch(r"[a-z0-9-]{1,60}", t.id) else "custom-" + uuid.uuid4().hex[:8]
    themes = [x for x in themes if x["id"] != tid] + [{"id": tid, "name": t.name, "vars": t.vars}]
    if len(themes) > 30: raise HTTPException(422, "You can keep up to 30 custom themes")
    sessions.set_themes(c.sid, themes); return {"id": tid}


@app.delete("/api/themes/{tid}")
def delete_theme(tid: str, c: Ctx = Depends(ctx)):
    sessions.set_themes(c.sid, [x for x in sessions.themes(c.sid) if x["id"] != tid]); return {"ok": True}


def library_file(id_: str, sid: str) -> Path:
    item = history.get(id_, sid)
    if not item or not item.get("filepath"): raise HTTPException(404, "File not found")
    base = session_dir(sid); fp = Path(item["filepath"])
    try: safe = safe_join(base, str(fp.resolve().relative_to(base.resolve())))
    except ValueError: raise HTTPException(403, "File is outside your download folder")
    if not safe.exists(): raise HTTPException(404, "This file has expired or was removed from the server")
    return safe


@app.get("/api/file/{id_}")
def get_file(id_: str, c: Ctx = Depends(ctx)):
    p = library_file(id_, c.sid); return FileResponse(p, filename=p.name)


def sign(id_, owner, exp, inline): return hmac.new(SECRET, f"{id_}|{owner}|{exp}|{inline}".encode(), hashlib.sha256).hexdigest()


@app.get("/api/file-link/{id_}")
def file_link(id_: str, inline: int = 0, c: Ctx = Depends(ctx)):
    """Short-lived signed link so phones can save/stream via a plain navigation (no headers needed)."""
    library_file(id_, c.sid); exp = int(time.time()) + LINK_TTL; inline = 1 if inline else 0
    return {"url": f"/api/dl/{id_}?o={c.sid}&e={exp}&i={inline}&s={sign(id_, c.sid, exp, inline)}"}


@app.get("/api/dl/{id_}")
def get_file_signed(id_: str, o: str = "", e: int = 0, i: int = 0, s: str = ""):
    if e < time.time() or not hmac.compare_digest(s, sign(id_, o, e, i)): raise HTTPException(403, "This link expired. Tap save again.")
    p = library_file(id_, o)
    return FileResponse(p, filename=p.name, content_disposition_type="inline" if i else "attachment")


@app.delete("/api/library/{id_}")
def delete_file(id_: str, c: Ctx = Depends(ctx)):
    if not history.get(id_, c.sid): raise HTTPException(404, "Item not found")
    try: library_file(id_, c.sid).unlink(missing_ok=True)
    except HTTPException as e:
        if e.status_code != 404: raise
    history.remove(id_, c.sid); return {"ok": True}


@app.post("/api/library/{id_}/open")
def open_folder(id_: str, request: Request, c: Ctx = Depends(admin_only)):
    if not is_loopback(request): raise HTTPException(403, "Only available on the server machine")
    p = library_file(id_, c.sid)
    if sys.platform == "win32": subprocess.Popen(["explorer", "/select,", str(p)])
    elif sys.platform == "darwin": subprocess.Popen(["open", "-R", str(p)])
    else: subprocess.Popen(["xdg-open", str(p.parent)])
    return {"ok": True}


@app.get("/api/fs/dirs")
def list_dirs(request: Request, path: str = "", c: Ctx = Depends(admin_only)):
    if not is_loopback(request): raise HTTPException(403, "Folder browsing is only available on the server machine")
    if not path:
        roots = [f"{d}:\\" for d in "CDEFGHIJ" if Path(f"{d}:\\").exists()] if sys.platform == "win32" else ["/"]
        return {"path": "", "parent": None, "dirs": [{"name": r, "path": r} for r in roots]}
    p = Path(path).resolve()
    if not p.is_dir(): raise HTTPException(404, "Folder not found")
    try: dirs = sorted([d for d in p.iterdir() if d.is_dir() and not d.name.startswith(".")], key=lambda d: d.name.lower())
    except PermissionError: raise HTTPException(403, "Can't open that folder")
    return {"path": str(p), "parent": str(p.parent) if p.parent != p else "", "dirs": [{"name": d.name, "path": str(d)} for d in dirs[:500]]}


@app.get("/api/ytdlp/version")
async def ytdlp_latest(c: Ctx = Depends(admin_only)):
    def fetch():
        with urllib.request.urlopen("https://pypi.org/pypi/yt-dlp/json", timeout=8) as r: return json.load(r)["info"]["version"]
    try: latest = await run_in_threadpool(fetch)
    except Exception: return {"installed": engine.ytdlp_version(), "latest": None, "error": "Couldn't reach PyPI"}
    return {"installed": engine.ytdlp_version(), "latest": latest, "update_available": latest != engine.ytdlp_version()}


@app.get("/api/diagnostics")
async def diagnostics(download: int = 0, c: Ctx = Depends(admin_only)):
    from .diagnose import run_checks
    return {"checks": await run_in_threadpool(run_checks, bool(download))}


@app.post("/api/ytdlp/update")
async def ytdlp_update(request: Request, c: Ctx = Depends(admin_only)):
    if not is_loopback(request): raise HTTPException(403, "Only available on the server machine")
    if getattr(sys, "frozen", False): raise HTTPException(409, "This packaged app bundles yt-dlp. Install the latest Studio release to update it.")
    def go():
        r = subprocess.run([sys.executable, "-m", "pip", "install", "-U", "yt-dlp[default]"], capture_output=True, text=True, timeout=300)
        return r.returncode, (r.stdout + r.stderr)[-600:]
    try: code, tail = await run_in_threadpool(go)
    except Exception as e: raise HTTPException(500, f"Update failed: {type(e).__name__}")
    if code != 0: raise HTTPException(500, "Update failed:\n" + tail)
    return {"ok": True, "message": "yt-dlp was updated. Restart Studio to use the new version."}


@app.websocket("/ws/progress")
async def progress_ws(sock: WebSocket):
    """First message must be {"type":"auth","token":<session token>} so tokens never appear in URLs."""
    await sock.accept()
    try:
        msg = json.loads(await asyncio.wait_for(sock.receive_text(), 8)); s = sessions.resolve(msg.get("token")) if msg.get("type") == "auth" else None
    except Exception: s = None
    if not s: await sock.close(code=4401); return
    ws.register(sock, s["id"])
    try:
        await sock.send_text(json.dumps({"type": "snapshot", "tasks": queue.snapshot(s["id"])}))
        while True: await sock.receive_text()  # clients answer pings; keeps the socket alive
    except (WebSocketDisconnect, RuntimeError): pass
    finally: ws.disconnect(sock)


@app.get("/")
def index(): return RedirectResponse("/ui/index.html")


app.mount("/ui", StaticFiles(directory=str(UI_DIR), html=True), name="ui")
if ASSETS_DIR.exists(): app.mount("/assets", StaticFiles(directory=str(ASSETS_DIR)), name="assets")


def run():
    import uvicorn
    uvicorn.run(app, host=APP_HOST, port=APP_PORT, log_level="info", proxy_headers=False, use_colors=False)


if __name__ == "__main__":
    run()
