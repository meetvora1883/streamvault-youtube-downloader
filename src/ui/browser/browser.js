/* Hosted-server file delivery. All processing happens on the server; the phone only receives the finished file.
   Saving uses a short-lived signed link and a normal navigation (works in Android Chrome and iOS Safari). */
(function (S) {
  const env = S.env.electron ? 'native' : S.env.capacitor ? 'app' : 'browser';
  document.addEventListener('DOMContentLoaded', () => { document.body.classList.add('env-' + env); if (S.env.electron) document.body.classList.add('has-titlebar'); });
  S.browserStudio = {
    noteHTML(cfg = {}) {
      if (cfg.native) return `<div class="banner">${S.icon('info')}<div><b>Everything runs on this phone</b><div class="dim">Downloads save automatically to <b>Downloads/StreamVault</b> and appear in your Gallery &amp; Music apps.</div></div></div>`;
      if (cfg.local) return `<div class="banner">${S.icon('info')}<div><b>Saved on this computer</b><div class="dim">Folder: <span class="tnum">${S.esc(cfg.download_dir || '…')}</span></div></div></div>`;
      const h = cfg.retention_hours; const keep = h ? ` Files are kept for ${h >= 24 && h % 24 === 0 ? h / 24 + ' day' + (h > 24 ? 's' : '') : h + ' hours'}, so save them soon.` : '';
      return `<div class="banner">${S.icon('info')}<div><b>Processed on the server</b><div class="dim">When a download finishes, tap <b>Save to device</b> to get the file on your phone.${keep}</div></div></div>`;
    },
    async saveCopy(id) {
      if (S.native && S.native.active) return S.native.save(id);
      try { const url = await S.api.fileLink(id, false); S.toast.show({ type: 'info', title: 'Saving to your device', msg: 'Your browser will show the download.' }); location.assign(url); }
      catch (e) { S.toast.show({ type: 'error', title: 'Couldn’t save the file', msg: e.message }); }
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
