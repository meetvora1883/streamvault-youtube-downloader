(function (S) {
  const { $, $$, h, esc, icon } = S;
  const A = S.app = { tasks: new Map(), settings: {}, config: {}, info: null, fetching: { url: '', promise: null, startedAt: 0, error: null }, mode: 'video', url: '', lib: { q: '', sort: 'date', fmt: '', mode: '' }, online: false };
  const NAV = [['home', 'Home', 'home'], ['video', 'Video Downloader', 'video'], ['audio', 'Audio Downloader', 'audio'], ['queue', 'Download Queue', 'queue'], ['history', 'Download History', 'history'], ['library', 'Media Library', 'library'], ['settings', 'Settings', 'settings'], ['themes', 'Theme Studio', 'theme'], ['about', 'About', 'info']];
  const BOTTOM = [['home', 'Home', 'home'], ['queue', 'Queue', 'queue'], ['history', 'History', 'history'], ['settings', 'Settings', 'settings']];
  const ACTIVE = ['FETCHING INFO', 'DOWNLOADING', 'MERGING', 'EMBEDDING METADATA'];
  let dropdowns = [];
  const track = (d) => { dropdowns.push(d); return d; };
  const say = (type, title, msg) => S.toast.show({ type, title, msg });
  const fail = (e) => {
    const msg = (e && e.message) ? String(e.message) : String(e || 'Unknown error');
    document.dispatchEvent(new CustomEvent('sv-devlog', {
      detail: { ts: Date.now(), elapsed: '+0.00s', taskId: 'ui', category: 'ERROR', stage: 'ACTION_ERROR', detail: msg },
    }));
    if (e && e.network) setOnline(false);
    say('error', 'Something went wrong', msg);
  };

  /* ---------- shell ---------- */
  function buildNav() {
    $('#nav').innerHTML = `<div class="brand"><span class="logo-mark"></span><div>StreamVault<small>media downloader</small></div></div>` +
      NAV.map(([id, label, ic], i) => `<a href="#${id}" data-r="${id}" data-tip="${esc(label)}" title="${esc(label)} (Alt+${i + 1})">${icon(ic)}<span class="lbl">${esc(label)}</span>${id === 'queue' ? '<span class="badge-n" hidden></span>' : ''}</a>`).join('') +
      `<div class="sp"></div><div class="row" style="padding:6px 10px;gap:8px" id="conn"><span class="dot"></span><span class="lbl dim" style="font-size:12px"></span></div><button class="navi" id="collapse" data-tip="Collapse (Ctrl+B)">${icon('panel')}<span class="lbl">Collapse</span></button>`;
    $('#bottomnav').innerHTML = BOTTOM.map(([id, label, ic]) => `<a href="#${id}" data-r="${id}">${icon(ic)}<span>${label}</span>${id === 'queue' ? '<span class="badge-n" hidden></span>' : ''}</a>`).join('');
    $('#collapse').onclick = toggleNav;
    $('#conn').onclick = () => S.ws.reconnect();
  }
  function toggleNav() { const c = document.body.classList.toggle('nav-collapsed'); S.store.set('navCollapsed', c); }
  function setOnline(v) {
    A.online = v; const c = $('#conn'); if (!c) return; c.firstChild.className = 'dot ' + (v ? 'on' : 'off');
    c.lastChild.textContent = v ? 'Connected' : 'Reconnecting…'; document.dispatchEvent(new CustomEvent('online', { detail: v }));
  }
  function buildSide() {
    $('#side').innerHTML = `<div class="side-head"><h2>Queue</h2><span class="badge live" id="qcount">0 active</span><button class="btn icon sm ghost" id="sideX" aria-label="Collapse queue panel">${icon('panel')}</button></div><div class="queue-list" id="sideList" data-queue-host="all"></div><div class="row wrap" style="padding:10px 12px;border-top:1px solid var(--border);justify-content:flex-end" id="sideClear"></div>`;
    $('#sideX').onclick = () => { const c = document.body.classList.toggle('side-collapsed'); S.store.set('sideCollapsed', c); };
    const rz = $('#rz'); let drag = false;
    rz.onpointerdown = (e) => { drag = true; rz.setPointerCapture(e.pointerId); rz.classList.add('drag'); document.body.classList.add('dragging'); };
    rz.onpointermove = (e) => { if (!drag) return; const w = Math.max(280, Math.min(560, innerWidth - e.clientX)); document.documentElement.style.setProperty('--side-w', w + 'px'); S.store.set('sideW', w); };
    rz.onpointerup = () => { drag = false; rz.classList.remove('drag'); document.body.classList.remove('dragging'); };
    const w = S.store.get('sideW'); if (w) document.documentElement.style.setProperty('--side-w', w + 'px');
    document.body.classList.toggle('nav-collapsed', !!S.store.get('navCollapsed')); document.body.classList.toggle('side-collapsed', !!S.store.get('sideCollapsed'));
    const cl = $('#sideClear'); cl.append(...[['completed', 'Clear completed'], ['failed', 'Clear failed']].map(([k, l]) => { const b = h(`<button class="btn sm ghost">${l}</button>`); b.onclick = () => clearQueue(k); return b; }));
  }
  async function clearQueue(kind) { try { const r = await S.api.post('/api/queue/clear', { kind }); say('info', 'Queue', `${r.removed} task${r.removed === 1 ? '' : 's'} cleared`); } catch (e) { fail(e); } }

  /* ---------- tasks ---------- */
  const STATUS = { 'QUEUED': ['', 'Queued'], 'FETCHING INFO': ['live', 'Fetching info'], 'DOWNLOADING': ['live', 'Downloading'], 'PAUSED': ['warn', 'Paused'], 'MERGING': ['live', 'Merging'], 'EMBEDDING METADATA': ['live', 'Embedding metadata'], 'COMPLETED': ['ok', 'Completed'], 'STOPPED': ['', 'Stopped'], 'ERROR': ['err', 'Failed'] };
  function taskHTML(t) {
    const [cls, label] = STATUS[t.status] || ['', t.status]; const act = ACTIVE.includes(t.status);
    const btn = (a, ic, tip, v = '') => `<button class="btn icon sm ${v}" data-a="${a}" data-tip="${tip}" aria-label="${tip}">${icon(ic)}</button>`;
    let ctl = '';
    if (act || t.status === 'QUEUED') ctl += btn('pause', 'pause', 'Pause');
    if (t.status === 'PAUSED') ctl += btn('resume', 'play', 'Resume', 'success');
    if (!['COMPLETED', 'STOPPED', 'ERROR'].includes(t.status)) ctl += btn('stop', 'stop', 'Stop', 'danger');
    if (['ERROR', 'STOPPED'].includes(t.status)) ctl += btn('retry', 'retry', 'Retry');
    if (t.status === 'COMPLETED') {
      const st = S.storage ? S.storage.getState(t, A.config) : (A.config.native || A.config.local ? 'SAVED' : 'AVAILABLE');
      if (A.config.native) {
        ctl += `<button class="btn sm primary" data-a="open-native" aria-label="Open">${icon('play')}Open</button><button class="btn sm secondary" data-a="share-native" aria-label="Share">${icon('share')}Share</button>`;
      } else if (A.config.local || S.env.electron || st === 'SAVED') {
        if (S.env.electron) ctl += `<button class="btn sm primary" data-a="open-file" aria-label="Open file">${icon('play')}Open File</button>`;
        ctl += `<button class="btn sm secondary" data-a="open" aria-label="Open folder">${icon('folder')}${S.env.electron ? 'Open Folder' : 'Show in folder'}</button>`;
      } else if (st === 'AVAILABLE' || st === 'FAILED') {
        ctl += `<button class="btn sm primary" data-a="save" aria-label="Save to device">${icon('save')}Save to device</button>`;
      } else if (st === 'TRANSFER_PENDING' || st === 'TRANSFERRING') {
        ctl += `<button class="btn sm secondary" disabled aria-label="Transferring">Transferring…</button>`;
      }
    }
    if (t.status === 'ERROR' && A.config.native && /(sign in|bot|age-restricted|cookies)/i.test((t.error || '') + ' ' + (t.detail || ''))) {
      ctl += `<button class="btn sm primary" data-a="ytlogin">Sign in to YouTube</button>`;
    }
    if (S.mobile && !['COMPLETED', 'STOPPED', 'ERROR'].includes(t.status)) {
      const muted = !!(S.mobile.prefs?.mutedTasks?.[t.id]);
      ctl += `<button class="btn icon sm ghost" data-a="mute" data-tip="${muted ? 'Unmute alerts' : 'Mute alerts'}" aria-label="${muted ? 'Unmute alerts' : 'Mute alerts'}">${muted ? '🔕' : '🔔'}</button>`;
    }
    if (S.store.get('sv_dev_mode', false)) {
      ctl += `<button class="btn icon sm ghost" data-a="devlog" data-tip="Developer Logs" aria-label="Developer Logs" style="font-family:monospace;font-weight:700">&gt;_</button>`;
    }
    if (!act) ctl += btn('remove', 'trash', 'Remove', 'ghost');
    const pct = t.percent || 0; const pc = t.status === 'PAUSED' ? 'paused' : t.status === 'ERROR' ? 'err' : t.status === 'COMPLETED' ? 'done' : '';
    const stageLbl = (t.status === 'DOWNLOADING' && t.stage) ? t.stage : label;
    const meta = act && t.status === 'DOWNLOADING' ? `<span>${esc(t.downloaded_h || '—')} / ${esc(t.total_h || '—')}</span><span>${esc(t.speed_h || '—')}</span><span>${esc(t.eta_h || '—')}</span>` : `<span>${t.status === 'QUEUED' && t.queue_pos ? 'Position ' + t.queue_pos : ''}</span><span>${t.mode === 'audio' ? 'Audio' : (t.height ? t.height + 'p' : 'Max quality')}</span>`;
    return `<div class="t">${t.thumbnail ? `<img class="th" alt="" loading="lazy" src="${esc(t.thumbnail)}" referrerpolicy="no-referrer">` : '<div class="th"></div>'}<div><div class="title" title="${esc(t.title || t.url)}">${esc(t.title || t.url)}</div><span class="badge ${cls}">${t.status === 'COMPLETED' ? `<svg class="ico done-check" viewBox="0 0 24 24" style="width:12px;height:12px"><path d="M5 12l5 5L20 7"/></svg>` : ''}${esc(stageLbl)}<span class="tnum">${act || t.status === 'PAUSED' ? ' · ' + pct.toFixed(0) + '%' : ''}</span></span></div></div>
      <div class="progress ${pc}"><i style="width:${t.status === 'COMPLETED' ? 100 : pct}%"></i></div><div class="meta">${meta}</div>${t.error ? `<div class="errmsg">${esc(t.error)}</div>` : ''}${t.detail ? `<details class="errdet"><summary>Details</summary><pre>${esc(t.detail)}</pre></details>` : ''}<div class="ctl">${ctl}</div>`;
  }
  function paintTask(host, t) {
    let el = host.querySelector(`[data-id="${t.id}"]`);
    const sig = [t.status, t.stage, t.error, t.detail, t.queue_pos, t.title].join('|');
    if (!el) { el = h(`<div class="task" data-id="${t.id}"></div>`); host.prepend(el); el._sig = null; }
    if (el._sig !== sig || el._structural) { el.innerHTML = taskHTML(t); el._sig = sig; }
    else { const p = el.querySelector('.progress>i'); p.style.width = (t.percent || 0) + '%'; el.querySelector('.meta').innerHTML = taskHTML(t).match(/<div class="meta">([\s\S]*?)<\/div>/)[1]; const b = el.querySelector('.badge .tnum'); if (b) b.textContent = (ACTIVE.includes(t.status) || t.status === 'PAUSED') ? ' · ' + (t.percent || 0).toFixed(0) + '%' : ''; }
    el.classList.toggle('active', t.status === 'DOWNLOADING'); el.classList.toggle('err', t.status === 'ERROR');
  }
  function queueHosts() { return $$('[data-queue-host]'); }
  function renderQueues() {
    const sorted = [...A.tasks.values()].sort((a, b) => b.created_at - a.created_at);
    queueHosts().forEach((host) => {
      const filter = host.dataset.queueHost; const list = sorted.filter((t) => filter === 'active' ? [...ACTIVE, 'QUEUED', 'PAUSED'].includes(t.status) : true);
      const ids = new Set(list.map((t) => t.id)); $$('.task', host).forEach((e) => { if (!ids.has(e.dataset.id)) e.remove(); });
      list.slice().reverse().forEach((t) => paintTask(host, t));
      let empty = host.querySelector('.empty');
      if (!list.length && !empty) host.append(h(`<div class="empty">${icon('download')}<b>Nothing in the queue</b><span>Paste a link on Home or the downloaders to start.</span></div>`));
      if (list.length && empty) empty.remove();
    });
    const active = [...A.tasks.values()].filter((t) => ACTIVE.includes(t.status)).length;
    const q = $('#qcount'); if (q) q.textContent = active + ' active'; $$('[data-r="queue"] .badge-n').forEach((bn) => { bn.hidden = !active; bn.textContent = active; });
  }
  function upsert(t) {
    const had = A.tasks.get(t.id);
    A.tasks.set(t.id, t);
    renderQueues();
    if (!had || had.status !== t.status) document.dispatchEvent(new CustomEvent('taskstatus', { detail: t }));
    if (S.env.electron && window.studioNative) {
      if (!had || had.status !== t.status) window.studioNative.notifyTask(t);
      const all = [...A.tasks.values()];
      const active = all.filter((x) => ACTIVE.includes(x.status));
      const paused = all.filter((x) => x.status === 'PAUSED');
      const errored = all.filter((x) => x.status === 'ERROR');
      if (active.length) {
        const merging = active.some((x) => x.status === 'MERGING' || x.status === 'EMBEDDING METADATA');
        const avgPct = active.reduce((s, x) => s + (x.percent || 0), 0) / active.length;
        const spd = active.reduce((s, x) => s + (x.speed || 0), 0);
        window.studioNative.setTaskbarProgress({ percent: avgPct, mode: merging ? 'indeterminate' : 'normal', activeCount: active.length, speedText: spd ? S.fmtBytes(spd) + '/s' : '' });
      } else if (paused.length) {
        const avgPct = paused.reduce((s, x) => s + (x.percent || 0), 0) / paused.length;
        window.studioNative.setTaskbarProgress({ percent: avgPct, mode: 'paused', activeCount: 0 });
      } else if (errored.length && !all.some((x) => x.status === 'QUEUED')) {
        window.studioNative.setTaskbarProgress({ percent: 100, mode: 'error', activeCount: 0 });
      } else {
        window.studioNative.setTaskbarProgress({ percent: -1, mode: 'none', activeCount: 0 });
      }
    }
  }
  if (S.env.electron && window.studioNative && window.studioNative.onNotificationAction) {
    const savedNp = S.store.get('win_notif_prefs', { enabled: true, soundOnComplete: true, privacyMode: false, taskbarProgress: true });
    window.studioNative.setNotifPrefs(savedNp);
    window.studioNative.onNotificationAction(async ({ type, taskId }) => {
      if (!type) return;
      if (type === 'pause_all') { for (const t of A.tasks.values()) if (ACTIVE.includes(t.status) || t.status === 'QUEUED') S.api.post(`/api/task/${t.id}/pause`).catch(() => {}); }
      else if (type === 'resume_all') { for (const t of A.tasks.values()) if (t.status === 'PAUSED') S.api.post(`/api/task/${t.id}/resume`).catch(() => {}); }
      else if (type === 'logs') go('queue');
      else if (taskId && ['pause', 'resume', 'cancel', 'retry'].includes(type)) {
        const op = type === 'cancel' ? 'stop' : type;
        S.api.post(`/api/task/${taskId}/${op}`).catch(() => {});
      }
    });
  }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('.task [data-a]'); if (!b) return; const id = b.closest('.task').dataset.id; const a = b.dataset.a;
    try {
      if (a === 'mute' && S.mobile) { const m = S.mobile.toggleMuteTask(id); b.textContent = m ? '🔕' : '🔔'; return; }
      if (a === 'devlog') { S.store.set('sv_settings_sec', 'Developer Logs'); S.store.set('sv_devlog_task', id); go('settings'); return; }
      if (a === 'open-native' && S.native) return await S.native.open(id);
      if (a === 'share-native' && S.native) return await S.native.share(id);
      if (a === 'ytlogin') {
        const r = await S.api.post('/api/cookies/youtube-login');
        if (r && r.cookies) { A.config.cookies = true; say('success', 'YouTube signed in', 'Retrying download…'); await S.api.post(`/api/task/${id}/retry`); }
        return;
      }
      if (a === 'save') return S.browserStudio.saveCopy(id);
      if (a === 'open-file') {
        const t = A.tasks.get(id);
        if (S.env.electron && t && t.filepath && window.studioNative?.openPath) return await window.studioNative.openPath(t.filepath);
        return await S.api.post(`/api/library/${id}/open`);
      }
      if (a === 'open') {
        const t = A.tasks.get(id);
        if (S.env.electron && t && t.filepath && window.studioNative?.showItem) return await window.studioNative.showItem(t.filepath);
        return await S.api.post(`/api/library/${id}/open`);
      }
      if (a === 'remove') await S.api.del('/api/task/' + id); else await S.api.post(`/api/task/${id}/${a}`);
    } catch (err) { fail(err); }
  });

  /* ---------- router ---------- */
  const views = {}; let cur = null;
  function route() {
    const id = (location.hash.slice(1) || 'home'); const name = views[id] ? id : 'home';
    if (name === 'video' || name === 'audio') { if (A.mode !== name) { A.mode = name; A.info = A.info; } }
    $$('[data-r]').forEach((a) => a.toggleAttribute('aria-current', a.dataset.r === name)); $$('[data-r]').forEach((a) => a.dataset.r === name ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
    dropdowns.forEach((d) => d.isOpen && d.close(false)); dropdowns = [];
    const main = $('#main'); const v = h('<div class="view"></div>'); main.replaceChildren(v); main.scrollTop = 0; cur = name;
    views[name](v); renderQueues();
  }
  addEventListener('hashchange', route);
  const go = (id) => { if (location.hash === '#' + id) route(); else location.hash = id; };

  /* ---------- helpers for views ---------- */
  function dd(host, opts) { return track(new S.Dropdown(host, opts)); }
  function isValidMediaUrl(u) {
    const s = String(u || '').trim();
    if (!/^https?:\/\/[^\s]+\.[^\s]+/i.test(s)) return false;
    if (/^(https?:\/\/)?(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(s)) {
      return /(?:v=|youtu\.be\/|shorts\/|playlist\?list=|live\/)[A-Za-z0-9_-]{6,}/i.test(s);
    }
    return true;
  }
  function normalizeMediaUrl(u) {
    const raw = String(u || '').trim();
    const m = raw.match(/https?:\/\/[^\s]+/i);
    const s = m ? m[0] : raw;
    try {
      const parsed = new URL(s);
      if (/youtube\.com|youtu\.be/i.test(parsed.hostname)) {
        parsed.searchParams.delete('si');
        parsed.searchParams.delete('feature');
        parsed.searchParams.delete('pp');
      }
      return parsed.toString();
    } catch { return s; }
  }
  function isAutoFetchOn() {
    if (S.mobile && S.mobile.prefs) return S.mobile.prefs.autoFetch !== false;
    return S.store.get('sv_autofetch', true) !== false;
  }
  async function readClipText() {
    let text = '';
    try {
      const CapClip = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Clipboard;
      if (CapClip && CapClip.read) {
        const r = await CapClip.read();
        text = (r && r.value) ? String(r.value) : '';
      } else if (navigator.clipboard && navigator.clipboard.readText) {
        text = await navigator.clipboard.readText();
      }
    } catch { }
    return text.trim();
  }
  function handleIncomingInputText(input, rawText, opts = {}) {
    const text = String(rawText || '').trim();
    if (!text) {
      say('warning', 'Paste blocked or empty', 'Copy a link first, or tap the text box and paste manually.');
      input.focus();
      return;
    }
    if (isValidMediaUrl(text)) {
      const clean = normalizeMediaUrl(text);
      input.value = clean;
      A.url = clean;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.style.boxShadow = '0 0 0 2px var(--accent)';
      setTimeout(() => { input.style.boxShadow = ''; }, 650);
      if (isAutoFetchOn()) {
        if (opts.onValid) opts.onValid(clean);
      }
    } else {
      input.value = text;
      A.url = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      say('warning', 'Not a valid video link', 'Edit or paste a YouTube URL');
      input.focus();
    }
  }
  function wireUrlBox(u, btn, onClear, onValid) {
    const syncBtn = () => {
      const has = !!u.value.trim();
      btn.dataset.mode = has ? 'clear' : 'paste';
      btn.setAttribute('aria-label', has ? 'Clear link' : 'Paste from clipboard');
      btn.innerHTML = has ? `${icon('x')}<span class="lbl">Clear</span>` : `${icon('paste')}<span class="lbl">Paste</span>`;
    };
    syncBtn();
    u.addEventListener('input', () => { A.url = u.value; syncBtn(); });
    u.addEventListener('paste', (e) => {
      const pasted = (e.clipboardData && e.clipboardData.getData('text')) || '';
      if (!pasted.trim()) return;
      e.preventDefault();
      handleIncomingInputText(u, pasted, { onValid });
      syncBtn();
    });
    btn.onclick = async () => {
      if (btn.dataset.mode === 'clear') {
        u.value = '';
        A.url = '';
        syncBtn();
        if (onClear) onClear();
        u.focus();
        return;
      }
      const text = await readClipText();
      handleIncomingInputText(u, text, { onValid });
      syncBtn();
    };
  }
  async function patchSettings(patch, quiet) {
    const prev = { ...A.settings }; Object.assign(A.settings, patch);
    try { A.settings = await S.api.put('/api/settings', patch); if (!quiet) say('success', 'Saved', 'Setting updated'); } catch (e) { A.settings = prev; fail(e); throw e; }
  }
  const sizeText = (r) => r.size ? (r.estimated ? '~' : '') + S.fmtBytes(r.size) : '';
  const fmtOpts = { video: [['mp4', 'MP4', 'Plays everywhere'], ['mkv', 'MKV', 'Best for many tracks & subtitles'], ['webm', 'WebM', 'Needs VP9/AV1 video']], audio: [['mp3', 'MP3', 'Universal'], ['m4a', 'M4A', 'AAC, better quality per MB'], ['original', 'Original audio', 'No re-encode, fastest']] };

  function resolveVideoChoice(info, q, codec, container) {
    const rows = (info && info.video_formats) || [];
    if (!rows.length) return null;
    const row = q === 'max' ? rows[0] : q === 'compat' ? (rows.find((r) => r.height <= 1080) || rows[0]) : (rows.find((r) => String(r.height) === q) || rows[0]);
    if (!row) return null;
    const wantCodec = q === 'compat' ? 'avc1' : codec;
    const v = (wantCodec && wantCodec !== 'any' && row.codecs && row.codecs[wantCodec]) ? row.codecs[wantCodec] : row;
    let size = v.size;
    if (v.video_bytes != null && row.audio_sizes && container && row.audio_sizes[container] != null && v.audio_bytes > 0) {
      size = v.video_bytes + row.audio_sizes[container];
    }
    return { height: row.height, format_id: v.format_id || row.format_id || null, size, estimated: v.estimated, vcodec: v.vcodec, fps: v.fps };
  }

  async function startDownload(btn) {
    const i = A.info; if (!i) return; const m = A.mode; const q = A.sel.quality; const body = { url: i.url, mode: m, title: i.title, channel: i.channel, thumbnail: i.thumbnail, duration: i.duration, playlist: !!A.settings.playlist && i.is_playlist };
    if (m === 'video') {
      body.container = A.sel.container; body.codec = A.sel.codec;
      const choice = resolveVideoChoice(i, q, A.sel.codec, A.sel.container);
      if (q === 'compat') { body.height = 1080; body.codec = 'avc1'; body.container = 'mp4'; }
      else if (q !== 'max') body.height = +q;
      if (choice) {
        if (choice.format_id) body.format_id = choice.format_id;
        if (choice.size != null) body.expected_bytes = choice.size;
      }
    }
    else { body.audio_format = A.sel.aformat; body.bitrate = A.sel.bitrate; }
    btn.classList.add('loading');
    try { const r = await S.api.post('/api/download', body); say(r.duplicate ? 'info' : 'started', r.duplicate ? 'Already in the queue' : 'Download started', i.title); upsert(r.task); }
    catch (e) { fail(e); } finally { setTimeout(() => btn.classList.remove('loading'), 800); }
  }
  A.sel = { quality: 'max', container: 'mp4', codec: 'any', aformat: 'mp3', bitrate: '320', ...S.store.get('sv_last_sel', {}) };
  const saveSel = () => S.store.set('sv_last_sel', A.sel);

  /* ---------- views ---------- */
  views.home = (v) => {
    const done = [...A.tasks.values()].filter((t) => t.status === 'COMPLETED'); const act = [...A.tasks.values()].filter((t) => ACTIVE.includes(t.status) || ['QUEUED', 'PAUSED'].includes(t.status));
    v.innerHTML = `<div class="hero"><h1>What are we saving today?</h1><div class="row"><input class="input grow" id="u" placeholder="Paste a video or playlist link" inputmode="url" autocomplete="off" aria-label="Video link"><button class="btn secondary" id="paste" aria-label="Paste from clipboard">${icon('paste')}<span class="lbl">Paste</span></button></div><div class="row wrap"><button class="btn primary" id="gv">${icon('video')}Video</button><button class="btn secondary" id="ga">${icon('audio')}Audio only</button><span class="grow"></span><span class="badge ${A.online ? 'ok' : 'err'}"><span class="dot ${A.online ? 'on' : 'off'}"></span>${A.online ? 'Online' : 'Reconnecting…'}</span></div></div>
    ${S.browserStudio.noteHTML(A.config)}
    <div class="stats"><div class="stat"><b>${done.length}</b><span>Downloaded this session</span></div><div class="stat"><b>${act.length}</b><span>Active or waiting</span></div><div class="stat"><b id="hs">…</b><span>Saved in library</span></div><div class="stat"><b>${A.config.admin ? esc(A.config.free_h || '—') : (A.config.retention_hours ? A.config.retention_hours + ' h' : '—')}</b><span>${A.config.admin ? 'Free on destination' : 'Files kept on server'}</span></div></div>
    <div class="dl-grid"><section class="card"><div class="row" style="margin-bottom:10px"><h2 class="grow">Active downloads</h2><a class="btn sm ghost" href="#queue">Open queue</a></div><div class="list" data-queue-host="active"></div></section>
    <section class="card"><div class="row" style="margin-bottom:10px"><h2 class="grow">Recent downloads</h2><a class="btn sm ghost" href="#history">See all</a></div><div class="list" id="recent"><div class="sk-card"><div class="skeleton sk-thumb"></div><div class="grow list" style="gap:8px"><div class="skeleton" style="height:14px;width:72%"></div><div class="skeleton" style="height:12px;width:45%"></div></div></div><div class="sk-card"><div class="skeleton sk-thumb"></div><div class="grow list" style="gap:8px"><div class="skeleton" style="height:14px;width:64%"></div><div class="skeleton" style="height:12px;width:40%"></div></div></div></div></section></div>`;
    const u = $('#u', v); u.value = A.url;
    const launch = (m) => { A.url = u.value.trim(); if (!A.url) { u.classList.add('shake'); u.focus(); setTimeout(() => u.classList.remove('shake'), 400); return; } A.info = null; A.autoFetch = true; go(m); };
    wireUrlBox(u, $('#paste', v), () => { A.info = null; }, (clean) => { A.url = clean; A.info = null; A.autoFetch = true; go('video'); });
    $('#gv', v).onclick = () => launch('video'); $('#ga', v).onclick = () => launch('audio'); u.onkeydown = (e) => { if (e.key === 'Enter') launch(A.mode); };
    S.api.get('/api/library').then((r) => { const items = r.items.filter((i) => i.exists); $('#hs', v).textContent = S.fmtBytes(items.reduce((a, i) => a + (i.size || 0), 0)); const rec = $('#recent', v); rec.innerHTML = ''; if (!r.items.length) rec.innerHTML = `<div class="empty">${icon('history')}<b>No downloads yet</b><span>Finished downloads appear here.</span></div>`; r.items.slice(0, 5).forEach((i) => rec.append(itemEl(i, false))); }).catch(() => { $('#recent', v).innerHTML = '<div class="empty">Couldn’t load recent downloads.</div>'; });
  };

  function toolWarning() {
    const c = A.config; if (c.native || (c.ffmpeg !== false && c.js_runtime !== false)) return '';
    if (!c.admin) return `<div class="banner warn">${icon('warn')}<div><b>Processing is limited right now</b><div class="dim">The server can’t convert media at the moment, so some downloads may fail. Please try again later.</div></div></div>`;
    const miss = [c.ffmpeg === false ? 'FFmpeg' : '', c.js_runtime === false ? 'a JavaScript runtime (Deno)' : ''].filter(Boolean).join(' and ');
    return `<div class="banner warn">${icon('warn')}<div><b>Downloads may fail: ${miss} not found</b><div class="dim">Run <b>1_setup_windows.bat</b>, then restart Studio. Settings → Advanced → Run checks shows exactly what’s missing.</div></div></div>`;
  }
  function downloader(v) {
    const m = A.mode; const audio = m === 'audio';
    v.innerHTML = `<div class="view-head"><h1>${audio ? 'Audio Downloader' : 'Video Downloader'}</h1><span class="sp"></span><div class="seg" role="tablist" id="seg"><span class="ind"></span><button role="tab" data-m="video" aria-selected="${!audio}">Video</button><button role="tab" data-m="audio" aria-selected="${audio}">Audio</button></div></div>
    ${S.browserStudio.noteHTML(A.config)}
    ${toolWarning()}
    <div class="card"><div class="row"><input class="input grow" id="u" placeholder="Paste a video or playlist link" inputmode="url" autocomplete="off" aria-label="Video link"><button class="btn icon secondary" id="paste" aria-label="Paste from clipboard">${icon('paste')}</button><button class="btn primary" id="fetch">Fetch</button></div></div><div id="pv"></div>`;
    const seg = $('#seg', v); const place = () => { const b = $('[aria-selected=true]', seg); const i = $('.ind', seg); i.style.left = b.offsetLeft + 'px'; i.style.width = b.offsetWidth + 'px'; }; requestAnimationFrame(place);
    $$('button', seg).forEach((b) => b.onclick = () => { go(b.dataset.m); });
    const u = $('#u', v); u.value = A.url;
    wireUrlBox(u, $('#paste', v), () => { A.info = null; drawPreview(); }, () => { doFetch(); });
    u.onkeydown = (e) => { if (e.key === 'Enter') doFetch(); };
    $('#fetch', v).onclick = () => doFetch();
    function renderFetchLoading(url, startedAt) {
      const b = $('#fetch', v);
      if (b) { b.classList.add('loading'); b.innerHTML = '<span class="spinner" style="width:14px;height:14px;border-width:2px"></span><span>Fetching</span>'; }
      const ym = /(?:v=|youtu\.be\/|shorts\/)([A-Za-z0-9_-]{11})/.exec(url);
      const thumbBox = ym ? `<img src="https://i.ytimg.com/vi/${ym[1]}/hqdefault.jpg" alt="" class="sk-16x9" style="object-fit:cover">` : `<div class="skeleton sk-16x9"></div>`;
      const pv = $('#pv', v);
      pv.innerHTML = `<div class="dl-grid"><div class="card preview wide">${thumbBox}<div class="grow list" style="gap:8px"><div class="dim" style="font-size:12.5px">Fetching available qualities &amp; exact sizes… <span class="tnum" id="sv-fetch-el">0.0s</span></div><div class="skeleton" style="height:18px;width:88%"></div><div class="skeleton" style="height:18px;width:62%"></div><div class="skeleton" style="height:22px;width:120px;border-radius:99px"></div></div></div><div class="card wide"><div class="sk-dd-row"><div class="skeleton" style="height:44px"></div><div class="skeleton" style="height:44px"></div><div class="skeleton" style="height:44px"></div></div><div class="skeleton" style="height:44px;margin-top:14px"></div></div></div>`;
      const elSpan = $('#sv-fetch-el', pv);
      const timer = setInterval(() => {
        if (!v.isConnected || !A.fetching.promise) { clearInterval(timer); return; }
        if (elSpan) elSpan.textContent = ((Date.now() - startedAt) / 1000).toFixed(1) + 's';
      }, 100);
    }
    async function attachInFlight(p) {
      try {
        await p;
        if (v.isConnected) drawPreview();
      } catch (e) {
        if (v.isConnected) { $('#pv', v).innerHTML = ''; fail(e); }
      } finally {
        if (v.isConnected) {
          const b = $('#fetch', v);
          if (b) { b.classList.remove('loading'); b.textContent = 'Fetch'; }
        }
      }
    }
    async function doFetch() {
      const url = normalizeMediaUrl(u.value.trim()); A.url = url; u.value = url;
      if (!url) { u.classList.add('shake'); setTimeout(() => u.classList.remove('shake'), 400); return u.focus(); }
      if (A.fetching.promise && A.fetching.url === url) {
        renderFetchLoading(url, A.fetching.startedAt);
        return attachInFlight(A.fetching.promise);
      }
      const startedAt = Date.now();
      const p = S.api.info(url).then((res) => {
        res._normUrl = url;
        A.info = res;
        A.fetching = { url: '', promise: null, startedAt: 0, error: null };
        return res;
      }).catch((err) => {
        A.fetching = { url: '', promise: null, startedAt: 0, error: err };
        throw err;
      });
      A.fetching = { url, promise: p, startedAt, error: null };
      renderFetchLoading(url, startedAt);
      return attachInFlight(p);
    }
    function drawPreview() {
      const i = A.info; const pv = $('#pv', v); if (!i) { pv.innerHTML = `<div class="empty card">${icon(audio ? 'audio' : 'video')}<b>Paste a link to begin</b><span>Studio reads the real formats and sizes from the source before you download.</span></div>`; return; }
      dropdowns.forEach((d) => d.isOpen && d.close(false)); dropdowns = [];
      const rows = i.video_formats;
      pv.innerHTML = `<div class="dl-grid"><div class="card preview wide">${i.thumbnail ? `<img src="${esc(i.thumbnail)}" alt="" referrerpolicy="no-referrer">` : '<div class="ph"></div>'}<div class="grow list" style="gap:6px"><h2>${esc(i.title || 'Untitled')}</h2><div class="dim">${esc(i.channel || 'Unknown channel')}</div><div class="row wrap"><span class="badge">${S.fmtDur(i.duration)}</span>${i.is_playlist ? `<span class="badge live">Playlist · ${i.playlist_count} items</span>` : ''}${rows[0] ? `<span class="badge">Up to ${esc(rows[0].label)}</span>` : ''}</div></div></div>
      <div class="card wide"><div class="cfg" id="cfg"></div><div class="row wrap" style="margin-top:16px"><span class="dim grow" id="est"></span>${i.is_playlist ? `<label class="row dim" style="gap:8px">Whole playlist<span class="toggle" role="switch" tabindex="0" id="pl" aria-checked="${!!A.settings.playlist}"></span></label>` : ''}<button class="btn primary" id="go">${icon('download')}Start download</button></div></div></div>`;
      const cfg = $('#cfg', pv); const f = (label, id) => { cfg.append(h(`<div class="field"><label>${label}</label><div id="${id}"></div></div>`)); return $('#' + id, cfg); };
      const est = () => {
        let r;
        if (audio) {
          r = i.audio_formats.find((x) => x.bitrate === A.sel.bitrate);
          $('#est', pv).textContent = r && r.size && A.sel.aformat !== 'original' ? `Estimated size ~${S.fmtBytes(r.size)}` : '';
        } else {
          r = resolveVideoChoice(i, A.sel.quality, A.sel.codec, A.sel.container);
          $('#est', pv).textContent = r && r.size ? `${r.estimated ? 'Estimated' : 'Exact'} size ${sizeText(r)}${r.vcodec ? ' · ' + r.vcodec : ''}` : '';
        }
      };
      dd(f(audio ? 'Audio format' : 'Download format', 'ddf'), { options: fmtOpts[m].map(([value, label, desc]) => ({ value, label, desc })), value: audio ? A.sel.aformat : A.sel.container, ariaLabel: 'Format', onChange: (x) => { audio ? A.sel.aformat = x : A.sel.container = x; saveSel(); est(); if (audio && bd) bd.setDisabled(x === 'original'); } });
      let bd;
      if (!audio) {
        const qopts = [{ value: 'max', label: 'Auto max quality', desc: rows[0] ? `${rows[0].label} · ${sizeText(rows[0]) || 'size unknown'}` : 'Best available', group: 'Smart' }, { value: 'compat', label: 'Best compatible', desc: (() => { const c = resolveVideoChoice(i, 'compat', 'avc1', 'mp4'); return c && c.size ? `H.264 MP4 up to 1080p · ${sizeText(c)}` : 'H.264 MP4 up to 1080p, plays on any device'; })(), group: 'Smart' }].concat(rows.map((r) => ({ value: String(r.height), label: `${r.label}${r.fps > 30 ? ' ' + r.fps + 'fps' : ''}${r.hdr ? ' ' + r.hdr : ''}`, desc: [r.vcodec, r.container, r.has_audio ? '' : 'no audio', sizeText(r)].filter(Boolean).join(' · '), group: 'Manual' })));
        if (!rows.length && !i.is_playlist) say('warning', 'No video formats found', 'Only audio may be available for this link.');
        dd(f('Video quality', 'ddq'), { options: qopts, value: A.sel.quality, searchable: qopts.length > 8, ariaLabel: 'Video quality', onChange: (x) => { A.sel.quality = x; saveSel(); est(); } });
        dd(f('Video codec', 'ddc'), { options: [['any', 'Any (best)', 'Highest quality available'], ['avc1', 'H.264', 'Most compatible'], ['vp9', 'VP9', 'Efficient, great for WebM'], ['av01', 'AV1', 'Smallest files, needs modern players']].map(([value, label, desc]) => ({ value, label, desc })), value: A.sel.codec, ariaLabel: 'Video codec', onChange: (x) => { A.sel.codec = x; saveSel(); est(); } });
      } else {
        bd = dd(f('Audio bitrate', 'ddb'), { options: i.audio_formats.map((a) => ({ value: a.bitrate, label: a.label, desc: a.size ? `~${S.fmtBytes(a.size)}` : '' })), value: A.sel.bitrate, ariaLabel: 'Audio bitrate', onChange: (x) => { A.sel.bitrate = x; saveSel(); est(); } }); bd.setDisabled(A.sel.aformat === 'original');
      }
      est(); $('#go', pv).onclick = (e) => startDownload(e.currentTarget);
      const pl = $('#pl', pv); if (pl) { const tg = () => { const on = pl.getAttribute('aria-checked') !== 'true'; pl.setAttribute('aria-checked', on); patchSettings({ playlist: on }, true).catch(() => pl.setAttribute('aria-checked', !on)); }; pl.onclick = tg; pl.onkeydown = (e) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), tg()); }
    }
    const curNorm = normalizeMediaUrl(A.url || '');
    if (A.fetching.promise && A.fetching.url === curNorm) {
      renderFetchLoading(curNorm, A.fetching.startedAt);
      attachInFlight(A.fetching.promise);
    } else {
      drawPreview();
    }
    if (A.autoFetch && A.url) { A.autoFetch = false; doFetch(); }
  }
  views.video = downloader; views.audio = downloader;
  views.queue = (v) => { v.innerHTML = `<div class="view-head"><h1>Download Queue</h1><span class="sp"></span><button class="btn sm secondary" data-c="completed">Clear completed</button><button class="btn sm secondary" data-c="stopped">Clear stopped</button><button class="btn sm secondary" data-c="failed">Clear failed</button><button class="btn sm danger" data-c="all">Clear all eligible</button></div><div class="list" data-queue-host="all"></div>`; $$('[data-c]', v).forEach((b) => b.onclick = () => clearQueue(b.dataset.c)); };

  /* items (history & library) */
  function itemEl(i, library) {
    const el = h(`<div class="item ${library && !i.exists ? 'missing' : ''}">${i.thumbnail ? `<img src="${esc(i.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="ph"></div>'}<div class="grow"><b title="${esc(i.title)}">${esc(i.title || 'Untitled')}</b><div class="dim" style="font-size:12px">${esc(i.channel || '')} · ${esc((i.format || '').toUpperCase())} · ${S.fmtBytes(i.size)} · ${S.fmtDate(i.completed_at)}${library && !i.exists ? ' · file missing' : ''}</div></div><div class="row acts"></div></div>`);
    const acts = $('.acts', el); const add = (ic, tip, fn, cls = '') => { const b = h(`<button class="btn icon sm ${cls}" data-tip="${tip}" aria-label="${tip}">${icon(ic)}</button>`); b.onclick = fn; acts.append(b); return b; };
    add('info', 'Details', () => details(i));
    if (library && i.exists !== false) add('play', 'Play in app', () => S.browserStudio.preview(i));
    if (i.exists !== false) {
      const st = S.storage ? S.storage.getState(i, A.config) : (A.config.native || A.config.local ? 'SAVED' : 'AVAILABLE');
      if (A.config.native && S.native) {
        add('external', 'Open in external app', () => S.native.open(i.id).catch(fail));
        add('share', 'Share', () => S.native.share(i.id).catch(fail));
      } else if (S.env.electron || A.config.local || st === 'SAVED') {
        if (S.env.electron && i.filepath && window.studioNative?.openPath) add('external', 'Open file', () => window.studioNative.openPath(i.filepath).catch(fail));
        add('folder', 'Open folder', async () => { try { S.env.electron ? await window.studioNative.showItem(i.filepath) : await S.api.post(`/api/library/${i.id}/open`); } catch (e) { fail(e); } });
      } else {
        add('save', 'Save to device', () => S.browserStudio.saveCopy(i.id), 'save-copy');
      }
      if (i.filepath && !A.config.native) add('copy', 'Copy file path', () => S.copy(i.filepath));
    }
    add('retry', 'Re-download', async () => { try { const r = await S.api.post('/api/download', { url: i.url, mode: i.mode || 'video', title: i.title, channel: i.channel, thumbnail: i.thumbnail }); say(r.duplicate ? 'info' : 'started', r.duplicate ? 'Already in the queue' : 'Download started', i.title); } catch (e) { fail(e); } });
    add('trash', library ? 'Delete file' : 'Remove from history', async () => {
      const ok = await S.modal.confirm({ title: library ? 'Delete this file?' : 'Remove from history?', msg: library ? `“${i.title}” will be permanently deleted from the download folder.` : 'The file stays on disk; only the history entry is removed.', confirmLabel: library ? 'Delete file' : 'Remove', danger: true }); if (!ok) return;
      try { if (library) await S.api.del('/api/library/' + i.id); else { await S.api.del('/api/history/' + i.id); } el.remove(); say('success', library ? 'File deleted' : 'Removed', i.title); if (!library) route(); } catch (e) { fail(e); }
    }, 'danger');
    return el;
  }
  function details(i) { S.modal.open({ title: 'Download details', body: `<div class="list" style="gap:12px">${[['Title', i.title], ['Channel', i.channel], ['Source', i.url], ...(i.filepath ? [['File', i.filepath]] : []), ['Size', S.fmtBytes(i.size)], ['Format', (i.format || '').toUpperCase()], ['Finished', S.fmtDate(i.completed_at)]].map(([k, x]) => `<div><div class="faint" style="font-size:12px">${k}</div><div style="overflow-wrap:anywhere">${esc(x || '—')}</div></div>`).join('')}</div>`, actions: [{ label: 'Close', variant: 'primary', value: true }] }); }
  views.history = (v) => { v.innerHTML = `<div class="view-head"><h1>Download History</h1><span class="sp"></span><a class="btn sm secondary" href="#library">${icon('library')}Media Library</a></div><div class="list" id="hl"><div class="sk-card"><div class="skeleton sk-thumb"></div><div class="grow list" style="gap:8px"><div class="skeleton" style="height:14px;width:72%"></div><div class="skeleton" style="height:12px;width:45%"></div></div></div><div class="sk-card"><div class="skeleton sk-thumb"></div><div class="grow list" style="gap:8px"><div class="skeleton" style="height:14px;width:64%"></div><div class="skeleton" style="height:12px;width:40%"></div></div></div></div>`; S.api.get('/api/history').then((r) => { const l = $('#hl', v); l.innerHTML = r.items.length ? '' : `<div class="empty card">${icon('history')}<b>Your history is empty</b><span>Completed downloads are kept here across restarts.</span></div>`; r.items.forEach((i) => l.append(itemEl({ ...i, exists: undefined }, false))); }).catch(fail); };
  views.library = (v) => {
    v.innerHTML = `<div class="view-head"><h1>Media Library</h1></div><div class="filters"><div class="srch">${icon('search')}<input class="input" id="q" placeholder="Search title or channel" aria-label="Search library" value="${esc(A.lib.q)}"></div><div id="fs"></div><div id="ff"></div><div id="fm"></div></div><div class="list" id="ll"></div>`;
    const load = S.debounce(async () => { const p = new URLSearchParams({ q: A.lib.q, sort: A.lib.sort, fmt: A.lib.fmt, mode: A.lib.mode }); try { const r = await S.api.get('/api/library?' + p); const l = $('#ll', v); l.innerHTML = r.items.length ? '' : `<div class="empty card">${icon('library')}<b>No matching files</b><span>${A.lib.q || A.lib.fmt || A.lib.mode ? 'Try clearing the filters.' : 'Downloaded files show up here.'}</span></div>`; r.items.forEach((i) => l.append(itemEl(i, true))); } catch (e) { fail(e); } }, 120);
    $('#q', v).oninput = (e) => { A.lib.q = e.target.value; load(); };
    dd($('#fs', v), { options: [['date', 'Newest first'], ['name', 'Name A–Z'], ['size', 'Largest first']].map(([value, label]) => ({ value, label })), value: A.lib.sort, ariaLabel: 'Sort', onChange: (x) => { A.lib.sort = x; load(); } });
    dd($('#ff', v), { options: [['', 'All formats'], ['mp4', 'MP4'], ['mkv', 'MKV'], ['webm', 'WebM'], ['mp3', 'MP3'], ['m4a', 'M4A']].map(([value, label]) => ({ value, label })), value: A.lib.fmt, ariaLabel: 'Format filter', onChange: (x) => { A.lib.fmt = x; load(); } });
    dd($('#fm', v), { options: [['', 'Video and audio'], ['video', 'Video only'], ['audio', 'Audio only']].map(([value, label]) => ({ value, label })), value: A.lib.mode, ariaLabel: 'Type filter', onChange: (x) => { A.lib.mode = x; load(); } }); load();
  };
  S._internal = { A, views, go, say, fail, dd, track, patchSettings, route, upsert, setOnline, buildNav, buildSide, renderQueues, toggleNav, itemEl };
})(window.Studio);
