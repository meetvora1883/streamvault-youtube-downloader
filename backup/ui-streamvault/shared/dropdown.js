(function (S) {
  let uid = 0;
  class Dropdown {
    /** options: [{value,label,desc?,icon?,group?,disabled?}] */
    constructor(host, { options = [], value = null, multi = false, searchable = false, placeholder = 'Select…', onChange = () => { }, ariaLabel = '' } = {}) {
      Object.assign(this, { host, options, multi, searchable, placeholder, onChange, id: 'dd' + ++uid });
      this.value = multi ? new Set(value || []) : value; this.hl = -1; this.isOpen = false;
      host.classList.add('dd'); host.innerHTML = `<button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false" aria-label="${S.esc(ariaLabel)}"><span class="lbl"></span>${S.icon('chevron', 'chev')}</button>`;
      this.btn = host.firstChild; this.btn.onclick = () => this.isOpen ? this.close() : this.open();
      this.btn.onkeydown = (e) => { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); this.open(); } };
      this.renderLabel();
    }
    setOptions(options, value) { this.options = options; if (value !== undefined) this.value = this.multi ? new Set(value) : value; this.renderLabel(); if (this.isOpen) this.renderList(); }
    setValue(v) { this.value = this.multi ? new Set(v) : v; this.renderLabel(); }
    get() { return this.multi ? [...this.value] : this.value; }
    setDisabled(d) { this.btn.disabled = d; this.btn.style.opacity = d ? .5 : 1; }
    renderLabel() {
      const sel = this.options.filter((o) => this.multi ? this.value.has(o.value) : o.value === this.value);
      const l = this.btn.querySelector('.lbl'); l.textContent = sel.length ? (this.multi ? sel.map((s) => s.label).join(', ') : sel[0].label) : this.placeholder; l.style.color = sel.length ? '' : 'var(--text-faint)';
    }
    open() {
      if (this.isOpen || this.btn.disabled) return; this.isOpen = true; document.querySelectorAll('.dd-panel').forEach((p) => p.remove());
      this.panel = S.h(`<div class="dd-panel" role="presentation">${this.searchable ? `<input class="input dd-search" placeholder="Search" aria-label="Search options">` : ''}<div class="dd-list" role="listbox" id="${this.id}" ${this.multi ? 'aria-multiselectable="true"' : ''}></div></div>`);
      this.list = this.panel.querySelector('.dd-list'); document.body.append(this.panel); this.host.classList.add('open'); this.btn.setAttribute('aria-expanded', 'true');
      this.q = ''; const search = this.panel.querySelector('.dd-search');
      if (search) { search.oninput = () => { this.q = search.value.toLowerCase(); this.renderList(); }; search.onkeydown = (e) => this.key(e); }
      this.panel.onkeydown = (e) => this.key(e); this.panel.tabIndex = -1;
      this.renderList(); this.place();
      this.outside = (e) => { if (!this.panel.contains(e.target) && !this.host.contains(e.target)) this.close(false); };
      this.reflow = () => this.place(); setTimeout(() => document.addEventListener('mousedown', this.outside), 0);
      addEventListener('resize', this.reflow); addEventListener('scroll', this.reflow, true);
      (search && !matchMedia('(pointer:coarse)').matches ? search : this.panel).focus({ preventScroll: true });
    }
    close(refocus = true) {
      if (!this.isOpen) return; this.isOpen = false; document.removeEventListener('mousedown', this.outside); removeEventListener('resize', this.reflow); removeEventListener('scroll', this.reflow, true);
      const p = this.panel; p.classList.add('closing'); setTimeout(() => p.remove(), 120); this.host.classList.remove('open'); this.btn.setAttribute('aria-expanded', 'false'); if (refocus) this.btn.focus();
    }
    visible() { return this.options.filter((o) => !this.q || (o.label + ' ' + (o.desc || '')).toLowerCase().includes(this.q)); }
    renderList() {
      const vis = this.visible(); this.list.innerHTML = ''; let lastG = null;
      if (!vis.length) this.list.innerHTML = '<div class="dd-empty">No matches</div>';
      vis.forEach((o, i) => {
        if (o.group && o.group !== lastG) { this.list.append(S.h(`<div class="dd-group">${S.esc(o.group)}</div>`)); lastG = o.group; }
        const sel = this.multi ? this.value.has(o.value) : o.value === this.value;
        const el = S.h(`<div class="dd-opt" role="option" id="${this.id}-${i}" aria-selected="${sel}" ${o.disabled ? 'aria-disabled="true"' : ''}>${o.icon ? S.icon(o.icon) : ''}<div class="t"><div>${S.esc(o.label)}</div>${o.desc ? `<div class="d">${S.esc(o.desc)}</div>` : ''}</div>${sel ? S.icon('check') : ''}</div>`);
        el.onclick = () => this.pick(o); el.onmousemove = () => this.setHl(i, false); el._o = o; this.list.append(el);
      });
      const first = Math.max(0, vis.findIndex((o) => this.multi ? false : o.value === this.value)); this.setHl(vis.length ? first : -1, true);
    }
    opts() { return S.$$('.dd-opt', this.list); }
    setHl(i, scroll) { const os = this.opts(); os.forEach((e) => e.classList.remove('hl')); this.hl = i; if (os[i]) { os[i].classList.add('hl'); this.list.setAttribute('aria-activedescendant', os[i].id); if (scroll) os[i].scrollIntoView({ block: 'nearest' }); } }
    key(e) {
      const os = this.opts(); const n = os.length;
      const move = (d) => { if (!n) return; let i = this.hl; for (let k = 0; k < n; k++) { i = (i + d + n) % n; if (!os[i]._o.disabled) break; } this.setHl(i, true); };
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); } else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); if (os[this.hl]) this.pick(os[this.hl]._o); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); }
      else if (e.key === 'Tab') this.close(false);
      else if (!this.searchable && e.key.length === 1) { const i = os.findIndex((o) => o._o.label.toLowerCase().startsWith(e.key.toLowerCase())); if (i >= 0) this.setHl(i, true); }
    }
    pick(o) {
      if (o.disabled) return;
      if (this.multi) { this.value.has(o.value) ? this.value.delete(o.value) : this.value.add(o.value); this.renderLabel(); this.renderList(); this.onChange(this.get(), o); }
      else { this.value = o.value; this.renderLabel(); this.onChange(o.value, o); this.close(); }
    }
    place() {
      const r = this.btn.getBoundingClientRect(), p = this.panel, vh = innerHeight, vw = innerWidth; p.style.minWidth = r.width + 'px'; p.style.maxWidth = Math.min(420, vw - 16) + 'px';
      const want = Math.min(this.list.scrollHeight + (this.searchable ? 52 : 8), 320); const below = vh - r.bottom - 12, above = r.top - 12, flip = below < want && above > below;
      p.classList.toggle('flip', flip); const h = Math.max(120, Math.min(want, flip ? above : below)); p.style.maxHeight = h + 'px';
      p.style.top = (flip ? r.top - h - 4 : r.bottom + 4) + 'px'; p.style.left = Math.max(8, Math.min(r.left, vw - p.offsetWidth - 8)) + 'px';
    }
  }
  S.Dropdown = Dropdown;
})(window.Studio);
