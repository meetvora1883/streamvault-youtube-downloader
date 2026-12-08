/* StreamVault Mobile & Capacitor Native UX Bridge */
(function (S) {
  const cap = window.Capacitor;
  const plugins = (cap && cap.Plugins) || {};
  const SVNotif = plugins.StreamVaultNotification;
  const CapApp = plugins.App;
  const CapClip = plugins.Clipboard;
  const CapHaptics = plugins.Haptics;
  const CapNet = plugins.Network;
  const isNative = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
  const isMobileViewport = () => window.matchMedia('(max-width: 599.98px)').matches;

  const PREF_KEY = 'sv_mobile_prefs';
  const defaultPrefs = {
    privacyMode: false,
    wifiOnly: false,
    autoFetch: true,
    notifEnabled: true,
    notifStyle: 'rich',
    defaultQuality: 'max',
    mutedTasks: {},
  };
  const prefs = { ...defaultPrefs, ...S.store.get(PREF_KEY, {}) };
  if (prefs.notificationsEnabled !== undefined && S.store.get(PREF_KEY, {}).notifEnabled === undefined) {
    prefs.notifEnabled = prefs.notificationsEnabled !== false;
  }
  const savePrefs = (patch) => {
    if (patch && patch.notificationsEnabled !== undefined && patch.notifEnabled === undefined) {
      patch = { ...patch, notifEnabled: !!patch.notificationsEnabled };
    }
    Object.assign(prefs, patch || {});
    S.store.set(PREF_KEY, prefs);
    if (SVNotif && SVNotif.setPreferences) {
      SVNotif.setPreferences({
        privacyMode: !!prefs.privacyMode,
        wifiOnly: !!prefs.wifiOnly,
        notificationsEnabled: prefs.notifEnabled !== false,
        notifEnabled: prefs.notifEnabled !== false,
        notifStyle: prefs.notifStyle || 'rich',
      }).catch(() => {});
    }
    return prefs;
  };

  function haptic(style = 'LIGHT') {
    if (!CapHaptics) return;
    try {
      if (style === 'SUCCESS' || style === 'WARNING' || style === 'ERROR') {
        CapHaptics.notification({ type: style }).catch(() => {});
      } else {
        CapHaptics.impact({ style }).catch(() => {});
      }
    } catch {}
  }

  /* ---------- Top Bar Connection Status Pill ---------- */
  function ensureTopBar() {
    const existing = document.getElementById('sv-topbar');
    if (!isMobileViewport() && !isNative) {
      if (existing) existing.remove();
      document.body.classList.remove('has-sv-topbar');
      return;
    }
    if (existing) return;
    const bar = document.createElement('header');
    bar.id = 'sv-topbar';
    bar.innerHTML = `
      <div class="sv-tb-brand"><span class="logo-mark"></span><b>StreamVault</b></div>
      <div style="display:flex;align-items:center;gap:6px">
        <button type="button" id="sv-devlog-pill" class="sv-conn-pill" style="display:${S.store.get('sv_dev_mode', false) ? 'inline-flex' : 'none'};padding:4px 9px;font-size:11px" title="Developer Logs" aria-label="Developer Logs">&gt;_ Logs</button>
        <button type="button" id="sv-conn-pill" class="sv-conn-pill" aria-label="Connection status">
          <span class="dot"></span><span class="sv-conn-txt">Checking…</span>
        </button>
      </div>`;
    document.body.prepend(bar);
    document.body.classList.add('has-sv-topbar');

    document.getElementById('sv-devlog-pill').onclick = () => {
      haptic('LIGHT');
      S.store.set('sv_settings_sec', 'Developer Logs');
      location.hash = 'settings';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    };
    document.getElementById('sv-conn-pill').onclick = async () => {
      haptic('LIGHT');
      await pingAndUpdatePill(true);
    };
    pingAndUpdatePill(false);
  }

  async function pingAndUpdatePill(showToast) {
    const pill = document.getElementById('sv-conn-pill');
    if (!pill) return;
    const dot = pill.querySelector('.dot');
    const txt = pill.querySelector('.sv-conn-txt');
    if (S.native && S.native.active) {
      let online = navigator.onLine;
      if (CapNet && CapNet.getStatus) {
        try {
          const st = await CapNet.getStatus();
          online = st.connected;
        } catch {}
      }
      dot.className = 'dot ' + (online ? 'on' : 'off');
      txt.textContent = online ? 'On-Device • Ready' : 'Offline';
      if (showToast) {
        S.toast.show({
          type: online ? 'success' : 'warning',
          title: 'StreamVault Engine',
          msg: online ? 'On-device yt-dlp + FFmpeg engine ready.' : 'No internet connection detected.',
        });
      }
      return;
    }

    const t0 = performance.now();
    try {
      await S.api.get('/api/health');
      const ms = Math.round(performance.now() - t0);
      dot.className = 'dot on';
      txt.textContent = `Connected · ${ms}ms`;
      if (showToast) S.toast.show({ type: 'success', title: 'Server Connected', msg: `Latency: ${ms} ms` });
    } catch {
      dot.className = 'dot off';
      txt.textContent = 'Offline — Tap to Retry';
      if (showToast) S.toast.show({ type: 'error', title: 'Server Offline', msg: 'Check your connection or server IP.' });
    }
  }

  /* ---------- Persistent Battery Optimization Manager ---------- */
  const BAT_DISMISS_KEY = 'sv_bat_dismissed';
  const batteryState = {
    status: 'unknown', // 'enabled' (optimization active), 'dismissed', 'disabled' (ignoring optimizations)
    ignoring: true,
    isPowerSaveMode: false,
    manufacturer: '',
    model: '',
    sdk: 0,
    checkedAt: 0,
  };

  function getOrCreateBatteryHost() {
    let host = document.getElementById('sv-bat-host');
    if (host) return host;
    host = document.createElement('div');
    host.id = 'sv-bat-host';
    host.className = 'sv-bat-host';
    const appEl = document.getElementById('app');
    if (appEl && appEl.parentNode) appEl.parentNode.insertBefore(host, appEl);
    else document.body.prepend(host);
    return host;
  }

  function renderBatteryBanner() {
    const existing = document.getElementById('sv-bat-banner');
    const shouldShow = batteryState.status === 'enabled' && !document.body.classList.contains('sv-booting');
    if (!shouldShow) {
      if (existing) existing.remove();
      document.body.classList.remove('has-sv-bat-banner');
      return;
    }
    const host = getOrCreateBatteryHost();
    if (existing && existing.parentNode === host) {
      document.body.classList.add('has-sv-bat-banner');
      return;
    }
    if (existing) existing.remove();
    const b = document.createElement('div');
    b.id = 'sv-bat-banner';
    b.className = 'sv-bat-banner';
    b.setAttribute('role', 'status');
    b.innerHTML = `
      <div class="sv-bat-msg">
        <b>Background downloads may pause</b>
        <span>Disable battery optimization so Android is less likely to throttle downloads when the screen is off.</span>
      </div>
      <div class="sv-bat-acts">
        <button type="button" class="btn sm primary" id="sv-bat-allow">Allow</button>
        <button type="button" class="btn sm ghost" id="sv-bat-hide">Dismiss</button>
      </div>`;
    host.appendChild(b);
    document.body.classList.add('has-sv-bat-banner');
    document.getElementById('sv-bat-allow').onclick = () => {
      haptic('LIGHT');
      if (SVNotif && SVNotif.openBatteryOptimizationSettings) {
        SVNotif.openBatteryOptimizationSettings().catch(() => {});
      }
    };
    document.getElementById('sv-bat-hide').onclick = () => {
      haptic('LIGHT');
      S.store.set(BAT_DISMISS_KEY, true);
      batteryState.status = 'dismissed';
      renderBatteryBanner();
      document.dispatchEvent(new CustomEvent('sv-bat-changed', { detail: { ...batteryState } }));
    };
  }

  async function refreshBatteryOptimization() {
    if (!SVNotif || !SVNotif.checkBatteryOptimization) return { ...batteryState };
    try {
      const res = await SVNotif.checkBatteryOptimization();
      const ignoring = !!(res && res.ignoring);
      batteryState.ignoring = ignoring;
      batteryState.isPowerSaveMode = !!(res && res.isPowerSaveMode);
      batteryState.manufacturer = (res && res.manufacturer) || '';
      batteryState.model = (res && res.model) || '';
      batteryState.sdk = (res && res.sdk) || 0;
      batteryState.checkedAt = Date.now();
      if (ignoring) {
        batteryState.status = 'disabled';
      } else if (S.store.get(BAT_DISMISS_KEY, false)) {
        batteryState.status = 'dismissed';
      } else {
        batteryState.status = 'enabled';
      }
      renderBatteryBanner();
      document.dispatchEvent(new CustomEvent('sv-bat-changed', { detail: { ...batteryState } }));
    } catch {}
    return { ...batteryState };
  }

  function initBatteryLifecycle() {
    refreshBatteryOptimization();
    const CapApp = window.Capacitor?.Plugins?.App;
    if (CapApp && CapApp.addListener) {
      CapApp.addListener('appStateChange', (state) => {
        if (state && state.isActive) refreshBatteryOptimization();
      });
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshBatteryOptimization();
    });
    document.addEventListener('sv-boot-state', () => renderBatteryBanner());
  }

  /* ---------- Floating Clipboard YouTube Link Pill ---------- */
  let lastClipUrl = '';
  async function checkClipboardForLink() {
    let text = '';
    try {
      if (CapClip && CapClip.read) {
        const r = await CapClip.read();
        text = (r && r.value) || '';
      } else if (navigator.clipboard && navigator.clipboard.readText) {
        text = await navigator.clipboard.readText();
      }
    } catch {
      return;
    }
    text = (text || '').trim();
    if (!text || text === lastClipUrl) return;
    if (!/^https?:\/\/(www\.)?(youtube\.com|youtu\.be|music\.youtube\.com|vimeo\.com|tiktok\.com|instagram\.com|x\.com|twitter\.com)\//i.test(text)) {
      return;
    }
    lastClipUrl = text;
    showClipboardPill(text);
  }

  function showClipboardPill(url) {
    const old = document.getElementById('sv-clip-pill');
    if (old) old.remove();
    const pill = document.createElement('button');
    pill.id = 'sv-clip-pill';
    pill.type = 'button';
    pill.className = 'sv-clip-pill';
    pill.innerHTML = `<span>YouTube / Media link detected — <b>Tap to Fetch</b></span>`;
    pill.onclick = () => {
      haptic('MEDIUM');
      pill.remove();
      applyIncomingUrl(url, true);
    };
    document.body.appendChild(pill);
    setTimeout(() => pill.remove(), 12000);
  }

  function applyIncomingUrl(url, autoFetch) {
    if (!url) return;
    const match = url.match(/https?:\/\/[^\s]+/);
    let clean = match ? match[0] : url;
    try {
      const parsed = new URL(clean);
      if (/youtube\.com|youtu\.be/i.test(parsed.hostname)) {
        parsed.searchParams.delete('si');
        parsed.searchParams.delete('feature');
        parsed.searchParams.delete('pp');
      }
      clean = parsed.toString();
    } catch {}
    if (S.app) {
      S.app.url = clean;
      S.app.info = null;
      S.app.autoFetch = !!(autoFetch && prefs.autoFetch);
    }
    if (location.hash !== '#video') {
      location.hash = 'video';
      return;
    }
    setTimeout(() => {
      const input = document.querySelector('#u, input[type="url"]');
      if (input) {
        input.value = clean;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (autoFetch && prefs.autoFetch) {
          const fetchBtn = document.querySelector('#fetch');
          if (fetchBtn) fetchBtn.click();
        }
      }
    }, 120);
  }

  /* ---------- Native Notification Sync ---------- */
  function taskQualityBadge(t) {
    if (t.mode === 'audio') return `MP3 ${t.bitrate || '320'}k`;
    if (t.height >= 2160) return '4K';
    if (t.height >= 1440) return '2K';
    if (t.height) return `${t.height}p`;
    return (t.container || 'MP4').toUpperCase();
  }

  const lastNotifSig = {};
  function syncTaskNotification(t) {
    if (S.native && S.native.active) return;
    if (!SVNotif || !SVNotif.updateTaskNotification || !t || !t.id) return;
    const sig = [t.status, Math.round(t.percent || 0), t.downloaded || 0, t.filepath || ''].join('|');
    if (lastNotifSig[t.id] === sig) return;
    lastNotifSig[t.id] = sig;
    SVNotif.updateTaskNotification({
      id: t.id,
      title: t.title || t.url || 'StreamVault Download',
      status: t.status,
      quality: taskQualityBadge(t),
      percent: t.percent || 0,
      downloaded: t.downloaded || 0,
      total: t.total || 0,
      speed: t.speed || 0,
      eta: t.eta != null ? t.eta : -1,
      duration_h: t.duration_h || '',
      thumbnail: t.thumbnail || '',
      filepath: t.filepath || '',
      muted: !!(prefs.mutedTasks && prefs.mutedTasks[t.id]),
      error: t.error || '',
    }).catch(() => {});
  }

  document.addEventListener('taskstatus', (e) => {
    const t = e.detail;
    syncTaskNotification(t);
    if (t && t.status === 'COMPLETED') haptic('SUCCESS');
    if (t && t.status === 'ERROR') haptic('ERROR');
  });

  if (S.ws && S.ws.on) {
    S.ws.on('task', (m) => {
      if (m && m.task) syncTaskNotification(m.task);
    });
  }

  /* ---------- Pull-to-Refresh & Swipe Gestures ---------- */
  function setupGestures() {
    const main = document.getElementById('main');
    if (!main) return;
    let startY = 0, pulling = false;
    main.addEventListener('touchstart', (e) => {
      if (main.scrollTop <= 0 && e.touches.length === 1) {
        startY = e.touches[0].clientY;
        pulling = true;
      }
    }, { passive: true });
    main.addEventListener('touchend', (e) => {
      if (!pulling) return;
      pulling = false;
      const dy = (e.changedTouches[0]?.clientY || 0) - startY;
      if (dy > 90 && ['#queue', '#history', '#library'].includes(location.hash)) {
        haptic('LIGHT');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        S.toast.show({ type: 'info', title: 'Refreshed', msg: 'Queue & library updated' });
      }
    }, { passive: true });

    // Swipe left (Stop/Remove) / right (Pause/Resume) on task cards
    let tx = 0, ty = 0, swipedEl = null;
    document.addEventListener('touchstart', (e) => {
      const card = e.target.closest('.task');
      if (!card || e.touches.length !== 1) return;
      tx = e.touches[0].clientX;
      ty = e.touches[0].clientY;
      swipedEl = card;
    }, { passive: true });

    document.addEventListener('touchend', async (e) => {
      if (!swipedEl) return;
      const card = swipedEl;
      swipedEl = null;
      const dx = (e.changedTouches[0]?.clientX || 0) - tx;
      const dy = Math.abs((e.changedTouches[0]?.clientY || 0) - ty);
      if (dy > 45 || Math.abs(dx) < 85) return;
      const id = card.dataset.id;
      const t = S.app && S.app.tasks && S.app.tasks.get(id);
      if (!t) return;
      haptic('MEDIUM');
      try {
        if (dx < -85) {
          // Swipe left -> Stop if active, else Remove
          if (['DOWNLOADING', 'QUEUED', 'FETCHING INFO', 'MERGING', 'PAUSED'].includes(t.status)) {
            await S.api.post(`/api/task/${id}/stop`);
          } else {
            await S.api.del(`/api/task/${id}`);
          }
        } else if (dx > 85) {
          // Swipe right -> Pause or Resume
          if (t.status === 'PAUSED') await S.api.post(`/api/task/${id}/resume`);
          else if (['DOWNLOADING', 'QUEUED'].includes(t.status)) await S.api.post(`/api/task/${id}/pause`);
        }
      } catch {}
    }, { passive: true });
  }

  /* ---------- Hardware Back Button ---------- */
  let lastBack = 0;
  if (CapApp && CapApp.addListener) {
    CapApp.addListener('backButton', ({ canGoBack }) => {
      const hash = (location.hash || '#home').slice(1);
      if (hash && hash !== 'home') {
        location.hash = 'home';
        return;
      }
      const now = Date.now();
      if (now - lastBack < 2000) {
        CapApp.exitApp();
      } else {
        lastBack = now;
        S.toast.show({ type: 'info', title: 'StreamVault', msg: 'Press back again to exit' });
      }
    });

    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        checkClipboardForLink();
        pingAndUpdatePill(false);
      }
    });
  }

  /* ---------- Network Switching & Wi-Fi Only Mode ---------- */
  if (CapNet && CapNet.addListener) {
    CapNet.addListener('networkStatusChange', async (status) => {
      pingAndUpdatePill(false);
      if (status.connected) {
        if (prefs.wifiOnly && status.connectionType !== 'wifi') {
          S.toast.show({ type: 'warning', title: 'Wi-Fi Only Mode', msg: 'On cellular data. Active downloads paused.' });
          for (const t of (S.app?.tasks?.values() || [])) {
            if (t.status === 'DOWNLOADING' || t.status === 'QUEUED') {
              S.api.post(`/api/task/${t.id}/pause`).catch(() => {});
            }
          }
        } else if (S.ws && S.ws.reconnect) {
          S.ws.reconnect();
        }
      }
    });
  }

  /* ---------- Native Listeners (Actions, Tile, Share Intent, Shortcuts, Schedule) ---------- */
  if (SVNotif && SVNotif.addListener) {
    SVNotif.addListener('notificationAction', async ({ id, action }) => {
      if (!id || !action) return;
      try {
        await S.api.post(`/api/task/${id}/${action}`);
      } catch {}
    });

    SVNotif.addListener('tileAction', async ({ action }) => {
      if (!S.app || !S.app.tasks) return;
      for (const t of S.app.tasks.values()) {
        if (action === 'pause_all' && (t.status === 'DOWNLOADING' || t.status === 'QUEUED')) {
          S.api.post(`/api/task/${t.id}/pause`).catch(() => {});
        } else if (action === 'resume_all' && t.status === 'PAUSED') {
          S.api.post(`/api/task/${t.id}/resume`).catch(() => {});
        }
      }
    });

    SVNotif.addListener('networkRestored', () => {
      for (const t of (S.app?.tasks?.values() || [])) {
        if (t.status === 'PAUSED' || t.status === 'ERROR') {
          S.api.post(`/api/task/${t.id}/${t.status === 'PAUSED' ? 'resume' : 'retry'}`).catch(() => {});
        }
      }
    });

    SVNotif.addListener('sharedUrl', ({ url }) => applyIncomingUrl(url, true));
    SVNotif.addListener('shortcutRoute', ({ route }) => { if (route) location.hash = route; });
    SVNotif.addListener('scheduledReady', async (payload) => {
      if (payload && payload.url) {
        try { await S.api.post('/api/download', payload); } catch {}
      }
    });
  }

  /* ---------- Boot ---------- */
  async function initMobileBridge() {
    ensureTopBar();
    window.addEventListener('resize', S.debounce(ensureTopBar, 120));
    setupGestures();
    savePrefs({});

    if (SVNotif && SVNotif.addListener) {
      SVNotif.addListener('nativeTaskUpdate', (snap) => {
        if (S.native && S.native.onNativeUpdate) S.native.onNativeUpdate(snap);
      });
      SVNotif.addListener('devLog', (entry) => {
        document.dispatchEvent(new CustomEvent('sv-devlog', { detail: entry }));
      });
    }
    if (SVNotif && SVNotif.requestNotificationPermission) {
      SVNotif.requestNotificationPermission().catch(() => {});
    }
    initBatteryLifecycle();

    if (SVNotif && SVNotif.getPendingLaunchData) {
      try {
        const launch = await SVNotif.getPendingLaunchData();
        if (launch.route) location.hash = launch.route;
        if (launch.sharedUrl) applyIncomingUrl(launch.sharedUrl, true);
        if (Array.isArray(launch.scheduled)) {
          for (const item of launch.scheduled) {
            if (item && item.url) S.api.post('/api/download', item).catch(() => {});
          }
        }
      } catch {}
    }
    setTimeout(checkClipboardForLink, 800);
  }

  S.mobile = {
    get prefs() { return prefs; },
    getPrefs() { return { ...prefs }; },
    savePrefs,
    haptic,
    battery: {
      refresh: refreshBatteryOptimization,
      getState: () => ({ ...batteryState }),
      openSettings: () => (SVNotif && SVNotif.openBatteryOptimizationSettings ? SVNotif.openBatteryOptimizationSettings() : Promise.resolve()),
      resetDismissed: () => {
        S.store.set(BAT_DISMISS_KEY, false);
        return refreshBatteryOptimization();
      },
    },
    refreshDevLogPill() {
      const btn = document.getElementById('sv-devlog-pill');
      if (btn) btn.style.display = S.store.get('sv_dev_mode', false) ? 'inline-flex' : 'none';
    },
    toggleMuteTask(id) {
      const muted = { ...(prefs.mutedTasks || {}) };
      muted[id] = !muted[id];
      savePrefs({ mutedTasks: muted });
      return muted[id];
    },
    async scheduleDownload(body, delayMinutes) {
      if (!SVNotif || !SVNotif.scheduleDownload) {
        S.toast.show({ type: 'warning', title: 'Android Only', msg: 'Scheduled downloads require the StreamVault Android app.' });
        return;
      }
      const id = 'sched-' + Date.now();
      await SVNotif.scheduleDownload({ ...body, id, delayMs: Math.max(1, delayMinutes) * 60 * 1000 });
      S.toast.show({ type: 'success', title: 'Download Scheduled', msg: `Starts in ${delayMinutes} min` });
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMobileBridge);
  } else {
    initMobileBridge();
  }
})(window.Studio = window.Studio || {});
