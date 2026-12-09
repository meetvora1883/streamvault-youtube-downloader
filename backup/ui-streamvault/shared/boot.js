(function (S) {
  const { $, $$, h, esc, icon } = S; const I = S._internal; const A = I.A;
  let retryTimer = null, booted = false, starting = false, bootPromise = null;

  const STAGES = [
    { id: 'native_engine', label: 'Native Android Engine' },
    { id: 'local_db', label: 'Local Database' },
    { id: 'download_mgr', label: 'Download Manager' },
    { id: 'ytdlp', label: 'yt-dlp Runtime' },
    { id: 'quickjs', label: 'QuickJS' },
    { id: 'ffmpeg', label: 'FFmpeg' },
    { id: 'auth', label: 'Authentication State' },
    { id: 'ui', label: 'Application Interface' }
  ];

  const bootState = {
    stages: {},
    timings: {},
    startedAt: 0,
    finishedAt: 0
  };

  function emitBootState(isBooting) {
    document.body.classList.toggle('sv-booting', !!isBooting);
    document.dispatchEvent(new CustomEvent('sv-boot-state', { detail: { booting: !!isBooting } }));
  }

  function logBootMetric(stage, detail) {
    document.dispatchEvent(new CustomEvent('sv-devlog', {
      detail: {
        ts: Date.now(),
        elapsed: `+${((performance.now() - bootState.startedAt) / 1000).toFixed(2)}s`,
        taskId: 'boot',
        category: 'startup',
        stage,
        detail
      }
    }));
  }

  function ensureBootScreen() {
    let el = $('#sv-boot-screen');
    if (el) return el;
    const rows = STAGES.map((st) =>
      `<div class="sv-boot-stage pending" data-stage="${st.id}"><div class="sv-boot-stage-l"><span class="sv-boot-dot"></span><span>${esc(st.label)}</span></div><span class="sv-boot-stage-ms">Pending</span></div>`
    ).join('');
    el = h(`<div id="sv-boot-screen" class="sv-boot" role="status" aria-live="polite"><div class="sv-boot-card"><div class="sv-boot-head"><span class="logo-mark"></span><div><div class="sv-boot-title">Initializing StreamVault</div><div class="sv-boot-sub" id="sv-boot-sub">Preparing on-device engine…</div></div></div><div class="sv-boot-bar"><div class="sv-boot-bar-fill" id="sv-boot-fill"></div></div><div class="sv-boot-stages">${rows}</div><div id="sv-boot-err-box" hidden></div></div></div>`);
    document.body.append(el);
    return el;
  }

  function setStage(id, status, msOrText) {
    const screen = ensureBootScreen();
    bootState.stages[id] = status;
    const row = $(`[data-stage="${id}"]`, screen);
    if (row) {
      row.className = `sv-boot-stage ${status}`;
      const right = $('.sv-boot-stage-ms', row);
      if (right) {
        if (typeof msOrText === 'number') right.textContent = `${Math.max(0, Math.round(msOrText))} ms`;
        else if (msOrText) right.textContent = msOrText;
        else right.textContent = status === 'active' ? 'Running…' : status === 'done' ? 'Ready' : status === 'warn' ? 'Optional' : 'Failed';
      }
    }
    const doneCount = STAGES.filter((s) => ['done', 'warn'].includes(bootState.stages[s.id])).length;
    const fill = $('#sv-boot-fill', screen);
    if (fill) fill.style.width = `${Math.round((doneCount / STAGES.length) * 100)}%`;
  }

  function showBootFailure(component, summary, details, noRetry) {
    const screen = ensureBootScreen();
    const sub = $('#sv-boot-sub', screen);
    if (sub) sub.textContent = 'Initialization Failed';
    const box = $('#sv-boot-err-box', screen);
    if (!box) return;
    box.hidden = false;
    box.className = 'sv-boot-err';
    box.innerHTML = `<strong>${esc(component)} failed</strong><div>${esc(summary)}</div>${details ? `<details><summary>Technical details</summary><pre>${esc(details)}</pre></details>` : ''}${noRetry ? '' : '<div class="row" style="justify-content:flex-end;margin-top:4px"><button type="button" class="btn sm primary" id="sv-boot-retry">Retry</button></div>'}`;
    const btn = $('#sv-boot-retry', box);
    if (btn) btn.onclick = () => { box.hidden = true; start(true); };
  }

  function hideBootScreen() {
    const el = $('#sv-boot-screen');
    emitBootState(false);
    if (!el) return;
    el.classList.add('fade-out');
    setTimeout(() => { if (el.parentNode) el.remove(); }, 220);
  }

  function showUnavailable(o = {}) {
    const title = o.title || 'Server temporarily unavailable', text = o.text || 'We can’t reach the StreamVault server right now. This is usually brief. We’ll keep trying and open the app as soon as it’s back.';
    let el = $('#unavail'); if (el) el.remove();
    el = h(`<div id="unavail" class="unavail" role="alert"><div class="card"><span class="logo-mark" style="width:44px;height:44px;border-radius:12px"></span><h1>${esc(title)}</h1><p class="dim">${esc(text)}</p>${o.spin ? '<span class="spinner"></span>' : '<div class="row wrap" style="justify-content:center"><button class="btn primary" id="uretry"><span class="spinner" hidden></span>Try again</button></div>'}</div></div>`);
    document.body.append(el); const r = $('#uretry', el); if (r) r.onclick = () => start(true);
    clearTimeout(retryTimer); if (!o.spin && !o.noRetry) retryTimer = setTimeout(() => start(), 10000);
  }
  const hideUnavailable = () => { clearTimeout(retryTimer); const el = $('#unavail'); if (el) el.remove(); };

  async function loadData() {
    const [config, settings, q] = await Promise.all([S.api.get('/api/config'), S.api.get('/api/settings'), S.api.get('/api/queue')]);
    A.config = config; A.settings = settings; A.tasks = new Map(q.tasks.map((t) => [t.id, t])); I.renderQueues();
    S.themes.sync().then(() => { if (settings.theme && settings.theme !== S.themes.current) S.themes.apply(settings.theme); });
  }

  async function start(manual) {
    if (booted && !manual) return;
    if (bootPromise) return bootPromise;
    starting = true;
    emitBootState(true);
    bootState.startedAt = performance.now();
    bootState.stages = {};
    STAGES.forEach((s) => setStage(s.id, 'pending', 'Pending'));

    bootPromise = (async () => {
      const btn = $('#uretry'); if (btn) { btn.classList.add('loading'); btn.firstChild.hidden = false; }
      try {
        if (S.env.capacitor && !S.native.active) {
          setStage('native_engine', 'error', 'Missing');
          showBootFailure('Native Android Engine', 'This APK build does not include its native download engine.', 'StudioEngine plugin unavailable on Capacitor bridge.', true);
          return;
        }
        if (S.native.active) {
          const sub = $('#sv-boot-sub');
          if (sub) sub.textContent = S.store.get('sv_engine_unpacked', false) ? 'Starting on-device runtime…' : 'First launch unpacks yt-dlp and FFmpeg…';
          setStage('native_engine', 'active');
          setStage('ytdlp', 'active');
          setStage('ffmpeg', 'active');
          let initRes;
          const tEngine0 = performance.now();
          try {
            initRes = await S.native.init();
            S.store.set('sv_engine_unpacked', true);
          } catch (e) {
            const msg = String((e && e.message) || e || 'Unknown initialization error');
            setStage('native_engine', 'error', 'Failed');
            setStage('ytdlp', 'error', 'Failed');
            showBootFailure('Native Android Engine', 'Could not initialize the on-device download engine.', msg, false);
            return;
          }
          const tEngineMs = performance.now() - tEngine0;
          const nt = (initRes && initRes.timings) || {};
          setStage('native_engine', 'done', tEngineMs);
          setStage('ytdlp', 'done', typeof nt.ytdlpMs === 'number' ? nt.ytdlpMs : tEngineMs);
          setStage('ffmpeg', initRes && initRes.ffmpegReady === false ? 'warn' : 'done', typeof nt.ffmpegMs === 'number' ? nt.ffmpegMs : 'Ready');
          setStage('quickjs', initRes && initRes.jsRuntime ? 'done' : 'warn', initRes && initRes.jsRuntime ? 'Ready' : 'Bundled');
          setStage('auth', 'done', initRes && initRes.cookies ? 'Signed In' : 'Standard');
          bootState.timings = { nativeMs: Math.round(tEngineMs), ...nt };
          logBootMetric('NATIVE_INIT', `total=${Math.round(tEngineMs)}ms ytdlp=${nt.ytdlpMs ?? '-'}ms ffmpeg=${nt.ffmpegMs ?? '-'}ms`);
        } else {
          setStage('native_engine', 'done', 'Server Mode');
          setStage('ytdlp', 'active');
          const t0 = performance.now();
          const ok = await S.api.health();
          if (!ok) {
            setStage('ytdlp', 'error', 'Offline');
            hideBootScreen();
            showUnavailable();
            return;
          }
          setStage('ytdlp', 'done', performance.now() - t0);
          setStage('quickjs', 'done', 'Server');
          setStage('ffmpeg', 'done', 'Server');
          setStage('auth', 'done', 'Ready');
        }

        setStage('local_db', 'active');
        setStage('download_mgr', 'active');
        const tData0 = performance.now();
        try {
          if (!S.native.active) await S.api.ensureSession();
          await loadData();
        } catch (e) {
          setStage('local_db', 'error', 'Failed');
          setStage('download_mgr', 'error', 'Failed');
          if (e && e.network && !S.native.active) { hideBootScreen(); showUnavailable(); return; }
          showBootFailure('Local Database & Queue', 'Failed to load configuration and download queue.', String((e && e.message) || e), false);
          return;
        }
        const tDataMs = performance.now() - tData0;
        setStage('local_db', 'done', tDataMs);
        setStage('download_mgr', 'done', `${A.tasks.size} tasks`);

        setStage('ui', 'active');
        const tUi0 = performance.now();
        hideUnavailable();
        booted = true;
        I.setOnline(true);
        S.ws.connect();
        I.route();
        setStage('ui', 'done', performance.now() - tUi0);
        bootState.finishedAt = performance.now();
        S.bootTimings = { totalMs: Math.round(bootState.finishedAt - bootState.startedAt), ...bootState.timings };
        logBootMetric('BOOT_COMPLETE', `total=${S.bootTimings.totalMs}ms`);
        hideBootScreen();

        if (A.config.admin && A.config.local && A.settings.auto_update_check) {
          S.api.get('/api/ytdlp/version').then((r) => r.update_available && S.toast.show({ type: 'warning', title: 'yt-dlp update available', msg: `${r.installed} → ${r.latest}. Run “pip install -U yt-dlp” to update.`, ms: 9000 })).catch(() => { });
        }
      } finally {
        starting = false;
        bootPromise = null;
        const b = $('#uretry'); if (b) { b.classList.remove('loading'); b.firstChild.hidden = true; }
      }
    })();
    return bootPromise;
  }

  /* Resume cleanly when a phone wakes the tab, switches networks or loses signal. */
  async function recover() {
    if (!booted) return;
    if (!S.ws.connected) S.ws.reconnect();
    if (!S.native.active) { const ok = await S.api.health(); if (!ok) { showUnavailable(); return; } }
    try { const q = await S.api.get('/api/queue'); A.tasks = new Map(q.tasks.map((t) => [t.id, t])); I.renderQueues(); } catch { }
  }

  function setDevice() {
    const w = innerWidth, touch = matchMedia('(pointer:coarse)').matches; const d = w < 600 ? 'mobile' : w < 900 ? 'tablet' : w < 1280 ? 'laptop' : 'desktop';
    document.body.classList.remove('device-mobile', 'device-tablet', 'device-laptop', 'device-desktop'); document.body.classList.add('device-' + d); document.body.classList.toggle('touch', touch);
  }

  function boot() {
    const isMobApp = !!(S.env.capacitor || (S.native && S.native.active));
    setDevice(); addEventListener('resize', S.debounce(setDevice, 120));
    I.buildNav();
    if (isMobApp) {
      ['#nav', '#side', '#rz', '#titlebar'].forEach((sel) => { const el = $(sel); if (el) el.remove(); });
    } else {
      I.buildSide();
    }
    if (S.env.electron) {
      const t = $('#titlebar'); t.hidden = false; document.body.classList.add('has-titlebar');
      const ic = { minimize: 'min', maximize: 'max', close: 'x' }; $$('[data-win]', t).forEach((b) => { b.innerHTML = icon(ic[b.dataset.win]); b.onclick = () => window.studioNative.windowControl(b.dataset.win); });
    }
    S.ws.on('snapshot', (m) => { A.tasks = new Map(m.tasks.map((t) => [t.id, t])); I.renderQueues(); });
    S.ws.on('task', (m) => I.upsert(m.task));
    S.ws.on('removed', (m) => { A.tasks.delete(m.id); $$(`[data-id="${m.id}"]`).forEach((e) => e.remove()); I.renderQueues(); });
    S.ws.on('completed', (m) => {
      const id = m && m.task && m.task.id;
      if (id && S.storage && !S.storage.markCompletedNotified(id)) return;
      S.toast.show({
        type: 'completed',
        title: 'Download ready',
        msg: m.task.title,
        ms: (A.config.local || A.config.native) ? 4200 : 15000,
        action: (A.config.local || A.config.native) ? undefined : { label: 'Save to device', fn: () => S.browserStudio.saveCopy(m.task.id) },
      });
    });
    S.ws.onStatus((v) => I.setOnline(v));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) recover(); });
    addEventListener('online', recover); addEventListener('pageshow', (e) => e.persisted && recover());
    if (!isMobApp) {
      document.addEventListener('keydown', (e) => {
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); const u = $('#u'); if (u) u.focus(); else I.go('video'); }
        else if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); I.toggleNav(); }
        else if (e.altKey && /^[1-9]$/.test(e.key)) { const a = $$('#nav a')[+e.key - 1]; if (a) { e.preventDefault(); location.hash = a.dataset.r; } }
      });
    }
    I.route(); start();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(window.Studio);
