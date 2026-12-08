(function (S) {
  const BUILTIN = [
    { id: 'obsidian', name: 'Obsidian', sw: ['#070A10', '#3DD9EB', '#8B7CFF'] }, { id: 'midnight', name: 'Midnight Blue', sw: ['#050B1C', '#5AA9FF', '#7C8CFF'] },
    { id: 'amoled', name: 'AMOLED Black', sw: ['#000000', '#3DD9EB', '#8B7CFF'] }, { id: 'arctic', name: 'Arctic Light', sw: ['#EEF2F8', '#0A8FB5', '#5B4BDB'] },
    { id: 'graphite', name: 'Graphite', sw: ['#0F1012', '#B7C0CC', '#7F8A99'] }, { id: 'violet', name: 'Cyber Violet', sw: ['#0A0614', '#B18CFF', '#FF6BD6'] },
    { id: 'emerald', name: 'Emerald', sw: ['#05100C', '#2EE6A0', '#9BE564'] }, { id: 'crimson', name: 'Crimson', sw: ['#12060A', '#FF5470', '#FF9A4D'] }];
  const DEFAULT_CUSTOM = { '--bg': '#070A10', '--surface': '#0E131C', '--accent': '#3DD9EB', '--accent-2': '#8B7CFF', '--text': '#E8EDF5', '--border': '#26303F', '--success': '#3DDC97', '--warning': '#F5B94A', '--error': '#FF6B7A', '--radius': 12, '--glass': 55, '--blur': 18, '--shadow': 45, '--motion': 100, '--font': 'system', '--density': 'comfortable' };
  const FONTS = { system: '"Segoe UI Variable Text","Segoe UI",Inter,system-ui,sans-serif', serif: 'Georgia,"Iowan Old Style",serif', mono: 'ui-monospace,"Cascadia Code",Consolas,monospace', rounded: '"Trebuchet MS","Segoe UI",system-ui,sans-serif', humanist: 'Optima,Candara,"Gill Sans",sans-serif' };
  const COLOR_KEYS = ['--bg', '--surface', '--accent', '--accent-2', '--text', '--border', '--success', '--warning', '--error'];
  const NUM_RANGES = { '--radius': [2, 24], '--glass': [0, 100], '--blur': [0, 40], '--shadow': [0, 100], '--motion': [0, 150] };
  const DENSITIES = ['comfortable', 'compact'];
  const CUSTOM_KEYS = Object.keys(DEFAULT_CUSTOM);
  const RECENT_COLORS_KEY = 'sv_recent_colors';

  function isValidColor(val) {
    if (typeof val !== 'string') return false;
    const s = val.trim();
    if (/[;{}<>]|url\(|expression\(/i.test(s)) return false;
    if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return true;
    const m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/i.exec(s);
    if (!m) return false;
    return +m[1] <= 255 && +m[2] <= 255 && +m[3] <= 255;
  }

  function validateThemePayload(t) {
    if (!t || typeof t !== 'object') throw new Error('Theme data is missing.');
    const name = String(t.name || '').trim();
    if (!name || name.length > 60) throw new Error('Theme name must be 1 to 60 characters.');
    if (!t.vars || typeof t.vars !== 'object') throw new Error('Theme variables are missing.');
    const vars = {};
    for (const k of COLOR_KEYS) {
      const val = t.vars[k] ?? DEFAULT_CUSTOM[k];
      if (!isValidColor(val)) throw new Error(`Invalid color value for ${k}: ${val}`);
      vars[k] = String(val).trim();
    }
    for (const [k, [lo, hi]] of Object.entries(NUM_RANGES)) {
      const n = t.vars[k] != null ? Number(t.vars[k]) : DEFAULT_CUSTOM[k];
      if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${k} must be between ${lo} and ${hi}.`);
      vars[k] = Math.round(n);
    }
    const font = t.vars['--font'] || DEFAULT_CUSTOM['--font'];
    if (!(font in FONTS)) throw new Error(`Unsupported font: ${font}`);
    vars['--font'] = font;
    const density = t.vars['--density'] || DEFAULT_CUSTOM['--density'];
    if (!DENSITIES.includes(density)) throw new Error(`Unsupported density: ${density}`);
    vars['--density'] = density;
    return { studioTheme: 1, name, vars };
  }

  function suggestedFilename(name) {
    const slug = String(name || 'Studio-Theme').trim().replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'Studio-Theme';
    return `${slug}.studio-theme.json`;
  }

  const tm = S.themes = {
    BUILTIN, DEFAULT_CUSTOM, FONTS, COLOR_KEYS, custom: S.store.get('customThemes', []), current: S.store.get('theme', 'obsidian'),
    isValidColor,
    getRecentColors() { return S.store.get(RECENT_COLORS_KEY, ['#3DD9EB', '#8B7CFF', '#070A10', '#0E131C', '#3DDC97', '#F5B94A', '#FF6B7A']); },
    addRecentColor(col) {
      if (!isValidColor(col)) return;
      const norm = col.trim().toUpperCase();
      const list = [norm, ...tm.getRecentColors().filter((c) => c.toUpperCase() !== norm)].slice(0, 12);
      S.store.set(RECENT_COLORS_KEY, list);
      return list;
    },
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
    exportJSON(t) { return JSON.stringify(validateThemePayload(t), null, 2); },
    parseImport(text, filename) {
      if (filename) {
        const lower = String(filename).toLowerCase();
        if (!lower.endsWith('.json') && !lower.endsWith('.studio-theme.json')) {
          throw new Error('Unsupported file extension. Choose a .studio-theme.json or .json file.');
        }
      }
      if (typeof text !== 'string' || text.length > 2 * 1024 * 1024) {
        throw new Error('Theme file is empty or exceeds 2 MB.');
      }
      let j; try { j = JSON.parse(text); } catch { throw new Error('That file isn’t valid JSON.'); }
      if (!j || j.studioTheme !== 1) throw new Error('Unsupported theme version (expected studioTheme: 1).');
      if (typeof j.vars !== 'object' || Array.isArray(j.vars)) throw new Error('That file isn’t a valid StreamVault theme.');
      return validateThemePayload({ name: String(j.name || 'Imported Theme').slice(0, 60), vars: j.vars });
    },
    async exportTheme(themeObj) {
      const validated = validateThemePayload(themeObj);
      const json = JSON.stringify(validated, null, 2);
      const filename = suggestedFilename(validated.name);

      if (S.env && S.env.electron && window.studioNative?.saveThemeFile) {
        const r = await window.studioNative.saveThemeFile({ filename, json });
        if (r && r.canceled) return { canceled: true };
        S.toast.show({ type: 'success', title: 'Theme Exported', msg: r.filePath || filename });
        return { saved: true, location: r.filePath };
      }

      const se = window.Capacitor?.Plugins?.StudioEngine;
      if (S.native && S.native.active && se && se.exportThemeFile) {
        const choice = await S.modal.open({
          title: 'Export Theme',
          body: `<div class="dim">Choose how to export <b>${S.esc(validated.name)}</b> (<span class="tnum">${S.esc(filename)}</span>).</div>`,
          dismissValue: null,
          actions: [
            { label: 'Cancel', variant: 'ghost', value: null },
            { label: 'Share', variant: 'secondary', value: 'share' },
            { label: 'Save to Downloads', variant: 'secondary', value: 'downloads' },
            { label: 'Save As…', variant: 'primary', value: 'save_as' },
          ],
        });
        if (!choice) return { canceled: true };
        const r = await se.exportThemeFile({ filename, json, mode: choice });
        if (r && r.canceled) return { canceled: true };
        S.toast.show({
          type: 'success',
          title: choice === 'share' ? 'Theme Shared' : 'Theme Exported',
          msg: r.location || filename,
        });
        return r;
      }

      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      S.toast.show({ type: 'success', title: 'Theme Exported', msg: filename });
      return { saved: true, location: filename };
    },
    async pickAndParseTheme() {
      let picked = null;
      if (S.env && S.env.electron && window.studioNative?.openThemeFile) {
        picked = await window.studioNative.openThemeFile();
        if (!picked || picked.canceled) return null;
      } else {
        const se = window.Capacitor?.Plugins?.StudioEngine;
        if (S.native && S.native.active && se && se.importThemeFile) {
          picked = await se.importThemeFile();
          if (!picked || picked.canceled) return null;
        } else {
          picked = await new Promise((resolve) => {
            const inp = document.createElement('input');
            inp.type = 'file';
            inp.accept = '.json,.studio-theme.json,application/json';
            inp.onchange = async () => {
              const f = inp.files && inp.files[0];
              if (!f) return resolve(null);
              resolve({ filename: f.name, text: await f.text() });
            };
            inp.oncancel = () => resolve(null);
            inp.click();
          });
          if (!picked) return null;
        }
      }
      return tm.parseImport(picked.text, picked.filename);
    },
    async importTheme() {
      const parsed = await tm.pickAndParseTheme();
      if (!parsed) return null;
      const v = parsed.vars;
      const previewHTML = `
        <div class="list" style="gap:12px">
          <div class="row" style="justify-content:space-between;align-items:center">
            <b>${S.esc(parsed.name)}</b>
            <span class="badge ok">studioTheme v1</span>
          </div>
          <div style="padding:14px;border-radius:${v['--radius']}px;background:${S.esc(v['--bg'])};color:${S.esc(v['--text'])};border:1px solid ${S.esc(v['--border'])}">
            <div style="background:${S.esc(v['--surface'])};padding:12px;border-radius:10px;display:flex;flex-direction:column;gap:8px">
              <div style="font-weight:700">Interface Preview</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <span style="padding:5px 10px;border-radius:8px;background:${S.esc(v['--accent'])};color:${luminance(v['--accent']) > 0.45 ? '#05121A' : '#FFF'};font-size:12px;font-weight:700">Primary</span>
                <span style="padding:5px 10px;border-radius:8px;background:${S.esc(v['--accent-2'])};color:#FFF;font-size:12px;font-weight:700">Secondary</span>
              </div>
            </div>
          </div>
          <div class="row wrap" style="gap:8px;font-size:12px">
            ${[['BG', v['--bg']], ['Surface', v['--surface']], ['Accent', v['--accent']], ['Accent 2', v['--accent-2']], ['Text', v['--text']]].map(([lbl, col]) => `<span class="badge" style="gap:6px"><i style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${S.esc(col)}"></i>${lbl}: ${S.esc(col)}</span>`).join('')}
          </div>
        </div>`;
      const proceed = await S.modal.open({
        title: 'Import Theme Preview',
        body: previewHTML,
        dismissValue: false,
        actions: [
          { label: 'Cancel', variant: 'ghost', value: false },
          { label: 'Import Theme', variant: 'primary', value: true },
        ],
      });
      if (!proceed) return null;

      let targetId = undefined;
      let targetName = parsed.name;
      const existing = tm.custom.find((t) => t.name.toLowerCase() === targetName.toLowerCase());
      if (existing) {
        const dupChoice = await S.modal.open({
          title: 'Theme name already exists',
          body: `<div class="dim">A theme named <b>${S.esc(existing.name)}</b> already exists.</div>`,
          dismissValue: null,
          actions: [
            { label: 'Cancel', variant: 'ghost', value: null },
            { label: 'Import as New', variant: 'secondary', value: 'new' },
            { label: 'Replace Existing', variant: 'danger', value: 'replace' },
          ],
        });
        if (!dupChoice) return null;
        if (dupChoice === 'replace') {
          targetId = existing.id;
        } else {
          let n = 2;
          while (tm.custom.some((t) => t.name.toLowerCase() === `${targetName} (${n})`.toLowerCase())) n++;
          targetName = `${targetName} (${n})`.slice(0, 60);
        }
      }
      const savedId = await tm.save(targetName, parsed.vars, targetId);
      tm.apply(savedId);
      return { id: savedId, name: targetName, vars: parsed.vars };
    }
  };
  function luminance(hex) {
    const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(hex || '');
    if (m) { const [r, g, b] = [1, 2, 3].map((i) => parseInt(m[i], 16) / 255); return .2126 * r + .7152 * g + .0722 * b; }
    const rm = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(hex || '');
    if (rm) { const [r, g, b] = [1, 2, 3].map((i) => +rm[i] / 255); return .2126 * r + .7152 * g + .0722 * b; }
    return 0;
  }
  tm.apply(tm.current, false);

  /* ---------- AdvancedColorPicker (cross-platform mouse, touch, keyboard) ---------- */
  const PALETTES = {
    Ocean: ['#07131E', '#0D2235', '#00D2FF', '#3A7BD5', '#E6F4FA', '#1E415E', '#2EE6A0', '#F5B94A', '#FF6B7A'],
    Midnight: ['#050B1C', '#0A1530', '#5AA9FF', '#7C8CFF', '#EAF0FA', '#1F315E', '#3DDC97', '#F5B94A', '#FF6B7A'],
    Cyberpunk: ['#0A0614', '#160D2B', '#FF2A85', '#00F0FF', '#F8EEFF', '#37215E', '#2EE6A0', '#FFE600', '#FF3B5C'],
    Neon: ['#080A0F', '#111622', '#39FF14', '#FF00E5', '#F0FFF4', '#26334D', '#00FFA3', '#FFEA00', '#FF3366'],
    Pastel: ['#1A1826', '#252236', '#A6E3E9', '#F3B8D8', '#F4F1FA', '#3D3856', '#A8E6CF', '#FFD3B6', '#FFAAA5'],
    AMOLED: ['#000000', '#060606', '#3DD9EB', '#8B7CFF', '#FFFFFF', '#222222', '#3DDC97', '#F5B94A', '#FF6B7A'],
    Professional: ['#0F1115', '#171A21', '#3B82F6', '#6366F1', '#E5E7EB', '#2A303C', '#22C55E', '#EAB308', '#EF4444'],
    Material: ['#121212', '#1E1E1E', '#BB86FC', '#03DAC6', '#E1E1E1', '#2C2C2C', '#4CAF50', '#FFC107', '#CF6679'],
  };

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function parseColorToRgba(str) {
    const s = String(str || '#3DD9EB').trim();
    const h3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
    if (h3) return { r: parseInt(h3[1] + h3[1], 16), g: parseInt(h3[2] + h3[2], 16), b: parseInt(h3[3] + h3[3], 16), a: 1 };
    const h6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(s);
    if (h6) return { r: parseInt(h6[1], 16), g: parseInt(h6[2], 16), b: parseInt(h6[3], 16), a: h6[4] ? Math.round((parseInt(h6[4], 16) / 255) * 100) / 100 : 1 };
    const rm = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i.exec(s);
    if (rm) return { r: clamp(+rm[1], 0, 255), g: clamp(+rm[2], 0, 255), b: clamp(+rm[3], 0, 255), a: rm[4] != null ? clamp(+rm[4], 0, 1) : 1 };
    return { r: 61, g: 217, b: 235, a: 1 };
  }
  function rgbaToHex({ r, g, b, a }) {
    const p = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0').toUpperCase();
    const base = `#${p(r)}${p(g)}${p(b)}`;
    return (a == null || a >= 0.995) ? base : `${base}${p(a * 255)}`;
  }
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    return { h: Math.round(h), s: max ? Math.round((d / max) * 100) : 0, v: Math.round(max * 100) };
  }
  function hsvToRgb(h, s, v) {
    h = ((h % 360) + 360) % 360; s /= 100; v /= 100;
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
  }
  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360; s /= 100; l /= 100;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
  }

  S.ColorPicker = {
    PALETTES,
    open({ label, value, defaultValue, onChange, onApplyPalette }) {
      return new Promise((resolve) => {
        const initRgba = parseColorToRgba(value);
        let hsv = rgbToHsv(initRgba.r, initRgba.g, initRgba.b);
        let alpha = Math.round(initRgba.a * 100);
        const body = document.createElement('div');
        body.className = 'acp';
        body.innerHTML = `
          <div class="acp-sv" tabindex="0" role="slider" aria-label="Saturation and brightness">
            <div class="acp-sv-w"></div><div class="acp-sv-b"></div><div class="acp-sv-knob"></div>
          </div>
          <div class="acp-sliders">
            <label><span>Hue</span><input type="range" class="acp-hue" min="0" max="360" value="${hsv.h}"></label>
            <label><span>Alpha</span><input type="range" class="acp-alpha" min="0" max="100" value="${alpha}"></label>
          </div>
          <div class="acp-row">
            <div class="acp-swatch-wrap"><div class="acp-swatch"></div></div>
            <div class="acp-inputs">
              <label>HEX<input class="input acp-hex" maxlength="9" aria-label="Hex color"></label>
              <div class="acp-tri">
                <label>R<input type="number" class="input acp-r" min="0" max="255"></label>
                <label>G<input type="number" class="input acp-g" min="0" max="255"></label>
                <label>B<input type="number" class="input acp-b" min="0" max="255"></label>
              </div>
              <div class="acp-tri">
                <label>H°<input type="number" class="input acp-hh" min="0" max="360"></label>
                <label>S%<input type="number" class="input acp-hs" min="0" max="100"></label>
                <label>L%<input type="number" class="input acp-hl" min="0" max="100"></label>
              </div>
            </div>
          </div>
          <div class="acp-sec"><div class="acp-lbl">Recent colors</div><div class="acp-chips acp-recent"></div></div>
          <div class="acp-sec"><div class="acp-lbl">Preset palettes</div><div class="acp-palettes"></div></div>`;

        const sv = body.querySelector('.acp-sv');
        const svKnob = body.querySelector('.acp-sv-knob');
        const hueEl = body.querySelector('.acp-hue');
        const alphaEl = body.querySelector('.acp-alpha');
        const swatch = body.querySelector('.acp-swatch');
        const hexEl = body.querySelector('.acp-hex');
        const rEl = body.querySelector('.acp-r'), gEl = body.querySelector('.acp-g'), bEl = body.querySelector('.acp-b');
        const hhEl = body.querySelector('.acp-hh'), hsEl = body.querySelector('.acp-hs'), hlEl = body.querySelector('.acp-hl');

        const currentColor = () => {
          const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
          return rgbaToHex({ ...rgb, a: alpha / 100 });
        };

        const syncUI = (emit = true) => {
          const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
          const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
          const col = rgbaToHex({ ...rgb, a: alpha / 100 });
          sv.style.background = `hsl(${hsv.h}, 100%, 50%)`;
          svKnob.style.left = `${hsv.s}%`;
          svKnob.style.top = `${100 - hsv.v}%`;
          hueEl.value = hsv.h;
          alphaEl.value = alpha;
          swatch.style.background = col;
          hexEl.value = col;
          rEl.value = rgb.r; gEl.value = rgb.g; bEl.value = rgb.b;
          hhEl.value = hsl.h; hsEl.value = hsl.s; hlEl.value = hsl.l;
          if (emit && onChange) onChange(col);
        };

        const pickSV = (e) => {
          const rect = sv.getBoundingClientRect();
          const cx = e.clientX != null ? e.clientX : (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
          const cy = e.clientY != null ? e.clientY : (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
          hsv.s = clamp(Math.round(((cx - rect.left) / rect.width) * 100), 0, 100);
          hsv.v = clamp(Math.round((1 - (cy - rect.top) / rect.height) * 100), 0, 100);
          syncUI(true);
        };
        sv.onpointerdown = (e) => { sv.setPointerCapture(e.pointerId); pickSV(e); sv.onpointermove = pickSV; };
        sv.onpointerup = () => { sv.onpointermove = null; };
        sv.onkeydown = (e) => {
          const step = e.shiftKey ? 10 : 2;
          if (e.key === 'ArrowRight') { hsv.s = clamp(hsv.s + step, 0, 100); e.preventDefault(); syncUI(true); }
          if (e.key === 'ArrowLeft') { hsv.s = clamp(hsv.s - step, 0, 100); e.preventDefault(); syncUI(true); }
          if (e.key === 'ArrowUp') { hsv.v = clamp(hsv.v + step, 0, 100); e.preventDefault(); syncUI(true); }
          if (e.key === 'ArrowDown') { hsv.v = clamp(hsv.v - step, 0, 100); e.preventDefault(); syncUI(true); }
        };

        hueEl.oninput = () => { hsv.h = +hueEl.value; syncUI(true); };
        alphaEl.oninput = () => { alpha = +alphaEl.value; syncUI(true); };
        hexEl.onchange = () => {
          if (tm.isValidColor(hexEl.value)) {
            const c = parseColorToRgba(hexEl.value);
            hsv = rgbToHsv(c.r, c.g, c.b); alpha = Math.round(c.a * 100); syncUI(true);
          }
        };
        [rEl, gEl, bEl].forEach((el) => {
          el.onchange = () => {
            hsv = rgbToHsv(clamp(+rEl.value, 0, 255), clamp(+gEl.value, 0, 255), clamp(+bEl.value, 0, 255));
            syncUI(true);
          };
        });
        [hhEl, hsEl, hlEl].forEach((el) => {
          el.onchange = () => {
            const rgb = hslToRgb(+hhEl.value, clamp(+hsEl.value, 0, 100), clamp(+hlEl.value, 0, 100));
            hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
            syncUI(true);
          };
        });

        const recHost = body.querySelector('.acp-recent');
        tm.getRecentColors().forEach((c) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'acp-chip'; b.style.background = c; b.title = c; b.ariaLabel = c;
          b.onclick = () => { const p = parseColorToRgba(c); hsv = rgbToHsv(p.r, p.g, p.b); alpha = Math.round(p.a * 100); syncUI(true); };
          recHost.appendChild(b);
        });

        const palHost = body.querySelector('.acp-palettes');
        Object.entries(PALETTES).forEach(([pName, cols]) => {
          const btn = document.createElement('button');
          btn.type = 'button'; btn.className = 'acp-pal';
          btn.innerHTML = `<span>${S.esc(pName)}</span><i>${cols.slice(0, 4).map((x) => `<b style="background:${x}"></b>`).join('')}</i>`;
          btn.onclick = () => {
            const p = parseColorToRgba(cols[2]);
            hsv = rgbToHsv(p.r, p.g, p.b); alpha = 100; syncUI(true);
            if (onApplyPalette) onApplyPalette(pName, cols);
          };
          palHost.appendChild(btn);
        });

        syncUI(false);
        S.modal.open({
          title: `Edit ${label}`,
          body,
          dismissValue: 'cancel',
          actions: [
            ...(defaultValue ? [{ label: 'Reset Color', variant: 'ghost', value: 'reset' }] : []),
            { label: 'Cancel', variant: 'ghost', value: 'cancel' },
            { label: 'Apply', variant: 'primary', value: 'apply' },
          ],
        }).then((choice) => {
          if (choice === 'apply') {
            const finalCol = currentColor();
            tm.addRecentColor(finalCol);
            resolve(finalCol);
          } else if (choice === 'reset' && defaultValue) {
            if (onChange) onChange(defaultValue);
            resolve(defaultValue);
          } else {
            if (onChange) onChange(value);
            resolve(null);
          }
        });
      });
    },
  };
})(window.Studio);
