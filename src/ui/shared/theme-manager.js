(function (S) {
  const BUILTIN = [
    { id: 'obsidian', name: 'Obsidian', sw: ['#070A10', '#3DD9EB', '#8B7CFF'] }, { id: 'midnight', name: 'Midnight Blue', sw: ['#050B1C', '#5AA9FF', '#7C8CFF'] },
    { id: 'amoled', name: 'AMOLED Black', sw: ['#000000', '#3DD9EB', '#8B7CFF'] }, { id: 'arctic', name: 'Arctic Light', sw: ['#EEF2F8', '#0A8FB5', '#5B4BDB'] },
    { id: 'graphite', name: 'Graphite', sw: ['#0F1012', '#B7C0CC', '#7F8A99'] }, { id: 'violet', name: 'Cyber Violet', sw: ['#0A0614', '#B18CFF', '#FF6BD6'] },
    { id: 'emerald', name: 'Emerald', sw: ['#05100C', '#2EE6A0', '#9BE564'] }, { id: 'crimson', name: 'Crimson', sw: ['#12060A', '#FF5470', '#FF9A4D'] }];
  const DEFAULT_CUSTOM = { '--bg': '#070A10', '--surface': '#0E131C', '--accent': '#3DD9EB', '--accent-2': '#8B7CFF', '--text': '#E8EDF5', '--border': '#26303F', '--success': '#3DDC97', '--warning': '#F5B94A', '--error': '#FF6B7A', '--radius': 12, '--glass': 55, '--blur': 18, '--shadow': 45, '--motion': 100, '--font': 'system', '--density': 'comfortable' };
  const FONTS = { system: '"Segoe UI Variable Text","Segoe UI",Inter,system-ui,sans-serif', serif: 'Georgia,"Iowan Old Style",serif', mono: 'ui-monospace,"Cascadia Code",Consolas,monospace', rounded: '"Trebuchet MS","Segoe UI",system-ui,sans-serif', humanist: 'Optima,Candara,"Gill Sans",sans-serif' };
  const CUSTOM_KEYS = Object.keys(DEFAULT_CUSTOM);
  const tm = S.themes = {
    BUILTIN, DEFAULT_CUSTOM, FONTS, custom: S.store.get('customThemes', []), current: S.store.get('theme', 'obsidian'),
    clear() { const r = document.documentElement; CUSTOM_KEYS.concat(['--surface-2', '--surface-3', '--text-dim', '--text-faint', '--border-strong', '--on-accent']).forEach((k) => r.style.removeProperty(k)); r.removeAttribute('data-density'); },
    applyVars(v) {
      const r = document.documentElement; tm.clear(); const set = (k, x) => r.style.setProperty(k, x);
      ['--bg', '--surface', '--accent', '--accent-2', '--text', '--success', '--warning', '--error'].forEach((k) => v[k] && set(k, v[k]));
      if (v['--border']) { set('--border', `color-mix(in srgb,${v['--border']} 60%,transparent)`); set('--border-strong', v['--border']); }
      set('--surface-2', 'color-mix(in srgb,var(--surface) 88%,var(--text))'); set('--surface-3', 'color-mix(in srgb,var(--surface) 76%,var(--text))');
      set('--text-dim', 'color-mix(in srgb,var(--text) 68%,var(--bg))'); set('--text-faint', 'color-mix(in srgb,var(--text) 45%,var(--bg))');
      set('--on-accent', luminance(v['--accent'] || '#3DD9EB') > .45 ? '#05121A' : '#FFFFFF');
      if (v['--radius'] != null) { set('--radius', v['--radius'] + 'px'); set('--radius-sm', Math.max(2, v['--radius'] * .66) + 'px'); set('--radius-lg', v['--radius'] * 1.5 + 'px'); }
      if (v['--glass'] != null) set('--glass', v['--glass'] / 100); if (v['--blur'] != null) set('--blur', v['--blur'] + 'px'); if (v['--shadow'] != null) set('--shadow', v['--shadow'] / 100);
      if (v['--motion'] != null) set('--motion', v['--motion'] / 100); if (v['--font']) set('--font', FONTS[v['--font']] || FONTS.system); if (v['--density']) r.setAttribute('data-density', v['--density']);
    },
    apply(id, persist = true) {
      const r = document.documentElement; const c = tm.custom.find((t) => t.id === id);
      if (c) { r.setAttribute('data-theme', 'custom'); tm.applyVars({ ...DEFAULT_CUSTOM, ...c.vars }); }
      else { tm.clear(); r.setAttribute('data-theme', BUILTIN.some((b) => b.id === id) ? id : 'obsidian'); id = r.getAttribute('data-theme'); }
      tm.current = id; if (persist) S.store.set('theme', id); document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(r).getPropertyValue('--bg').trim() || '#070A10');
      document.dispatchEvent(new CustomEvent('themechange', { detail: id }));
    },
    preview(vars) { document.documentElement.setAttribute('data-theme', 'custom'); tm.applyVars({ ...DEFAULT_CUSTOM, ...vars }); },
    async sync() { try { const r = await S.api.get('/api/themes'); tm.custom = r.themes; S.store.set('customThemes', tm.custom); if (tm.custom.some((t) => t.id === tm.current)) tm.apply(tm.current, false); } catch { } },
    async save(name, vars, id) { const r = await S.api.post('/api/themes', { id, name, vars }); await tm.sync(); return r.id; },
    async remove(id) { await S.api.del('/api/themes/' + id); await tm.sync(); if (tm.current === id) tm.apply('obsidian'); },
    exportJSON(t) { return JSON.stringify({ studioTheme: 1, name: t.name, vars: t.vars }, null, 2); },
    parseImport(text) {
      let j; try { j = JSON.parse(text); } catch { throw new Error('That file isn’t valid JSON.'); }
      if (!j || j.studioTheme !== 1 || typeof j.vars !== 'object') throw new Error('That file isn’t a Studio theme.');
      const vars = {}; for (const k of CUSTOM_KEYS) if (k in j.vars) vars[k] = j.vars[k]; return { name: String(j.name || 'Imported theme').slice(0, 60), vars };
    }
  };
  function luminance(hex) { const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex || ''); if (!m) return 0; const [r, g, b] = [1, 2, 3].map((i) => parseInt(m[i], 16) / 255); return .2126 * r + .7152 * g + .0722 * b; }
  tm.apply(tm.current, false);
})(window.Studio);
