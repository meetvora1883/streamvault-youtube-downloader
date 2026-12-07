import threading, time
from pathlib import Path
import pytest
from src.backend import engine, media_processor as mp, config
from src.backend.history_manager import HistoryManager
from src.backend.queue_manager import QueueManager


def test_settings_validation():
    assert config.validate_settings({"max_concurrent": 3}) == {"max_concurrent": 3}
    for bad in ({"nope": 1}, {"max_concurrent": 99}, {"container": "avi"}, {"output_template": "../x"}, {"proxy": "ftp://x"}, {"playlist": "yes"}):
        with pytest.raises(ValueError): config.validate_settings(bad)


def test_formatting():
    assert mp.fmt_bytes(412.5 * 1024 ** 2) == "412.5 MB" and mp.fmt_bytes(2.4 * 1024 ** 3) == "2.40 GB"
    assert mp.fmt_eta(4350) == "1h 12m 30s"
    assert mp.audio_size_estimate(60, 320) == 2_400_000


def test_safe_join(tmp_path):
    assert mp.safe_join(tmp_path, "a.mp4").parent == tmp_path.resolve()
    with pytest.raises(ValueError): mp.safe_join(tmp_path, "../evil")


def test_matrix_uses_estimates_not_na():
    info = {"duration": 100, "formats": [
        {"height": 2160, "vcodec": "vp09", "acodec": "none", "fps": 30, "tbr": 8000, "ext": "webm"},
        {"height": 1080, "vcodec": "avc1", "acodec": "none", "fps": 60, "filesize": 50_000_000, "ext": "mp4"},
        {"height": 720, "vcodec": "avc1", "acodec": "mp4a", "fps": 30, "ext": "mp4"},  # no size info at all
        {"vcodec": "none", "acodec": "opus", "abr": 128, "filesize": 1_600_000}]}
    m = engine.build_matrix(info)
    assert [r["label"] for r in m] == ["4K", "1080p", "720p"]
    assert m[0]["estimated"] and m[0]["size"] == int(8000 * 1000 / 8 * 100) + 1_600_000
    assert not m[1]["estimated"]


def test_format_selector_and_opts():
    assert "height<=1080" in engine.format_selector({"mode": "video", "height": 1080, "codec": "any"})
    assert "vcodec^=avc1" in engine.format_selector({"mode": "video", "height": None, "codec": "avc1"})
    o = engine.build_download_opts({"mode": "audio", "audio_format": "mp3", "bitrate": "256"}, config.DEFAULT_SETTINGS, "/tmp", lambda d: 0, lambda d: 0)
    assert {"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": "256"} in o["postprocessors"]


def test_url_validation():
    assert engine.validate_url(" https://youtu.be/abc ") == "https://youtu.be/abc"
    for bad in ("", "javascript:alert(1)", "file:///etc/passwd", "https://"): 
        with pytest.raises(ValueError): engine.validate_url(bad)


@pytest.fixture
def q(tmp_path, monkeypatch):
    qm = QueueManager(HistoryManager(tmp_path / "h.json"), tmp_path / "q.json", autostart=False)
    return qm


P = {"url": "https://x.test/v", "mode": "video", "height": 720, "codec": "any", "container": "mp4", "title": "T"}


def test_submit_dedupes_and_ids(q):
    a, created = q.submit(P); b, created2 = q.submit(P)
    assert created and not created2 and a["id"] == b["id"]
    c, created3 = q.submit({**P, "height": 480}); assert created3 and c["id"] != a["id"]


def test_state_transitions(q):
    t, _ = q.submit(P); tid = t["id"]
    q.pause(tid); assert q.tasks[tid]["status"] == "PAUSED"
    q.resume(tid); assert q.tasks[tid]["status"] == "QUEUED"
    q.stop(tid); assert q.tasks[tid]["status"] == "STOPPED"
    q.retry(tid); assert q.tasks[tid]["status"] == "QUEUED"
    with pytest.raises(ValueError): q.retry(tid)
    q.stop(tid); assert q.clear("stopped") == 1 and not q.tasks


def test_persistence_and_recovery(tmp_path):
    h = HistoryManager(tmp_path / "h.json"); q1 = QueueManager(h, tmp_path / "q.json", autostart=False)
    t, _ = q1.submit(P); q1.tasks[t["id"]]["status"] = "DOWNLOADING"; q1._save()
    q2 = QueueManager(h, tmp_path / "q.json", autostart=False)
    assert q2.tasks[t["id"]]["status"] == "QUEUED"


