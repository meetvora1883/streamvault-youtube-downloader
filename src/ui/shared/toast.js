(function (S) {
  let host; const ic = { success: 'check', error: 'warn', warning: 'warn', info: 'info', started: 'download', completed: 'check' };
  S.toast = {
    show({ type = 'info', title = '', msg = '', ms = 4200, action }) {
      host = host || document.body.appendChild(Object.assign(document.createElement('div'), { className: 'toasts' }));
      host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite');
      const cls = type === 'started' || type === 'completed' ? (type === 'completed' ? 'success' : '') : type;
      const el = S.h(`<div class="toast ${cls}"><span style="color:var(--${cls || 'accent'})">${S.icon(ic[type] || 'info')}</span><div style="flex:1;min-width:0"><b>${S.esc(title)}</b>${msg ? `<div class="dim" style="font-size:13px;word-break:break-word">${S.esc(msg)}</div>` : ''}</div>${action ? `<button class="btn sm primary" data-act>${S.esc(action.label)}</button>` : ''}<button class="btn icon sm ghost" data-close aria-label="Dismiss">${S.icon('x')}</button></div>`);
      const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 220); };
      el.querySelector('[data-close]').onclick = close; if (action) el.querySelector('[data-act]').onclick = () => { action.fn(); close(); }; host.append(el); while (host.children.length > 4) host.firstChild.remove(); setTimeout(close, ms);
    }
  };
})(window.Studio);
