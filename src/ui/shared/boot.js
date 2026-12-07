(function (S) {
  const { $, $$, h, esc, icon } = S; const I = S._internal; const A = I.A;
  let retryTimer = null, booted = false, starting = false;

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
    if (starting) return; starting = true;
    const btn = $('#uretry'); if (btn) { btn.classList.add('loading'); btn.firstChild.hidden = false; }
    try {
      if (S.env.capacitor && !S.native.active) { showUnavailable({ title: 'Download engine missing', text: 'This build of the app doesn’t include its download engine. Reinstall the latest APK or rebuild it with 4_build_apk_no_studio.bat.', noRetry: true }); return; }
      if (S.native.active) {
        const unpacked = !!S.store.get('sv_engine_unpacked', false);
        if (!unpacked) {
          showUnavailable({ title: 'Preparing StreamVault engine', text: 'First launch unpacks yt-dlp and FFmpeg on this phone. This only happens once.', spin: true });
        }
        try { await S.native.init(); S.store.set('sv_engine_unpacked', true); } catch (e) { showUnavailable({ title: 'The download engine couldn’t start', text: String(e && e.message || e).slice(0, 200) + ' Close the app and open it again.' }); return; }
      } else {
        const ok = await S.api.health();
        if (!ok) { showUnavailable(); return; }
      }
      try { if (!S.native.active) await S.api.ensureSession(); await loadData(); }
      catch (e) { if (e.network) { showUnavailable(); return; } S.toast.show({ type: 'error', title: 'Couldn’t load Studio', msg: e.message }); showUnavailable(); return; }
      hideUnavailable(); booted = true; I.setOnline(true); S.ws.connect(); I.route();
      if (A.config.admin && A.config.local && A.settings.auto_update_check) S.api.get('/api/ytdlp/version').then((r) => r.update_available && S.toast.show({ type: 'warning', title: 'yt-dlp update available', msg: `${r.installed} → ${r.latest}. Run “pip install -U yt-dlp” to update.`, ms: 9000 })).catch(() => { });
    } finally { starting = false; const b = $('#uretry'); if (b) { b.classList.remove('loading'); b.firstChild.hidden = true; } }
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
    S.ws.on('completed', (m) => S.toast.show({ type: 'completed', title: 'Download ready', msg: m.task.title, ms: A.config.local ? 4200 : 15000, action: A.config.local ? undefined : { label: 'Save to device', fn: () => S.browserStudio.saveCopy(m.task.id) } }));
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