def test_worker_pause_resume_and_stop(tmp_path, monkeypatch):
    """Drives the real worker with a fake yt-dlp that calls the progress hook."""
    monkeypatch.setattr("src.backend.queue_manager.has_ffmpeg", lambda: True)
    monkeypatch.setattr("src.backend.queue_manager.resolve_download_dir", lambda v=None: tmp_path)
    out = tmp_path / "file.mp4"; seen = []

    def fake_run(url, opts):
        hook = opts["progress_hooks"][0]
        for i in range(1, 6):
            hook({"status": "downloading", "downloaded_bytes": i * 100, "total_bytes": 500, "speed": 1000, "eta": 5 - i}); seen.append(i); time.sleep(0.05)
        out.write_bytes(b"x"); return {"requested_downloads": [{"filepath": str(out)}]}
    monkeypatch.setattr("src.backend.queue_manager.engine.run_download", fake_run)
    qm = QueueManager(HistoryManager(tmp_path / "h.json"), tmp_path / "q.json", autostart=True)
    t, _ = qm.submit(P)
    deadline = time.time() + 10
    while time.time() < deadline and qm.tasks[t["id"]]["status"] != "COMPLETED": time.sleep(0.05)
    assert qm.tasks[t["id"]]["status"] == "COMPLETED" and qm.history.get(t["id"])["size"] == 1
    # stop while running
    t2, _ = qm.submit({**P, "height": 360}); seen.clear()
    while not seen: time.sleep(0.01)
    qm.pause(t2["id"]); time.sleep(0.2); n = len(seen); time.sleep(0.2)
    assert len(seen) <= n + 1 and qm.tasks[t2["id"]]["status"] == "PAUSED"
    qm.stop(t2["id"]); time.sleep(0.5)
    assert qm.tasks[t2["id"]]["status"] == "STOPPED"; qm.shutdown()


def test_sessions_and_isolation(tmp_path):
    from src.backend.session_manager import SessionManager
    sm = SessionManager(tmp_path / "s.json"); a, b = sm.create(False), sm.create(True)
    ra, rb = sm.resolve(a), sm.resolve(b)
    assert ra and rb and ra["id"] != rb["id"] and not ra["local"] and rb["local"]
    assert sm.resolve("bogus") is None and sm.resolve(None) is None
    sm.set_prefs(ra["id"], {"container": "mkv"}); assert sm.prefs(rb["id"]) == {}
    h = HistoryManager(tmp_path / "h.json"); q = QueueManager(h, tmp_path / "q.json", autostart=False)
    ta, _ = q.submit(P, ra["id"]); tb, created = q.submit(P, rb["id"])
    assert created and ta["id"] != tb["id"]  # same URL, different sessions: no dedupe across users
    assert [t["id"] for t in q.snapshot(ra["id"])] == [ta["id"]]
    for fn in (q.pause, q.stop, q.remove, q.retry):
        with pytest.raises(KeyError): fn(ta["id"], rb["id"])  # other sessions can't touch it
    q.stop(ta["id"], ra["id"]); assert q.clear("stopped", rb["id"]) == 0 and q.clear("stopped", ra["id"]) == 1
    h.add({"id": "x", "owner": ra["id"], "title": "t"}); assert h.get("x", rb["id"]) is None and h.get("x", ra["id"])


def test_local_session_never_expires(tmp_path):
    from src.backend.session_manager import SessionManager
    sm = SessionManager(tmp_path / "s.json"); loc, rem = sm.create(True), sm.create(False)
    for v in sm._d.values(): v["seen"] = 0  # idle for decades
    assert sm.resolve(loc) is not None and sm.resolve(rem) is None


def test_per_session_queue_limit(tmp_path, monkeypatch):
    monkeypatch.setattr("src.backend.queue_manager.MAX_QUEUE_PER_SESSION", 2)
    q = QueueManager(HistoryManager(tmp_path / "h.json"), tmp_path / "q.json", autostart=False)
    q.submit({**P, "height": 144}, "u1"); q.submit({**P, "height": 240}, "u1")
    with pytest.raises(ValueError): q.submit({**P, "height": 360}, "u1")
    q.submit({**P, "height": 360}, "u2")  # another user is unaffected


def test_ssrf_guard():
    for bad in ("http://127.0.0.1/x", "http://localhost/x", "http://169.254.169.254/latest", "http://10.0.0.5/a", "http://[::1]/x"):
        with pytest.raises(ValueError): engine.assert_public(bad)


