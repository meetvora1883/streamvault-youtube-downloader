(function (S) {
  const { $, $$, h, esc, icon } = S; const I = S._internal; const { A, views, say, fail, dd, patchSettings } = I;
  const toggleHTML = (id, on) => `<span class="toggle" role="switch" tabindex="0" id="${id}" aria-checked="${!!on}"></span>`;
  const opt = (arr) => arr.map(([value, label, desc, disabled]) => ({ value, label, desc, disabled }));

  /* ----- folder chooser ----- */
  async function chooseFolder() {
    if (S.env.electron) { const p = await window.studioNative.pickFolder(); return p || null; }
    if (!A.config.local) { S.modal.alert({ title: 'Folder is set on the PC', msg: 'Only the PC running Studio can change the download folder. Open Studio on that PC to change it.' }); return null; }
    let cur = A.config.download_dir; let pick = cur;
    return S.modal.open({ title: 'Choose download folder', kind: 'info', dismissValue: null, body: '<div class="list"><div class="row"><button class="btn sm secondary" id="up">Up</button><input class="input" id="path" aria-label="Folder path"></div><div class="dirlist" id="dirs"></div></div>', actions: [{ label: 'Cancel', variant: 'ghost', value: null }, { label: 'Use this folder', variant: 'primary', value: '__pick__' }],
      onMount: (body, done) => {
        const load = async (p) => { try { const r = await S.api.get('/api/fs/dirs?path=' + encodeURIComponent(p || '')); pick = r.path; cur = r; $('#path', body).value = r.path; $('#dirs', body).innerHTML = r.dirs.length ? '' : '<div class="empty">No subfolders</div>'; r.dirs.forEach((d) => { const b = h(`<button>${icon('folder')}${esc(d.name)}</button>`); b.onclick = () => load(d.path); $('#dirs', body).append(b); }); } catch (e) { fail(e); } };
        $('#up', body).onclick = () => load(cur.parent ?? ''); $('#path', body).onkeydown = (e) => { if (e.key === 'Enter') load(e.target.value); }; load(A.config.download_dir);
        const foot = body.parentElement.querySelector('.primary'); foot.onclick = () => done(pick);
      } }).then((v) => v === '__pick__' ? pick : v);
  }
  async function changeDir() { const p = await chooseFolder(); if (!p) return; try { await patchSettings({ download_dir: p }); A.config = await S.api.get('/api/config'); I.route(); } catch { } }

  /* ----- settings ----- */
  const SECS = (admin) => ['General', 'Appearance', ...(S.env.electron ? ['Notifications'] : []), 'Download', 'Audio', 'Video', ...(admin ? ['Queue', 'Network'] : []), A.config.native ? 'YouTube & Cookies' : 'Browser integration', 'Storage', ...(admin ? ['Advanced'] : []), 'About'];
  function row(label, desc, control) { const r = h(`<div class="set-row"><div><div>${esc(label)}</div>${desc ? `<div class="d">${esc(desc)}</div>` : ''}</div><div class="ctl"></div></div>`); $('.ctl', r).append(control); return r; }
  const sel = (key, options, label) => { const d = document.createElement('div'); dd(d, { options, value: String(A.settings[key]), ariaLabel: label, onChange: (v) => patchSettings({ [key]: typeof A.settings[key] === 'number' ? +v : v }) }); return d; };
  const tog = (key) => { const t = h(toggleHTML('t' + key, A.settings[key])); const f = () => { const on = t.getAttribute('aria-checked') !== 'true'; t.setAttribute('aria-checked', on); patchSettings({ [key]: on }).catch(() => t.setAttribute('aria-checked', !on)); }; t.onclick = f; t.onkeydown = (e) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), f()); return t; };
  const txt = (key, ph, type = 'text') => { const i = h(`<input class="input" type="${type}" placeholder="${esc(ph || '')}" aria-label="${esc(key)}">`); i.value = A.settings[key] ?? ''; i.onchange = () => patchSettings({ [key]: type === 'number' ? +i.value : i.value.trim() }).catch(() => i.value = A.settings[key] ?? ''); return i; };
  const range = (n) => Array.from({ length: n }, (_, k) => [String(k + 1), String(k + 1)]);

  const SECTIONS = {
    General: (b) => {
      const isMob = !!(A.config.native || S.env.capacitor || document.body.classList.contains('device-mobile'));
      b.append(
        row('Language', 'Only English is available in this version.', (() => { const d = document.createElement('div'); dd(d, { options: opt([['en', 'English'], ['es', 'Español', 'Translation not available yet', true], ['fr', 'Français', 'Translation not available yet', true], ['de', 'Deutsch', 'Translation not available yet', true]]), value: 'en', ariaLabel: 'Language' }); return d; })()),
        ...(!isMob ? [row('Collapse sidebar', 'Ctrl+B also toggles it.', (() => { const t = h(toggleHTML('tcol', document.body.classList.contains('nav-collapsed'))); t.onclick = () => { I.toggleNav(); t.setAttribute('aria-checked', document.body.classList.contains('nav-collapsed')); }; return t; })())] : []),
        ...(A.config.admin && !A.config.native ? [row('Check for yt-dlp updates on start', 'Needs internet access to PyPI.', tog('auto_update_check'))] : [])
      );
    },
    Appearance: (b) => { const d = document.createElement('div'); const o = () => [...S.themes.BUILTIN.map((t) => ({ value: t.id, label: t.name, group: 'Built-in' })), ...S.themes.custom.map((t) => ({ value: t.id, label: t.name, group: 'Custom' }))]; dd(d, { options: o(), value: S.themes.current, searchable: true, ariaLabel: 'Theme', onChange: (v) => { S.themes.apply(v); patchSettings({ theme: v }, true).catch(() => { }); } }); const bt = h(`<a class="btn secondary" href="#themes">${icon('theme')}Open Theme Studio</a>`); b.append(row('Theme', 'Applies instantly and is remembered.', d), row('Create or edit themes', 'Colors, radius, glass, blur, shadows, motion, fonts.', bt)); },
    Notifications: (b) => {
      const np = { enabled: true, soundOnComplete: true, privacyMode: false, taskbarProgress: true, ...S.store.get('win_notif_prefs', {}) };
      const winTog = (k) => {
        const t = h(toggleHTML('wn_' + k, np[k]));
        const f = () => { np[k] = t.getAttribute('aria-checked') !== 'true'; t.setAttribute('aria-checked', np[k]); S.store.set('win_notif_prefs', np); window.studioNative?.setNotifPrefs?.(np); };
        t.onclick = f; t.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); f(); } };
        return t;
      };
      b.append(
        row('Enable Windows Toasts', 'Show native Windows 10/11 notifications with video thumbnails.', winTog('enabled')),
        row('Sound on Completion', 'Play notification sound when a download finishes.', winTog('soundOnComplete')),
        row('Privacy Mode', 'Hide video titles and thumbnails in Windows Toast notifications.', winTog('privacyMode')),
        row('Taskbar Progress Bar', 'Show live download progress on the StreamVault taskbar icon.', winTog('taskbarProgress'))
      );
    },
    Download: (b) => { b.append(row('Output filename template', 'yt-dlp template, relative to the download folder.', txt('output_template')), row('Allow playlists', 'When off, only the single video is downloaded.', tog('playlist')), row('Embed thumbnail', 'JPEG cover art in MP4, MKV, MP3 and M4A.', tog('embed_thumbnail')), row('Embed metadata', 'Title, artist and channel via FFmpeg.', tog('embed_metadata'))); },
    Audio: (b) => { b.append(row('Default audio format', '', sel('audio_format', opt(fmtA), 'Audio format')), row('Default bitrate', 'Used when a request doesn’t specify one.', sel('audio_bitrate', opt([['320', '320 kbps — STUDIO'], ['256', '256 kbps — HIGH'], ['192', '192 kbps — STANDARD'], ['128', '128 kbps — LITE']]), 'Bitrate'))); },
    Video: (b) => { b.append(row('Preferred container', '', sel('container', opt([['mp4', 'MP4'], ['mkv', 'MKV'], ['webm', 'WebM']]), 'Container')), row('Preferred codec', '', sel('video_codec', opt([['any', 'Any (best)'], ['avc1', 'H.264'], ['vp9', 'VP9'], ['av01', 'AV1']]), 'Codec')), row('Download subtitles', 'Embedded into MP4/MKV when possible.', tog('subtitles')), row('Subtitle languages', 'Comma-separated codes, e.g. en,es', txt('subtitle_langs'))); },
    Queue: (b) => { b.append(row('Concurrent downloads', 'Takes effect immediately.', sel('max_concurrent', opt(range(8)), 'Concurrent downloads')), row('Retry count', '0–20', txt('retries', '', 'number')), row('Retry delay (seconds)', '0–300', txt('retry_delay', '', 'number'))); },
    Network: (b) => { b.append(row('Proxy', 'http://, https:// or socks5:// — leave empty for none.', txt('proxy', 'socks5://127.0.0.1:1080')), row('Network timeout (seconds)', '5–300', txt('timeout', '', 'number'))); },
    'YouTube & Cookies': (b) => SECTIONS['Browser integration'](b),
    'Browser integration': (b) => {
      if (A.config.native) {
        const badge = h(`<span class="badge ${A.config.cookies ? 'ok' : 'live'}">${A.config.cookies ? 'Signed In (Cookies Active)' : 'Cookieless Mode (Active — No Sign-In Needed)'}</span>`);
        b.append(row('Authentication Mode', 'Public YouTube videos work automatically without signing in.', badge));
      }
      const showBrowser = A.config.admin && A.config.local; const cs = sel('cookie_browser', opt([['none', 'Don’t use a browser'], ['chrome', 'Chrome'], ['firefox', 'Firefox'], ['edge', 'Edge'], ['brave', 'Brave'], ['opera', 'Opera'], ['vivaldi', 'Vivaldi']]), 'Cookie source'); if (showBrowser) b.append(row('Cookie source', 'Reads cookies from a browser installed on this computer. Only use for content you’re allowed to access.', cs));
      const up = h(`<div class="row wrap"><input type="file" accept=".txt" hidden id="cf">${A.config.native ? `<button class="btn primary" id="ytlogin">Sign in to YouTube (Auto-Save)</button><button class="btn secondary" id="ytapp">Open YouTube App</button>` : ''}<button class="btn secondary" id="cb">${icon('save')}${A.config.native ? 'Import cookies.txt' : 'Upload cookies.txt'}</button><button class="btn ghost danger" id="cd" ${A.config.cookies ? '' : 'disabled'}>${A.config.native ? 'Sign Out / Clear' : 'Remove'}</button></div>`);
      if (A.config.native) {
        $('#ytlogin', up).onclick = async () => { try { const r = await S.api.post('/api/cookies/youtube-login'); if (r.cookies) { A.config.cookies = true; say('success', 'YouTube signed in', 'Session cookies saved for downloads'); I.route(); } else say('info', 'Sign-in cancelled', 'No cookies were saved'); } catch (x) { fail(x); } };
        $('#ytapp', up).onclick = () => { S.native.openYouTubeApp().catch((x) => fail(x)); };
      }
      $('#cb', up).onclick = () => $('#cf', up).click(); $('#cf', up).onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const fd = new FormData(); fd.append('file', f); try { const r = await S.api.req('POST', '/api/cookies/upload', fd); A.config.cookies = true; say('success', 'Cookies saved', `${r.entries} entries stored privately for your session`); I.route(); } catch (x) { fail(x); } };
      $('#cd', up).onclick = async () => { try { await S.api.del('/api/cookies'); A.config.cookies = false; say('info', 'Cookies removed'); I.route(); } catch (x) { fail(x); } };
      b.append(row('Cookies file', A.config.cookies ? 'Your cookies.txt is stored privately for your session only. Its contents are never shown.' : 'Optional. Netscape format, up to 1 MB. Only for content you’re allowed to access.', up));
      b.append(h(`<details class="errdet" style="margin-top:8px"><summary style="cursor:pointer;font-weight:600;font-size:13px">How to get cookies.txt (3 steps)</summary><ol class="dim" style="margin:8px 0 0 18px;font-size:12.5px;line-height:1.6"><li>Open YouTube in a browser (Chrome / Kiwi / Firefox) and sign in.</li><li>Export cookies in Netscape format using a <b>Get cookies.txt LOCALLY</b> extension${A.config.native ? ' (or tap <b>Sign in to YouTube</b> above)' : ''}.</li><li>Tap <b>Upload cookies.txt</b> and select the saved file.</li></ol></details>`));
          },
    Storage: (b) => { if (A.config.native) return b.append(row('Where files are stored', `${A.config.free_h || '—'} free on this phone. Finished videos and audio automatically save to your public Downloads/StreamVault folder and appear in Gallery & Music apps.`, h('<span class="badge ok">Downloads/StreamVault</span>'))); if (!A.config.admin) return b.append(row('Where files are stored', A.config.retention_hours ? `Downloads are prepared on the server and deleted after ${A.config.retention_hours} hours. Use Save to device to keep them.` : 'Downloads are stored on the server.', h('<span class="badge">Server</span>'))); const c = h(`<div class="row"><input class="input" readonly value="${esc(A.config.download_dir || '')}" aria-label="Download folder"><button class="btn secondary">${icon('folder')}Change</button></div>`); $('button', c).onclick = changeDir; b.append(row('Download folder', `${A.config.free_h || '—'} free. ${A.config.local ? '' : 'Set on the server.'}`, c)); },
    Advanced: (b) => {
      if (A.config.native) {
        const up = h('<button class="btn primary">Update yt-dlp</button>');
        up.onclick = async () => { up.classList.add('loading'); try { const r = await S.api.post('/api/ytdlp/update'); S.modal.alert({ title: 'Engine updated', msg: r.message, kind: 'success' }); } catch (x) { fail(x); } finally { up.classList.remove('loading'); } };
        b.append(
          row('Android Native Engine', 'Bundles yt-dlp, FFmpeg, QuickJS (libqjs.so), and Aria2c on-device.', h('<span class="badge ok">QuickJS + Aria2c</span>')),
          row('Update yt-dlp', 'Pulls the latest yt-dlp extractor update to resolve YouTube format changes.', up),
          row('FFmpeg', 'Bundled inside StreamVault APK.', h('<span class="badge ok">Installed</span>')),
          row('Output Folder', 'Public Downloads/StreamVault (MediaScanner indexed).', h('<span class="badge">Downloads/StreamVault</span>'))
        );
        return;
      }
      const diag = (dl) => async (e) => { const btn = e.currentTarget; btn.classList.add('loading'); try { const r = await S.api.get('/api/diagnostics?download=' + (dl ? 1 : 0)); S.modal.open({ title: dl ? 'Test download' : 'System checks', kind: r.checks.every((c) => c.ok) ? 'success' : 'warning', wide: true, body: `<div class="list">${r.checks.map((c) => `<div><div class="row"><span class="badge ${c.ok ? 'ok' : 'err'}">${c.ok ? 'OK' : 'FAIL'}</span><b>${esc(c.name)}</b></div><div class="dim" style="overflow-wrap:anywhere;white-space:pre-wrap">${esc(c.detail)}</div>${!c.ok && c.hint ? `<div style="color:var(--warning);font-size:13px">${esc(c.hint)}</div>` : ''}</div>`).join('')}</div>` }); } catch (x) { fail(x); } finally { btn.classList.remove('loading'); } };
      const c1 = h('<button class="btn secondary">Run checks</button>'); c1.onclick = diag(false);
      const c2 = h('<button class="btn secondary">Test download</button>'); c2.onclick = diag(true);
      const up = h(`<button class="btn secondary">${A.config.native ? 'Update yt-dlp (Nightly)' : 'Update yt-dlp'}</button>`); up.onclick = async () => { up.classList.add('loading'); try { const r = await S.api.post('/api/ytdlp/update'); S.modal.alert({ title: 'yt-dlp updated', msg: r.message, kind: 'success' }); } catch (x) { fail(x); } finally { up.classList.remove('loading'); } };
      b.append(row('Diagnostics', 'Checks yt-dlp, FFmpeg, Deno, folders and internet. “Test download” fetches a short public clip.', (() => { const w = h('<div class="row wrap"></div>'); w.append(c1, c2); return w; })()), row('Update yt-dlp', A.config.native ? 'Pulls the latest yt-dlp nightly build to bypass YouTube sign-in walls.' : 'Fixes most “download suddenly stopped working” problems. Restart StreamVault afterwards.', up));
      const u = h('<button class="btn secondary">Check yt-dlp version</button>'); u.onclick = async () => { u.classList.add('loading'); try { const r = await S.api.get('/api/ytdlp/version'); say(r.update_available ? 'warning' : 'success', 'yt-dlp', r.latest ? (r.update_available ? `Update available: ${r.installed} → ${r.latest}. Run: pip install -U yt-dlp` : `Up to date (${r.installed})`) : r.error); } catch (e) { fail(e); } finally { u.classList.remove('loading'); } }; b.append(row('yt-dlp version', `Installed: ${A.config.ytdlp || 'unknown'}`, u), row('FFmpeg', A.config.ffmpeg ? 'Found' : 'Not found on this server. Run 1_setup_windows.bat.', h(`<span class="badge ${A.config.ffmpeg ? 'ok' : 'err'}">${A.config.ffmpeg ? 'Installed' : 'Missing'}</span>`))); },
    About: (b) => { b.append(h(aboutHTML())); const ub = $('#sv-about-upd', b); if (ub) ub.onclick = async () => { ub.classList.add('loading'); try { const r = await S.api.post('/api/ytdlp/update'); say('success', 'Engine', r.message || 'Up to date'); } catch (e) { fail(e); } finally { ub.classList.remove('loading'); } }; }
  };
  const fmtA = [['mp3', 'MP3'], ['m4a', 'M4A'], ['original', 'Original audio']];
  views.settings = (v) => {
    const SEC = SECS(A.config.admin); let cur = SEC.includes(I.settingsTab) ? I.settingsTab : 'General';
    v.innerHTML = `<div class="view-head"><h1>Settings</h1></div><div class="set-tabs" role="tablist"></div><div class="card set-sec" id="sb"></div>`;
    const tabs = $('.set-tabs', v); SEC.forEach((s) => { const b = h(`<button role="tab" aria-selected="${s === cur}">${s}</button>`); b.onclick = () => { I.settingsTab = cur = s; $$('button', tabs).forEach((x) => x.setAttribute('aria-selected', x === b)); draw(); }; tabs.append(b); });
    const draw = () => { I.dropdowns?.forEach?.((d) => d.close(false)); const sb = $('#sb', v); sb.replaceChildren(); sb.style.animation = 'none'; void sb.offsetWidth; sb.style.animation = ''; SECTIONS[cur](sb); };
    draw();
  };
  const aboutHTML = () => {
    const isMob = !!(A.config.native || document.body.classList.contains('device-mobile'));
    const edition = A.config.native ? 'Mobile Edition' : S.env.electron ? 'Desktop Edition' : 'Web Edition';
    const modeLabel = A.config.native ? '100% On-Device (Private)' : A.config.local ? 'Local Engine' : 'Server-Side Processing';
    const storageLoc = A.config.native ? 'Downloads / StreamVault' : (A.config.download_dir || 'Server storage');
    const showKeys = !isMob && matchMedia('(pointer:fine)').matches;
    return `<div class="list" style="gap:14px">
      <div class="row" style="gap:14px;align-items:center">
        <span class="logo-mark" style="width:44px;height:44px;border-radius:12px;box-shadow:0 6px 20px color-mix(in srgb,var(--accent) 30%,transparent)"></span>
        <div class="grow">
          <div class="row wrap" style="gap:8px;align-items:center"><h2 style="margin:0">StreamVault</h2><span class="badge live">v${esc(A.config.version || '3.0.0')} · ${edition}</span></div>
          <div class="dim" style="font-size:13px">Fast, private on-device media archiver</div>
        </div>
      </div>
      <div class="list" style="gap:0;border:1px solid var(--border);border-radius:var(--radius);padding:4px 12px">
        <div class="set-row" style="padding:10px 0"><div><div>Engine Status</div></div><div class="ctl row" style="gap:8px"><span class="badge ok">Ready</span>${A.config.native ? '<button type="button" class="btn sm secondary" id="sv-about-upd">Check for Engine Updates</button>' : ''}</div></div>
        <div class="set-row" style="padding:10px 0"><div><div>Processing Mode</div></div><div class="ctl dim">${modeLabel}</div></div>
        <div class="set-row" style="padding:10px 0;border-bottom:0"><div><div>Storage Location</div></div><div class="ctl dim tnum" style="overflow-wrap:anywhere">${esc(storageLoc)}</div></div>
      </div>
      <details class="errdet">
        <summary style="cursor:pointer;font-weight:600;font-size:13px">Technical Details</summary>
        <div class="row wrap" style="margin-top:10px;gap:8px">
          ${A.config.admin ? `<span class="badge ${A.config.ffmpeg ? 'ok' : 'err'}">FFmpeg ${A.config.ffmpeg ? 'found' : 'missing'}</span><span class="badge">yt-dlp ${esc(A.config.ytdlp || '—')}</span>` : '<span class="badge ok">Server-side processing</span>'}
          ${A.config.native ? '<span class="badge ok">QuickJS + Aria2c</span>' : ''}
        </div>
      </details>
      ${showKeys ? '<h3>Keyboard shortcuts</h3><div class="list" style="gap:6px"><div><span class="kbd">Ctrl</span> + <span class="kbd">K</span> focus link field</div><div><span class="kbd">Ctrl</span> + <span class="kbd">B</span> collapse sidebar</div><div><span class="kbd">Alt</span> + <span class="kbd">1</span>–<span class="kbd">9</span> switch section</div><div><span class="kbd">Esc</span> close menus and dialogs</div></div>' : ''}
      <div class="faint" style="font-size:12px">For personal &amp; authorized media only. Does not bypass DRM or paywalls.</div>
    </div>`;
  };
  views.about = (v) => {
    v.innerHTML = `<div class="view-head"><h1>About</h1></div><div class="card">${aboutHTML()}</div>`;
    const ub = $('#sv-about-upd', v);
    if (ub) ub.onclick = async () => { ub.classList.add('loading'); try { const r = await S.api.post('/api/ytdlp/update'); say('success', 'Engine', r.message || 'Up to date'); } catch (e) { fail(e); } finally { ub.classList.remove('loading'); } };
  };

  /* ----- theme studio ----- */
  let draft = null, editingId = null;
  views.themes = (v) => {
    const tm = S.themes; const start = tm.custom.find((t) => t.id === tm.current);
    if (!draft) { draft = start ? { ...tm.DEFAULT_CUSTOM, ...start.vars } : fromBuiltin(); editingId = start ? start.id : null; }
    v.innerHTML = `<div class="view-head"><h1>Theme Studio</h1><span class="sp"></span><button class="btn sm secondary" id="imp">Import</button><button class="btn sm secondary" id="exp">Export</button><input type="file" id="impf" accept=".json,application/json" hidden></div>
    <div class="card"><h3 style="margin-bottom:10px">Built-in themes</h3><div class="swatches" id="sw"></div></div>
    <div class="studio"><div class="card" id="ctl"></div><div class="list"><div class="card" id="pvw"></div><div class="card"><h3 style="margin-bottom:10px">Your themes</h3><div class="list" id="mine"></div></div></div></div>`;
    const sw = $('#sw', v); tm.BUILTIN.forEach((t) => { const b = h(`<button class="sw" aria-pressed="${tm.current === t.id}"><i style="background:linear-gradient(135deg,${t.sw[1]},${t.sw[2]});box-shadow:inset 0 0 0 14px ${t.sw[0]}00"></i>${esc(t.name)}</button>`); b.firstChild.style.background = `linear-gradient(90deg,${t.sw[0]} 40%,${t.sw[1]} 40% 70%,${t.sw[2]} 70%)`; b.onclick = () => { tm.apply(t.id); patchSettings({ theme: t.id }, true).catch(() => { }); draft = fromBuiltin(); editingId = null; views.themes(v); }; sw.append(b); });
    const c = $('#ctl', v); const ctl = (label, el) => { const r = h(`<div class="ctl-row"><label>${label}</label><div></div></div>`); $('div', r).append(el); c.append(r); };
    const color = (k, label) => { const i = h(`<input type="color" aria-label="${label}">`); i.value = hex(draft[k]); i.oninput = () => { draft[k] = i.value; tm.preview(draft); }; ctl(label, i); };
    c.append(h('<h3 style="margin-bottom:6px">Customize</h3>'));
    [['--bg', 'Background'], ['--surface', 'Surface'], ['--accent', 'Primary accent'], ['--accent-2', 'Secondary accent'], ['--text', 'Text'], ['--border', 'Border'], ['--success', 'Success'], ['--warning', 'Warning'], ['--error', 'Error']].forEach(([k, l]) => color(k, l));
    const rng = (k, l, min, max, unit = '') => { const w = h(`<div class="row"><input type="range" min="${min}" max="${max}" aria-label="${l}"><span class="dim tnum" style="width:44px;text-align:right"></span></div>`); const i = $('input', w), o = $('span', w); i.value = draft[k]; o.textContent = draft[k] + unit; i.oninput = () => { draft[k] = +i.value; o.textContent = i.value + unit; tm.preview(draft); }; ctl(l, w); };
    rng('--radius', 'Corner radius', 2, 24, 'px'); rng('--glass', 'Glass intensity', 0, 100, '%'); rng('--blur', 'Blur', 0, 40, 'px'); rng('--shadow', 'Shadow', 0, 100, '%'); rng('--motion', 'Animation', 0, 150, '%');
    const f = document.createElement('div'); dd(f, { options: Object.keys(tm.FONTS).map((k) => ({ value: k, label: { system: 'System (Segoe UI)', serif: 'Serif', mono: 'Monospace', rounded: 'Rounded', humanist: 'Humanist' }[k] })), value: draft['--font'], ariaLabel: 'Font', onChange: (x) => { draft['--font'] = x; tm.preview(draft); } }); ctl('Font', f);
    const d = document.createElement('div'); dd(d, { options: [{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }], value: draft['--density'], ariaLabel: 'Spacing', onChange: (x) => { draft['--density'] = x; tm.preview(draft); } }); ctl('Spacing', d);
    const bar = h('<div class="row wrap" style="margin-top:14px"></div>'); const mk = (label, cls, fn) => { const b = h(`<button class="btn sm ${cls}">${label}</button>`); b.onclick = fn; bar.append(b); };
    mk('Save as new', 'primary', async () => { const n = await askName('Save theme', 'My theme'); if (!n) return; try { editingId = await tm.save(n, draft); tm.apply(editingId); patchSettings({ theme: editingId }, true).catch(() => { }); say('success', 'Theme saved', n); views.themes(v); } catch (e) { fail(e); } });
    if (editingId) { mk('Update', 'secondary', async () => { const t = tm.custom.find((x) => x.id === editingId); try { await tm.save(t.name, draft, editingId); say('success', 'Theme updated', t.name); views.themes(v); } catch (e) { fail(e); } }); mk('Rename', 'secondary', async () => { const t = tm.custom.find((x) => x.id === editingId); const n = await askName('Rename theme', t.name); if (!n) return; try { await tm.save(n, t.vars, editingId); views.themes(v); } catch (e) { fail(e); } }); }
    mk('Reset to default', 'ghost', () => { draft = { ...tm.DEFAULT_CUSTOM }; editingId = null; tm.apply('obsidian', false); views.themes(v); say('info', 'Reset', 'Editor reset to Obsidian values'); }); c.append(bar);
    $('#pvw', v).innerHTML = `<h3 style="margin-bottom:12px">Live preview</h3><div class="list"><div class="task active"><div class="t"><div class="th"></div><div><div class="title">Sample video title</div><span class="badge live">Downloading · 64%</span></div></div><div class="progress"><i style="width:64%"></i></div><div class="meta"><span>412.5 MB / 2.40 GB</span><span>18.6 MB/s</span><span>1h 12m 30s</span></div></div><div class="row wrap"><button class="btn primary">Primary</button><button class="btn secondary">Secondary</button><button class="btn danger">Danger</button><span class="badge ok">Success</span><span class="badge warn">Warning</span><span class="badge err">Error</span></div></div>`;
    const mine = $('#mine', v); if (!tm.custom.length) mine.innerHTML = '<div class="dim">No saved themes yet. Adjust the controls and choose Save as new.</div>';
    tm.custom.forEach((t) => { const r = h(`<div class="row"><span class="grow">${esc(t.name)}</span></div>`); const a = h('<button class="btn sm secondary">Apply</button>'); a.onclick = () => { tm.apply(t.id); patchSettings({ theme: t.id }, true).catch(() => { }); draft = { ...tm.DEFAULT_CUSTOM, ...t.vars }; editingId = t.id; views.themes(v); }; const x = h(`<button class="btn sm icon danger" aria-label="Delete ${esc(t.name)}">${icon('trash')}</button>`); x.onclick = async () => { if (!await S.modal.confirm({ title: 'Delete theme?', msg: `“${t.name}” will be removed.`, confirmLabel: 'Delete', danger: true })) return; try { await tm.remove(t.id); if (editingId === t.id) editingId = null; views.themes(v); } catch (e) { fail(e); } }; r.append(a, x); mine.append(r); });
    $('#exp', v).onclick = () => { const t = { name: editingId ? tm.custom.find((x) => x.id === editingId).name : 'Studio theme', vars: draft }; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([tm.exportJSON(t)], { type: 'application/json' })); a.download = t.name.replace(/\W+/g, '-').toLowerCase() + '.studio-theme.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
    $('#imp', v).onclick = () => $('#impf', v).click(); $('#impf', v).onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const t = tm.parseImport(await f.text()); editingId = await tm.save(t.name, t.vars); tm.apply(editingId); draft = { ...tm.DEFAULT_CUSTOM, ...t.vars }; say('success', 'Theme imported', t.name); views.themes(v); } catch (x) { fail(x); } };
  };
  function hex(x) { return /^#[0-9a-f]{6}$/i.test(x) ? x : '#000000'; }
  function fromBuiltin() { const cs = getComputedStyle(document.documentElement); const out = { ...S.themes.DEFAULT_CUSTOM }; ['--bg', '--surface', '--accent', '--accent-2', '--text', '--success', '--warning', '--error'].forEach((k) => { const v = cs.getPropertyValue(k).trim(); if (/^#[0-9a-f]{6}$/i.test(v)) out[k] = v; }); return out; }
  document.addEventListener('themechange', (e) => { if (!S.themes.custom.some((t) => t.id === e.detail) && location.hash === '#themes') { draft = null; } });
  function askName(title, val) { return S.modal.open({ title, body: `<input class="input" id="nm" maxlength="60" value="${esc(val)}" aria-label="Theme name">`, dismissValue: null, actions: [{ label: 'Cancel', variant: 'ghost', value: null }, { label: 'Save', variant: 'primary', value: '__ok__' }], onMount: (b, done) => { $('#nm', b).onkeydown = (e) => { if (e.key === 'Enter') done('__ok__'); }; } }).then((r) => r === '__ok__' ? (document.querySelector('#nm')?.value || val).trim() || null : null); }
})(window.Studio);
