(function (S) {
  const KIND_ICON = { warning: 'warn', error: 'warn', success: 'check', info: 'info' };
  const FOCUSABLE = 'button:not([disabled]),[href],input,[tabindex]:not([tabindex="-1"]),textarea';
  function open({ title, kind = 'info', body = '', actions = [{ label: 'OK', variant: 'primary', value: true }], wide = false, dismissValue = false, onMount }) {
    return new Promise((resolve) => {
      const prev = document.activeElement;
      const scrim = S.h(`<div class="scrim"><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${S.esc(title)}"><div class="modal-head"><span class="kind ${kind}">${S.icon(KIND_ICON[kind] || 'info')}</span><h2 style="flex:1">${S.esc(title)}</h2><button class="btn icon sm ghost" data-x aria-label="Close">${S.icon('x')}</button></div><div class="modal-body"></div><div class="modal-foot"></div></div></div>`);
      const bodyEl = scrim.querySelector('.modal-body'); if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.append(body);
      const done = (v) => { document.removeEventListener('keydown', key, true); scrim.classList.add('out'); setTimeout(() => { scrim.remove(); prev && prev.focus && prev.focus(); }, 150); resolve(v); };
      actions.forEach((a) => { const b = S.h(`<button class="btn ${a.variant || ''}">${S.esc(a.label)}</button>`); b.onclick = () => done(a.value); scrim.querySelector('.modal-foot').append(b); });
      if (!actions.length) scrim.querySelector('.modal-foot').remove();
      scrim.querySelector('[data-x]').onclick = () => done(dismissValue);
      scrim.addEventListener('mousedown', (e) => { if (e.target === scrim) done(dismissValue); });
      function key(e) {
        if (e.key === 'Escape' && !document.querySelector('.dd-panel')) { e.stopPropagation(); done(dismissValue); }
        if (e.key === 'Tab') { const f = S.$$(FOCUSABLE, scrim).filter((x) => x.offsetParent !== null); if (!f.length) return; const first = f[0], last = f[f.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } }
      }
      document.addEventListener('keydown', key, true); document.body.append(scrim);
      onMount && onMount(bodyEl, done);
      (scrim.querySelector('.modal-foot .primary, .modal-foot .danger') || scrim.querySelector('input,button')).focus();
    });
  }
  S.modal = {
    open,
    confirm: ({ title, msg, confirmLabel = 'Confirm', danger = false, kind = 'warning' }) => open({ title, kind, body: `<p class="dim">${S.esc(msg)}</p>`, actions: [{ label: 'Cancel', variant: 'ghost', value: false }, { label: confirmLabel, variant: danger ? 'danger' : 'primary', value: true }] }),
    alert: ({ title, msg, kind = 'info' }) => open({ title, kind, body: `<p class="dim">${S.esc(msg)}</p>` })
  };
})(window.Studio);