def test_cookies_are_per_session(tmp_path, monkeypatch):
    from src.backend import cookie_manager as cm
    monkeypatch.setattr("src.backend.cookie_manager.COOKIE_DIR", tmp_path)
    line = b".example.com\tTRUE\t/\tFALSE\t0\tname\tvalue\n"
    assert cm.save("abc", line)["entries"] == 1 and cm.path("abc") and cm.path("def") is None
    with pytest.raises(ValueError): cm.save("abc", b"junk")
    with pytest.raises(ValueError): cm.path("../evil")


def test_errors_are_explained():
    js = engine.DownloadFailed("ERROR: Requested format is not available", ["WARNING: [youtube] n challenge solving failed: no JS runtime found"])
    assert "JavaScript runtime" in engine.friendly_error(js)  # the warning explains the real cause
    assert "Requested format" in engine.error_detail(js) and "n challenge" in engine.error_detail(js)
    assert "update yt-dlp" in engine.friendly_error(Exception("ERROR: Requested format is not available")).lower()
    assert "403" in engine.friendly_error(Exception("HTTP Error 403: Forbidden"))
    assert "Details" in engine.friendly_error(Exception("something odd"))  # never a dead-end message
    assert not engine.is_retryable(Exception("Requested format is not available")) and engine.is_retryable(Exception("connection reset"))


def test_format_selector_prefers_compatible_audio():
    assert "bestaudio[ext=m4a]" in engine.format_selector({"mode": "video", "height": None, "codec": "any", "container": "mp4"})
    assert "[ext=webm]" in engine.format_selector({"mode": "video", "height": 720, "codec": "any", "container": "webm"})
    assert engine.format_selector({"mode": "video", "height": None, "codec": "any", "container": "mkv"}).startswith("bestvideo+bestaudio")


def test_tool_discovery_without_path(tmp_path, monkeypatch):
    from src.backend import tools
    name = "faketool-xyz"; (tmp_path / (name + (".exe" if __import__("os").name == "nt" else ""))).write_text("x")
    assert tools.find_tool(name) is None
    monkeypatch.setenv("FFMPEG_LOCATION", str(tmp_path))
    assert tools.find_tool(name) is not None


def _worker_env(tmp_path, monkeypatch, fake_run, **s):
    monkeypatch.setattr("src.backend.queue_manager.has_ffmpeg", lambda: True)
    monkeypatch.setattr("src.backend.queue_manager.resolve_download_dir", lambda v=None: tmp_path)
    monkeypatch.setattr("src.backend.queue_manager.engine.run_download", fake_run)
    qm = QueueManager(HistoryManager(tmp_path / "h.json"), tmp_path / "q.json", autostart=True, settings_for=lambda o: {**config.DEFAULT_SETTINGS, "retry_delay": 0, **s})
    t, _ = qm.submit(P)
    end = time.time() + 10
    while time.time() < end and qm.tasks[t["id"]]["status"] not in ("COMPLETED", "ERROR"): time.sleep(0.05)
    qm.shutdown(); return qm, qm.tasks[t["id"]]


def test_fallback_when_cover_art_embedding_fails(tmp_path, monkeypatch):
    calls = []; out = tmp_path / "v.mp4"
    def fake_run(url, opts):
        keys = [p["key"] for p in opts["postprocessors"]]; calls.append(keys)
        if "EmbedThumbnail" in keys: raise engine.DownloadFailed("ERROR: Postprocessing: Unable to embed thumbnail")
        out.write_bytes(b"x"); return {"requested_downloads": [{"filepath": str(out)}]}
    qm, t = _worker_env(tmp_path, monkeypatch, fake_run)
    assert t["status"] == "COMPLETED" and len(calls) == 2 and "EmbedThumbnail" in calls[0] and "EmbedThumbnail" not in calls[1]


def test_hopeless_errors_fail_fast_with_details(tmp_path, monkeypatch):
    calls = []
    def fake_run(url, opts): calls.append(1); raise engine.DownloadFailed("ERROR: Requested format is not available", ["WARNING: no JS runtime"])
    qm, t = _worker_env(tmp_path, monkeypatch, fake_run, retries=3)
    assert t["status"] == "ERROR" and len(calls) == 1  # no pointless retries
    assert "JavaScript runtime" in t["error"] and "no JS runtime" in t["detail"]


