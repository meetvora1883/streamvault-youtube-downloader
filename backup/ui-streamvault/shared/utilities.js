window.Studio = window.Studio || {};
(function (S) {
  const ICONS = {
    home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10', video: 'M3 6h12a2 2 0 012 2v8a2 2 0 01-2 2H3zM17 10l4-3v10l-4-3', audio: 'M9 18V5l12-2v13M9 18a3 3 0 11-6 0 3 3 0 016 0zM21 16a3 3 0 11-6 0 3 3 0 016 0z',
    queue: 'M4 6h16M4 12h16M4 18h10', history: 'M3 12a9 9 0 109-9 9 9 0 00-7 3.4L3 8M3 3v5h5M12 7v5l3 2', library: 'M4 4h6v16H4zM14 4h6v16h-6z', settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2-1-2-4-2 1a7 7 0 00-2-1l-.5-2h-5L9 7a7 7 0 00-2 1L5 7 3 11l2 1a7 7 0 000 2l-2 1 2 4 2-1a7 7 0 002 1l.5 2h5l.5-2a7 7 0 002-1l2 1 2-4-2-1a7 7 0 000-2z',
    theme: 'M12 3a9 9 0 100 18c1.5 0 2-1 1.5-2s0-2 1.5-2h2a3 3 0 003-3c0-6-4-11-8-11zM7.5 11h.01M10 7.5h.01M14.5 7.5h.01', info: 'M12 8h.01M11 12h1v5h1M12 21a9 9 0 100-18 9 9 0 000 18z',
    download: 'M12 3v12m0 0l-4-4m4 4l4-4M4 21h16', pause: 'M8 5v14M16 5v14', play: 'M7 4l13 8-13 8z', stop: 'M6 6h12v12H6z', trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
    retry: 'M20 11a8 8 0 10-2 6M20 4v7h-7', check: 'M5 12l5 5L20 7', x: 'M6 6l12 12M18 6L6 18', chevron: 'M6 9l6 6 6-6', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5', folder: 'M3 6a2 2 0 012-2h4l2 2h8a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2z',
    copy: 'M9 9h11v11H9zM5 15V5h10', paste: 'M9 4h6v3H9zM7 5H5v16h14V5h-2', warn: 'M12 3l10 18H2zM12 10v5M12 18h.01', wifi: 'M2 9a15 15 0 0120 0M5 13a10 10 0 0114 0M8.5 16.5a5 5 0 017 0M12 20h.01',
    panel: 'M3 4h18v16H3zM15 4v16', menu: 'M4 6h16M4 12h16M4 18h16', min: 'M5 12h14', max: 'M5 5h14v14H5z', save: 'M12 3v12m0 0l-4-4m4 4l4-4M5 21h14', external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', share: 'M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8M16 6l-4-4-4 4M12 2v13'
  };
  S.icon = (n, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n] || ''}"/></svg>`;
  S.$ = (s, r = document) => r.querySelector(s);
  S.$$ = (s, r = document) => [...r.querySelectorAll(s)];
  S.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  S.h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  S.fmtBytes = (n) => { if (n == null) return '—'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; n = +n; while (n >= 1024 && i < 4) { n /= 1024; i++; } return (i === 0 ? n.toFixed(0) : i >= 3 ? n.toFixed(2) : n.toFixed(1)) + ' ' + u[i]; };
  S.fmtDur = (s) => { if (s == null) return '—'; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  S.fmtDate = (t) => t ? new Date(t * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  S.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  S.lead = (fn, ms) => { let last = 0; return (...a) => { const n = Date.now(); if (n - last < ms) return; last = n; return fn(...a); }; };
  S.store = {
    get(k, d) { try { const v = localStorage.getItem('studio.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('studio.' + k, JSON.stringify(v)); } catch { } }
  };
  S.env = { electron: !!window.studioNative, capacitor: !!window.Capacitor, get browser() { return !this.electron && !this.capacitor; } };
  S.copy = async (text) => { try { await navigator.clipboard.writeText(text); } catch { const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); } S.toast.show({ type: 'success', title: 'Copied', msg: 'Copied to clipboard' }); };
})(window.Studio);
