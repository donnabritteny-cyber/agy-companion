(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);

  const ROOT_ATTR = 'data-ag-cmp-user-bubble';
  const SHAPE_ATTR = 'data-ag-cmp-bubble-shape';
  const LIGHT_FG_ATTR = 'data-ag-cmp-bubble-light-fg';
  const DARK_FG_ATTR = 'data-ag-cmp-bubble-dark-fg';

  const PRESETS = Object.freeze({
    accent: 'var(--primary)',
    slate: '#52647A',
    ocean: '#2F6FB8',
    sage: '#3D7A64',
    sand: '#9A6B3C',
    plum: '#6F5A8E',
  });

  const PRESET_KEYS = Object.freeze(['accent', 'slate', 'ocean', 'sage', 'sand', 'plum']);
  const ALLOWED_PRESETS = new Set([...PRESET_KEYS, 'custom']);
  const ALLOWED_SHAPES = new Set(['default', 'pill']);

  const DEFAULT_BUBBLE_PREFS = Object.freeze({
    enableUserBubble: false,
    userBubbleShape: 'default',
    userBubbleLightPreset: 'accent',
    userBubbleLightColor: '#EDF3FD',
    userBubbleLightStrength: 20,
    userBubbleDarkPreset: 'slate',
    userBubbleDarkColor: '#243044',
    userBubbleDarkStrength: 32,
  });

  const BUBBLE_CSS_VARS = Object.freeze([
    '--ag-cmp-bubble-light-tint',
    '--ag-cmp-bubble-light-bg',
    '--ag-cmp-bubble-light-border',
    '--ag-cmp-bubble-light-fg',
    '--ag-cmp-bubble-dark-tint',
    '--ag-cmp-bubble-dark-bg',
    '--ag-cmp-bubble-dark-border',
    '--ag-cmp-bubble-dark-fg',
  ]);

  function normalizeHexColor(raw, fallback = '#2F75C3') {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : fallback;
  }

  function normalizePreset(raw, fallback = 'accent') {
    return typeof raw === 'string' && ALLOWED_PRESETS.has(raw) ? raw : fallback;
  }

  function normalizeShape(raw, fallback = 'default') {
    return typeof raw === 'string' && ALLOWED_SHAPES.has(raw) ? raw : fallback;
  }

  function clampStrength(raw, fallback = 20) {
    let num = NaN;
    if (typeof raw === 'number') {
      num = raw;
    } else if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (/^-?\d+(\.\d+)?$/.test(trimmed)) num = Number(trimmed);
    }
    if (!Number.isFinite(num)) return fallback;
    return Math.max(10, Math.min(100, Math.round(num)));
  }

  function resolveTint(preset, color, fallbackColor = '#2F75C3') {
    if (preset === 'custom') return normalizeHexColor(color, fallbackColor);
    return PRESETS[preset] || PRESETS.accent;
  }

  function resolveBubbleFg(tint, strength, isDark = false) {
    const s = clampStrength(strength, isDark ? 32 : 20);
    if (tint === 'var(--primary)') {
      return s >= 60 ? 'var(--primary-foreground, #ffffff)' : '';
    }
    const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(String(tint || ''));
    if (!m) return '';
    const r = parseInt(m[1], 16);
    const g = parseInt(m[2], 16);
    const b = parseInt(m[3], 16);
    const baseR = isDark ? 24 : 255;
    const baseG = isDark ? 26 : 255;
    const baseB = isDark ? 31 : 255;
    const p = s / 100;
    const effR = r * p + baseR * (1 - p);
    const effG = g * p + baseG * (1 - p);
    const effB = b * p + baseB * (1 - p);
    const lum = 0.299 * effR + 0.587 * effG + 0.114 * effB;
    if (s >= 55) {
      return lum < 150 ? '#ffffff' : '#111827';
    }
    if (isDark && lum >= 165) return '#111827';
    if (!isDark && lum < 115) return '#ffffff';
    return '';
  }

  function computeBubbleThemeVars(mode, prefs = {}) {
    const isDark = mode === 'dark';
    const defPreset = isDark ? DEFAULT_BUBBLE_PREFS.userBubbleDarkPreset : DEFAULT_BUBBLE_PREFS.userBubbleLightPreset;
    const defColor = isDark ? DEFAULT_BUBBLE_PREFS.userBubbleDarkColor : DEFAULT_BUBBLE_PREFS.userBubbleLightColor;
    const defStrength = isDark
      ? DEFAULT_BUBBLE_PREFS.userBubbleDarkStrength
      : DEFAULT_BUBBLE_PREFS.userBubbleLightStrength;
    const preset = normalizePreset(isDark ? prefs.userBubbleDarkPreset : prefs.userBubbleLightPreset, defPreset);
    const color = normalizeHexColor(isDark ? prefs.userBubbleDarkColor : prefs.userBubbleLightColor, defColor);
    const strength = clampStrength(isDark ? prefs.userBubbleDarkStrength : prefs.userBubbleLightStrength, defStrength);
    const tint = resolveTint(preset, color, defColor);
    const borderStrength = Math.min(100, strength + 16);
    const bg = `color-mix(in srgb, ${tint} ${strength}%, var(--card))`;
    const border = `color-mix(in srgb, ${tint} ${borderStrength}%, var(--border))`;
    const fg = resolveBubbleFg(tint, strength, isDark);
    return { preset, color, tint, strength, borderStrength, bg, border, fg };
  }

  function setCssVar(el, name, val) {
    const st = el?.style;
    if (!st) return;
    if (typeof st.setProperty === 'function') st.setProperty(name, String(val));
    else st[name] = String(val);
  }

  function removeCssVar(el, name) {
    const st = el?.style;
    if (!st) return;
    if (typeof st.removeProperty === 'function') st.removeProperty(name);
    else delete st[name];
  }

  function createUserBubbleController(opts = {}) {
    const targetDoc = opts.doc || G.document;
    const isStopped = typeof opts.isDestroyed === 'function' ? opts.isDestroyed : () => false;
    const getPrefs = typeof opts.getPrefs === 'function' ? opts.getPrefs : () => DEFAULT_BUBBLE_PREFS;

    let lastKey = '';
    let lastState = { enabled: false, shape: 'default', light: null, dark: null };

    function clearDom() {
      const html = targetDoc?.documentElement;
      if (!html) return;
      html.removeAttribute?.(ROOT_ATTR);
      html.removeAttribute?.(SHAPE_ATTR);
      html.removeAttribute?.(LIGHT_FG_ATTR);
      html.removeAttribute?.(DARK_FG_ATTR);
      for (const name of BUBBLE_CSS_VARS) removeCssVar(html, name);
      lastKey = 'off';
      lastState = { enabled: false, shape: 'default', light: null, dark: null };
    }

    function sync() {
      const html = targetDoc?.documentElement;
      if (!html || isStopped()) return false;
      const prefs = getPrefs() || {};
      const enabled = prefs.enableUserBubble === true;
      if (!enabled) {
        if (lastKey !== 'off') clearDom();
        return false;
      }

      const shape = normalizeShape(prefs.userBubbleShape, DEFAULT_BUBBLE_PREFS.userBubbleShape);
      const light = computeBubbleThemeVars('light', prefs);
      const dark = computeBubbleThemeVars('dark', prefs);
      const key = `1|${shape}|${light.tint}|${light.strength}|${light.fg}|${dark.tint}|${dark.strength}|${dark.fg}`;
      if (
        key === lastKey &&
        html.getAttribute?.(ROOT_ATTR) === '1' &&
        (shape === 'pill' ? html.getAttribute?.(SHAPE_ATTR) === 'pill' : !html.hasAttribute?.(SHAPE_ATTR))
      ) {
        return true;
      }
      lastKey = key;
      lastState = { enabled: true, shape, light, dark };

      html.setAttribute?.(ROOT_ATTR, '1');
      if (shape === 'pill') html.setAttribute?.(SHAPE_ATTR, 'pill');
      else html.removeAttribute?.(SHAPE_ATTR);
      setCssVar(html, '--ag-cmp-bubble-light-tint', light.tint);
      setCssVar(html, '--ag-cmp-bubble-light-bg', light.bg);
      setCssVar(html, '--ag-cmp-bubble-light-border', light.border);
      if (light.fg) {
        html.setAttribute?.(LIGHT_FG_ATTR, '1');
        setCssVar(html, '--ag-cmp-bubble-light-fg', light.fg);
      } else {
        html.removeAttribute?.(LIGHT_FG_ATTR);
        removeCssVar(html, '--ag-cmp-bubble-light-fg');
      }

      setCssVar(html, '--ag-cmp-bubble-dark-tint', dark.tint);
      setCssVar(html, '--ag-cmp-bubble-dark-bg', dark.bg);
      setCssVar(html, '--ag-cmp-bubble-dark-border', dark.border);
      if (dark.fg) {
        html.setAttribute?.(DARK_FG_ATTR, '1');
        setCssVar(html, '--ag-cmp-bubble-dark-fg', dark.fg);
      } else {
        html.removeAttribute?.(DARK_FG_ATTR);
        removeCssVar(html, '--ag-cmp-bubble-dark-fg');
      }
      return true;
    }

    function destroy() {
      clearDom();
    }

    function getDebugState() {
      return {
        enabled: lastState.enabled,
        shape: lastState.shape,
        light: lastState.light ? { ...lastState.light } : null,
        dark: lastState.dark ? { ...lastState.dark } : null,
      };
    }

    return { sync, destroy, getDebugState };
  }

  const api = {
    ROOT_ATTR,
    SHAPE_ATTR,
    LIGHT_FG_ATTR,
    DARK_FG_ATTR,
    PRESETS,
    PRESET_KEYS,
    ALLOWED_PRESETS,
    ALLOWED_SHAPES,
    DEFAULT_BUBBLE_PREFS,
    normalizeHexColor,
    normalizePreset,
    normalizeShape,
    clampStrength,
    resolveTint,
    resolveBubbleFg,
    computeBubbleThemeVars,
    setCssVar,
    removeCssVar,
    createUserBubbleController,
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  G.__agCompanionUserBubble = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
