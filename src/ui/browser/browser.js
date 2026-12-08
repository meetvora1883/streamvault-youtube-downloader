/* Hosted-server file delivery. All processing happens on the server; the phone only receives the finished file.
   Saving uses a short-lived signed link and a normal navigation (works in Android Chrome and iOS Safari). */
(function (S) {
  const env = S.env.electron ? 'native' : S.env.capacitor ? 'app' : 'browser';
  document.addEventListener('DOMContentLoaded', () => { document.body.classList.add('env-' + env); if (S.env.electron) document.body.classList.add('has-titlebar'); });
  const STATE_KEY = 'sv_storage_states';
  const persistedStates = S.store ? S.store.get(STATE_KEY, {}) : {};
  const completedNotified = new Set();
  const activeTransfers = new Set();

  function savePersistedStates() {
    if (!S.store) return;
    const entries = Object.entries(persistedStates).slice(-500);
    S.store.set(STATE_KEY, Object.fromEntries(entries));
  }

  S.storage = {
    STATES: {
      DOWNLOADING: 'DOWNLOADING',
      PROCESSING: 'PROCESSING',
      AVAILABLE: 'AVAILABLE',
      TRANSFER_PENDING: 'TRANSFER_PENDING',
      TRANSFERRING: 'TRANSFERRING',
      SAVED: 'SAVED',
      FAILED: 'FAILED',
      MISSING: 'MISSING',
    },
    getState(t, cfg = {}) {
      if (!t) return 'FAILED';
      if (t.exists === false) return 'MISSING';
      if (['QUEUED', 'FETCHING INFO', 'DOWNLOADING', 'PAUSED'].includes(t.status)) return 'DOWNLOADING';
      if (['MERGING', 'EMBEDDING METADATA'].includes(t.status)) return 'PROCESSING';
      if (['ERROR', 'STOPPED'].includes(t.status)) return 'FAILED';
      if (t.storage_state && this.STATES[t.storage_state]) return t.storage_state;
      if (persistedStates[t.id] && this.STATES[persistedStates[t.id]]) return persistedStates[t.id];
      if (t.status === 'COMPLETED' || t.completed_at) {
        if (cfg.native || cfg.local || S.env.electron) return 'SAVED';
        return 'AVAILABLE';
      }
      return 'AVAILABLE';
    },
    setState(id, state) {
      if (!id || !this.STATES[state]) return;
      persistedStates[id] = state;
      savePersistedStates();
    },
    markCompletedNotified(id) {
      if (!id || completedNotified.has(id)) return false;
      completedNotified.add(id);
      return true;
    },
    isTransferring(id) {
      return activeTransfers.has(id);
    },
    async promptDuplicateFile({ filename, location, onOpen, onReplace, onNewCopy }) {
      return new Promise((resolve) => {
        S.modal.open({
          title: 'File already exists',
          body: `<div class="list" style="gap:10px"><div><b>${S.esc(filename || 'Download')}</b></div><div class="dim">This file already exists in <span class="tnum">${S.esc(location || 'Downloads/StreamVault')}</span>.</div></div>`,
          actions: [
            { label: 'Cancel', variant: 'ghost', value: 'cancel' },
            ...(onOpen ? [{ label: 'Open Existing', variant: 'secondary', value: 'open' }] : []),
            ...(onNewCopy ? [{ label: 'Save as New Copy', variant: 'secondary', value: 'new_copy' }] : []),
            ...(onReplace ? [{ label: 'Replace Existing', variant: 'danger', value: 'replace' }] : []),
          ],
        }).then(async (choice) => {
          if (choice === 'open' && onOpen) await onOpen();
          else if (choice === 'new_copy' && onNewCopy) await onNewCopy();
          else if (choice === 'replace' && onReplace) {
            const ok = await S.modal.confirm({
              title: 'Replace existing file?',
              msg: `“${filename}” in ${location} will be overwritten.`,
              confirmLabel: 'Replace',
              danger: true,
            });
            if (ok) await onReplace();
          }
          resolve(choice);
        });
      });
    },
  };

  S.browserStudio = {
    noteHTML(cfg = {}) {
      if (cfg.native) return '';
      if (cfg.local) return '';
      const h = cfg.retention_hours; const keep = h ? ` Files are kept for ${h >= 24 && h % 24 === 0 ? h / 24 + ' day' + (h > 24 ? 's' : '') : h + ' hours'}, so save them soon.` : '';
      return `<div class="banner">${S.icon('info')}<div><b>Processed on the server</b><div class="dim">When a download finishes, tap <b>Save to device</b> to get the file on your phone.${keep}</div></div></div>`;
    },
    async saveCopy(id) {
      if (S.native && S.native.active) return S.native.save(id);
      if (activeTransfers.has(id)) return;
      activeTransfers.add(id);
      S.storage.setState(id, 'TRANSFER_PENDING');
      try {
        const url = await S.api.fileLink(id, false);
        S.storage.setState(id, 'TRANSFERRING');
        S.toast.show({ type: 'info', title: 'Saving to your device', msg: 'Your browser will show the download.' });
        location.assign(url);
      } catch (e) {
        S.storage.setState(id, 'FAILED');
        S.toast.show({ type: 'error', title: 'Couldn’t save the file', msg: e.message });
      } finally {
        setTimeout(() => activeTransfers.delete(id), 1500);
      }
    },
    async preview(item) {
      try {
        const url = await S.api.fileLink(item.id, true); const audio = item.mode === 'audio' || ['mp3', 'm4a'].includes(item.format);
        const media = audio ? `<audio controls preload="metadata" src="${url}" style="width:100%"></audio>` : `<video controls playsinline preload="metadata" src="${url}" style="width:100%;max-height:60vh;border-radius:12px;background:#000"></video>`;
        S.modal.open({ title: item.title || 'Preview', body: media, actions: [{ label: 'Close', variant: 'primary', value: true }], onMount: (b) => { const m = b.querySelector('video,audio'); b.parentElement.querySelector('[data-x]').addEventListener('click', () => m.pause()); } });
      } catch (e) { S.toast.show({ type: 'error', title: 'Can’t preview this file', msg: e.message }); }
    }
  };
})(window.Studio);
