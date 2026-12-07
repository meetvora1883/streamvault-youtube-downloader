(function (S) {
  const handlers = new Map(); const status = new Set(); let sock = null, tries = 0, timer = null, wanted = false, lastBeat = 0, watchdog = null;
  const ws = S.ws = {
    connected: false,
    on(type, fn) { if (!handlers.has(type)) handlers.set(type, new Set()); handlers.get(type).add(fn); return () => handlers.get(type).delete(fn); },
    onStatus(fn) { status.add(fn); return () => status.delete(fn); },
    _emit(m) { (handlers.get(m.type) || []).forEach((f) => f(m)); },
    connect() {
      wanted = true;
      if (S.native && S.native.active) { set(true); setTimeout(() => ws._emit({ type: 'snapshot', tasks: S.native.snapshot() }), 0); return; } // in-app engine: no socket needed if (sock && sock.readyState <= 1) return; // idempotent: never two live sockets
      const base = S.api.base || location.origin; const url = base.replace(/^http/, 'ws') + '/ws/progress';
      try { sock = new WebSocket(url); } catch { return schedule(); }
      sock.onopen = () => { tries = 0; lastBeat = Date.now(); try { sock.send(JSON.stringify({ type: 'auth', token: S.api.session })); } catch { } set(true); };
      sock.onmessage = (e) => { lastBeat = Date.now(); let m; try { m = JSON.parse(e.data); } catch { return; } if (m.type === 'ping') { try { sock.send('pong'); } catch { } return; } (handlers.get(m.type) || []).forEach((f) => f(m)); };
      sock.onclose = (ev) => { set(false); sock = null; if (ev && ev.code === 4401) S.api.ensureSession(true).catch(() => { }); if (wanted) schedule(); };
      sock.onerror = () => { try { sock.close(); } catch { } };
      clearInterval(watchdog); watchdog = setInterval(() => { if (sock && Date.now() - lastBeat > 55000) try { sock.close(); } catch { } }, 10000);
    },
    reconnect() { ws.close(); ws.connect(); },
    close() { wanted = false; clearTimeout(timer); clearInterval(watchdog); if (sock) { sock.onclose = null; try { sock.close(); } catch { } sock = null; } set(false); }
  };
  function set(v) { if (ws.connected !== v) { ws.connected = v; status.forEach((f) => f(v)); } }
  function schedule() { clearTimeout(timer); timer = setTimeout(ws.connect, Math.min(15000, 800 * 2 ** tries++)); }
  addEventListener('beforeunload', () => ws.close());
})(window.Studio);
