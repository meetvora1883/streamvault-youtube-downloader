/* Standalone Android engine. When the app runs inside the Android shell, this module answers the same
   API calls the UI normally sends to a server, using a native plugin that runs the bundled yt-dlp + FFmpeg
   on the phone. State (queue, history, settings, themes) lives in the app's own storage. No network
   server, address or pairing is involved. Outside the Android shell this file does nothing. */
(function (S) {
  const cap = window.Capacitor; const plugin = cap && cap.Plugins && cap.Plugins.StudioEngine;
  const N = S.native = { active: !!(plugin && (!cap.isNativePlatform || cap.isNativePlatform())) };
  if (!N.active) return;
  const E = (m, status = 400) => Object.assign(new Error(m), { status });
  const DEFAULTS = { download_dir: 'auto', max_concurrent: 1, container: 'mp4', video_codec: 'any', audio_format: 'mp3', audio_bitrate: '320', output_template: '%(title)s [%(id)s].%(ext)s', playlist: false, subtitles: false, subtitle_langs: 'en', embed_metadata: true, embed_thumbnail: true, retries: 3, retry_delay: 5, timeout: 12, proxy: '', po_token: '', cookie_browser: 'none', language: 'en', theme: 'obsidian', auto_update_check: false, sidebar_collapsed: false };
  const LIM = { max_concurrent: [1, 8], retries: [0, 20], retry_delay: [0, 300], timeout: [5, 300] };
  const ENUM = { container: ['mp4', 'mkv', 'webm'], video_codec: ['any', 'avc1', 'vp9', 'av01'], audio_format: ['mp3', 'm4a', 'original'], audio_bitrate: ['320', '256', '192', '128'], language: ['en', 'es', 'fr', 'de', 'pt', 'hi', 'ja'], cookie_browser: ['none'] };
  const ACTIVE = ['FETCHING INFO', 'DOWNLOADING', 'MERGING', 'EMBEDDING METADATA'], TERMINAL = ['COMPLETED', 'STOPPED', 'ERROR'];
  const ld = (k, d) => S.store.get('n.' + k, d), sv = (k, v) => S.store.set('n.' + k, v);
  let settings = { ...DEFAULTS, ...ld('settings', {}) }, tasks = ld('tasks', []), history = ld('history', []), themes = ld('themes', []);
  let engine = { downloadDir: '', downloadSubdir: 'StreamVault', downloadSubdirDisplay: 'Downloads/StreamVault', ytdlp: 'bundled', jsRuntime: false, cookies: false, workingClient: ld('working_client', '') }; const ctls = {}; let lastEmit = {};
  tasks.forEach((t) => { if (ACTIVE.includes(t.status)) t.status = 'QUEUED'; });
  const saveTasks = S.debounce(() => sv('tasks', tasks), 300);
  const emit = (m) => {
    if (S.ws && S.ws._emit) S.ws._emit(m);
    if (m && m.type === 'task' && m.task) document.dispatchEvent(new CustomEvent('sv-task', { detail: m.task }));
    else if (m && m.type === 'completed' && m.task) document.dispatchEvent(new CustomEvent('sv-task-completed', { detail: m.task }));
    else if (m && m.type === 'removed' && m.id) document.dispatchEvent(new CustomEvent('sv-task-removed', { detail: m.id }));
  };
  let fetchLogs = ld('fetch_logs', []);
  function emitFetchLog(category, stage, detail, t0) {
    const elapsedSec = t0 ? `+${((Date.now() - t0) / 1000).toFixed(2)}s` : '+0.00s';
    const entry = { ts: Date.now(), elapsed: elapsedSec, taskId: 'fetch', category, stage, detail };
    fetchLogs.push(entry);
    if (fetchLogs.length > 150) fetchLogs = fetchLogs.slice(-150);
    sv('fetch_logs', fetchLogs);
    document.dispatchEvent(new CustomEvent('sv-devlog', { detail: entry }));
  }

  /* ---------- helpers ported from the server engine ---------- */
  const validateUrl = (u) => { u = (u || '').trim(); if (!/^https?:\/\/[^\s]{3,2040}$/.test(u)) throw E('Enter a full http(s) link', 422); return u; };
  function extractYtdlpError(msg) {
    const clean = String(msg || '').replace(/\x1b\[[0-9;]*m/g, '').trim();
    if (!clean) return '';
    const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const errLine = [...lines].reverse().find((l) => /^ERROR:/i.test(l));
    const chosen = (errLine ? errLine.replace(/^ERROR:\s*/i, '') : lines[lines.length - 1]) || clean;
    return chosen.length > 220 ? chosen.slice(0, 217) + '…' : chosen;
  }
  const NO_RETRY = /(sign in|confirm you.?re not a bot|cookies|private video|unavailable|unsupported url|requested format|postprocessing|atomicparsley|mutagen|ffmpeg|http error 403|403 forbidden|no space|copyright|geo.?blocked|age.?restricted)/i;
  function friendly(msg, t = null) {
    const raw = extractYtdlpError(msg);
    const low = String(msg || '').toLowerCase();
    const qual = t ? (t.mode === 'audio' ? 'Audio' : (t.height ? t.height + 'p' : 'Max quality')) : '';
    const fid = t && t.format_id ? ` [format_id=${t.format_id}]` : '';
    const table = [
      ['new_player_ytcfg', 'Extractor Error', 'YouTube player parser mismatch.', 'Tap Update yt-dlp in Settings or retry.'],
      ['innertube_context', 'Bot / Context Error', 'YouTube challenged the cookie session (INNERTUBE_CONTEXT).', 'Sign in again or retry without cookies.'],
      ['js runtime', 'Missing JS Runtime', 'JavaScript challenge solver (QuickJS) failed to solve YouTube n-challenge.', 'Update yt-dlp in Settings → Advanced.'],
      ['n challenge', 'Missing JS Runtime', 'YouTube n-challenge solver failed.', 'Update yt-dlp in Settings → Advanced.'],
      ['po_token', 'Missing PO Token', 'This stream requires a YouTube GVS PO Token.', 'Add a PO Token in Settings → YouTube & Cookies or try another format.'],
      ['sabr', 'SABR Streaming Block', 'YouTube served SABR-only streams for this client.', 'Refresh link or switch quality/client.'],
      ['unsupported url', 'Unsupported URL', 'This link isn’t supported.', 'Check the link and try again.'],
      ['private video', 'Private Video', 'This video is private.', 'Import cookies.txt for an authorized account.'],
      ['sign in', 'Sign-In Required', 'YouTube requires authentication for this video.', 'Sign in under Settings → YouTube & Cookies.'],
      ['confirm you', 'Bot Check', 'YouTube triggered a bot verification check.', 'Sign in under Settings → YouTube & Cookies or retry.'],
      ['cookies', 'Cookie Error', 'Cookies are missing or expired.', 'Re-import fresh cookies.txt in Settings.'],
      ['no space', 'Insufficient Storage', 'The phone is out of storage space.', 'Free up space and retry.'],
      ['requested format', 'Format Unavailable', `Selected quality${qual ? ' (' + qual + ')' : ''}${fid} is unavailable from this client.`, 'Refresh video info and pick an available format.'],
      ['only images', 'Format Unavailable', 'YouTube returned storyboard images only without playable video streams.', 'Refresh video info or sign in under Settings.'],
      ['403', 'HTTP 403 Forbidden', `YouTube refused access to${qual ? ' ' + qual : ''} stream${fid}.`, 'Refresh video info and retry with an available format.'],
      ['429', 'HTTP 429 Rate Limited', 'YouTube rate-limited requests from this network.', 'Wait a few minutes and retry.'],
      ['ffmpeg', 'FFmpeg Merge Error', 'FFmpeg failed while merging video and audio streams.', 'Check free storage or try MKV/MP4 container.'],
      ['postprocessing', 'Post-Processing Error', 'FFmpeg/metadata post-processing failed.', 'Retry with Embed Thumbnail turned off.'],
      ['unable to download', 'Network Interruption', 'Network connection dropped during download.', 'Check your connection and resume.'],
      ['timed out', 'Network Timeout', 'The connection timed out.', 'Retry or raise timeout in Settings.'],
      ['geo', 'Geo-Restricted', 'This video isn’t available in your region.', 'Use a VPN/proxy or try another link.'],
    ];
    for (const [k, cat, cause, action] of table) {
      if (low.includes(k)) {
        return `${cat}: ${cause}${raw ? ' (' + raw + ')' : ''} — ${action}`;
      }
    }
    return raw || 'Download failed. Check Details below for diagnostics.';
  }
  const LABELS = { 4320: '8K', 2160: '4K', 1440: '2K', 1080: '1080p', 720: '720p', 480: '480p', 360: '360p' };
  const CODEC_RANK = { av01: 3, vp09: 2, vp9: 2, avc1: 1 };
  const infoCache = new Map();
  const INFO_TTL = 5 * 60 * 1000;
  const estimate = (f, dur) => { if (f.filesize) return [f.filesize, false]; if (f.filesize_approx) return [f.filesize_approx, true]; const tbr = f.vbr || f.tbr; return tbr && dur ? [Math.round(tbr * 1000 / 8 * dur), true] : [null, true]; };
  const none = (c) => !c || c === 'none';
  const normCodec = (vc) => {
    const s = String(vc || '').split('.')[0].toLowerCase();
    if (s === 'vp09') return 'vp9';
    if (s.startsWith('av01')) return 'av01';
    if (s.startsWith('avc1')) return 'avc1';
    return s;
  };
  function matrix(info) {
    const dur = info.duration, fm = info.formats || [];
    const audios = fm.filter((f) => none(f.vcodec) && !none(f.acodec));
    const pickA = (exts) => audios.reduce((a, f) => {
      if (!a) return f;
      const sA = [!!a.filesize, exts.includes(a.ext), a.abr || 0];
      const sF = [!!f.filesize, exts.includes(f.ext), f.abr || 0];
      for (let i = 0; i < 3; i++) if (sF[i] !== sA[i]) return sF[i] > sA[i] ? f : a;
      return a;
    }, null);
    const ba = pickA(['m4a']), m4a = pickA(['m4a']), webmA = pickA(['webm', 'opus']);
    const [aSize, aEst] = ba ? estimate(ba, dur) : [0, false];
    const [m4aSize] = m4a ? estimate(m4a, dur) : [aSize, aEst];
    const [webmSize] = webmA ? estimate(webmA, dur) : [aSize, aEst];
    const audio_sizes = { mp4: m4aSize || 0, webm: webmSize || 0, mkv: aSize || 0 };
    const byH = new Map();
    const cmp = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
    for (const f of fm) {
      if (!f.height || none(f.vcodec)) continue;
      const proto = String(f.protocol || '').toLowerCase();
      const isDirect = !proto || proto === 'https' || proto === 'http' ? 1 : 0;
      const [vSize, vEst] = estimate(f, dur);
      const hasA = !none(f.acodec);
      const addA = hasA ? 0 : (aSize || 0);
      const vc = (f.vcodec || '').split('.')[0];
      const ck = normCodec(vc) || 'other';
      const rank = [isDirect, vEst ? 0 : 1, Math.round(f.fps || 0), CODEC_RANK[vc] || 0, f.tbr || 0];
      const variant = { format_id: f.format_id || null, height: f.height, label: LABELS[f.height] || f.height + 'p', fps: Math.round(f.fps || 0), vcodec: vc, codec_key: ck, container: f.ext, hdr: (f.dynamic_range && f.dynamic_range !== 'SDR') ? f.dynamic_range : null, has_audio: hasA || !!ba, video_bytes: vSize, audio_bytes: addA, size: vSize == null ? null : vSize + addA, estimated: vEst || (!hasA && aEst), _r: rank };
      if (!byH.has(f.height)) byH.set(f.height, new Map());
      const cmap = byH.get(f.height);
      const cur = cmap.get(ck); if (!cur || cmp(variant._r, cur._r) > 0) cmap.set(ck, variant);
    }
    return [...byH.entries()].sort((a, b) => b[0] - a[0]).map(([, cmap]) => {
      const vars = [...cmap.values()];
      const best = vars.reduce((a, b) => cmp(b._r, a._r) > 0 ? b : a);
      const codecs = {};
      vars.forEach(({ _r, ...rest }) => { codecs[rest.codec_key] = rest; });
      const { _r, ...top } = best;
      return { ...top, codecs, audio_sizes };
    });
  }
  const audioMatrix = (dur) => [['320', 'STUDIO'], ['256', 'HIGH'], ['192', 'STANDARD'], ['128', 'LITE']].map(([b, n]) => ({ bitrate: b, label: `${b} kbps — ${n}`, size: dur ? Math.round(dur * +b * 1000 / 8) : null, estimated: true }));
  const CODEC = { avc1: 'avc1', vp9: 'vp09', av01: 'av01' };
  const selector = (t) => {
    if (t.mode === 'audio') return 'bestaudio/best';
    const h = t.height ? `[height<=${t.height}]` : '', c = t.codec && t.codec !== 'any' ? `[vcodec^=${CODEC[t.codec]}]` : '';
    const k = t.container || settings.container;
    if (t.format_id) {
      if (k === 'mp4') return `${t.format_id}+bestaudio[ext=m4a]/${t.format_id}+bestaudio/bestvideo${h}${c}+bestaudio[ext=m4a]/bestvideo${h}+bestaudio/best${h}`;
      if (k === 'webm') return `${t.format_id}+bestaudio[ext=webm]/${t.format_id}+bestaudio/bestvideo${h}${c}+bestaudio/bestvideo${h}+bestaudio/best${h}`;
      return `${t.format_id}+bestaudio/bestvideo${h}${c}+bestaudio/bestvideo${h}+bestaudio/best${h}`;
    }
    if (k === 'mp4') return `bestvideo${h}${c}+bestaudio[ext=m4a]/bestvideo${h}${c}+bestaudio/bestvideo${h}+bestaudio/best${h}`;
    if (k === 'webm') return `bestvideo${h}${c}[ext=webm]+bestaudio[ext=webm]/bestvideo${h}${c}+bestaudio/bestvideo${h}+bestaudio/best${h}`;
    return `bestvideo${h}${c}+bestaudio/bestvideo${h}+bestaudio/best${h}`;
  };
  function netArgs(forInfo = false, fallback = false, cookieless = false, clientOverride = '') {
    const tmo = forInfo ? 10 : Math.min(settings.timeout || 12, 12);
    const a = ['--socket-timeout', String(tmo), '-4'];
    if (forInfo) a.push('--retries', '1');
    if (settings.proxy) a.push('--proxy', settings.proxy);
    const poToken = (settings.po_token || '').trim();
    const poSuffix = poToken ? `;po_token=${poToken}` : '';
    if (clientOverride) {
      if (engine.cookies && !cookieless) a.push('--cookies', engine.cookiesPath);
      a.push('--extractor-args', `youtube:player_client=${clientOverride};skip=translated_subs${poSuffix}`);
    } else if (engine.cookies && !cookieless) {
      a.push('--cookies', engine.cookiesPath, '--extractor-args', `youtube:player_client=tv_samsung,web_embedded,web,mweb;skip=translated_subs${poSuffix}`);
    } else if (cookieless) {
      a.push('--extractor-args', `youtube:player_client=default;skip=translated_subs${poSuffix}`);
    } else if (fallback) {
      a.push('--extractor-args', `youtube:player_client=tv_samsung,web_embedded,mweb,android;skip=translated_subs${poSuffix}`);
    } else {
      a.push('--extractor-args', `youtube:player_client=default;skip=translated_subs${poSuffix}`);
    }
    return a;
  }
  function buildArgs(t, dir, opts = {}) {
    const s = settings;
    const hCap = t.height ? `[height<=${t.height}]` : '';
    const hExact = t.height ? `[height=${t.height}]` : '';
    const hMin = t.height ? `[height>=${Math.min(t.height, 720)}]` : '';
    const fmtSel = (opts.fallback || opts.cookieless)
      ? (t.mode === 'audio' ? 'bestaudio/best' : (t.height ? `bestvideo${hExact}+bestaudio/bestvideo${hMin}${hCap}+bestaudio/best${hExact}` : 'bestvideo+bestaudio/best'))
      : selector(t);
    const a = [...netArgs(false, !!opts.fallback, !!opts.cookieless), '-f', fmtSel, '-o', `${dir}/${s.output_template}`, '--progress', '--newline', '--no-mtime'];
    if (opts.fallback) a.push('--concurrent-fragments', '4');
    a.push('--buffer-size', '16K', '--continue', '--retries', '1', '--fragment-retries', '2', '--print', 'after_move:filepath', '--no-simulate');
    if (!(t.playlist && s.playlist)) a.push('--no-playlist');
    const container = t.container || s.container;
    const audioFmt = t.audio_format || s.audio_format;
    if (t.mode === 'audio') { a.push('-x', '--audio-format', audioFmt === 'original' ? 'best' : audioFmt, '--audio-quality', audioFmt === 'original' ? '0' : `${t.bitrate || s.audio_bitrate}K`); }
    else { a.push('--merge-output-format', container, '--postprocessor-args', 'Merger+ffmpeg:-c copy'); }
    if (s.subtitles) { a.push('--write-subs', '--write-auto-subs', '--sub-langs', s.subtitle_langs || 'en'); if (t.mode === 'video' && ['mp4', 'mkv'].includes(container)) a.push('--embed-subs'); }
    // On Android, youtubedl-android does not bundle mutagen/AtomicParsley, which MP4/M4A thumbnail embedding requires.
    const thumbSupportedOnAndroid = (t.mode === 'video' && container === 'mkv') || (t.mode === 'audio' && audioFmt === 'mp3');
    if (s.embed_thumbnail && !opts.skipThumbnail && thumbSupportedOnAndroid) a.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
    if (s.embed_metadata) a.push('--embed-metadata'); return a;
  }
  const UNIT = { B: 1, KIB: 1024, MIB: 1048576, GIB: 1073741824, KB: 1e3, MB: 1e6, GB: 1e9 };
  const toBytes = (n, u) => Math.round(parseFloat(n) * (UNIT[u.toUpperCase()] || 1));
  const eta = (s) => { if (s == null || s < 0) return null; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}h ${m}m ${x}s` : m ? `${m}m ${x}s` : `${x}s`; };

  /* ---------- queue ---------- */
  const VIEW = ['id', 'url', 'title', 'channel', 'thumbnail', 'mode', 'height', 'codec', 'format_id', 'expected_bytes', 'container', 'audio_format', 'bitrate', 'status', 'stage', 'percent', 'downloaded', 'total', 'downloaded_h', 'total_h', 'speed', 'speed_h', 'eta', 'eta_h', 'duration_h', 'filepath', 'error', 'detail', 'created_at', 'playlist'];
  const view = (t) => { const v = {}; VIEW.forEach((k) => v[k] = t[k] ?? null); const q = tasks.filter((x) => x.status === 'QUEUED'); const i = q.indexOf(t); v.queue_pos = i >= 0 ? i + 1 : null; return v; };
  const set = (t, patch, force = true) => { Object.assign(t, patch); saveTasks(); const n = Date.now(); if (!force && n - (lastEmit[t.id] || 0) < 250) return; lastEmit[t.id] = n; emit({ type: 'task', task: view(t) }); };
  const find = (id) => { const t = tasks.find((x) => x.id === id); if (!t) throw E('Task not found', 404); return t; };
  const sleep = (ms, ctl) => new Promise((r) => { const t0 = Date.now(); const i = setInterval(() => { if (ctl.stop || ctl.pause || Date.now() - t0 >= ms) { clearInterval(i); r(); } }, 100); });
  function pump() {
    while (Object.keys(ctls).length < settings.max_concurrent) { const t = tasks.find((x) => x.status === 'QUEUED' && !ctls[x.id]); if (!t) break; run(t); }
    document.dispatchEvent(new CustomEvent('queue-pumped'));
  }
  async function run(t) {
    ctls[t.id] = { native: true };
    set(t, { status: 'FETCHING INFO', stage: 'Queued in background service', error: null });
    try {
      const quality = t.mode === 'audio'
        ? `${(t.audio_format || settings.audio_format).toUpperCase()} ${t.bitrate || settings.audio_bitrate}k`
        : (t.height ? `${t.height}p` : 'Best');
      if (plugin.enqueueNativeDownload) {
        await plugin.enqueueNativeDownload({
          id: t.id,
          url: t.url,
          primaryArgs: buildArgs(t, engine.downloadDir, { skipThumbnail: false, fallback: false }),
          fallbackArgs: buildArgs(t, engine.downloadDir, { skipThumbnail: false, fallback: true }),
          cookielessArgs: engine.cookies ? buildArgs(t, engine.downloadDir, { skipThumbnail: false, fallback: true, cookieless: true }) : [],
          noThumbArgs: buildArgs(t, engine.downloadDir, { skipThumbnail: true, fallback: true }),
          title: t.title || 'StreamVault Media',
          channel: t.channel || '',
          thumbnail: t.thumbnail || '',
          quality,
          duration_h: t.duration_h || '',
          expected_bytes: t.expected_bytes || 0,
          isAudio: t.mode === 'audio',
        });
      }
    } catch (e) {
      delete ctls[t.id];
      const raw = String(e && e.message || e || '');
      set(t, { status: 'ERROR', error: friendly(raw), detail: raw.slice(-900), speed: null, speed_h: null, eta: null, eta_h: null });
      saveTasks(); sv('tasks', tasks); pump();
    }
  }
  function onNativeUpdate(snap) {
    if (!snap || !snap.id) return;
    let t = tasks.find((x) => x.id === snap.id);
    if (!t) return;
    const wasCompleted = t.status === 'COMPLETED';
    const patch = {
      status: snap.status || t.status,
      percent: snap.percent != null ? snap.percent : t.percent,
      downloaded: snap.downloaded != null ? snap.downloaded : t.downloaded,
      downloaded_h: snap.downloaded ? S.fmtBytes(snap.downloaded) : t.downloaded_h,
      total: snap.total != null ? snap.total : t.total,
      total_h: snap.total ? S.fmtBytes(snap.total) : t.total_h,
      speed: snap.speed != null ? snap.speed : null,
      speed_h: snap.speed ? S.fmtBytes(snap.speed) + '/s' : null,
      eta: snap.eta != null ? snap.eta : null,
      eta_h: snap.eta != null ? eta(snap.eta) : null,
      filepath: snap.filepath || t.filepath,
      error: snap.error ? snap.error : null,
      detail: snap.detail || null,
    };
    if (snap.stage) patch.stage = snap.stage;
    if (snap.status === 'DOWNLOADING' && !snap.error) patch.error = null;
    if (TERMINAL.includes(patch.status) || patch.status === 'PAUSED') {
      delete ctls[t.id];
      patch.speed = null; patch.speed_h = null; patch.eta = null; patch.eta_h = null;
    }
    set(t, patch, TERMINAL.includes(patch.status) || patch.status === 'PAUSED' || !!snap.stage);
    if (patch.status === 'COMPLETED' && !wasCompleted && t.filepath) {
      history = history.filter((h) => h.id !== t.id);
      history.unshift({ id: t.id, title: t.title, channel: t.channel, thumbnail: t.thumbnail, url: t.url, filepath: t.filepath, size: t.total || 0, format: (t.filepath.split('.').pop() || '').toLowerCase(), mode: t.mode, status: 'COMPLETED', completed_at: Date.now() / 1000 });
      history = history.slice(0, 1000); sv('history', history);
      emit({ type: 'completed', task: view(t) });
      pump();
    } else if (TERMINAL.includes(patch.status)) {
      pump();
    }
  }
  N.onNativeUpdate = onNativeUpdate;
  const streamState = {};
  if (plugin.addListener) plugin.addListener('progress', (p) => {
    const t = tasks.find((x) => x.id === p.id); if (!t || t.status === 'PAUSED' || t.status === 'STOPPED') return; const line = String(p.line || '');
    if (/\[Merger\]/.test(line)) { delete streamState[t.id]; return set(t, { status: 'MERGING', speed_h: null, eta_h: null }); }
    if (/\[(ExtractAudio|EmbedThumbnail|Metadata|ThumbnailsConvertor|EmbedSubtitle|FixupM4a)\]/.test(line)) { delete streamState[t.id]; return set(t, { status: 'EMBEDDING METADATA', speed_h: null, eta_h: null }); }
    const pm = /(\d+(?:\.\d+)?)%/.exec(line);
    const rawPct = (p.percent != null && p.percent >= 0) ? Number(p.percent) : (pm ? parseFloat(pm[1]) : -1);
    if (rawPct < 0) return;
    const st = streamState[t.id] || (streamState[t.id] = { baseDone: 0, curTotal: 0 });
    const sz = /of\s+~?\s*([\d.]+)\s*([KMG]i?B)/i.exec(line), sp = /at\s+([\d.]+)\s*([KMG]i?B)\/s/i.exec(line);
    const etaM = /ETA\s+(?:(\d+):)?(\d{1,2}):(\d{2})/i.exec(line);
    const streamTot = sz ? toBytes(sz[1], sz[2]) : (st.curTotal || t.expected_bytes || 0);
    if (st.curTotal > 0 && streamTot > 0 && Math.abs(streamTot - st.curTotal) > 1048576 && rawPct < 25) {
      st.baseDone += st.curTotal;
    }
    if (streamTot > 0) st.curTotal = streamTot;
    const curDone = streamTot ? Math.round(streamTot * Math.min(100, rawPct) / 100) : 0;
    const done = st.baseDone + curDone;
    const total = Math.max(t.expected_bytes || 0, st.baseDone + streamTot, done);
    const pct = total > 0 ? Math.min(99.9, Math.round((done / total) * 1000) / 10) : Math.round(rawPct * 10) / 10;
    const speed = sp ? toBytes(sp[1], sp[2]) : null;
    const parsedEta = (p.eta != null && p.eta >= 0) ? p.eta : (etaM ? ((+(etaM[1] || 0)) * 3600 + (+etaM[2]) * 60 + (+etaM[3])) : null);
    set(t, { status: 'DOWNLOADING', stage: t.mode === 'audio' ? 'Downloading Audio' : 'Downloading Media', percent: pct, total, total_h: total ? S.fmtBytes(total) : null, downloaded: done, downloaded_h: S.fmtBytes(done), speed, speed_h: speed ? S.fmtBytes(speed) + '/s' : null, eta: parsedEta, eta_h: eta(parsedEta) }, false);
  });

  /* ---------- API surface ---------- */
  const validate = (patch) => {
    const out = {};
    for (const [k, v] of Object.entries(patch)) {
      if (!(k in DEFAULTS)) throw E('Unknown setting: ' + k, 422); const d = DEFAULTS[k];
      if (typeof d === 'boolean') { if (typeof v !== 'boolean') throw E(k + ' must be true or false', 422); }
      else if (typeof d === 'number') { const n = Number(v); if (!Number.isFinite(n)) throw E(k + ' must be a number', 422); const [lo, hi] = LIM[k] || [0, 1e6]; if (n < lo || n > hi) throw E(`${k} must be between ${lo} and ${hi}`, 422); out[k] = Math.trunc(n); continue; }
      else { if (typeof v !== 'string' || v.length > 500) throw E(k + ' must be text under 500 characters', 422); if (ENUM[k] && !ENUM[k].includes(v)) throw E(k + ' has an unsupported value', 422); if (k === 'output_template' && (v.includes('..') || /^[\\/]/.test(v) || v.includes(':'))) throw E('Output template must be a relative filename pattern', 422); if (k === 'proxy' && v && !/^(https?|socks[45]h?):\/\//.test(v)) throw E('Proxy must start with http://, https:// or socks5://', 422); }
      out[k] = v;
    }
    return out;
  };
  async function config() {
    let free = null; try { free = (await plugin.storageInfo()).free; } catch { }
    return { version: '3.11.0', ffmpeg: true, js_runtime: engine.jsRuntime, local: false, admin: true, native: true, platform: 'android', retention_hours: 0, max_playlist: null, cookies: engine.cookies, account_email: engine.accountEmail || '', download_dir: engine.downloadDir, download_subdir: engine.downloadSubdir, download_subdir_display: engine.downloadSubdirDisplay, free_bytes: free, free_h: free == null ? '—' : S.fmtBytes(free), ytdlp: engine.ytdlp };
  }
  async function info(url) {
    url = validateUrl(url);
    const t0 = Date.now();
    const ck = `${url}|${engine.cookies ? '1' : '0'}|${settings.po_token || ''}`;
    const clientsAttempted = [];
    emitFetchLog('TIMING', 'FETCH_START', `${url} (cookies=${!!engine.cookies}, jsRuntime=${engine.jsRuntime}, client=${engine.cookies ? 'tv_samsung,web_embedded,web,mweb' : 'default'})`, t0);
    const hit = infoCache.get(ck);
    if (hit && Date.now() - hit.t < INFO_TTL) {
      emitFetchLog('TIMING', 'FETCH_CACHE_HIT', `Returned cached formats in ${Date.now() - t0}ms`, t0);
      return hit.data;
    }
    const parseJson = (res) => { const s = String(res.json || ''); return JSON.parse(s.slice(s.indexOf('{'))); };
    let r; let j = null;
    try {
      clientsAttempted.push(engine.cookies ? 'tv_samsung,web_embedded,web,mweb' : 'default');
      r = await plugin.getInfo({ url, args: ['--flat-playlist', '--no-warnings', '--no-playlist', ...netArgs(true, false)] });
      j = parseJson(r);
      const isYt = /youtube\.com|youtu\.be/i.test(url);
      if (isYt && j._type !== 'playlist') {
        const probeFmts = matrix(j);
        const topH = probeFmts[0] ? probeFmts[0].height : 0;
        if (!engine.cookies && (probeFmts.length === 0 || topH <= 360)) {
          emitFetchLog('FALLBACK', 'FETCH_4K_PROBE', `Default returned ${probeFmts.length} video formats (max=${topH}p) — probing tv_samsung,web_embedded,mweb`, t0);
          try {
            clientsAttempted.push('tv_samsung,web_embedded,mweb');
            const r2 = await plugin.getInfo({ url, args: ['--flat-playlist', '--no-warnings', '--no-playlist', ...netArgs(true, true, false, 'tv_samsung,web_embedded,mweb')] });
            const j2 = parseJson(r2);
            const fm2 = matrix(j2);
            const topH2 = fm2[0] ? fm2[0].height : 0;
            if (topH2 > topH || fm2.length > probeFmts.length) {
              j = j2;
              engine.workingClient = 'tv_samsung,web_embedded,mweb';
              sv('working_client', engine.workingClient);
            }
          } catch {}
        }
      }
    } catch (e) {
      const raw = String(e && e.message || e || '');
      if (/(new_player_ytcfg|unboundlocalerror)/i.test(raw)) {
        emitFetchLog('FALLBACK', 'FETCH_FALLBACK', `Primary parser error (${Date.now() - t0}ms): ${extractYtdlpError(raw)}`, t0);
        S.toast && S.toast.show({ type: 'info', title: 'Updating engine', msg: 'Updating yt-dlp to fix YouTube extraction…' });
        try {
          const upd = await (plugin.updateEngine ? plugin.updateEngine() : plugin.updateYtdlp());
          if (upd && upd.version) engine.ytdlp = upd.version;
          clientsAttempted.push('default(post-update)');
          r = await plugin.getInfo({ url, args: ['--flat-playlist', '--no-warnings', '--no-playlist', ...netArgs(true, false)] });
          j = parseJson(r);
        } catch {
          try {
            clientsAttempted.push('tv_samsung,web_embedded,mweb,android');
            r = await plugin.getInfo({ url, args: ['--flat-playlist', '--no-warnings', '--no-playlist', ...netArgs(true, true)] });
            j = parseJson(r);
          } catch (e2) {
            const msg2 = friendly(e2 && e2.message || e2);
            emitFetchLog('ERROR', 'FETCH_ERROR', `${msg2} (${((Date.now() - t0) / 1000).toFixed(2)}s)`, t0);
            throw E(msg2, 502);
          }
        }
      } else if (/(innertube_context|confirm you|403|forbidden|sabr|po_token|missing a url|only images|sign in|bot|requested format)/i.test(raw)) {
        emitFetchLog('FALLBACK', 'FETCH_FALLBACK', `Retrying fallback client after ${Date.now() - t0}ms: ${extractYtdlpError(raw)}`, t0);
        try {
          clientsAttempted.push('tv_samsung,web_embedded,mweb,android');
          r = await plugin.getInfo({ url, args: ['--flat-playlist', '--no-warnings', '--no-playlist', ...netArgs(true, true)] });
          j = parseJson(r);
        } catch (e2) {
          const raw2 = String(e2 && e2.message || e2 || '');
          if (engine.cookies && /(innertube_context|confirm you|bot|sign in)/i.test(raw2)) {
            emitFetchLog('FALLBACK', 'COOKIE_BYPASS_FALLBACK', `Cookie auth hit INNERTUBE_CONTEXT/bot check — retrying cookieless (${Date.now() - t0}ms)`, t0);
            try {
              clientsAttempted.push('default(cookieless)');
              r = await plugin.getInfo({ url, args: ['--flat-playlist', '--no-warnings', '--no-playlist', ...netArgs(true, true, true)] });
              j = parseJson(r);
            } catch (e3) {
              const msg3 = friendly(e3 && e3.message || e3);
              emitFetchLog('ERROR', 'FETCH_ERROR', `${msg3} (${((Date.now() - t0) / 1000).toFixed(2)}s)`, t0);
              throw E(msg3, 502);
            }
          } else {
            const msg2 = friendly(raw2);
            emitFetchLog('ERROR', 'FETCH_ERROR', `${msg2} (${((Date.now() - t0) / 1000).toFixed(2)}s)`, t0);
            throw E(msg2, 502);
          }
        }
      } else {
        const msg = friendly(raw);
        emitFetchLog('ERROR', 'FETCH_ERROR', `${msg} (${((Date.now() - t0) / 1000).toFixed(2)}s)`, t0);
        throw E(msg, 502);
      }
    }
    if (!j) { emitFetchLog('ERROR', 'FETCH_ERROR', `Invalid JSON response (${((Date.now() - t0) / 1000).toFixed(2)}s)`, t0); throw E('Couldn’t read this link.', 502); }
    if (j._version && j._version.version) engine.ytdlp = j._version.version;
    const pl = j._type === 'playlist', first = pl ? ((j.entries || [])[0] || {}) : j, dur = j.duration || first.duration;
    const vFmts = pl ? [] : matrix(j), aFmts = audioMatrix(dur);
    const highestH = vFmts[0] ? vFmts[0].height : 0;
    const codecs = [...new Set(vFmts.flatMap((v) => Object.keys(v.codecs || {})))].join(',');
    const out = { url, id: j.id, title: j.title, channel: j.uploader || j.channel || first.uploader || first.channel, duration: dur, thumbnail: j.thumbnail || first.thumbnail || (first.thumbnails && first.thumbnails.length ? first.thumbnails[first.thumbnails.length - 1].url : null), is_playlist: pl, playlist_count: pl ? (j.entries || []).length : null, video_formats: vFmts, audio_formats: aFmts };
    if (infoCache.size > 32) infoCache.clear();
    infoCache.set(ck, { t: Date.now(), data: out });
    emitFetchLog('TIMING', 'FETCH_COMPLETE', `Done in ${((Date.now() - t0) / 1000).toFixed(2)}s (${vFmts.length} video, ${aFmts.length} audio, max=${highestH}p, codecs=[${codecs}], clients=${clientsAttempted.join('->')}, jsRuntime=${engine.jsRuntime})`, t0);
    return out;
  }
  function download(b) {
    const url = validateUrl(b.url); const key = [url, b.mode, b.height, b.codec, b.format_id, b.container, b.audio_format, b.bitrate].join('|');
    const dup = tasks.find((t) => t.key === key && !TERMINAL.includes(t.status)); if (dup) return { task: view(dup), duplicate: true };
    if (tasks.filter((t) => !TERMINAL.includes(t.status)).length >= 30) throw E('You can have at most 30 unfinished downloads. Wait for some to finish or remove them.', 429);
    const t = { id: (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)).replace(/-/g, '').slice(0, 12), key, status: 'QUEUED', percent: 0, created_at: Date.now() / 1000, error: null, url, title: b.title, channel: b.channel, thumbnail: b.thumbnail, duration_h: b.duration ? eta(b.duration) : '', mode: b.mode, height: b.height ?? null, codec: b.codec || 'any', format_id: b.format_id || null, expected_bytes: b.expected_bytes || null, container: b.container || settings.container, audio_format: b.audio_format || settings.audio_format, bitrate: b.bitrate || settings.audio_bitrate, playlist: !!b.playlist };
    tasks.push(t); saveTasks(); emit({ type: 'task', task: view(t) }); setTimeout(pump, 0); return { task: view(t), duplicate: false };
  }
  function action(id, a) {
    const t = find(id);
    if (a === 'pause') {
      if (t.status === 'QUEUED') return set(t, { status: 'PAUSED' });
      if (!ACTIVE.includes(t.status)) throw E('Only queued or active tasks can be paused', 409);
      delete ctls[id];
      set(t, { status: 'PAUSED', speed: null, speed_h: null, eta: null, eta_h: null });
      if (plugin.pauseNativeTask) plugin.pauseNativeTask({ id }).catch(() => {});
      else plugin.cancel({ id }).catch(() => {});
    } else if (a === 'resume') {
      if (t.status !== 'PAUSED') throw E('Task is not paused', 409);
      set(t, { status: 'QUEUED', error: null });
      if (plugin.resumeNativeTask) {
        ctls[id] = { native: true };
        plugin.resumeNativeTask({ id }).catch(() => { delete ctls[id]; pump(); });
      } else {
        pump();
      }
    } else if (a === 'stop') {
      if (TERMINAL.includes(t.status)) throw E('Task already finished', 409);
      delete ctls[id];
      set(t, { status: 'STOPPED', speed: null, speed_h: null, eta: null, eta_h: null });
      if (plugin.cancelNativeTask) plugin.cancelNativeTask({ id }).catch(() => {});
      else plugin.cancel({ id }).catch(() => {});
    } else if (a === 'retry') {
      if (!['ERROR', 'STOPPED'].includes(t.status)) throw E('Only failed or stopped tasks can be retried', 409);
      set(t, { status: 'QUEUED', error: null, percent: 0 });
      pump();
    }
  }
  function drop(id) { const t = find(id); if (ACTIVE.includes(t.status) || ctls[id]) throw E('Stop the task before removing it', 409); tasks = tasks.filter((x) => x.id !== id); saveTasks(); emit({ type: 'removed', id }); }
  const CLEAR = { completed: ['COMPLETED'], stopped: ['STOPPED'], failed: ['ERROR'], all: TERMINAL };
  function clear(kind) { if (!CLEAR[kind]) throw E('kind must be completed, stopped, failed or all', 422); const gone = tasks.filter((t) => CLEAR[kind].includes(t.status) && !ctls[t.id]); tasks = tasks.filter((t) => !gone.includes(t)); saveTasks(); gone.forEach((t) => emit({ type: 'removed', id: t.id })); return { removed: gone.length }; }
  async function library(q) {
    const infos = history.length ? (await plugin.fileInfos({ paths: history.map((h) => h.filepath) })).infos : [];
    let items = history.map((h, i) => { const { filepath, ...rest } = h; return { ...rest, exists: !!infos[i].exists, size: infos[i].exists ? infos[i].size : h.size }; });
    const text = (q.get('q') || '').toLowerCase(), fmt = q.get('fmt'), mode = q.get('mode');
    if (text) items = items.filter((i) => (i.title || '').toLowerCase().includes(text) || (i.channel || '').toLowerCase().includes(text));
    if (fmt) items = items.filter((i) => i.format === fmt); if (mode) items = items.filter((i) => i.mode === mode);
    const by = { date: (a, b) => b.completed_at - a.completed_at, name: (a, b) => (a.title || '').toLowerCase().localeCompare((b.title || '').toLowerCase()), size: (a, b) => (b.size || 0) - (a.size || 0) }[q.get('sort') || 'date'];
    return { items: items.sort(by) };
  }
  const hist = (id) => { const h = history.find((x) => x.id === id); if (!h) throw E('File not found', 404); return h; };

  N.snapshot = () => tasks.map(view);
  N.init = async () => {
    const r = await plugin.init();
    let subdirInfo = { subdir: 'StreamVault', display: 'Downloads/StreamVault' };
    try { if (plugin.getDownloadSubdir) subdirInfo = await plugin.getDownloadSubdir(); } catch { }
    try {
      if (plugin.getWorkingClient) {
        const wc = await plugin.getWorkingClient();
        if (wc && wc.client) { engine.workingClient = wc.client; sv('working_client', wc.client); }
      }
    } catch { }
    engine = { ...engine, downloadDir: r.downloadDir, downloadSubdir: subdirInfo.subdir || 'StreamVault', downloadSubdirDisplay: subdirInfo.display || 'Downloads/StreamVault', cookies: !!r.cookies, accountEmail: r.accountEmail || '', cookiesPath: r.cookiesPath, ytdlp: r.ytdlpVersion || engine.ytdlp, jsRuntime: !!r.jsRuntime };
    try {
      if (plugin.getNativeTasks) {
        const res = await plugin.getNativeTasks();
        (res.tasks || []).forEach((nt) => onNativeUpdate(nt));
      }
    } catch { }
    pump();
    return r;
  };
  N.save = async (id) => { const h = hist(id); try { const r = await plugin.saveToDownloads({ path: h.filepath }); S.toast.show({ type: 'success', title: 'Saved to your phone', msg: r.location || 'Downloads/StreamVault' }); } catch (e) { S.toast.show({ type: 'error', title: 'Couldn’t save the file', msg: e.message }); } };
  N.open = async (id) => { const t = tasks.find((x) => x.id === id) || history.find((x) => x.id === id); if (!t || !t.filepath) throw E('File not found', 404); await plugin.openFile({ path: t.filepath }); };
  N.share = async (id) => { const t = tasks.find((x) => x.id === id) || history.find((x) => x.id === id); if (!t || !t.filepath) throw E('File not found', 404); await plugin.shareFile({ path: t.filepath, title: t.title || 'StreamVault Media' }); };
  N.openYouTubeApp = async () => { if (plugin.openYouTubeApp) return plugin.openYouTubeApp(); };
  N.openYouTubeCustomTab = async () => { if (plugin.openYouTubeCustomTab) return plugin.openYouTubeCustomTab(); };
  N.fileUrl = (id) => cap.convertFileSrc(hist(id).filepath);
  N.handle = async (method, full, body) => {
    const [p, qs] = full.split('?'); const q = new URLSearchParams(qs || ''); let m;
    if (method === 'GET' && p === '/api/config') return config();
    if (method === 'GET' && p === '/api/settings') return { ...settings };
    if (method === 'PUT' && p === '/api/settings') { Object.assign(settings, validate(body)); sv('settings', settings); pump(); return { ...settings }; }
    if (method === 'POST' && p === '/api/info') return info(body.url);
    if (method === 'POST' && p === '/api/download') return download(body);
    if (method === 'GET' && p === '/api/queue') return { tasks: N.snapshot() };
    if (method === 'POST' && (m = /^\/api\/task\/([\w-]+)\/(pause|resume|stop|retry)$/.exec(p))) { action(m[1], m[2]); return { ok: true }; }
    if (method === 'DELETE' && (m = /^\/api\/task\/([\w-]+)$/.exec(p))) { drop(m[1]); return { ok: true }; }
    if (method === 'POST' && p === '/api/queue/clear') return clear(body.kind);
    if (method === 'GET' && p === '/api/history') return { items: history.map(({ filepath, ...r }) => r) };
    if (method === 'DELETE' && (m = /^\/api\/history\/([\w-]+)$/.exec(p))) { history = history.filter((h) => h.id !== m[1]); sv('history', history); return { ok: true }; }
    if (method === 'GET' && p === '/api/library') return library(q);
    if (method === 'DELETE' && (m = /^\/api\/library\/([\w-]+)$/.exec(p))) { const h = hist(m[1]); try { await plugin.deleteFile({ path: h.filepath }); } catch { } history = history.filter((x) => x.id !== h.id); sv('history', history); return { ok: true }; }
    if (method === 'GET' && (m = /^\/api\/file-link\/([\w-]+)$/.exec(p))) return { url: N.fileUrl(m[1]) };
    if (method === 'GET' && p === '/api/themes') return { themes };
    if (method === 'POST' && p === '/api/themes') {
      if (JSON.stringify(body.vars).length > 8000 || !Object.entries(body.vars).every(([k, v]) => /^--[a-z0-9-]{1,40}$/.test(k) && ['string', 'number'].includes(typeof v) && String(v).length < 120)) throw E('Theme contains invalid variables', 422);
      const id = body.id && /^[a-z0-9-]{1,60}$/.test(body.id) ? body.id : 'custom-' + Math.random().toString(36).slice(2, 10); themes = themes.filter((t) => t.id !== id).concat([{ id, name: String(body.name).slice(0, 60), vars: body.vars }]); sv('themes', themes); return { id };
    }
    if (method === 'DELETE' && (m = /^\/api\/themes\/([\w-]+)$/.exec(p))) { themes = themes.filter((t) => t.id !== m[1]); sv('themes', themes); return { ok: true }; }
    if (method === 'POST' && p === '/api/cookies/upload') {
      const text = body.get('file') ? await body.get('file').text() : ''; const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
      if (text.length > 1e6 || !lines.length || !lines.slice(0, 20).every((l) => (l.match(/\t/g) || []).length >= 6)) throw E('Not a Netscape-format cookies.txt (tab-separated, 7 columns)', 422);
      const r = await plugin.saveCookies({ text }); engine.cookies = true; engine.cookiesPath = r.path; return { entries: lines.length };
    }
    if (method === 'DELETE' && p === '/api/cookies') { await plugin.deleteCookies(); engine.cookies = false; engine.accountEmail = ''; return { ok: true }; }
    if (method === 'POST' && p === '/api/cookies/youtube-login') {
      const r = await plugin.loginYouTube();
      engine.cookies = !!r.cookies;
      engine.accountEmail = r.accountEmail || '';
      if (r.path) engine.cookiesPath = r.path;
      return { cookies: engine.cookies, account_email: engine.accountEmail };
    }
    if (method === 'POST' && p === '/api/ytdlp/update') {
      const r = await plugin.updateYtdlp();
      if (r.version) engine.ytdlp = r.version;
      return { message: r.updated ? `yt-dlp updated to ${r.version || 'latest build'}.` : `yt-dlp is up to date (${r.version || engine.ytdlp}).`, status: r.status, version: r.version || engine.ytdlp };
    }
    if (method === 'GET' && p === '/api/storage/status') return plugin.getStorageStatus ? plugin.getStorageStatus() : { mode: 'mediastore', subdir: engine.downloadSubdir, display: engine.downloadSubdirDisplay, accessible: true };
    if (method === 'POST' && p === '/api/storage/pick') {
      const res = plugin.pickDownloadFolder ? await plugin.pickDownloadFolder() : { cancelled: true };
      if (!res.cancelled && res.display) engine.downloadSubdirDisplay = res.display;
      return res;
    }
    if (method === 'POST' && p === '/api/storage/test') return plugin.testStorageAccess ? plugin.testStorageAccess() : { ok: true, message: 'Writable' };
    if (method === 'GET' && p === '/api/storage/subdir') return plugin.getDownloadSubdir ? plugin.getDownloadSubdir() : { subdir: engine.downloadSubdir, display: engine.downloadSubdirDisplay };
    if (method === 'PUT' && p === '/api/storage/subdir') {
      const sub = String(body && body.subdir || '').trim();
      const res = plugin.setDownloadSubdir ? await plugin.setDownloadSubdir({ subdir: sub }) : { subdir: sub || 'StreamVault', display: 'Downloads/' + (sub || 'StreamVault') };
      engine.downloadSubdir = res.subdir || 'StreamVault';
      engine.downloadSubdirDisplay = res.display || ('Downloads/' + engine.downloadSubdir);
      return res;
    }
    if (method === 'POST' && p === '/api/cookies/paste') {
      const text = String(body && body.text || '');
      const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
      if (text.length > 1e6 || !lines.length || !lines.slice(0, 20).every((l) => (l.match(/\t/g) || []).length >= 6)) throw E('Not a Netscape-format cookies.txt (tab-separated, 7 columns)', 422);
      const r = await plugin.saveCookies({ text }); engine.cookies = true; engine.cookiesPath = r.path; return { entries: lines.length };
    }
    if (method === 'GET' && p === '/api/devlogs') {
      const nat = plugin.getDevLogs ? await plugin.getDevLogs() : { logs: [] };
      const combined = [...(nat.logs || []), ...fetchLogs].sort((a, b) => (a.ts || 0) - (b.ts || 0));
      return { logs: combined };
    }
    if (method === 'DELETE' && p === '/api/devlogs') {
      fetchLogs = []; sv('fetch_logs', []);
      if (plugin.clearDevLogs) await plugin.clearDevLogs();
      return { ok: true };
    }
    if (method === 'POST' && p === '/api/devlogs/save') return plugin.saveDevLogsToDownloads ? plugin.saveDevLogsToDownloads() : { location: 'Downloads/StreamVault' };
    if (method === 'GET' && p === '/api/ytdlp/version') return { installed: engine.ytdlp, latest: null, error: 'yt-dlp is bundled and can be updated via Update yt-dlp (Nightly).' };
    throw E('Not available in the app', 404);
  };
})(window.Studio);