def test_transient_errors_are_retried(tmp_path, monkeypatch):
    calls = []; out = tmp_path / "v.mp4"
    def fake_run(url, opts):
        calls.append(1)
        if len(calls) < 3: raise engine.DownloadFailed("ERROR: connection reset by peer")
        out.write_bytes(b"x"); return {"requested_downloads": [{"filepath": str(out)}]}
    qm, t = _worker_env(tmp_path, monkeypatch, fake_run, retries=3)
    assert t["status"] == "COMPLETED" and len(calls) == 3


def test_diagnostics_never_crash():
    from src.backend.diagnose import run_checks
    res = run_checks(False); assert res and all({"name", "ok", "detail"} <= set(r) for r in res)


def test_api_surface():
    pytest.importorskip("fastapi"); pytest.importorskip("httpx")
    from fastapi.testclient import TestClient
    from src.backend.main import app
    with TestClient(app, client=("203.0.113.9", 5000)) as c:  # a remote phone
        assert c.get("/api/health").json()["ready"]
        assert c.get("/api/queue").status_code == 401  # no session yet
        tok = c.post("/api/session").json()["token"]; H = {"X-Session-Id": tok}
        cfg = c.get("/api/config", headers=H).json()
        assert not cfg["admin"] and "download_dir" not in cfg and "token" not in cfg
        assert c.put("/api/settings", json={"proxy": "http://x"}, headers=H).status_code == 403  # server setting
        assert c.put("/api/settings", json={"container": "mkv"}, headers=H).json()["container"] == "mkv"
        assert "proxy" not in c.get("/api/settings", headers=H).json()
        assert c.post("/api/info", json={"url": "nope"}, headers=H).status_code == 422
        long = c.post("/api/download", json={"url": "https://example.com/v", "mode": "video", "title": "x" * 900, "thumbnail": "https://cdn/" + "y" * 3000}, headers=H)
        assert long.status_code in (202, 422) and (long.status_code != 422 or "url" in str(long.json()))  # long captions/thumbnail URLs must not be rejected
        assert c.post("/api/info", json={"url": "http://127.0.0.1/x"}, headers=H).status_code == 422
        assert c.post("/api/task/zzz/pause", headers=H).status_code == 404
        assert c.get("/api/file/missing", headers=H).status_code == 404
        assert c.get("/api/dl/x?o=a&e=1&i=0&s=bad").status_code == 403
        assert c.get("/api/fs/dirs", headers=H).status_code == 403
        r = c.post("/api/themes", json={"name": "T", "vars": {"--bg": "#000"}}, headers=H); assert r.status_code == 200
        tok2 = c.post("/api/session").json()["token"]
        assert c.get("/api/themes", headers={"X-Session-Id": tok2}).json()["themes"] == []  # themes are private
        assert c.post("/api/themes", json={"name": "T", "vars": {"bad key": "x"}}, headers=H).status_code == 422
        assert c.post("/api/cookies/upload", files={"file": ("c.txt", b"junk")}, headers=H).status_code == 422
        with c.websocket_connect("/ws/progress") as w:
            w.send_json({"type": "auth", "token": tok}); assert w.receive_json()["type"] == "snapshot"
    with TestClient(app, client=("127.0.0.1", 5000)) as local:
        t = local.post("/api/session").json(); assert t["local"] and t["admin"]
        assert "download_dir" in local.get("/api/config", headers={"X-Session-Id": t["token"]}).json()


def test_sabr_403_fallback(monkeypatch):
    seen_opts = []

    class FakeYDL:
        def __init__(self, opts):
            self.opts = opts
            seen_opts.append(opts)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def extract_info(self, url, download=False):
            if len(seen_opts) == 1:
                raise RuntimeError("ERROR: unable to download video data: HTTP Error 403: Forbidden")
            return {"id": "woIl5jRchYo", "requested_downloads": [{"filepath": "/tmp/out.mp4"}]}

    class FakeModule:
        YoutubeDL = FakeYDL

    monkeypatch.setattr(engine, "_ydl", lambda: FakeModule)
    res = engine.run_download("https://www.youtube.com/watch?v=woIl5jRchYo", {"logger": engine.YtLog()})
    assert res["id"] == "woIl5jRchYo"
    assert len(seen_opts) == 2
    yt_ea = seen_opts[1]["extractor_args"]["youtube"]
    assert "tv_embedded" not in yt_ea["player_client"]
    assert "formats" not in yt_ea
    assert yt_ea["player_client"] == ["default", "android", "web_embedded"]
