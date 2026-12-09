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
  const SECS = (admin) => ['General', 'Appearance', ...((S.env.electron || A.config.native) ? ['Notifications'] : []), 'Download', 'Audio', 'Video', ...(admin ? ['Queue', 'Network'] : []), A.config.native ? 'YouTube & Cookies' : 'Browser integration', 'Storage', ...(admin ? ['Advanced'] : []), ...(S.store.get('sv_dev_mode', false) ? ['Developer Logs'] : []), 'About'];
  function row(label, desc, control) { const r = h(`<div class="set-row"><div><div>${esc(label)}</div>${desc ? `<div class="d">${esc(desc)}</div>` : ''}</div><div class="ctl"></div></div>`); $('.ctl', r).append(control); return r; }
  const sel = (key, options, label) => { const d = document.createElement('div'); dd(d, { options, value: String(A.settings[key]), ariaLabel: label, onChange: (v) => patchSettings({ [key]: typeof A.settings[key] === 'number' ? +v : v }) }); return d; };
  const tog = (key) => { const t = h(toggleHTML('t' + key, A.settings[key])); const f = () => { const on = t.getAttribute('aria-checked') !== 'true'; t.setAttribute('aria-checked', on); patchSettings({ [key]: on }).catch(() => t.setAttribute('aria-checked', !on)); }; t.onclick = f; t.onkeydown = (e) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), f()); return t; };
  const txt = (key, ph, type = 'text') => { const i = h(`<input class="input" type="${type}" placeholder="${esc(ph || '')}" aria-label="${esc(key)}">`); i.value = A.settings[key] ?? ''; i.onchange = () => patchSettings({ [key]: type === 'number' ? +i.value : i.value.trim() }).catch(() => i.value = A.settings[key] ?? ''); return i; };
  const range = (n) => Array.from({ length: n }, (_, k) => [String(k + 1), String(k + 1)]);

  const SECTIONS = {
    General: (b) => {
      const isMob = !!(A.config.native || S.env.capacitor || document.body.classList.contains('device-mobile'));
      const devTog = (() => {
        const t = h(toggleHTML('tdevmode', !!S.store.get('sv_dev_mode', false)));
        const f = () => {
          const on = t.getAttribute('aria-checked') !== 'true';
          t.setAttribute('aria-checked', on);
          S.store.set('sv_dev_mode', on);
          if (S.mobile && S.mobile.refreshDevLogPill) S.mobile.refreshDevLogPill();
          say('info', 'Developer Mode', on ? 'Developer Logs tab enabled.' : 'Developer Mode disabled.');
          I.route();
        };
        t.onclick = f;
        t.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); f(); } };
        return t;
      })();
      if (isMob) {
        const mobPrefTog = (id, key, val) => {
          const t = h(toggleHTML(id, val));
          const f = () => {
            const on = t.getAttribute('aria-checked') !== 'true';
            t.setAttribute('aria-checked', on);
            if (S.mobile && S.mobile.savePrefs) S.mobile.savePrefs({ [key]: on });
            else S.store.set('sv_' + key, on);
          };
          t.onclick = f;
          t.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); f(); } };
          return t;
        };
        const mp = (S.mobile && S.mobile.prefs) || { autoFetch: true, privacyMode: false, wifiOnly: false };
        b.append(
          row('Language', 'Only English is available in this version.', (() => { const d = document.createElement('div'); dd(d, { options: opt([['en', 'English'], ['es', 'Español', 'Translation not available yet', true], ['fr', 'Français', 'Translation not available yet', true], ['de', 'Deutsch', 'Translation not available yet', true]]), value: 'en', ariaLabel: 'Language' }); return d; })()),
          row('Auto-Redirect & Fetch on Paste', 'Automatically open Video Downloader and inspect pasted/shared YouTube links.', mobPrefTog('tautofetch', 'autoFetch', mp.autoFetch !== false)),
          row('Notification Privacy Mode', 'Hide video titles and thumbnails on the lock screen.', mobPrefTog('tpriv', 'privacyMode', !!mp.privacyMode)),
          row('Wi-Fi Only Downloads', 'Auto-pause active downloads when switching to cellular data.', mobPrefTog('twifi', 'wifiOnly', !!mp.wifiOnly)),
          row('Developer Mode', 'Show step-by-step timing waterfall, fallback events, and raw yt-dlp logs.', devTog)
        );
        return;
      }
      b.append(
        row('Language', 'Only English is available in this version.', (() => { const d = document.createElement('div'); dd(d, { options: opt([['en', 'English'], ['es', 'Español', 'Translation not available yet', true], ['fr', 'Français', 'Translation not available yet', true], ['de', 'Deutsch', 'Translation not available yet', true]]), value: 'en', ariaLabel: 'Language' }); return d; })()),
        row('Collapse sidebar', 'Ctrl+B also toggles it.', (() => { const t = h(toggleHTML('tcol', document.body.classList.contains('nav-collapsed'))); t.onclick = () => { I.toggleNav(); t.setAttribute('aria-checked', document.body.classList.contains('nav-collapsed')); }; return t; })()),
        ...(A.config.admin ? [row('Check for yt-dlp updates on start', 'Needs internet access to PyPI.', tog('auto_update_check'))] : []),
        row('Developer Mode', 'Show step-by-step timing waterfall, fallback events, and raw yt-dlp logs.', devTog)
      );
    },
    Appearance: (b) => { const d = document.createElement('div'); const o = () => [...S.themes.BUILTIN.map((t) => ({ value: t.id, label: t.name, group: 'Built-in' })), ...S.themes.custom.map((t) => ({ value: t.id, label: t.name, group: 'Custom' }))]; dd(d, { options: o(), value: S.themes.current, searchable: true, ariaLabel: 'Theme', onChange: (v) => { S.themes.apply(v); patchSettings({ theme: v }, true).catch(() => { }); } }); const bt = h(`<a class="btn secondary" href="#themes">${icon('theme')}Open Theme Studio</a>`); b.append(row('Theme', 'Applies instantly and is remembered.', d), row('Create or edit themes', 'Colors, radius, glass, blur, shadows, motion, fonts.', bt)); },
    Notifications: (b) => {
      const box = h('<div class="list" data-sec="Notifications"></div>');
      if (A.config.native) {
        const mp = (S.mobile && S.mobile.prefs) || { notifEnabled: true, notifStyle: 'rich', privacyMode: false, wifiOnly: false };
        const mobTog = (id, key, val) => {
          const t = h(toggleHTML(id, val));
          const f = () => {
            const on = t.getAttribute('aria-checked') !== 'true';
            t.setAttribute('aria-checked', on);
            if (S.mobile && S.mobile.savePrefs) S.mobile.savePrefs({ [key]: on });
            else S.store.set('sv_' + key, on);
          };
          t.onclick = f;
          t.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); f(); } };
          return t;
        };
        const styleSel = (() => {
          const d = document.createElement('div');
          dd(d, {
            options: opt([
              ['rich', 'Rich Artwork & Telemetry', 'Blurred backdrop, thumbnail, quality badge, speed/ETA & duration'],
              ['compact', 'Compact Clean Card', 'Crisp thumbnail, progress bar & action buttons'],
              ['minimal', 'Minimal Text & Progress', 'Lightweight status text & progress bar only']
            ]),
            value: mp.notifStyle || 'rich',
            ariaLabel: 'Notification View Style',
            onChange: (v) => {
              if (S.mobile && S.mobile.savePrefs) S.mobile.savePrefs({ notifStyle: v });
              const SVNotif = window.Capacitor?.Plugins?.StreamVaultNotification;
              if (SVNotif && SVNotif.previewNotification) SVNotif.previewNotification().catch(() => {});
              say('success', 'Notifications', `Notification style set to ${v}`);
            }
          });
          return d;
        })();
        const prevBtn = h('<button type="button" class="btn secondary">Preview Notification</button>');
        prevBtn.onclick = () => {
          const SVNotif = window.Capacitor?.Plugins?.StreamVaultNotification;
          if (SVNotif && SVNotif.previewNotification) {
            SVNotif.previewNotification().catch(() => {});
            say('info', 'Preview Sent', 'Check your notification shade.');
          }
        };
        const batBtn = h('<button type="button" class="btn secondary">Battery Settings</button>');
        batBtn.onclick = () => {
          if (S.mobile && S.mobile.battery) S.mobile.battery.openSettings().catch(() => {});
          else {
            const SVNotif = window.Capacitor?.Plugins?.StreamVaultNotification;
            if (SVNotif && SVNotif.openBatteryOptimizationSettings) SVNotif.openBatteryOptimizationSettings().catch(() => {});
            else if (SVNotif && SVNotif.openBatterySettings) SVNotif.openBatterySettings().catch(() => {});
            else say('info', 'Battery Optimization', 'Allow StreamVault to run in the background in Android Settings.');
          }
        };
        const batDiag = h('<div class="set-row" id="mn_bat_diag"><div><div>Battery &amp; OEM Background Diagnostics <span class="badge" id="mn_bat_badge">Checking…</span></div><div class="d" id="mn_bat_desc">Checking Android battery optimization status…</div></div><div class="ctl" style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn sm secondary" id="mn_bat_recheck">Re-check</button><button type="button" class="btn sm ghost" id="mn_bat_show_banner" style="display:none">Show Banner</button></div></div>');
        const renderBatDiag = (st) => {
          if (!batDiag.isConnected && !box.contains(batDiag)) return;
          const badge = $('#mn_bat_badge', batDiag);
          const desc = $('#mn_bat_desc', batDiag);
          const showBtn = $('#mn_bat_show_banner', batDiag);
          const dev = [st.manufacturer, st.model].filter(Boolean).join(' ');
          const oemNote = dev ? ` Device: ${dev}${st.isPowerSaveMode ? ' · Power Saver ON' : ''}.` : '';
          if (st.ignoring) {
            badge.textContent = 'Unrestricted';
            badge.className = 'badge ok';
            desc.textContent = `Battery optimization is disabled for StreamVault.${oemNote} Note: some OEMs (Xiaomi, Samsung, OnePlus, Vivo, Oppo) also enforce separate Autostart or Sleeping Apps rules.`;
            showBtn.style.display = 'none';
          } else {
            badge.textContent = st.status === 'dismissed' ? 'Optimized (Banner Dismissed)' : 'Optimized (Restricted)';
            badge.className = 'badge warn';
            desc.textContent = `Android battery optimization is active and may throttle background downloads or Doze wakeups.${oemNote}`;
            showBtn.style.display = st.status === 'dismissed' ? '' : 'none';
          }
        };
        $('#mn_bat_recheck', batDiag).onclick = () => {
          if (S.mobile && S.mobile.battery) S.mobile.battery.refresh().then(renderBatDiag);
        };
        $('#mn_bat_show_banner', batDiag).onclick = () => {
          if (S.mobile && S.mobile.battery) S.mobile.battery.resetDismissed().then(renderBatDiag);
        };
        const onBatChanged = (e) => { if (batDiag.isConnected) renderBatDiag(e.detail || {}); };
        document.addEventListener('sv-bat-changed', onBatChanged);
        if (S.mobile && S.mobile.battery) {
          S.mobile.battery.refresh().then(renderBatDiag);
        }
        const permRow = h('<div class="set-row" id="mn_perm_row" style="display:none"><div><div>Android Notification Permission</div><div class="d" id="mn_perm_desc">Permission is denied in Android system settings. Your saved preference is preserved.</div></div><div class="ctl"><button type="button" class="btn sm primary" id="mn_perm_btn">Grant Permission</button></div></div>');
        const SVNotif = window.Capacitor?.Plugins?.StreamVaultNotification;
        if (SVNotif && SVNotif.getNotificationStatus) {
          SVNotif.getNotificationStatus().then((st) => {
            if (st && !st.granted && permRow.isConnected) {
              permRow.style.display = '';
              $('#mn_perm_btn', permRow).onclick = () => {
                if (SVNotif.openNotificationSettings) SVNotif.openNotificationSettings().catch(() => {});
                else if (SVNotif.requestNotificationPermission) SVNotif.requestNotificationPermission().catch(() => {});
              };
            }
          }).catch(() => {});
        }
        box.append(
          permRow,
          row('Download Notifications', 'Show optional active, completed, and error download cards. Required foreground notification stays minimal when off.', mobTog('mn_en', 'notifEnabled', mp.notifEnabled !== false)),
          row('Notification View Style', 'Choose how StreamVault notification cards appear in your shade.', styleSel),
          row('Live Shade Preview', 'Push a sample notification card to test the selected style.', prevBtn),
          row('Notification Privacy Mode', 'Hide video titles and thumbnails on the lock screen.', mobTog('mn_priv', 'privacyMode', !!mp.privacyMode)),
          row('Wi-Fi Only Downloads', 'Auto-pause active downloads when switching to cellular data.', mobTog('mn_wifi', 'wifiOnly', !!mp.wifiOnly)),
          row('Battery Optimization', 'Exempt StreamVault from Android battery optimization for reliable background downloads.', batBtn),
          batDiag
        );
        b.append(box);
        return;
      }
      const np = { enabled: true, soundOnComplete: true, privacyMode: false, taskbarProgress: true, ...S.store.get('win_notif_prefs', {}) };
      const winTog = (k) => {
        const t = h(toggleHTML('wn_' + k, np[k]));
        const f = () => { np[k] = t.getAttribute('aria-checked') !== 'true'; t.setAttribute('aria-checked', np[k]); S.store.set('win_notif_prefs', np); window.studioNative?.setNotifPrefs?.(np); };
        t.onclick = f; t.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); f(); } };
        return t;
      };
      box.append(
        row('Enable Windows Toasts', 'Show native Windows 10/11 notifications with video thumbnails.', winTog('enabled')),
        row('Sound on Completion', 'Play notification sound when a download finishes.', winTog('soundOnComplete')),
        row('Privacy Mode', 'Hide video titles and thumbnails in Windows Toast notifications.', winTog('privacyMode')),
        row('Taskbar Progress Bar', 'Show live download progress on the StreamVault taskbar icon.', winTog('taskbarProgress'))
      );
      b.append(box);
    },
    Download: (b) => {
      const VARS = [
        ['Basic', '%(title)s', 'Video title'], ['Basic', '%(fulltitle)s', 'Full original title'],
        ['Basic', '%(id)s', 'Video ID'], ['Basic', '%(display_id)s', 'Display ID'],
        ['Basic', '%(ext)s', 'File extension'], ['Basic', '%(alt_title)s', 'Alternate title'],
        ['Video', '%(resolution)s', 'Resolution (e.g. 2160p)'], ['Video', '%(width)s', 'Video width (px)'],
        ['Video', '%(height)s', 'Video height (px)'], ['Video', '%(fps)s', 'Frame rate (FPS)'],
        ['Video', '%(format_id)s', 'Selected format ID'], ['Video', '%(format)s', 'Format description'],
        ['Video', '%(duration)s', 'Duration (seconds)'], ['Video', '%(duration_string)s', 'Formatted duration'],
        ['Channel', '%(uploader)s', 'Uploader name'], ['Channel', '%(uploader_id)s', 'Uploader ID'],
        ['Channel', '%(channel)s', 'Channel name'], ['Channel', '%(channel_id)s', 'Channel ID'],
        ['Channel', '%(creator)s', 'Creator name'],
        ['Date', '%(upload_date)s', 'Upload date (YYYYMMDD)'], ['Date', '%(release_date)s', 'Release date'],
        ['Date', '%(release_year)s', 'Release year'], ['Date', '%(timestamp)s', 'Unix timestamp'],
        ['Date', '%(epoch)s', 'Extraction epoch'],
        ['Playlist', '%(playlist_title)s', 'Playlist name'], ['Playlist', '%(playlist_id)s', 'Playlist ID'],
        ['Playlist', '%(playlist_index)s', 'Playlist position'], ['Playlist', '%(playlist_count)s', 'Total items'],
        ['Playlist', '%(playlist_uploader)s', 'Playlist owner'],
        ['Statistics', '%(view_count)s', 'View count'], ['Statistics', '%(like_count)s', 'Like count'],
        ['Statistics', '%(comment_count)s', 'Comment count'], ['Statistics', '%(channel_follower_count)s', 'Subscribers'],
        ['Source', '%(extractor)s', 'Source platform'], ['Source', '%(extractor_key)s', 'Extractor key'],
        ['Source', '%(webpage_url_domain)s', 'Website domain'], ['Source', '%(autonumber)s', 'Sequence number'],
      ];
      const PRESETS = [
        ['Default Filename', '%(title)s [%(id)s].%(ext)s'],
        ['Clean Filename', '%(title)s.%(ext)s'],
        ['Filename with Video ID', '%(title)s [%(id)s].%(ext)s'],
        ['Channel + Title', '%(channel)s - %(title)s.%(ext)s'],
        ['Upload Date + Title', '%(upload_date)s - %(title)s.%(ext)s'],
        ['Resolution + FPS', '%(title)s [%(resolution)s] [%(fps)s FPS].%(ext)s'],
        ['Professional Archive', '%(channel)s - %(title)s [%(resolution)s] [%(id)s].%(ext)s'],
        ['Playlist Organizer', '%(playlist_index)03d - %(title)s [%(id)s].%(ext)s'],
        ['Complete Metadata', '%(upload_date)s - %(channel)s - %(title)s [%(resolution)s %(fps)sFPS] [%(id)s].%(ext)s'],
      ];
      const SAMPLES = {
        '4k': { label: '4K Video (Sample)', title: 'How Artificial Intelligence Will Change the World in 2027', fulltitle: 'How Artificial Intelligence Will Change the World in 2027', id: 'Dz0naoD1QWo', display_id: 'Dz0naoD1QWo', ext: 'mp4', uploader: 'Technology Channel', uploader_id: '@techchannel', channel: 'Technology Channel', channel_id: 'UC123456', creator: 'Technology Channel', upload_date: '20261207', release_date: '20261207', release_year: '2026', duration: '625', duration_string: '10:25', resolution: '2160p', width: '3840', height: '2160', fps: '60', format_id: '401', format: '401 - 3840x2160 (2160p60)', view_count: '125000', like_count: '8500', comment_count: '420', channel_follower_count: '980000', playlist_title: 'AI Tutorials', playlist_index: '001', playlist_count: '12', playlist_id: 'PL123456', playlist_uploader: 'Technology Channel', extractor: 'youtube', extractor_key: 'Youtube', webpage_url_domain: 'youtube.com', timestamp: '1796630000', epoch: '1796635000', autonumber: '00001' },
        '2k': { label: '2K Video (Sample)', title: 'How Artificial Intelligence Will Change the World in 2027', id: 'Dz0naoD1QWo', ext: 'mp4', channel: 'Technology Channel', uploader: 'Technology Channel', upload_date: '20261207', resolution: '1440p', width: '2560', height: '1440', fps: '60', format_id: '271', duration: '625', duration_string: '10:25', extractor: 'youtube', webpage_url_domain: 'youtube.com' },
        '1080p': { label: '1080p Video (Sample)', title: 'How Artificial Intelligence Will Change the World in 2027', id: 'Dz0naoD1QWo', ext: 'mp4', channel: 'Technology Channel', uploader: 'Technology Channel', upload_date: '20261207', resolution: '1080p', width: '1920', height: '1080', fps: '30', format_id: '137', duration: '625', duration_string: '10:25', extractor: 'youtube', webpage_url_domain: 'youtube.com' },
        'audio': { label: 'Audio MP3 (Sample)', title: 'How Artificial Intelligence Will Change the World in 2027', id: 'Dz0naoD1QWo', ext: 'mp3', channel: 'Technology Channel', uploader: 'Technology Channel', upload_date: '20261207', resolution: 'audio only', width: 'NA', height: 'NA', fps: 'NA', format_id: '251', duration: '625', duration_string: '10:25', extractor: 'youtube', webpage_url_domain: 'youtube.com' },
        'playlist': { label: 'Playlist Item (Sample)', title: 'Part 1 - Neural Networks Explained', id: 'Dz0naoD1QWo', ext: 'mp4', channel: 'Technology Channel', uploader: 'Technology Channel', playlist_title: 'AI Tutorials', playlist_index: '001', playlist_count: '12', playlist_id: 'PL123456', resolution: '1080p', fps: '60', upload_date: '20261207', extractor: 'youtube' },
        'missing': { label: 'Missing Metadata (Fallback)', title: 'Untitled Media', id: 'abc123XYZ', ext: 'mp4', channel: 'NA', uploader: 'NA', upload_date: 'NA', resolution: 'NA', fps: 'NA', playlist_index: 'NA', extractor: 'generic' },
      };
      const knownKeys = new Set(VARS.map((v) => v[1].slice(2, -2)));
      const ed = h(`<div class="list" style="gap:12px;padding:12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface-2,#0b0f17)">
        <div class="row wrap" style="gap:8px;align-items:center"><b style="font-size:14px">Output Filename Template Studio</b><span class="sp"></span><button type="button" class="btn sm ghost" id="tpl-reset">Reset Default</button><button type="button" class="btn sm primary" id="tpl-save">Save Template</button></div>
        <textarea class="input" id="tpl-in" rows="2" style="font-family:monospace;font-size:13px;resize:vertical" aria-label="Output filename template">${esc(A.settings.output_template || '%(title)s [%(id)s].%(ext)s')}</textarea>
        <div id="tpl-val" style="font-size:12px"></div>
        <div style="border-top:1px solid var(--border);padding-top:10px">
          <div class="row wrap" style="gap:8px;align-items:center;margin-bottom:6px"><span class="faint" style="font-size:11px;font-weight:700;letter-spacing:.05em">LIVE PREVIEW</span><span class="sp"></span><select class="input" id="tpl-scen" style="width:auto;padding:4px 8px;font-size:12px"></select></div>
          <div id="tpl-prev" style="font-family:monospace;font-size:12.5px;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,0.03);border:1px solid var(--border);overflow-wrap:anywhere"></div>
        </div>
        <div style="border-top:1px solid var(--border);padding-top:10px">
          <div class="faint" style="font-size:11px;font-weight:700;letter-spacing:.05em;margin-bottom:6px">READY-MADE PRESETS</div>
          <div class="row wrap" id="tpl-pre" style="gap:6px"></div>
        </div>
        <div style="border-top:1px solid var(--border);padding-top:10px">
          <div class="row wrap" style="gap:8px;align-items:center;margin-bottom:8px"><span class="faint" style="font-size:11px;font-weight:700;letter-spacing:.05em">TAP TO INSERT VARIABLE</span><span class="sp"></span><input class="input" id="tpl-srch" placeholder="Search variables…" style="width:170px;padding:4px 8px;font-size:12px"></div>
          <div id="tpl-vars" class="list" style="gap:8px;max-height:220px;overflow:auto"></div>
        </div>
      </div>`);
      const tin = $('#tpl-in', ed);
      const scen = $('#tpl-scen', ed);
      if (A.info && A.info.title) {
        const topV = (A.info.video_formats && A.info.video_formats[0]) || {};
        SAMPLES.fetched = { label: 'Fetched Video (Live Metadata)', title: A.info.title, fulltitle: A.info.title, id: A.info.id || 'NA', ext: A.settings.container || 'mp4', channel: A.info.channel || 'NA', uploader: A.info.channel || 'NA', resolution: topV.label || 'NA', height: topV.height || 'NA', fps: topV.fps || 'NA', format_id: topV.format_id || 'NA', duration: A.info.duration || 'NA', duration_string: S.fmtDur(A.info.duration), extractor: 'youtube' };
      }
      Object.entries(SAMPLES).forEach(([k, s]) => { const o = document.createElement('option'); o.value = k; o.textContent = s.label; scen.append(o); });
      if (SAMPLES.fetched) scen.value = 'fetched';
      PRESETS.forEach(([name, tpl]) => {
        const pb = h(`<button type="button" class="btn sm secondary" title="${esc(tpl)}">${esc(name)}</button>`);
        pb.onclick = () => { tin.value = tpl; updateTpl(); };
        $('#tpl-pre', ed).append(pb);
      });
      const renderVars = (q = '') => {
        const host = $('#tpl-vars', ed);
        host.replaceChildren();
        const ql = q.trim().toLowerCase();
        const cats = [...new Set(VARS.map((v) => v[0]))];
        cats.forEach((cat) => {
          const items = VARS.filter((v) => v[0] === cat && (!ql || v[1].toLowerCase().includes(ql) || v[2].toLowerCase().includes(ql)));
          if (!items.length) return;
          const grp = h(`<div><div class="dim" style="font-size:11px;font-weight:600;margin-bottom:4px">${esc(cat)}</div><div class="row wrap" style="gap:5px"></div></div>`);
          const rowBox = $('.row', grp);
          items.forEach(([, tok, desc]) => {
            const vb = h(`<button type="button" class="btn sm ghost" title="${esc(desc)} (${esc(tok)})" style="font-size:11.5px;padding:4px 8px"><b>${esc(desc)}</b> <code style="opacity:.7">${esc(tok)}</code></button>`);
            vb.onclick = () => {
              const s = tin.selectionStart ?? tin.value.length;
              const e = tin.selectionEnd ?? tin.value.length;
              tin.value = tin.value.slice(0, s) + tok + tin.value.slice(e);
              tin.focus();
              tin.setSelectionRange(s + tok.length, s + tok.length);
              updateTpl();
            };
            rowBox.append(vb);
          });
          host.append(grp);
        });
      };
      const updateTpl = () => {
        const val = tin.value;
        const warnings = [];
        if (val.includes('..') || /^[\\/]/.test(val) || val.includes(':')) warnings.push('Illegal path separators (/ \\ .. :)');
        if (!val.includes('%(ext)s')) warnings.push('Missing %(ext)s extension');
        if (/%\([^)]*$/.test(val)) warnings.push('Unclosed %(...) variable syntax');
        const used = [...val.matchAll(/%\(([^)]+)\)[0-9]*[sdif]/g)].map((m) => m[1]);
        const unknown = used.filter((k) => !knownKeys.has(k));
        if (unknown.length) warnings.push('Unsupported variable(s): ' + unknown.join(', '));
        if (!val.includes('%(id)s') && !val.includes('%(timestamp)s') && !val.includes('%(epoch)s')) warnings.push('Duplicate filename risk (consider adding %(id)s)');
        const data = SAMPLES[scen.value] || SAMPLES['4k'];
        const rendered = val.replace(/%\(([^)]+)\)(0\d+d|[sdif])/g, (_, k, fmt) => {
          const raw = data[k] ?? 'NA';
          if (/^0\d+d$/.test(fmt) && /^\d+$/.test(String(raw))) return String(raw).padStart(parseInt(fmt.slice(1, -1), 10), '0');
          return String(raw);
        });
        if (rendered.length > 180) warnings.push(`Long filename (${rendered.length} chars) — may truncate on some filesystems`);
        $('#tpl-prev', ed).textContent = rendered || '(empty)';
        $('#tpl-val', ed).innerHTML = warnings.length
          ? `<span style="color:var(--warning,#f59e0b)">⚠ ${esc(warnings.join(' · '))}</span>`
          : `<span style="color:var(--ok,#22c55e)">✓ Valid yt-dlp filename template</span>`;
      };
      renderVars();
      updateTpl();
      $('#tpl-srch', ed).oninput = (e) => renderVars(e.target.value);
      scen.onchange = updateTpl;
      tin.oninput = updateTpl;
      $('#tpl-reset', ed).onclick = () => { tin.value = '%(title)s [%(id)s].%(ext)s'; updateTpl(); };
      $('#tpl-save', ed).onclick = () => patchSettings({ output_template: tin.value.trim() || '%(title)s [%(id)s].%(ext)s' });
      b.append(ed, row('Allow playlists', 'When off, only the single video is downloaded.', tog('playlist')), row('Embed thumbnail', 'JPEG cover art in MP4, MKV, MP3 and M4A.', tog('embed_thumbnail')), row('Embed metadata', 'Title, artist and channel via FFmpeg.', tog('embed_metadata')), ...(A.config.native ? [row('Aria2c Turbo Mode', 'Multi-connection acceleration (libaria2c.so) for faster 2K/4K downloads.', tog('aria2c'))] : []));
    },
    Audio: (b) => { b.append(row('Default audio format', '', sel('audio_format', opt(fmtA), 'Audio format')), row('Default bitrate', 'Used when a request doesn’t specify one.', sel('audio_bitrate', opt([['320', '320 kbps — STUDIO'], ['256', '256 kbps — HIGH'], ['192', '192 kbps — STANDARD'], ['128', '128 kbps — LITE']]), 'Bitrate'))); },
    Video: (b) => { b.append(row('Preferred container', '', sel('container', opt([['mp4', 'MP4'], ['mkv', 'MKV'], ['webm', 'WebM']]), 'Container')), row('Preferred codec', '', sel('video_codec', opt([['any', 'Any (best)'], ['avc1', 'H.264'], ['vp9', 'VP9'], ['av01', 'AV1']]), 'Codec')), row('Download subtitles', 'Embedded into MP4/MKV when possible.', tog('subtitles')), row('Subtitle languages', 'Comma-separated codes, e.g. en,es', txt('subtitle_langs'))); },
    Queue: (b) => { b.append(row('Concurrent downloads', 'Takes effect immediately.', sel('max_concurrent', opt(range(8)), 'Concurrent downloads')), row('Retry count', '0–20', txt('retries', '', 'number')), row('Retry delay (seconds)', '0–300', txt('retry_delay', '', 'number'))); },
    Network: (b) => { b.append(row('Proxy', 'http://, https:// or socks5:// — leave empty for none.', txt('proxy', 'socks5://127.0.0.1:1080')), row('Network timeout (seconds)', '5–300', txt('timeout', '', 'number'))); },
    'YouTube & Cookies': (b) => SECTIONS['Browser integration'](b),
    'Browser integration': (b) => {
      const openPasteModal = () => {
        S.modal.open({
          title: 'Paste Netscape Cookies Text',
          kind: 'info',
          wide: true,
          dismissValue: null,
          body: `<div class="list" style="gap:10px"><div class="dim" style="font-size:12.5px">Paste the contents of a Netscape-format <code>cookies.txt</code> (7 tab-separated columns). Stored privately on-device only.</div><textarea class="input" id="sv-cookie-paste" rows="8" placeholder="# Netscape HTTP Cookie File&#10;.youtube.com&#9;TRUE&#9;/&#9;TRUE&#9;1799999999&#9;SID&#9;..." style="font-family:monospace;font-size:12px;resize:vertical"></textarea></div>`,
          actions: [{ label: 'Cancel', variant: 'ghost', value: null }, { label: 'Save Cookies', variant: 'primary', value: '__save__' }],
          onMount: (body, done) => {
            const foot = body.parentElement.querySelector('.primary');
            foot.onclick = async () => {
              const text = $('#sv-cookie-paste', body).value || '';
              try {
                const r = await S.api.post('/api/cookies/paste', { text });
                A.config.cookies = true;
                say('success', 'Cookies saved', `${r.entries} entries stored privately for your session`);
                done('saved');
                I.route();
              } catch (x) { fail(x); }
            };
          }
        });
      };
      if (A.config.native) {
        const isAuthMode = A.settings.auth_mode === 'authenticated';
        const modeSel = sel('auth_mode', opt([
          ['standard', 'Standard (Cookieless — Default)', 'Never reads or uses saved cookies; uses yt-dlp default extraction'],
          ['authenticated', 'Authenticated (YouTube Session)', 'Uses your explicitly saved encrypted YouTube session cookies']
        ]), 'Operating Mode');
        b.append(row('Operating Mode', 'Standard mode is cookieless by default and never touches saved sessions.', modeSel));

        const lv = A.config.last_verified ? S.fmtDate(A.config.last_verified / 1000) : (A.config.cookies ? 'Today' : 'Never');
        const acctCard = h(`<div class="list" style="gap:10px;padding:12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface-2,#0b0f17)">
          <div class="row wrap" style="gap:8px;align-items:center"><b style="font-size:13px;letter-spacing:.04em">YOUTUBE ACCOUNT</b><span class="sp"></span><span class="badge ${A.config.cookies ? 'ok' : ''}">${A.config.cookies ? 'Connected' : 'Disconnected'}</span></div>
          <div class="list" style="gap:4px;font-size:12.5px">
            ${A.config.account_email ? `<div><span class="dim">Account:</span> <b>${esc(A.config.account_email)}</b></div>` : ''}
            <div><span class="dim">Authentication:</span> <b>${A.config.cookies ? 'Validated' : 'Not Connected'}</b></div>
            <div><span class="dim">Cookie Storage:</span> <b>Encrypted (Android Keystore)</b></div>
            <div><span class="dim">Last Verified:</span> <b>${esc(lv)}</b></div>
          </div>
          <div class="dim" style="font-size:11.5px">Session cookies are equivalent to authentication credentials. Android’s CookieManager exposes name/value pairs only (not full browser metadata), and cookies are never logged or sent externally.</div>
          <div class="row wrap" style="gap:8px;margin-top:4px">
            <button type="button" class="btn primary" id="ytlogin">${A.config.cookies ? 'Refresh Session' : 'Open YouTube'}</button>
            <button type="button" class="btn ghost danger" id="cd" ${A.config.cookies ? '' : 'disabled'}>Delete Session</button>
          </div>
        </div>`);
        $('#ytlogin', acctCard).onclick = async () => {
          try {
            const r = await S.api.post('/api/cookies/youtube-login');
            if (r.cookies) {
              A.config.cookies = true;
              A.config.account_email = r.account_email || '';
              A.config.last_verified = Date.now();
              if (!isAuthMode) {
                await patchSettings({ auth_mode: 'authenticated' }, true);
              }
              say('success', 'YouTube Session Saved', A.config.account_email ? `Connected as ${A.config.account_email}` : 'Encrypted session ready');
              I.route();
            } else {
              say('info', 'Not Saved', 'No YouTube session was saved.');
            }
          } catch (x) { fail(x); }
        };
        $('#cd', acctCard).onclick = async () => {
          const ok = await S.modal.confirm({
            title: 'Delete YouTube Session?',
            msg: 'This will permanently delete the encrypted session and clear WebView cookies.',
            confirmLabel: 'Delete Session',
            danger: true
          });
          if (!ok) return;
          try {
            await S.api.del('/api/cookies');
            A.config.cookies = false;
            A.config.account_email = '';
            A.config.last_verified = 0;
            if (A.settings.auth_mode === 'authenticated') {
              await patchSettings({ auth_mode: 'standard' }, true);
            }
            say('info', 'Session Deleted', 'Switched back to Standard Cookieless mode.');
            I.route();
          } catch (x) { fail(x); }
        };
        b.append(acctCard);
        const opt2 = h(`<div class="row wrap"><input type="file" accept=".txt" hidden id="cf"><button class="btn secondary" id="cb">${icon('save')}Import cookies.txt</button><button class="btn secondary" id="cp">Paste Cookie Text</button></div>`);
        $('#cb', opt2).onclick = () => $('#cf', opt2).click();
        $('#cf', opt2).onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const fd = new FormData(); fd.append('file', f); try { const r = await S.api.req('POST', '/api/cookies/upload', fd); A.config.cookies = true; A.config.last_verified = Date.now(); say('success', 'Cookies encrypted & saved', `${r.entries} entries stored`); I.route(); } catch (x) { fail(x); } };
        $('#cp', opt2).onclick = openPasteModal;
        b.append(row('Manual Import (Optional)', A.config.cookies ? 'Encrypted on-device. Values are never shown.' : 'Netscape format, up to 1 MB.', opt2));
        const opt3 = h(`<div class="row wrap"><button class="btn secondary" id="ytct">Open Chrome Tab</button><button class="btn secondary" id="ytapp">Open YouTube App</button></div>`);
        $('#ytct', opt3).onclick = () => { S.native.openYouTubeCustomTab().catch((x) => fail(x)); };
        $('#ytapp', opt3).onclick = () => { S.native.openYouTubeApp().catch((x) => fail(x)); };
        b.append(row('Browse or Share from YouTube', 'Android sandboxes external apps—use these to browse and Share links into StreamVault.', opt3));
        b.append(row('YouTube PO Token (Optional)', 'Supply a GVS PO Token if required (e.g. web.gvs+XXX).', txt('po_token', 'e.g. web.gvs+XXX')));
        return;
      }
      const showBrowser = A.config.admin && A.config.local; const cs = sel('cookie_browser', opt([['none', 'Don’t use a browser'], ['chrome', 'Chrome'], ['edge', 'Edge'], ['firefox', 'Firefox'], ['brave', 'Brave'], ['opera', 'Opera'], ['vivaldi', 'Vivaldi']]), 'Use Logged-In Browser Account'); if (showBrowser) b.append(row('Use Logged-In Browser Account', 'Pulls your active Google/YouTube login directly from a desktop browser without exporting files.', cs));
      const up = h(`<div class="row wrap"><input type="file" accept=".txt" hidden id="cf"><button class="btn secondary" id="cb">${icon('save')}Upload cookies.txt</button><button class="btn secondary" id="cp">Paste Cookie Text</button><button class="btn ghost danger" id="cd" ${A.config.cookies ? '' : 'disabled'}>Remove</button></div>`);
      $('#cb', up).onclick = () => $('#cf', up).click(); $('#cf', up).onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const fd = new FormData(); fd.append('file', f); try { const r = await S.api.req('POST', '/api/cookies/upload', fd); A.config.cookies = true; say('success', 'Cookies saved', `${r.entries} entries stored privately for your session`); I.route(); } catch (x) { fail(x); } };
      $('#cp', up).onclick = openPasteModal;
      $('#cd', up).onclick = async () => { try { await S.api.del('/api/cookies'); A.config.cookies = false; say('info', 'Cookies removed'); I.route(); } catch (x) { fail(x); } };
      b.append(row('Cookies file', A.config.cookies ? 'Your cookies.txt is stored privately for your session only. Its contents are never shown.' : 'Optional. Netscape format, up to 1 MB. Only for content you’re allowed to access.', up));
      b.append(row('YouTube PO Token (Optional)', 'Bypass GVS PO Token / SABR 403 blocks if needed (e.g. web.gvs+XXX).', txt('po_token', 'e.g. web.gvs+XXX')));
      b.append(h(`<details class="errdet" style="margin-top:8px"><summary style="cursor:pointer;font-weight:600;font-size:13px">How to get cookies.txt (3 steps)</summary><ol class="dim" style="margin:8px 0 0 18px;font-size:12.5px;line-height:1.6"><li>Open YouTube in a browser (Chrome / Kiwi / Firefox) and sign in.</li><li>Export cookies in Netscape format using a <b>Get cookies.txt LOCALLY</b> extension.</li><li>Tap <b>Upload cookies.txt</b> and select the saved file.</li></ol></details>`));
    },
    Storage: (b) => {
      if (A.config.native) {
        const box = h(`<div class="list" style="gap:12px">
          <div class="set-row"><div><div>Selected Location</div><div class="d" id="st-loc">${esc(A.config.download_subdir_display || 'Downloads/StreamVault')}</div></div><div class="ctl row wrap" style="gap:6px"><span class="badge ok" id="st-acc">Checking…</span></div></div>
          <div class="set-row"><div><div>Storage Type</div><div class="d" id="st-type">Public Downloads (MediaStore)</div></div><div class="ctl dim" id="st-free">${esc(A.config.free_h || '—')} free</div></div>
          <div class="set-row"><div><div>Browse Phone Storage</div><div class="d">Open Android’s native folder picker (SAF) to select or create any folder.</div></div><div class="ctl row wrap" style="gap:6px"><button type="button" class="btn primary" id="st-browse">${icon('folder')}Browse Folders</button><button type="button" class="btn secondary" id="st-test">Test Write Access</button></div></div>
          <div style="padding:10px 0">
            <div class="faint" style="font-size:11px;font-weight:700;letter-spacing:.05em;margin-bottom:8px">QUICK PUBLIC LOCATIONS (MEDIASTORE)</div>
            <div class="row wrap" id="st-quick" style="gap:6px"></div>
          </div>
        </div>`);
        const QUICKS = [
          ['Downloads/StreamVault', 'StreamVault'], ['Downloads/Movies', 'Movies'],
          ['Downloads/Music', 'Music'], ['Downloads root', ''],
          ['Documents', 'Documents'], ['Movies', 'Movies'],
          ['Videos', 'Videos'], ['Music', 'Music'],
        ];
        QUICKS.forEach(([lbl, sub]) => {
          const qb = h(`<button type="button" class="btn sm secondary">${esc(lbl)}</button>`);
          qb.onclick = async () => {
            try {
              const res = await S.api.put('/api/storage/subdir', { subdir: sub });
              A.config.download_subdir = res.subdir;
              A.config.download_subdir_display = res.display;
              say('success', 'Storage Updated', res.display);
              refreshStorage();
            } catch (x) { fail(x); }
          };
          $('#st-quick', box).append(qb);
        });
        const refreshStorage = async () => {
          try {
            const st = await S.api.get('/api/storage/status');
            if (!box.isConnected) return;
            $('#st-loc', box).textContent = st.display || 'Downloads/StreamVault';
            $('#st-type', box).textContent = st.mode === 'saf' ? 'Custom Android Folder (SAF)' : 'Public Downloads (MediaStore)';
            const acc = $('#st-acc', box);
            acc.className = 'badge ' + (st.accessible ? 'ok' : 'err');
            acc.textContent = st.accessible ? 'Available' : 'Permission Needed';
            if (st.freeBytes) $('#st-free', box).textContent = S.fmtBytes(st.freeBytes) + ' free';
            A.config.download_subdir_display = st.display;
          } catch {}
        };
        $('#st-browse', box).onclick = async () => {
          try {
            const r = await S.api.post('/api/storage/pick');
            if (!r.cancelled) {
              say('success', 'Custom Folder Selected', r.display || 'Custom Android Folder');
              refreshStorage();
            }
          } catch (x) { fail(x); }
        };
        $('#st-test', box).onclick = async () => {
          try {
            const r = await S.api.post('/api/storage/test');
            say(r.ok ? 'success' : 'warning', 'Storage Access', r.message);
          } catch (x) { fail(x); }
        };
        refreshStorage();
        return b.append(box);
      }
      if (!A.config.admin) return b.append(row('Where files are stored', A.config.retention_hours ? `Downloads are prepared on the server and deleted after ${A.config.retention_hours} hours. Use Save to device to keep them.` : 'Downloads are stored on the server.', h('<span class="badge">Server</span>')));
      const c = h(`<div class="row"><input class="input" readonly value="${esc(A.config.download_dir || '')}" aria-label="Download folder"><button class="btn secondary">${icon('folder')}Change</button></div>`); $('button', c).onclick = changeDir; b.append(row('Download folder', `${A.config.free_h || '—'} free. ${A.config.local ? '' : 'Set on the server.'}`, c));
    },
    Advanced: (b) => {
      const buildUpdateCfgRows = () => {
        if (!S.updater) return [];
        const uc = S.updater.getCfg();
        const repoIn = h(`<input class="input" value="${esc(`${uc.owner}/${uc.repo}`)}" placeholder="owner/repo" aria-label="GitHub repository">`);
        repoIn.onchange = () => {
          const parts = repoIn.value.trim().split('/');
          if (parts.length === 2 && parts[0] && parts[1]) {
            S.updater.saveCfg({ owner: parts[0], repo: parts[1] });
            say('success', 'Update Source', `GitHub repo set to ${parts[0]}/${parts[1]}`);
          } else {
            say('warning', 'Invalid Repository', 'Use owner/repo format.');
          }
        };
        const chSel = document.createElement('div');
        dd(chSel, {
          options: opt([['stable', 'Stable', 'Verified production releases only'], ['beta', 'Beta', 'Includes prereleases']]),
          value: uc.channel || 'stable',
          ariaLabel: 'Release channel',
          onChange: (v) => { S.updater.saveCfg({ channel: v }); say('info', 'Release Channel', `Switched to ${v} channel`); },
        });
        return [
          row('GitHub Update Repository', 'Public GitHub repository used for signed releases.', repoIn),
          row('Release Channel', 'Stable receives verified releases only; Beta includes prereleases.', chSel),
        ];
      };
      if (A.config.native) {
        const up = h('<button class="btn primary">Update yt-dlp</button>');
        up.onclick = async () => { up.classList.add('loading'); try { const r = await S.api.post('/api/ytdlp/update'); S.modal.alert({ title: 'Engine updated', msg: r.message, kind: 'success' }); } catch (x) { fail(x); } finally { up.classList.remove('loading'); } };
        b.append(
          row('Android Native Engine', 'Bundles yt-dlp, FFmpeg, QuickJS (libqjs.so), and Aria2c on-device.', h('<span class="badge ok">QuickJS + Aria2c</span>')),
          row('Update yt-dlp', 'Pulls the latest yt-dlp extractor update to resolve YouTube format changes.', up),
          row('FFmpeg', 'Bundled inside StreamVault APK.', h('<span class="badge ok">Installed</span>')),
          row('Output Folder', 'Public Downloads folder (MediaScanner indexed).', h(`<span class="badge">${esc(A.config.download_subdir_display || 'Downloads/StreamVault')}</span>`)),
          ...buildUpdateCfgRows()
        );
        return;
      }
      const diag = (dl) => async (e) => { const btn = e.currentTarget; btn.classList.add('loading'); try { const r = await S.api.get('/api/diagnostics?download=' + (dl ? 1 : 0)); S.modal.open({ title: dl ? 'Test download' : 'System checks', kind: r.checks.every((c) => c.ok) ? 'success' : 'warning', wide: true, body: `<div class="list">${r.checks.map((c) => `<div><div class="row"><span class="badge ${c.ok ? 'ok' : 'err'}">${c.ok ? 'OK' : 'FAIL'}</span><b>${esc(c.name)}</b></div><div class="dim" style="overflow-wrap:anywhere;white-space:pre-wrap">${esc(c.detail)}</div>${!c.ok && c.hint ? `<div style="color:var(--warning);font-size:13px">${esc(c.hint)}</div>` : ''}</div>`).join('')}</div>` }); } catch (x) { fail(x); } finally { btn.classList.remove('loading'); } };
      const c1 = h('<button class="btn secondary">Run checks</button>'); c1.onclick = diag(false);
      const c2 = h('<button class="btn secondary">Test download</button>'); c2.onclick = diag(true);
      const up = h(`<button class="btn secondary">${A.config.native ? 'Update yt-dlp (Nightly)' : 'Update yt-dlp'}</button>`); up.onclick = async () => { up.classList.add('loading'); try { const r = await S.api.post('/api/ytdlp/update'); S.modal.alert({ title: 'yt-dlp updated', msg: r.message, kind: 'success' }); } catch (x) { fail(x); } finally { up.classList.remove('loading'); } };
      b.append(row('Diagnostics', 'Checks yt-dlp, FFmpeg, Deno, folders and internet. “Test download” fetches a short public clip.', (() => { const w = h('<div class="row wrap"></div>'); w.append(c1, c2); return w; })()), row('Update yt-dlp', A.config.native ? 'Pulls the latest yt-dlp nightly build to bypass YouTube sign-in walls.' : 'Fixes most “download suddenly stopped working” problems. Restart StreamVault afterwards.', up));
      const u = h('<button class="btn secondary">Check yt-dlp version</button>'); u.onclick = async () => { u.classList.add('loading'); try { const r = await S.api.get('/api/ytdlp/version'); say(r.update_available ? 'warning' : 'success', 'yt-dlp', r.latest ? (r.update_available ? `Update available: ${r.installed} → ${r.latest}. Run: pip install -U yt-dlp` : `Up to date (${r.installed})`) : r.error); } catch (e) { fail(e); } finally { u.classList.remove('loading'); } }; b.append(row('yt-dlp version', `Installed: ${A.config.ytdlp || 'unknown'}`, u), row('FFmpeg', A.config.ffmpeg ? 'Found' : 'Not found on this server. Run 1_setup_windows.bat.', h(`<span class="badge ${A.config.ffmpeg ? 'ok' : 'err'}">${A.config.ffmpeg ? 'Installed' : 'Missing'}</span>`)), ...buildUpdateCfgRows()); },
    'Developer Logs': (b) => {
      let logs = [];
      let filter = 'all';
      let autoScroll = true;
      const taskFilter = S.store.get('sv_devlog_task', '');
      S.store.set('sv_devlog_task', '');
      b.innerHTML = `<div class="list" style="gap:10px">
        <div class="row wrap" style="gap:6px;align-items:center">
          <div class="seg" id="dl-filt" role="tablist">
            <button data-f="all" class="active">All</button>
            <button data-f="TIMINGS">Timings</button>
            <button data-f="FALLBACK">Fallbacks</button>
            <button data-f="ERROR">Errors</button>
            <button data-f="RAW">Raw yt-dlp</button>
          </div>
          <span class="sp"></span>
          <label class="row" style="gap:6px;font-size:12px;cursor:pointer"><input type="checkbox" id="dl-as" checked>Auto-scroll</label>
        </div>
        <div class="row wrap" style="gap:8px">
          <button type="button" class="btn sm secondary" id="dl-copy">Copy All Logs</button>
          ${A.config.native ? '<button type="button" class="btn sm secondary" id="dl-save">Save .log to Downloads</button>' : ''}
          <button type="button" class="btn sm ghost danger" id="dl-clear">Clear Logs</button>
        </div>
        <div id="dl-box" style="background:var(--surface-2,#0b0f17);border:1px solid var(--border);border-radius:10px;padding:10px;max-height:360px;overflow:auto;font-family:monospace;font-size:11.5px;line-height:1.5"></div>
      </div>`;
      const box = $('#dl-box', b);
      const matchFilter = (e) => {
        if (filter === 'all') return true;
        if (filter === 'TIMINGS') return ['TASK_QUEUED', 'ENGINE_START', 'STREAM_1_START', 'STREAM_2_START', 'FFMPEG_MERGE', 'SAVED_PUBLIC', 'PAUSE', 'RESUME', 'COMPLETED'].includes(e.stage) || e.category === 'TIMING';
        return (e.category || '').toUpperCase() === filter;
      };
      const rowHTML = (e) => {
        const col = e.category === 'ERROR' ? 'var(--danger,#ef4444)' : e.category === 'FALLBACK' ? 'var(--warning,#f59e0b)' : e.category === 'RAW' ? 'var(--muted)' : 'var(--accent)';
        return `<div style="padding:3px 0;border-bottom:1px solid rgba(255,255,255,0.04);word-break:break-word"><span class="faint">[${esc(e.ts || '')}]</span> <span style="color:var(--ok,#22c55e)">+${esc(e.elapsed || '0.00s')}</span> <span style="color:${col};font-weight:700">${esc(e.stage || '')}</span> ${e.taskId ? `<span class="dim">[${esc(e.taskId)}]</span> ` : ''}<span class="dim">${esc(e.detail || '')}</span></div>`;
      };
      const renderLogs = () => {
        const list = logs.filter((e) => (!taskFilter || e.taskId === taskFilter) && matchFilter(e));
        box.innerHTML = list.length ? list.map(rowHTML).join('') : '<div class="dim" style="padding:18px;text-align:center">No developer logs recorded yet. Start a download to capture step-by-step timings.</div>';
        if (autoScroll) box.scrollTop = box.scrollHeight;
      };
      $$('#dl-filt button', b).forEach((btn) => {
        btn.onclick = () => {
          filter = btn.dataset.f;
          $$('#dl-filt button', b).forEach((x) => x.classList.toggle('active', x === btn));
          renderLogs();
        };
      });
      $('#dl-as', b).onchange = (e) => { autoScroll = e.target.checked; };
      $('#dl-copy', b).onclick = async () => {
        const txt = logs.map((e) => `[${e.ts}] +${e.elapsed} [${e.category}] ${e.stage} (${e.taskId || '-'}) ${e.detail || ''}`).join('\n');
        try { await navigator.clipboard.writeText(txt || 'No logs'); say('success', 'Copied', `${logs.length} log entries copied`); } catch { say('error', 'Copy failed', 'Clipboard unavailable'); }
      };
      const saveBtn = $('#dl-save', b);
      if (saveBtn) saveBtn.onclick = async () => {
        try { const r = await S.api.post('/api/devlogs/save'); say('success', 'Log Saved', r.location || 'Downloads/StreamVault'); } catch (x) { fail(x); }
      };
      $('#dl-clear', b).onclick = async () => {
        try { await S.api.del('/api/devlogs'); logs = []; renderLogs(); say('info', 'Developer Logs', 'Logs cleared'); } catch (x) { fail(x); }
      };
      S.api.get('/api/devlogs').then((r) => { logs = r.logs || []; renderLogs(); }).catch(() => renderLogs());
      const onLive = (ev) => {
        if (!document.body.contains(box)) { document.removeEventListener('sv-devlog', onLive); return; }
        if (ev.detail) { logs.push(ev.detail); if (logs.length > 500) logs.shift(); renderLogs(); }
      };
      document.addEventListener('sv-devlog', onLive);
    },
    About: (b) => { b.append(h(aboutHTML())); wireAbout(b, true); }
  };
  const fmtA = [['mp3', 'MP3'], ['m4a', 'M4A'], ['original', 'Original audio']];
  views.settings = (v) => {
    const jumpSec = S.store.get('sv_settings_sec');
    if (jumpSec) { I.settingsTab = jumpSec; S.store.set('sv_settings_sec', null); }
    const SEC = SECS(A.config.admin); let cur = SEC.includes(I.settingsTab) ? I.settingsTab : 'General';
    v.innerHTML = `<div class="view-head"><h1>Settings</h1></div><div class="set-tabs" role="tablist"></div><div class="card set-sec" id="sb"></div>`;
    const tabs = $('.set-tabs', v); SEC.forEach((s) => { const b = h(`<button role="tab" aria-selected="${s === cur}">${s}</button>`); b.onclick = () => { I.settingsTab = cur = s; $$('button', tabs).forEach((x) => x.setAttribute('aria-selected', x === b)); draw(); }; tabs.append(b); });
    const draw = () => {
      const activeTab = cur;
      I.dropdowns?.forEach?.((d) => d.close(false));
      const sb = $('#sb', v);
      if (!sb || !sb.isConnected || cur !== activeTab) return;
      sb.replaceChildren();
      sb.dataset.activeSec = activeTab;
      sb.style.animation = 'none'; void sb.offsetWidth; sb.style.animation = '';
      SECTIONS[activeTab](sb);
    };
    draw();
  };
  const showUpdateModal = (upd) => {
    const notesList = Array.isArray(upd.notes?.details) ? upd.notes.details : [];
    const handoffHint = A.config.native
      ? 'After SHA-256 verification, Android’s package installer will open so you can approve the update.'
      : (S.env.electron ? 'After SHA-256 verification, StreamVault will close and launch the verified Windows installer.' : 'Opens the verified GitHub Release download.');
    const body = h(`<div class="list" style="gap:12px">
      <div class="row wrap" style="gap:8px;align-items:center">
        <span class="badge ok">Ed25519 Verified</span>
        <span class="badge">${esc(upd.asset || 'Release')}</span>
        ${upd.size ? `<span class="badge">${esc(S.fmtBytes(upd.size))}</span>` : ''}
      </div>
      <div class="dim" style="font-size:13px">${esc(upd.notes?.summary || 'A new verified release is ready.')}</div>
      ${notesList.length ? `<ul style="margin:0;padding-left:18px;font-size:12.5px">${notesList.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
      <div id="sv-upd-prog" hidden>
        <div class="progress"><i style="width:0%"></i></div>
        <div class="dim tnum" id="sv-upd-stat" style="font-size:12px;margin-top:6px">Preparing download…</div>
      </div>
      <div class="faint" style="font-size:12px">${handoffHint}</div>
    </div>`);
    return S.modal.open({
      title: `Update Available: v${upd.version}`,
      body,
      wide: true,
      dismissValue: 'later',
      actions: [
        ...(!upd.mandatory ? [{ label: 'Skip Version', variant: 'ghost', value: 'skip' }] : []),
        { label: 'Remind Later', variant: 'secondary', value: 'later' },
        { label: 'Download & Install', variant: 'primary', value: '__install__' },
      ],
      onMount: (b, done) => {
        const foot = b.parentElement.querySelector('.primary');
        if (!foot) return;
        foot.onclick = async () => {
          foot.classList.add('loading');
          foot.disabled = true;
          const pw = $('#sv-upd-prog', b);
          const bar = $('.progress > i', b);
          const st = $('#sv-upd-stat', b);
          pw.hidden = false;
          try {
            await S.updater.downloadAndInstall(upd, (ev) => {
              const pct = ev.percent || 0;
              bar.style.width = `${pct}%`;
              st.textContent = ev.status === 'VERIFYING'
                ? 'Verifying SHA-256 & package signature…'
                : `Downloading… ${pct}% (${S.fmtBytes(ev.downloaded || 0)} / ${S.fmtBytes(ev.total || upd.size || 0)})`;
            });
            done('installed');
          } catch (e) {
            st.textContent = (e && e.message) || 'Update failed';
            foot.classList.remove('loading');
            foot.disabled = false;
            fail(e);
          }
        };
      },
    }).then((choice) => {
      if (choice === 'skip') { S.updater.skipVersion(upd.version); say('info', 'Update Skipped', `Skipped v${upd.version}`); }
      else if (choice === 'later') { S.updater.remindLater(24); }
    });
  };

  const wireAbout = (root, inSettings) => {
    const ub = $('#sv-about-upd', root);
    if (ub) ub.onclick = async () => { ub.classList.add('loading'); try { const r = await S.api.post('/api/ytdlp/update'); say('success', 'Engine', r.message || 'Up to date'); } catch (e) { fail(e); } finally { ub.classList.remove('loading'); } };
    const appUpd = $('#sv-app-upd', root);
    if (appUpd && S.updater) {
      appUpd.onclick = async () => {
        appUpd.classList.add('loading');
        try {
          const res = await S.updater.checkForUpdates({ manual: true, appConfig: A.config });
          const diagPre = $('#sv-upd-diag-pre', root);
          if (diagPre) diagPre.textContent = S.updater.getDiagnosticsText();
          if (res.status === S.updater.STATES.UPDATE_AVAILABLE) {
            await showUpdateModal(res);
          } else if (res.status === S.updater.STATES.CURRENT) {
            say('success', 'Up to date', res.message || "You're using the latest version of StreamVault.");
          } else {
            document.dispatchEvent(new CustomEvent('sv-devlog', {
              detail: { ts: Date.now(), elapsed: '+0.00s', taskId: 'update', category: 'ERROR', stage: 'UPDATE_CHECK_ERROR', detail: `${res.errorCode || 'FAILED'}: ${res.message || 'Unable to check for updates.'}` },
            }));
            say('warning', 'Update Check', res.message || 'Unable to check for updates.');
          }
        } catch (e) { fail(e); }
        finally { appUpd.classList.remove('loading'); }
      };
    }
    const copyDiag = $('#sv-copy-upd-diag', root);
    if (copyDiag && S.updater) {
      copyDiag.onclick = () => {
        S.copy(S.updater.getDiagnosticsText());
        say('success', 'Copied', 'Update diagnostics copied to clipboard.');
      };
    }
    const vp = $('#sv-ver-pill', root);
    if (vp) {
      let taps = 0, timer = null;
      vp.onclick = () => {
        taps++;
        clearTimeout(timer);
        timer = setTimeout(() => { taps = 0; }, 2500);
        if (taps >= 5) {
          taps = 0;
          const next = !S.store.get('sv_dev_mode', false);
          S.store.set('sv_dev_mode', next);
          if (S.mobile && S.mobile.refreshDevLogPill) S.mobile.refreshDevLogPill();
          say('success', 'Developer Mode', next ? 'Developer Mode enabled! Open Developer Logs in Settings.' : 'Developer Mode disabled.');
          if (inSettings) I.route();
        }
      };
    }
  };
  const aboutHTML = () => {
    const isMob = !!(A.config.native || document.body.classList.contains('device-mobile'));
    const edition = A.config.native ? 'Mobile Edition' : S.env.electron ? 'Desktop Edition' : 'Web Edition';
    const modeLabel = A.config.native ? '100% On-Device (Private)' : A.config.local ? 'Local Engine' : 'Server-Side Processing';
    const storageLoc = A.config.native ? (A.config.download_subdir_display || 'Downloads / StreamVault') : (A.config.download_dir || 'Server storage');
    const showKeys = !isMob && matchMedia('(pointer:fine)').matches;
    const uCfg = S.updater ? S.updater.getCfg() : { channel: 'stable' };
    const uDiag = S.updater ? S.updater.getDiag() : {};
    const lastCheckStr = uDiag.lastCheckAt ? new Date(uDiag.lastCheckAt).toLocaleString() : 'Never';
    return `<div class="list" style="gap:14px">
      <div class="row" style="gap:14px;align-items:center">
        <span class="logo-mark" style="width:44px;height:44px;border-radius:12px;box-shadow:0 6px 20px color-mix(in srgb,var(--accent) 30%,transparent)"></span>
        <div class="grow">
          <div class="row wrap" style="gap:8px;align-items:center"><h2 style="margin:0">StreamVault</h2><span class="badge live" id="sv-ver-pill" style="cursor:pointer" title="Tap 5 times to toggle Developer Mode">v${esc(A.config.version || '3.15.0')} · ${edition}</span></div>
          <div class="dim" style="font-size:13px">Fast, private on-device media archiver · ${esc(uCfg.channel || 'stable')} channel</div>
        </div>
      </div>
      <div class="list" style="gap:0;border:1px solid var(--border);border-radius:var(--radius);padding:4px 12px">
        <div class="set-row" style="padding:10px 0"><div><div>Application Updates</div><div class="d">Last checked: ${esc(lastCheckStr)}</div></div><div class="ctl row" style="gap:8px"><button type="button" class="btn sm primary" id="sv-app-upd"><span class="spinner" hidden></span>Check for Updates</button></div></div>
        <div class="set-row" style="padding:10px 0"><div><div>Engine Status</div></div><div class="ctl row" style="gap:8px"><span class="badge ok">Ready</span>${A.config.native ? '<button type="button" class="btn sm secondary" id="sv-about-upd">Check for Engine Updates</button>' : ''}</div></div>
        <div class="set-row" style="padding:10px 0"><div><div>Processing Mode</div></div><div class="ctl dim">${modeLabel}</div></div>
        <div class="set-row" style="padding:10px 0;border-bottom:0"><div><div>Storage Location</div></div><div class="ctl dim tnum" style="overflow-wrap:anywhere">${esc(storageLoc)}</div></div>
      </div>
      <details class="errdet">
        <summary style="cursor:pointer;font-weight:600;font-size:13px">Technical Details</summary>
        <div class="row wrap" style="margin-top:10px;gap:8px">
          ${A.config.admin ? `<span class="badge ${A.config.ffmpeg ? 'ok' : 'err'}">FFmpeg ${A.config.ffmpeg ? 'found' : 'missing'}</span><span class="badge">yt-dlp ${esc(A.config.ytdlp || '—')}</span>` : '<span class="badge ok">Server-side processing</span>'}
          ${A.config.native ? `<span class="badge ${A.config.js_runtime ? 'ok' : 'warn'}">QuickJS ${A.config.js_runtime ? 'Ready' : 'Missing'} + Aria2c</span>` : ''}
        </div>
      </details>
      ${S.updater ? `<details class="errdet"><summary style="cursor:pointer;font-weight:600;font-size:13px">Update Diagnostics</summary><div class="list" style="gap:8px;margin-top:10px"><pre id="sv-upd-diag-pre" style="margin:0;white-space:pre-wrap;font-size:11.5px">${esc(S.updater.getDiagnosticsText())}</pre><div class="row" style="justify-content:flex-end"><button type="button" class="btn sm secondary" id="sv-copy-upd-diag">Copy Diagnostics</button></div></div></details>` : ''}
      ${showKeys ? '<h3>Keyboard shortcuts</h3><div class="list" style="gap:6px"><div><span class="kbd">Ctrl</span> + <span class="kbd">K</span> focus link field</div><div><span class="kbd">Ctrl</span> + <span class="kbd">B</span> collapse sidebar</div><div><span class="kbd">Alt</span> + <span class="kbd">1</span>–<span class="kbd">9</span> switch section</div><div><span class="kbd">Esc</span> close menus and dialogs</div></div>' : ''}
      <div class="faint" style="font-size:12px">For personal &amp; authorized media only. Does not bypass DRM or paywalls.</div>
    </div>`;
  };
  views.about = (v) => {
    v.innerHTML = `<div class="view-head"><h1>About</h1></div><div class="card">${aboutHTML()}</div>`;
    wireAbout(v, false);
  };

  /* ----- theme studio ----- */
  let draft = null, editingId = null, draftUndo = [];
  views.themes = (v) => {
    const tm = S.themes; const start = tm.custom.find((t) => t.id === tm.current);
    if (!draft) { draft = start ? { ...tm.DEFAULT_CUSTOM, ...start.vars } : fromBuiltin(); editingId = start ? start.id : null; draftUndo = []; }
    const pushUndo = () => { draftUndo.push({ ...draft }); if (draftUndo.length > 25) draftUndo.shift(); };
    v.innerHTML = `<div class="view-head"><h1>Theme Studio</h1><span class="sp"></span><button class="btn sm secondary" id="imp">Import</button><button class="btn sm secondary" id="exp">Export</button></div>
    <div class="card"><h3 style="margin-bottom:10px">Built-in themes</h3><div class="swatches" id="sw"></div></div>
    <div class="studio"><div class="card" id="ctl"></div><div class="list"><div class="card" id="pvw"></div><div class="card"><h3 style="margin-bottom:10px">Your themes</h3><div class="list" id="mine"></div></div></div></div>`;
    const sw = $('#sw', v); tm.BUILTIN.forEach((t) => { const b = h(`<button class="sw" aria-pressed="${tm.current === t.id}"><i style="background:linear-gradient(135deg,${t.sw[1]},${t.sw[2]});box-shadow:inset 0 0 0 14px ${t.sw[0]}00"></i>${esc(t.name)}</button>`); b.firstChild.style.background = `linear-gradient(90deg,${t.sw[0]} 40%,${t.sw[1]} 40% 70%,${t.sw[2]} 70%)`; b.onclick = () => { tm.apply(t.id); patchSettings({ theme: t.id }, true).catch(() => { }); draft = fromBuiltin(); editingId = null; draftUndo = []; views.themes(v); }; sw.append(b); });
    const c = $('#ctl', v); const ctl = (label, el) => { const r = h(`<div class="ctl-row"><label>${label}</label><div></div></div>`); $('div', r).append(el); c.append(r); };
    const color = (k, label) => {
      const btn = h(`<button type="button" class="acp-btn" aria-label="${esc(label)}"><span class="acp-btn-dot" style="background:${esc(draft[k])}"></span><span>${esc(String(draft[k]).toUpperCase())}</span></button>`);
      btn.onclick = async () => {
        const before = { ...draft };
        const res = await S.ColorPicker.open({
          label,
          value: draft[k],
          defaultValue: tm.DEFAULT_CUSTOM[k],
          onChange: (col) => {
            draft[k] = col;
            btn.querySelector('.acp-btn-dot').style.background = col;
            btn.querySelector('span:last-child').textContent = String(col).toUpperCase();
            tm.preview(draft);
          },
          onApplyPalette: (pName, cols) => {
            pushUndo();
            tm.COLOR_KEYS.forEach((ck, idx) => { if (cols[idx]) draft[ck] = cols[idx]; });
            tm.preview(draft);
          },
        });
        if (res) { draftUndo.push(before); views.themes(v); }
      };
      ctl(label, btn);
    };
    c.append(h('<h3 style="margin-bottom:6px">Customize</h3>'));
    [['--bg', 'Background'], ['--surface', 'Surface'], ['--accent', 'Primary accent'], ['--accent-2', 'Secondary accent'], ['--text', 'Text'], ['--border', 'Border'], ['--success', 'Success'], ['--warning', 'Warning'], ['--error', 'Error']].forEach(([k, l]) => color(k, l));
    const rng = (k, l, min, max, unit = '') => { const w = h(`<div class="row"><input type="range" min="${min}" max="${max}" aria-label="${l}"><span class="dim tnum" style="width:44px;text-align:right"></span></div>`); const i = $('input', w), o = $('span', w); i.value = draft[k]; o.textContent = draft[k] + unit; i.oninput = () => { draft[k] = +i.value; o.textContent = i.value + unit; tm.preview(draft); }; ctl(l, w); };
    rng('--radius', 'Corner radius', 2, 24, 'px'); rng('--glass', 'Glass intensity', 0, 100, '%'); rng('--blur', 'Blur', 0, 40, 'px'); rng('--shadow', 'Shadow', 0, 100, '%'); rng('--motion', 'Animation', 0, 150, '%');
    const f = document.createElement('div'); dd(f, { options: Object.keys(tm.FONTS).map((k) => ({ value: k, label: { system: 'System (Segoe UI)', serif: 'Serif', mono: 'Monospace', rounded: 'Rounded', humanist: 'Humanist' }[k] })), value: draft['--font'], ariaLabel: 'Font', onChange: (x) => { pushUndo(); draft['--font'] = x; tm.preview(draft); } }); ctl('Font', f);
    const d = document.createElement('div'); dd(d, { options: [{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }], value: draft['--density'], ariaLabel: 'Spacing', onChange: (x) => { pushUndo(); draft['--density'] = x; tm.preview(draft); } }); ctl('Spacing', d);
    const bar = h('<div class="row wrap" style="margin-top:14px"></div>'); const mk = (label, cls, fn) => { const b = h(`<button class="btn sm ${cls}">${label}</button>`); b.onclick = fn; bar.append(b); };
    mk('Save as new', 'primary', async () => { const n = await askName('Save theme', 'My theme'); if (!n) return; try { editingId = await tm.save(n, draft); tm.apply(editingId); patchSettings({ theme: editingId }, true).catch(() => { }); say('success', 'Theme saved', n); views.themes(v); } catch (e) { fail(e); } });
    if (editingId) { mk('Update', 'secondary', async () => { const t = tm.custom.find((x) => x.id === editingId); try { await tm.save(t.name, draft, editingId); say('success', 'Theme updated', t.name); views.themes(v); } catch (e) { fail(e); } }); mk('Rename', 'secondary', async () => { const t = tm.custom.find((x) => x.id === editingId); const n = await askName('Rename theme', t.name); if (!n) return; try { await tm.save(n, t.vars, editingId); views.themes(v); } catch (e) { fail(e); } }); }
    if (draftUndo.length) { mk('Undo', 'ghost', () => { draft = draftUndo.pop(); tm.preview(draft); views.themes(v); }); }
    mk('Reset to default', 'ghost', () => { pushUndo(); draft = { ...tm.DEFAULT_CUSTOM }; editingId = null; tm.apply('obsidian', false); views.themes(v); say('info', 'Reset', 'Editor reset to Obsidian values'); }); c.append(bar);
    $('#pvw', v).innerHTML = `<h3 style="margin-bottom:12px">Live preview</h3><div class="list"><div class="task active"><div class="t"><div class="th"></div><div><div class="title">Sample video title</div><span class="badge live">Downloading · 64%</span></div></div><div class="progress"><i style="width:64%"></i></div><div class="meta"><span>412.5 MB / 2.40 GB</span><span>18.6 MB/s</span><span>1h 12m 30s</span></div></div><div class="row wrap"><button class="btn primary">Primary</button><button class="btn secondary">Secondary</button><button class="btn danger">Danger</button><span class="badge ok">Success</span><span class="badge warn">Warning</span><span class="badge err">Error</span></div></div>`;
    const mine = $('#mine', v); if (!tm.custom.length) mine.innerHTML = '<div class="dim">No saved themes yet. Adjust the controls and choose Save as new.</div>';
    tm.custom.forEach((t) => { const r = h(`<div class="row"><span class="grow">${esc(t.name)}</span></div>`); const a = h('<button class="btn sm secondary">Apply</button>'); a.onclick = () => { tm.apply(t.id); patchSettings({ theme: t.id }, true).catch(() => { }); draft = { ...tm.DEFAULT_CUSTOM, ...t.vars }; editingId = t.id; draftUndo = []; views.themes(v); }; const x = h(`<button class="btn sm icon danger" aria-label="Delete ${esc(t.name)}">${icon('trash')}</button>`); x.onclick = async () => { if (!await S.modal.confirm({ title: 'Delete theme?', msg: `“${t.name}” will be removed.`, confirmLabel: 'Delete', danger: true })) return; try { await tm.remove(t.id); if (editingId === t.id) editingId = null; views.themes(v); } catch (e) { fail(e); } }; r.append(a, x); mine.append(r); });
    $('#exp', v).onclick = async () => {
      const t = { name: editingId ? (tm.custom.find((x) => x.id === editingId)?.name || 'Studio Theme') : 'Studio Theme', vars: draft };
      try { await tm.exportTheme(t); } catch (x) { fail(x); }
    };
    $('#imp', v).onclick = async () => {
      try {
        const res = await tm.importTheme();
        if (!res) return;
        editingId = res.id;
        draft = { ...tm.DEFAULT_CUSTOM, ...res.vars };
        draftUndo = [];
        say('success', 'Theme imported', res.name);
        views.themes(v);
      } catch (x) { fail(x); }
    };
  };
  function hex(x) { return /^#[0-9a-f]{6}$/i.test(x) ? x : '#000000'; }
  function fromBuiltin() { const cs = getComputedStyle(document.documentElement); const out = { ...S.themes.DEFAULT_CUSTOM }; ['--bg', '--surface', '--accent', '--accent-2', '--text', '--success', '--warning', '--error'].forEach((k) => { const v = cs.getPropertyValue(k).trim(); if (/^#[0-9a-f]{6}$/i.test(v)) out[k] = v; }); return out; }
  document.addEventListener('themechange', (e) => { if (!S.themes.custom.some((t) => t.id === e.detail) && location.hash === '#themes') { draft = null; } });
  function askName(title, val) { return S.modal.open({ title, body: `<input class="input" id="nm" maxlength="60" value="${esc(val)}" aria-label="Theme name">`, dismissValue: null, actions: [{ label: 'Cancel', variant: 'ghost', value: null }, { label: 'Save', variant: 'primary', value: '__ok__' }], onMount: (b, done) => { $('#nm', b).onkeydown = (e) => { if (e.key === 'Enter') done('__ok__'); }; } }).then((r) => r === '__ok__' ? (document.querySelector('#nm')?.value || val).trim() || null : null); }
})(window.Studio);
